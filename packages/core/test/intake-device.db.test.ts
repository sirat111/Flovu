import { isIntakeDeviceReachable, recordIntakeSignOfLife } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  freshToken,
  runAsTenant,
  seedDevice,
  seedTenant,
  sha256Hex,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Lebenszeichen des Annahme-Tablets: Die Telefon-KI nimmt nur an, wenn jemand die Bestellung sehen kann. Es zaehlt nur
// ein nicht gesperrtes `annahme_tablet`; eines genuegt, und nach zwei Minuten ohne Zeichen gilt es als still.
// Laufzeitrolle, erfundene Geraete.

const NOW = TUESDAY_NOON_BERLIN;
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);

type Kind = 'annahme_tablet' | 'owner_phone' | 'printer';

describe('sign of life of the intake tablet', () => {
  let migrator: DbClient;
  let tenantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  beforeEach(async () => {
    tenantId = (await seedTenant(migrator)).id;
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function device(
    of: string,
    options: { readonly kind?: Kind; readonly seen?: Date; readonly revoked?: boolean } = {},
  ): Promise<string> {
    const id = await seedDevice(migrator, of, {
      kind: options.kind ?? 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
      revokedAt: options.revoked === true ? ago(600_000) : null,
    });
    if (options.seen !== undefined) {
      const seen = options.seen;
      await runAsTenant(migrator, of, () =>
        migrator.query(`update devices set last_seen_at = $1 where id = $2`, [seen, id]),
      );
    }
    return id;
  }

  async function seenAt(of: string, id: string): Promise<Date | null> {
    return runAsTenant(migrator, of, async () => {
      const res = await migrator.query<{ last_seen_at: Date | null }>(
        `select last_seen_at from devices where id = $1`,
        [id],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('Testaufbau: Geraet fehlt');
      return row.last_seen_at;
    });
  }

  const reachable = (of = tenantId, now = NOW) =>
    withTenant(of, (tx) => isIntakeDeviceReachable(tx, now));
  const signOfLife = (id: string, of = tenantId, now = NOW) =>
    withTenant(of, (tx) => recordIntakeSignOfLife(tx, { deviceId: id }, { now: () => now }));

  describe('isIntakeDeviceReachable', () => {
    it('is false without any device and with a tablet that never showed a sign', async () => {
      expect(await reachable()).toBe(false);
      await device(tenantId);
      expect(await reachable()).toBe(false);
    });

    it.each([
      ['just now', 0, true],
      ['one moment before two minutes', 119_999, true],
      ['exactly two minutes ago', 120_000, false],
      ['long ago', 86_400_000, false],
    ])('last sign %s: %s ms -> %s', async (_label, ms, expected) => {
      await device(tenantId, { seen: ago(ms) });
      expect(await reachable()).toBe(expected);
    });

    it('one tablet with a fresh sign is enough', async () => {
      await device(tenantId, { seen: ago(3_600_000) });
      await device(tenantId);
      await device(tenantId, { seen: ago(30_000) });
      expect(await reachable()).toBe(true);
    });

    it.each<Kind>(['owner_phone', 'printer'])('a fresh %s does not count', async (kind) => {
      await device(tenantId, { kind, seen: NOW });
      expect(await reachable()).toBe(false);
    });

    it('a revoked tablet does not count, however fresh', async () => {
      await device(tenantId, { seen: NOW, revoked: true });
      expect(await reachable()).toBe(false);
    });

    it('the tablet of another restaurant does not count', async () => {
      const other = (await seedTenant(migrator)).id;
      await device(other, { seen: NOW });
      await device(tenantId, { seen: ago(300_000) });
      expect(await reachable()).toBe(false);
      expect(await reachable(other)).toBe(true);
    });
  });

  describe('recordIntakeSignOfLife', () => {
    it('keeps the time of the server and makes the restaurant reachable for two minutes', async () => {
      const id = await device(tenantId);
      expect(await signOfLife(id)).toBe(true);
      expect(await seenAt(tenantId, id)).toEqual(NOW);
      expect(await reachable(tenantId, new Date(NOW.getTime() + 119_999))).toBe(true);
      expect(await reachable(tenantId, new Date(NOW.getTime() + 120_000))).toBe(false);
    });

    it('a silent tablet counts again with its next sign', async () => {
      const id = await device(tenantId, { seen: ago(7_200_000) });
      expect(await reachable()).toBe(false);
      expect(await signOfLife(id)).toBe(true);
      expect(await reachable()).toBe(true);
    });

    it('changes only the device that showed the sign', async () => {
      const id = await device(tenantId);
      const second = await device(tenantId, { seen: ago(90_000) });
      await signOfLife(id);
      expect(await seenAt(tenantId, second)).toEqual(ago(90_000));
    });

    it.each<Kind>(['owner_phone', 'printer'])('refuses a %s and leaves it alone', async (kind) => {
      const id = await device(tenantId, { kind });
      expect(await signOfLife(id)).toBe(false);
      expect(await seenAt(tenantId, id)).toBeNull();
    });

    it('refuses a revoked tablet and leaves it alone', async () => {
      const id = await device(tenantId, { revoked: true });
      expect(await signOfLife(id)).toBe(false);
      expect(await seenAt(tenantId, id)).toBeNull();
    });

    it('refuses the tablet of another restaurant and leaves it alone', async () => {
      const other = (await seedTenant(migrator)).id;
      const foreign = await device(other, { seen: ago(300_000) });
      expect(await signOfLife(foreign)).toBe(false);
      expect(await seenAt(other, foreign)).toEqual(ago(300_000));
      expect(await reachable(other)).toBe(false);
    });
  });
});
