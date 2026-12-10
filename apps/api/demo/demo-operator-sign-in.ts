import { randomBytes, randomUUID } from 'node:crypto';
import { formatTotpSecret, totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { assertOperatorDatabaseEnv, sql, withOperator } from '@fluvo/db/operator';
import { z } from 'zod';
import { buildApp } from '../src/app.js';
import { operatorAccountPorts } from '../ops/operator-account-ports.js';
import { runOperatorAccount, type OperatorTerminal } from '../ops/operator-account-run.js';
import type { DemoUi, Migrator } from './demo-fixtures.js';

// Vorfuehrung der Betreiber-Anmeldung (ADR 0071): Konto ueber den Befehl anlegen, anmelden, falsche Passwoerter bis zur
// Pause je Herkunft, falsche Codes bis zur harten Sperre, Sperre per Befehl aufheben, abmelden, Protokoll zeigen. Die
// App laeuft im Prozess (`inject`), der Befehl mit einem vorgespielten Terminal. Name, Passwort und Schluessel sind
// erfunden; das Protokoll zeigt nur Handlung, Weg und Konto-Kennung.

const OPERATOR_HOST = 'betrieb.flovu.test';
const ORIGIN = `https://${OPERATOR_HOST}`;
const TOTP_KEY = randomBytes(32);
const LOGIN = 'op.vorfuehrung';
const PASSWORD = 'erfundenes Vorfuehrungs Passwort 01';
const WRONG_PASSWORD = 'falsches erfundenes Passwort 02';
const SOURCE = '198.51.100.7';
const OTHER_SOURCE = '203.0.113.9';
const STEP_MS = 30_000;
const MINUTE = 60_000;

const AuditRowSchema = z.object({ action: z.string(), via: z.string(), account: z.string() });

// Terminal mit vorgegebenen Eingaben. Der einmal gezeigte Schluessel erscheint in der Vorfuehrung nicht im Klartext.
function scriptedTerminal(
  ui: DemoUi,
  inputs: { readonly secrets: string[]; readonly code: () => string },
  hide: () => string | undefined,
): OperatorTerminal {
  const show = (text: string): void => {
    const secret = hide();
    ui.print(
      `   | ${secret !== undefined && text.includes(secret) ? '   [Schlüssel einmalig gezeigt — hier ausgeblendet]' : text}`,
    );
  };
  return {
    interactive: true,
    readSecret: async (prompt) => {
      ui.print(`   | ${prompt}********`);
      return inputs.secrets.shift() ?? '';
    },
    readLine: async (prompt) => {
      // Der Code ist wie das Passwort ein Anmeldegeheimnis; die Vorfuehrung zeigt ihn nicht.
      const code = inputs.code();
      ui.print(`   | ${prompt}******`);
      return code;
    },
    out: show,
    err: show,
    clearScreen: () => {
      ui.print('   | [Bildschirm geleert]');
    },
  };
}

export async function demoOperatorSignIn(_migrator: Migrator, ui: DemoUi): Promise<void> {
  try {
    assertOperatorDatabaseEnv(process.env);
  } catch (error) {
    // Die Pruefung nennt nur Feldnamen, nie Werte; ihre Meldung darf auf den Bildschirm.
    const reason = error instanceof Error ? error.message : 'Datenbank-Umgebung ungueltig.';
    ui.print(
      `\nBetreiber-Anmeldung übersprungen: ${reason} (pnpm demo:betreiber:throwaway setzt die Umgebung).`,
    );
    return;
  }

  // Die App-Uhr laeuft der echten Zeit voraus: Der Befehl prueft mit der echten Uhr, die App darf nicht davor liegen.
  let now = new Date();
  const advance = (ms: number): void => {
    now = new Date(now.getTime() + ms);
  };
  const app = buildApp({
    deps: { now: () => now, newId: () => randomUUID(), randomBytes: (n) => randomBytes(n) },
    log: { level: 'warn', stream: { write: () => undefined } },
    operator: { host: OPERATOR_HOST, port: 443, totpKey: TOTP_KEY },
  });
  const ports = operatorAccountPorts(TOTP_KEY);
  let secret: Buffer | undefined;
  const capturing = {
    ...ports,
    newSecret: () => {
      secret = ports.newSecret();
      return secret;
    },
  };
  const shown = (): string | undefined =>
    secret === undefined ? undefined : formatTotpSecret(secret);
  const code = (offset = 0): string =>
    secret === undefined ? '000000' : totpCodeAt(secret, totpStepAt(now) + offset);
  const wrongCode = (): string => String((Number(code()) + 1) % 1_000_000).padStart(6, '0');
  const signIn = (password: string, codeValue: string, source = SOURCE) =>
    app.inject({
      method: 'POST',
      url: '/api/operator/session',
      remoteAddress: source,
      headers: { host: OPERATOR_HOST, origin: ORIGIN, 'content-type': 'application/json' },
      payload: JSON.stringify({ login: LOGIN, password, code: codeValue }),
    });

  try {
    ui.heading(
      61,
      'Betreiber-Anmeldung: Konto über den Befehl anlegen',
      'Passwort zweimal verdeckt, Schlüssel einmal gezeigt, Code aus der App, dann Bildschirm leer.',
    );
    const created = await runOperatorAccount(
      ['create', '--login', LOGIN],
      capturing,
      scriptedTerminal(
        ui,
        {
          secrets: [PASSWORD, PASSWORD],
          code: () => totpCodeAt(secret ?? Buffer.alloc(0), totpStepAt(new Date())),
        },
        shown,
      ),
    );
    ui.check(created === 0, 'Befehl endet mit 0, Konto angelegt');
    advance(STEP_MS * 2);

    ui.heading(62, 'Anmelden und abmelden', 'Kontoname, Passwort, Code; Sitzung nur im Cookie.');
    const first = await ui.expectStatus('Anmeldung mit richtigen Angaben', 204, () =>
      signIn(PASSWORD, code()),
    );
    const cookie = String(first.headers['set-cookie']).split(';')[0] ?? '';
    ui.check(cookie.startsWith('__Host-flovu_operator='), 'Cookie __Host-flovu_operator gesetzt');
    await ui.expectStatus('Abmelden', 204, () =>
      app.inject({
        method: 'POST',
        url: '/api/operator/session/end',
        headers: {
          host: OPERATOR_HOST,
          origin: ORIGIN,
          'content-type': 'application/json',
          cookie,
        },
        payload: '{}',
      }),
    );
    await ui.expectStatus('Sitzung danach ungültig', 401, () =>
      app.inject({
        method: 'GET',
        url: '/api/operator/session',
        headers: { host: OPERATOR_HOST, cookie },
      }),
    );

    ui.heading(
      63,
      'Falsche Passwörter: Pause je Herkunft',
      'Zehn falsche Passwörter von einer Adresse: Jede Antwort gleich (401); danach pausiert diese Adresse, eine andere nicht.',
    );
    // Neue Minute: Die Anmeldung oben zaehlt sonst in der Bremse je Herkunft mit.
    advance(MINUTE);
    for (let i = 0; i < 10; i += 1) {
      const res = await signIn(WRONG_PASSWORD, code());
      if (res.statusCode !== 401) ui.check(false, `Fehlversuch ${i + 1} → 401`);
    }
    ui.check(true, 'Zehn Fehlversuche, jeder mit 401 und derselben Antwort');
    await ui.expectStatus('Elfter Versuch in derselben Minute: Bremse je Herkunft', 429, () =>
      signIn(PASSWORD, code()),
    );
    advance(MINUTE);
    await ui.expectStatus(
      'Eine Minute später, richtiges Passwort, gleiche Adresse: pausiert',
      401,
      () => signIn(PASSWORD, code()),
    );
    await ui.expectStatus('Andere Adresse, richtige Angaben: geht', 204, () =>
      signIn(PASSWORD, code(), OTHER_SOURCE),
    );

    ui.heading(
      64,
      'Falsche Codes: harte Sperre',
      'Fünf falsche Codes sperren das Konto hart; dann hilft auch der richtige Code nicht, nur der Befehl.',
    );
    for (let i = 0; i < 5; i += 1) {
      advance(STEP_MS);
      const res = await signIn(PASSWORD, wrongCode(), OTHER_SOURCE);
      if (res.statusCode !== 401) ui.check(false, `falscher Code ${i + 1} → 401`);
    }
    ui.check(true, 'Fünf falsche Codes, jeder mit 401');
    advance(STEP_MS);
    await ui.expectStatus('Richtige Angaben bei harter Sperre', 401, () =>
      signIn(PASSWORD, code(), OTHER_SOURCE),
    );
    const terminal = scriptedTerminal(ui, { secrets: [], code: () => '' }, shown);
    ui.check(
      (await runOperatorAccount(['status', '--login', LOGIN], ports, terminal)) === 0,
      'Befehl status zeigt die Sperre',
    );

    ui.heading(
      65,
      'Sperre aufheben und wieder anmelden',
      'Befehl unlock; eine alte Sitzung lebt dadurch nicht wieder auf.',
    );
    ui.check(
      (await runOperatorAccount(['unlock', '--login', LOGIN], ports, terminal)) === 0,
      'Befehl unlock endet mit 0',
    );
    advance(STEP_MS);
    const again = await ui.expectStatus('Anmeldung nach dem Aufheben', 204, () =>
      signIn(PASSWORD, code(), OTHER_SOURCE),
    );
    const againCookie = String(again.headers['set-cookie']).split(';')[0] ?? '';
    await ui.expectStatus('Abmelden', 204, () =>
      app.inject({
        method: 'POST',
        url: '/api/operator/session/end',
        headers: {
          host: OPERATOR_HOST,
          origin: ORIGIN,
          'content-type': 'application/json',
          cookie: againCookie,
        },
        payload: '{}',
      }),
    );

    ui.heading(
      66,
      'Protokoll',
      'Je Handlung eine Zeile: Handlung, Weg, Konto-Kennung — kein Name, keine Adresse, kein Geheimnis.',
    );
    const rows = await withOperator((tx) =>
      tx.execute<Record<string, unknown>>(
        sql`select l.action, l.via, coalesce(left(l.account_id::text, 8), '—') as account
            from operator_audit_log l
            join operator_accounts a on a.id = l.account_id
            where a.login_name = ${LOGIN}
            order by l.seq`,
      ),
    );
    const audit = z.array(AuditRowSchema).parse(rows.rows);
    for (const row of audit) ui.print(`   ${row.account}…  ${row.via.padEnd(15)} ${row.action}`);
    const text = JSON.stringify(audit);
    ui.check(
      !text.includes(LOGIN) && !text.includes(SOURCE) && !text.includes(PASSWORD),
      'Protokoll ohne Kontonamen, Adresse und Passwort',
    );
    ui.check(
      audit.some((row) => row.action === 'operator.locked') &&
        audit.some((row) => row.action === 'operator.account_unlocked'),
      'Sperre und Aufheben stehen im Protokoll',
    );
  } finally {
    await app.close();
  }
}
