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
