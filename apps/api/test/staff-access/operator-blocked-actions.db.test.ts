import { randomUUID } from 'node:crypto';
import { fastify, type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openCallbackTicket } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  freshToken,
  runAsTenant,
  seedDevice,
  seedMenuTree,
  seedOrderableItem,
  seedUser,
  sha256Hex,
  type DbClient,
} from '@fluvo/db/testing';
import type { ErrorReport } from '@fluvo/schemas';
import { authPlugin } from '../../src/plugins/auth.js';
import { settlementRoutes } from '../../src/routes/settlements.js';
import { shiftRoutes } from '../../src/routes/shifts.js';
import { seedSignedInSession, type SessionFixture } from '../helpers/auth-fixture.js';
import { seedOfferFixture } from '../helpers/offer-fixture.js';
import {
  buildAppWithOperatorAccess,
  eventsOf,
  eventsSince,
  openOperatorAccess,
  postAs,
  rowCountOf,
  type CountedTable,
  type OperatorAccess,
  type OperatorAccessApp,
} from '../helpers/operator-access-fixture.js';

// Was der Betreiber im Betrieb eines Restaurants trotz „wie der Inhaber“ nicht darf (ADR 0075 Punkt 3, Sperrliste):
// Personen, PINs und Geräte; Löschläufe und Fristen; Kassen- und Abrechnungshandlungen. Dazu gesperrt: Kundensuche,
// Rückruf-Zettel, Fehler-Meldeweg der Tablets, die Feiertage der Angebote und jede Route, über die für den Betreiber
// nichts entschieden ist. Durchsetzung am Server: Jede dieser
// Routen antwortet der Zugriffs-Sitzung 403, und in `order_events` und der betroffenen Tabelle steht danach nichts
// Neues. Je Handlung ein Test mit einem Body, den die Route einer Inhaberin abnähme.
//
// Gegen echtes PostgreSQL; nachgelesen mit der Laufzeitrolle `fluvo_app` unter dem Tenant, gesät als Eigentümer.
// Erfundene, erkennbar unechte Testdaten.

const NOW = new Date('2026-10-06T10:00:00.000Z');
const FORBIDDEN = { error: 'forbidden' };
const CUSTOMER_PHONE = '+49 30 23125 477';
const CUSTOMER_NAME = 'Testkunde Sperrliste (erfunden)';

interface Restaurant {
  readonly owner: SessionFixture;
  readonly tenantId: string;
  readonly personId: string;
  readonly deviceId: string;
  readonly orderId: string;
}

describe('blocked actions for the operator in a restaurant', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let h: OperatorAccessApp;
  const reports: ErrorReport[] = [];

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    h = buildAppWithOperatorAccess(NOW, {
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
    });
    await h.app.ready();
  });

  afterAll(async () => {
    await h.app.close();
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  // Ein Restaurant mit Inhaberin, einer Person der Annahme mit PIN, einem Tablet und einer Bestellung mit Kundendaten.
  async function restaurant(): Promise<Restaurant> {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const personId = await seedUser(migrator, owner.tenantId, {
      role: 'annahme',
      pinHash: 'erfundener-pin-hash',
      displayName: 'Person Sperrliste (erfunden)',
    });
    const deviceId = await seedDevice(migrator, owner.tenantId, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
      revokedAt: null,
    });
    const tree = await seedMenuTree(migrator, owner.tenantId);
    const item = await seedOrderableItem(migrator, owner.tenantId, tree.categoryId, {
      priceCents: 1500,
    });
    const created = await postAs(h, owner.cookie, '/api/orders', {
      order_type: 'takeaway',
      idempotency_key: `blocked-seed-${randomUUID()}`,
      items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
      contact_name: CUSTOMER_NAME,
      contact_phone: CUSTOMER_PHONE,
    });
    if (created.statusCode !== 201) throw new Error(`test setup: order (${created.statusCode})`);
    const orderId: unknown = Reflect.get(created.json(), 'order_id');
    if (typeof orderId !== 'string') throw new Error('test setup: no order id');
    return { owner, tenantId: owner.tenantId, personId, deviceId, orderId };
  }

  // Schickt die Anfrage als Betreiber und prüft: 403 ohne Details, kein neues Ereignis, Tabelle unverändert.
  async function expectRefused(
    access: OperatorAccess,
    url: string,
    payload: Record<string, unknown>,
    table: CountedTable | null,
    method: 'POST' | 'PUT' = 'POST',
  ): Promise<void> {
    const events = await eventsOf(reader, access.tenantId);
    const rows = table === null ? null : await rowCountOf(reader, access.tenantId, table);
    const res = await postAs(h, access.cookie, url, payload, method);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual(FORBIDDEN);
    expect(await eventsSince(reader, access.tenantId, events)).toEqual([]);
    if (table !== null) expect(await rowCountOf(reader, access.tenantId, table)).toBe(rows);
  }

  async function userRow(tenantId: string, userId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ pin_hash: string | null; active: boolean }>(
        `select pin_hash, active from users where id = $1`,
        [userId],
      );
      return res.rows[0];
    });
  }

  describe('people, PINs and devices', () => {
    it('setting a PIN', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      const before = await userRow(r.tenantId, r.personId);
      await expectRefused(access, `/api/users/${r.personId}/pin`, { pin: '4826' }, 'users');
      expect(await userRow(r.tenantId, r.personId)).toEqual(before);
    });

    it('creating a person', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      await expectRefused(
        access,
        '/api/users',
        { idempotency_key: randomUUID(), displayName: 'Neue Person Sperrliste (erfunden)' },
        'users',
      );
    });

    it('deactivating a person', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      await expectRefused(access, `/api/users/${r.personId}/deactivate`, {}, 'users');
      expect((await userRow(r.tenantId, r.personId))?.active).toBe(true);
    });

    it('registering a device', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      await expectRefused(
        access,
        '/api/devices',
        {
          idempotency_key: randomUUID(),
          kind: 'annahme_tablet',
          label: 'Tablet Sperrliste (erfunden)',
        },
        'devices',
      );
    });

    it('revoking a device', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      await expectRefused(access, `/api/devices/${r.deviceId}/revoke`, {}, 'devices');
      const revokedAt = await runAsTenant(migrator, r.tenantId, async () => {
        const res = await migrator.query<{ revoked_at: Date | null }>(
          `select revoked_at from devices where id = $1`,
          [r.deviceId],
        );
        return res.rows[0]?.revoked_at;
      });
      expect(revokedAt).toBeNull();
    });
  });

  describe('erasure and retention', () => {
    it('erasing customer data', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      await expectRefused(
        access,
        '/api/privacy/erase',
        { scope: 'order', order_id: r.orderId },
        null,
      );
      const contact = await runAsTenant(migrator, r.tenantId, async () => {
        const res = await migrator.query<{ contact_name: string | null }>(
          `select contact_name from order_customer_details where order_id = $1`,
          [r.orderId],
        );
        return res.rows[0]?.contact_name;
      });
      expect(contact).toBe(CUSTOMER_NAME);
    });

    it('searching customer data for an access request', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      await expectRefused(access, '/api/privacy/search', { phone: CUSTOMER_PHONE }, null);
    });

    it('changing the retention periods', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      const retention = () =>
        runAsTenant(migrator, r.tenantId, async () => {
          const res = await migrator.query<{ entry: number; data: number }>(
            `select customer_entry_retention_months as entry,
                    order_customer_data_retention_months as data
               from tenants where id = $1`,
            [r.tenantId],
          );
          return res.rows[0];
        });
      const before = await retention();
      await expectRefused(
        access,
        '/api/owner/retention',
        { customer_entry_months: 3, order_customer_data_months: 3 },
        null,
        'PUT',
      );
      expect(await retention()).toEqual(before);
    });
  });

  describe('cash and closing', () => {
    it('closing the business day', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      await expectRefused(
        access,
        '/api/business-days/close',
        { business_date: '2026-10-06' },
        'business_day_closings',
      );
    });

    // Seine Sitzung traegt im Betrieb die Rolle „Inhaber“ (ADR 0082 Punkt 4): Die Route weist ihn trotzdem ab.
    it('reopening the business day', async () => {
      const r = await restaurant();
      // Der Abschluss unmittelbar als Zeile: Die offene Bestellung des Restaurants liesse den Befehl nicht zu.
      const closingId = randomUUID();
      await runAsTenant(migrator, r.tenantId, () =>
        migrator.query(
          `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
           values ($1, $2, '2026-10-06'::date, $3, $4)`,
          [closingId, r.tenantId, r.owner.userId, NOW],
        ),
      );
      const access = openOperatorAccess(h, r.tenantId);
      await expectRefused(
        access,
        '/api/business-days/reopen',
        { closing_id: closingId, reason: 'closed_by_mistake' },
        'business_day_reopenings',
      );
    });
  });

  describe('other blocked routes', () => {
    it('searching a remembered customer', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      await expectRefused(access, '/api/customers/search', { phone: CUSTOMER_PHONE }, 'customers');
    });

    it('resolving a callback ticket', async () => {
      const r = await restaurant();
      const opened = await withTenant(r.tenantId, (tx) =>
        openCallbackTicket(
          tx,
          {
            conversation_ref: randomUUID(),
            reason: 'allergy',
            callback_phone: CUSTOMER_PHONE,
            draft: { contact_name: CUSTOMER_NAME },
          },
          { now: () => NOW, newId: randomUUID },
        ),
      );
      if (!opened.ok) throw new Error('test setup: ticket refused');
      const access = openOperatorAccess(h, r.tenantId);
      await expectRefused(
        access,
        `/api/callback-tickets/${opened.ticket_id}/resolve`,
        {},
        'callback_tickets',
      );
      const resolvedAt = await runAsTenant(migrator, r.tenantId, async () => {
        const res = await migrator.query<{ resolved_at: Date | null }>(
          `select resolved_at from callback_tickets where id = $1`,
          [opened.ticket_id],
        );
        return res.rows[0]?.resolved_at;
      });
      expect(resolvedAt).toBeNull();
    });

    it('reporting a client error', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      const reported = reports.length;
      await expectRefused(
        access,
        '/api/client-errors',
        { reports: [{ kind: 'client.unexpected', count: 1 }] },
        null,
      );
      expect(reports).toHaveLength(reported);
    });

    it('entering a holiday for the offers', async () => {
      const f = await seedOfferFixture(migrator, 'Sperrliste Feiertag', NOW);
      const access = openOperatorAccess(h, f.tenantId);
      await expectRefused(
        access,
        '/api/offer-holidays',
        {
          holiday_date: '2026-12-25',
          label: 'Feiertag Sperrliste (erfunden)',
          idempotency_key: `holiday-${randomUUID()}`,
        },
        'offer_holidays',
      );
    });

    it('removing a holiday for the offers', async () => {
      const f = await seedOfferFixture(migrator, 'Sperrliste Feiertag weg', NOW);
      const added = await postAs(h, f.owner.cookie, '/api/offer-holidays', {
        holiday_date: '2026-12-26',
        label: 'Zweiter Feiertag Sperrliste (erfunden)',
        idempotency_key: `holiday-${randomUUID()}`,
      });
      expect(added.statusCode).toBe(201);
      const holidayId: unknown = Reflect.get(added.json(), 'holidayId');
      if (typeof holidayId !== 'string') throw new Error('test setup: no holiday id');
      const access = openOperatorAccess(h, f.tenantId);
      await expectRefused(access, `/api/offer-holidays/${holidayId}/archive`, {}, 'offer_holidays');
      const archived = await runAsTenant(migrator, f.tenantId, async () => {
        const res = await migrator.query<{ archived: boolean }>(
          `select archived_at is not null as archived from offer_holidays where id = $1`,
          [holidayId],
        );
        return res.rows[0]?.archived;
      });
      expect(archived).toBe(false);
    });
  });

  // Über diese Routen ist für den Betreiber nichts entschieden; sie bleiben nach dem Standard „abgewiesen“ zu.
  describe('routes without a decision for the operator', () => {
    it('switching the phone AI intake', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      const switchState = () =>
        runAsTenant(migrator, r.tenantId, async () => {
          const res = await migrator.query<{ enabled: boolean }>(
            `select enabled from voice_intake_settings`,
          );
          return res.rows;
        });
      const before = await switchState();
      await expectRefused(access, '/api/ai-intake', { enabled: true }, null, 'PUT');
      expect(await switchState()).toEqual(before);
    });

    it('setting the transfer phone', async () => {
      const r = await restaurant();
      const phones = () =>
        runAsTenant(migrator, r.tenantId, async () => {
          const res = await migrator.query<{ transfer_phone: string | null }>(
            `select transfer_phone from tenants where id = $1`,
            [r.tenantId],
          );
          return res.rows[0]?.transfer_phone;
        });
      await runAsTenant(migrator, r.tenantId, () =>
        migrator.query(`update tenants set phone = $1 where id = $2`, [
          '+49 30 23125 800',
          r.tenantId,
        ]),
      );
      const access = openOperatorAccess(h, r.tenantId);
      await expectRefused(
        access,
        '/api/owner/transfer-phone',
        { transfer_phone: '+493023125801' },
        null,
        'PUT',
      );
      expect(await phones()).toBeNull();
    });

    it('changing the bounds for a large order on the phone', async () => {
      const r = await restaurant();
      const bounds = () =>
        runAsTenant(migrator, r.tenantId, async () => {
          const res = await migrator.query(
            `select large_order_threshold_items, large_order_lead_hours from tenants where id = $1`,
            [r.tenantId],
          );
          return res.rows;
        });
      const before = await bounds();
      const access = openOperatorAccess(h, r.tenantId);
      await expectRefused(
        access,
        '/api/owner/large-order',
        { threshold_items: 1, lead_hours: 1 },
        null,
        'PUT',
      );
      expect(await bounds()).toEqual(before);
    });

    it('changing the limits for orders from the website', async () => {
      const r = await restaurant();
      const limits = () =>
        runAsTenant(migrator, r.tenantId, async () => {
          const res = await migrator.query(
            `select website_max_total_cents, website_max_open_per_guest, website_max_waiting
               from tenants where id = $1`,
            [r.tenantId],
          );
          return res.rows;
        });
      const before = await limits();
      const access = openOperatorAccess(h, r.tenantId);
      await expectRefused(
        access,
        '/api/owner/website-limits',
        { max_total_cents: 1, max_open_per_phone: 1, max_waiting: 1 },
        null,
        'PUT',
      );
      expect(await limits()).toEqual(before);
    });
  });

  // Einladungen sind kein Weg hinter der Sitzung: Sie verlangen den Betreiber-Schlüssel. Das Zugriffs-Cookie ersetzt
  // ihn nicht.
  it('the access cookie opens no invitation', async () => {
    const r = await restaurant();
    const access = openOperatorAccess(h, r.tenantId);
    const users = await rowCountOf(reader, r.tenantId, 'users');
    const invitations = await rowCountOf(reader, r.tenantId, 'invitations');
    const events = await eventsOf(reader, r.tenantId);
    const res = await postAs(h, access.cookie, '/api/invitations', {
      tenant_id: r.tenantId,
      purpose: 'staff',
      display_name: 'Eingeladen Sperrliste (erfunden)',
      email: 'sperrliste@example.invalid',
    });
    expect(res.statusCode).toBe(401);
    expect(await rowCountOf(reader, r.tenantId, 'users')).toBe(users);
    expect(await rowCountOf(reader, r.tenantId, 'invitations')).toBe(invitations);
    expect(await eventsSince(reader, r.tenantId, events)).toEqual([]);
  });
});

// Schicht- und Abrechnungs-Routen sind stillgelegt (ADR 0033) und in `buildApp` nicht registriert. Kommen sie zurück,
// bleiben sie für den Betreiber gesperrt: geprüft an einer kleinen App mit dem echten Sitzungs-Hook.
describe('dormant cash routes for the operator', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let h: OperatorAccessApp;
  let app: FastifyInstance;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    // Nur für den Speicher und die Uhr; die Routen hängen an der eigenen kleinen App.
    h = buildAppWithOperatorAccess(NOW);
    app = fastify();
    await app.register(authPlugin, {
      now: h.deps.now,
      resolveStaffAccess: (session: string, at: Date) => h.store.resolve(session, at),
    });
    await app.register(
      async (api) => {
        await api.register(shiftRoutes, { deps: h.deps });
        await api.register(settlementRoutes, { deps: h.deps });
      },
      { prefix: '/api' },
    );
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await h.app.close();
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function refusedOnDormant(
    url: string,
    payload: Record<string, unknown>,
    table: CountedTable,
  ): Promise<void> {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const access = openOperatorAccess(h, owner.tenantId);
    const events = await eventsOf(reader, owner.tenantId);
    const rows = await rowCountOf(reader, owner.tenantId, table);
    const res = await app.inject({
      method: 'POST',
      url,
      headers: { cookie: access.cookie },
      payload,
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual(FORBIDDEN);
    expect(await eventsSince(reader, owner.tenantId, events)).toEqual([]);
    expect(await rowCountOf(reader, owner.tenantId, table)).toBe(rows);
  }

  it('beginning a shift', async () => {
    await refusedOnDormant('/api/shifts', {}, 'staff_shifts');
  });

  it('settling a shift', async () => {
    await refusedOnDormant(
      `/api/shifts/${randomUUID()}/settle`,
      { idempotency_key: randomUUID(), cash_counted_cents: 0 },
      'staff_shifts',
    );
  });

  it('confirming a settlement', async () => {
    await refusedOnDormant(
      `/api/settlements/${randomUUID()}/confirm`,
      { idempotency_key: randomUUID() },
      'cash_settlement_confirmations',
    );
  });
});
