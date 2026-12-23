import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { disableOperatorAccount, resetOperatorPassword } from '@fluvo/core/operator-account-admin';
import { sql, withOperator } from '@fluvo/db/operator';
import { closeQuietly, connectMigrator, seedTenant, type DbClient } from '@fluvo/db/testing';
import {
  accessEntriesOf,
  adminDeps,
  closeOpenedApps,
  createAccount,
  dbHarness,
  endedIn,
  enter,
  expectNoSecretsIn,
  loggedEnds,
  OTHER_TEST_PASSWORD,
  readSession,
  startedIn,
} from './customer-access-ending-support.js';

// Notweg bei Verdacht auf ein übernommenes Betreiber-Konto (ADR 0071, ADR 0075 Punkt 2): Der Befehl `disable` am
// Server, ein neu gesetzter Zugang oder eine Sperre des Kontos beendet einen laufenden Zugriff auf den Betrieb eines
// Restaurants spätestens nach einem Takt des Aufräumens, ohne dass noch eine Anfrage mit dem Zugriffs-Cookie kommt. Das
// Ende steht dann genau einmal im Betreiber-Protokoll, die Logzeile nennt den Grund `account_invalid`.
//
// Gegen echtes PostgreSQL: Konten, Befehle, Kontoprüfung und Schreiben als `fluvo_operator` sind echt; nur Uhr und
// Takt kommen von Hand. Zwei erfundene Restaurants A und B.

let migrator: DbClient;
let tenantA: string;
let tenantB: string;

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Takt A (erfunden)' })).id;
  tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Takt B (erfunden)' })).id;
});

afterAll(async () => {
  await closeOpenedApps();
  await closeQuietly(migrator);
});

describe('the sweep after an account was switched off', () => {
  it('ends the access by the disable command within one pass, without a request', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const access = await enter(h, account, tenantA);
    await h.app.ready();
    expect(await disableOperatorAccount({ login: account.login }, adminDeps(h))).toEqual({
      ok: true,
    });
    await h.ticks.fire();
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(tenantA),
      endedIn(tenantA),
    ]);
    expect(loggedEnds(h)).toEqual([{ reason: 'account_invalid', tenant_id: tenantA }]);
    expect((await readSession(h, access.cookie)).statusCode).toBe(401);
    await h.ticks.fire();
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(tenantA),
      endedIn(tenantA),
    ]);
    expectNoSecretsIn(h, [access.ticket, access.session, account.accountId, account.login]);
  });

  it('ends the access after a new password within one pass', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    await enter(h, account, tenantB);
    await h.app.ready();
    expect(
      await resetOperatorPassword(
        { login: account.login, password: OTHER_TEST_PASSWORD },
        adminDeps(h),
      ),
    ).toEqual({ ok: true });
    await h.ticks.fire();
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(tenantB),
      endedIn(tenantB),
    ]);
    expect(loggedEnds(h)).toEqual([{ reason: 'account_invalid', tenant_id: tenantB }]);
  });

  it('ends the access of a locked account within one pass', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    await enter(h, account, tenantA);
    await h.app.ready();
    await withOperator((tx) =>
      tx.execute(
        sql`update operator_accounts set locked_at = now() where id = ${account.accountId}`,
      ),
    );
    await h.ticks.fire();
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(tenantA),
      endedIn(tenantA),
    ]);
  });

  it('ends only the access of the switched-off account', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const other = await createAccount(h.clock);
    await enter(h, account, tenantA);
    const kept = await enter(h, other, tenantB);
    await h.app.ready();
    expect(await disableOperatorAccount({ login: account.login }, adminDeps(h))).toEqual({
      ok: true,
    });
    await h.ticks.fire();
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(tenantA),
      endedIn(tenantA),
    ]);
    expect(await accessEntriesOf(other.accountId)).toEqual([startedIn(tenantB)]);
    expect((await readSession(h, kept.cookie)).statusCode).toBe(200);
  });
});

describe('the sweep with an account that still holds', () => {
  it('ends nothing and the access stays usable', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const access = await enter(h, account, tenantA);
    await h.app.ready();
    await h.ticks.fire();
    await h.ticks.fire();
    expect(await accessEntriesOf(account.accountId)).toEqual([startedIn(tenantA)]);
    expect(loggedEnds(h)).toEqual([]);
    expect((await readSession(h, access.cookie)).statusCode).toBe(200);
  });
});
