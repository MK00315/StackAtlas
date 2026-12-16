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
