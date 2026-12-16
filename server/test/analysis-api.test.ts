import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/index.js';
import { openAnalysisStore, type AnalysisStore } from '../src/analysis-store.js';

const id = '0123456789abcdef01234567';
const repositoryUrl = 'https://github.com/example/example';
const description = 'Compose test fixture';
const result = {
  path: 'compose.yaml', services: ['web', 'db'],
  repository: { name: 'example/example', url: repositoryUrl, branch: 'main', description,
    language: 'TypeScript', files: ['compose.yaml'], technologies: ['Docker Compose'] },
  infrastructure: { services: [{ name: 'web' }, { name: 'db' }],
    dependencies: [{ from: 'web', to: 'db' }], findings: [] },
};
const context = { architecture: 'Web uses a database.', conventions: 'Use TypeScript.', constraints: 'Keep the API stable.' };

async function useApi(store: AnalysisStore | undefined, check: (root: string) => Promise<void>) {
  const app = createApp(undefined, { analyze: async () => result, store });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try { await check(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/analyses`); }
  finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

function json(method: string, body: unknown) {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

test('analyses remain usable without a MongoDB connection setting', async () => {
  await useApi(undefined, async (root) => {
    assert.deepEqual(await (await fetch(root)).json(), { available: false, analyses: [] });
    const response = await fetch(root, json('POST', { url: repositoryUrl }));
    assert.equal(response.status, 200);
    const analysis = await response.json();
    assert.equal(analysis.id, null);
    assert.deepEqual(analysis.infrastructure.dependencies, result.infrastructure.dependencies);
    assert.equal((await fetch(`${root}/${id}`)).status, 503);
    assert.equal((await fetch(`${root}/bad-id`)).status, 404);
    assert.equal((await fetch(root, json('POST', { url: 5 }))).status, 400);
  });
});

test('a storage failure is reported without exposing connection details', async () => {
  const fail = async () => { throw new Error('private connection detail'); };
  await useApi({ save: fail, get: fail, list: fail, updateContext: fail }, async (root) => {
    for (const response of [await fetch(root), await fetch(root, json('POST', { url: repositoryUrl }))]) {
      assert.equal(response.status, 503);
      const body = await response.json();
      assert.equal(body.error, 'storage_unavailable');
      assert.doesNotMatch(body.message, /private connection detail/);
    }
  });
});

test('API failures return safe JSON for malformed paths and context bodies', async () => {
  const fail = async () => { throw new Error('Storage should not be reached'); };
  await useApi({ save: fail, get: fail, list: fail, updateContext: fail }, async (root) => {
    const malformed = await fetch(root + '/%FF');
    assert.equal(malformed.status, 400);
    assert.equal((await malformed.json()).error, 'invalid_path');
    const patch = await fetch(root + '/' + id + '/context', { ...json('PATCH', {}), body: '{' });
    assert.equal(patch.status, 400);
    assert.equal((await patch.json()).error, 'invalid_context');
    const missing = await fetch(root + '/unknown/path');
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error, 'unknown_route');
    assert.equal(missing.headers.get('x-powered-by'), null);
  });
});

test('MongoDB persists an analysis and its edited context across application instances', {
  skip: !process.env.STACKATLAS_TEST_MONGODB_URI,
}, async () => {
  const uri = process.env.STACKATLAS_TEST_MONGODB_URI!;
  const database = `stackatlas_test_${process.pid}_${Date.now()}`;
  const first = openAnalysisStore(uri, database);
  let saved: string;
  try {
    const revision = {
      ...result, createdAt: new Date().toISOString(), context,
      repository: { ...result.repository, revision: 'a'.repeat(40) },
    };
    const concurrent = await Promise.all(Array.from({ length: 5 }, () => first.store.save(revision)));
    assert.equal(new Set(concurrent.map(row => row.id)).size, 1);
    assert.equal((await first.store.list()).length, 1);
    const amended = { ...context, architecture: 'Edited notes' };
    await first.store.updateContext(concurrent[0].id!, amended);
    assert.deepEqual((await first.store.save(revision)).context, amended);
    const next = await first.store.save({ ...revision, repository: { ...revision.repository, revision: 'b'.repeat(40) } });
    assert.notEqual(next.id, concurrent[0].id);
    await useApi(first.store, async (root) => {
      const response = await fetch(root, json('POST', { url: repositoryUrl }));
      assert.equal(response.status, 201);
      saved = (await response.json()).id;
      const history = await (await fetch(root)).json();
      assert.equal(history.analyses[0].repositoryName, 'example/example');
      assert.equal(history.analyses[0].serviceCount, 2);
      assert.equal((await fetch(`${root}/${saved}/context`, json('PATCH', { architecture: 1 }))).status, 400);
      const update = await fetch(`${root}/${saved}/context`, json('PATCH', context));
      assert.equal(update.status, 200);
      assert.deepEqual((await update.json()).context, context);
    });
  } finally { await first.close(); }
  const second = openAnalysisStore(uri, database);
  try {
    await useApi(second.store, async (root) => {
      const response = await fetch(`${root}/${saved}`);
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).context, context);
      assert.equal((await fetch(`${root}/${id}`)).status, 404);
    });
  } finally { await second.close(); }
});

test('public visitors cannot list, open, refresh or edit another browser’s notes', {
  skip: !process.env.STACKATLAS_TEST_MONGODB_URI,
}, async () => {
  const mongo = openAnalysisStore(process.env.STACKATLAS_TEST_MONGODB_URI!, 'stackatlas_visitors_' + Date.now());
  const analyze = async () => ({ ...result, repository: { ...result.repository, revision: 'a'.repeat(40) } });
  const server = createApp(undefined, { analyze, visitorStore: mongo.scoped }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const root = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/analyses';
  try {
    const post = json('POST', { url: repositoryUrl });
    const first = await fetch(root, post);
    const cookie = first.headers.get('set-cookie')!;
    assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/);
    const saved = await first.json();
    assert.ok(saved.id);
    assert.equal(saved.owner, undefined);
    const path = root + '/' + saved.id;
    assert.equal((await fetch(path, { headers: { cookie: cookie.split(';')[0] } })).status, 200);
    assert.deepEqual((await (await fetch(root)).json()).analyses, []);
    assert.equal((await fetch(path)).status, 404);
    assert.equal((await fetch(path + '/context', json('PATCH', context))).status, 404);
    assert.equal((await fetch(root + '?from=' + saved.id, post)).status, 404);
    assert.notEqual((await (await fetch(root, post)).json()).id, saved.id);
    assert.deepEqual(await mongo.store.list(), []);
  } finally {
    server.close();
    await mongo.close();
  }
});

test('refreshing a browser-only snapshot does not create a cloud record', async () => {
  const fail = async () => { throw new Error('Unexpected cloud access'); };
  await useApi({ save: fail, get: fail, list: fail, updateContext: fail }, async root => {
    const response = await fetch(root + '?refresh=true&persist=false', json('POST', { url: repositoryUrl }));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).id, null);
  });
});
