import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { ComposeInspectionError, createComposeInspector } from './compose-inspection.js';

const host = '127.0.0.1';
const port = 3000;

const handleBodyError: ErrorRequestHandler = (error, _request, response, next) => {
  if (error.status === 413) {
    response.status(413).json({ error: 'body_too_large', message: 'The request body is too large.' });
  } else if (error.status === 400 || error.status === 415) {
    response.status(error.status).json({ error: 'invalid_body', message: 'Send a JSON body with one repository URL.' });
  } else {
    next(error);
  }
};

export function createApp(inspect = createComposeInspector()) {
  const app = express();

  app.get('/api/health', (_request, response) => {
    response.json({ status: 'ok' });
  });

  const inspectServices: RequestHandler = async (request, response, next) => {
    const body = request.body as { url?: unknown } | undefined;
    if (!body || Object.keys(body).length !== 1 || typeof body.url !== 'string') {
      response.status(400).json({ error: 'invalid_body', message: 'Send a JSON body with one repository URL.' });
      return;
    }

    try {
      response.json(await inspect(body.url));
    } catch (error) {
      if (error instanceof ComposeInspectionError) {
        response.status(error.status).json({ error: error.code, message: error.message });
      } else {
        next(error);
      }
    }
  };

  app.post('/api/compose/services', express.json({ limit: '4kb', inflate: false }), inspectServices, handleBodyError);

  return app;
}

if (import.meta.main) {
  createApp().listen(port, host, () => {
    console.log(`StackAtlas API listening at http://${host}:${port}`);
  });
}
