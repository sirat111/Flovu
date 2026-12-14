import { openCallbackTicket } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { CallbackTicketListSchema } from '@fluvo/schemas';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  seedSignedInSession,
  unknownSessionCookie,
  type SessionFixture,
} from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';

// `GET /api/callback-tickets` und `POST /api/callback-tickets/:id/resolve` (ADR 0074): Annahme und Inhaber sehen und
// erledigen Rueckruf-Zettel. Restaurant nur aus der Sitzung; ein fremder, unbekannter oder ungueltiger Zettel antwortet
// gleich. Nummer, Name und Adresse stehen in der Antwort, nie im Log. Erfundene Daten.

const NOW = new Date('2026-10-06T10:00:00.000Z');
const LATER = new Date(NOW.getTime() + 5 * 60_000);
const PHONE = '+49 30 23125 781';
const NAME = 'Testkunde Zettelroute (erfunden)';
const STREET = 'Rueckrufgasse (erfunden)';
const LIST_URL = '/api/callback-tickets';
const resolveUrl = (id: string) => `${LIST_URL}/${id}/resolve`;

describe('callback ticket routes', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function ticketOf(tenantId: string): Promise<string> {
    const opened = await withTenant(tenantId, (tx) =>
      openCallbackTicket(
        tx,
        {
          conversation_ref: randomUUID(),
          reason: 'allergy',
          callback_phone: PHONE,
          draft: { contact_name: NAME, delivery_address: { street: STREET } },
        },
        { now: () => NOW, newId: randomUUID },
      ),
    );
    if (!opened.ok) throw new Error('Testaufbau: Zettel abgelehnt');
    return opened.ticket_id;
  }

  async function withApp<T>(
    run: (app: FastifyInstance) => Promise<T>,
    options: Partial<Parameters<typeof buildApp>[0]> = {},
  ): Promise<T> {
    const app = buildApp({ deps: movableClock(LATER).deps, ...options });
    try {
      return await run(app);
    } finally {
      await app.close();
    }
  }

  const list = (app: FastifyInstance, cookie?: string) =>
    app.inject({ method: 'GET', url: LIST_URL, ...(cookie ? { headers: { cookie } } : {}) });
  const resolve = (app: FastifyInstance, id: string, cookie?: string, payload: object = {}) =>
    app.inject({
      method: 'POST',
      url: resolveUrl(id),
      payload,
      ...(cookie ? { headers: { cookie } } : {}),
    });
  const signedIn = (role: 'annahme' | 'owner'): Promise<SessionFixture> =>
    seedSignedInSession(migrator, { role, now: NOW });

  it.each([
    ['no cookie', undefined],
    ['an unknown session', unknownSessionCookie()],
  ])('both routes answer 401 with %s', async (_label, cookie) => {
    const session = await signedIn('annahme');
    const id = await ticketOf(session.tenantId);
    await withApp(async (app) => {
      for (const answer of [await list(app, cookie), await resolve(app, id, cookie)]) {
        expect(answer.statusCode).toBe(401);
        expect(answer.body).not.toContain(PHONE);
      }
    });
  });

  it.each(['annahme', 'owner'] as const)('the %s sees a ticket and resolves it', async (role) => {
    const session = await signedIn(role);
    const id = await ticketOf(session.tenantId);
    await withApp(async (app) => {
      const before = await list(app, session.cookie);
      expect(before.statusCode).toBe(200);
      expect(CallbackTicketListSchema.parse(before.json())).toMatchObject({
        open: [{ ticket_id: id, reason: 'allergy', callback_phone: PHONE, resolved_at: null }],
        resolved: [],
        checked_at: LATER.toISOString(),
      });

      const first = await resolve(app, id, session.cookie);
      expect([first.statusCode, first.json()]).toEqual([200, { ok: true, changed: true }]);
      const again = await resolve(app, id, session.cookie);
      expect([again.statusCode, again.json()]).toEqual([200, { ok: true, changed: false }]);

      const after = CallbackTicketListSchema.parse((await list(app, session.cookie)).json());
      expect(after).toMatchObject({
        open: [],
        resolved: [{ ticket_id: id, resolved_at: LATER.toISOString() }],
      });
    });
  });

  it('A neither sees nor resolves the ticket of B; foreign, unknown and invalid answer alike', async () => {
    const a = await signedIn('owner');
    const b = await signedIn('owner');
    const ofB = await ticketOf(b.tenantId);
    await withApp(async (app) => {
      expect((await list(app, a.cookie)).json()).toMatchObject({ open: [], resolved: [] });
      for (const id of [ofB, randomUUID(), 'keine-kennung']) {
        const answer = await resolve(app, id, a.cookie);
        expect([answer.statusCode, answer.json()]).toEqual([404, { error: 'not_found' }]);
      }
      expect((await list(app, b.cookie)).json()).toMatchObject({ open: [{ ticket_id: ofB }] });
    });
  });

  it('takes nothing from the body, least of all who resolves it or for whom', async () => {
    const session = await signedIn('annahme');
    const id = await ticketOf(session.tenantId);
    await withApp(async (app) => {
      for (const extra of [{ actor: 'system' }, { tenant_id: randomUUID() }]) {
        expect((await resolve(app, id, session.cookie, extra)).statusCode).toBe(400);
      }
      expect((await list(app, session.cookie)).json()).toMatchObject({ open: [{ ticket_id: id }] });
    });
  });

  it('reading counts into the read budget of the device', async () => {
    const session = await signedIn('annahme');
    const limit = { limit: 1, windowMs: 60_000, maxKeys: 10, globalLimit: 100 };
    await withApp(
      async (app) => {
        expect((await list(app, session.cookie)).statusCode).toBe(200);
        expect((await list(app, session.cookie)).statusCode).toBe(429);
      },
      { orderReadThrottle: limit },
    );
  });

  it('writes neither number nor name nor street into the log', async () => {
    const session = await signedIn('annahme');
    const id = await ticketOf(session.tenantId);
    const written: string[] = [];
    await withApp(
      async (app) => {
        await list(app, session.cookie);
        await resolve(app, id, session.cookie);
      },
      { log: { level: 'info', stream: { write: (line) => void written.push(line) } } },
    );
    const lines = written.join('\n');
    expect(written.length).toBeGreaterThan(0);
    for (const secret of [PHONE, '23125 781', '3023125781', NAME, STREET]) {
      expect(lines).not.toContain(secret);
    }
  });
});
