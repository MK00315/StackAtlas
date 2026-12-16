import type { Analysis } from './brief';

const key = 'stackatlas.history.v1';

export function browserHistory(): Analysis[] {
  const rows = JSON.parse(localStorage.getItem(key) ?? '[]');
  if (!Array.isArray(rows)) throw new Error('Unable to read saved analyses.');
  return rows;
}

export function openBrowserAnalysis(id: string) {
  const match = browserHistory().find(row => row.id === id);
  if (!match) throw new Error('This analysis is no longer saved in this browser.');
  return match;
}

export function saveBrowserAnalysis(data: Analysis): Analysis {
  const rows = browserHistory();
  const { name, revision } = data.repository;
  const existing = rows.find(row => data.id ? row.id === data.id :
    revision && row.repository.revision === revision && row.repository.name.toLowerCase() === name.toLowerCase());
  if (data.id && !existing) throw new Error('This analysis is no longer saved in this browser.');
  const saved = {
    ...(existing && data.repository.skippedSources ? existing : data),
    id: existing?.id ?? 'local-' + crypto.randomUUID(),
    createdAt: existing?.createdAt ?? data.createdAt,
    context: data.id ? data.context : existing?.context ?? data.context,
  };
  try {
    localStorage.setItem(key, JSON.stringify([saved, ...rows.filter(row => row.id !== saved.id)].slice(0, 30)));
  } catch {
    throw new Error('Couldn’t save in this browser. Check available storage or export your brief.');
  }
  return saved;
}

export function browserSummaries() {
  return browserHistory().map(row => ({
    id: row.id!, createdAt: row.createdAt, path: row.path, repositoryName: row.repository.name,
    serviceCount: row.services.length, findingCount: row.infrastructure.findings.length,
  }));
}
