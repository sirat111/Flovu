import { randomBytes, randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findSameTenants } from '../src/maintenance/index.js';
import { closeQuietly, connectMigrator } from './helpers/db-clients.js';
import { seedTenant } from './helpers/seed.js';

// Die Suche vor dem Anlegen eines Restaurants über alle Restaurants, gegen echtes PostgreSQL. Eine gespeicherte
// Kennung ohne RFC-Version und -Variante ist für Postgres eine gültige uuid; steht ein solches Restaurant in derselben
// Zeitzone, darf die Suche nicht scheitern, sonst legte `pnpm onboard` gar kein Restaurant mehr an. Erfundene Namen.

// Zufällig, damit frühere Läufe in derselben Test-Datenbank nicht stören; Version und Variante null.
function unversionedId(): string {
  const hex = randomBytes(16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-0${hex.slice(13, 16)}-0${hex.slice(17, 20)}-${hex.slice(20)}`;
}

describe('findSameTenants against the database', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('finds a restaurant whose stored id has no RFC version, and does not fail on it', async () => {
    const name = `Testlokal Kennung ${randomUUID().slice(0, 8)} (erfunden)`;
    const stored = await seedTenant(migrator, {
      id: unversionedId(),
      name,
      timezone: 'Europe/Berlin',
    });
    await seedTenant(migrator, {
      id: unversionedId(),
      name: `${name} Anders`,
      timezone: 'Europe/Berlin',
    });
    expect(
      await findSameTenants(migrator, {
        name,
        timezone: 'Europe/Berlin',
        business_day_cutoff: '04:00',
        transfer_phone: '+49 30 23125 913',
      }),
    ).toEqual([stored.id]);
  });
});
