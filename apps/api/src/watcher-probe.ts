import { randomUUID } from 'node:crypto';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { PROBE_EXIT_CODES, PROBE_LINES, runWatcherProbe } from './error-report/probe.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Probe-Meldung an den Waechter (ADR 0060). Liegt bei den Server-Quellen, damit sie im Image des Servers
// steckt und im laufenden Container mit dessen Einstellungen laeuft:
//   docker compose … exec app node --import ./apps/api/demo/enable-ts.mjs apps/api/src/watcher-probe.ts
// Exit 0 angenommen, 1 nicht angenommen oder unerwarteter Fehler, 2 kein Meldeweg eingerichtet (kein
// Versuch), 3 Meldeweg-Einstellungen ungueltig (kein Versuch).

const write = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

let code: number;
try {
  code = await runWatcherProbe({
    env: process.env,
    now: () => new Date(),
    newId: randomUUID,
    out: write,
  });
} catch {
  // Nur die feste Zeile: ein Fehlertext koennte die Melde-Adresse tragen.
  write(PROBE_LINES.unexpected);
  code = PROBE_EXIT_CODES.unexpected;
}
// Vor `process.exit` muss stdout geleert sein; an Pipes schreibt Node asynchron.
await new Promise<void>((resolve) => {
  process.stdout.write('', () => {
    resolve();
  });
});
process.exit(code);
