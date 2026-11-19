import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OrderPreviewResponseSchema } from '@fluvo/schemas';
import {
  closeQuietly,
  connectMigrator,
  seedComboComponent,
  seedComboComponentItem,
  seedComboOffer,
  seedOfferHoliday,
  type DbClient,
} from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
import {
  clockAt,
  seedPreviewFixture,
  TUESDAY_NOON_BERLIN,
  type PreviewFixture,
} from './helpers/preview-fixture.js';

// Kombi-Vorschlaege ueber `POST /api/orders/preview` (ADR 0065 Punkt 6): Die Annahme bekommt passende Kombis neben
// der unveraenderten Rechnung. Restaurant B mit denselben Positionen, aber ohne Kombi, bekommt keinen Vorschlag und
// erfaehrt nichts von der Kombi von A. Erfundene Namen; die Uhr steht auf Dienstagmittag.

const TUESDAY = 2;
const COMBO_NAME = 'Dienstags-Duo (erfunden)';
const COMBO_PRICE = 2400;
// Zwei Pizzen zu 1200 und eine Limonade zu 250 aus der Vorschau-Karte.
const REGULAR = 2 * 1200 + 250;

describe('combo suggestions through the preview route', () => {
  let migrator: DbClient;
  let a: PreviewFixture;
  let b: PreviewFixture;
  let comboId: string;

  // Bestandteile als Listen einzelner Gerichte: je Eintrag Stueckzahl und Gericht.
  async function seedCombo(
    f: PreviewFixture,
    parts: readonly (readonly [number, string])[],
    change: Parameters<typeof seedComboOffer>[2] = {},
  ): Promise<string> {
    const offerId = await seedComboOffer(migrator, f.tenantId, {
      name: COMBO_NAME,
      priceCents: COMBO_PRICE,
      weekdays: [TUESDAY],
      ...change,
    });
    for (const [sortOrder, [quantity, itemId]] of parts.entries()) {
      const componentId = await seedComboComponent(migrator, f.tenantId, {
        offerId,
        sortOrder,
        quantity,
      });
      await seedComboComponentItem(migrator, f.tenantId, { componentId, itemId });
    }
    return offerId;
  }

  const duo = (f: PreviewFixture) =>
    [
      [2, f.pizza.itemId],
      [1, f.drink.itemId],
    ] as const;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedPreviewFixture(migrator, 'Kombi-Route A');
    b = await seedPreviewFixture(migrator, 'Kombi-Route B');
    comboId = await seedCombo(a, duo(a));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const items = (f: PreviewFixture) => [
    { item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 },
    { item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 },
    { item_id: f.drink.itemId, variant_id: f.drink.variantId, quantity: 1 },
  ];

  async function previewOf(f: PreviewFixture, positions = items(f)) {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders/preview',
        headers: { cookie: f.session.cookie },
        payload: { order_type: 'pickup', items: positions },
      });
      expect(res.statusCode).toBe(200);
      return { body: res.body, preview: OrderPreviewResponseSchema.parse(res.json()) };
    } finally {
      await app.close();
    }
  }

  it('suggests the combo to the staff of A next to the unchanged quote', async () => {
    const { preview } = await previewOf(a);
    expect(preview.combo_suggestions).toEqual([
      {
        offer_id: comboId,
        name: COMBO_NAME,
        item_indexes: [0, 1, 2],
        needs_split: false,
        combo_total_cents: COMBO_PRICE,
        regular_total_cents: REGULAR,
        saving_cents: REGULAR - COMBO_PRICE,
      },
    ]);
    expect(preview.quote).toMatchObject({
      goods: { ok: true, subtotal_cents: REGULAR },
      charge: { computed_total_cents: REGULAR },
    });
  });

  it('two-tenant: B with the same positions and no combo gets no suggestion and nothing of A', async () => {
    const { body, preview } = await previewOf(b);
    expect(preview.combo_suggestions).toEqual([]);
    expect(preview.quote).toMatchObject({ goods: { ok: true, subtotal_cents: REGULAR } });
    expect(body).not.toContain(comboId);
    expect(body).not.toContain(COMBO_NAME);
  });

  describe('two-tenant: two restaurants with look-alike combos', () => {
    const HOLIDAY_COMBO = 'Feiertags-Kleine (erfunden)';
    let left: PreviewFixture;
    let right: PreviewFixture;
    let leftDuo: string;
    let rightDuo: string;
    let leftHoliday: string;

    // Dieselbe Kombi (Name, Preis, Wochentag) und dieselbe Feiertags-Kombi bei beiden; der Dienstag der Uhr ist nur
    // beim linken als Feiertag eingetragen.
    beforeAll(async () => {
      left = await seedPreviewFixture(migrator, 'Kombi-Route links');
      right = await seedPreviewFixture(migrator, 'Kombi-Route rechts');
      leftDuo = await seedCombo(left, duo(left));
      rightDuo = await seedCombo(right, duo(right));
      const holiday = { name: HOLIDAY_COMBO, priceCents: 500, weekdays: [], holidays: true };
      leftHoliday = await seedCombo(left, [[1, left.small.itemId]], holiday);
      await seedCombo(right, [[1, right.small.itemId]], holiday);
      await seedOfferHoliday(migrator, left.tenantId, { date: '2026-10-06' });
    });

    it('names to each restaurant only its own combo', async () => {
      const ofLeft = await previewOf(left);
      const ofRight = await previewOf(right);
      expect(ofLeft.preview.combo_suggestions.map((s) => s.offer_id)).toEqual([leftDuo]);
      expect(ofRight.preview.combo_suggestions.map((s) => s.offer_id)).toEqual([rightDuo]);
      expect(ofLeft.body).not.toContain(rightDuo);
      expect(ofRight.body).not.toContain(leftDuo);
    });

    it('counts a holiday only where it is entered', async () => {
      const small = (f: PreviewFixture) => [
        { item_id: f.small.itemId, variant_id: f.small.variantId, quantity: 1 },
      ];
      const ofLeft = await previewOf(left, small(left));
      const ofRight = await previewOf(right, small(right));
      expect(ofLeft.preview.combo_suggestions).toMatchObject([
        { offer_id: leftHoliday, item_indexes: [0], saving_cents: 795 - 500 },
      ]);
      expect(ofRight.preview.combo_suggestions).toEqual([]);
    });
  });
});
