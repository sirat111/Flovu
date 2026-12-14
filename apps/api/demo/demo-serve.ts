import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Start der Restaurant-App gegen die Wegwerf-Datenbank, ohne Betreiber-Bereich. Das Werkzeug gibt die Zugangsdaten der
// Betreiber-Rolle mit, weil die Testdaten sie brauchen; für den Server wäre der Bereich damit halb eingestellt, und er
// verweigerte den Start. Mit Betreiber-Bereich startet `demo-operator-serve.ts`.
assertNoLegacyEnv(process.env);
for (const name of Object.keys(process.env)) {
  if (name.startsWith('FLOVU_OPERATOR_')) delete process.env[name];
}
await import('../src/server.js');
