import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { createOperatorAccount } from '@fluvo/core/operator-account-admin';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { createTenant } from '@fluvo/db/maintenance';
import { sql, withOperator } from '@fluvo/db/operator';
import type { DbClient } from '@fluvo/db/testing';
import type { ErrorReport } from '@fluvo/schemas';
import { buildApp } from '../../src/app.js';
import { type MovableClock, movableClock } from '../helpers/clock.js';

// Gemeinsame Stützen der Tests zu den Wegen der Daten je Kunde (Rechnungsdaten, Vertrag): angemeldeter Betreiber,
// Anfragen, gespeicherter Zustand. Alle Angaben sind erfunden.

export const OPERATOR_HOST = 'betrieb.flovu.test';
export const RESTAURANT_HOST = 'app.flovu.test';
export const ORIGIN = `https://${OPERATOR_HOST}`;
export const COOKIE_NAME = '__Host-flovu_operator';
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const TEST_PASSWORD = 'erfundenes Betreiber Passwort 04';
const START = new Date('2026-12-16T10:00:00.000Z');
const CREATED = new Date('2026-12-01T09:00:00.000Z');
const STEP_MS = 30 * 1000;

export type Details = Record<string, string | null>;

export const FULL_DETAILS: Details = {
  company_name: 'Muster Gastro (erfunden)',
  street: 'Musterweg 1 a',
  postal_code: '00000',
  city: 'Musterstadt (erfunden)',
  country: 'DE',
  tax_number: '00/000/00000',
  vat_id: 'DE000000000',
  contact_name: 'Erika Beispiel (erfunden)',
  contact_email: 'rechnung@example.invalid',
  contact_phone: '+49 30 23125 001',
};

export const onlyCompany = (company: string): Details => ({
  ...Object.fromEntries(Object.keys(FULL_DETAILS).map((field) => [field, null])),
  company_name: company,
});

export interface Harness {
  readonly app: FastifyInstance;
  readonly logLines: string[];
  readonly reports: ErrorReport[];
  readonly accountId: string;
  readonly cookie: string;
  // Die Uhr der App; die Anmeldung hat sie schon um zwei Abschnitte des zweiten Faktors vorgestellt.
  readonly clock: MovableClock;
}

export interface HarnessOptions {
  // Schalter des Vertrags; `undefined` lässt ihn weg wie ein Server ohne die Einstellung.
  readonly contract?: boolean;
  // Startzeit der Uhr.
  readonly start?: Date;
}

// `switchedOn` ist der Schalter der Rechnungsdaten; `undefined` lässt ihn weg wie ein Server ohne die Einstellung.
export async function signedInHarness(
  switchedOn: boolean | undefined,
  options: HarnessOptions = {},
): Promise<Harness> {
  const clock = movableClock(options.start ?? START);
  const logLines: string[] = [];
  const reports: ErrorReport[] = [];
  const app = buildApp({
    deps: clock.deps,
    log: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: TOTP_KEY,
      ...(switchedOn === undefined ? {} : { billingDetails: switchedOn }),
      ...(options.contract === undefined ? {} : { contract: options.contract }),
    },
  });
  const login = `op.${randomUUID().slice(0, 8)}`;
  const secret = randomBytes(20);
  const code = () => totpCodeAt(secret, totpStepAt(clock.deps.now()));
  const created = await createOperatorAccount(
    { login, password: TEST_PASSWORD, secret, code: code() },
    { ...clock.deps, totpKey: TOTP_KEY },
  );
  if (!created.ok) throw new Error(`test account not created: ${created.reason}`);
  // Der beim Anlegen geprüfte Abschnitt ist verbraucht.
  clock.advance(STEP_MS * 2);
  const res = await app.inject({
    method: 'POST',
    url: '/api/operator/session',
    remoteAddress: '198.51.100.7',
    headers: { host: OPERATOR_HOST, origin: ORIGIN, 'content-type': 'application/json' },
    payload: JSON.stringify({ login, password: TEST_PASSWORD, code: code() }),
  });
  if (res.statusCode !== 204) throw new Error(`test sign-in failed: ${res.statusCode}`);
  const cookie = res.cookies.find((c) => c.name === COOKIE_NAME);
  if (cookie === undefined) throw new Error('no operator session cookie set');
  return {
    app,
    logLines,
    reports,
    accountId: created.accountId,
    cookie: `${COOKIE_NAME}=${cookie.value}`,
    clock,
  };
}

export interface RequestOptions {
  readonly method?: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE';
  readonly path?: string;
  // `null` lässt die Kopfzeile weg.
  readonly cookie?: string | null;
  readonly origin?: string | null;
  readonly host?: string;
  readonly payload?: string;
}

export function send(
  h: Harness,
  pathId: string,
  options: RequestOptions = {},
): Promise<LightMyRequestResponse> {
  const { method = 'GET', path = 'billing-details', host = OPERATOR_HOST, payload } = options;
  const cookie = options.cookie === undefined ? h.cookie : options.cookie;
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  return h.app.inject({
    method,
    url: `/api/operator/customers/${pathId}/${path}`,
    headers: {
      host,
      ...(cookie === null ? {} : { cookie }),
      ...(origin === null ? {} : { origin }),
      ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(payload === undefined ? {} : { payload }),
  });
}

export const body = (tenantId: string, expectedVersion: number | null, details: Details) => ({
  tenant_id: tenantId,
  expected_version: expectedVersion,
  details,
});

export const put = (
  h: Harness,
  tenantId: string,
  expectedVersion: number | null,
  details: Details,
  options: RequestOptions = {},
): Promise<LightMyRequestResponse> =>
  send(h, tenantId, {
    method: 'PUT',
    payload: JSON.stringify(body(tenantId, expectedVersion, details)),
    ...options,
  });

// Ein bekannter Kunde: ein Restaurant samt Zeile im Verzeichnis.
export async function newCustomer(migrator: DbClient): Promise<string> {
  const result = await createTenant(
    migrator,
    randomUUID(),
    {
      name: `Test-Pizzeria Kunde ${randomUUID().slice(0, 8)} (erfunden)`,
      timezone: 'Europe/Berlin',
      business_day_cutoff: '05:00',
      transfer_phone: '+49 30 23125 908',
    },
    { now: () => CREATED, newId: () => randomUUID() },
  );
  if (!result.ok) throw new Error(`createTenant failed: ${result.error}`);
  return result.tenantId;
}

// Samt Zeilenversion: Jedes Schreiben gäbe der Zeile eine neue, auch mit denselben Werten.
export async function storedRow(tenantId: string): Promise<Record<string, unknown> | undefined> {
  const result = await withOperator((tx) =>
    tx.execute<Record<string, unknown>>(
      sql`select *, xmin::text as row_version from operator_billing_details where tenant_id = ${tenantId}`,
    ),
  );
  return result.rows[0];
}

export interface AuditLine extends Record<string, unknown> {
  readonly customer_tenant_id: string | null;
  readonly via: string;
  readonly changed_fields: string[];
  readonly whole_line: string;
}

// Nur die Zeilen zu Rechnungsdaten; die Anmeldung steht im selben Protokoll.
export async function billingAudit(accountId: string): Promise<AuditLine[]> {
  const result = await withOperator((tx) =>
    tx.execute<AuditLine>(
      sql`select customer_tenant_id, via, changed_fields, to_jsonb(l)::text as whole_line
            from operator_audit_log l
           where account_id = ${accountId} and action = 'operator.billing_details_changed'
           order by seq`,
    ),
  );
  return result.rows;
}
