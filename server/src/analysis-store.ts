import { MongoClient, ObjectId } from 'mongodb';
import type { createRepositoryInspector } from './compose-inspection.js';

export interface EngineeringContext {
  architecture: string;
  conventions: string;
  constraints: string;
}

type Inspection = Awaited<ReturnType<ReturnType<typeof createRepositoryInspector>>>;
type Snapshot = Inspection & { createdAt: string; context: EngineeringContext };
export type Analysis = Snapshot & { id: string | null };

export interface AnalysisSummary {
  id: string;
  createdAt: string;
  repositoryName: string;
  path: string;
  serviceCount: number;
  findingCount: number;
}

export interface AnalysisStore {
  save(snapshot: Snapshot): Promise<Analysis>;
  list(): Promise<AnalysisSummary[]>;
  get(id: string): Promise<Analysis | null>;
  updateContext(id: string, context: EngineeringContext): Promise<Analysis | null>;
}

function toAnalysis(document: Snapshot & { _id: ObjectId }): Analysis {
  const { _id, ...snapshot } = document;
  return { ...snapshot, id: _id.toHexString() };
}

export function openAnalysisStore(uri: string, database = 'stackatlas') {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 3000, socketTimeoutMS: 5000 });
  const analyses = client.db(database).collection<Snapshot>('analyses');
  let latest: Promise<string> | undefined;

  const store: AnalysisStore = {
    async save(snapshot) {
      const document = { ...snapshot, _id: new ObjectId() };
      await analyses.insertOne(document);
      return toAnalysis(document);
    },
    async list() {
      latest ??= analyses.createIndex({ createdAt: -1, _id: -1 }).catch((error: unknown) => {
        latest = undefined;
        throw error;
      });
      await latest;
      return analyses.aggregate<AnalysisSummary>([
        { $sort: { createdAt: -1, _id: -1 } },
        { $limit: 30 },
        { $project: {
          _id: 0, id: { $toString: '$_id' }, createdAt: 1, path: 1,
          repositoryName: '$repository.name', serviceCount: { $size: '$services' },
          findingCount: { $size: '$infrastructure.findings' },
        } },
      ]).toArray();
    },
    async get(id) {
      const document = await analyses.findOne({ _id: new ObjectId(id) });
      return document ? toAnalysis(document) : null;
    },
    async updateContext(id, context) {
      const document = await analyses.findOneAndUpdate({ _id: new ObjectId(id) }, { $set: { context } }, { returnDocument: 'after' });
      return document ? toAnalysis(document) : null;
    },
  };
  return { store, close: () => client.close() };
}
