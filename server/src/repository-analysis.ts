import { isMap, isScalar, isSeq, type YAMLMap } from 'yaml';

const maxFiles = 120;
const maxEdges = 1024;
const maxFindings = 100;

export interface RepositoryDetails {
  name: string;
  url: string;
  branch: string;
  description: string;
  language: string | null;
  files: string[];
  technologies: string[];
}

export interface InfrastructureService {
  name: string;
  image?: string;
}

export interface ServiceDependency {
  from: string;
  to: string;
}

export interface DeploymentFinding {
  id: string;
  severity: 'high' | 'medium' | 'low';
  title: string;
  service?: string;
  evidence: string;
  path: string;
  recommendation: string;
}

export interface InfrastructureDetails {
  services: InfrastructureService[];
  dependencies: ServiceDependency[];
  findings: DeploymentFinding[];
}

const manifestTechnologies = new Map([
  ['package.json', 'Node.js'], ['deno.json', 'Deno'], ['deno.jsonc', 'Deno'],
  ['pyproject.toml', 'Python'], ['requirements.txt', 'Python'], ['go.mod', 'Go'],
  ['pom.xml', 'Maven'], ['build.gradle', 'Gradle'], ['build.gradle.kts', 'Gradle'],
  ['cargo.toml', 'Rust'], ['gemfile', 'Ruby'], ['composer.json', 'PHP'],
]);

function fileName(file: string) {
  return file.slice(file.lastIndexOf('/') + 1).toLowerCase();
}

function compareText(left: string, right: string) {
  return left < right ? -1 : Number(left > right);
}

function isDockerfile(name: string) {
  return name === 'dockerfile' || name.startsWith('dockerfile.') || name.endsWith('.dockerfile');
}

function isWorkflow(file: string) {
  return file.startsWith('.github/workflows/') && /\.ya?ml$/i.test(file);
}

function filePriority(file: string) {
  const name = fileName(file);
  if (manifestTechnologies.has(name) || isDockerfile(name) || isWorkflow(file)) return 0;
  if (/^readme(?:\.|$)/.test(name) || /^(?:docker-)?compose\.ya?ml$/.test(name)) return 1;
  return 2;
}

function regularPaths(entries: unknown[]) {
  return entries.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null || !('path' in entry) || !('type' in entry)
      || !('mode' in entry) || entry.type !== 'blob' || (entry.mode !== '100644' && entry.mode !== '100755')
      || typeof entry.path !== 'string' || entry.path.length > 320 || /[\u0000-\u001f\u007f]/.test(entry.path)) {
      return [];
    }
    return [entry.path];
  });
}

function boundedText(value: unknown, maxLength: number) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, maxLength) : '';
}

export function describeRepository(
  name: string,
  branch: string,
  metadata: Record<string, unknown>,
  entries: unknown[],
  composePath: string,
): RepositoryDetails {
  const files = regularPaths(entries);
  const language = boundedText(metadata.language, 64) || null;
  const technologies = new Set(['Docker Compose']);
  if (language) technologies.add(language);

  for (const file of files) {
    const name = fileName(file);
    const manifest = manifestTechnologies.get(name);
    if (manifest) technologies.add(manifest);
    if (isDockerfile(name)) technologies.add('Docker');
    if (isWorkflow(file)) technologies.add('GitHub Actions');
    if (/\.csproj$/.test(name)) technologies.add('.NET');
    if (/\.tf$/.test(name)) technologies.add('Terraform');
  }

  const candidates = [...new Set(files.filter((file) => file !== composePath))].map((file) => ({
    file, priority: filePriority(file), depth: file.split('/').length,
  }));
  candidates.sort((a, b) => a.priority - b.priority || a.depth - b.depth || compareText(a.file, b.file));

  return {
    name,
    url: `https://github.com/${name}`,
    branch,
    description: boundedText(metadata.description, 300),
    language,
    files: [composePath, ...candidates.slice(0, maxFiles - 1).map(({ file }) => file)],
    technologies: [...technologies],
  };
}

function literal(node: unknown) {
  return isScalar(node) && !node.tag ? node.value : undefined;
}

export function literalServiceName(node: unknown) {
  const name = literal(node);
  return typeof name === 'string' && /^[a-z\d._-]{1,256}$/i.test(name) ? name : undefined;
}

function literalMap(node: unknown) {
  return isMap(node) && !node.tag ? node : undefined;
}

function referenceTargets(node: unknown) {
  const dependencies = new Map<string, boolean>();
  if (isSeq(node) && !node.tag) {
    for (const item of node.items) {
      const name = literalServiceName(item);
      if (name) dependencies.set(name, true);
    }
  } else {
    for (const { key, value } of literalMap(node)?.items ?? []) {
      const name = literalServiceName(key);
      const options = literalMap(value);
      if (name && options) dependencies.set(name, literal(options.get('required', true)) !== false);
    }
  }
  return dependencies;
}

function dockerSocketMounted(node: unknown) {
  if (!isSeq(node) || node.tag) return false;
  return node.items.some((item) => {
    const short = literal(item);
    const long = literalMap(item);
    const source = typeof short === 'string' ? short.split(':', 1)[0]
      : literal(long?.get('type', true)) === 'bind' ? literal(long?.get('source', true)) : undefined;
    return source === '/var/run/docker.sock' || source === '/run/docker.sock';
  });
}

function serviceImage(node: unknown) {
  const image = literal(node);
  // Only return literal image references. Environment and credential-like strings stay in the source.
  return typeof image === 'string' && image.length <= 256
    && /^[a-z\d][a-z\d._:/-]*(?:@sha256:[a-f\d]{64})?$/i.test(image) ? image : undefined;
}
