import { randomUUID } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedMenuTree,
  type DbClient,
} from '@fluvo/db/testing';
import { STAFF_ACCESS_NAME_HEADER } from '@fluvo/schemas';
import { seedSignedInSession, type SessionFixture } from '../helpers/auth-fixture.js';
import {
  buildAppWithOperatorAccess,
  eventsOf,
  eventsSince,
  openOperatorAccess,
  postAs,
  type OperatorAccessApp,
} from '../helpers/operator-access-fixture.js';
import { TUESDAY_NOON_BERLIN } from '../helpers/preview-fixture.js';

// Zwei Fenster, zwei Restaurants (ADR 0075, Nachtrag 2026-12-25; Regel 6): Ein Fenster nennt den Zugriff, den es
// anzeigt. Passt er nicht zur Sitzung des Browsers, wird weder im einen noch im anderen Restaurant etwas geschrieben
// oder gelesen. Der Name wählt nie ein Restaurant aus: Geschrieben wird allein dort, wohin die Sitzung gehört.
//
// Gegen echtes PostgreSQL; nachgelesen mit der Laufzeitrolle `fluvo_app` unter dem Tenant. Erfundene Testdaten.

describe('two windows of one browser, two restaurants', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let h: OperatorAccessApp;
  let a: SessionFixture;
  let b: SessionFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    h = buildAppWithOperatorAccess(TUESDAY_NOON_BERLIN);
    await h.app.ready();
    a = await seedSignedInSession(migrator, { role: 'owner', now: TUESDAY_NOON_BERLIN });
    b = await seedSignedInSession(migrator, { role: 'owner', now: TUESDAY_NOON_BERLIN });
    await seedMenuTree(migrator, a.tenantId);
    await seedMenuTree(migrator, b.tenantId);
  });

  afterAll(async () => {
    await h.app.close();
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const category = () => ({
    name: `Salate ${randomUUID().slice(0, 8)} (erfunden)`,
    idempotency_key: `window-${randomUUID()}`,
  });

  async function categoryNamesOf(tenantId: string): Promise<string[]> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ name: string }>(`select name from menu_categories`);
      return res.rows.map((row) => row.name);
    });
  }

  // Legt mit dem Cookie `cookie` eine Kategorie an und liefert, wo sie entstanden ist.
  async function create(
    cookie: string,
    name: string | undefined,
  ): Promise<{
    readonly res: LightMyRequestResponse;
    readonly inA: boolean;
    readonly inB: boolean;
  }> {
    const body = category();
    const [eventsA, eventsB] = [
      await eventsOf(reader, a.tenantId),
      await eventsOf(reader, b.tenantId),
    ];
    const res = await postAs(h, cookie, '/api/menu/categories', body, 'POST', name);
    const inA = (await categoryNamesOf(a.tenantId)).includes(body.name);
    const inB = (await categoryNamesOf(b.tenantId)).includes(body.name);
    // Ereignis und Zeile gehören zusammen: Wo keine Kategorie entstand, steht auch kein Ereignis.
    expect((await eventsSince(reader, a.tenantId, eventsA)).length > 0).toBe(inA);
    expect((await eventsSince(reader, b.tenantId, eventsB)).length > 0).toBe(inB);
    return { res, inA, inB };
  }

  it('saving in the window of A while the browser is in B writes neither in A nor in B', async () => {
    const inA = openOperatorAccess(h, a.tenantId);
    const inB = openOperatorAccess(h, b.tenantId, inA.accountId);
    const saved = await create(inB.cookie, inA.name);
    expect(saved.res.statusCode).toBe(412);
    expect(saved).toMatchObject({ inA: false, inB: false });

    // Gegenprobe: Das Fenster von B speichert, und zwar nur in B.
    const own = await create(inB.cookie, inB.name);
    expect(own.res.statusCode).toBe(201);
    expect(own).toMatchObject({ inA: false, inB: true });
  });

  it('never picks a restaurant by the name: the access of another account to B opens nothing there', async () => {
    const inA = openOperatorAccess(h, a.tenantId);
    const elsewhere = openOperatorAccess(h, b.tenantId);
    const saved = await create(inA.cookie, elsewhere.name);
    expect(saved.res.statusCode).toBe(412);
    expect(saved).toMatchObject({ inA: false, inB: false });
  });

  it('answers the window of A nothing about B', async () => {
    const inA = openOperatorAccess(h, a.tenantId);
    const inB = openOperatorAccess(h, b.tenantId, inA.accountId);
    for (const url of ['/api/session', '/api/orders?view=open', '/api/tenant-profile']) {
      const res = await h.app.inject({
        method: 'GET',
        url,
        headers: { cookie: inB.cookie, [STAFF_ACCESS_NAME_HEADER]: inA.name },
      });
      expect(res.statusCode, url).toBe(412);
      expect(res.body, url).not.toContain(b.tenantId);
    }
  });

  it('refuses the operator window once a person is signed in in the same browser', async () => {
    const inA = openOperatorAccess(h, a.tenantId);
    for (const person of [a, b]) {
      const saved = await create(person.cookie, inA.name);
      expect(saved.res.statusCode).toBe(412);
      expect(saved).toMatchObject({ inA: false, inB: false });
    }
  });

  it('refuses the window of a person once the operator is inside: it names no access', async () => {
    const inB = openOperatorAccess(h, b.tenantId);
    h.names.delete(inB.cookie);
    const saved = await create(inB.cookie, undefined);
    expect(saved.res.statusCode).toBe(428);
    expect(saved).toMatchObject({ inA: false, inB: false });

    for (const url of ['/api/orders?view=open', '/api/tenant-profile', '/api/menu']) {
      const read = await h.app.inject({ method: 'GET', url, headers: { cookie: inB.cookie } });
      expect(read.statusCode, url).toBe(428);
      expect(read.json(), url).toEqual({ error: 'staff_access_not_named' });
    }
  });

  it('tells a window that shows no access yet which one runs: the session is the only read without a name', async () => {
    const inB = openOperatorAccess(h, b.tenantId);
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/session',
      headers: { cookie: inB.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ access: 'operator', tenant_id: b.tenantId });
  });

  it('asks nothing of the app of a person', async () => {
    const saved = await create(a.cookie, undefined);
    expect(saved.res.statusCode).toBe(201);
    expect(saved).toMatchObject({ inA: true, inB: false });
  });
});
