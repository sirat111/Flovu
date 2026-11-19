import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CreateOrderResultSchema, InvalidInputResponseSchema } from '@fluvo/schemas';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  countOrders,
  type DbClient,
  runAsTenant,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
} from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { searchableFor } from './helpers/control-values.js';

// `POST /api/orders` nimmt die Antwort auf „Adresse merken?" an (ADR 0066 Abschnitt 1): `yes` legt bei einer
// Lieferung mit Rufnummer den Kundeneintrag an, eine Antwort ausserhalb der Auswahl ergibt 400 mit dem Feldpfad, ohne
// anzulegen. Die Antwort der Route bleibt dieselbe. Weder Log noch 400-Antwort tragen Name, Rufnummer oder Adresse
// (Regel 8). Gelesen wird als `fluvo_app` unter RLS. Erfundene Werte ohne Hex-Folgen, wo es geht.

// Dienstag, 12:00 Berlin: im Oeffnungsfenster.
const NOW = new Date('2026-10-06T10:00:00.000Z');
const deps: ApiDeps = {
  now: () => NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

const POSTAL = '99Z41';
const STREET = 'Merkweg Route (erfunden)';
const HOUSE = '9Z';
const NAME = 'Testkunde Route Merken (erfunden)';
const PHONE = '+49 30 23125 241';
const PHONE_KEY = '493023125241';

interface Fixture {
  readonly session: SessionFixture;
  readonly itemId: string;
  readonly variantId: string;
}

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

describe('POST /api/orders — remember the customer', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function seedFixture(): Promise<Fixture> {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: NOW });
    const tree = await seedMenuTree(migrator, session.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      session.tenantId,
      tree.categoryId,
      { priceCents: 1500 },
    );
    const zoneId = await seedDeliveryZone(migrator, session.tenantId, { minOrderCents: 1500 });
    await seedDeliveryZonePostalCode(migrator, session.tenantId, zoneId, POSTAL);
    return { session, itemId, variantId };
  }

  function body(f: Fixture, remember: unknown): Record<string, unknown> {
    return {
      order_type: 'delivery',
      idempotency_key: `api-remember-${randomUUID()}`,
      items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
      contact_name: NAME,
      contact_phone: PHONE,
      delivery_address: { street: STREET, house_number: HOUSE, postal_code: POSTAL },
      remember_customer: remember,
    };
  }

  async function post(f: Fixture, payload: Record<string, unknown>, lines: string[]) {
    const app = buildApp({ deps, log: collectingLog(lines) });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: f.session.cookie },
        payload,
      });
      return { statusCode: res.statusCode, text: res.body, json: res.json() };
    } finally {
      await app.close();
    }
  }

  async function customerCount(tenantId: string): Promise<number> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ n: string }>(
        `select count(*)::text as n from customers where phone_key = $1`,
        [PHONE_KEY],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  function expectNoPersonalData(text: string): void {
    for (const forbidden of [NAME, PHONE, PHONE_KEY, '23125241', STREET, HOUSE, POSTAL]) {
      expect(searchableFor(text, forbidden), forbidden).not.toContain(forbidden);
    }
  }

  it('with yes, answers as before and stores the customer entry', async () => {
    const f = await seedFixture();
    const lines: string[] = [];

    const res = await post(f, body(f, 'yes'), lines);

    expect(res.statusCode).toBe(201);
    const parsed = CreateOrderResultSchema.parse(res.json);
    expect(parsed).toMatchObject({ ok: true, status: 'received' });
    expect(Object.keys(res.json as object).sort()).toEqual(
      ['ok', 'order_id', 'order_number', 'status'].sort(),
    );
    expect(await customerCount(f.session.tenantId)).toBe(1);
    expect(lines.length).toBeGreaterThan(0);
    expectNoPersonalData(lines.join('\n'));
  });

  it('with no, stores no customer entry', async () => {
    const f = await seedFixture();

    const res = await post(f, body(f, 'no'), []);

    expect(res.statusCode).toBe(201);
    expect(await customerCount(f.session.tenantId)).toBe(0);
  });

  it('rejects an answer outside the choice with 400 and the field path, without creating', async () => {
    const f = await seedFixture();
    const lines: string[] = [];
    const before = await countOrders(migrator, f.session.tenantId);

    const res = await post(f, body(f, 'vielleicht'), lines);

    expect(res.statusCode).toBe(400);
    const parsed = InvalidInputResponseSchema.parse(res.json);
    expect(parsed.issues?.map((issue) => issue.path)).toContain('remember_customer');
    expect(await countOrders(migrator, f.session.tenantId)).toBe(before);
    expect(await customerCount(f.session.tenantId)).toBe(0);
    expectNoPersonalData(res.text);
    expectNoPersonalData(lines.join('\n'));
  });
});
