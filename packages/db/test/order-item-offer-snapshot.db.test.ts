import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedDailyPriceOffer } from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Eingefrorener Angebotsstand einer Position (ADR 0065 Punkt 4): Angebots-ID, Angebotsname als Kopie und Kartenpreis
// stehen gemeinsam oder gar nicht auf der Zeile, der berechnete Einzelpreis liegt unter dem Kartenpreis, und das
// Angebot gehoert demselben Restaurant. Geschrieben wird als Laufzeitrolle, die die Zeile wie jede Position nur
// anlegen, nie aendern darf (ADR 0022 Punkt 1). Erfundene Testdaten.

interface OfferFields {
  readonly offerId: string | null;
  readonly offerName: string | null;
  readonly listPriceCents: number | null;
  readonly unitPriceCents?: number;
}

describe('order_items carry a frozen offer snapshot', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let otherTenant: SeededTenant;
  let orderId: string;
  let offerId: string;
  let foreignOfferId: string;
  let nextPosition = 1;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Angebotszeile (erfunden)' });
    otherTenant = await seedTenant(migrator, { name: 'Pizzeria Nebenan (erfunden)' });
    offerId = await seedDailyPriceOffer(migrator, tenant.id, { name: 'Pizzatag (erfunden)' });
    foreignOfferId = await seedDailyPriceOffer(migrator, otherTenant.id, {
      name: 'Fremder Pizzatag (erfunden)',
    });
    orderId = randomUUID();
    await runAsTenant(migrator, tenant.id, () =>
      migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, current_revision,
            business_date, channel, subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', 'received', 1, '2026-10-06', 'manual', 700, 700, now())`,
        [orderId, tenant.id, `angebot-${randomUUID()}`],
      ),
    );
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  // Jede Zeile bekommt eine eigene Positionsnummer, damit sich die Faelle nicht ueber die Eindeutigkeit stoeren.
  function insertLine(fields: OfferFields) {
    const unit = fields.unitPriceCents ?? 700;
    const position = nextPosition;
    nextPosition += 1;
    return runAsTenant(app, tenant.id, () =>
      app.query<{ id: string }>(
        `insert into order_items
           (tenant_id, order_id, revision, position_no, item_name_snapshot, quantity,
            unit_price_cents, tax_rate, line_total_cents, offer_id, offer_name_snapshot, list_price_cents)
         values ($1, $2, 1, $3, 'Pizza Nr. 7 (erfunden)', 1, $4, 'standard', $4, $5, $6, $7)
         returning id`,
        [
          tenant.id,
          orderId,
          position,
          unit,
          fields.offerId,
          fields.offerName,
          fields.listPriceCents,
        ],
      ),
    );
  }

  const full = (): OfferFields => ({
    offerId,
    offerName: 'Pizzatag (erfunden)',
    listPriceCents: 900,
  });

  it('accepts a line without an offer and stores all three fields empty', async () => {
    const res = await insertLine({ offerId: null, offerName: null, listPriceCents: null });
    const id = res.rows[0]?.id ?? '';
    const stored = await runAsTenant(app, tenant.id, () =>
      app.query(
        `select offer_id, offer_name_snapshot, list_price_cents from order_items where id = $1`,
        [id],
      ),
    );
    expect(stored.rows).toEqual([
      { offer_id: null, offer_name_snapshot: null, list_price_cents: null },
    ]);
  });

  it('accepts a line with the full offer snapshot below the menu price', async () => {
    const res = await insertLine(full());
    const id = res.rows[0]?.id ?? '';
    const stored = await runAsTenant(app, tenant.id, () =>
      app.query(
        `select offer_id, offer_name_snapshot, list_price_cents, unit_price_cents
           from order_items where id = $1`,
        [id],
      ),
    );
    expect(stored.rows).toEqual([
      {
        offer_id: offerId,
        offer_name_snapshot: 'Pizzatag (erfunden)',
        list_price_cents: 900,
        unit_price_cents: 700,
      },
    ]);
  });

  it.each<[string, Partial<OfferFields>]>([
    ['only the offer id', { offerName: null, listPriceCents: null }],
    ['only the name', { offerId: null, listPriceCents: null }],
    ['only the menu price', { offerId: null, offerName: null }],
    ['id and name without the menu price', { listPriceCents: null }],
    ['id and menu price without the name', { offerName: null }],
    ['name and menu price without the id', { offerId: null }],
  ])('rejects a line with %s (23514)', async (_case, missing) => {
    await expect(insertLine({ ...full(), ...missing })).rejects.toMatchObject({
      code: '23514',
      constraint: 'order_items_offer_snapshot_ck',
    });
  });

  it.each<[string, number]>([
    ['equal to', 900],
    ['above', 950],
  ])('rejects an offer price %s the menu price (23514)', async (_case, unitPriceCents) => {
    await expect(insertLine({ ...full(), unitPriceCents })).rejects.toMatchObject({
      code: '23514',
      constraint: 'order_items_offer_price_ck',
    });
  });

  it.each(['', '   '])('rejects a blank offer name %j (23514)', async (offerName) => {
    await expect(insertLine({ ...full(), offerName })).rejects.toMatchObject({
      code: '23514',
      constraint: 'order_items_offer_name_ck',
    });
  });

  it('rejects an offer of another restaurant (23503)', async () => {
    await expect(insertLine({ ...full(), offerId: foreignOfferId })).rejects.toMatchObject({
      code: '23503',
      constraint: 'order_items_tenant_offer_fk',
    });
  });

  it('rejects an unknown offer (23503)', async () => {
    await expect(insertLine({ ...full(), offerId: randomUUID() })).rejects.toMatchObject({
      code: '23503',
      constraint: 'order_items_tenant_offer_fk',
    });
  });

  // ADR 0065 Punkt 4, Regel 7: Die Zeile traegt nur Kopien. Was spaeter mit dem Angebot geschieht, erreicht sie nie.
  // Geaendert wird ueber den Seed-Weg, weil die Laufzeitrolle Angebote nur liest.
  it('keeps a stored line word for word after the offer is renamed, repriced, switched off and archived', async () => {
    const changing = await seedDailyPriceOffer(migrator, tenant.id, {
      name: 'Montagspreis (erfunden)',
      priceCents: 700,
    });
    const res = await insertLine({
      offerId: changing,
      offerName: 'Montagspreis (erfunden)',
      listPriceCents: 900,
    });
    const id = res.rows[0]?.id ?? '';
    const read = () =>
      runAsTenant(app, tenant.id, () =>
        app.query(
          `select offer_id, offer_name_snapshot, list_price_cents, unit_price_cents, line_total_cents
             from order_items where id = $1`,
          [id],
        ),
      );
    const before = (await read()).rows;

    await runAsTenant(migrator, tenant.id, () =>
      migrator.query(
        `update offers
            set name = 'Dienstagspreis (erfunden)', price_cents = 650, active = false, archived_at = now()
          where id = $1`,
        [changing],
      ),
    );

    const after = (await read()).rows;
    expect(before).toEqual([
      {
        offer_id: changing,
        offer_name_snapshot: 'Montagspreis (erfunden)',
        list_price_cents: 900,
        unit_price_cents: 700,
        line_total_cents: 700,
      },
    ]);
    expect(after).toEqual(before);
  });

  it.each([
    ['offer_id', 'null'],
    ['offer_name_snapshot', `'Anderer Tag (erfunden)'`],
    ['list_price_cents', '1000'],
  ])('lets fluvo_app not change %s of a stored line (42501)', async (column, value) => {
    const res = await insertLine(full());
    const id = res.rows[0]?.id ?? '';
    await expect(
      // Spalte und Wert aus einer festen Testliste, kein Nutzer-Input.
      runAsTenant(app, tenant.id, () =>
        app.query(`update order_items set ${column} = ${value} where id = $1`, [id]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
