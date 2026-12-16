import { randomBytes, createHash } from 'node:crypto';
import { rankingRouter } from './ranking.js';
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { fileURLToPath } from 'node:url';
import { ComposeInspectionError, createComposeInspector, createRepositoryInspector } from './compose-inspection.js';
import { openAnalysisStore, type AnalysisStore, type EngineeringContext } from './analysis-store.js';

const host = '127.0.0.1';

const handleBodyError: ErrorRequestHandler = (error, request, response, next) => {
  if (error instanceof URIError) return next(error);
  if (error.status === 413) {
    response.status(413).json({ error: 'body_too_large', message: 'The request body is too large.' });
  } else if (error.status === 400 || error.status === 415) {
    if (request.method === 'PATCH') {
      response.status(error.status).json({ error: 'invalid_context', message: 'Send the engineering notes as valid JSON.' });
      return;
    }
    response.status(error.status).json({ error: 'invalid_body', message: 'Send a JSON body with one repository URL.' });
  } else {
    next(error);
  }
};

const emptyContext: EngineeringContext = { architecture: '', conventions: '', constraints: '' };
const clientDirectory = fileURLToPath(new URL('../../client/dist/', import.meta.url));

function inputUrl(body: unknown): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1
    || !('url' in body) || typeof body.url !== 'string') return null;
  return body.url;
}

function readContext(body: unknown): EngineeringContext | null {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 3
    || !('architecture' in body) || !('conventions' in body) || !('constraints' in body)) return null;
  const { architecture, conventions, constraints } = body;
  if ([architecture, conventions, constraints].some((value) => typeof value !== 'string' || value.length > 2500)) return null;
  return { architecture, conventions, constraints } as EngineeringContext;
}

const storageUnavailable = { error: 'storage_unavailable', message: 'MongoDB is unavailable. Check the connection and try again.' };
const snapshotMissing = { error: 'analysis_not_found', message: 'This saved analysis could not be found.' };

export function createApp(inspect = createComposeInspector(), {
  analyze = createRepositoryInspector({ enrich: true, timeoutMs: 16000 }), store, visitorStore,
}: { visitorStore?: (owner: string) => AnalysisStore; analyze?: ReturnType<typeof createRepositoryInspector>; store?: AnalysisStore } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_request, response, next) => {
    response.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    });
    next();
  });

  app.get('/api/health', (_request, response) => {
    response.json({ status: 'ok' });
  });

  const inspectServices: RequestHandler = async (request, response, next) => {
    const url = inputUrl(request.body);
    if (url === null) {
      response.status(400).json({ error: 'invalid_body', message: 'Send a JSON body with one repository URL.' });
      return;
    }

    try {
      response.json(await inspect(url));
    } catch (error) {
      if (error instanceof ComposeInspectionError) {
        response.status(error.status).json({ error: error.code, message: error.message });
      } else {
        next(error);
      }
    }
  };

  app.post('/api/compose/services', express.json({ limit: '4kb', inflate: false }), inspectServices, handleBodyError);

  app.use('/api/ranking', express.json({ limit: '48kb', inflate: false }), rankingRouter());
  const analyses = express.Router();
  analyses.use((request, response, next) => {
    response.set('Cache-Control', 'no-store');
    if (visitorStore) {
      const cookie = request.headers.cookie?.match(/(?:^|;\s*)__Host-stackatlas=([a-f0-9]{64})(?:;|$)/)?.[1];
      const token = cookie ?? randomBytes(32).toString('hex');
      if (!cookie) response.cookie('__Host-stackatlas', token, {
        secure: true, httpOnly: true, sameSite: 'lax', path: '/', maxAge: 90 * 86400000,
      });
      response.locals.storage = visitorStore(createHash('sha256').update(token).digest('hex'));
    } else response.locals.storage = store;
    next();
  });

  analyses.post('/', express.json({ limit: '4kb', inflate: false }), async (request, response, next) => {
    const store: AnalysisStore | undefined = response.locals.storage;
    const url = inputUrl(request.body);
    if (url === null) {
      response.status(400).json({ error: 'invalid_body', message: 'Send a JSON body with one repository URL.' });
      return;
    }
    try {
      const previousId = request.query.from;
      let previous: Awaited<ReturnType<AnalysisStore['get']>> = null;
      if (previousId !== undefined) {
        if (!store || typeof previousId !== 'string' || !/^[a-f0-9]{24}$/i.test(previousId)) {
          response.status(404).json(snapshotMissing);
          return;
        }
        try {
          previous = await store.get(previousId);
        } catch {
          response.status(503).json(storageUnavailable);
          return;
        }
        if (!previous || previous.repository.url !== url) {
          response.status(404).json(snapshotMissing);
          return;
        }

      }
      const result = await analyze(url, request.query.refresh === 'true');
      if (previous && previous.repository.revision && previous.repository.revision === result.repository.revision
          && !previous.repository.skippedSources
          && (result.repository.skippedSources || JSON.stringify(previous.repository.sources) === JSON.stringify(result.repository.sources))) {
        response.json(previous);
        return;
      }
      const snapshot = { ...result, createdAt: new Date().toISOString(), context: previous?.context ?? { ...emptyContext } };
      if (!store || request.query.persist === 'false') {
        response.json({ ...snapshot, id: null });
        return;
      }
      try {
        response.status(201).json(await store.save(snapshot));
      } catch {
        response.status(503).json(storageUnavailable);
      }
    } catch (error) {
      if (error instanceof ComposeInspectionError) response.status(error.status).json({ error: error.code, message: error.message });
      else next(error);
    }
  });

  analyses.get('/', async (_request, response) => {
    const store: AnalysisStore | undefined = response.locals.storage;
    try {
      response.json({ available: Boolean(store), ...(visitorStore ? { browserScoped: true } : {}), analyses: store ? await store.list() : [] });
    } catch {
      response.status(503).json(storageUnavailable);
    }
  });

  analyses.param('id', (_request, response, next, id) => {
    const store: AnalysisStore | undefined = response.locals.storage;
    if (!/^[a-f\d]{24}$/i.test(id)) response.status(404).json(snapshotMissing);
    else if (!store) response.status(503).json(storageUnavailable);
    else next();
  });

  analyses.get('/:id', async (request, response) => {
    const store: AnalysisStore | undefined = response.locals.storage;
    try {
      const snapshot = await store!.get(request.params.id);
      if (snapshot) response.json(snapshot);
      else response.status(404).json(snapshotMissing);
    } catch {
      response.status(503).json(storageUnavailable);
    }
  });

  analyses.patch('/:id/context', express.json({ limit: '40kb', inflate: false }), async (request, response) => {
    const store: AnalysisStore | undefined = response.locals.storage;
    const context = readContext(request.body);
    if (!context) {
      response.status(400).json({ error: 'invalid_context', message: 'Enter up to 2,500 characters in each context field.' });
      return;
    }
    try {
      const snapshot = await store!.updateContext(request.params.id, context);
      if (snapshot) response.json(snapshot);
      else response.status(404).json(snapshotMissing);
    } catch {
      response.status(503).json(storageUnavailable);
    }
  });

  analyses.use(handleBodyError);
  app.use('/api/analyses', analyses);
  app.use('/api', (_request, response) => {
    response.status(404).json({ error: 'unknown_route', message: 'Unknown API endpoint.' });
  });
  const handleUnexpectedError: ErrorRequestHandler = (error, _request, response, next) => {
    if (response.headersSent) return next(error);
    if (error instanceof URIError) {
      response.status(400).json({ error: 'invalid_path', message: 'Invalid request path.' });
      return;
    }
    response.status(500).json({ error: 'internal_error', message: 'StackAtlas could not complete this request.' });
  };
  app.use('/api', handleUnexpectedError);
  app.use('/assets', express.static(clientDirectory + 'assets', { immutable: true, maxAge: '1y' }));
  app.use(express.static(clientDirectory));

  return app;
}

if (import.meta.main) {
  try {
    process.loadEnvFile(new URL('../.env', import.meta.url));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535.');
  const mongo = process.env.MONGODB_URI ? openAnalysisStore(process.env.MONGODB_URI, process.env.MONGODB_DATABASE) : undefined;
  const server = createApp(undefined, { store: mongo?.store }).listen(port, host, () => {
    console.log(`StackAtlas API listening at http://${host}:${port}`);
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => server.close(() => { void mongo?.close(); }));
  }
}
