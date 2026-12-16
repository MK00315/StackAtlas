/// <reference types="vite/client" />
import { StrictMode, useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { buildBrief, download, type EngineeringContext, type Analysis } from './brief';
import './styles.css';

type Saved = {id: string; createdAt: string; repositoryName: string; path: string; serviceCount: number; findingCount: number};
type Page = 'overview' | 'infrastructure' | 'context' | 'history';

const sample = 'https://github.com/docker/getting-started-todo-app';
const blankContext: EngineeringContext = { architecture: '', conventions: '', constraints: '' };
const pages = [
  ['overview', 'Overview'], ['infrastructure', 'Infrastructure'],
  ['context', 'Engineering context'], ['history', 'Saved analyses'],
] as const;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new Error('Couldn’t reach StackAtlas. Check the server and try again.');
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error('StackAtlas returned an unexpected response. Try again.');
  }
  if (!response.ok) throw new Error(result.message || 'The request couldn’t be completed. Try again.');
  return result as T;
}

function formatDate(input: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(input));
}

function jsonBody(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

function Infrastructure({ data }: { data: Analysis }) {
  const graph = data.infrastructure;
  const [selected, setSelected] = useState(graph.services[0]?.name ?? '');
  const [severity, setSeverity] = useState('all');
  const service = graph.services.find((item) => item.name === selected);
  const upstream = [...new Set(graph.dependencies.filter(({ from }) => from === selected).map(({ to }) => to))];
  const downstream = [...new Set(graph.dependencies.filter(({ to }) => to === selected).map(({ from }) => from))];
  const filtered = graph.findings.filter((finding) => severity === 'all' || severity === finding.severity);

  return (
    <>
      <section className="panel" aria-labelledby="dependency-heading">
        <div className="panel-heading">
          <div><h2 id="dependency-heading">Service dependencies</h2><p>Select a service to trace its declared relationships.</p></div>
          <code className="file-name">{data.path}</code>
        </div>
        {!graph.services.length ? <p>This Compose file declares no services.</p> : (
          <>
            <div className="service-picker" role="group" aria-label="Select a service">
              {graph.services.map(({ name }) => <button type="button" key={name} aria-pressed={selected === name} onClick={() => setSelected(name)}>{name}</button>)}
            </div>
            <div className="dependency-view" aria-live="polite">
              <div className="dependency-column">
                <h3>Depends on</h3>
                {upstream.length ? upstream.map((name) => (
                  graph.services.some((item) => item.name === name)
                    ? <button type="button" onClick={() => setSelected(name)} key={name}>{name}</button>
                    : <span className="node" key={name}>{name}</span>
                )) : <p>No declared dependencies</p>}
              </div>
              <div className="dependency-column selected-node">
                <h3>Selected service</h3><strong>{service?.name}</strong>
                {!!service?.image && <code>{service.image}</code>}
              </div>
              <div className="dependency-column">
                <h3>Used by</h3>
                {downstream.length ? downstream.map((name) => <button type="button" onClick={() => setSelected(name)} key={name}>{name}</button>) : <p>No declared dependents</p>}
              </div>
            </div>
          </>
        )}
      </section>
      <section className="panel" aria-labelledby="risk-heading">
        <div className="panel-heading">
          <div><h2 id="risk-heading">Configuration findings</h2><p>Potential issues in the selected Compose file.</p></div>
          <label className="severity-filter">Severity
            <select value={severity} onChange={(event) => setSeverity(event.target.value)}>
              <option value="all">All</option><option value="high">High</option>
              <option value="medium">Medium</option><option value="low">Low</option>
            </select>
          </label>
        </div>
        {!filtered.length && <p>{graph.findings.length ? 'No findings at this severity.' : 'No issues matched the current configuration rules.'}</p>}
        <div className="findings">
          {filtered.map((item, index) => (
            <article className="finding" key={item.id + '-' + (item.service ?? '') + '-' + index}>
              <div className="finding-top"><span className={'severity ' + item.severity}>{item.severity}</span><h3>{item.title}</h3></div>
              <code>{item.path}{item.service ? ' · ' + item.service : ''}</code>
              <p>{item.evidence}</p>
              <p className="muted">{item.recommendation}</p>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}

function Overview({ data, onInfrastructure }: { data: Analysis; onInfrastructure: () => void }) {
  const [filter, setFilter] = useState('');
  const [limit, setLimit] = useState(30);
  const { language, technologies: detected } = data.repository;
  const technologies = language && !detected.includes(language) ? [language, ...detected] : detected;
  const visible = data.repository.files.filter((path) => path.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <>
      <section className="panel repository-summary" aria-labelledby="repository-heading">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Repository analysis</p>
            <h2 id="repository-heading">{data.repository.name}</h2>
            <p>{data.repository.description || 'Public GitHub repository'}</p>
          </div>
          <a className="button secondary" href={data.repository.url} target="_blank" rel="noreferrer">View on GitHub ↗</a>
        </div>
        <div className="chips">
          <span className="chip">{data.repository.branch}</span>
          {technologies.map((technology) => <span className="chip" key={technology}>{technology}</span>)}
        </div>
        <dl className="metrics">
          <div><dt>Services</dt><dd>{data.services.length}</dd></div>
          <div><dt>Dependencies</dt><dd>{data.infrastructure.dependencies.length}</dd></div>
          <div><dt>Findings</dt><dd>{data.infrastructure.findings.length}</dd></div>
        </dl>
        <div className="compose-details">
          <div>
            <h3>Compose services</h3>
            <code>{data.path}</code>
            {data.services.length
              ? <ul className="inline-list" aria-label="Compose services">{data.services.map((name) => <li key={name}>{name}</li>)}</ul>
              : <p>This file declares no services.</p>}
          </div>
          <button className="button secondary" type="button" onClick={onInfrastructure}>View dependencies →</button>
        </div>
      </section>
      <section className="panel" aria-labelledby="explorer-heading">
        <div className="panel-heading">
          <div><h2 id="explorer-heading">Repository files</h2><p>Showing {Math.min(limit, visible.length)} of {visible.length} matching paths from the inspected tree.</p></div>
          <label className="file-filter"><span className="sr-only">Filter paths</span>
            <input type="search" value={filter} onChange={(event) => { setFilter(event.target.value); setLimit(30); }} placeholder="Filter paths…" />
          </label>
        </div>
        {visible.length
          ? <ul className="file-list">{visible.slice(0, limit).map((path) => <li key={path}><code>{path}</code></li>)}</ul>
          : <p>No paths match your search.</p>}
        {limit < visible.length && <button className="button secondary" type="button" onClick={() => setLimit(limit + 30)}>Show more files</button>}
      </section>
    </>
  );
}

function ContextStudio({ data, draft, onDraft, onSave, saving }: {
  data: Analysis; draft: EngineeringContext; onDraft: (value: EngineeringContext) => void;
  onSave: () => Promise<void>; saving: boolean;
}) {
  const [task, setTask] = useState('');
  const [brief, setBrief] = useState<ReturnType<typeof buildBrief> | null>(null);
  function onGenerate(event: FormEvent) {
    event.preventDefault();
    if (task.trim()) setBrief(buildBrief(data, draft, task.trim()));
  }

  return (
    <>
      <section className="panel" aria-labelledby="context-heading">
        <div className="panel-heading"><div><h2 id="context-heading">Engineering context</h2><p>Add notes that should travel with the repository analysis.</p></div></div>
        <div className="context-fields">
          {(['architecture', 'conventions', 'constraints'] as const).map((field) => (
            <label key={field} htmlFor={field}>
              {field[0].toUpperCase() + field.slice(1)}
              <textarea id={field} maxLength={2000} disabled={saving} value={draft[field]} onChange={(event) => {
                setBrief(null);
                onDraft({ ...draft, [field]: event.target.value });
              }} />
            </label>
          ))}
        </div>
        {data.id
          ? <button className="button secondary" type="button" disabled={saving} onClick={() => void onSave()}>{saving ? 'Saving…' : 'Save context'}</button>
          : <p className="muted">Notes are available to export in this session. Enable MongoDB to save them for later.</p>}
      </section>

      <section className="panel" aria-labelledby="brief-heading">
        <div className="panel-heading"><div><h2 id="brief-heading">Task brief</h2><p>Match a development task to related services, findings, and files.</p></div></div>
        <form className="brief-form" onSubmit={onGenerate}>
          <label htmlFor="task-description">Development task</label>
          <div className="form-row">
            <input id="task-description" value={task} onChange={(event) => { setTask(event.target.value); setBrief(null); }} maxLength={1000} placeholder="e.g. Update the backend database configuration" required />
            <button className="button primary" type="submit" disabled={!task.trim()}>Generate brief</button>
          </div>
        </form>
        {brief && (
          <div className="brief-result">
            <div className="panel-heading">
              <div><h3>Export preview</h3><p>{brief.report.selection === 'task matches' ? 'Task matches from the inspected repository.' : 'Repository summary. No exact task terms matched.'}</p></div>
              <div className="export-actions">
                <button className="button secondary" type="button" onClick={() => download('stackatlas-brief.md', 'text/markdown', brief.markdown)}>Markdown</button>
                <button className="button secondary" type="button" onClick={() => download('stackatlas-brief.json', 'application/json', JSON.stringify(brief.report, null, 2) + '\n')}>JSON</button>
              </div>
            </div>
            <pre>{brief.markdown}</pre>
          </div>
        )}
      </section>
    </>
  );
}

interface ComposeResult {
  path: string;
  services: string[];
}

type Inspection =
  | { status: 'idle' | 'loading' }
  | { status: 'error'; message: string }
  | { status: 'success'; result: ComposeResult };

function StackAtlas() {
  const [url, setUrl] = useState('');
  const [inspection, setInspection] = useState<Inspection>({ status: 'idle' });
  const loading = inspection.status === 'loading';

  async function inspectRepository(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setInspection({ status: 'loading' });
    try {
      const response = await fetch('/api/compose/services', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      if (!response.ok) {
        const error: { message?: string } = await response.json();
        setInspection({ status: 'error', message: error.message || 'Couldn’t inspect the repository. Try again.' });
        return;
      }
      const result: ComposeResult = await response.json();
      setInspection({ status: 'success', result });
    } catch {
      setInspection({ status: 'error', message: 'Couldn’t reach StackAtlas. Try again shortly.' });
    }
  }

  return (
    <main>
      <h1>StackAtlas</h1>
      <p>Unified Code-to-Cloud Intelligence Platform</p>
      <form onSubmit={inspectRepository}>
        <p>
          <label htmlFor="repository-url">Public GitHub repository URL</label>
          <br />
          <input
            id="repository-url"
            name="repository-url"
            type="url"
            autoComplete="url"
            placeholder="https://github.com/owner/repo"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            required
          />{' '}
          <button disabled={loading}>Find Compose services</button>
        </p>
      </form>
      <div role="status">
        {loading && <p>Checking the repository…</p>}
        {inspection.status === 'success' && (
          <section aria-labelledby="compose-services">
            <h2 id="compose-services">Compose services</h2>
            <p>File <code>{inspection.result.path}</code></p>
            {inspection.result.services.length > 0 ? (
              <ul>
                {inspection.result.services.map((service) => <li key={service}>{service}</li>)}
              </ul>
            ) : <p>This file declares no services.</p>}
          </section>
        )}
      </div>
      {inspection.status === 'error' && <p role="alert">{inspection.message}</p>}
    </main>
  );
}

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('The StackAtlas page is missing its React root.');
}

createRoot(rootElement).render(
  <StrictMode>
    <StackAtlas />
  </StrictMode>,
);
