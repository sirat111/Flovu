import { randomBytes, randomUUID } from 'node:crypto';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { createTenant } from '@fluvo/db/maintenance';
import { assertOperatorDatabaseEnv, sql, withOperator } from '@fluvo/db/operator';
import {
  type OperatorBillingDetails,
  OperatorBillingDetailsResponseSchema,
  OperatorBillingDetailsSavedResponseSchema,
} from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { z } from 'zod';
import { operatorAccountPorts } from '../ops/operator-account-ports.js';
import { buildApp } from '../src/app.js';
import { checkDemoDatabase, DEMO_DATABASE_MESSAGES } from './demo-database-guard.js';
import type { DemoUi, Migrator } from './demo-fixtures.js';

// Vorführung der Rechnungsdaten je Kunde (ADR 0069 und 0071, Nachträge 2026-12-16): speichern und ändern für ein
// Restaurant, das andere bleibt leer; ein veralteter Stand und ein unbekannter Kunde werden abgelehnt; Protokoll und
// Logzeilen nennen keinen Inhalt; ohne Schalter gibt es die Wege nicht. Die App läuft im Prozess (`inject`). Firmen,
// Personen, Nummern und Konto sind erfunden, Kennungen erscheinen nur gekürzt.

const OPERATOR_HOST = 'betrieb.flovu.test';
const ORIGIN = `https://${OPERATOR_HOST}`;
const TIMEZONE = 'Europe/Berlin';
const NAME_A = 'Pizzeria Regenbogen (erfunden)';
const NAME_B = 'Imbiss Nordlicht (erfunden)';

const DETAILS: OperatorBillingDetails = {
  company_name: 'Regenbogen Gastro (erfunden)',
  street: 'Musterweg 1 a',
  // Nicht nur Nullen: Die stehen auch in Antwortzeiten und sähen unten aus wie ein Inhalt im Log.
  postal_code: '00000 (erfunden)',
  city: 'Musterstadt (erfunden)',
  country: 'DE',
  tax_number: '00/000/00000',
  vat_id: null,
  contact_name: 'Erika Beispiel (erfunden)',
  contact_email: 'rechnung@example.invalid',
  contact_phone: '+49 30 23125 001',
};
const NEW_STREET = 'Neuer Weg 2 (erfunden)';

const FIELD_LABELS: Readonly<Record<string, string>> = {
  company_name: 'Firmenname',
  street: 'Straße',
  postal_code: 'Postleitzahl',
  city: 'Ort',
  country: 'Land',
  tax_number: 'Steuernummer',
  vat_id: 'USt-ID',
  contact_name: 'Ansprechpartner',
  contact_email: 'E-Mail',
  contact_phone: 'Telefon',
};

const AuditRowSchema = z.object({
  customer: z.string(),
  changed_fields: z.array(z.string()),
  whole_line: z.string(),
});

const shortId = (id: string): string => `${id.slice(0, 8)}…`;

interface SignedIn {
  readonly app: FastifyInstance;
  readonly accountId: string;
  readonly logLines: readonly string[];
  readonly cookie: string;
}

// Startet die App mit oder ohne Schalter und meldet ein erfundenes Konto an, das nur in diesem Lauf gilt.
async function signedInApp(billingDetails: boolean): Promise<SignedIn | undefined> {
  const totpKey = randomBytes(32);
  const secret = randomBytes(20);
  const login = `op.rechnung.${randomBytes(3).toString('hex')}`;
  const password = `erfundenes Rechnungs Passwort ${randomBytes(4).toString('hex')}`;
  // Der beim Anlegen geprüfte Code ist verbraucht: Die Uhr der App geht eine Minute vor.
  const appNow = new Date(Date.now() + 60_000);
  const created = await operatorAccountPorts(totpKey).create({
    login,
    password,
    secret,
    code: totpCodeAt(secret, totpStepAt(new Date())),
  });
  if (!created.ok) return undefined;
  const logLines: string[] = [];
  const app = buildApp({
    deps: { now: () => appNow, newId: () => randomUUID(), randomBytes: (n) => randomBytes(n) },
    log: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
    operator: { host: OPERATOR_HOST, port: 443, totpKey, billingDetails },
  });
  const res = await app.inject({
    method: 'POST',
    url: '/api/operator/session',
    headers: { host: OPERATOR_HOST, origin: ORIGIN, 'content-type': 'application/json' },
    payload: JSON.stringify({ login, password, code: totpCodeAt(secret, totpStepAt(appNow)) }),
  });
  if (res.statusCode !== 204) {
    await app.close();
    return undefined;
  }
  const cookie = String(res.headers['set-cookie']).split(';')[0] ?? '';
  return { app, accountId: created.accountId, logLines, cookie };
}

const load = (session: SignedIn, tenantId: string): Promise<LightMyRequestResponse> =>
  session.app.inject({
    method: 'GET',
    url: `/api/operator/customers/${tenantId}/billing-details`,
    headers: { host: OPERATOR_HOST, cookie: session.cookie },
  });

const save = (
  session: SignedIn,
  tenantId: string,
  expectedVersion: number | null,
  details: OperatorBillingDetails,
): Promise<LightMyRequestResponse> =>
  session.app.inject({
    method: 'PUT',
    url: `/api/operator/customers/${tenantId}/billing-details`,
    headers: {
      host: OPERATOR_HOST,
      origin: ORIGIN,
      'content-type': 'application/json',
      cookie: session.cookie,
    },
    payload: JSON.stringify({ tenant_id: tenantId, expected_version: expectedVersion, details }),
  });

async function createDemoTenant(migrator: Migrator, name: string): Promise<string | undefined> {
  const result = await createTenant(
    migrator,
    randomUUID(),
    { name, timezone: TIMEZONE, business_day_cutoff: '05:00', transfer_phone: '+49 30 23125 901' },
    { now: () => new Date(), newId: () => randomUUID() },
  );
  return result.ok ? result.tenantId : undefined;
}

async function auditRows(accountId: string): Promise<z.infer<typeof AuditRowSchema>[]> {
  const result = await withOperator((tx) =>
    tx.execute<Record<string, unknown>>(
      sql`select customer_tenant_id::text as customer, changed_fields, to_jsonb(l)::text as whole_line
            from operator_audit_log l
           where account_id = ${accountId} and action = 'operator.billing_details_changed'
           order by seq`,
    ),
  );
  return z.array(AuditRowSchema).parse(result.rows);
}

// Ob ein Text einen der gespeicherten Inhalte trägt. Das Land (zwei Buchstaben) käme zufällig vor und zählt nicht mit.
function carriesContent(text: string): boolean {
  const contents = [
    ...Object.entries(DETAILS).flatMap(([field, value]) =>
      field === 'country' || value === null ? [] : [value],
    ),
    NEW_STREET,
  ];
  return contents.some((content) => text.includes(content));
}

export async function demoOperatorBillingDetails(migrator: Migrator, ui: DemoUi): Promise<void> {
  try {
    assertOperatorDatabaseEnv(process.env);
  } catch (error) {
    // Die Prüfung nennt nur Feldnamen, nie Werte; ihre Meldung darf auf den Bildschirm.
    const reason = error instanceof Error ? error.message : 'Datenbank-Umgebung ungueltig.';
    ui.print(
      `\nRechnungsdaten übersprungen: ${reason} (pnpm demo:betreiber:throwaway setzt die Umgebung).`,
    );
    return;
  }
  // Der Abschnitt legt Restaurants und Betreiber-Konten an: nie gegen eine Datenbank außerhalb dieses Rechners.
  const guard = checkDemoDatabase(process.env);
  if (!guard.ok) {
    ui.print(`\n${DEMO_DATABASE_MESSAGES[guard.reason]}`);
    ui.check(false, 'Rechnungsdaten nur gegen eine Datenbank auf diesem Rechner');
    return;
  }

  const a = await createDemoTenant(migrator, NAME_A);
  const b = await createDemoTenant(migrator, NAME_B);
  const session = await signedInApp(true);
  try {
    ui.heading(
      76,
      'Rechnungsdaten für ein Restaurant speichern',
      'Zwei erfundene Restaurants, beide noch ohne Rechnungsdaten. Gespeichert wird nur für „Regenbogen“.',
    );
    ui.check(
      a !== undefined && b !== undefined && session !== undefined,
      'Beide Restaurants angelegt, Betreiber angemeldet',
    );
    if (a === undefined || b === undefined || session === undefined) return;

    const isEmpty = async (tenantId: string): Promise<boolean> =>
      OperatorBillingDetailsResponseSchema.parse((await load(session, tenantId)).json()).state ===
      'empty';
    ui.check(await isEmpty(a), '„Regenbogen“ hat noch keine Rechnungsdaten');
    const created = await ui.expectStatus('„Regenbogen“ speichern', 200, () =>
      save(session, a, null, DETAILS),
    );
    const first = OperatorBillingDetailsSavedResponseSchema.parse(created.json()).version;
    const stored = OperatorBillingDetailsResponseSchema.parse((await load(session, a)).json());
    ui.check(
      stored.state === 'saved' && stored.details.company_name === DETAILS.company_name,
      `Wieder geladen: Firma „${stored.state === 'saved' ? stored.details.company_name : '—'}“, Stand ${first}`,
    );
    ui.check(await isEmpty(b), '„Nordlicht“ bleibt leer');

    ui.heading(
      77,
      'Rechnungsdaten ändern',
      'Neue Straße, Telefon entfernt. Danach nochmals dasselbe speichern: Das zählt nicht als Änderung.',
    );
    const changed: OperatorBillingDetails = {
      ...DETAILS,
      street: NEW_STREET,
      contact_phone: null,
    };
    const second = OperatorBillingDetailsSavedResponseSchema.parse(
      (
        await ui.expectStatus('„Regenbogen“ ändern', 200, () => save(session, a, first, changed))
      ).json(),
    ).version;
    ui.check(second > first, `Stand jetzt ${second}`);
    const same = await ui.expectStatus('Ohne Unterschied nochmals speichern', 200, () =>
      save(session, a, second, changed),
    );
    ui.check(
      OperatorBillingDetailsSavedResponseSchema.parse(same.json()).version === second,
      `Stand bleibt ${second}`,
    );
    ui.check(await isEmpty(b), '„Nordlicht“ ist weiter leer');

    ui.heading(
      78,
      'Was der Server ablehnt',
      'Wer mit einem alten Stand speichert, überschreibt keine fremde Änderung; einen unbekannten Kunden gibt es nicht.',
    );
    await ui.expectStatus(`Speichern mit altem Stand ${first}: abgelehnt`, 409, () =>
      save(session, a, first, { ...DETAILS, city: 'Altstadt (erfunden)' }),
    );
    const kept = OperatorBillingDetailsResponseSchema.parse((await load(session, a)).json());
    ui.check(
      kept.state === 'saved' && kept.version === second && kept.details.street === NEW_STREET,
      'Die gespeicherte Änderung ist unversehrt',
    );
    await ui.expectStatus('Unbekannter Kunde: nicht gefunden', 404, () =>
      save(session, randomUUID(), null, DETAILS),
    );

    ui.heading(
      79,
      'Protokoll und Logzeilen ohne Inhalte',
      'Je Änderung eine Zeile: welcher Kunde, welche Felder. Nie, was darin steht.',
    );
    const audit = await auditRows(session.accountId);
    for (const row of audit) {
      const fields = row.changed_fields.map((field) => FIELD_LABELS[field] ?? field).join(', ');
      ui.print(`   Kunde ${shortId(row.customer)}  geändert: ${fields}`);
    }
    ui.check(
      audit.length === 2 && audit.every((row) => row.customer === a),
      'Genau zwei Zeilen, beide für „Regenbogen“: Anlegen und Ändern',
    );
    ui.check(!audit.some((row) => carriesContent(row.whole_line)), 'Kein Inhalt im Protokoll');
    ui.check(
      session.logLines.length > 0 && !carriesContent(session.logLines.join('\n')),
      `Kein Inhalt in ${session.logLines.length} Logzeilen des Servers`,
    );

    ui.heading(
      80,
      'Schalter aus: Die Rechnungsdaten gibt es nicht',
      'So startet der Server, solange niemand den Schalter ausdrücklich anstellt.',
    );
    const off = await signedInApp(false);
    ui.check(off !== undefined, 'Server ohne Schalter gestartet, Betreiber angemeldet');
    if (off === undefined) return;
    try {
      await ui.expectStatus('Laden: nicht gefunden', 404, () => load(off, a));
      await ui.expectStatus('Speichern: nicht gefunden', 404, () => save(off, a, second, DETAILS));
    } finally {
      await off.app.close();
    }
  } finally {
    await session?.app.close();
  }
}
