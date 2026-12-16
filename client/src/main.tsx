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
