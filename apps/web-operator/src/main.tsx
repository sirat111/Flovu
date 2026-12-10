// ZUERST: Zod auf jitless stellen, BEVOR irgendein Schema gebaut wird (strenge CSP, ADR 0035). Dieser Import muss
// vor `./OperatorApp` stehen, da dessen Importkette @fluvo/schemas/operator-session (und damit Schemas) baut.
import { JITLESS_CONFIGURED } from './zod-jitless';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { OperatorApp } from './OperatorApp';
import './styles.css';

// Einstieg der Betreiber-App. Bewusst ohne Service Worker und ohne gespeichertes Thema: Die App folgt dem Gerät
// (tokens.css) und legt nichts im Browser ab (ADR 0070).
const rootEl = document.getElementById('root');
if (!rootEl) {
  // Lauter Fehler statt stiller Leere, falls index.html den Wurzelknoten verliert.
  throw new Error('root element #root not found');
}
// Referenz, damit der jitless-Import nicht wegoptimiert wird und garantiert zuerst läuft.
if (!JITLESS_CONFIGURED) throw new Error('zod jitless not configured');

createRoot(rootEl).render(
  <StrictMode>
    <OperatorApp />
  </StrictMode>,
);
