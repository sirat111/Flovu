import { setTenantTransferPhone } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, seedTenant, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { voiceAgentSyncDepsOf } from '../src/voice-sync-deps.js';

// Woher der Notfall-Agent im Server seine Nummer bekommt: aus der zweiten Nummer des Restaurants der Sitzung, gelesen
// unter `withTenant` als `fluvo_app`. Ohne Netz. Erfundene Daten, Rufnummern aus dem Bereich +49 30 23125 xxx.

const OWNER = { role: 'owner', actor: 'user:0a11ce00-0000-4000-8000-0000000000f5' } as const;

describe('voiceAgentSyncDepsOf: the second number of the restaurant', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('reads the number of the restaurant of the session, never that of another, and null without one', async () => {
    const fallback = voiceAgentSyncDepsOf({
      apiKey: ['key', 'unecht', 'verwaltung', '0123456789abcdef'].join('_'),
      autoPublish: 'off',
      serverBaseUrl: 'https://fluvo-test.invalid',
    }).fallback;
    expect(fallback).toBeDefined();
    const newTenant = async (name: string): Promise<string> =>
      (await seedTenant(migrator, { name: `Test-Pizzeria Nummer ${name} (erfunden)` })).id;
    const a = await newTenant('A');
    const b = await newTenant('B');
    const none = await newTenant('C');
    for (const [tenantId, phone] of [
      [a, '+493023125071'],
      [b, '+493023125072'],
    ] as const) {
      await withTenant(tenantId, (tx) =>
        setTenantTransferPhone(tx, { ...OWNER, transfer_phone: phone }),
      );
    }

    const read = (tenantId: string) =>
      withTenant(tenantId, async (tx) => fallback?.readTransferNumber(tx));
    expect(await read(a)).toBe('+493023125071');
    expect(await read(b)).toBe('+493023125072');
    expect(await read(none)).toBeNull();
  });
});
