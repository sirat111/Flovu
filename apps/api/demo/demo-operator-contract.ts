import { randomBytes, randomUUID } from 'node:crypto';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { createTenant } from '@fluvo/db/maintenance';
import { assertOperatorDatabaseEnv, sql, withOperator } from '@fluvo/db/operator';
import {
  type ContractTerms,
  OperatorContractAppendedResponseSchema,
  OperatorContractResponseSchema,
} from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { z } from 'zod';
import { operatorAccountPorts } from '../ops/operator-account-ports.js';
import { buildApp } from '../src/app.js';
import { berlinDate } from '../src/operator/areas/price-list-rules.js';
import { checkDemoDatabase, DEMO_DATABASE_MESSAGES } from './demo-database-guard.js';
import type { DemoUi, Migrator } from './demo-fixtures.js';

// Vorführung des Vertrags je Kunde (ADR 0069, Nachtrag 2026-12-22): eine erste Fassung für ein Restaurant, eine zweite
// mit späterem „gültig ab“, das andere bleibt ohne Vertrag; eine veraltete Nummer, ein unbekannter Kunde, Ändern und
// Löschen werden abgewiesen; Protokoll und Logzeilen nennen keinen Betrag; ohne Schalter gibt es die Wege nicht. Die App
// läuft im Prozess (`inject`). Beträge, Namen und Konto sind erfunden, Kennungen erscheinen nur gekürzt.

const OPERATOR_HOST = 'betrieb.flovu.test';
const ORIGIN = `https://${OPERATOR_HOST}`;
const TIMEZONE = 'Europe/Berlin';
const NAME_A = 'Pizzeria Sonnenhof (erfunden)';
const NAME_B = 'Imbiss Abendrot (erfunden)';
// Der beim Anlegen geprüfte Code ist verbraucht: Die Uhr der App geht eine Minute vor. Ihr Tag in Deutschland ist der
// Beginn der ersten Fassung.
const APP_NOW = new Date(Date.now() + 60_000);
const TODAY = berlinDate(APP_NOW);

// Siebenstellige Beträge als Suchmarken: So kommen sie in keiner Kennung, Zeit oder Antwortzeit zufällig vor.
const FIRST: ContractTerms = {
  valid_from: TODAY,
  status: 'active',
  commission_rate_bp: 123,
  setup_fee_cents: 9_876_502,
  minimum_cents: 7_654_302,
  modules: {
    base: { price_cents: 8_765_402 },
    kitchen: { price_cents: 0 },
    kitchen_station: null,
    driver: null,
    website: null,
    phone_ai: { price_cents: 6_543_202 },
    whatsapp: null,
  },
};
const PAUSED: ContractTerms = { ...FIRST, valid_from: '2099-02-01', status: 'paused' };
const AMOUNTS = ['9876502', '7654302', '8765402', '6543202'];

const STATE_LABELS: Readonly<Record<string, string>> = {
  current: 'gilt heute',
  upcoming: 'gilt künftig',
  past: 'abgelöst',
  superseded: 'am selben Tag berichtigt',
};
const STATUS_LABELS: Readonly<Record<string, string>> = {
  setup: 'in Einrichtung',
  active: 'aktiv',
  paused: 'pausiert',
  cancelled: 'gekündigt',
};

const AuditRowSchema = z.object({ customer: z.string(), whole_line: z.string() });

const shortId = (id: string): string => `${id.slice(0, 8)}…`;
const carriesAmount = (text: string): boolean => AMOUNTS.some((amount) => text.includes(amount));

interface SignedIn {
  readonly app: FastifyInstance;
  readonly accountId: string;
  readonly logLines: readonly string[];
  readonly cookie: string;
}

// Startet die App mit oder ohne Schalter und meldet ein erfundenes Konto an, das nur in diesem Lauf gilt.
async function signedInApp(contract: boolean): Promise<SignedIn | undefined> {
  const totpKey = randomBytes(32);
  const secret = randomBytes(20);
  const login = `op.vertrag.${randomBytes(3).toString('hex')}`;
  const password = `erfundenes Vertrags Passwort ${randomBytes(4).toString('hex')}`;
  const created = await operatorAccountPorts(totpKey).create({
    login,
    password,
    secret,
    code: totpCodeAt(secret, totpStepAt(new Date())),
  });
  if (!created.ok) return undefined;
  const logLines: string[] = [];
  const app = buildApp({
    deps: { now: () => APP_NOW, newId: () => randomUUID(), randomBytes: (n) => randomBytes(n) },
    log: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
    operator: { host: OPERATOR_HOST, port: 443, totpKey, contract },
  });
  const res = await app.inject({
    method: 'POST',
    url: '/api/operator/session',
    headers: { host: OPERATOR_HOST, origin: ORIGIN, 'content-type': 'application/json' },
    payload: JSON.stringify({ login, password, code: totpCodeAt(secret, totpStepAt(APP_NOW)) }),
  });
  if (res.statusCode !== 204) {
    await app.close();
    return undefined;
  }
  const cookie = String(res.headers['set-cookie']).split(';')[0] ?? '';
  return { app, accountId: created.accountId, logLines, cookie };
}

const contractUrl = (tenantId: string): string => `/api/operator/customers/${tenantId}/contract`;

const load = (session: SignedIn, tenantId: string): Promise<LightMyRequestResponse> =>
  session.app.inject({
    method: 'GET',
    url: contractUrl(tenantId),
    headers: { host: OPERATOR_HOST, cookie: session.cookie },
  });

const send = (
  session: SignedIn,
  method: 'POST' | 'PUT' | 'DELETE',
  tenantId: string,
  expectedVersionNo: number | null,
  terms: ContractTerms,
): Promise<LightMyRequestResponse> =>
  session.app.inject({
    method,
    url: contractUrl(tenantId),
    headers: {
      host: OPERATOR_HOST,
      origin: ORIGIN,
      'content-type': 'application/json',
      cookie: session.cookie,
    },
    payload: JSON.stringify({
      tenant_id: tenantId,
      expected_version_no: expectedVersionNo,
      terms,
    }),
  });

async function createDemoTenant(migrator: Migrator, name: string): Promise<string | undefined> {
  const result = await createTenant(
    migrator,
    randomUUID(),
    { name, timezone: TIMEZONE, business_day_cutoff: '05:00', transfer_phone: '+49 30 23125 902' },
    { now: () => new Date(), newId: () => randomUUID() },
  );
  return result.ok ? result.tenantId : undefined;
}

async function auditRows(accountId: string): Promise<z.infer<typeof AuditRowSchema>[]> {
  const result = await withOperator((tx) =>
    tx.execute<Record<string, unknown>>(
      sql`select customer_tenant_id::text as customer, to_jsonb(l)::text as whole_line
            from operator_audit_log l
           where account_id = ${accountId} and action = 'operator.contract_versioned'
           order by seq`,
    ),
  );
  return z.array(AuditRowSchema).parse(result.rows);
}

export async function demoOperatorContract(migrator: Migrator, ui: DemoUi): Promise<void> {
  try {
    assertOperatorDatabaseEnv(process.env);
  } catch (error) {
    // Die Prüfung nennt nur Feldnamen, nie Werte; ihre Meldung darf auf den Bildschirm.
    const reason = error instanceof Error ? error.message : 'Datenbank-Umgebung ungueltig.';
    ui.print(
      `\nVertrag übersprungen: ${reason} (pnpm demo:betreiber:throwaway setzt die Umgebung).`,
    );
    return;
  }
  // Der Abschnitt legt Restaurants und Betreiber-Konten an: nie gegen eine Datenbank außerhalb dieses Rechners.
  const guard = checkDemoDatabase(process.env);
  if (!guard.ok) {
    ui.print(`\n${DEMO_DATABASE_MESSAGES[guard.reason]}`);
    ui.check(false, 'Vertrag nur gegen eine Datenbank auf diesem Rechner');
    return;
  }

  const a = await createDemoTenant(migrator, NAME_A);
  const b = await createDemoTenant(migrator, NAME_B);
  const session = await signedInApp(true);
  try {
    ui.heading(
      89,
      'Vertrag für ein Restaurant anlegen',
      `Zwei erfundene Restaurants ohne Vertrag. „Sonnenhof“ bekommt eine erste Fassung, aktiv ab heute (${TODAY}).`,
    );
    ui.check(
      a !== undefined && b !== undefined && session !== undefined,
      'Beide Restaurants angelegt, Betreiber angemeldet',
    );
    if (a === undefined || b === undefined || session === undefined) return;

    const read = async (tenantId: string) =>
      OperatorContractResponseSchema.parse((await load(session, tenantId)).json());
    const empty = await read(a);
    ui.check(
      empty.versions.length === 0 && empty.contract_start === null,
      '„Sonnenhof“ hat noch keinen Vertrag',
    );
    const created = await ui.expectStatus('Erste Fassung anfügen', 201, () =>
      send(session, 'POST', a, null, FIRST),
    );
    const first = OperatorContractAppendedResponseSchema.parse(created.json()).version_no;
    ui.check(first === 1, `Fassung Nummer ${first}`);
    ui.check(!carriesAmount(created.body), 'Die Antwort auf das Anfügen nennt keinen Betrag');
    ui.check((await read(b)).versions.length === 0, '„Abendrot“ bleibt ohne Vertrag');

    ui.heading(
      90,
      'Eine zweite Fassung mit späterem „gültig ab“',
      'Pausiert ab einem fernen Tag. Die erste Fassung bleibt, wie sie war; heute gilt weiter sie.',
    );
    await ui.expectStatus('Zweite Fassung anfügen', 201, () =>
      send(session, 'POST', a, first, PAUSED),
    );
    const both = await read(a);
    for (const version of both.versions) {
      ui.print(
        `   Nr. ${version.version_no}  ab ${version.terms.valid_from}  ${STATUS_LABELS[version.terms.status] ?? version.terms.status}  (${STATE_LABELS[version.state] ?? version.state})`,
      );
    }
    ui.check(
      both.versions.map((version) => version.state).join(',') === 'upcoming,current',
      'Heute gilt Nummer 1, Nummer 2 gilt künftig',
    );
    ui.check(both.contract_start === TODAY, `Vertragsbeginn ${both.contract_start ?? '—'}`);
    ui.check(both.latest_version_no === 2, 'Zuletzt angefügt: Nummer 2');

    ui.heading(
      91,
      'Was der Server ablehnt',
      'Eine Fassung lässt sich nicht ändern oder löschen; wer mit einer alten Nummer anfügt, überschreibt nichts.',
    );
    await ui.expectStatus(`Anfügen mit alter Nummer ${first}: abgelehnt`, 409, () =>
      send(session, 'POST', a, first, { ...FIRST, status: 'cancelled' }),
    );
    await ui.expectStatus('Ändern: diesen Weg gibt es nicht', 404, () =>
      send(session, 'PUT', a, 2, FIRST),
    );
    await ui.expectStatus('Löschen: diesen Weg gibt es nicht', 404, () =>
      send(session, 'DELETE', a, 2, FIRST),
    );
    await ui.expectStatus('Unbekannter Kunde: nicht gefunden', 404, () =>
      send(session, 'POST', randomUUID(), null, FIRST),
    );
    ui.check((await read(a)).versions.length === 2, 'Es bleibt bei zwei Fassungen');

    ui.heading(
      92,
      'Protokoll und Logzeilen ohne Beträge',
      'Je Fassung eine Zeile: welches Konto, welcher Kunde. Nie ein Betrag.',
    );
    const audit = await auditRows(session.accountId);
    for (const row of audit) ui.print(`   Kunde ${shortId(row.customer)}  Fassung angefügt`);
    ui.check(
      audit.length === 2 && audit.every((row) => row.customer === a),
      'Genau zwei Zeilen, beide für „Sonnenhof“',
    );
    ui.check(!audit.some((row) => carriesAmount(row.whole_line)), 'Kein Betrag im Protokoll');
    ui.check(
      session.logLines.length > 0 && !carriesAmount(session.logLines.join('\n')),
      `Kein Betrag in ${session.logLines.length} Logzeilen des Servers`,
    );

    ui.heading(
      93,
      'Schalter aus: Den Vertrag gibt es nicht',
      'So startet der Server, solange niemand den Schalter ausdrücklich anstellt.',
    );
    const off = await signedInApp(false);
    ui.check(off !== undefined, 'Server ohne Schalter gestartet, Betreiber angemeldet');
    if (off === undefined) return;
    try {
      await ui.expectStatus('Lesen: nicht gefunden', 404, () => load(off, a));
      await ui.expectStatus('Anfügen: nicht gefunden', 404, () => send(off, 'POST', a, 2, FIRST));
    } finally {
      await off.app.close();
    }
  } finally {
    await session?.app.close();
  }
}
