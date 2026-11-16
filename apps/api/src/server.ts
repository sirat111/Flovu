import { readFileSync } from 'node:fs';
import { assertDatabaseEnv } from '@fluvo/db';
import { buildApp } from './app.js';
import { parseServerEnv } from './server-env.js';
import { assertBuiltApp } from './static-dir.js';

// Server-Einstieg (`pnpm serve`, ADR 0035). Alles, was fehlen kann, wird VOR dem Lauschen geprueft,
// damit ein Fehlstart sofort und laut endet statt erst beim ersten Seitenaufruf.

const config = parseServerEnv(process.env);
assertDatabaseEnv(process.env);
assertBuiltApp(config.staticDir);

const tls =
  config.tls === undefined
    ? undefined
    : { cert: readFileSync(config.tls.certFile), key: readFileSync(config.tls.keyFile) };

const app = buildApp({
  staticDir: config.staticDir,
  log: { level: config.logLevel, stream: process.stdout },
  // Outbox-Verteiler im Sekundentakt (ADR 0056 Punkt 2).
  dispatch: { intervalMs: 1_000 },
  ...(tls === undefined ? {} : { tls }),
  ...(config.trustedProxy === undefined ? {} : { trustedProxy: config.trustedProxy }),
});

// Laufende Anfragen duerfen zu Ende laufen; danach endet der Prozess, auch wenn der DB-Pool noch
// Verbindungen offen haelt.
// Haengt eine Anfrage oder der Pool, endet der Prozess nach der Frist trotzdem — mit Exit-Code 1.
const SHUTDOWN_TIMEOUT_MS = 10_000;
let closing = false;
function shutdown(): void {
  if (closing) return;
  closing = true;
  setTimeout(() => {
    app.log.error('shutdown timed out');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();
  app.close().then(
    () => process.exit(0),
    (error: unknown) => {
      app.log.error({ err: error }, 'shutdown failed');
      process.exit(1);
    },
  );
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

// Fastify kennt das https der serverFactory nicht und meldete sonst „http://" — die Startzeile ist aber
// die Adresse, die am Geraet geoeffnet wird.
const scheme = tls === undefined ? 'http' : 'https';
await app.listen({
  host: config.host,
  port: config.port,
  listenTextResolver: (address) =>
    `Server listening at ${address.replace(/^https?:/, `${scheme}:`)}`,
});
