import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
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
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { searchableFor } from './helpers/control-values.js';

// Verletzt die eigene Antwort einer Lese-Route ihr Schema, antwortet sie 500. Damit der Fall aufklaerbar
// bleibt, steht vorher je Problem Feldpfad und Zod-Code im Log, wie bei der Vorschau — nie ein Wert.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const CONTACT_NAME = 'Schemabruch Kundin (erfunden)';
const deps: ApiDeps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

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

describe('a read route whose own answer breaks its schema logs path and code', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('GET /api/orders/:id with a frozen line that does not add up: 500, path and code in the log', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const tree = await seedMenuTree(migrator, session.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      session.tenantId,
      tree.categoryId,
      { priceCents: 1500 },
    );
    const setup = buildApp({ deps });
    let orderId: string;
    try {
      const created = await setup.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: session.cookie },
        payload: {
          order_type: 'pickup',
          idempotency_key: `schema-log-${randomUUID()}`,
          contact_name: CONTACT_NAME,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
      });
      expect(created.statusCode).toBe(201);
      orderId = created.json<{ order_id: string }>().order_id;
    } finally {
      await setup.close();
    }
    // Ein Beleg, dessen eingefrorene Zeile nicht zu Einzelpreis und Menge passt.
    await runAsTenant(migrator, session.tenantId, () =>
      migrator.query(`update order_items set line_total_cents = 424242 where order_id = $1`, [
        orderId,
      ]),
    );
    const lines: string[] = [];
    const app = buildApp({ deps, log: collectingLog(lines) });
    try {
      const res = await app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}`,
        headers: { cookie: session.cookie },
      });

      expect(res.statusCode).toBe(500);
      // Zeitstempel und Antwortdauer sind beliebige Ziffern und koennten den Betrag zufaellig enthalten.
      const log = lines
        .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.]+,?/, ''))
        .join('\n');
      expect(log).toContain('"path":"positions.0.line_total_cents"');
      expect(log).toContain('"code":"custom"');
      expect(log).toContain(`"tenant_id":"${session.tenantId}"`);
      expect(log).not.toContain(CONTACT_NAME);
      expect(searchableFor(log, '424242')).not.toContain('424242');
      const invalid = lines
        .map((line): unknown => JSON.parse(line))
        .find(
          (entry) =>
            typeof entry === 'object' &&
            entry !== null &&
            'event' in entry &&
            entry.event === 'invalid_response',
        );
      expect(invalid).toMatchObject({
        level: 50,
        tenant_id: session.tenantId,
        route: '/api/orders/:id',
        msg: 'order route: response does not match the schema',
      });
      const issues =
        typeof invalid === 'object' && invalid !== null && 'issues' in invalid
          ? invalid.issues
          : undefined;
      expect(Array.isArray(issues) && issues.length > 0).toBe(true);
      for (const issue of Array.isArray(issues) ? issues : []) {
        expect(Object.keys(issue).sort()).toEqual(['code', 'path']);
      }
    } finally {
      await app.close();
    }
  });
});
