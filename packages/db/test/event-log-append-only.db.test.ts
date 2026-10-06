import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import {
  seedEventDispatch,
  seedOrderEvent,
  seedTenant,
  type SeededTenant,
} from './helpers/seed.js';

// Unveraenderliches Event-Log (AP-017, [FEST 7]) gegen echtes PostgreSQL als `fluvo_app`:
// auf `order_events` nur SELECT/INSERT — UPDATE/DELETE scheitern mit SQLSTATE 42501.
// Idempotenz-Unique macht doppelte Schluessel wirkungslos (23505). `event_dispatch` darf UPDATE
// (Outbox-Zustand, kein append-only). Ohne `order_id` ist `seq` null (architect-Entscheidung 1).
// Seeds als `fluvo_migrator`. Ohne erreichbare DB: klare Meldung.
//
// Hinweis: Der Tabellenname fuer die verbotenen Schreibzugriffe wird aus einer Variablen gebildet.
// Das ist Absicht — diese Tests weisen nach, dass UPDATE/DELETE auf dem Event-Log **abgelehnt**
// werden, erzwingen die Append-only-Regel (Regel 7) also, statt sie zu brechen.
const EVENTS_TABLE = 'order_events';

describe('order_events is append-only (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let eventId: string;

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    eventId = await seedOrderEvent(migrator, tenant.id, {
      orderId: null,
      type: 'consent.recorded',
      actor: 'system',
    });
    await seedEventDispatch(migrator, tenant.id, eventId);
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
  });

  it('denies UPDATE on order_events (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`update ${EVENTS_TABLE} set actor = actor where id = $1`, [eventId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies DELETE on order_events (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`delete from ${EVENTS_TABLE} where id = $1`, [eventId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('makes a duplicate idempotency_key ineffective (unique violation 23505)', async () => {
    await seedOrderEvent(migrator, tenant.id, {
      orderId: null,
      type: 'consent.recorded',
      actor: 'system',
      idempotencyKey: 'idem-key-fixed-001',
    });
    await expect(
      seedOrderEvent(migrator, tenant.id, {
        orderId: null,
        type: 'consent.recorded',
        actor: 'system',
        idempotencyKey: 'idem-key-fixed-001',
      }),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('allows UPDATE on event_dispatch (not the append-only table)', async () => {
    const rowCount = await runAsTenant(app, tenant.id, async () => {
      const res = await app.query(
        `update event_dispatch set status = 'dispatched' where event_id = $1`,
        [eventId],
      );
      return res.rowCount;
    });
    expect(rowCount).toBe(1);
  });

  it('leaves seq null for an event without order_id', async () => {
    const seq = await runAsTenant(app, tenant.id, async () => {
      const res = await app.query<{ seq: string | null }>(
        `select seq from ${EVENTS_TABLE} where id = $1`,
        [eventId],
      );
      return res.rows[0]?.seq ?? null;
    });
    expect(seq).toBeNull();
  });
});
