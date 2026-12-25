// `node tools/e2e/tls-front-cli.mjs <port> <zielport>` — startet den TLS-Vorsatz (tls-front.mjs). Playwright beginnt ihn
// für WebKit selbst und beendet ihn mit dem Lauf.
import { assertNoLegacyEnv } from '../legacy-env/legacy-env.mjs';
import { throwawayCertificate, tlsFront } from './tls-front.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

const [port, targetPort] = process.argv.slice(2).map(Number);
tlsFront(throwawayCertificate(), targetPort).listen(port, '127.0.0.1');
