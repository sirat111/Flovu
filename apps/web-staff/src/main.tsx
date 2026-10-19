import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { registerServiceWorker } from './pwa/register';
import './styles.css';

// Einstieg der PWA: bindet das Design-System (ueber styles.css) ein und haengt die Shell an #root.
const rootEl = document.getElementById('root');
if (!rootEl) {
  // Lauter Fehler statt stiller Leere, falls index.html den Wurzelknoten verliert.
  throw new Error('root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Service Worker registrieren (Fehlerbehandlung in register.ts, kein Inline-Skript). Nur im gebauten
// Stand: sw.js entsteht erst beim Build; im Entwicklungsserver gaebe es die Datei nicht und jede
// Seite meldete einen Registrierungsfehler.
if (import.meta.env.PROD) {
  registerServiceWorker();
}
