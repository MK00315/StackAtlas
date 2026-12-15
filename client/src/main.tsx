import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('The StackAtlas page is missing its React root.');
}

createRoot(rootElement).render(
  <StrictMode>
    <main>
      <h1>StackAtlas</h1>
      <p>Unified Code-to-Cloud Intelligence Platform</p>
    </main>
  </StrictMode>,
);
