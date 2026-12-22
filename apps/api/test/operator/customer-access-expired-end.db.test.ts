import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withOperator } from '@fluvo/db/operator';
import { closeQuietly, connectMigrator, seedTenant, type DbClient } from '@fluvo/db/testing';
import { STAFF_ACCESS_IDLE_MS } from '../../src/staff-access/session-store.js';
import {
  closeOpenedApps,
  createAccount,
  dbHarness,
  enter,
  expectNoSecretsIn,
  loggedEnds,
  signIn,
  signOut,
} from './customer-access-ending-support.js';

// Endet die Betreiber-Sitzung, nachdem der Zugriff ihres Kontos schon abgelaufen, aber noch nicht aufgeräumt war, steht
// das Ende mit dem Grund `expired` im Betreiber-Protokoll, nicht mit `operator_session_ended` (ADR 0075 Punkt 2 und 4):
// Eine Sitzung, die beim Herausnehmen schon abgelaufen war, bekommt immer `expired`. Genau ein Ende.
//
// Gegen echtes PostgreSQL mit echter Anmeldung; Uhr und Takt von Hand. Ein erfundenes Restaurant.

const MINUTE = 60 * 1000;

let migrator: DbClient;
let tenantA: string;

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Ablauf A (erfunden)' })).id;
});

afterAll(async () => {
  await closeOpenedApps();
  await closeQuietly(migrator);
});

interface ReasonRow {
  readonly action: string;
  readonly end_reason: string | null;
}

async function reasonRowsOf(accountId: string): Promise<ReasonRow[]> {
  const result = await withOperator((tx) =>
    tx.execute<ReasonRow>(
      sql`select action, end_reason from operator_audit_log
           where account_id = ${accountId}
             and action in ('operator.customer_access_started', 'operator.customer_access_ended')
           order by seq`,
    ),
  );
  return result.rows;
}

describe('the end of an access that had already run idle', () => {
  it('is expired when the operator signs out before the sweep came', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    const access = await enter(h, account, tenantA);
    // Der Zugriff ist abgelaufen, die Betreiber-Sitzung (30 Minuten Leerlauf) noch nicht.
    h.clock.advance(STAFF_ACCESS_IDLE_MS + MINUTE);
    expect((await signOut(h, operatorCookie)).statusCode).toBe(204);
    expect(loggedEnds(h)).toEqual([{ reason: 'expired', tenant_id: tenantA }]);
    expect(await reasonRowsOf(account.accountId)).toEqual([
      { action: 'operator.customer_access_started', end_reason: null },
      { action: 'operator.customer_access_ended', end_reason: 'expired' },
    ]);
    await h.app.ready();
    await h.ticks.fire();
    expect(loggedEnds(h)).toHaveLength(1);
    expectNoSecretsIn(h, [access.ticket, access.session, account.accountId, account.login]);
  });

  it('is expired when the idle operator session is swept away together with it', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    await signIn(h, account);
    await enter(h, account, tenantA);
    await h.app.ready();
    h.clock.advance(30 * MINUTE);
    await h.ticks.fire();
    // Auf dieses Ende wartet der Takt nicht; das Herunterfahren wartet darauf.
    await h.app.close();
    expect(loggedEnds(h)).toEqual([{ reason: 'expired', tenant_id: tenantA }]);
    expect(await reasonRowsOf(account.accountId)).toEqual([
      { action: 'operator.customer_access_started', end_reason: null },
      { action: 'operator.customer_access_ended', end_reason: 'expired' },
    ]);
  });
});
