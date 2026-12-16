import { isMap, isScalar, parseDocument } from 'yaml';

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

interface InspectorOptions {
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  timeoutMs?: number;
  maxConcurrent?: number;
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
