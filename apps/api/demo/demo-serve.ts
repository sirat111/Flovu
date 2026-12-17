import { randomUUID } from 'node:crypto';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { injectCallbackTicket, injectVoiceOrder } from './demo-live-inject.js';
import { listenForDemoKeys } from './demo-live-keys.js';

// Start der Restaurant-App gegen die Wegwerf-Datenbank, ohne Betreiber-Bereich. Das Werkzeug gibt die Zugangsdaten der
// Betreiber-Rolle mit, weil die Testdaten sie brauchen; für den Server wäre der Bereich damit halb eingestellt, und er
// verweigerte den Start. Mit Betreiber-Bereich startet `demo-operator-serve.ts`.
assertNoLegacyEnv(process.env);
for (const name of Object.keys(process.env)) {
  if (name.startsWith('FLOVU_OPERATOR_')) delete process.env[name];
}
await import('../src/server.js');

// Ein Anruf auf Knopfdruck, damit die Live-Meldung am Tablet vorführbar ist (ADR 0076).
const deps = { now: () => new Date(), newId: () => randomUUID() };
listenForDemoKeys(
  process.stdin,
  [
    { key: 'b', label: 'neue KI-Bestellung', run: () => injectVoiceOrder(deps) },
    { key: 'r', label: 'neuer Rückruf-Zettel', run: () => injectCallbackTicket(deps) },
  ],
  (text) => void process.stdout.write(`${text}\n`),
);
