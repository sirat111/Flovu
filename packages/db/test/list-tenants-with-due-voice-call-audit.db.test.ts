import { listTenantsWithDueVoiceCallAudit } from '@fluvo/db';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant } from './helpers/seed.js';
import { seedVoiceAgent } from './helpers/seed-voice.js';

// Rundblick des Abgleichs der Anrufe: `listTenantsWithDueVoiceCallAudit(now, limit)` nennt die Restaurants, deren
// Abgleich faellig ist, nur ihre Kennungen, das am laengsten faellige zuerst und hoechstens `limit`. Dran ist ein
// Restaurant mit mindestens einem Agenten, der aktiv ist oder vor hoechstens 2 Tagen widerrufen wurde, wenn es noch nie
// abgeglichen wurde (keine Zeile) oder sein `due_at` erreicht ist. Echtes PostgreSQL als `fluvo_app`, die Uhr gestellt
// und weit vor allen Zeiten, die andere Testdateien schreiben; geprueft wird auf Enthalten und Nicht-Enthalten.
// Erfundene Testdaten.

const NOW = new Date('2001-01-01T12:00:00.000Z');
const hours = (n: number): number => n * 3_600_000;
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
const ahead = (ms: number): Date => new Date(NOW.getTime() + ms);
const ALL = 100_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let migrator: Client;
let label = 0;

async function restaurant(): Promise<string> {
  label += 1;
  return (
    await seedTenant(migrator, { name: `Test-Pizzeria Rundblick Anrufe ${label} (erfunden)` })
  ).id;
}

async function audit(tenantId: string, dueAt: Date): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into voice_call_audits (tenant_id, checked_until, due_at, updated_at)
       values ($1, $2, $3, $2)`,
      [tenantId, ago(hours(30)), dueAt],
    );
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('listTenantsWithDueVoiceCallAudit', () => {
  it('names a restaurant with an active agent that was never audited, only by its id', async () => {
    const t = await restaurant();
    await seedVoiceAgent(migrator, t);
    const due = await listTenantsWithDueVoiceCallAudit(NOW, ALL);
    expect(due).toContain(t);
    for (const id of due) expect(id).toMatch(UUID);
  });

  it('names a restaurant whose due time is reached, but not one whose due time is ahead', async () => {
    const reached = await restaurant();
    await seedVoiceAgent(migrator, reached);
    await audit(reached, NOW);
    const ahead6h = await restaurant();
    await seedVoiceAgent(migrator, ahead6h);
    await audit(ahead6h, ahead(hours(6)));
    const due = await listTenantsWithDueVoiceCallAudit(NOW, ALL);
    expect(due).toContain(reached);
    expect(due).not.toContain(ahead6h);
  });

  it('names a restaurant whose agent was revoked within two days, not one revoked earlier or without agent', async () => {
    const recent = await restaurant();
    await seedVoiceAgent(migrator, recent, { revokedAt: ago(hours(47)) });
    const old = await restaurant();
    await seedVoiceAgent(migrator, old, { revokedAt: ago(hours(49)) });
    const none = await restaurant();
    const due = await listTenantsWithDueVoiceCallAudit(NOW, ALL);
    expect(due).toContain(recent);
    expect(due).not.toContain(old);
    expect(due).not.toContain(none);
  });

  it('names each restaurant once, however many agents it has', async () => {
    const t = await restaurant();
    await seedVoiceAgent(migrator, t, { revokedAt: ago(hours(1)) });
    await seedVoiceAgent(migrator, t);
    const due = await listTenantsWithDueVoiceCallAudit(NOW, ALL);
    expect(due.filter((id) => id === t)).toHaveLength(1);
  });

  it('puts the longest due first and returns at most limit', async () => {
    const later = await restaurant();
    await seedVoiceAgent(migrator, later);
    await audit(later, ago(hours(1)));
    const earlier = await restaurant();
    await seedVoiceAgent(migrator, earlier);
    await audit(earlier, ago(hours(2)));
    const due = await listTenantsWithDueVoiceCallAudit(NOW, ALL);
    expect(due.indexOf(earlier)).toBeLessThan(due.indexOf(later));
    // Nie abgeglichene stehen vor allen mit Zeile.
    const never = await restaurant();
    await seedVoiceAgent(migrator, never);
    const again = await listTenantsWithDueVoiceCallAudit(NOW, ALL);
    expect(again.indexOf(never)).toBeLessThan(again.indexOf(earlier));
    expect(await listTenantsWithDueVoiceCallAudit(NOW, 2)).toHaveLength(2);
  });
});
