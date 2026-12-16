import { createApp } from '../server/dist/index.js';
import { openAnalysisStore } from '../server/dist/analysis-store.js';

const mongo = process.env.MONGODB_URI
  ? openAnalysisStore(process.env.MONGODB_URI, process.env.MONGODB_DATABASE)
  : undefined;

export default createApp(undefined, { visitorStore: mongo?.scoped });
