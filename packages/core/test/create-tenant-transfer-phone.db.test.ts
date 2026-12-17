import { randomUUID } from 'node:crypto';
import { sql, withTenant } from '@fluvo/db';
import { createTenant } from '@fluvo/db/maintenance';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Die zweite Nummer zum Durchstellen ist beim Einrichten Pflicht (Nachtrag ADR 0013): Ohne sie legt `createTenant`
// nichts an — kein Restaurant, kein Ereignis, keine Karte, und es geht keine Abfrage an die Datenbank. Mit ihr steht
// sie am neuen Restaurant. Das Ereignis `tenant.created` traegt sie nicht. Erfundene Namen und Rufnummern aus dem
// Bereich +49 30 23125 xxx.

const NOW = new Date('2026-12-17T09:00:00.000Z');
const deps = { now: () => NOW, newId: () => randomUUID() };
const NUMBER = '+493023125601';

const BASE = {
  name: 'Testlokal Durchstellen (erfunden)',
  timezone: 'Europe/Berlin',
  business_day_cutoff: '04:00',
};

describe('createTenant with the transfer phone', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function recordingClient(queries: string[]) {
    return {
      query: (text: string, values?: unknown[]) => {
        queries.push(text);
        return migrator.query(text, values);
      },
    };
  }

  async function leftBehind(tenantId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ tenants: string; events: string; menus: string }>(
        `select (select count(*) from tenants where id = $1)::text as tenants,
                (select count(*) from order_events where tenant_id = $1)::text as events,
                (select count(*) from menus where tenant_id = $1)::text as menus`,
        [tenantId],
      );
      return res.rows[0];
    });
  }

  it('stores the number on the new restaurant', async () => {
    const result = await createTenant(
      migrator,
      randomUUID(),
      { ...BASE, transfer_phone: NUMBER },
      deps,
    );
    if (!result.ok) throw new Error(result.error);
    const rows = await withTenant(
      result.tenantId,
      async (tx) => (await tx.execute(sql`select transfer_phone from tenants`)).rows,
    );
    expect(rows).toEqual([{ transfer_phone: NUMBER }]);
  });

  it('keeps the number out of tenant.created', async () => {
    const result = await createTenant(
      migrator,
      randomUUID(),
      { ...BASE, transfer_phone: NUMBER },
      deps,
    );
    if (!result.ok) throw new Error(result.error);
    const events = await withTenant(
      result.tenantId,
      async (tx) => (await tx.execute(sql`select payload from order_events`)).rows,
    );
    expect(events).toEqual([
      { payload: { timezone: 'Europe/Berlin', business_day_cutoff: '04:00' } },
    ]);
  });

  it('creates nothing without the number and asks the database nothing', async () => {
    const queries: string[] = [];
    const tenantId = randomUUID();
    // Bewusst ohne Nummer, die der Typ verlangt: Der Cast reicht die Luecke an die Zod-Pruefung des Befehls durch.
    const withoutNumber: unknown = BASE;
    expect(
      await createTenant(
        recordingClient(queries),
        tenantId,
        withoutNumber as Parameters<typeof createTenant>[2],
        deps,
      ),
    ).toEqual({
      ok: false,
      error: 'invalid_input',
    });
    expect(queries).toEqual([]);
    expect(await leftBehind(tenantId)).toEqual({ tenants: '0', events: '0', menus: '0' });
  });

  it.each([
    ['null', null],
    ['empty', ''],
    ['nonsense', 'Ruf mich an'],
    ['too short', '+49 30'],
    ['a premium rate number', '0900 23125 601'],
    ['a number abroad', '+44 20 23125 601'],
  ])('creates nothing with %s as number, where a valid number creates', async (_label, phone) => {
    // Gegenprobe: Dieselbe Eingabe mit gueltiger Nummer legt an. Sonst bestuende der Fall schon dadurch, dass der
    // Befehl das Feld gar nicht kennt.
    const valid = await createTenant(
      migrator,
      randomUUID(),
      { ...BASE, transfer_phone: NUMBER },
      deps,
    );
    expect(valid.ok).toBe(true);

    const queries: string[] = [];
    const tenantId = randomUUID();
    const input = { ...BASE, transfer_phone: phone };
    expect(
      await createTenant(
        recordingClient(queries),
        tenantId,
        // Cast mit Absicht: Der Typ laesst nur eine gueltige Nummer zu, der Test reicht Ungueltiges an die Zod-Pruefung
        // an der Grenze des Befehls durch.
        input as unknown as Parameters<typeof createTenant>[2],
        deps,
      ),
    ).toEqual({ ok: false, error: 'invalid_input' });
    expect(queries).toEqual([]);
    expect(await leftBehind(tenantId)).toEqual({ tenants: '0', events: '0', menus: '0' });
  });
});
