import { resolveFocus } from '../../server/src/shared/focus.ts';
import { candidates, consequence, fileOwners, guidance, impactOf, projectEvidence, rank, type Ranking } from './intelligence.ts';
export type EngineeringContext = { architecture: string; conventions: string; constraints: string };
type Finding = {
  id: string;
  severity: 'high' | 'medium' | 'low';
  title: string;
  service?: string;
  evidence: string;
  path: string;
  recommendation: string;
};
export type Analysis = {
  id: string | null;
  createdAt: string;
  path: string;
  services: string[];
  repository: {
    revision?: string;
    inspectedAt?: string;
    totalFiles?: number;
    sources?: { path: string; facts: string[] }[];
    skippedSources?: number;
    name: string; url: string; branch: string; description: string; language: string | null; files: string[]; technologies: string[];
  };
  infrastructure: {
    services: { name: string; image?: string; buildDirectory?: string }[];
    dependencies: { from: string; to: string }[];
    linkedServices?: { from: string; to: string }[];
    findings: Finding[];
  };
  context: EngineeringContext;
};

const markdownChars = new Set(['\\', '[', ']', '<', '>', '#', '*', '_', '~', '`', '|', '!']);
function plainMarkdown(input: string) {
  return [...input].map((character) => markdownChars.has(character) ? '\\' + character : character).join('');
}

export function buildBrief(analysis: Analysis, context: EngineeringContext, task: string, ai?: Ranking) {
  const pool = ai ? candidates(analysis, task) : [];
  const picks = ai?.ids.map(id => pool[id]) ?? [];
  const local = rank(analysis, task);
  const ranked = [
    ...picks.filter(item => item.score >= 5),
    ...local.filter(item => item.score >= 5),
    ...picks.filter(item => item.score < 5),
    ...local.filter(item => item.score > 0 && item.score < 5),
  ];
  const keys = (kind: string) => [...new Set(ranked.filter(item => item.kind === kind).map(item => item.key))];
  const { infrastructure, repository } = analysis;
  const hasMatches = ranked.length > 0;
  const reasons = new Map<string, string>();
  for (const item of ranked) {
    if (item.kind === 'service' && !reasons.has(item.key)) {
      reasons.set(item.key, item.reason || 'Prioritized by AI from technology labels');
    }
  }
  const matchedFiles = keys('file');
  const findingIds = keys('finding');
  const byId = new Map(infrastructure.findings.map(item => [item.id, item]));
  const matchedFindings = findingIds.map(id => byId.get(id)!);
  const eligible = new Set(local.filter(item => item.kind === 'service').map(item => item.key));
  const project = projectEvidence(analysis);
  const owners = new Map(project.files.map(path => [path, fileOwners(analysis, path)]));
  for (const path of matchedFiles.slice(0, 14)) {
    if (path === analysis.path) continue;
    for (const owner of owners.get(path) ?? []) {
      if (eligible.has(owner.name) && !reasons.has(owner.name)) {
        const basis = owner.buildDirectory && path.startsWith(owner.buildDirectory + '/') ? 'Build context' : 'Matching folder';
        reasons.set(owner.name, basis + ' · ' + path);
      }
    }
  }
  for (const finding of matchedFindings) {
    if (finding.service && eligible.has(finding.service) && !reasons.has(finding.service)) {
      reasons.set(finding.service, 'Finding · ' + finding.title);
    }
  }
  const roots = [...reasons.keys()].slice(0, 8);
  const selections = roots.map(name => ({ name, reason: reasons.get(name)! }));
  const impact = impactOf(infrastructure.dependencies, roots);
  const names = new Set([...roots, ...impact.direct, ...impact.indirect]);
  const inferred = (infrastructure.linkedServices ?? []).filter(({ from, to }) =>
    names.has(from) || names.has(to)).slice(0, 16);
  const dependencies = infrastructure.dependencies.filter(({ from, to }) =>
    !hasMatches || names.has(from) || names.has(to)).slice(0, 32);
  const required = dependencies.filter(edge => names.has(edge.from)).map(edge => edge.to);
  const related = new Set([...names, ...required]);
  const order = new Map([...related].map((name, index) => [name, index]));
  const services = infrastructure.services.filter(item => !hasMatches || related.has(item.name))
    .sort((a, b) => (order.get(a.name) ?? 0) - (order.get(b.name) ?? 0)).slice(0, 32);
  const relatedFindings = infrastructure.findings.filter(item => !hasMatches || (item.service && related.has(item.service)));
  const findings = [...new Set([...matchedFindings, ...relatedFindings])].slice(0, 12)
    .map(item => ({ ...item, impact: consequence(item.id) }));
  const associated = project.files.filter(path => owners.get(path)?.some(owner => related.has(owner.name)));
  const files = [...new Set([analysis.path, ...matchedFiles, ...associated,
    ...(!hasMatches ? project.files.slice(0, 7) : [])])].slice(0, 14);
  const focus = resolveFocus(task, ai?.focus);
  const nextStep = guidance(task, focus);
  const plan = [
    'Confirm the intended change in ' + analysis.path + (roots.length ? ' for ' + roots.join(', ') : '') + '.',
    ...(findings.length ? ['Review ' + findings[0].title + ' before making changes.'] : []),
    nextStep,
    ...(impact.direct.length ? ['Check direct dependents first — ' + impact.direct.join(', ')] : []),
    ...(impact.indirect.length ? ['Run regression checks for indirect dependents — ' + impact.indirect.join(', ')] : []),
    'Confirm runtime connections and configuration overrides outside the selected Compose file.',
  ];
  const report = {
    repository: analysis.repository.name,
    repositoryUrl: analysis.repository.url,
    defaultBranch: analysis.repository.branch,
    composeFile: analysis.path,
    revision: repository.revision,
    analyzedAt: repository.inspectedAt ?? analysis.createdAt,
    generation: ai ? 'AI-assisted' : 'Local',
    provider: ai?.provider,
    focus,
    selections,
    impact: { selected: roots, ...impact, inferred },
    nextStep, plan,
    sourceFacts: repository.sources?.filter(source => files.includes(source.path)),
    selection: hasMatches ? 'task matches' : 'repository summary',
    task, context: { ...context }, services, dependencies, findings, files,
  };

  const list = (items: string[]) => items.length ? items.map((item) => '- ' + plainMarkdown(item)).join('\n') : 'No items in this brief.';
  const markdown = [
    '# StackAtlas task brief',
    'Repository **' + plainMarkdown(report.repository) + '** on ' + plainMarkdown(report.defaultBranch) + '\n\n' +
      'Compose file ' + plainMarkdown(report.composeFile) + '\n\n' + 'Selection **' + report.selection + '**',
    '## Development task\n\n' + plainMarkdown(task),
    'Generation — ' + report.generation + (report.provider ? ' · ' + report.provider : '') + (focus ? ' · ' + focus : '') + (report.revision ? ' · Revision ' + report.revision : ''),
    ...(selections.length ? ['## Why these services\n\n' + list(selections.map(item => item.name + ' — ' + item.reason))] : []),
    '## Potential change impact\n\n' + list([
      'Selected services — ' + (roots.join(', ') || 'No service match'),
      'Direct dependents — ' + (impact.direct.join(', ') || 'None identified'),
      'Indirect dependents — ' + (impact.indirect.join(', ') || 'None identified'),
    ]),
    ...(inferred.length ? ['## Possible connections from Compose links\n\n' +
      list(inferred.map(edge => edge.from + ' links to ' + edge.to + ' — confirm runtime usage'))] : []),
    '## Recommended steps and verification\n\n' + list(plan),
    '## Engineering context\n\n' + list([
      'Architecture – ' + (context.architecture.trim() || 'No notes'),
      'Conventions – ' + (context.conventions.trim() || 'No notes'),
      'Constraints – ' + (context.constraints.trim() || 'No notes'),
    ]),
    '## Services\n\n' + list(services.map(({ name, image }) => image ? name + ' (' + image + ')' : name)),
    '## Declared dependencies\n\n' + list(dependencies.map(({ from, to }) => from + ' depends on ' + to)),
    '## Configuration findings\n\n' + list(findings.map((item) => item.severity.toUpperCase() + ' · ' + item.title
      + ' — ' + item.evidence + ' (' + item.path + '). ' + item.impact + ' ' + item.recommendation)),
    ...(report.sourceFacts?.length ? ['## Project evidence\n\n' + list(report.sourceFacts.map(source =>
      source.path + ' — ' + (source.facts.join(', ') || 'No recognized signals')))] : []),
    '## Files to inspect\n\n' + list(files),
  ].join('\n\n') + '\n';

  return { report, markdown };
}

export async function generateBrief(data: Analysis, context: EngineeringContext, task: string,
  request?: (labels: string[]) => Promise<Ranking>) {
  if (request) {
    const labels = candidates(data, task).map(item => item.label);
    if (labels.length) {
      try {
        const ranking = await request(labels);
        return buildBrief(data, context, task, ranking);
      } catch {
        // A failed provider must leave the local report available.
      }
    }
  }
  return buildBrief(data, context, task);
}

export function download(filename: string, mime: string, contents: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: mime + ';charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
}
