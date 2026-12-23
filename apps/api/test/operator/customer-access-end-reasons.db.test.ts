import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetOperatorPassword } from '@fluvo/core/operator-account-admin';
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
  OPERATOR_HOST,
  OTHER_TEST_PASSWORD,
  readSession,
  signIn,
  signInRequest,
  signOut,
  SOURCE,
  startedIn,
  STEP_MS,
} from './customer-access-ending-support.js';

// Endet die Betreiber-Sitzung, endet der Zugriff des Kontos auf den Betrieb eines Restaurants mit ihr (ADR 0075
// Punkt 2), und die Logzeile `staff_access.ended` nennt den Grund `operator_session_ended`: beim Abmelden, beim neuen
// Anmelden über die mitgebrachte Sitzung und wenn die Prüfung der Betreiber-Sitzung sie verwirft. Im Betreiber-Protokoll
// steht je Ende genau ein Eintrag. Die übrigen Gründe zeigt `apps/api/test/staff-access/end-reasons-wiring.test.ts`
// ohne Datenbank.
//
// Gegen echtes PostgreSQL mit echter Anmeldung; Uhr und Takt von Hand. Zwei erfundene Restaurants A und B.

let migrator: DbClient;
let tenantA: string;
let tenantB: string;

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Grund A (erfunden)' })).id;
  tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Grund B (erfunden)' })).id;
});

afterAll(async () => {
  await closeOpenedApps();
  await closeQuietly(migrator);
});

describe('the end of an access with the operator session', () => {
  it('names operator_session_ended on sign-out', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    const access = await enter(h, account, tenantA);
    expect((await signOut(h, operatorCookie)).statusCode).toBe(204);
    expect(loggedEnds(h)).toEqual([{ reason: 'operator_session_ended', tenant_id: tenantA }]);
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(tenantA),
      endedIn(tenantA),
    ]);
    expectNoSecretsIn(h, [
      access.ticket,
      access.session,
      account.accountId,
      account.login,
      operatorCookie,
    ]);
  });

  it('names operator_session_ended on a new sign-in over the session brought along', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    await enter(h, account, tenantB);
    h.clock.advance(STEP_MS * 2);
    expect((await signInRequest(h, account, operatorCookie)).statusCode).toBe(204);
    expect(loggedEnds(h)).toEqual([{ reason: 'operator_session_ended', tenant_id: tenantB }]);
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(tenantB),
      endedIn(tenantB),
    ]);
  });

  // Der Wächter der Betreiber-Sitzung beendet den Zugriff zuerst; danach findet weder eine Anfrage noch der Takt
  // etwas, das noch einmal enden könnte.
  it('names operator_session_ended, once, when the operator guard drops the session', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const operatorCookie = await signIn(h, account);
    const access = await enter(h, account, tenantA);
    await h.app.ready();
    expect(
      await resetOperatorPassword(
        { login: account.login, password: OTHER_TEST_PASSWORD },
        adminDeps(h),
      ),
    ).toEqual({ ok: true });
    const dropped = await h.app.inject({
      method: 'GET',
      url: '/api/operator/session',
      remoteAddress: SOURCE,
      headers: { host: OPERATOR_HOST, cookie: operatorCookie },
    });
    expect(dropped.statusCode).toBe(401);
    expect((await readSession(h, access.cookie)).statusCode).toBe(401);
    await h.ticks.fire();
    expect(loggedEnds(h)).toEqual([{ reason: 'operator_session_ended', tenant_id: tenantA }]);
    expect(await accessEntriesOf(account.accountId)).toEqual([
      startedIn(tenantA),
      endedIn(tenantA),
    ]);
  });
});
