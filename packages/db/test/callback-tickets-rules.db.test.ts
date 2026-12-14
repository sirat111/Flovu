import type { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedOrder, seedTenant, type SeededTenant } from './helpers/seed.js';

// Regeln von `callback_tickets`, die die Datenbank selbst haelt (ADR 0074), als
// Laufzeitrolle `fluvo_app`: ein Zettel je Gespraech, Grund aus fester Liste, Rufnummer nur mit Suchschluessel, Entwurf
// ohne Notiz, Rufnummer und nie neben einer Bestellung, erledigt bleibt erledigt, Trennung der Restaurants. Erfundene Daten.

const CREATED_AT = '2026-10-06T10:00:00.000Z';
const PHONE = '+49 30 23125 701';
const PHONE_KEY = '493023125701';
const CHECK_VIOLATION = { code: '23514' };
const FK_VIOLATION = { code: '23503' };
const UNIQUE_VIOLATION = { code: '23505' };
const DENIED = { code: '42501' };
const FIXED = { code: '23001' };

interface TicketRow {
  readonly conversation?: string;
  readonly reason?: string;
  readonly phone?: string | null;
  readonly phoneKey?: string | null;
  readonly draft?: unknown;
  readonly orderId?: string | null;
  readonly tenantId?: string;
}

describe('callback_tickets rules (fluvo_app)', () => {
  let migrator: Client;
  let app: Client;
  let a: SeededTenant;
  let b: SeededTenant;
  let orderA: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    a = await seedTenant(migrator, { name: 'Test-Pizzeria Zettel A (erfunden)' });
    b = await seedTenant(migrator, { name: 'Test-Pizzeria Zettel B (erfunden)' });
    orderA = await seedOrder(migrator, a.id, randomUUID());
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function insertTicket(tenantId: string, row: TicketRow = {}): Promise<string> {
    const id = randomUUID();
    await runAsTenant(app, tenantId, () =>
      app.query(
        `insert into callback_tickets
           (tenant_id, id, conversation_ref, reason, callback_phone, callback_phone_key, draft, order_id, created_at,
            incomplete)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, false)`,
        [
          row.tenantId ?? tenantId,
          id,
          row.conversation ?? randomUUID(),
          row.reason ?? 'other',
          row.phone ?? null,
          row.phoneKey ?? null,
          row.draft === undefined ? null : JSON.stringify(row.draft),
          row.orderId ?? null,
          CREATED_AT,
        ],
      ),
    );
    return id;
  }

  it('keeps one ticket per conversation and restaurant', async () => {
    const conversation = randomUUID();
    await insertTicket(a.id, { conversation });
    await expect(insertTicket(a.id, { conversation })).rejects.toMatchObject(UNIQUE_VIOLATION);
    await expect(insertTicket(b.id, { conversation })).resolves.toEqual(expect.any(String));
  });

  it.each([
    ['a reason outside the list', { reason: 'der Gast klang krank' }],
    ['a phone number without its search key', { phone: PHONE }],
    ['a search key without a phone number', { phoneKey: PHONE_KEY }],
    ['a search key that is not digits', { phone: PHONE, phoneKey: '+49' }],
    ['a draft that is no object', { draft: ['x'] }],
    ['a draft with a note', { draft: { note: 'erfunden' } }],
    ['a draft with a note at a dish', { draft: { items: [{ note: 'erfunden' }] } }],
    ['a draft with a phone number', { draft: { contact_phone: PHONE } }],
  ] as const)('refuses %s', async (_label, row) => {
    await expect(insertTicket(a.id, row)).rejects.toMatchObject(CHECK_VIOLATION);
  });

  it('refuses a draft next to an order', async () => {
    await expect(
      insertTicket(a.id, { orderId: orderA, draft: { order_type: 'pickup' } }),
    ).rejects.toMatchObject(CHECK_VIOLATION);
  });

  it('refuses the order of another restaurant', async () => {
    await expect(insertTicket(b.id, { orderId: orderA })).rejects.toMatchObject(FK_VIOLATION);
  });

  it('refuses a row for another restaurant', async () => {
    await expect(insertTicket(a.id, { tenantId: b.id })).rejects.toMatchObject(DENIED);
  });

  it('never takes the order off a ticket or puts another one on it', async () => {
    const id = await insertTicket(a.id, { orderId: orderA });
    for (const next of [null, await seedOrder(migrator, a.id, randomUUID())]) {
      await expect(
        runAsTenant(app, a.id, () =>
          app.query('update callback_tickets set order_id = $2 where id = $1', [id, next]),
        ),
      ).rejects.toMatchObject(FIXED);
    }
  });

  it('keeps a resolved ticket resolved and unchanged, except for its search key', async () => {
    const id = await insertTicket(a.id, { phone: PHONE, phoneKey: PHONE_KEY });
    const set = (column: string, value: string | null) =>
      runAsTenant(app, a.id, () =>
        app.query(`update callback_tickets set ${column} = $2 where id = $1`, [id, value]),
      );
    expect((await set('resolved_at', CREATED_AT)).rowCount).toBe(1);
    await expect(set('resolved_at', null)).rejects.toMatchObject(FIXED);
    await expect(set('order_id', orderA)).rejects.toMatchObject(FIXED);
    await expect(set('draft', '{"order_type":"pickup"}')).rejects.toMatchObject(FIXED);
    expect((await set('callback_phone_key', '4930231257019')).rowCount).toBe(1);
  });

  const setNumber = (id: string, phone: string | null, key: string | null) =>
    runAsTenant(app, a.id, () =>
      app.query(
        'update callback_tickets set callback_phone = $2, callback_phone_key = $3 where id = $1',
        [id, phone, key],
      ),
    );

  it('takes a missing number once, while the ticket is open', async () => {
    const id = await insertTicket(a.id);
    await expect(setNumber(id, PHONE, null)).rejects.toMatchObject(CHECK_VIOLATION);
    expect((await setNumber(id, PHONE, PHONE_KEY)).rowCount).toBe(1);
    await expect(setNumber(id, '+49 30 23125 702', '493023125702')).rejects.toMatchObject(FIXED);
    await expect(setNumber(id, null, null)).rejects.toMatchObject(FIXED);
  });

  it('takes no number on a resolved ticket, not even together with resolving it', async () => {
    const id = await insertTicket(a.id);
    await expect(
      runAsTenant(app, a.id, () =>
        app.query(
          `update callback_tickets set resolved_at = created_at, callback_phone = $2, callback_phone_key = $3
            where id = $1`,
          [id, PHONE, PHONE_KEY],
        ),
      ),
    ).rejects.toMatchObject(FIXED);
    await runAsTenant(app, a.id, () =>
      app.query('update callback_tickets set resolved_at = created_at where id = $1', [id]),
    );
    await expect(setNumber(id, PHONE, PHONE_KEY)).rejects.toMatchObject(FIXED);
  });

  it('hides, protects and keeps the ticket of another restaurant', async () => {
    const id = await insertTicket(a.id, { phone: PHONE, phoneKey: PHONE_KEY });
    await runAsTenant(app, b.id, async () => {
      expect((await app.query('select 1 from callback_tickets where id = $1', [id])).rowCount).toBe(
        0,
      );
      const resolved = await app.query(
        'update callback_tickets set resolved_at = $2 where id = $1',
        [id, CREATED_AT],
      );
      expect(resolved.rowCount).toBe(0);
      expect((await app.query('delete from callback_tickets where id = $1', [id])).rowCount).toBe(
        0,
      );
    });
    await runAsTenant(app, a.id, async () => {
      expect((await app.query('select 1 from callback_tickets where id = $1', [id])).rowCount).toBe(
        1,
      );
    });
  });

  it('fails loudly without a restaurant', async () => {
    // Eigene Verbindung: Ein einmal gesetzter `app.tenant_id` bleibt in der Sitzung als leerer Wert stehen.
    const fresh = await connectApp();
    try {
      await expect(fresh.query(`select 1 from callback_tickets`)).rejects.toMatchObject({
        code: '42704',
      });
    } finally {
      await closeQuietly(fresh);
    }
  });
});
