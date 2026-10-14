// Pool-Groesse >= 2 ERZWINGEN, bevor das erste withTenant den (lazy) Pool erzeugt — sonst liefen die
// beiden Erst-Einladungen seriell und das Rennen um den Inhaber-INSERT waere nie belastet.
process.env['FLUVO_PG_POOL_MAX'] = '2';

import { createInvitation } from '@fluvo/core';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedTenant } from '../../db/test/helpers/seed.js';

// AP-027, Review-Runde 2 (security-reviewer R2): Nebenlaeufigkeit — zwei gleichzeitige `owner_setup`-
// Einladungen OHNE `userId` fuer denselben Tenant duerfen GENAU EINEN Inhaber ergeben. Die Vorabpruefung
// („gibt es schon einen aktiven Inhaber?") sieht in beiden Transaktionen noch nichts; der partielle Unique
// `users_tenant_single_owner_uq` (Migration 0009) faengt den Verlierer, und der Kern uebersetzt den 23505
// im SAVEPOINT in das typisierte `owner_exists` (Muster `beginShift`/`confirmSettlement`) — kein 500.
// Zeitabhaengig; flackert er, als Luecke melden statt die Erwartung aufzuweichen.

const FIXED_NOW = new Date('2026-10-13T12:00:00.000Z');

// Je Aufruf eigene Zufallsbytes: `token_hash` ist GLOBAL unique.
let randomCounter = 1;
const deps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number): Buffer => {
    const buf = Buffer.alloc(size, 0x4d);
    if (size >= 4) buf.writeUInt32BE(randomCounter >>> 0, 0);
    randomCounter += 1;
    return buf;
  },
};

describe('createInvitation — concurrent owner_setup: exactly one owner', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('two simultaneous owner_setup without userId: one ok, one owner_exists, one active owner', async () => {
    const tenant = await seedTenant(migrator);

    const results = await Promise.all([
      createInvitation({ tenantId: tenant.id, purpose: 'owner_setup' }, deps),
      createInvitation({ tenantId: tenant.id, purpose: 'owner_setup' }, deps),
    ]);
    const ok = results.filter((r) => r.ok);
    const rejected = results.filter((r) => !r.ok);
    expect(ok).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toEqual({ ok: false, error: 'owner_exists' });

    const counts = await runAsTenant(migrator, tenant.id, async () => {
      const owners = await migrator.query<{ n: string }>(
        `select count(*)::text as n from users where role = 'owner' and active`,
      );
      const invitations = await migrator.query<{ n: string }>(
        `select count(*)::text as n from invitations`,
      );
      const events = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where type = 'invitation.created'`,
      );
      return {
        owners: Number(owners.rows[0]?.n ?? '0'),
        invitations: Number(invitations.rows[0]?.n ?? '0'),
        events: Number(events.rows[0]?.n ?? '0'),
      };
    });
    // Genau ein Inhaber, genau eine Einladung, genau ein Ereignis — der Verlierer hat nichts hinterlassen.
    expect(counts).toEqual({ owners: 1, invitations: 1, events: 1 });
  });
});
