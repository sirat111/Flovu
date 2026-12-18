// ZUERST: Zod auf jitless stellen, BEVOR irgendein Schema gebaut wird (strenge CSP, ADR 0035). Dieser
// Import muss vor `./App` stehen, da dessen Importkette @fluvo/schemas (und damit die Schemas) baut.
import { JITLESS_CONFIGURED } from './zod-jitless';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './ErrorBoundary';
import {
  createClientErrorReporter,
  installClientErrorReporter,
} from './error-report/client-error-report';
import { createBrowserLive } from './live/browser-live';
import { createIndexedDbSnapshotStorage } from './outage/indexeddb-storage';
import { APP_VERSION } from './pwa/app-version';
import { startBrowserAppUpdate } from './pwa/browser-app-update';
import { createWorkHolds } from './pwa/work-holds';
import { applyThemeChoice, readThemeChoice } from './theme';
import './styles.css';

// Einstieg der PWA: bindet das Design-System (ueber styles.css) ein und haengt die Shell an #root.
const rootEl = document.getElementById('root');
if (!rootEl) {
  // Lauter Fehler statt stiller Leere, falls index.html den Wurzelknoten verliert.
  throw new Error('root element #root not found');
}
// Referenz, damit der jitless-Import nicht wegtree-shaked wird und garantiert zuerst laeuft.
if (!JITLESS_CONFIGURED) throw new Error('zod jitless not configured');

// Fehler der App gehen an den eigenen Meldeweg des Servers (ADR 0060), nur Werte aus festen Listen. Vor der
// Anmeldung weist der Server sie ab; ohne Netz wird verworfen.
installClientErrorReporter(
  createClientErrorReporter({
    fetchImpl: (input, init) => window.fetch(input, init),
    version: APP_VERSION,
    now: () => Date.now(),
    schedule: (callback, delayMs) => {
      window.setTimeout(callback, delayMs);
    },
    isOnline: () => navigator.onLine,
  }),
);

// Das gewählte Thema dieses Geräts vor dem ersten Zeichnen, damit nichts im falschen Thema aufblitzt.
applyThemeChoice(readThemeChoice());

// Service Worker registrieren und neue Fassungen uebernehmen (Fehlerbehandlung dort, kein Inline-Skript).
// Nur im gebauten Stand: sw.js entsteht erst beim Build; im Entwicklungsserver gaebe es die Datei nicht und
// jede Seite meldete einen Registrierungsfehler.
const workHolds = createWorkHolds();
const appUpdate = import.meta.env.PROD
  ? startBrowserAppUpdate(workHolds, () => window.location.reload())
  : null;

createRoot(rootEl).render(
  <StrictMode>
    {/* Äußerste Grenze nur für Renderfehler; unbehandelte Ablehnungen fängt die Grenze in der App. */}
    <ErrorBoundary catchRejections={false}>
      <App
        workHolds={workHolds}
        snapshotStorage={createIndexedDbSnapshotStorage()}
        live={createBrowserLive()}
        {...(appUpdate === null ? {} : { updateStatus: appUpdate })}
      />
    </ErrorBoundary>
  </StrictMode>,
);
