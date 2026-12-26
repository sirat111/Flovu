// Pool-Groesse 1, BEVOR das erste withTenant den Pool erzeugt: A und B laufen dann nacheinander ueber
// dieselbe Verbindung (Skill fluvo-multi-tenant, Schritt 5).
process.env['FLOVU_PG_POOL_MAX'] = '1';

import { readTenantTransferPhone, setTenantTransferPhone } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedTenant,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Die zweite Nummer zum Durchstellen (Nachtrag ADR 0013): Der Leseweg des Kerns prueft keine Rolle (die Route laesst
// nur den Inhaber durch), Aendern nur fuer den Inhaber, ueber `withTenant` als `fluvo_app`. Gleich der Hauptnummer ist sie kein Ausweg und wird abgelehnt, als
// Ergebnis, nicht geworfen. Leeren kann der Inhaber sie nicht: Jedes Restaurant hat immer eine. Jede echte Aenderung
// steht als `tenant.transfer_phone_changed` im Protokoll — ohne die Nummer, die ein privates Handy sein kann.
// Erfundene Rufnummern aus reservierten Bereichen: +49 30 23125 xxx, +49 171 39200 xx, +44 20 7946 0xxx.

const OWNER = 'user:0a11ce00-0000-4000-8000-000000000501';
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000502';
const MAIN = '+49 30 23125 500';
const NUMBER = '+493023125501';
const OTHER_NUMBER = '+493023125502';

type SetInput = Parameters<typeof setTenantTransferPhone>[1];

describe('tenant transfer phone', () => {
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

  async function newTenant(mainPhone: string | null = MAIN): Promise<string> {
    const { id } = await seedTenant(migrator, { name: 'Test-Pizzeria Durchstellen (erfunden)' });
    if (mainPhone !== null) {
      await runAsTenant(migrator, id, () =>
        migrator.query(`update tenants set phone = $1 where id = $2`, [mainPhone, id]),
      );
    }
    return id;
  }

  function read(tenantId: string) {
    return withTenant(tenantId, (tx) => readTenantTransferPhone(tx));
  }

  function set(tenantId: string, input: Record<string, unknown>) {
    // Cast mit Absicht: Der Typ laesst nur gueltige Eingaben zu, der Test reicht auch ungueltige Rollen und Nummern an die
    // Zod-Pruefung an der Grenze des Kern-Befehls durch.
    return withTenant(tenantId, (tx) => setTenantTransferPhone(tx, input as unknown as SetInput));
  }

  async function events(tenantId: string) {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ actor: string; order_id: string | null; payload: unknown }>(
        `select actor, order_id, payload from order_events
          where type = 'tenant.transfer_phone_changed' order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  it('reads null for a restaurant that has no number yet', async () => {
    expect(await read(await newTenant())).toBeNull();
  });

  it('lets the owner set the number, reads it back and records one event without the number', async () => {
    const tenantId = await newTenant();
    expect(await set(tenantId, { role: 'owner', actor: OWNER, transfer_phone: NUMBER })).toEqual({
      ok: true,
      changed: true,
    });
    expect(await read(tenantId)).toBe(NUMBER);

    const recorded = await events(tenantId);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ actor: OWNER, order_id: null });
    const payload = JSON.stringify(recorded[0]?.payload);
    for (const forbidden of [NUMBER, '3023125501', '23125']) {
      expect(payload).not.toContain(forbidden);
    }
  });

  it('changes nothing and records nothing when the number stays the same', async () => {
    const tenantId = await newTenant();
    await set(tenantId, { role: 'owner', actor: OWNER, transfer_phone: NUMBER });
    expect(await set(tenantId, { role: 'owner', actor: OWNER, transfer_phone: NUMBER })).toEqual({
      ok: true,
      changed: false,
    });
    expect(await events(tenantId)).toHaveLength(1);
  });

  it('lets the owner replace the number', async () => {
    const tenantId = await newTenant();
    await set(tenantId, { role: 'owner', actor: OWNER, transfer_phone: NUMBER });
    expect(
      await set(tenantId, { role: 'owner', actor: OWNER, transfer_phone: OTHER_NUMBER }),
    ).toEqual({ ok: true, changed: true });
    expect(await read(tenantId)).toBe(OTHER_NUMBER);
    expect(await events(tenantId)).toHaveLength(2);
  });

  it('accepts a number when the restaurant has no main number', async () => {
    const tenantId = await newTenant(null);
    expect(await set(tenantId, { role: 'owner', actor: OWNER, transfer_phone: NUMBER })).toEqual({
      ok: true,
      changed: true,
    });
  });

  it('refuses the annahme role with forbidden and changes nothing', async () => {
    const tenantId = await newTenant();
    expect(await set(tenantId, { role: 'annahme', actor: STAFF, transfer_phone: NUMBER })).toEqual({
      ok: false,
      error: 'forbidden',
    });
    expect(await read(tenantId)).toBeNull();
    expect(await events(tenantId)).toEqual([]);
  });

  it.each([
    ['the same text', MAIN],
    ['other spacing', '+493023125500'],
  ])('refuses the main number written as %s with a typed result', async (_label, phone) => {
    const tenantId = await newTenant();
    expect(await set(tenantId, { role: 'owner', actor: OWNER, transfer_phone: phone })).toEqual({
      ok: false,
      error: 'same_as_main_phone',
    });
    expect(await read(tenantId)).toBeNull();
    expect(await events(tenantId)).toEqual([]);
  });

  it.each([
    ['nonsense', 'Ruf mich an'],
    ['too short', '+49 30'],
    ['too long', '+49 30 23125 501 501 501 501'],
    ['empty', ''],
    ['null', null],
  ])('refuses %s with invalid_input and keeps the stored number', async (_label, phone) => {
    const tenantId = await newTenant();
    await set(tenantId, { role: 'owner', actor: OWNER, transfer_phone: NUMBER });
    expect(await set(tenantId, { role: 'owner', actor: OWNER, transfer_phone: phone })).toEqual({
      ok: false,
      error: 'invalid_input',
    });
    expect(await read(tenantId)).toBe(NUMBER);
    expect(await events(tenantId)).toHaveLength(1);
  });

  it('refuses unknown fields with invalid_input', async () => {
    const tenantId = await newTenant();
    expect(
      await set(tenantId, {
        role: 'owner',
        actor: OWNER,
        transfer_phone: NUMBER,
        tenant_id: '11111111-1111-4111-8111-111111111111',
      }),
    ).toEqual({ ok: false, error: 'invalid_input' });
    expect(await read(tenantId)).toBeNull();
  });

  async function payloads(tenantId: string) {
    return (await events(tenantId)).map((row) => row.payload);
  }

  it('records whether a number was set before: false the first time, true when replacing', async () => {
    const tenantId = await newTenant();
    await set(tenantId, { role: 'owner', actor: OWNER, transfer_phone: NUMBER });
    await set(tenantId, { role: 'owner', actor: OWNER, transfer_phone: OTHER_NUMBER });
    expect(await payloads(tenantId)).toEqual([{ previously_set: false }, { previously_set: true }]);
  });

  it('stores the national form as E.164', async () => {
    const tenantId = await newTenant();
    await set(tenantId, { role: 'owner', actor: OWNER, transfer_phone: '0171 39200 20' });
    expect(await read(tenantId)).toBe('+491713920020');
  });

  it.each([
    ['a premium rate number', '0900 23125 501'],
    ['a number abroad', '+44 20 7946 0501'],
  ])('refuses %s with transfer_phone_not_allowed and stores nothing', async (_label, phone) => {
    const tenantId = await newTenant();
    expect(await set(tenantId, { role: 'owner', actor: OWNER, transfer_phone: phone })).toEqual({
      ok: false,
      error: 'transfer_phone_not_allowed',
    });
    expect(await read(tenantId)).toBeNull();
    expect(await events(tenantId)).toEqual([]);
  });

  it('recognises a main number stored as a local number under the area code of the restaurant', async () => {
    const tenantId = await newTenant('23125 540');
    await runAsTenant(migrator, tenantId, () =>
      migrator.query(`update tenants set area_code = '30' where id = $1`, [tenantId]),
    );
    expect(
      await set(tenantId, { role: 'owner', actor: OWNER, transfer_phone: '+49 30 23125 540' }),
    ).toEqual({ ok: false, error: 'same_as_main_phone' });
    expect(await read(tenantId)).toBeNull();
  });

  describe('two tenants', () => {
    it('B never reads the number of A', async () => {
      const tenantA = await newTenant();
      const tenantB = await newTenant();
      await set(tenantA, { role: 'owner', actor: OWNER, transfer_phone: NUMBER });
      expect(await read(tenantB)).toBeNull();
      expect(await read(tenantA)).toBe(NUMBER);
    });

    it('the owner of B changes only the number of B, never the one of A', async () => {
      const tenantA = await newTenant();
      const tenantB = await newTenant();
      await set(tenantA, { role: 'owner', actor: OWNER, transfer_phone: NUMBER });
      expect(
        await set(tenantB, { role: 'owner', actor: OWNER, transfer_phone: OTHER_NUMBER }),
      ).toEqual({ ok: true, changed: true });
      expect(await read(tenantA)).toBe(NUMBER);
      expect(await read(tenantB)).toBe(OTHER_NUMBER);
      expect(await events(tenantA)).toHaveLength(1);
      expect(await events(tenantB)).toHaveLength(1);
    });

    it('compares with the main number of the own restaurant only', async () => {
      // Die Hauptnummer von A ist als zweite Nummer von B erlaubt: Der Vergleich gilt nur im eigenen Restaurant.
      const tenantA = await newTenant('+49 30 23125 510');
      const tenantB = await newTenant('+49 30 23125 520');
      expect(
        await set(tenantB, { role: 'owner', actor: OWNER, transfer_phone: '+493023125510' }),
      ).toEqual({ ok: true, changed: true });
      expect(await read(tenantA)).toBeNull();
    });
  });
});
