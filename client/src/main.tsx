import { StrictMode, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';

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
