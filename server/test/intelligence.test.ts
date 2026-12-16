import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { rankingRouter } from '../src/ranking.js';
import { createRepositoryInspector } from '../src/compose-inspection.js';
import { buildBrief, generateBrief, type Analysis } from '../../client/src/brief.ts';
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
  app.use(express.json(), rankingRouter('test-key', async (_, options) => {
    assert.doesNotMatch(String(options?.body), /CANARY|test-key|database\/CANARY/);
    if (mode === 'timeout') throw new DOMException('timeout', 'TimeoutError');
    const content = JSON.stringify({ ids: mode === 'ok' ? [0] : [0, 999], focus: 'performance' });
    return Response.json({ choices: [{ message: { content } }] });
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const request = () => fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidates: labels, task }),
    });
    const response = await request();
    assert.equal(response.status, 200);
    assert.equal(buildBrief(data, context, task, await response.json()).report.generation, 'AI-assisted');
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
