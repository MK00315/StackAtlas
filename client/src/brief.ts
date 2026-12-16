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
    name: string; url: string; branch: string; description: string; language: string | null; files: string[]; technologies: string[];
  };
  infrastructure: {
    services: { name: string; image?: string }[];
    dependencies: { from: string; to: string }[];
    findings: Finding[];
  };
  context: EngineeringContext;
};

const genericTerms = new Set(['add', 'and', 'change', 'feature', 'for', 'from', 'into', 'the', 'this', 'update', 'using', 'with']);

function words(input: string) {
  return new Set((input.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((word) => word.length >= 2 && !genericTerms.has(word)));
}

function matching<T>(items: T[], text: (item: T) => string, terms: Set<string>, limit: number) {
  return items.map((item, index) => ({
    item,
    index,
    score: [...words(text(item))].filter((word) => terms.has(word)).length,
  })).filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit).map(({ item }) => item);
}

const markdownChars = new Set(['\\', '[', ']', '<', '>', '#', '*', '_', '~', '`', '|', '!']);
function plainMarkdown(input: string) {
  return [...input].map((character) => markdownChars.has(character) ? '\\' + character : character).join('');
}

export function buildBrief(analysis: Analysis, context: EngineeringContext, task: string) {
  const terms = words(task);
  const infrastructure = analysis.infrastructure;
  const matchedServices = matching(infrastructure.services, ({ name, image }) => name + ' ' + (image ?? ''), terms, 8);
  const matchedFiles = matching(analysis.repository.files, (path) => path, terms, 10);
  const matchedFindings = matching(infrastructure.findings, (item) => [item.title, item.service, item.evidence].join(' '), terms, 8);
  const hasMatches = matchedServices.length + matchedFiles.length + matchedFindings.length > 0;
  const services = !hasMatches ? infrastructure.services.slice(0, 8) : matchedServices;
  const names = new Set(services.map((item) => item.name));
  const related = infrastructure.findings.filter((item) => item.service && names.has(item.service));
  const findings = !hasMatches ? infrastructure.findings.slice(0, 8) : [...new Set([...matchedFindings, ...related])].slice(0, 8);
  const dependencies = (hasMatches
    ? infrastructure.dependencies.filter(({ from, to }) => names.has(from) || names.has(to))
    : infrastructure.dependencies).slice(0, 14);
  const files = [...new Set([analysis.path, ...(hasMatches ? matchedFiles : analysis.repository.files.slice(0, 7))])];
  const report = {
    repository: analysis.repository.name,
    repositoryUrl: analysis.repository.url,
    defaultBranch: analysis.repository.branch,
    composeFile: analysis.path,
    analyzedAt: analysis.createdAt,
    selection: hasMatches ? 'task matches' : 'repository summary',
    task, context: { ...context }, services, dependencies, findings, files,
  };

  const list = (items: string[]) => items.length ? items.map((item) => '- ' + plainMarkdown(item)).join('\n') : 'No items in this brief.';
  const markdown = [
    '# StackAtlas task brief',
    'Repository **' + plainMarkdown(report.repository) + '** on ' + plainMarkdown(report.defaultBranch) + '\n\n' +
      'Compose file ' + plainMarkdown(report.composeFile) + '\n\n' + 'Selection **' + report.selection + '**',
    '## Development task\n\n' + plainMarkdown(task),
    '## Engineering context\n\n' + list([
      'Architecture – ' + (context.architecture.trim() || 'No notes'),
      'Conventions – ' + (context.conventions.trim() || 'No notes'),
      'Constraints – ' + (context.constraints.trim() || 'No notes'),
    ]),
    '## Services\n\n' + list(services.map(({ name, image }) => image ? name + ' (' + image + ')' : name)),
    '## Declared dependencies\n\n' + list(dependencies.map(({ from, to }) => from + ' depends on ' + to)),
    '## Configuration findings\n\n' + list(findings.map((item) => item.severity.toUpperCase() + ' · ' + item.title
      + ' — ' + item.evidence + ' (' + item.path + '). ' + item.recommendation)),
    '## Files to inspect\n\n' + list(files),
  ].join('\n\n') + '\n';

  return { report, markdown };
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
