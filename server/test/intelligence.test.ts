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
