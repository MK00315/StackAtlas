import { projectFilter } from './shared/project.js';
import { signals, selectSources } from './signals.js';
import { isMap, parseDocument, type YAMLMap } from 'yaml';
import {
  analyseInfrastructure, describeRepository, literalServiceName,
  type InfrastructureDetails, type RepositoryDetails,
} from './repository-analysis.js';

const githubOrigin = 'https://api.github.com';
const composeNames = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];
const composeBytes = 1024 * 1024;
const metadataBytes = 256 * 1024;
const treeBytes = 8 * 1024 * 1024;
const blobResponseBytes = 2 * 1024 * 1024;
const maxServices = 256;

const errors = {
  invalid_url: [400, 'Enter a public GitHub repository URL.'],
  repository_unavailable: [404, 'Couldn’t open this repository. Check that it exists and is public.'],
  compose_not_found: [404, 'No Docker Compose file was found on the default branch.'],
  search_incomplete: [502, 'Couldn’t finish searching the default branch for a Docker Compose file.'],
  compose_unreadable: [422, 'Couldn’t read service names from the Docker Compose file.'],
  github_unavailable: [502, 'Couldn’t reach GitHub. Try again shortly.'],
  github_timeout: [504, 'GitHub took too long to respond. Try again shortly.'],
  github_rate_limited: [503, 'GitHub is temporarily limiting requests. Try again later.'],
  server_busy: [503, 'StackAtlas is busy checking other repositories. Try again shortly.'],
} as const;

type ErrorCode = keyof typeof errors;

export class ComposeInspectionError extends Error {
  readonly status: number;

  constructor(readonly code: ErrorCode) {
    const [status, message] = errors[code];
    super(message);
    this.status = status;
  }
}

export interface ComposeInspection {
  path: string;
  services: string[];
}

export interface RepositoryInspection extends ComposeInspection {
  repository: RepositoryDetails;
  infrastructure: InfrastructureDetails;
}

interface InspectionSource extends ComposeInspection {
  repositoryName: string;
  branch: string;
  metadata: Record<string, unknown>;
  entries: unknown[];
  compose: YAMLMap;
}

interface InspectorOptions {
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  timeoutMs?: number;
  maxConcurrent?: number;
  enrich?: boolean;
}

function repositoryPath(input: string) {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/?$/i.exec(input.trim());
  if (!match) {
    throw new ComposeInspectionError('invalid_url');
  }

  const [, owner, rawRepository] = match;
  const repository = rawRepository.replace(/\.git$/i, '');
  if (!/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(owner)
    || !/^[a-z\d._-]{1,100}$/i.test(repository)
    || repository === '.' || repository === '..') {
    throw new ComposeInspectionError('invalid_url');
  }
  return `/repos/${owner}/${repository}`;
}

function jsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readResponse(response: Response, maxBytes: number) {
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error('GitHub returned no response body.');
  }

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => {});
        throw new Error('GitHub response exceeded the byte limit.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const result: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)));
  if (!jsonObject(result)) {
    throw new Error('GitHub returned an unexpected response.');
  }
  return result;
}

function selectComposeFile(entries: unknown[]) {
  const candidates = entries.flatMap((entry) => {
    if (!jsonObject(entry) || typeof entry.path !== 'string' || entry.type !== 'blob'
      || (entry.mode !== '100644' && entry.mode !== '100755')
      || entry.path.length > 1024 || /[\u0000-\u001f\u007f]/.test(entry.path)) {
      return [];
    }
    const segments = entry.path.split('/');
    const priority = composeNames.indexOf(segments[segments.length - 1]);
    return priority < 0 ? [] : [{ path: entry.path, sha: entry.sha, size: entry.size, depth: segments.length, priority }];
  });

  candidates.sort((a, b) => a.depth - b.depth || a.priority - b.priority
    || (a.path < b.path ? -1 : Number(a.path > b.path)));
  return candidates[0];
}

function parseCompose(blob: Record<string, unknown>) {
  if (blob.encoding !== 'base64' || typeof blob.content !== 'string'
    || (typeof blob.size === 'number' && blob.size > composeBytes)) {
    throw new ComposeInspectionError('compose_unreadable');
  }

  const encoded = blob.content.replace(/[\r\n]/g, '');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > composeBytes || bytes.toString('base64') !== encoded) {
    throw new ComposeInspectionError('compose_unreadable');
  }

  const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const document = parseDocument(source, {
    stringKeys: true,
    uniqueKeys: true,
    merge: false,
    resolveKnownTags: false,
    prettyErrors: false,
  });
  const compose = document.get('services', true);
  if (document.errors.length > 0 || !isMap(document.contents) || document.contents.tag
    || !isMap(compose) || compose.tag || compose.items.length > maxServices) {
    throw new ComposeInspectionError('compose_unreadable');
  }

  const services = compose.items.map(({ key }) => {
    const name = literalServiceName(key);
    if (!name) {
      throw new ComposeInspectionError('compose_unreadable');
    }
    return name;
  });
  return { compose, services };
}

function createInspector<Result>(project: (source: InspectionSource) => Result, {
  fetch = globalThis.fetch,
  now = Date.now,
  timeoutMs = 8000,
  maxConcurrent = 4,
  enrich = false,
}: InspectorOptions) {
  const cache = new Map<string, { expires: number; result: Result }>();
  let active = 0;
  let waitUntil = 0;

  async function get(path: string, signal: AbortSignal, maxBytes: number, failure: ErrorCode) {
    if (now() < waitUntil) {
      throw new ComposeInspectionError('github_rate_limited');
    }

    try {
      const response = await fetch(`${githubOrigin}${path}`, {
        signal,
        redirect: 'error',
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'StackAtlas' },
      });
      const status = response.status;
      const remaining = response.headers.get('x-ratelimit-remaining');
      const retryAfter = response.headers.get('retry-after');
      const resetAt = Number(response.headers.get('x-ratelimit-reset')) * 1000;
      const headersShowRateLimit = status === 429 || (status === 403 && (remaining === '0' || retryAfter !== null));
      let body: Record<string, unknown>;
      if (response.ok || status === 409 || (status === 403 && !headersShowRateLimit)) {
        body = await readResponse(response, maxBytes);
      } else {
        void response.body?.cancel().catch(() => {});
        body = {};
      }

      const limited = headersShowRateLimit || (status === 403 && typeof body.message === 'string'
        && /rate limit/i.test(body.message));
      if (limited || remaining === '0') {
        const time = now();
        let advertisedTime = 0;
        if (retryAfter !== null && /^\d+$/.test(retryAfter)) {
          advertisedTime = time + Number(retryAfter) * 1000;
        } else if (remaining === '0') {
          advertisedTime = resetAt;
        }
        const cooldownEnd = Number.isFinite(advertisedTime) && advertisedTime > time ? advertisedTime : time + 60_000;
        waitUntil = Math.max(waitUntil, cooldownEnd);
      }
      if (limited) throw new ComposeInspectionError('github_rate_limited');
      return { status, ok: response.ok, body };
    } catch (error) {
      if (signal.aborted) throw new ComposeInspectionError('github_timeout');
      if (error instanceof ComposeInspectionError) throw error;
      throw new ComposeInspectionError(failure);
    }
  }

  async function inspect(repositoryUrl: string, refresh = false): Promise<Result> {
    const path = repositoryPath(repositoryUrl);
    const cached = cache.get(path);
    if (!refresh && cached && cached.expires > now()) return cached.result;
    if (now() < waitUntil) throw new ComposeInspectionError('github_rate_limited');
    if (active >= maxConcurrent) throw new ComposeInspectionError('server_busy');

    active += 1;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const { signal } = controller;
    try {
      const metadata = await get(path, signal, metadataBytes, 'github_unavailable');
      if (metadata.status === 404 || metadata.status === 403 || metadata.body.private === true) {
        throw new ComposeInspectionError('repository_unavailable');
      }
      const branch = metadata.body.default_branch;
      if (!metadata.ok || typeof branch !== 'string' || !branch || branch === '.' || branch === '..') {
        throw new ComposeInspectionError('github_unavailable');
      }

      let revision: string | undefined;
      if (enrich) {
        const ref = await get(path + '/commits/' + encodeURIComponent(branch), signal, treeBytes, 'search_incomplete');
        if (!ref.ok || typeof ref.body.sha !== 'string' || !/^[a-f0-9]{40}$/i.test(ref.body.sha)) {
          throw new ComposeInspectionError('search_incomplete');
        }
        revision = ref.body.sha;
      }
      const tree = await get(`${path}/git/trees/${encodeURIComponent(revision ?? branch)}?recursive=1`, signal, treeBytes, 'search_incomplete');
      if (tree.status === 409 && tree.body.message === 'Git Repository is empty.') {
        throw new ComposeInspectionError('compose_not_found');
      }
      if (!tree.ok || tree.body.truncated !== false || !Array.isArray(tree.body.tree)) {
        throw new ComposeInspectionError('search_incomplete');
      }

      const file = selectComposeFile(tree.body.tree);
      if (!file) throw new ComposeInspectionError('compose_not_found');
      if (typeof file.sha !== 'string' || !/^[a-f\d]{40}$/i.test(file.sha)
        || (typeof file.size === 'number' && file.size > composeBytes)) {
        throw new ComposeInspectionError('compose_unreadable');
      }

      const blob = await get(`${path}/git/blobs/${file.sha}`, signal, blobResponseBytes, 'compose_unreadable');
      if (!blob.ok) throw new ComposeInspectionError('compose_unreadable');
      let parsed: ReturnType<typeof parseCompose>;
      try {
        parsed = parseCompose(blob.body);
      } catch {
        throw new ComposeInspectionError('compose_unreadable');
      }
      const result = project({
        ...parsed,
        path: file.path,
        repositoryName: path.slice('/repos/'.length),
        branch,
        metadata: metadata.body,
        entries: tree.body.tree,
      });
      if (revision) {
        const { repository, infrastructure } = result as RepositoryInspection;
        repository.revision = revision;
        repository.inspectedAt = new Date(now()).toISOString();
        const belongs = projectFilter(file.path, infrastructure.services, repository.files);
        const sources = selectSources(tree.body.tree, repository.files.filter(belongs));
        const facts = await Promise.all(sources.map(async ({ path: filePath, sha }) => {
          try {
            const response = await get(path + '/git/blobs/' + sha, signal, 100000, 'compose_unreadable');
            const { content, encoding } = response.body;
            if (!response.ok || encoding !== 'base64' || typeof content !== 'string') return [];
            const bytes = Buffer.from(content, 'base64');
            if (bytes.length > 65536) return [];
            return [{ path: filePath, facts: signals(filePath, bytes.toString('utf8')) }];
          } catch {
            return [];
          }
        }));
        repository.sources = facts.flat();
        repository.skippedSources = sources.length - repository.sources.length;
        if (!repository.skippedSources) {
          if (cache.size >= 16) cache.delete(cache.keys().next().value!);
          cache.set(path, { expires: now() + 60000, result });
        }
      }
      return result;
    } finally {
      clearTimeout(timeout);
      active -= 1;
    }
  }
  return inspect;
}

export function createComposeInspector(options: InspectorOptions = {}) {
  return createInspector<ComposeInspection>(({ path, services }) => ({ path, services }), options);
}

export function createRepositoryInspector(options: InspectorOptions = {}) {
  return createInspector<RepositoryInspection>(({ path, services, repositoryName, branch, metadata, entries, compose }) => {
    const infrastructure = analyseInfrastructure(compose, services, path);
    return {
      path, services, infrastructure,
      repository: describeRepository(repositoryName, branch, metadata, entries, path, infrastructure.services),
    };
  }, options);
}
