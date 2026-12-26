import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { base32Encode, formatTotpSecret, totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { assertDemoDatabase } from './demo-database-guard.js';
import {
  createFixedOperatorAccount,
  type FixedOperatorAccountResult,
} from './demo-operator-fixture.js';
import { ensureDemoCustomers, type DemoCustomersResult } from './demo-operator-customers.js';
import { parseServerEnv } from '../src/server-env.js';

// Lokale Vorfuehrung des Betreiber-Bereichs, nur ueber `pnpm serve:betreiber:throwaway` (ADR 0071): startet den
// Server mit eingeschaltetem Bereich unter `operator.localhost`, legt ein erfundenes Vorfuehr-Konto an und zeigt Name,
// Passwort, das Geheimnis zum Einscannen und laufend den gueltigen Code. Das gibt es nur hier, gegen eine
// Wegwerf-Datenbank, deren Inhalt mit dem Ende des Laufs verschwindet; das Programm selbst zeigt nie ein Geheimnis.

assertNoLegacyEnv(process.env);

// Dasselbe Merkmal, mit dem das Wegwerf-Werkzeug seine Umgebung kennzeichnet (packages/db/test/helpers/test-env-source.ts).
if (process.env['FLOVU_TEST_ENV_SOURCE'] !== 'environment') {
  process.stderr.write(
    'Nur gegen die Wegwerf-Datenbank: pnpm serve:betreiber:throwaway. Diese Vorführung zeigt Zugangsdaten.\n',
  );
  process.exit(2);
}
assertDemoDatabase(process.env);

const OPERATOR_HOST = 'operator.localhost';
const HOST = '127.0.0.1';
// Derselbe Wert, auf dem der Server lauscht: `FLOVU_PORT` des Aufrufers, sonst dessen Vorgabe.
const PORT = parseServerEnv(process.env).port;
const STEP_MS = 30_000;
const READY_TIMEOUT_MS = 60_000;
const READY_POLL_MS = 250;

const totpKey = randomBytes(32).toString('base64url');
const account = {
  login: 'op.vorfuehrung',
  password: `erfundenes Vorfuehrungs Passwort ${randomBytes(4).toString('hex')}`,
  secret: randomBytes(20),
};
const env = {
  ...process.env,
  FLOVU_HOST: HOST,
  FLOVU_PORT: String(PORT),
  FLOVU_OPERATOR_HOST: OPERATOR_HOST,
  FLOVU_OPERATOR_TOTP_KEY: totpKey,
  // Der Weg in den Betrieb eines Kunden gehoert zur Vorfuehrung; in Produktion bleibt der Schalter aus, bis Q116
  // beantwortet ist (ADR 0075 Nachtrag 2026-12-14 Punkt 4).
  FLOVU_OPERATOR_CUSTOMER_ACCESS: 'on',
  // Ebenso der Vertrag je Kunde (ADR 0069, Nachtrag 2026-12-22).
  FLOVU_OPERATOR_CONTRACT: 'on',
};

const server = spawn(
  process.execPath,
  ['--import', './apps/api/demo/enable-ts.mjs', 'apps/api/src/server.ts'],
  { env, stdio: 'inherit' },
);
let serverExited = false;
server.on('exit', (code) => {
  serverExited = true;
  process.exitCode = code ?? 1;
  process.exit();
});
// Liess sich der Server gar nicht starten, kommt kein `exit`; ohne diesen Weg hinge die Vorfuehrung.
server.on('error', (error) => {
  process.stderr.write(`Server nicht gestartet (${error.name}).\n`);
  serverExited = true;
  process.exit(1);
});

// Der Server endet mit der Vorfuehrung: bei jedem Abbruch, auch wenn er schon beim Hochfahren ist. Das Wegwerf-Werkzeug
// raeumt die Datenbank ab, sobald dieser Prozess endet. Ein zweites Signal wartet nicht mehr auf das geordnete Ende.
function stopServer(signal: NodeJS.Signals): void {
  if (serverExited || server.exitCode !== null) process.exit(process.exitCode ?? 1);
  server.kill(signal);
}
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    if (stopping) {
      server.kill('SIGKILL');
      process.exit(130);
    }
    stopping = true;
    stopServer(signal);
  });
}

async function waitForServer(): Promise<boolean> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline && !serverExited) {
    try {
      const response = await fetch(`http://${HOST}:${PORT}/api/health`);
      if (response.ok) return true;
    } catch (error) {
      // Noch nicht erreichbar: weiter warten. Alles ausser einem Netzfehler ist unerwartet.
      if (!(error instanceof TypeError)) throw error;
    }
    await delay(READY_POLL_MS);
  }
  return false;
}

function otpauthLine(): string {
  const label = encodeURIComponent(`flovu Vorführung:${account.login}`);
  return `otpauth://totp/${label}?secret=${base32Encode(account.secret)}&issuer=flovu&algorithm=SHA1&digits=6&period=30`;
}

if (!(await waitForServer())) {
  process.stderr.write('Server nicht bereit — siehe Ausgabe oben.\n');
  server.kill('SIGTERM');
  process.exit(1);
}

// Scheitert das Anlegen, endet auch der Server: Er liefe sonst ohne Konto weiter und hielte Port und Datenbank.
let created: FixedOperatorAccountResult;
try {
  created = await createFixedOperatorAccount(account, env);
} catch (error) {
  // Nur die Fehlerklasse: Eine Meldung kann Verbindungsdaten tragen.
  created = { ok: false, reason: error instanceof Error ? error.name : 'unbekannt' };
}
if (!created.ok) {
  process.stderr.write(`Vorführ-Konto nicht angelegt: ${created.reason}\n`);
  server.kill('SIGTERM');
  process.exit(1);
}

// Ohne Kunden waere die Startseite leer. Scheitert das Anlegen, endet auch hier der Server.
let customers: DemoCustomersResult | { readonly ok: false; readonly reason: string };
try {
  customers = await ensureDemoCustomers(env);
} catch (error) {
  customers = { ok: false, reason: error instanceof Error ? error.name : 'unbekannt' };
}
if (!customers.ok) {
  process.stderr.write(`Vorführ-Kunden nicht angelegt: ${customers.reason}\n`);
  server.kill('SIGTERM');
  process.exit(1);
}

const out = (text: string): void => {
  process.stdout.write(`${text}\n`);
};
out('');
out(
  'Betreiber-Vorführung (nur Wegwerf-Datenbank, alle Angaben erfunden und nach dem Ende ungültig):',
);
out(`  Betreiber-Bereich:  http://${OPERATOR_HOST}:${PORT}`);
out(
  `  Restaurant-App:     http://${HOST}:${PORT}  (Geräte-Code und PINs stehen oben in der Ausgabe der Testdaten)`,
);
out(`  Anmeldename:        ${account.login}`);
out(`  Passwort:           ${account.password}`);
out(`  Geheimnis:          ${formatTotpSecret(account.secret)}`);
out(`  Zum Einscannen:     ${otpauthLine()}`);
out(
  '  Jeder Code gilt nur einmal; der nächste kommt spätestens nach 30 Sekunden. Beenden mit Strg+C.',
);
out('');

// Laufende Code-Anzeige: der Code, den die naechste Anmeldung annimmt. Der Abschnitt des Anlegens ist verbraucht.
const showCode = (): void => {
  const now = new Date();
  const step = Math.max(totpStepAt(now), created.step + 1);
  out(`  ${now.toLocaleTimeString('de-DE')}  Code: ${totpCodeAt(account.secret, step)}`);
};
showCode();
setTimeout(
  () => {
    showCode();
    setInterval(showCode, STEP_MS);
  },
  STEP_MS - (Date.now() % STEP_MS),
);
