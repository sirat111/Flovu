// ZUERST: Zod auf jitless stellen, BEVOR irgendein Schema gebaut wird (strenge CSP, ADR 0035). Dieser
// Import muss vor `./App` stehen, da dessen Importkette @fluvo/schemas (und damit die Schemas) baut.
import { JITLESS_CONFIGURED } from './zod-jitless';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './ErrorBoundary';
import { registerServiceWorker } from './pwa/register';
import './styles.css';

// Einstieg der PWA: bindet das Design-System (ueber styles.css) ein und haengt die Shell an #root.
const rootEl = document.getElementById('root');
if (!rootEl) {
  // Lauter Fehler statt stiller Leere, falls index.html den Wurzelknoten verliert.
  throw new Error('root element #root not found');
}
// Referenz, damit der jitless-Import nicht wegtree-shaked wird und garantiert zuerst laeuft.
if (!JITLESS_CONFIGURED) throw new Error('zod jitless not configured');

createRoot(rootEl).render(
  <StrictMode>
    {/* Äußerste Grenze nur für Renderfehler; unbehandelte Ablehnungen fängt die Grenze in der App. */}
    <ErrorBoundary catchRejections={false}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// Service Worker registrieren (Fehlerbehandlung in register.ts, kein Inline-Skript). Nur im gebauten
// Stand: sw.js entsteht erst beim Build; im Entwicklungsserver gaebe es die Datei nicht und jede
// Seite meldete einen Registrierungsfehler.
if (import.meta.env.PROD) {
  registerServiceWorker();
}
