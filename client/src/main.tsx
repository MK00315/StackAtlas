/// <reference types="vite/client" />
import { StrictMode, useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { BriefPreview } from './BriefPreview';
import { type buildBrief, generateBrief, type EngineeringContext, type Analysis } from './brief';
import {
  ArrowRight, BookOpenText, Boxes, ChevronRight, FileCode2, GitBranch, History,
  Database, Globe, HardDrive, Server, Box, ArrowUpRight, FolderGit2, Lightbulb, Layers3, LayoutGrid, Link2, ListChecks, Network, ShieldAlert, Vote, X,
} from 'lucide-react';
import '@fontsource-variable/inter/index.css';
import { consequence, impactOf, projectEvidence, suggestions, type Ranking } from './intelligence';
import { browserSummaries, openBrowserAnalysis, saveBrowserAnalysis } from './browser-history';
import './styles.css';

type Saved = {id: string; createdAt: string; repositoryName: string; path: string; serviceCount: number; findingCount: number};
type Page = 'overview' | 'infrastructure' | 'context' | 'history';

const examples = [
  ['docker/getting-started-todo-app', 'Todo app with a MySQL database', ListChecks],
  ['dockersamples/example-voting-app', 'Voting app with a background worker', Vote],
  ['docker/awesome-compose', 'Angular service from a collection of Compose examples', Boxes],
] as const;
const icons = { overview: LayoutGrid, infrastructure: Network, context: BookOpenText, history: History };
const blankContext: EngineeringContext = { architecture: '', conventions: '', constraints: '' };
const pages = [
  ['overview', 'Overview'], ['infrastructure', 'Infrastructure'],
  ['context', 'Engineering context'], ['history', 'Saved analyses'],
] as const;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { signal: AbortSignal.timeout(30000), ...init });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw new Error('The request took too long. Try again.');
    }
    throw new Error('Couldn’t reach StackAtlas. Check the server and try again.');
  }
  if (response.status === 429) throw new Error('Too many requests. Wait a minute and retry.');
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error('StackAtlas returned an unexpected response. Try again.');
  }
  if (!response.ok) throw new Error(result.message || 'The request couldn’t be completed. Try again.');
  return result as T;
}

function RepositoryName({ name }: { name: string }) {
  const separator = name.indexOf('/') + 1;
  return <span className="repository-name">{name.slice(0, separator)}<wbr />{name.slice(separator)}</span>;
}

function formatDate(input: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(input));
}

function jsonBody(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

function ServiceIcon({ name, image = '' }: { name: string; image?: string }) {
  const hint = name + ' ' + image;
  if (/mysql|postgres|mongo|redis|database|\bdb\b/i.test(hint)) return <Database />;
  if (/web|client|front|proxy|nginx|traefik/i.test(hint)) return <Globe />;
  if (/api|backend|server/i.test(hint)) return <Server />;
  if (/volume|storage/i.test(hint)) return <HardDrive />;
  return <Box />;
}

function Loading({ message }: { message: string }) {
  return <div role="status" className="loading">
    <p className="progress">{message}</p>
    <div className="skeleton" aria-hidden="true"><i /><i /><i /></div>
  </div>;
}

function Infrastructure({ data }: { data: Analysis }) {
  const graph = data.infrastructure;
  const [selected, setSelected] = useState(graph.dependencies[0]?.from ?? graph.services[0]?.name ?? '');
  const [severity, setSeverity] = useState('all');
  const service = graph.services.find((item) => item.name === selected);
  const upstream = [...new Set(graph.dependencies.filter(({ from }) => from === selected).map(({ to }) => to))];
  const downstream = [...new Set(graph.dependencies.filter(({ to }) => to === selected).map(({ from }) => from))];
  const impact = impactOf(graph.dependencies, [selected]);
  const linked = graph.linkedServices?.filter(edge => edge.from === selected || edge.to === selected) ?? [];
  const filtered = graph.findings.filter((finding) => severity === 'all' || severity === finding.severity);

  function neighbors(names: string[], heading: string) {
    if (!names.length) return null;
    return <div className="branches">
      <h3>{heading}</h3>
      {names.map(name => {
        const item = graph.services.find(entry => entry.name === name);
        return <button type="button" key={name} disabled={!item} onClick={() => setSelected(name)}>
          <ServiceIcon name={name} image={item?.image} />
          <strong>{name}</strong><ChevronRight />
        </button>;
      })}
    </div>;
  }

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
              {graph.services.map(({ name, image }) => <button type="button" key={name} aria-pressed={selected === name} onClick={() => setSelected(name)}><ServiceIcon name={name} image={image} />{name}</button>)}
            </div>
            <div className="dependency-view" aria-live="polite">
              {neighbors(downstream, 'Used by')}
              {!!downstream.length && <span className="connector" aria-hidden="true"><ArrowRight /></span>}
              <div className="selected-node">
                <ServiceIcon name={selected} image={service?.image} />
                <div><h3>Selected service</h3><strong>{selected}</strong>
                  {service?.image && <code>{service.image}</code>}
                </div>
              </div>
              {!!upstream.length && <span className="connector" aria-hidden="true"><ArrowRight /></span>}
              {neighbors(upstream, 'Depends on')}
              {!upstream.length && !downstream.length && <p>No declared dependencies or dependents</p>}
            </div>
            {linked.length > 0 && <p className="detail">Possible runtime connections from Compose links · {linked.map(edge => edge.from + ' → ' + edge.to).join(', ')}</p>}
            <p className="detail">Indirect dependents · {impact.indirect.join(', ') || 'None declared'}</p>
          </>
        )}
      </section>
      <section className="panel" aria-labelledby="risk-heading">
        <div className="panel-heading">
          <div><h2 id="risk-heading" tabIndex={-1}>Configuration findings</h2><p>Potential issues in the selected Compose file.</p></div>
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
            <article className={'finding ' + item.severity} key={item.id + '-' + (item.service ?? '') + '-' + index}>
              <div className="finding-top"><span className={'severity ' + item.severity}>{item.severity}</span><h3>{item.title}</h3></div>
              <code>{item.path}{item.service ? ' · ' + item.service : ''}</code>
              <p>{item.evidence}</p><p>{consequence(item.id)}</p>
              <p className="recommendation"><Lightbulb />{item.recommendation}</p>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}

function Overview({ data, onInfrastructure, refresh, busy }: {
  data: Analysis; onInfrastructure: (findings?: boolean) => void; refresh: () => void; busy: boolean;
}) {
  const [filter, setFilter] = useState('');
  const [limit, setLimit] = useState(30);
  const { language, technologies: detected } = data.repository;
  const technologies = language && !detected.includes(language) ? [language, ...detected] : detected;
  const { sources } = projectEvidence(data);
  const visible = data.repository.files.filter((path) => path.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <>
      <section className="panel repository-summary" aria-labelledby="repository-heading">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Repository analysis</p>
            <h1 id="repository-heading"><RepositoryName name={data.repository.name} /></h1>
            <p>{data.repository.description || 'Public GitHub repository'}</p>
          </div>
          <a className="button secondary" href={data.repository.url} target="_blank" rel="noreferrer">View on GitHub ↗</a>
        </div>
        <div className="chips">
          <span className="chip"><GitBranch />{data.repository.branch}</span>
          {technologies.map((technology) => <span className="chip" key={technology}>{technology}</span>)}
        </div>
        <div className="revision">
          <span>Inspected {formatDate(data.repository.inspectedAt ?? data.createdAt)} · {data.repository.revision?.slice(0, 8) ?? 'Legacy snapshot'}</span>
          <button className="examples-toggle" disabled={busy} onClick={refresh}>Check for updates</button>
        </div>
        {!!sources.length && <details>
          <summary>Project evidence · {sources.length} {sources.length === 1 ? 'file' : 'files'} inspected</summary>
          {sources.map(source => <p key={source.path}><code>{source.path}</code> · {source.facts.join(', ') || 'No recognized signals'}</p>)}
        </details>}
        {!!data.repository.skippedSources && <p>Some supporting files were unavailable. Analysis is partial.</p>}
        <div className="metrics">
          <button onClick={() => document.getElementById('services-heading')?.focus()}>
            <span><Boxes />Services</span><strong>{data.services.length}</strong><ArrowUpRight />
          </button>
          <button onClick={() => onInfrastructure()}>
            <span><Network />Dependencies</span><strong>{data.infrastructure.dependencies.length}</strong><ArrowUpRight />
          </button>
          <button onClick={() => onInfrastructure(true)}>
            <span><ShieldAlert />Findings</span><strong>{data.infrastructure.findings.length}</strong><ArrowUpRight />
          </button>
        </div>
        <div className="compose-details">
          <div>
            <h3 id="services-heading" tabIndex={-1}>Compose services</h3>
            <code>{data.path}</code>
            {data.services.length
              ? <ul className="inline-list" aria-label="Compose services">{data.services.map((name) => <li key={name}>{name}</li>)}</ul>
              : <p>This file declares no services.</p>}
          </div>
          <button className="button secondary" type="button" onClick={() => onInfrastructure()}>View dependencies →</button>
        </div>
      </section>
      <section className="panel" aria-labelledby="explorer-heading">
        <div className="panel-heading">
          <div><h2 id="explorer-heading">Repository files</h2><p>Showing {Math.min(limit, visible.length)} of {visible.length} matching paths.</p>
            {data.repository.totalFiles && <p>Searching {data.repository.files.length} prioritized paths out of {data.repository.totalFiles} files.</p>}</div>
          <label className="file-filter"><span className="sr-only">Filter paths</span>
            <input type="search" value={filter} onChange={(event) => { setFilter(event.target.value); setLimit(30); }} placeholder="Filter paths…" />
          </label>
        </div>
        {visible.length
          ? <ul className="file-list">{visible.slice(0, limit).map((path) => <li key={path}>
              <a href={data.repository.url + '/blob/' + [data.repository.revision ?? data.repository.branch, path].map(part => part.split('/').map(encodeURIComponent).join('/')).join('/')} target="_blank" rel="noreferrer">
                <FileCode2 /><code>{path}</code>
              </a>
            </li>)}</ul>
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
  const [provider, setProvider] = useState<'Gemini' | 'OpenAI' | null>(null);
  const [consent, setConsent] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [fallback, setFallback] = useState('');
  const [preview, setPreview] = useState(false);
  const proposed = suggestions(data);
  useEffect(() => {
    void api<{ provider: 'Gemini' | 'OpenAI' | null }>('/api/ranking')
      .then(result => setProvider(result.provider)).catch(() => setProvider(null));
  }, []);

  async function onGenerate(event: FormEvent) {
    event.preventDefault();
    if (!task.trim() || generating) return;
    setGenerating(true);
    setFallback('');
    setBrief(null);
    const useAI = consent && Boolean(provider);
    let failure = 'No supported technology labels were found.';
    const request = async (labels: string[]) => {
      try {
        return await api<Ranking>('/api/ranking', {
          ...jsonBody('POST', { task: task.trim(), candidates: labels }),
          signal: AbortSignal.timeout(12000),
        });
      } catch (error) {
        failure = error instanceof Error ? error.message : 'The ranking request failed.';
        throw error;
      }
    };
    const result = await generateBrief(data, draft, task.trim(), useAI ? request : undefined);
    setFallback(useAI && result.report.generation === 'Local' ? failure : '');
    setBrief(result);
    setGenerating(false);
  }

  return (
    <>
      <section className="panel" aria-labelledby="context-heading">
        <div className="panel-heading"><div><h2 id="context-heading">Repository notes</h2><p>Add notes that should travel with the repository analysis.</p></div></div>
        <button className="examples-toggle" aria-expanded={preview} onClick={() => setPreview(!preview)}>
          {preview ? 'Hide suggestions' : 'Review suggested notes'}
        </button>
        {preview && <div className="suggestions">
          {(['architecture', 'conventions', 'constraints'] as const).map(field => proposed[field] && (
            <div key={field}>
              <p><strong>{field}</strong>{proposed[field]}</p>
              <button className="button secondary" disabled={saving || generating || draft[field].includes(proposed[field]) || draft[field].length + proposed[field].length + (draft[field] ? 1 : 0) > 2500}
                onClick={() => {
                  onDraft({ ...draft, [field]: [draft[field], proposed[field]].filter(Boolean).join('\n') });
                  setBrief(null);
                }}>{draft[field].includes(proposed[field]) ? 'Added' : 'Add to notes'}</button>
            </div>
          ))}
        </div>}
        <div className="context-fields">
          {(['architecture', 'conventions', 'constraints'] as const).map((field) => (
            <label key={field} htmlFor={field}>
              {field[0].toUpperCase() + field.slice(1)}
              <textarea placeholder={{
                architecture: 'How do the services interact?',
                conventions: 'Build, test and coding practices',
                constraints: 'Required versions or limits',
              }[field]} id={field} maxLength={2500} disabled={saving || generating} value={draft[field]} onChange={(event) => {
                setBrief(null);
                onDraft({ ...draft, [field]: event.target.value });
              }} />
            </label>
          ))}
        </div>
        {data.id
          ? <button className="button secondary" type="button" disabled={saving || generating} onClick={() => void onSave()}>{saving ? 'Saving…' : 'Save context'}</button>
          : <p className="muted">Notes are available to export in this session. Enable MongoDB to save them for later.</p>}
      </section>

      <section className="panel" aria-labelledby="brief-heading">
        <div className="panel-heading"><div><h2 id="brief-heading">Task brief</h2><p>Match a development task to related services, findings, and files.</p></div></div>
        <form className="brief-form" onSubmit={onGenerate}>
          <label htmlFor="task-description">Development task</label>
          <div className="form-row">
            <textarea rows={2} disabled={generating} id="task-description" value={task} onChange={(event) => { setTask(event.target.value); setBrief(null); }} maxLength={1000} placeholder="e.g. Update the backend database configuration" required />
            <button className="button primary" type="submit" disabled={!task.trim() || generating}>{generating ? 'Generating…' : 'Generate brief'}</button>
          </div>
          {provider ? <label className="ai-option"><input type="checkbox" checked={consent} disabled={generating}
            onChange={event => { setConsent(event.target.checked); setBrief(null); }} />
            Use {provider} for ranking. Sends your task and standardized labels only. Keep secrets out of the task.</label>
            : <p className="detail">Local ranking · AI is unconfigured or unavailable.</p>}
        </form>
        {generating && <Loading message="Ranking evidence and tracing dependencies…" />}
        {brief && fallback && <p role="status" className="message">{fallback} Generated locally.</p>}
        {brief && <BriefPreview brief={brief} />}
      </section>
    </>
  );
}

function StackAtlas() {
  const [page, setPage] = useState<Page>('overview');
  const [showExamples, setShowExamples] = useState(false);
  const [url, setUrl] = useState('');
  const [analysis, setAnalysis] = useState<Analysis>();
  const [workspaceVersion, setWorkspaceVersion] = useState(0);
  const [draft, setDraft] = useState(blankContext);
  const [busy, setBusy] = useState<'analyze' | 'open' | 'save' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [history, setHistory] = useState<Saved[]>([]);
  const [browserScoped, setBrowserScoped] = useState(false);
  const [browserOnly, setBrowserOnly] = useState(false);
  const [historyState, setHistoryState] = useState<'loading' | 'ready' | 'off' | 'error'>('loading');

  const dirty = analysis && Object.keys(blankContext).some((key) => {
    const field = key as keyof EngineeringContext;
    return draft[field] !== analysis.context[field];
  });

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function mayReplace() {
    return !dirty || window.confirm('Discard your unsaved engineering notes and open another analysis?');
  }

  const historyRequest = useRef(0);

  async function refreshHistory() {
    const request = ++historyRequest.current;
    setHistoryState('loading');
    try {
      const data = await api<{available: boolean; browserScoped?: boolean; analyses: Saved[]}>('/api/analyses');
      if (historyRequest.current !== request) return;
      setBrowserScoped(Boolean(data.browserScoped));
      setBrowserOnly(!data.available);
      try {
        const local = browserSummaries();
        setHistory([...data.analyses, ...local].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
        setHistoryState('ready');
      } catch {
        setHistory(data.analyses);
        setHistoryState(data.available ? 'ready' : 'off');
      }
    } catch {
      if (historyRequest.current === request) setHistoryState('error');
    }
  }

  useEffect(() => { void refreshHistory(); }, []);

  function navigate(next: Page) {
    window.scrollTo(0, 0);
    setPage(next);
    setError('');
    setNotice('');
    if (next === 'history') void refreshHistory();
  }

  function activate(data: Analysis) {
    setShowExamples(false);
    setWorkspaceVersion(version => version + 1);
    setAnalysis(data);
    setDraft(data.context);
    window.scrollTo(0, 0);
    setPage('overview');
    if (data.id) void refreshHistory();
  }

  async function inspect(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const previous = event ? undefined : analysis;
    if (!previous) {
      if (!mayReplace()) return;
      setAnalysis(undefined);
      setDraft(blankContext);
      setShowExamples(false);
    }
    setBusy('analyze');
    setError('');
    setNotice('');

    try {
      if (!previous && !url.trim()) throw new Error('Enter a public GitHub repository URL.');
      const params = new URLSearchParams();
      if (previous) params.set('refresh', 'true');
      if (previous?.id?.startsWith('local-')) params.set('persist', 'false');
      else if (previous?.id) params.set('from', previous.id);
      let next = await api<Analysis>('/api/analyses?' + params, jsonBody('POST', { url: previous?.repository.url ?? url }));
      if (previous) {
        if (!previous.id || previous.id.startsWith('local-')) next.context = previous.context;
        setUrl(next.repository.url);
        setNotice(!previous.repository.revision ? 'Refreshed from GitHub.' :
          previous.repository.revision === next.repository.revision ? 'Already on the latest revision.' :
            'A newer revision was found. Showing the updated analysis.');
      }
      if (!next.id) {
        try { next = saveBrowserAnalysis(next); }
        catch { setNotice('Browser storage unavailable. Export your brief before leaving this page.'); }
      }
      activate(next);
      if (previous && dirty) setDraft(draft);
    } catch (problem) {
      const message = problem instanceof Error ? problem.message : 'Couldn’t analyze the repository.';
      setError(previous ? message + ' Showing the last analysis of ' + previous.repository.name + '.' : message);
    } finally {
      setBusy(null);
    }
  }

  async function openSaved(id: string) {
    if (!mayReplace()) return;
    setBusy('open');
    setError('');
    setNotice('');
    try {
      const data = id.startsWith('local-') ? openBrowserAnalysis(id) : await api<Analysis>('/api/analyses/' + encodeURIComponent(id));
      setUrl(data.repository.url);
      activate(data);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Couldn’t open the saved analysis.');
    } finally {
      setBusy(null);
    }
  }

  async function saveContext() {
    if (!analysis?.id || busy) return;
    setBusy('save');
    setError('');
    setNotice('');
    try {
      const updated = analysis.id.startsWith('local-')
        ? saveBrowserAnalysis({ ...analysis, context: draft })
        : await api<Analysis>('/api/analyses/' + encodeURIComponent(analysis.id) + '/context', jsonBody('PATCH', draft));
      setAnalysis(updated);
      setNotice('Engineering context saved.');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Couldn’t save engineering context.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="layout">
      <a className="skip-link" href="#workspace">Skip to workspace</a>
      <header className="sidebar">
        <div className="brand"><Layers3 className="brand-mark" /><strong>StackAtlas</strong></div>
        <nav aria-label="Workspace">
          {pages.map(([key, label]) => {
            const Icon = icons[key];
            return (
              <button type="button" key={key} aria-current={page === key ? 'page' : undefined} onClick={() => navigate(key)} disabled={!!busy}>
                <Icon />{label}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-footer">
          <span className={'indicator ' + historyState} aria-hidden="true" />
          {historyState === 'ready' ? (browserOnly ? 'Saved in this browser' : 'MongoDB connected')
            : historyState === 'off' ? 'Session-only mode'
              : historyState === 'error' ? 'Saved analyses unavailable' : 'Checking storage…'}
        </div>
      </header>

      <main id="workspace" className="workspace">
        {page !== 'overview' && <header className="workspace-header">
          <h1>{pages.find(([key]) => key === page)?.[1]}</h1>
          {analysis && page !== 'history' && <p className="current-repo"><RepositoryName name={analysis.repository.name} /></p>}
        </header>}
        {error && <div className="message error" role="alert">{error}</div>}
        <div aria-live="polite">{notice && <div className="message success">{notice}</div>}</div>

        {page === 'overview' && (
          <>
            <section aria-label="Repository lookup" className={analysis ? 'import-panel compact' : 'import-panel'}>
              {!analysis && (
                <>
                  <div className="stack-art" aria-hidden="true"><i /><i /><i /></div>
                  <h1>Analyze a repository</h1>
                  <p>Explore services, dependencies and configuration risks in a public GitHub repository with Docker Compose.</p>
                </>
              )}
              <form onSubmit={inspect} noValidate>
                <label className="sr-only" htmlFor="repository-url">Public GitHub repository URL</label>
                <div className="form-row">
                  <div className="url-field">
                    <Link2 />
                    <input id="repository-url" type="url" name="repository-url" autoComplete="url" placeholder="https://github.com/owner/repo" value={url} onChange={(event) => setUrl(event.target.value)} disabled={!!busy} required />
                    {url && <button type="button" aria-label="Clear URL" disabled={!!busy} onClick={() => {
                      setUrl('');
                      document.getElementById('repository-url')?.focus();
                    }}><X /></button>}
                  </div>
                  <button className="button primary" disabled={!!busy}>{busy === 'analyze' ? 'Analyzing…' : 'Analyze repository'}<ArrowRight /></button>
                </div>
              </form>
            </section>
            {analysis && !busy && <button className="examples-toggle" aria-expanded={showExamples} onClick={() => setShowExamples(!showExamples)}>
              {showExamples ? 'Hide examples' : 'Try another example'}
            </button>}
            {(!analysis || showExamples) && !busy && (
              <section className="examples" aria-labelledby="example-title">
                <h2 id="example-title">Try an example</h2>
                {examples.map(([name, description, Icon]) => (
                  <button key={name} onClick={() => {
                    setShowExamples(false);
                    setError('');
                    setUrl('https://github.com/' + name);
                    document.getElementById('repository-url')?.focus();
                  }}>
                    <span className="example-icon"><Icon /></span>
                    <span><strong><RepositoryName name={name} /></strong><small>{description}</small></span>
                    <ChevronRight />
                  </button>
                ))}
              </section>
            )}
            {busy === 'analyze' && <Loading message="Reading the repository and its Compose configuration…" />}
            {analysis && <Overview key={analysis.createdAt + analysis.repository.url} data={analysis} busy={!!busy} refresh={() => void inspect()} onInfrastructure={findings => {
                navigate('infrastructure');
                if (findings) requestAnimationFrame(() => {
                  const heading = document.getElementById('risk-heading');
                  heading?.focus();
                  heading?.scrollIntoView({ block: 'start' });
                });
              }} />}
          </>
        )}
        {page === 'infrastructure' && analysis && <Infrastructure key={analysis.createdAt + analysis.repository.url} data={analysis} />}
        {analysis && (
          <div className="studio" hidden={page !== 'context'}>
            <ContextStudio key={workspaceVersion} data={analysis} draft={draft}
              onDraft={(value) => { setNotice(''); setDraft(value); }} onSave={saveContext} saving={busy === 'save'} />
          </div>
        )}
        {(page === 'infrastructure' || page === 'context') && !analysis && (
          <div className="panel"><p>Analyze a repository or open a saved analysis to use this workspace.</p><button type="button" className="button primary" onClick={() => navigate('overview')}>Go to overview</button></div>
        )}
        {page === 'history' && (
          <section className="panel" aria-labelledby="history-heading">
            <div className="panel-heading">
              <div><h2 id="history-heading">Recent repositories</h2><p>Open a previous repository analysis or edit its engineering context.</p></div>
              <button type="button" className="button secondary" onClick={() => void refreshHistory()} disabled={!!busy || historyState === 'loading'}>Refresh</button>
            </div>
            {historyState === 'loading' && <Loading message="Loading saved analyses…" />}
            {historyState === 'off' && <p>MongoDB is unavailable. You can analyze a repository and export a task brief in this session.</p>}
            {historyState === 'error' && <p role="alert">Couldn’t load saved analyses. Refresh to try again.</p>}
            {historyState === 'ready' && browserScoped && <p className="muted">New analyses and saved notes are stored in MongoDB. This browser’s cookie gives you access for 90 days. Clearing it removes access.</p>}
            {historyState === 'ready' && browserOnly && <p className="muted">The last 30 analyses and their notes stay in this browser. Clearing site data removes them.</p>}
            {historyState === 'ready' && !history.length && <p>Saved analyses will appear here after you analyze a repository.</p>}
            <ul className="history-list">
              {historyState === 'ready' && history.map((item) => (
                <li key={item.id}>
                  <div className="saved-repo"><FolderGit2 /><div><strong><RepositoryName name={item.repositoryName} /></strong><code>{item.path}{!browserOnly && item.id.startsWith('local-') && ' · Browser only'}</code></div></div>
                  <div><span>{item.serviceCount} {item.serviceCount === 1 ? 'service' : 'services'} · {item.findingCount} {item.findingCount === 1 ? 'finding' : 'findings'}</span><time dateTime={item.createdAt}>{formatDate(item.createdAt)}</time></div>
                  <button className="button secondary" type="button" disabled={!!busy} onClick={() => void openSaved(item.id)} aria-label={'Open analysis of ' + item.repositoryName}>Open</button>
                </li>
              ))}
            </ul>
            {busy === 'open' && <Loading message="Opening the saved analysis…" />}
          </section>
        )}
      </main>
    </div>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('The StackAtlas page is missing its React root.');
createRoot(rootElement).render(<StrictMode><StackAtlas /></StrictMode>);
