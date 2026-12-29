import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { runAsTenant, type DbClient } from '@fluvo/db/testing';
import { STAFF_ACCESS_NAME_HEADER, staffAccessNameOf } from '@fluvo/schemas';
import { buildApp, type BuildAppOptions } from '../../src/app.js';
import type { ApiDeps } from '../../src/deps.js';
import { STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import {
  createStaffAccessStore,
  type StaffAccessStore,
} from '../../src/staff-access/session-store.js';
import { manualTicker } from './manual-ticker.js';
import { redeemTicket } from './staff-access-redeem.js';

// Zugriff des Betreibers auf den Betrieb eines Restaurants (ADR 0075) für Routen-Tests: die ganze App mit
// eingeschaltetem Zugriff, die Zugriffs-Sitzung direkt im hereingereichten Speicher geöffnet (wie es der Einlöse-Weg
// tut). Kontoprüfung und Betreiber-Protokoll sind am Rand ersetzt; ob sie echt greifen, zeigen die Tests unter
// `test/operator/`. Der Aufräum-Takt läuft an einem Takt von Hand und feuert nie. Erfundene Kennungen.

export const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_ORIGIN = 'https://app.flovu.test';
const TOTP_KEY = Buffer.alloc(32, 0x5a);
const CREDENTIALS_MARK = '2026-10-01 08:00:00.123456+00';

export interface OperatorAccessApp {
  readonly app: FastifyInstance;
  readonly store: StaffAccessStore;
  readonly deps: ApiDeps;
  // Je Zugriffs-Cookie der Name des Zugriffs, den die App mit jeder Anfrage nennt.
  readonly names: Map<string, string>;
}

// `errorReporter` fängt den Meldeweg ab, etwa um zu zeigen, dass eine abgewiesene Fehlermeldung nichts meldet.
export function buildAppWithOperatorAccess(
  now: Date,
  options: Pick<BuildAppOptions, 'errorReporter'> = {},
): OperatorAccessApp {
  const deps: ApiDeps = {
    now: () => now,
    newId: () => randomUUID(),
    randomBytes: (size: number) => randomBytes(size),
  };
  const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
  const app = buildApp({
    ...options,
    deps,
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: TOTP_KEY,
      checkSession: async () => true,
      customerAccess: {
        restaurantOrigin: RESTAURANT_ORIGIN,
        store,
        audit: async () => undefined,
        sweep: { ticker: manualTicker().ticker },
      },
    },
  });
  return { app, store, deps, names: new Map() };
}

export interface OperatorAccess {
  readonly accountId: string;
  readonly tenantId: string;
  // Der Akteur, den jede Handlung dieser Sitzung im Event-Log tragen muss.
  readonly actor: string;
  // Fertiger Cookie-Header-Wert für app.inject({ headers: { cookie } }).
  readonly cookie: string;
  // Der Name des Zugriffs, wie die App ihn in ihren Anfragen nennt.
  readonly name: string;
}

// Ticket anlegen und sofort einlösen; ohne Angabe ein frisches Konto je Zugriff.
export function openOperatorAccess(
  h: OperatorAccessApp,
  tenantId: string,
  accountId: string = randomUUID(),
): OperatorAccess {
  const now = h.deps.now();
  const ticket = h.store.issueTicket(
    { accountId, tenantId, credentialsMark: CREDENTIALS_MARK },
    now,
  );
  const redeemed = redeemTicket(h.store, ticket, now);
  if (redeemed === null) throw new Error('test setup: ticket could not be redeemed');
  const cookie = `${STAFF_ACCESS_COOKIE_NAME}=${redeemed.session}`;
  const name = staffAccessNameOf({
    tenant_id: tenantId,
    access_started_at: redeemed.access.startedAt.toISOString(),
  });
  h.names.set(cookie, name);
  return { accountId, tenantId, actor: `operator:${accountId}`, cookie, name };
}

// Eine Anfrage, wie die App sie schickt: im Zugriff des Betreibers mit dem Namen des Zugriffs, sonst ohne. `name` steht
// für ein Fenster, das einen anderen Zugriff anzeigt als den, dessen Cookie der Browser trägt.
export function postAs(
  h: OperatorAccessApp,
  cookie: string,
  url: string,
  payload: Record<string, unknown> = {},
  method: 'POST' | 'PUT' = 'POST',
  name: string | undefined = h.names.get(cookie),
): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method,
    url,
    headers: { cookie, ...(name === undefined ? {} : { [STAFF_ACCESS_NAME_HEADER]: name }) },
    payload,
  });
}

export interface StoredEvent {
  readonly id: string;
  readonly type: string;
  readonly actor: string;
  readonly order_id: string | null;
}

// Alle Ereignisse eines Restaurants, gelesen mit der Laufzeitrolle unter dem Tenant (RLS greift).
export async function eventsOf(
  reader: DbClient,
  tenantId: string,
): Promise<readonly StoredEvent[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<StoredEvent>(
      `select id::text as id, type, actor, order_id::text as order_id from order_events
        order by occurred_at, seq, id`,
    );
    return res.rows;
  });
}

// Die Ereignisse, die seit `before` dazugekommen sind.
export async function eventsSince(
  reader: DbClient,
  tenantId: string,
  before: readonly StoredEvent[],
): Promise<readonly StoredEvent[]> {
  const known = new Set(before.map((event) => event.id));
  return (await eventsOf(reader, tenantId)).filter((event) => !known.has(event.id));
}

// Je Restaurant-Tabelle eine feste Zählabfrage, damit kein Tabellenname in eine Abfrage gesetzt wird.
const COUNT_QUERY = {
  orders: 'select count(*)::text as n from orders',
  users: 'select count(*)::text as n from users',
  devices: 'select count(*)::text as n from devices',
  invitations: 'select count(*)::text as n from invitations',
  offer_holidays: 'select count(*)::text as n from offer_holidays',
  business_day_closings: 'select count(*)::text as n from business_day_closings',
  business_day_reopenings: 'select count(*)::text as n from business_day_reopenings',
  customers: 'select count(*)::text as n from customers',
  callback_tickets: 'select count(*)::text as n from callback_tickets',
  staff_shifts: 'select count(*)::text as n from staff_shifts',
  cash_settlement_confirmations: 'select count(*)::text as n from cash_settlement_confirmations',
} as const;

export type CountedTable = keyof typeof COUNT_QUERY;

// Zeilenzahl einer Restaurant-Tabelle, gelesen mit der Laufzeitrolle unter dem Tenant.
export async function rowCountOf(
  reader: DbClient,
  tenantId: string,
  table: CountedTable,
): Promise<number> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<{ n: string }>(COUNT_QUERY[table]);
    return Number(res.rows[0]?.n ?? '0');
  });
}
