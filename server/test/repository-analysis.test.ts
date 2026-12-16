import assert from 'node:assert/strict';
import test from 'node:test';
import { createRepositoryInspector } from '../src/compose-inspection.js';

const repository = 'https://github.com/example/stack';
const composePath = 'deploy/compose.yaml';
const sha = 'c'.repeat(40);

function fixture(compose: string, entries: string[] = []) {
  const source = Buffer.from(compose);
  const upstream = [
    Response.json({ default_branch: 'release/next', description: 'Example deployment', language: 'TypeScript' }),
    Response.json({ truncated: false, tree: [composePath, ...entries].map((path) => ({
      path, mode: '100644', type: 'blob', sha,
    })) }),
    Response.json({ encoding: 'base64', size: source.byteLength, content: source.toString('base64') }),
  ];
  const requests: string[] = [];
  const inspect = createRepositoryInspector({ fetch: async (url) => {
    requests.push(String(url));
    const response = upstream.shift();
    assert.ok(response, 'inspection should use the existing three GitHub requests');
    return response;
  } });
  return { inspect, requests };
}

test('lists the preferred Compose source, literal services, repository files, and technology hints', async () => {
  const { inspect, requests } = fixture('services: {web: {image: nginx:1.27}, worker: {build: .}}', [
    'client/src/main.tsx', 'client/package.json', 'Dockerfile', '.github/workflows/test.yml',
    'README.md', 'infra/main.tf', 'client/package.json',
  ]);
  const result = await inspect(`${repository}.git/`);
  assert.equal(result.path, composePath);
  assert.deepEqual(result.services, ['web', 'worker']);
  assert.deepEqual(result.infrastructure.services, [{ name: 'web', image: 'nginx:1.27' }, { name: 'worker' }]);
  assert.deepEqual(result.repository, {
    name: 'example/stack', url: repository, branch: 'release/next', description: 'Example deployment',
    language: 'TypeScript',
    files: [composePath, 'Dockerfile', 'client/package.json', '.github/workflows/test.yml',
      'README.md', 'infra/main.tf', 'client/src/main.tsx'],
    technologies: ['Docker Compose', 'TypeScript', 'Node.js', 'Docker', 'GitHub Actions', 'Terraform'],
  });
  assert.match(requests[1], /\/git\/trees\/release%2Fnext\?recursive=1$/);
});
