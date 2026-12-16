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

type StoredSnapshot = Snapshot & { owner?: string; revisionKey?: string };

function toAnalysis(document: StoredSnapshot & { _id: ObjectId }): Analysis {
  const { _id, owner, revisionKey, ...snapshot } = document;
  return { ...snapshot, id: _id.toHexString() };
}

export function openAnalysisStore(uri: string, database = 'stackatlas') {
  const client = new MongoClient(uri, { maxPoolSize: 5, serverSelectionTimeoutMS: 3000, socketTimeoutMS: 5000 });
  const analyses = client.db(database).collection<StoredSnapshot>('analyses');
  let uniqueRevision: Promise<string> | undefined;
  let latest: Promise<string> | undefined;

  function scoped(owner?: string): AnalysisStore {
    const scope = owner ? { owner } : { owner: { $exists: false as const } };
    return {
      async save(snapshot) {
        const { name, revision } = snapshot.repository;
        if (revision) {
          uniqueRevision ??= analyses.createIndex({ revisionKey: 1 }, { unique: true, sparse: true }).catch(error => {
            uniqueRevision = undefined;
            throw error;
          });
          await uniqueRevision;
          const revisionKey = (owner ? owner + ':' : '') + name.toLowerCase() + '@' + revision;
          // Reuse pre-index records and leave their independently edited context intact.
          const existing = await analyses.findOne({ ...scope, revisionKey });
          const legacy = !owner && !existing && await analyses.findOne({
            ...scope, 'repository.name': name, 'repository.revision': revision, revisionKey: { $exists: false },
          }, { sort: { createdAt: -1 } });
          const { context, createdAt, ...inspection } = snapshot;
          const update = snapshot.repository.skippedSources
            ? { $set: { revisionKey }, $setOnInsert: snapshot }
            : { $set: { ...inspection, revisionKey }, $setOnInsert: { context, createdAt } };
          try {
            const saved = await analyses.findOneAndUpdate(
              legacy ? { _id: legacy._id } : { ...(owner ? { owner } : {}), revisionKey },
              update, { upsert: true, returnDocument: 'after' },
            );
            return toAnalysis(saved!);
          } catch (error) {
            if (!(error instanceof Error && 'code' in error && error.code === 11000)) throw error;
            const winner = await analyses.findOne({ ...scope, revisionKey });
            if (!winner) throw error;
            return toAnalysis(winner);
          }
        }
        const document = { ...(owner ? { owner } : {}), ...snapshot, _id: new ObjectId() };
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
          { $match: scope },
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
        const document = await analyses.findOne({ ...scope, _id: new ObjectId(id) });
        return document ? toAnalysis(document) : null;
      },
      async updateContext(id, context) {
        const document = await analyses.findOneAndUpdate({ ...scope, _id: new ObjectId(id) }, { $set: { context } }, { returnDocument: 'after' });
        return document ? toAnalysis(document) : null;
      },
    };
  }
  return { store: scoped(), scoped, close: () => client.close() };
}
