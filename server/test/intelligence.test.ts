import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { rankingRouter } from '../src/ranking.js';
import { createRepositoryInspector } from '../src/compose-inspection.js';
import { buildBrief, generateBrief, type Analysis } from '../../client/src/brief.ts';
import { browserSummaries, openBrowserAnalysis, saveBrowserAnalysis } from '../../client/src/browser-history.ts';
import { candidates, impactOf, suggestions } from '../../client/src/intelligence.ts';

const context = { architecture: 'CANARY', conventions: '', constraints: '' };
const names = ['mysql', 'api', 'worker', 'gateway', 'unrelated'];
const edges = [
  { from: 'api', to: 'mysql' }, { from: 'worker', to: 'mysql' },
  { from: 'gateway', to: 'worker' }, { from: 'gateway', to: 'api' },
  { from: 'mysql', to: 'gateway' },
];
const data: Analysis = {
  id: null, createdAt: '', context, path: 'compose.yaml', services: names,
  repository: { name: 'demo/test', url: 'https://github.com/demo/test', branch: 'main',
    description: '', files: ['database/CANARY.sql', 'api/main.ts'], language: null, technologies: [] },
  infrastructure: { services: names.map(name => ({ name })), dependencies: edges, findings: [] },
};
const task = 'Improve database performance';

test('impact traversal handles diamonds, cycles and isolated services', () => {
  assert.deepEqual(impactOf(edges, ['mysql']), { direct: ['api', 'worker'], indirect: ['gateway'] });
  assert.deepEqual(impactOf(edges, ['unrelated']), { direct: [], indirect: [] });
});

test('local briefs match concepts, include related files and keep stable ordering', () => {
  const local = buildBrief(data, context, task);
  assert.deepEqual(local.report.impact.selected, ['mysql']);
  assert.ok(local.report.files.includes('api/main.ts'));
  assert.deepEqual(local, buildBrief(data, context, task));
  assert.equal(buildBrief(data, context, 'zzzz').report.selection, 'repository summary');
  assert.match(local.markdown, /baseline/);
});

test('ranking is constrained to opaque indexes and generic tags and safely rejects invalid output', async () => {
  const labels = candidates(data, task).map(item => item.label);
  assert.doesNotMatch(JSON.stringify(labels), /CANARY|demo|\.sql/);
  const app = express();
  let mode = 'ok';
  app.use(express.json(), rankingRouter('test-key', async (url, options) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer test-key');
    assert.equal(JSON.parse(String(options?.body)).model, process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite');
    assert.doesNotMatch(String(options?.body), /CANARY|test-key|database\/CANARY/);
    if (mode === 'timeout') throw new DOMException('timeout', 'TimeoutError');
    const content = JSON.stringify({ ids: mode === 'ok' ? [0] : [0, 999], focus: 'performance' });
    return Response.json({ choices: [{ message: { content } }] });
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const request = (description = task) => fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidates: labels, task: description }),
    });
    const status = await fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port);
    assert.deepEqual(await status.json(), { enabled: true, provider: 'Gemini' });
    const response = await request();
    assert.equal(response.status, 200);
    assert.equal(buildBrief(data, context, task, await response.json()).report.generation, 'AI-assisted');
    assert.equal((await (await request('Fix worker retries when Redis is unavailable')).json()).focus, 'reliability');
    for (mode of ['invalid', 'timeout']) {
      const failure = await request();
      assert.equal(failure.status, 503);
      assert.doesNotMatch(await failure.text(), /CANARY|test-key/);
      const fallback = await generateBrief(data, context, task, async () => {
        const result = await request();
        if (!result.ok) throw new Error('Ranking unavailable');
        return result.json();
      });
      assert.deepEqual(fallback, await generateBrief(data, context, task));
    }
  } finally { server.close(); }
});

test('revision-pinned inspection caches facts, avoids secrets and bypasses cache on refresh', async () => {
  const sha = 'a'.repeat(40);
  const manifest = JSON.stringify({ scripts: { test: 'CANARY' }, dependencies: { react: 'CANARY' } });
  const blob = (value: string) => ({ encoding: 'base64', content: Buffer.from(value).toString('base64') });
  const steps = [
    { default_branch: 'main' }, { sha },
    { truncated: false, tree: ['compose.yaml','package.json'].map(path => ({ path, type: 'blob', mode: '100644', sha, size: 80 })) },
    blob('services: {db: {image: mysql}}'), blob(manifest),
  ];
  let calls = 0;
  const inspect = createRepositoryInspector({ enrich: true, fetch: async url => {
    if (calls % 5 === 2) assert.ok(String(url).includes(sha));
    return Response.json(steps[calls++ % 5]);
  } });
  const result = await inspect(data.repository.url);
  assert.equal(result.repository.revision, sha);
  assert.deepEqual(result.repository.sources?.[0].facts, ['React', 'npm run test']);
  assert.doesNotMatch(JSON.stringify(result), /CANARY/);
  assert.match(suggestions({ ...data, ...result }).conventions, /npm run test/);
  await inspect(data.repository.url);
  assert.equal(calls, 5);
  await inspect(data.repository.url, true);
  assert.equal(calls, 10);
});

test('explicit products narrow local and AI candidates while general categories remain broad', () => {
  const databases = {
    ...data, services: ['mysql', 'postgres'],
    infrastructure: { services: [{ name: 'mysql' }, { name: 'postgres' }], dependencies: [], findings: [] },
  };
  for (const [query, expected] of [['Update MySQL', 'mysql'], ['Update PostgreSQL', 'postgres']]) {
    assert.deepEqual(buildBrief(databases, context, query).report.impact.selected, [expected]);
    assert.deepEqual(candidates(databases, query).filter(item => item.kind === 'service').map(item => item.key), [expected]);
  }
  assert.deepEqual(buildBrief(databases, context, 'Improve database performance').report.impact.selected, databases.services);
});

test('file matches use the closest Compose build directory before folder heuristics', () => {
  const app = {
    ...data, services: ['frontend', 'portal', 'api'],
    repository: { ...data.repository, files: ['frontend/src/Login.tsx', 'api/src/users.ts', 'portal/src/index.ts'] },
    infrastructure: { services: [{ name: 'frontend' }, { name: 'portal' }, { name: 'api' }], dependencies: [], findings: [] },
  };
  assert.deepEqual(buildBrief(app, context, 'Fix login').report.impact.selected, ['frontend']);
  assert.deepEqual(buildBrief(app, context, 'Review users.ts').report.impact.selected, ['api']);
  const nested = { ...app, infrastructure: { ...app.infrastructure, services: [
    { name: 'frontend', buildDirectory: 'frontend' }, { name: 'portal', buildDirectory: 'frontend/src' },
  ] } };
  assert.deepEqual(buildBrief(nested, context, 'Fix login').report.impact.selected, ['portal']);
});

test('explicit services exclude unrelated AI suggestions from the candidate pool', () => {
  const infra = {
    ...data, infrastructure: { ...data.infrastructure, findings: [{
      id: 'docker-socket:proxy', service: 'proxy', title: 'Host Docker socket mounted',
      path: data.path, evidence: 'Docker socket', recommendation: 'Review', severity: 'high' as const,
    }] },
  };
  assert.ok(!candidates(infra, 'Review MySQL startup').some(item => item.key === 'docker-socket:proxy'));
});

test('browser history preserves notes on repeat analysis and bounds recent revisions', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  });
  try {
    const sample = { ...data, repository: { ...data.repository, revision: 'first' } };
    const saved = saveBrowserAnalysis(sample);
    const edited = { ...context, architecture: 'Saved note' };
    saveBrowserAnalysis({ ...saved, context: edited });
    assert.deepEqual(saveBrowserAnalysis(sample).context, edited);
    assert.equal(browserSummaries().length, 1);
    assert.deepEqual(openBrowserAnalysis(saved.id!).context, edited);
    for (let i = 0; i < 30; i++) {
      saveBrowserAnalysis({ ...data, repository: { ...data.repository, revision: String(i) } });
    }
    assert.equal(browserSummaries().length, 30);
    assert.throws(() => openBrowserAnalysis(saved.id!), /no longer saved/);
    storage.clear();
    assert.deepEqual(browserSummaries(), []);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('a nested sample only fetches its own supporting blobs while the explorer retains sibling paths', async () => {
  const sha = 'a'.repeat(40);
  const blob = (text: string) => ({ encoding: 'base64', content: Buffer.from(text).toString('base64') });
  const paths = ['angular/compose.yaml', 'angular/package.json', 'angular-other/requirements.txt',
    'nginx-nodejs-redis/compose.yaml', 'nginx-nodejs-redis/Dockerfile', 'README.md'];
  const steps = [
    { default_branch: 'main' }, { sha },
    { truncated: false, tree: paths.map(path => ({ path, type: 'blob', mode: '100644', sha, size: 80 })) },
    blob('services: {angular: {build: .}}'), blob('{"dependencies":{"@angular/core":"18"}}'),
  ];
  let calls = 0;
  const inspect = createRepositoryInspector({ enrich: true, fetch: async () => Response.json(steps[calls++]) });
  const result = await inspect(data.repository.url);
  assert.equal(calls, 5);
  assert.ok(result.repository.files.includes('angular-other/requirements.txt'));
  assert.deepEqual(result.repository.sources, [{ path: 'angular/package.json', facts: ['Angular'] }]);
});

test('old snapshots scope notes, AI candidates, matched files and fallback files to the selected project', () => {
  const sample: Analysis = {
    ...data, path: 'angular/compose.yaml', services: ['angular'],
    infrastructure: { services: [{ name: 'angular', buildDirectory: 'shared/ui' }], dependencies: [], findings: [] },
    repository: { ...data.repository,
      files: ['angular/compose.yaml','angular/package.json','nginx-nodejs-redis/angular.ts','angular-other/Dockerfile','shared/ui/angular.ts'],
      sources: [
        { path: 'angular/package.json', facts: ['Angular'] },
        { path: 'angular-other/Dockerfile', facts: ['Base image python', 'FastAPI', 'React'] },
      ],
    },
  };
  assert.match(suggestions(sample).architecture, /Angular/);
  assert.doesNotMatch(JSON.stringify(suggestions(sample)), /python|FastAPI|React/);
  assert.ok(candidates(sample, 'Angular').every(item => !item.key.includes('nginx')));
  for (const description of ['Angular', 'zzzz']) {
    const brief = buildBrief(sample, context, description);
    assert.ok(brief.report.files.includes('shared/ui/angular.ts'));
    assert.doesNotMatch(JSON.stringify(brief), /angular-other|nginx-nodejs-redis|python/);
  }
});

test('retry and recovery work overrides a misleading performance classification', () => {
  const description = 'Fix worker retries when Redis is unavailable and verify database writes';
  for (const ranking of [undefined, { ids: [0], focus: 'performance' }]) {
    const brief = buildBrief(data, context, description, ranking);
    assert.equal(brief.report.focus, 'reliability');
    assert.match(brief.report.nextStep, /backoff/);
    assert.match(brief.markdown, /write is committed exactly once/);
    assert.doesNotMatch(brief.markdown, /baseline/);
  }
  assert.match(buildBrief(data, context, 'Reduce Redis latency').report.nextStep, /baseline/);
});

test('source files outrank screenshots and housekeeping files with the same directory match', () => {
  const sample = { ...data, repository: { ...data.repository, files: ['web/demo.png', 'web/.gitignore', 'web/app.ts'] } };
  assert.equal(buildBrief(sample, context, 'Update web').report.files[1], 'web/app.ts');
});
