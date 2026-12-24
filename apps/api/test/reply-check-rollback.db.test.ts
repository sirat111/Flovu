import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  countOrders,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
} from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { searchableFor } from './helpers/control-values.js';
import { buildReceivedOrder } from './helpers/state-fixture.js';

// Die Prüfung der Antwort läuft in der Transaktion des Befehls (ADR 0025, Nachtrag zur Antwort-Seite). Verletzt das
// Ergebnis sein Schema, ist deshalb nichts gespeichert, und der 500 stimmt: Wer es noch einmal versucht, bestellt oder
// bucht nicht doppelt. Der Kern liefert hier über ein Testdoppel ein Ergebnis mit fremden Feldern, sonst arbeitet er
// unverändert gegen die Datenbank.

// Erfundene Kontrollwerte: stehen für Name, Rufnummer und PIN, die über ein fremdes Feld hinausgingen.
const CONTROL_NAME = 'Kontrollwert-Erika-Beispiel-erfunden';
const CONTROL_PHONE = '+49 30 23125 418';
const CONTROL_PIN = '904418';

const leak = vi.hoisted(() => ({ on: false }));

vi.mock('@fluvo/core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@fluvo/core')>();
  const foreign = {
    contact_name: 'Kontrollwert-Erika-Beispiel-erfunden',
    phone: '+49 30 23125 418',
    pin: '904418',
  };
  return {
    ...original,
    createOrder: async (...args: Parameters<typeof original.createOrder>) => {
      const result = await original.createOrder(...args);
      return leak.on ? { ...result, ...foreign } : result;
    },
    advanceOrder: async (...args: Parameters<typeof original.advanceOrder>) => {
      const result = await original.advanceOrder(...args);
      return leak.on ? { ...result, ...foreign } : result;
    },
    createStaffUser: async (...args: Parameters<typeof original.createStaffUser>) => {
      const result = await original.createStaffUser(...args);
      return leak.on ? { ...result, ...foreign } : result;
    },
  };
});

function collectingLog(lines: string[]): {
  readonly level: string;
  readonly stream: { write(line: string): void };
} {
  return { level: 'info', stream: { write: (line: string) => void lines.push(line) } };
}

function expectNoControlValue(text: string): void {
  expect(text).not.toContain(CONTROL_NAME);
  expect(text).not.toContain(CONTROL_PHONE);
  expect(text).not.toContain(CONTROL_PHONE.replace(/\s/g, ''));
  expect(searchableFor(text, CONTROL_PIN)).not.toContain(CONTROL_PIN);
}

function invalidReplyLine(lines: readonly string[]): unknown {
  return lines
    .map((line): unknown => JSON.parse(line))
    .find(
      (entry) =>
        typeof entry === 'object' &&
        entry !== null &&
        'event' in entry &&
        entry.event === 'invalid_reply',
    );
}

describe('a command whose result breaks the schema of its reply', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  beforeEach(() => {
    leak.on = false;
  });

  it('POST /api/orders: 500, no order saved, and the repeat with the same key creates exactly one', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const tree = await seedMenuTree(migrator, session.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      session.tenantId,
      tree.categoryId,
    );
    const request = {
      method: 'POST' as const,
      url: '/api/orders',
      headers: { cookie: session.cookie },
      payload: {
        order_type: 'takeaway',
        idempotency_key: `reply-check-${randomUUID()}`,
        items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        contact_name: 'Testkunde (erfunden)',
      },
    };
    const lines: string[] = [];
    const app = buildApp({ log: collectingLog(lines) });
    try {
      leak.on = true;
      const failed = await app.inject(request);
      expect(failed.statusCode).toBe(500);
      expect(failed.json()).toEqual({ error: 'internal_error' });
      expect(await countOrders(migrator, session.tenantId)).toBe(0);
      expect(invalidReplyLine(lines)).toMatchObject({
        level: 50,
        route: '/api/orders',
        issues: [{ path: '', code: 'unrecognized_keys' }],
      });
      expectNoControlValue([failed.body, ...lines].join('\n'));

      leak.on = false;
      const first = await app.inject(request);
      expect(first.statusCode).toBe(201);
      const repeated = await app.inject(request);
      expect(repeated.statusCode).toBe(201);
      expect(repeated.json<{ order_id: string }>().order_id).toBe(
        first.json<{ order_id: string }>().order_id,
      );
      expect(await countOrders(migrator, session.tenantId)).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('POST /api/orders/:id/advance: 500, status and event log untouched, and the repeat advances once', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderId = await buildReceivedOrder(migrator, session.tenantId);
    const stateOf = (): Promise<{ status: string; events: number }> =>
      runAsTenant(migrator, session.tenantId, async () => {
        const order = await migrator.query<{ status: string }>(
          `select status from orders where id = $1`,
          [orderId],
        );
        const events = await migrator.query<{ n: string }>(
          `select count(*)::text as n from order_events where order_id = $1`,
          [orderId],
        );
        return { status: order.rows[0]?.status ?? '', events: Number(events.rows[0]?.n ?? '0') };
      });
    const before = await stateOf();
    const request = {
      method: 'POST' as const,
      url: `/api/orders/${orderId}/advance`,
      headers: { cookie: session.cookie },
      payload: { to: 'handed_over' },
    };
    const lines: string[] = [];
    const app = buildApp({ log: collectingLog(lines) });
    try {
      leak.on = true;
      const failed = await app.inject(request);
      expect(failed.statusCode).toBe(500);
      expect(await stateOf()).toEqual(before);
      expectNoControlValue([failed.body, ...lines].join('\n'));

      leak.on = false;
      const repeated = await app.inject(request);
      expect(repeated.statusCode).toBe(200);
      expect(await stateOf()).toEqual({ status: 'handed_over', events: before.events + 1 });
    } finally {
      await app.close();
    }
  });

  it('POST /api/users: 500, no person saved, and the repeat creates exactly one', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const people = (): Promise<number> =>
      runAsTenant(migrator, owner.tenantId, async () => {
        const res = await migrator.query<{ n: string }>(`select count(*)::text as n from users`);
        return Number(res.rows[0]?.n ?? '0');
      });
    const before = await people();
    const request = {
      method: 'POST' as const,
      url: '/api/users',
      headers: { cookie: owner.cookie },
      payload: { idempotency_key: randomUUID(), displayName: 'Neue Person (erfunden)' },
    };
    const lines: string[] = [];
    const app = buildApp({ log: collectingLog(lines) });
    try {
      leak.on = true;
      const failed = await app.inject(request);
      expect(failed.statusCode).toBe(500);
      expect(await people()).toBe(before);
      expectNoControlValue([failed.body, ...lines].join('\n'));

      leak.on = false;
      expect((await app.inject(request)).statusCode).toBe(201);
      expect((await app.inject(request)).statusCode).toBe(201);
      expect(await people()).toBe(before + 1);
    } finally {
      await app.close();
    }
  });
});
