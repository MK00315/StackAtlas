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
