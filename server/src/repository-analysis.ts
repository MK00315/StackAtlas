import { projectFilter } from './shared/project.js';
import { posix } from 'node:path';
import { isMap, isScalar, isSeq, type YAMLMap } from 'yaml';

const maxFiles = 600;
const maxEdges = 1024;
const maxFindings = 100;

export interface RepositoryDetails {
  revision?: string;
  inspectedAt?: string;
  sources?: { path: string; facts: string[] }[];
  skippedSources?: number;
  name: string;
  url: string;
  branch: string;
  description: string;
  language: string | null;
  files: string[];
  totalFiles?: number;
  technologies: string[];
}

export interface InfrastructureService {
  name: string;
  image?: string;
  buildDirectory?: string;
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
  linkedServices?: ServiceDependency[];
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
  services: InfrastructureService[],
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

  const belongs = projectFilter(composePath, services, files);
  const candidates = [...new Set(files.filter((file) => file !== composePath))].map((file) => ({
    file, outside: Number(!belongs(file)), priority: filePriority(file), depth: file.split('/').length,
  }));
  candidates.sort((a, b) => a.outside - b.outside || a.priority - b.priority || a.depth - b.depth || compareText(a.file, b.file));

  return {
    name,
    url: `https://github.com/${name}`,
    branch,
    description: boundedText(metadata.description, 300),
    language,
    ...(candidates.length >= maxFiles ? { totalFiles: candidates.length + 1 } : {}),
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

function cycleGroups(graph: Map<string, string[]>) {
  const stack: string[] = [];
  const active = new Set<string>();
  const indexes = new Map<string, number>();
  const low = new Map<string, number>();
  const groups: string[][] = [];

  function visit(name: string) {
    const index = indexes.size;
    indexes.set(name, index);
    low.set(name, index);
    stack.push(name);
    active.add(name);

    for (const dependency of graph.get(name) ?? []) {
      if (!indexes.has(dependency)) {
        visit(dependency);
        low.set(name, Math.min(low.get(name)!, low.get(dependency)!));
      } else if (active.has(dependency)) {
        low.set(name, Math.min(low.get(name)!, indexes.get(dependency)!));
      }
    }

    if (low.get(name) !== index) return;
    const group: string[] = [];
    while (stack.length > 0) {
      const next = stack.pop()!;
      active.delete(next);
      group.push(next);
      if (next === name) break;
    }
    if (group.length > 1 || graph.get(name)?.includes(name)) groups.push(group.sort(compareText));
  }

  for (const service of graph.keys()) if (!indexes.has(service)) visit(service);
  return groups;
}

function cycleWitness(group: string[], graph: Map<string, string[]>) {
  const [first] = group;
  const members = new Set(group);
  const predecessor = new Map<string, string | null>([[first, null]]);
  const queue = [first];

  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    const targets = (graph.get(current) ?? []).filter((target) => members.has(target)).sort(compareText);
    for (const target of targets) {
      if (target === first) {
        const route = [first];
        for (let node: string | null = current; node !== null; node = predecessor.get(node) ?? null) {
          route.push(node);
        }
        return route.reverse();
      }
      if (!predecessor.has(target)) {
        predecessor.set(target, current);
        queue.push(target);
      }
    }
  }
  return [];
}

export function analyseInfrastructure(compose: YAMLMap, names: string[], path: string): InfrastructureDetails {
  const knownServices = new Set(names);
  const graph = new Map<string, string[]>();
  const dependencies: ServiceDependency[] = [];
  const linkedServices: ServiceDependency[] = [];
  const findings: DeploymentFinding[] = [];
  let edgesOmitted = false;

  const addFinding = (item: Omit<DeploymentFinding, 'path'>) => findings.push({ ...item, path });

  const services = names.map((name): InfrastructureService => {
    const config = literalMap(compose.get(name, true));
    const image = serviceImage(config?.get('image', true));
    const references = referenceTargets(config?.get('depends_on', true));
    const links = config?.get('links', true);
    if (isSeq(links) && !links.tag) {
      const seen = new Set<string>();
      for (const item of links.items) {
        const link = literal(item);
        if (typeof link !== 'string' || !/^[a-z0-9._-]+(?::[a-z0-9._-]+)?$/i.test(link)) continue;
        const target = link.split(':')[0];
        if (!knownServices.has(target) || seen.has(target) || references.has(target) || target === name) continue;
        seen.add(target);
        if (linkedServices.length < maxEdges) linkedServices.push({ from: name, to: target });
        else edgesOmitted = true;
      }
    }
    const targets: string[] = [];
    const unresolved: string[] = [];
    graph.set(name, targets);

    for (const [dependency, required] of references) {
      if (knownServices.has(dependency)) {
        targets.push(dependency);
        if (dependencies.length < maxEdges) dependencies.push({ from: name, to: dependency });
        else edgesOmitted = true;
      } else if (required) {
        unresolved.push(dependency);
      }
    }

    if (unresolved.length > 0) addFinding({
      id: `missing-dependency:${name}`, severity: 'medium', service: name,
      title: 'Dependency is missing from this file',
      evidence: `depends_on references ${unresolved.slice(0, 4).join(', ')}${unresolved.length > 4 ? ' and others' : ''}.`,
      recommendation: 'Check that the service names match the intended Compose configuration.',
    });

    if (literal(config?.get('privileged', true)) === true) addFinding({
      id: `privileged:${name}`, severity: 'high', service: name,
      title: 'Container requests elevated privileges', evidence: 'privileged: true',
      recommendation: 'Remove privileged mode where possible and grant only the capabilities the service needs.',
    });

    if (dockerSocketMounted(config?.get('volumes', true))) addFinding({
      id: `docker-socket:${name}`, severity: 'high', service: name,
      title: 'Host Docker socket mounted', evidence: 'A volume maps the host Docker socket into this service.',
      recommendation: 'Review whether the service needs Docker daemon access and restrict how that access is granted.',
    });

    if (literal(config?.get('network_mode', true)) === 'host') addFinding({
      id: `host-network:${name}`, severity: 'medium', service: name,
      title: 'Service shares the host network', evidence: 'network_mode: host',
      recommendation: 'Use a Compose network and publish only the ports that need host access.',
    });

    const imageName = image?.split('/').at(-1);
    if (image && imageName && config?.get('build', true) === undefined
      && !imageName.includes('@') && (!imageName.includes(':') || imageName.endsWith(':latest'))) addFinding({
      id: `floating-image:${name}`, severity: 'low', service: name,
      title: 'Image uses a floating version', evidence: `image: ${image}`,
      recommendation: 'Use an explicit version or image digest for reproducible deployments.',
    });

    const service: InfrastructureService = image ? { name, image } : { name };
    const build = config?.get('build', true);
    const directory = literal(build) ?? literal(literalMap(build)?.get('context', true));
    if (typeof directory === 'string' && /^[a-zA-Z0-9._ /-]{1,240}$/.test(directory) && !directory.startsWith('/')) {
      const relative = posix.join(posix.dirname(path), directory).replace(/\/$/, '');
      if (relative && relative !== '.' && relative !== '..' && !relative.startsWith('../')) {
        service.buildDirectory = relative;
      }
    }
    return service;
  });

  for (const cycle of cycleGroups(graph)) {
    const route = cycleWitness(cycle, graph);
    addFinding({
      id: `dependency-cycle:${cycle[0]}`, severity: 'high', service: cycle[0],
      title: 'Compose service dependency cycle',
      evidence: `depends_on: ${route.slice(0, 5).join(' → ')}${route.length > 5 ? ' → …' : ''}`,
      recommendation: 'Break the cycle by removing or redesigning one of the startup dependencies.',
    });
  }

  const severity = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => severity[a.severity] - severity[b.severity] || compareText(a.id, b.id));
  if (edgesOmitted || findings.length > maxFindings) {
    findings.splice(maxFindings - 1);
    addFinding({
      id: 'analysis-limit', severity: 'low', title: 'Some report details were omitted',
      evidence: 'This Compose file exceeds StackAtlas’s report size limits.',
      recommendation: 'Review the source file for the full configuration.',
    });
  }
  return { services, dependencies, findings, ...(linkedServices.length ? { linkedServices } : {}) };
}
