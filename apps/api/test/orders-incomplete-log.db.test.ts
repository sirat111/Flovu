import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
} from '@fluvo/db/testing';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';

// Ein inkonsistenter Beleg in der Uebersicht wird personenfrei protokolliert (nur Bestell-ID und
// Problemart), aber je Bestell-ID nur EINMAL und auf Stufe `warn`: die Uebersicht wird regelmaessig neu
// geladen, ein dauerhaft kaputter Beleg soll das Log nicht bei jedem Abruf fuellen. Alle Abrufe eines
// Tests laufen ueber dieselbe App-Instanz.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
// Numerische pino-Stufe fuer `warn`.
const LEVEL_WARN = 40;

const deps: ApiDeps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

// Erfundene, erkennbar unechte Werte.
const BROKEN_NAME = 'Kaputt Kunde (erfunden)';
const BROKEN_STREET = 'Bruchstraße (erfunden)';

type LogEntry = Readonly<Record<string, unknown>>;

function collectingLog(lines: string[]): {
  readonly level: string;
  readonly stream: { write(line: string): void };
} {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

function parseLines(lines: readonly string[]): LogEntry[] {
  return lines.map((line): LogEntry => {
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== 'object' || parsed === null) throw new Error('Logzeile ist kein Objekt');
    return Object.fromEntries(Object.entries(parsed));
  });
}

function entriesFor(lines: readonly string[], orderId: string): LogEntry[] {
  return parseLines(lines).filter((entry) => entry['order_id'] === orderId);
}

const TRUNCATED_MSG = 'order overview: list truncated';

function truncatedEntries(lines: readonly string[]): LogEntry[] {
  return parseLines(lines).filter((entry) => entry['msg'] === TRUNCATED_MSG);
}

describe('GET /api/orders — logging of incomplete orders', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Offene Lieferung mit halber Adresse (Strasse ohne Hausnummer) → `delivery_without_address`.
  // Direkt ueber die Eigentuemer-Rolle angelegt, weil `createOrder` solche Belege nie schreibt.
  async function insertBrokenDelivery(session: SessionFixture): Promise<string> {
    const id = randomUUID();
    await runAsTenant(migrator, session.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'delivery', 'received', '2026-10-06'::date, 'manual', 795, 995)`,
        [id, session.tenantId, id],
      );
      await migrator.query(
        `insert into order_customer_details
           (order_id, tenant_id, contact_name, delivery_street)
         values ($1, $2, $3, $4)`,
        [id, session.tenantId, BROKEN_NAME, BROKEN_STREET],
      );
    });
    return id;
  }

  async function readOpen(app: ReturnType<typeof buildApp>, cookie: string): Promise<void> {
    const res = await app.inject({
      method: 'GET',
      url: '/api/orders?view=open',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
  }

  it('logs the same incomplete order only once across repeated reads of the list', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const brokenId = await insertBrokenDelivery(session);
    const lines: string[] = [];
    const app = buildApp({ deps, log: collectingLog(lines) });
    try {
      await readOpen(app, session.cookie);
      await readOpen(app, session.cookie);
    } finally {
      await app.close();
    }

    const entries = entriesFor(lines, brokenId);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.['problem']).toBe('delivery_without_address');
  });

  it('logs an incomplete order at level warn, not error', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const brokenId = await insertBrokenDelivery(session);
    const lines: string[] = [];
    const app = buildApp({ deps, log: collectingLog(lines) });
    try {
      await readOpen(app, session.cookie);
    } finally {
      await app.close();
    }

    const entries = entriesFor(lines, brokenId);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.['level']).toBe(LEVEL_WARN);
  });

  it('logs each distinct incomplete order once, also one that appears between two reads', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const firstId = await insertBrokenDelivery(session);
    const lines: string[] = [];
    const app = buildApp({ deps, log: collectingLog(lines) });
    let secondId = '';
    try {
      await readOpen(app, session.cookie);
      secondId = await insertBrokenDelivery(session);
      await readOpen(app, session.cookie);
      await readOpen(app, session.cookie);
    } finally {
      await app.close();
    }

    expect(entriesFor(lines, firstId)).toHaveLength(1);
    expect(entriesFor(lines, secondId)).toHaveLength(1);
  });

  it('two-tenant: each tenant logs its own incomplete order once, independently of the other', async () => {
    const a = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const b = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const aBroken = await insertBrokenDelivery(a);
    const bBroken = await insertBrokenDelivery(b);
    const lines: string[] = [];
    const app = buildApp({ deps, log: collectingLog(lines) });
    try {
      await readOpen(app, a.cookie);
      await readOpen(app, b.cookie);
      await readOpen(app, a.cookie);
      await readOpen(app, b.cookie);
    } finally {
      await app.close();
    }

    expect(entriesFor(lines, aBroken)).toHaveLength(1);
    expect(entriesFor(lines, bBroken)).toHaveLength(1);
  });

  it('the incomplete-order entry carries only order id and problem, never personal data', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const brokenId = await insertBrokenDelivery(session);
    const lines: string[] = [];
    const app = buildApp({ deps, log: collectingLog(lines) });
    try {
      await readOpen(app, session.cookie);
    } finally {
      await app.close();
    }

    const [entry] = entriesFor(lines, brokenId);
    expect(entry).toBeDefined();
    // Nur die technischen pino-Felder plus Bestell-ID und Problemart.
    const allowed = new Set(['level', 'time', 'reqId', 'msg', 'order_id', 'problem']);
    expect(Object.keys(entry ?? {}).filter((key) => !allowed.has(key))).toEqual([]);
    const log = lines.join('\n');
    for (const forbidden of [BROKEN_NAME, BROKEN_STREET]) {
      expect(log, `Logzeile enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
    }
  });
});

// Wird die offene Liste an der Obergrenze gekuerzt, steht das einmal je Restaurant und Ansicht als
// Warnung im Log — personenfrei, nur Ansicht und Obergrenze. Die Obergrenze wird ueber `buildApp`
// hereingereicht, damit der Test nicht Hunderte Bestellungen anlegen muss.
describe('GET /api/orders — logging of a truncated list', () => {
  const LIMIT = 2;
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function sessionWithOpenOrders(count: number): Promise<SessionFixture> {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const tree = await seedMenuTree(migrator, session.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      session.tenantId,
      tree.categoryId,
    );
    const app = buildApp({ deps });
    try {
      for (let i = 0; i < count; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: session.cookie },
          payload: {
            order_type: 'takeaway',
            idempotency_key: `trunc-${randomUUID()}`,
            items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
            contact_name: 'Testkunde (erfunden)',
          },
        });
        expect(res.statusCode).toBe(201);
      }
    } finally {
      await app.close();
    }
    return session;
  }

  async function readOpen(app: ReturnType<typeof buildApp>, cookie: string): Promise<boolean> {
    const res = await app.inject({
      method: 'GET',
      url: '/api/orders?view=open',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const body: unknown = res.json();
    return typeof body === 'object' && body !== null && Reflect.get(body, 'truncated') === true;
  }

  it('logs one warn line with view and limit when the list is truncated, not again on the next read', async () => {
    const session = await sessionWithOpenOrders(LIMIT + 1);
    const lines: string[] = [];
    const app = buildApp({ deps, log: collectingLog(lines), orderListLimit: LIMIT });
    try {
      expect(await readOpen(app, session.cookie)).toBe(true);
      expect(await readOpen(app, session.cookie)).toBe(true);
    } finally {
      await app.close();
    }

    const entries = truncatedEntries(lines);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.['level']).toBe(LEVEL_WARN);
    expect(entries[0]?.['view']).toBe('open');
    expect(entries[0]?.['limit']).toBe(LIMIT);
    // Personenfrei: nur technische pino-Felder plus Ansicht und Obergrenze.
    const allowed = new Set(['level', 'time', 'reqId', 'msg', 'view', 'limit']);
    expect(Object.keys(entries[0] ?? {}).filter((key) => !allowed.has(key))).toEqual([]);
  });

  it('logs the truncation once per tenant, independently of the other tenant', async () => {
    const a = await sessionWithOpenOrders(LIMIT + 1);
    const b = await sessionWithOpenOrders(LIMIT + 1);
    const lines: string[] = [];
    const app = buildApp({ deps, log: collectingLog(lines), orderListLimit: LIMIT });
    try {
      await readOpen(app, a.cookie);
      await readOpen(app, b.cookie);
      await readOpen(app, a.cookie);
      await readOpen(app, b.cookie);
    } finally {
      await app.close();
    }

    expect(truncatedEntries(lines)).toHaveLength(2);
  });

  it('logs nothing about truncation when the list fits within the limit', async () => {
    const session = await sessionWithOpenOrders(LIMIT);
    const lines: string[] = [];
    const app = buildApp({ deps, log: collectingLog(lines), orderListLimit: LIMIT });
    try {
      expect(await readOpen(app, session.cookie)).toBe(false);
    } finally {
      await app.close();
    }

    expect(truncatedEntries(lines)).toHaveLength(0);
  });
});
