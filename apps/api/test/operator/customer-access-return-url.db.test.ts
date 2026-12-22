import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectMigrator,
  seedTenant,
  type DbClient,
  type SeededTenant,
} from '@fluvo/db/testing';
import { seedSignedInSession } from '../helpers/auth-fixture.js';
import {
  closeOpenedApps,
  createAccount,
  dbHarness,
  enter,
  ORIGIN,
  readSession,
  RESTAURANT_HOST,
  SOURCE,
  STEP_MS,
} from './customer-access-ending-support.js';

// Rückweg aus dem Betrieb eines Restaurants (ADR 0075 Punkt 2): Die Sitzungsabfrage der Restaurant-App nennt dem
// Betreiber `operator_return_url`, die Adresse der Kundenseite im Betreiber-Bereich. Gebildet am Server aus der Herkunft
// des Betreiber-Bereichs, dem festen Pfad `/kunden` und der Kennung des Restaurants aus der Sitzung, nie aus der
// Anfrage. Zwei Restaurants: Die Adresse nennt immer das eigene. Eine Personen-Sitzung bekommt das Feld nie, und kein
// Konto steht in der Antwort.
//
// Gegen echtes PostgreSQL mit echtem Konto; Uhr von Hand. Zwei erfundene Restaurants A und B.

let migrator: DbClient;
let tenantA: SeededTenant;
let tenantB: SeededTenant;

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria Rückweg A (erfunden)' });
  tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria Rückweg B (erfunden)' });
});

afterAll(async () => {
  await closeOpenedApps();
  await closeQuietly(migrator);
});

const returnUrlOf = (tenantId: string): string => `${ORIGIN}/kunden/${tenantId}`;

describe('operator_return_url in GET /api/session', () => {
  it('names the customer page of the own restaurant, for A and for B', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const inA = await enter(h, account, tenantA.id);
    const answerA = await readSession(h, inA.cookie);
    expect(answerA.statusCode).toBe(200);
    expect(answerA.json()).toMatchObject({
      access: 'operator',
      tenant_id: tenantA.id,
      operator_return_url: returnUrlOf(tenantA.id),
    });
    expect(answerA.body).not.toContain(tenantB.id);

    h.clock.advance(STEP_MS);
    const inB = await enter(h, account, tenantB.id);
    const answerB = await readSession(h, inB.cookie);
    expect(answerB.statusCode).toBe(200);
    expect(answerB.json()).toMatchObject({
      tenant_id: tenantB.id,
      operator_return_url: returnUrlOf(tenantB.id),
    });
    expect(answerB.body).not.toContain(tenantA.id);
  });

  it('takes the restaurant from the session, never from the request', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const inA = await enter(h, account, tenantA.id);
    const res = await h.app.inject({
      method: 'GET',
      url: `/api/session?tenant_id=${tenantB.id}&operator_return_url=${encodeURIComponent(returnUrlOf(tenantB.id))}`,
      remoteAddress: SOURCE,
      headers: { host: RESTAURANT_HOST, cookie: inA.cookie, 'x-tenant-id': tenantB.id },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ operator_return_url: returnUrlOf(tenantA.id) });
    expect(res.body).not.toContain(tenantB.id);
  });

  it('carries no account', async () => {
    const h = dbHarness();
    const account = await createAccount(h.clock);
    const inA = await enter(h, account, tenantA.id);
    const res = await readSession(h, inA.cookie);
    expect(res.statusCode).toBe(200);
    for (const secret of [account.accountId, account.login, inA.session, inA.ticket]) {
      expect(res.body, `enthaelt ${secret}`).not.toContain(secret);
    }
  });

  it('is never given to a person session', async () => {
    const h = dbHarness();
    const person = await seedSignedInSession(migrator, {
      role: 'owner',
      tenant: tenantA,
      now: h.clock.deps.now(),
    });
    const res = await readSession(h, person.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json<Record<string, unknown>>()).not.toHaveProperty('operator_return_url');
    expect(res.body).not.toContain('/kunden');
  });
});
