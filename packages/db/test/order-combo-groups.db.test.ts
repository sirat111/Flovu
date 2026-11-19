import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedComboOffer, seedDailyPriceOffer } from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Kombi-Gruppe am Beleg (ADR 0065, Nachtrag 2026-11-19, Abschnitt „Beleg"): Je Fassung haelt eine Gruppe Angebots-ID,
// eingefrorenen Namen, Kombipreis und die Summe der Kartenpreise ihrer Zeilen. Jede Zeile der Gruppe ist eine eigene
// Position mit Menge 1, Kartenpreis und ihrem Anteil am Kombipreis; Angebots-ID und Name stehen nur an der Gruppe. Der
// Tagespreis auf einer Zeile bleibt streng unter dem Kartenpreis. Geschrieben wird als Laufzeitrolle, die Gruppe und
// Zeile nur anlegen, nie aendern oder loeschen darf (Regel 7, ADR 0022 Punkt 1). Erfundene Testdaten.

interface GroupFields {
  readonly orderId?: string;
  readonly revision?: number;
  readonly groupNo: number;
  readonly offerId?: string;
  readonly offerName?: string;
  readonly comboPriceCents?: number;
  readonly listPriceSumCents?: number;
}

interface LineFields {
  readonly orderId?: string;
  readonly revision?: number;
  readonly comboGroupNo: number | null;
  readonly quantity?: number;
  readonly unitPriceCents?: number;
  readonly listPriceCents?: number | null;
  readonly offerId?: string | null;
  readonly offerName?: string | null;
}

const COMBO_NAME = 'Pizza-Kombi (erfunden)';

describe('order_combo_groups and combo lines on order_items', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let orderId: string;
  let otherOrderId: string;
  let comboOfferId: string;
  let dailyOfferId: string;
  let nextGroupNo = 1;
  let nextPosition = 1;

  async function seedOrder(id: string): Promise<void> {
    await runAsTenant(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', 'received', 2, '2026-10-06', 'manual', 2800, 2800, now())`,
        [id, tenant.id, `kombi-${randomUUID()}`],
      ),
    );
  }

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Kombizeile (erfunden)' });
    comboOfferId = await seedComboOffer(migrator, tenant.id, {
      name: COMBO_NAME,
      priceCents: 2800,
    });
    dailyOfferId = await seedDailyPriceOffer(migrator, tenant.id, { name: 'Pizzatag (erfunden)' });
    orderId = randomUUID();
    otherOrderId = randomUUID();
    await seedOrder(orderId);
    await seedOrder(otherOrderId);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  function freshGroupNo(): number {
    const groupNo = nextGroupNo;
    nextGroupNo += 1;
    return groupNo;
  }

  function insertGroup(fields: GroupFields) {
    return runAsTenant(app, tenant.id, () =>
      app.query<{ id: string }>(
        `insert into order_combo_groups
           (tenant_id, order_id, revision, group_no, offer_id, offer_name_snapshot,
            combo_price_cents, list_price_sum_cents)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         returning id`,
        [
          tenant.id,
          fields.orderId ?? orderId,
          fields.revision ?? 1,
          fields.groupNo,
          fields.offerId ?? comboOfferId,
          fields.offerName ?? COMBO_NAME,
          fields.comboPriceCents ?? 2800,
          fields.listPriceSumCents ?? 3300,
        ],
      ),
    );
  }

  async function group(fields: Partial<GroupFields> = {}): Promise<number> {
    const groupNo = fields.groupNo ?? freshGroupNo();
    await insertGroup({ ...fields, groupNo });
    return groupNo;
  }

  // Jede Zeile bekommt eine eigene Positionsnummer, damit sich die Faelle nicht ueber die Eindeutigkeit stoeren.
  function insertLine(fields: LineFields) {
    const position = nextPosition;
    nextPosition += 1;
    const quantity = fields.quantity ?? 1;
    const unit = fields.unitPriceCents ?? 1300;
    return runAsTenant(app, tenant.id, () =>
      app.query<{ id: string }>(
        `insert into order_items
           (tenant_id, order_id, revision, position_no, item_name_snapshot, quantity, unit_price_cents,
            tax_rate, line_total_cents, offer_id, offer_name_snapshot, list_price_cents, combo_group_no)
         values ($1, $2, $3, $4, 'Pizza Nr. 12 (erfunden)', $5, $6, 'standard', $7, $8, $9, $10, $11)
         returning id`,
        [
          tenant.id,
          fields.orderId ?? orderId,
          fields.revision ?? 1,
          position,
          quantity,
          unit,
          unit * quantity,
          fields.offerId ?? null,
          fields.offerName ?? null,
          fields.listPriceCents === undefined ? 1500 : fields.listPriceCents,
          fields.comboGroupNo,
        ],
      ),
    );
  }

  describe('combo group', () => {
    it('stores a group with frozen name, offer, combo price and sum of menu prices', async () => {
      const groupNo = freshGroupNo();
      const res = await insertGroup({ groupNo });
      const stored = await runAsTenant(app, tenant.id, () =>
        app.query(
          `select order_id, revision, group_no, offer_id, offer_name_snapshot, combo_price_cents,
                  list_price_sum_cents
             from order_combo_groups where id = $1`,
          [res.rows[0]?.id],
        ),
      );
      expect(stored.rows).toEqual([
        {
          order_id: orderId,
          revision: 1,
          group_no: groupNo,
          offer_id: comboOfferId,
          offer_name_snapshot: COMBO_NAME,
          combo_price_cents: 2800,
          list_price_sum_cents: 3300,
        },
      ]);
    });

    it.each([0, -100])('rejects a combo price of %i (23514)', async (comboPriceCents) => {
      await expect(insertGroup({ groupNo: freshGroupNo(), comboPriceCents })).rejects.toMatchObject(
        {
          code: '23514',
          constraint: 'order_combo_groups_combo_price_cents_ck',
        },
      );
    });

    it.each<[string, number]>([
      ['equal to', 3300],
      ['above', 3400],
    ])('rejects a combo price %s the sum of menu prices (23514)', async (_case, price) => {
      await expect(
        insertGroup({ groupNo: freshGroupNo(), comboPriceCents: price }),
      ).rejects.toMatchObject({
        code: '23514',
        constraint: 'order_combo_groups_combo_below_list_ck',
      });
    });

    it.each(['', '   '])('rejects a blank combo name %j (23514)', async (offerName) => {
      await expect(insertGroup({ groupNo: freshGroupNo(), offerName })).rejects.toMatchObject({
        code: '23514',
        constraint: 'order_combo_groups_offer_name_ck',
      });
    });

    it.each([0, -1])('rejects the group number %i (23514)', async (groupNo) => {
      await expect(insertGroup({ groupNo })).rejects.toMatchObject({
        code: '23514',
        constraint: 'order_combo_groups_group_no_ck',
      });
    });

    it('rejects the same group number twice in one revision (23505)', async () => {
      const groupNo = await group();
      await expect(insertGroup({ groupNo })).rejects.toMatchObject({
        code: '23505',
        constraint: 'order_combo_groups_tenant_order_revision_group_uq',
      });
    });

    it('allows the same group number in the next revision and in another order', async () => {
      const groupNo = await group();
      await expect(insertGroup({ groupNo, revision: 2 })).resolves.toBeDefined();
      await expect(insertGroup({ groupNo, orderId: otherOrderId })).resolves.toBeDefined();
    });

    it('rejects a daily-price offer as the offer of a group (23503)', async () => {
      await expect(
        insertGroup({ groupNo: freshGroupNo(), offerId: dailyOfferId }),
      ).rejects.toMatchObject({ code: '23503', constraint: 'order_combo_groups_tenant_offer_fk' });
    });

    it('rejects an unknown offer (23503)', async () => {
      await expect(
        insertGroup({ groupNo: freshGroupNo(), offerId: randomUUID() }),
      ).rejects.toMatchObject({ code: '23503', constraint: 'order_combo_groups_tenant_offer_fk' });
    });

    it('rejects an unknown order (23503)', async () => {
      await expect(
        insertGroup({ groupNo: freshGroupNo(), orderId: randomUUID() }),
      ).rejects.toMatchObject({ code: '23503', constraint: 'order_combo_groups_tenant_order_fk' });
    });

    // Regel 7: Eine Gruppe ist Beleg. Was spaeter mit der Kombi geschieht, erreicht sie nie, und die Laufzeitrolle
    // aendert oder loescht sie nicht.
    it.each([
      ['offer_name_snapshot', `'Andere Kombi (erfunden)'`],
      ['combo_price_cents', '2500'],
      ['list_price_sum_cents', '4000'],
      ['group_no', '99'],
      ['revision', '3'],
      ['offer_id', 'offer_id'],
    ])('lets fluvo_app not change %s of a stored group (42501)', async (column, value) => {
      const groupNo = await group();
      await expect(
        // Spalte und Wert aus einer festen Testliste, kein Nutzer-Input.
        runAsTenant(app, tenant.id, () =>
          app.query(
            `update order_combo_groups set ${column} = ${value}
              where order_id = $1 and revision = 1 and group_no = $2`,
            [orderId, groupNo],
          ),
        ),
      ).rejects.toMatchObject({ code: '42501' });
    });

    it('lets fluvo_app not delete a stored group (42501)', async () => {
      const groupNo = await group();
      await expect(
        runAsTenant(app, tenant.id, () =>
          app.query(
            `delete from order_combo_groups where order_id = $1 and revision = 1 and group_no = $2`,
            [orderId, groupNo],
          ),
        ),
      ).rejects.toMatchObject({ code: '42501' });
    });

    it('keeps a stored group word for word after the combo is renamed, repriced and archived', async () => {
      const changing = await seedComboOffer(migrator, tenant.id, {
        name: 'Montagskombi (erfunden)',
        priceCents: 2800,
      });
      const groupNo = await group({ offerId: changing, offerName: 'Montagskombi (erfunden)' });
      const read = () =>
        runAsTenant(app, tenant.id, () =>
          app.query(
            `select offer_id, offer_name_snapshot, combo_price_cents, list_price_sum_cents
               from order_combo_groups where order_id = $1 and revision = 1 and group_no = $2`,
            [orderId, groupNo],
          ),
        );
      const before = (await read()).rows;

      // Geaendert wird ueber den Seed-Weg; die Laufzeitrolle darf hier nur die Spalten der Pflege.
      await runAsTenant(migrator, tenant.id, () =>
        migrator.query(
          `update offers
              set name = 'Dienstagskombi (erfunden)', price_cents = 2500, active = false, archived_at = now()
            where id = $1`,
          [changing],
        ),
      );

      expect(before).toEqual([
        {
          offer_id: changing,
          offer_name_snapshot: 'Montagskombi (erfunden)',
          combo_price_cents: 2800,
          list_price_sum_cents: 3300,
        },
      ]);
      expect((await read()).rows).toEqual(before);
    });
  });

  describe('combo line', () => {
    it('stores a line of a group with quantity 1, menu price and its share', async () => {
      const groupNo = await group();
      const res = await insertLine({
        comboGroupNo: groupNo,
        unitPriceCents: 1300,
        listPriceCents: 1500,
      });
      const stored = await runAsTenant(app, tenant.id, () =>
        app.query(
          `select combo_group_no, quantity, unit_price_cents, list_price_cents, offer_id, offer_name_snapshot
             from order_items where id = $1`,
          [res.rows[0]?.id],
        ),
      );
      expect(stored.rows).toEqual([
        {
          combo_group_no: groupNo,
          quantity: 1,
          unit_price_cents: 1300,
          list_price_cents: 1500,
          offer_id: null,
          offer_name_snapshot: null,
        },
      ]);
    });

    // Nach Rundung kann ein Anteil gleich dem Kartenpreis sein (ADR 0065, Nachtrag 2026-11-19).
    it('accepts a share equal to the menu price', async () => {
      const groupNo = await group();
      await expect(
        insertLine({ comboGroupNo: groupNo, unitPriceCents: 1500, listPriceCents: 1500 }),
      ).resolves.toBeDefined();
    });

    it('accepts a share of 0 cents', async () => {
      const groupNo = await group();
      await expect(
        insertLine({ comboGroupNo: groupNo, unitPriceCents: 0, listPriceCents: 1500 }),
      ).resolves.toBeDefined();
    });

    it('rejects a share above the menu price (23514)', async () => {
      const groupNo = await group();
      await expect(
        insertLine({ comboGroupNo: groupNo, unitPriceCents: 1501, listPriceCents: 1500 }),
      ).rejects.toMatchObject({ code: '23514', constraint: 'order_items_combo_price_ck' });
    });

    it.each([2, 3])('rejects a combo line with quantity %i (23514)', async (quantity) => {
      const groupNo = await group();
      await expect(insertLine({ comboGroupNo: groupNo, quantity })).rejects.toMatchObject({
        code: '23514',
        constraint: 'order_items_combo_quantity_ck',
      });
    });

    // Die Angebots-ID ist erst nach dem Anlegen bekannt, darum liefert jeder Fall seine Felder als Funktion.
    it.each<[string, (daily: string) => Partial<LineFields>]>([
      ['an offer id and name', (daily) => ({ offerId: daily, offerName: 'Pizzatag (erfunden)' })],
      ['only an offer id', (daily) => ({ offerId: daily })],
      ['only an offer name', () => ({ offerName: 'Pizzatag (erfunden)' })],
      ['no menu price', () => ({ listPriceCents: null })],
    ])('rejects a combo line with %s (23514)', async (_case, fields) => {
      const groupNo = await group();
      await expect(
        insertLine({ comboGroupNo: groupNo, ...fields(dailyOfferId) }),
      ).rejects.toMatchObject({ code: '23514', constraint: 'order_items_combo_snapshot_ck' });
    });

    it('rejects a line pointing at a group number that does not exist (23503)', async () => {
      await expect(insertLine({ comboGroupNo: freshGroupNo() })).rejects.toMatchObject({
        code: '23503',
        constraint: 'order_items_tenant_combo_group_fk',
      });
    });

    it('rejects a line pointing at a group of another revision (23503)', async () => {
      const groupNo = await group({ revision: 1 });
      await expect(insertLine({ comboGroupNo: groupNo, revision: 2 })).rejects.toMatchObject({
        code: '23503',
        constraint: 'order_items_tenant_combo_group_fk',
      });
    });

    it('rejects a line pointing at a group of another order (23503)', async () => {
      const groupNo = await group({ orderId: otherOrderId });
      await expect(insertLine({ comboGroupNo: groupNo })).rejects.toMatchObject({
        code: '23503',
        constraint: 'order_items_tenant_combo_group_fk',
      });
    });

    it('lets fluvo_app not move a stored line into or out of a group (42501)', async () => {
      const groupNo = await group();
      const res = await insertLine({ comboGroupNo: groupNo });
      await expect(
        runAsTenant(app, tenant.id, () =>
          app.query(`update order_items set combo_group_no = null where id = $1`, [
            res.rows[0]?.id,
          ]),
        ),
      ).rejects.toMatchObject({ code: '42501' });
    });
  });

  // Die Regeln des Tagespreises (Migration 0042) gelten fuer Zeilen ohne Gruppe unveraendert.
  describe('line without a group', () => {
    it('accepts a line without offer and group, written without the new column', async () => {
      const res = await runAsTenant(app, tenant.id, () =>
        app.query<{ id: string }>(
          `insert into order_items
             (tenant_id, order_id, revision, position_no, item_name_snapshot, quantity,
              unit_price_cents, tax_rate, line_total_cents)
           values ($1, $2, 1, $3, 'Pizza Nr. 3 (erfunden)', 2, 900, 'standard', 1800)
           returning id`,
          [tenant.id, orderId, nextPosition++],
        ),
      );
      const stored = await runAsTenant(app, tenant.id, () =>
        app.query(
          `select combo_group_no, offer_id, offer_name_snapshot, list_price_cents
             from order_items where id = $1`,
          [res.rows[0]?.id],
        ),
      );
      expect(stored.rows).toEqual([
        { combo_group_no: null, offer_id: null, offer_name_snapshot: null, list_price_cents: null },
      ]);
    });

    it('accepts a daily-price line with quantity 2 below the menu price', async () => {
      await expect(
        insertLine({
          comboGroupNo: null,
          quantity: 2,
          unitPriceCents: 700,
          listPriceCents: 900,
          offerId: dailyOfferId,
          offerName: 'Pizzatag (erfunden)',
        }),
      ).resolves.toBeDefined();
    });

    it('rejects a daily price equal to the menu price (23514)', async () => {
      await expect(
        insertLine({
          comboGroupNo: null,
          unitPriceCents: 900,
          listPriceCents: 900,
          offerId: dailyOfferId,
          offerName: 'Pizzatag (erfunden)',
        }),
      ).rejects.toMatchObject({ code: '23514', constraint: 'order_items_offer_price_ck' });
    });

    it('rejects a menu price without offer and without group (23514)', async () => {
      await expect(
        insertLine({ comboGroupNo: null, unitPriceCents: 700, listPriceCents: 900 }),
      ).rejects.toMatchObject({ code: '23514', constraint: 'order_items_offer_snapshot_ck' });
    });

    // Der Angebotsstand einer Zeile ohne Gruppe ist immer ein Tagespreis; eine Kombi steht nur an der Gruppe.
    it('rejects a line without group carrying the id of a combo (23503)', async () => {
      await expect(
        insertLine({
          comboGroupNo: null,
          unitPriceCents: 700,
          listPriceCents: 900,
          offerId: comboOfferId,
          offerName: COMBO_NAME,
        }),
      ).rejects.toMatchObject({ code: '23503', constraint: 'order_items_tenant_offer_fk' });
    });

    it('stores the kind of the offer of a line as daily price, also without offer', async () => {
      const res = await insertLine({
        comboGroupNo: null,
        unitPriceCents: 700,
        listPriceCents: 900,
        offerId: dailyOfferId,
        offerName: 'Pizzatag (erfunden)',
      });
      const stored = await runAsTenant(app, tenant.id, () =>
        app.query(`select offer_kind from order_items where id = $1`, [res.rows[0]?.id]),
      );
      expect(stored.rows).toEqual([{ offer_kind: 'daily_price' }]);
    });

    it('rejects a line that names the kind combo (23514)', async () => {
      await expect(
        runAsTenant(app, tenant.id, () =>
          app.query(
            `insert into order_items
               (tenant_id, order_id, revision, position_no, item_name_snapshot, quantity,
                unit_price_cents, tax_rate, line_total_cents, offer_kind)
             values ($1, $2, 1, $3, 'Pizza Nr. 3 (erfunden)', 1, 900, 'standard', 900, 'combo')`,
            [tenant.id, orderId, nextPosition++],
          ),
        ),
      ).rejects.toMatchObject({ code: '23514', constraint: 'order_items_offer_kind_ck' });
    });
  });
});
