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
