import { randomBytes, randomUUID } from 'node:crypto';
import { fastify } from 'fastify';
import { describe, expect, it } from 'vitest';
import { authPlugin, STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import { staffAdminRoutes } from '../../src/routes/staff-admin.js';
import { createStaffAccessStore } from '../../src/staff-access/session-store.js';
import { createKeyedThrottle } from '../../src/throttle.js';
import { accessNameHeader } from '../helpers/staff-access-name.js';
import { redeemTicket } from '../helpers/staff-access-redeem.js';

// Personen, Geräte und PINs eines Restaurants fasst der Betreiber im Betrieb nicht an (ADR 0075 Punkt 3, Sperrliste).
// Lesen darf er die Personen- und die Geräteliste wie der Inhaber; das zeigt der Datenbank-Test
// `test/operator/customer-access-owner-reads.db.test.ts`. Hier ohne Datenbank: Jeder ändernde Weg weist die
// Betreiber-Sitzung ab, bevor ein Handler liest, und verbraucht dabei kein Budget der Drossel des Restaurants.

const NOW = new Date('2026-12-14T09:00:00.000Z');
const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const RESTAURANT = '7e57e57e-0000-4000-8000-0000000000b1';
const PERSON = '7e57e57e-0000-4000-8000-0000000000c1';
const DEVICE = '7e57e57e-0000-4000-8000-0000000000d1';

const WRITES: readonly (readonly [string, Record<string, unknown>])[] = [
  ['/users', { displayName: 'Testperson (erfunden)', idempotency_key: randomUUID() }],
  [`/users/${PERSON}/pin`, { pin: '2468' }],
  [`/users/${PERSON}/deactivate`, {}],
  [`/devices/${DEVICE}/revoke`, {}],
  [
    '/devices',
    { idempotency_key: randomUUID(), kind: 'annahme_tablet', label: 'Tablet (erfunden)' },
  ],
];

// `liftHookLock`: Jede Route bekommt eine Befugnis (`operatorAccess`) mit, als hätte eine spätere Freischaltung des
// Schreibens den Riegel „nur lesen“ des Sitzungs-Hooks für sie aufgehoben. Dazu eine Probe-Route ohne eigene Sperre.
async function appWithOperatorSession({ liftHookLock = false } = {}) {
  const deps = {
    now: () => NOW,
    newId: () => randomUUID(),
    randomBytes: (size: number) => randomBytes(size),
  };
  const store = createStaffAccessStore(deps);
  const app = fastify();
  await app.register(authPlugin, { now: deps.now, resolveStaffAccess: store.resolve });
  if (liftHookLock) {
    app.addHook('onRoute', (route) => {
      route.config = { ...route.config, operatorAccess: 'orders' };
    });
    app.post('/probe', { preHandler: [app.requireSession] }, async () => ({ reached: true }));
  }
  await app.register(staffAdminRoutes, {
    deps,
    // Ein Budget von einer Anfrage: Verbrauchte eine Abweisung es, käme die zweite als 429 zurück.
    throttle: createKeyedThrottle({ limit: 1, windowMs: 60_000, globalLimit: 1, maxKeys: 100 }),
  });
  const ticket = store.issueTicket(
    { accountId: ACCOUNT, tenantId: RESTAURANT, credentialsMark: '2026-12-14 08:00:00.123456+00' },
    NOW,
  );
  const session = redeemTicket(store, ticket, NOW)?.session ?? '';
  return {
    app,
    headers: {
      cookie: `${STAFF_ACCESS_COOKIE_NAME}=${session}`,
      ...accessNameHeader(RESTAURANT, NOW),
    },
  };
}

describe('staff administration with an operator session', () => {
  it.each(WRITES)('refuses POST %s', async (url, payload) => {
    const { app, headers } = await appWithOperatorSession();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await app.inject({ method: 'POST', url, headers, payload });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: 'forbidden' });
    }
    await app.close();
  });
});

// Die Wege selbst sperren den Betreiber ein zweites Mal (`requireStaffToChange`), damit eine spätere Freischaltung des
// Schreibens im Sitzungs-Hook Personen, PINs und Geräte nicht mitöffnet.
describe('staff administration with an operator session if the session hook let writes through', () => {
  it('lets the probe route write, so the hook lock is lifted here', async () => {
    const { app, headers } = await appWithOperatorSession({ liftHookLock: true });
    const response = await app.inject({ method: 'POST', url: '/probe', headers });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ reached: true });
    await app.close();
  });

  it.each(WRITES)('still refuses POST %s', async (url, payload) => {
    const { app, headers } = await appWithOperatorSession({ liftHookLock: true });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await app.inject({ method: 'POST', url, headers, payload });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: 'forbidden' });
    }
    await app.close();
  });
});
