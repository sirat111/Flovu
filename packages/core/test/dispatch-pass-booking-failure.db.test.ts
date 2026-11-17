// Kurzes Sperr-Limit nur fuer diese Datei, bevor das erste `withTenant` den (lazy) Pool erzeugt: Das
// Buchen scheitert nach 400 ms statt nach dem Standard von 5 s (Muster menu-lock-timeout.db.test.ts).
process.env['FLOVU_LOCK_TIMEOUT_MS'] = '400';

import { createEventRegistry, DispatchPassError, runDispatchPass } from '@fluvo/core';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  freshTenant,
  outboxState,
  passDeps,
  seedOrderWithEvents,
  UNTOUCHED,
} from './helpers/dispatch.js';

// Scheitert die zweite Transaktion, die den Fehlschlag eines Handlers bucht (ADR 0056 Punkt 8), ist die
// erste schon committet und die Wirkung des Handlers zurueckgerollt. Der Fehlschlag darf dann nicht
// verschwinden: `runDispatchPass` wirft einen `DispatchPassError`, dessen Bericht den Fehlschlag mit dem
// tatsaechlichen Stand traegt — ungebucht, Versuchszahl unveraendert, kein naechster Versuch bekannt —,
// und nennt den Tenant mit Klasse und SQLSTATE. Die Outbox-Zeile bleibt unveraendert offen.
//
// Das Buchen scheitert gezielt an einer Zeilensperre: Der Handler laesst eine zweite Verbindung die
// Outbox-Zeile sperren wollen, wartet, bis sie wirklich hinter der Sperre des Verteilers wartet, und
// wirft dann. Nach dem Commit der ersten Transaktion haelt die zweite Verbindung die Zeile, das Buchen
// laeuft ins `lock_timeout` (SQLSTATE 55P03). Erfundene Personendaten.

const T0 = TUESDAY_NOON_BERLIN;
const FAKE_NAME = 'Erika Beispielfrau (erfunden)';
// Obergrenze fuer das Warten auf die zweite Verbindung; nur ein Schutz gegen Haengen, keine Zusicherung.
// Auch bei grober Timer-Aufloesung (rund 15 ms je Pause) bleibt sie unter der Testfrist.
const WAIT_FOR_LOCK_POLLS = 400;
const POLL_INTERVAL_MS = 5;

type PidRow = { pid: number };
type WaitingRow = { waiting: boolean };

async function backendPid(client: DbClient): Promise<number> {
  const res = await client.query<PidRow>('select pg_backend_pid() as pid');
  const pid = res.rows[0]?.pid;
  if (pid === undefined) throw new Error('backendPid: no row');
  return pid;
}

// Wartet, bis die Verbindung mit `pid` auf eine Sperre wartet (ein nicht gewaehrter Eintrag in pg_locks).
async function untilWaitingForLock(observer: DbClient, pid: number): Promise<void> {
  for (let poll = 0; poll < WAIT_FOR_LOCK_POLLS; poll += 1) {
    const res = await observer.query<WaitingRow>(
      'select exists (select 1 from pg_locks where pid = $1 and not granted) as waiting',
      [pid],
    );
    if (res.rows[0]?.waiting === true) return;
    await new Promise((done) => setTimeout(done, POLL_INTERVAL_MS));
  }
  throw new Error('untilWaitingForLock: the second connection never waited for the row lock');
}

describe('runDispatchPass keeps a handler failure visible when booking it fails', () => {
  let app: DbClient;
  let holder: DbClient;
  let migrator: DbClient;

  beforeAll(async () => {
    app = await connectApp();
    holder = await connectApp();
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(holder);
    await closeQuietly(migrator);
  });

  it('reports the failure as unbooked with the unchanged attempt count and names the tenant', async () => {
    const tenant = await freshTenant(migrator, 'Buchen scheitert');
    const order = await seedOrderWithEvents(migrator, tenant.id, ['order.created']);
    const eventId = order.eventIds[0] ?? '';
    const holderPid = await backendPid(holder);

    let release: () => void = () => undefined;
    const released = new Promise<void>((done) => {
      release = done;
    });
    // Ergebnis der zweiten Verbindung: undefined oder ihr Fehler, damit nichts unbehandelt bleibt.
    let holding: Promise<unknown> = Promise.resolve(undefined);

    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async () => {
        holding = runAsTenant(holder, tenant.id, async () => {
          await holder.query(
            'select 1 from event_dispatch where tenant_id = $1 and event_id = $2 for update',
            [tenant.id, eventId],
          );
          await released;
        }).then(
          () => undefined,
          (error: unknown) => error,
        );
        await untilWaitingForLock(migrator, holderPid);
        throw new Error(`printer queue unavailable for ${FAKE_NAME}`);
      });
    });

    const thrown = await runDispatchPass(registry, passDeps(T0, [tenant.id])).then(
      () => undefined,
      (error: unknown) => error,
    );
    release();
    expect(await holding).toBeUndefined();

    expect(thrown).toBeInstanceOf(DispatchPassError);
    if (!(thrown instanceof DispatchPassError)) return;
    expect(thrown.errors).toHaveLength(1);
    expect(thrown.tenantFailures).toEqual([
      { tenantId: tenant.id, errorClass: 'database', sqlstate: '55P03' },
    ]);
    expect(thrown.summary).toEqual({
      dispatched: 0,
      errored: 1,
      failures: [
        {
          tenantId: tenant.id,
          eventId,
          orderId: order.orderId,
          eventType: 'order.created',
          moduleKey: 'printing',
          reason: 'handler_failed',
          errorClass: 'other',
          attempts: 0,
          final: false,
          retryAt: null,
          booked: false,
        },
      ],
    });
    const reported = JSON.stringify({
      summary: thrown.summary,
      tenantFailures: thrown.tenantFailures,
    });
    for (const fragment of ['Erika', 'Beispielfrau', 'printer queue']) {
      expect(reported).not.toContain(fragment);
    }

    // Nichts gebucht: Die Zeile ist offen wie vorher und wird im naechsten Durchlauf erneut versucht.
    expect(await outboxState(app, tenant.id, eventId)).toEqual(UNTOUCHED);
  });
});
