import { randomBytes, randomUUID } from 'node:crypto';
import { fastify } from 'fastify';
import { describe, expect, it } from 'vitest';
import { authPlugin, STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import { staffAdminRoutes } from '../../src/routes/staff-admin.js';
import { createStaffAccessStore } from '../../src/staff-access/session-store.js';
import { createKeyedThrottle } from '../../src/throttle.js';

// Personen und Geräte eines Restaurants gehören zu dem, was der Betreiber im Betrieb nicht anfasst (ADR 0075
// Punkt 3). Die Sperrliste nennt die Handlungen; solange nichts anderes entschieden ist, bleiben auch die beiden
// Listen für die Betreiber-Sitzung zu — die Personenliste trüge Namen der Beschäftigten und wer eine PIN hat.
// Ohne Datenbank: Die Abweisung kommt, bevor ein Handler liest.

const NOW = new Date('2026-12-14T09:00:00.000Z');
const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const RESTAURANT = '7e57e57e-0000-4000-8000-0000000000b1';

async function appWithOperatorSession() {
  const deps = {
    now: () => NOW,
    newId: () => randomUUID(),
    randomBytes: (size: number) => randomBytes(size),
  };
  const store = createStaffAccessStore(deps);
  const app = fastify();
  await app.register(authPlugin, { now: deps.now, resolveStaffAccess: store.resolve });
  await app.register(staffAdminRoutes, {
    deps,
    throttle: createKeyedThrottle({
      limit: 100,
      windowMs: 60_000,
      globalLimit: 1000,
      maxKeys: 100,
    }),
  });
  const ticket = store.issueTicket(
    { accountId: ACCOUNT, tenantId: RESTAURANT, credentialsMark: '2026-12-14 08:00:00.123456+00' },
    NOW,
  );
  const session = store.redeemTicket(ticket, NOW)?.session ?? '';
  return { app, cookie: `${STAFF_ACCESS_COOKIE_NAME}=${session}` };
}

describe('staff administration with an operator session', () => {
  it.each(['/users', '/devices'])('refuses to list %s', async (url) => {
    const { app, cookie } = await appWithOperatorSession();
    const response = await app.inject({ method: 'GET', url, headers: { cookie } });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'forbidden' });
    await app.close();
  });
});
