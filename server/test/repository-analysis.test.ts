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
  assert.deepEqual(result.infrastructure.services, [{ name: 'web', image: 'nginx:1.27' }, { name: 'worker', buildDirectory: 'deploy' }]);
  assert.deepEqual(result.repository, {
    name: 'example/stack', url: repository, branch: 'release/next', description: 'Example deployment',
    language: 'TypeScript',
    files: [composePath, 'Dockerfile', 'client/package.json', '.github/workflows/test.yml',
      'README.md', 'infra/main.tf', 'client/src/main.tsx'],
    technologies: ['Docker Compose', 'TypeScript', 'Node.js', 'Docker', 'GitHub Actions', 'Terraform'],
  });
  assert.match(requests[1], /\/git\/trees\/release%2Fnext\?recursive=1$/);
});

test('extracts both dependence syntaxes, deduplicates edges, and reports cycles and missing required services', async () => {
  const { inspect } = fixture(`services:
  web:
    depends_on: [api, api, worker]
  api:
    depends_on:
      web: {condition: service_started}
      cache: {required: false}
      db: {condition: service_healthy}
  worker:
    depends_on: [worker]
`);
  const { infrastructure } = await inspect(repository);
  assert.deepEqual(infrastructure.dependencies, [
    { from: 'web', to: 'api' }, { from: 'web', to: 'worker' },
    { from: 'api', to: 'web' }, { from: 'worker', to: 'worker' },
  ]);
  assert.deepEqual(infrastructure.findings.map(({ id, severity, path }) => [id, severity, path]), [
    ['dependency-cycle:api', 'high', composePath], ['dependency-cycle:worker', 'high', composePath],
    ['missing-dependency:api', 'medium', composePath],
  ]);
  assert.equal(infrastructure.findings[0].evidence, 'depends_on: api → web → api');
  assert.equal(infrastructure.findings[1].evidence, 'depends_on: worker → worker');
  assert.equal(infrastructure.findings.at(-1)?.evidence, 'depends_on references db.');
});

test('reports only literal configuration evidence and leaves environment values and aliases out of the result', async () => {
  const { inspect } = fixture(`x-runtime: &runtime
  privileged: true
x-dependencies: &ignored-dependencies [proxy]
services:
  proxy:
    image: registry.example:5000/nginx:latest
    privileged: true
    network_mode: host
    volumes:
      - type: bind
        source: /var/run/docker.sock
        target: /var/run/docker.sock
    environment: {SAMPLE_TOKEN: fixture-value-must-not-leak}
  alias: *runtime
  app:
    build: .
    image: app
    depends_on: *ignored-dependencies
  db:
    image: postgres@sha256:${'f'.repeat(64)}
`);
  const { infrastructure } = await inspect(repository);
  assert.deepEqual(infrastructure.findings.map(({ id, path }) => [id, path]), [
    ['docker-socket:proxy', composePath], ['privileged:proxy', composePath],
    ['host-network:proxy', composePath], ['floating-image:proxy', composePath],
  ]);
  assert.deepEqual(infrastructure.dependencies, []);
  assert.doesNotMatch(JSON.stringify(infrastructure), /SAMPLE_TOKEN|fixture-value-must-not-leak/);
});

test('links suggest runtime connections without adding declared dependency edges', async () => {
  const { inspect } = fixture('services: {web: {links: ["db:alias", db, unknown]}, db: {image: mysql}}');
  const { infrastructure } = await inspect(repository);
  assert.deepEqual(infrastructure.linkedServices, [{ from: 'web', to: 'db' }]);
  assert.deepEqual(infrastructure.dependencies, []);
});

test('large repositories expose the total and prioritize manifests within the path limit', async () => {
  const paths = Array.from({ length: 1200 }, (_, i) => 'src/component-' + i + '.ts');
  const { inspect } = fixture('services: {app: {build: {context: "../src"}}}', [...paths, 'src/package.json']);
  const result = await inspect(repository);
  assert.equal(result.repository.totalFiles, 1202);
  assert.equal(result.repository.files.length, 600);
  assert.deepEqual(result.repository.files.slice(0, 2), [composePath, 'src/package.json']);
  assert.equal(result.infrastructure.services[0].buildDirectory, 'src');
});
