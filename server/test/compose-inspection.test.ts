import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createComposeInspector } from '../src/compose-inspection.js';
import { createApp } from '../src/index.js';

const repository = 'https://github.com/octocat/example';
const github = 'https://api.github.com/repos/octocat/example';
const sha = 'a'.repeat(40);
const entry = (path: string, mode = '100644', type = 'blob') => ({ path, mode, type, sha });
const metadata = () => Response.json({ default_branch: 'release' });
const tree = (entries = [entry('compose.yaml')], truncated = false) =>
  Response.json({ tree: entries, truncated });
const blob = (source: string | Uint8Array) => {
  const bytes = typeof source === 'string' ? Buffer.from(source, 'utf8') : Buffer.from(source);
  return Response.json({ encoding: 'base64', content: bytes.toString('base64'), size: bytes.length });
};

function mockGithub(...responses: Response[]) {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    requests.push({ url: String(input), init });
    const response = responses.shift();
    assert.ok(response, 'unexpected GitHub request');
    return response;
  };
  return { requests, fetch, inspect: createComposeInspector({ fetch }) };
}

test('chooses the preferred root file and reads literal keys on the default branch', async () => {
  const { inspect, requests } = mockGithub(
    metadata(),
    tree([entry('deploy/compose.yaml'), entry('docker-compose.yml'), entry('compose.yml'), entry('compose.yaml')]),
    blob('x-base: &base {image: example}\nservices:\n  web: *base\n  123: {image: example}\nvolumes: {data: {}}'),
  );

  assert.deepEqual(await inspect(` ${repository}.git/ `), { path: 'compose.yaml', services: ['web', '123'] });
  assert.deepEqual(requests.map(({ url }) => url), [github, `${github}/git/trees/release?recursive=1`, `${github}/git/blobs/${sha}`]);
  assert.ok(requests.every(({ init }) => init?.redirect === 'error' && init.signal === requests[0].init?.signal));
});

test('ranks nested files by depth, filename, and then path', async () => {
  const { inspect } = mockGithub(metadata(), tree([
    entry('a/a/compose.yaml'), entry('a/compose.yml'), entry('z/compose.yaml'), entry('b/compose.yaml'),
  ]), blob('services: {worker: {}}'));

  assert.deepEqual(await inspect(repository), { path: 'b/compose.yaml', services: ['worker'] });
});

test('rejects unsupported repository URLs before contacting GitHub', async () => {
  const { inspect, requests } = mockGithub();
  for (const url of [
    'http://github.com/octocat/example', 'https://example.org/octocat/example',
    'https://user@github.com/octocat/example', 'https://github.com:443/octocat/example',
    `${repository}?`, `${repository}#`, `${repository}/tree/main`, `${repository}\\`,
    'https://github.com/octocat/%65xample', 'https://github.com/octocat/...git',
    `https://github.com/octocat/${'r'.repeat(101)}`,
  ]) {
    await assert.rejects(inspect(url), { code: 'invalid_url' });
  }
  assert.equal(requests.length, 0);
});

test('distinguishes inaccessible, empty, and incomplete repositories', async () => {
  const cases: Array<[Response[], string]> = [
    [[Response.json({}, { status: 404 })], 'repository_unavailable'],
    [[metadata(), Response.json({ message: 'Git Repository is empty.' }, { status: 409 })], 'compose_not_found'],
    [[metadata(), tree([entry('README.md')])], 'compose_not_found'],
    [[metadata(), tree([entry('compose.yaml')], true)], 'search_incomplete'],
    [[metadata(), Response.json({ message: 'Conflict' }, { status: 409 })], 'search_incomplete'],
  ];
  for (const [responses, code] of cases) {
    await assert.rejects(mockGithub(...responses).inspect(repository), { code });
  }
});

test('skips links and submodules and rejects an invalid blob identifier', async () => {
  const { inspect } = mockGithub(metadata(), tree([
    entry('compose.yaml', '120000'), entry('compose.yml', '160000', 'commit'), entry('deploy/docker-compose.yml', '100755'),
  ]), blob('services: {worker: {}}'));
  assert.equal((await inspect(repository)).path, 'deploy/docker-compose.yml');

  const invalid = mockGithub(metadata(), tree([{ ...entry('compose.yaml'), sha: 'invalid' }]));
  await assert.rejects(invalid.inspect(repository), { code: 'compose_unreadable' });
  assert.equal(invalid.requests.length, 2);
});

test('rejects redirects and caps decompressed GitHub responses', async () => {
  const redirected = mockGithub(new Response(null, { status: 302 }));
  await assert.rejects(redirected.inspect(repository), { code: 'github_unavailable' });
  assert.equal(redirected.requests.length, 1);

  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { controller.enqueue(new Uint8Array(128 * 1024)); },
    cancel() { cancelled = true; },
  });
  await assert.rejects(mockGithub(new Response(stream)).inspect(repository), { code: 'github_unavailable' });
  assert.equal(cancelled, true);
});

test('times out one lookup and refuses requests beyond the concurrency limit', async () => {
  const inspect = createComposeInspector({
    timeoutMs: 30,
    maxConcurrent: 1,
    fetch: async (_input, init) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      assert.ok(signal);
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  });
  const first = inspect(repository);
  const timeout = assert.rejects(first, { code: 'github_timeout' });
  await assert.rejects(inspect(repository), { code: 'server_busy' });
  await timeout;
});

test('pauses GitHub requests until the advertised retry or reset time', async () => {
  for (const headers of [{ 'Retry-After': '3' }, { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '103' }]) {
    let now = 100_000;
    const upstream = mockGithub(Response.json({}, { status: 403, headers }), metadata(), tree(), blob('services: {}'));
    const inspect = createComposeInspector({ fetch: upstream.fetch, now: () => now });
    await assert.rejects(inspect(repository), { code: 'github_rate_limited' });
    await assert.rejects(inspect(repository), { code: 'github_rate_limited' });
    assert.equal(upstream.requests.length, 1);
    now += 3000;
    assert.deepEqual(await inspect(repository), { path: 'compose.yaml', services: [] });
  }
});

test('rejects invalid YAML, unsafe service keys, and files over the decoded limit', async () => {
  const invalid = [
    'services: {web: [}', 'services: {web: {}, web: {}}', 'services: []',
    'x: &services {web: {}}\nservices: *services',
    'services: {}\n---\nservices: {}', 'services: {"": {}}',
    `services: {${'a'.repeat(257)}: {}}`, 'services: {"<<": {web: {}}}',
    Buffer.from([0xff]), Buffer.alloc(1024 * 1024 + 1),
  ];
  for (const source of invalid) {
    await assert.rejects(mockGithub(metadata(), tree(), blob(source)).inspect(repository), { code: 'compose_unreadable' });
  }
});

test('serves typed errors and successful results while retaining the health route', async (t) => {
  const upstream = mockGithub(Response.json({}, { status: 404 }), metadata(), tree([]), metadata(), tree(), blob('services: {web: {}}'));
  const server = createApp(upstream.inspect).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const submit = (body: string, contentType = 'application/json') => fetch(`${origin}/api/compose/services`, {
    method: 'POST', headers: { 'Content-Type': contentType }, body,
  });

  for (const [body, status, code] of [
    ['{', 400, 'invalid_body'],
    [JSON.stringify({ url: repository, extra: true }), 400, 'invalid_body'],
    [JSON.stringify({ url: 'x'.repeat(5000) }), 413, 'body_too_large'],
    [JSON.stringify({ url: 'https://example.org' }), 400, 'invalid_url'],
    [JSON.stringify({ url: repository }), 404, 'repository_unavailable'],
    [JSON.stringify({ url: repository }), 404, 'compose_not_found'],
  ] as const) {
    const result = await submit(body);
    assert.equal(result.status, status);
    assert.equal((await result.json()).error, code);
  }
  const success = await submit(JSON.stringify({ url: repository }));
  assert.equal(success.status, 200);
  assert.deepEqual(await success.json(), { path: 'compose.yaml', services: ['web'] });
  assert.deepEqual(await (await fetch(`${origin}/api/health`)).json(), { status: 'ok' });
});
