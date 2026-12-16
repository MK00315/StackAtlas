import { projectFilter } from '../../server/src/shared/project.ts';
import type { Analysis } from './brief';

const concepts = [
  'database databases db sql mysql mariadb postgres postgresql mongodb mongo sqlite prisma mongoose schema migration migrations',
  'cache caching redis memcached',
  'queue broker rabbitmq kafka worker jobs messaging',
  'frontend ui web client react vue angular vite next css components',
  'backend api server express flask django fastapi routes controllers',
  'proxy ingress nginx traefik gateway routing tls https',
  'authentication auth login session oauth jwt permissions',
  'deploy deployment delivery docker compose dockerfile container containers kubernetes workflows ci cd',
  'test tests testing spec jest vitest pytest',
  'configuration config settings environment env',
  'storage volume volumes persistence disk',
  'performance latency speed scaling scalability optimization',
  'security privileges privileged permissions socket',
  'observability logging logs metrics monitoring prometheus grafana',
].map(group => group.split(' '));

const ignore = new Set('add and change feature for from into the this update using with improve fix review how should our new'.split(' '));

const products = new Set(('mysql mariadb postgres mongodb sqlite redis memcached kafka rabbitmq ' +
  'react vue angular vite express flask django fastapi nginx traefik jest vitest pytest prometheus grafana').split(' '));

function tokens(input: string) {
  const normalized = input.replace(/mysql|postgres(?:ql)?|mongo(?:db)?|sqlite|fastapi|rabbitmq|mariadb/gi,
    word => word.toLowerCase().replace('postgresql', 'postgres').replace(/^mongo$/, 'mongodb'));
  return new Set((normalized.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter(word => word.length > 1 && !ignore.has(word)));
}

// Reapply the filter for snapshots saved before project scoping was introduced.
export function projectEvidence(data: Analysis) {
  const belongs = projectFilter(data.path, data.infrastructure.services, data.repository.files);
  return {
    files: data.repository.files.filter(belongs),
    sources: (data.repository.sources ?? []).filter(source => belongs(source.path)),
  };
}

export function evidence(data: Analysis) {
  const { infrastructure } = data;
  const repository = projectEvidence(data);
  const items = [
    ...infrastructure.services.map(item => ({ kind: 'service', key: item.name, text: item.name + ' ' + (item.image ?? '') })),
    ...infrastructure.findings.map(item => ({ kind: 'finding', key: item.id, text: [item.title, item.service, item.evidence].join(' ') })),
    ...repository.files.map(path => ({
      kind: 'file', key: path,
      text: path.replace(/\.[a-z0-9]{1,6}$/i, '') + ' ' + (repository.sources?.find(source => source.path === path)?.facts.join(' ') ?? ''),
    })),
  ];
  return items.map(item => {
    const words = tokens(item.text);
    const groups = concepts.filter(group => group.some(word => words.has(word)));
    const labels = groups.flatMap(group => [group[0], ...group.filter(word => words.has(word))]);
    return { ...item, words, groups, label: labels.length ? item.kind + ' ' + [...new Set(labels)].join(' ') : '' };
  });
}

function filePriority(item: { kind: string; key: string }) {
  if (item.kind !== 'file') return 0;
  const name = item.key.split('/').at(-1)!;
  if (/\.(png|jpe?g|gif|ico|webp|woff2?|pdf|zip)$/i.test(name)) return 3;
  if (/^\.|(?:^|[-.])lock(?:\.|$)/.test(name)) return 2;
  return 0;
}

export function rank(data: Analysis, task: string) {
  const terms = tokens(task);
  const specific = concepts.filter(group => group.some(word => products.has(word) && terms.has(word)));
  return evidence(data).map(item => {
    const exact = [...terms].filter(word => item.words.has(word));
    const related = item.groups.filter(group => !specific.includes(group) && group.some(word => terms.has(word)));
    const conflict = item.groups.some(group => specific.includes(group)
      && group.some(word => products.has(word) && item.words.has(word))
      && !group.some(word => products.has(word) && terms.has(word) && item.words.has(word)));
    const score = exact.length * 5 + related.length * 2;
    const reason = exact.length ? 'Matched ' + exact.join(', ')
      : related.length ? 'Related to ' + related.map(group => group[0]).join(', ') : '';
    return { ...item, score, reason, conflict };
  }).filter(item => !item.conflict).sort((a, b) => b.score - a.score || filePriority(a) - filePriority(b));
}

export function fileOwners(data: Analysis, path: string) {
  const services = data.infrastructure.services;
  const builds = services.filter(service => service.buildDirectory && path.startsWith(service.buildDirectory + '/'));
  if (builds.length) {
    const depth = Math.max(...builds.map(service => service.buildDirectory!.length));
    return builds.filter(service => service.buildDirectory!.length === depth);
  }
  const folders = path.toLowerCase().split('/').slice(0, -1).reverse();
  for (const folder of folders) {
    const service = services.find(item => item.name.toLowerCase() === folder);
    if (service) return [service];
  }
  return [];
}

export type Ranking = { ids: number[]; focus: string; provider?: 'Gemini' | 'OpenAI' };
export function candidates(data: Analysis, task: string) {
  const items = rank(data, task);
  const specific = items.some(item => item.score >= 5 && (item.kind === 'service' || item.kind === 'file'));
  return items.filter(item => item.label && (!specific || item.score > 0)).slice(0, 80);
}

export function impactOf(edges: Analysis['infrastructure']['dependencies'], roots: string[]) {
  const seen = new Set(roots);
  const direct: string[] = [];
  const indirect: string[] = [];
  const queue = [...seen];
  const initial = queue.length;
  for (let i = 0; i < queue.length; i++) {
    for (const { from, to } of edges) {
      if (to !== queue[i] || seen.has(from)) continue;
      seen.add(from);
      queue.push(from);
      (i < initial ? direct : indirect).push(from);
    }
  }
  return { direct, indirect };
}

export function suggestions(data: Analysis) {
  const { sources } = projectEvidence(data);
  const facts = [...new Set(sources.flatMap(source => source.facts))];
  const commands = facts.filter(value => /^(npm |docker |pytest|pnpm |yarn )/.test(value));
  const constraints = facts.filter(value => /^(Node |Base image )/.test(value));
  const frameworks = facts.filter(value => !commands.includes(value) && !constraints.includes(value));
  return {
    architecture: [
      'Services in ' + data.path + ' — ' + data.services.join(', '),
      frameworks.length ? 'Detected packages — ' + frameworks.join(', ') : '',
    ].filter(Boolean).join('\n').slice(0, 2500),
    conventions: commands.length ? 'Commands found in project files — ' + commands.join(', ') : '',
    constraints: constraints.join('\n'),
  };
}

export function guidance(task: string, focus?: string) {
  const intent = focus && focus !== 'general' ? focus : task.toLowerCase();
  if (intent === 'reliability') {
    const check = /\b(writes?|database|db|persist|transactions?)\b/i.test(task)
      ? ' Verify each write is committed exactly once, even if the same job is retried.' : '';
    return 'Simulate a dependency outage in a test environment. Check retry limits, backoff and error reporting, then restore the dependency and verify recovery.' + check;
  }
  if (/migrat|schema/.test(intent)) return 'Check data compatibility and rollback steps. Test reads and writes against a disposable database before rollout.';
  if (/performance|latency|scal/.test(intent)) return 'Measure a baseline, change one bottleneck at a time and compare latency and error rates under the same load.';
  if (/delivery|deploy|container|docker/.test(intent)) return 'Validate the Compose configuration, rebuild the affected services and check startup and health in a test environment.';
  if (/config|environment/.test(intent)) return 'Check configuration defaults and required variables. Verify startup with both valid and missing settings.';
  if (/test/.test(intent)) return 'Reproduce the failing case, cover the boundary condition and run integration tests for affected services.';
  return 'Review the selected files, test the changed behavior and smoke-test dependent services.';
}

export function consequence(id: string) {
  switch (id.split(':')[0]) {
    case 'missing-dependency': return 'Startup can fail when the referenced service is absent.';
    case 'dependency-cycle': return 'The declared startup order cannot be satisfied.';
    case 'privileged': return 'The container has broader access to the host than a standard container.';
    case 'docker-socket': return 'Processes in the container may control the host Docker daemon.';
    case 'host-network': return 'Host ports can conflict and network isolation is reduced.';
    case 'floating-image': return 'A later image pull can change the deployed software unexpectedly.';
    default: return 'Review the complete source before relying on these results.';
  }
}
