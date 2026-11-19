import { describe, expect, it } from 'vitest';
import { OrderPreviewResponseSchema, type DeliveryPlace } from '@fluvo/schemas';
import {
  connectionReasonOf,
  createFactsOf,
  outageTextOf,
  isAddressGap,
  submitOptionsOf,
  submittedTotalOf,
  type CreateFactsInput,
} from './create-block';
import {
  addItem,
  applySendOutcome,
  createDraft,
  setAddressField,
  setCustomerField,
  setManualTotal,
  setPlace,
  submitDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import type { OrderPreviewState } from './use-order-preview';
import { itemTotalsFor, LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Ob „Bestellung anlegen“ geht und was mitgeht, abgeleitet aus Entwurf, Vorschau und Verbindung.
// Erfundene Testdaten.

const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000006a1';
const ITEM_ID = '0f6f0f6f-0f6f-4f6f-8f6f-0000000006d1';
const VARIANT_ID = '0a7a0a7a-0a7a-4a7a-8a7a-0000000006e1';
const ZONE_ID = '0d2d0d2d-0d2d-4d2d-8d2d-0000000006b1';
const PLACE: DeliveryPlace = {
  zone_id: ZONE_ID,
  name: 'Prüfdorf (erfunden)',
  postal_code: '99911',
};
const PHONE = '+49 30 23125 661';

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(edit.reason);
  return edit.draft;
}

function draftOf(
  opts: {
    readonly type?: 'pickup' | 'takeaway' | 'delivery';
    readonly items?: number;
    readonly name?: string;
    readonly phone?: string;
    readonly place?: boolean;
    readonly street?: string;
    readonly house?: string;
  } = {},
): OrderDraft {
  let draft = createDraft(DRAFT_ID, opts.type ?? 'pickup');
  for (let i = 0; i < (opts.items ?? 1); i += 1) draft = ok(addItem(draft, ITEM_ID, VARIANT_ID));
  draft = ok(setCustomerField(draft, 'name', opts.name ?? 'Prüfkunde (erfunden)'));
  draft = ok(setCustomerField(draft, 'phone', opts.phone ?? PHONE));
  if (opts.type === 'delivery') {
    if (opts.place !== false) draft = ok(setPlace(draft, PLACE));
    draft = ok(setAddressField(draft, 'street', opts.street ?? 'Prüfweg (erfunden)'));
    draft = ok(setAddressField(draft, 'houseNumber', opts.house ?? '3'));
  }
  return draft;
}

const TIME = {
  now: { open: true },
  raster_minutes: [],
  preselected_minutes: null,
  requested: null,
};

function goods(count: number) {
  const items = Array.from({ length: count }, () => ({ item_id: ITEM_ID, quantity: 1 }));
  return {
    ok: true,
    lines: items.map(() => ({
      item_name: 'Position (erfunden)',
      item_number: null,
      variant_name: null,
      quantity: 1,
      unit_price_cents: 100,
      tax_rate: 'reduced',
      piece_total_cents: 100,
      line_total_cents: 100,
      tax_cents: 0,
      options_snapshot: [],
      ...LINE_WITHOUT_REMOVALS,
    })),
    item_totals: itemTotalsFor(items, () => 100),
    subtotal_cents: 100 * count,
    tax_cents: 0,
  };
}

function ready(body: unknown): OrderPreviewState {
  return { kind: 'ready', preview: OrderPreviewResponseSchema.parse(body) };
}

function pickupAccepted(
  opts: { readonly nameExpected?: boolean; readonly manualCents?: number } = {},
): OrderPreviewState {
  return ready({
    quote: {
      open: true,
      order_type: 'pickup',
      goods: goods(1),
      charge: { kind: 'collect', computed_total_cents: 1400, exceeds_limits: false },
    },
    verdict: { ok: true },
    contact_name_expected: opts.nameExpected ?? true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: TIME,
    manual_total:
      opts.manualCents === undefined
        ? null
        : { total_cents: opts.manualCents, computed_total_cents: 1400 },
  });
}

const TERMS = {
  zone_id: ZONE_ID,
  zone_name: 'Zone Prüf (erfunden)',
  delivery_fee_cents: 222,
  min_order_cents: 5000,
  delivery_time_minutes: 40,
};

function deliveryPreview(
  verdict: 'ok' | 'below_minimum_order' | 'outside_delivery_area' | 'delivery_unavailable',
): OrderPreviewState {
  const placeRejected = verdict === 'outside_delivery_area' || verdict === 'delivery_unavailable';
  return ready({
    quote: {
      open: true,
      order_type: 'delivery',
      delivery: placeRejected ? { ok: false, error: verdict } : { ok: true, terms: TERMS },
      goods: goods(1),
      charge: placeRejected
        ? null
        : {
            kind: 'delivery',
            computed_total_cents: 3333,
            exceeds_limits: false,
            minimum_order_shortfall_cents: verdict === 'below_minimum_order' ? 77 : 0,
          },
    },
    verdict: verdict === 'ok' ? { ok: true } : { ok: false, error: verdict },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: TIME,
    manual_total: null,
  });
}

function itemOff(index: number): OrderPreviewState {
  return ready({
    quote: {
      open: true,
      order_type: 'pickup',
      goods: { ok: false, error: 'item_unavailable', item_index: index },
      charge: null,
    },
    verdict: { ok: false, error: 'item_unavailable' },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: TIME,
    manual_total: null,
  });
}

function input(overrides: Partial<CreateFactsInput> = {}): CreateFactsInput {
  return {
    draft: draftOf(),
    preview: pickupAccepted(),
    connectionReason: null,
    choiceBlock: null,
    closedReason: null,
    preorderBlock: null,
    itemNameOf: () => 'Prüfpizza (erfunden)',
    ...overrides,
  };
}

describe('createFactsOf: Sperrgrund am Knopf', () => {
  it('ist ohne Grund frei; der Hinweis am Knopf fehlt dann', () => {
    const facts = createFactsOf(input());
    expect(facts.block).toBeNull();
    expect(facts.blockReason).toBeNull();
    expect(facts.createHint).toBeNull();
  });

  it('nennt die Gründe in ihrem Vorrang: Verbindung, kein Artikel, Wahl, geschlossen, Vorbestellung, Zone, aus', () => {
    const all = input({
      draft: draftOf({ type: 'delivery', items: 0, place: false }),
      preview: itemOff(0),
      connectionReason: 'Verbindung (erfunden)',
      choiceBlock: 'Wahl (erfunden)',
      closedReason: 'Geschlossen (erfunden)',
      preorderBlock: 'Vorbestellung (erfunden)',
    });
    expect(createFactsOf(all).blockReason).toBe('Verbindung (erfunden)');
    expect(createFactsOf({ ...all, connectionReason: null }).blockReason).toBe(
      'Noch kein Artikel auf dem Zettel.',
    );
    const withItems = {
      ...all,
      connectionReason: null,
      draft: draftOf({ type: 'delivery', place: false }),
    };
    expect(createFactsOf(withItems).blockReason).toBe('Wahl (erfunden)');
    expect(createFactsOf({ ...withItems, choiceBlock: null }).blockReason).toBe(
      'Geschlossen (erfunden)',
    );
    const open = { ...withItems, choiceBlock: null, closedReason: null };
    expect(createFactsOf(open).blockReason).toBe('Vorbestellung (erfunden)');
    expect(createFactsOf({ ...open, preorderBlock: null }).blockReason).toBe(
      'Erst die Zone wählen: Liefergebühr und Lieferzeit hängen daran.',
    );
    const placed = { ...open, preorderBlock: null, draft: draftOf({ type: 'delivery' }) };
    expect(createFactsOf(placed).blockReason).toBe(
      'Prüfpizza (erfunden) ist inzwischen aus. Entfernen oder ersetzen.',
    );
  });

  it('sagt bei einer Sperre denselben Text an, den der Knopf zeigt', () => {
    const facts = createFactsOf(input({ closedReason: 'Geschlossen (erfunden)' }));
    expect(facts.block).toEqual({
      shown: 'Geschlossen (erfunden)',
      said: 'Geschlossen (erfunden)',
    });
  });

  it('nennt die Position, die das Urteil als „aus“ nennt, mit ihrem Namen aus der Karte, sonst „Ein Artikel“', () => {
    const draft = draftOf({ items: 2 });
    const facts = createFactsOf(input({ draft, preview: itemOff(1) }));
    expect(facts.unavailableEntry).toBe(draft.lines[1]);
    const unknown = createFactsOf(
      input({ draft, preview: itemOff(1), itemNameOf: () => undefined }),
    );
    expect(unknown.blockReason).toBe('Ein Artikel ist inzwischen aus. Entfernen oder ersetzen.');
    expect(createFactsOf(input({ draft, preview: itemOff(5) })).blockReason).toBe(
      'Ein Artikel ist inzwischen aus. Entfernen oder ersetzen.',
    );
  });

  it('sperrt eine Lieferung außerhalb und ohne eingerichtete Lieferung, mit eigener Ansage', () => {
    const draft = draftOf({ type: 'delivery' });
    const outside = createFactsOf(
      input({ draft, preview: deliveryPreview('outside_delivery_area') }),
    );
    expect(outside.block?.shown).toBeTruthy();
    expect(outside.block?.said).toBeTruthy();
    const notSetUp = createFactsOf(
      input({ draft, preview: deliveryPreview('delivery_unavailable') }),
    );
    expect(notSetUp.block?.shown).toBeTruthy();
    expect(notSetUp.block?.shown).not.toBe(outside.block?.shown);
  });

  it('sperrt ohne fertige Vorschau nicht', () => {
    expect(createFactsOf(input({ preview: { kind: 'pending' } })).block).toBeNull();
  });
});

describe('createFactsOf: Mindestbestellwert', () => {
  it('unter dem Mindestwert bei Lieferung: Ausnahme mit Fehlbetrag und Mindestwert der Vorschau', () => {
    const facts = createFactsOf(
      input({
        draft: draftOf({ type: 'delivery' }),
        preview: deliveryPreview('below_minimum_order'),
      }),
    );
    expect(facts.block).toBeNull();
    expect(facts.belowMinimum).toBe(true);
    expect(facts.shortfall).toEqual({ shortfallCents: 77, minimumCents: 5000 });
    expect(facts.minimumHint).toMatch(
      /^Unter dem Mindestbestellwert von 50,00\s€ — Anlegen nur als Ausnahme\.$/,
    );
    expect(facts.createHint).toBe(facts.minimumHint);
  });

  it('erreicht: keine Ausnahme, kein Hinweis', () => {
    const facts = createFactsOf(
      input({ draft: draftOf({ type: 'delivery' }), preview: deliveryPreview('ok') }),
    );
    expect(facts.belowMinimum).toBe(false);
    expect(facts.minimumHint).toBeNull();
  });

  it('nach einer 409 unter dem Mindestwert bei Vorschau „erreicht“: Ausnahme ohne Betrag', () => {
    const sent = submitDraft(draftOf({ type: 'delivery' }), 3333);
    if (!sent.ok) throw new Error('test setup');
    const rejected = applySendOutcome(sent.draft, sent.body, {
      status: 'rejected',
      error: 'below_minimum_order',
      paths: [],
    });
    const facts = createFactsOf(input({ draft: rejected, preview: deliveryPreview('ok') }));
    expect(facts.belowMinimum).toBe(true);
    expect(facts.shortfall).toBeNull();
    expect(facts.minimumHint).toBe('Unter dem Mindestbestellwert — Anlegen nur als Ausnahme.');
  });

  it('bei Abholung nie eine Ausnahme, auch wenn die Vorschau einer Lieferung darunter läge', () => {
    const facts = createFactsOf(input({ preview: deliveryPreview('below_minimum_order') }));
    expect(facts.belowMinimum).toBe(false);
    expect(facts.shortfall).toBeNull();
  });

  it('ein Sperrgrund geht dem Hinweis zum Mindestwert am Knopf vor', () => {
    const facts = createFactsOf(
      input({
        draft: draftOf({ type: 'delivery' }),
        preview: deliveryPreview('below_minimum_order'),
        closedReason: 'Geschlossen (erfunden)',
      }),
    );
    expect(facts.belowMinimum).toBe(true);
    expect(facts.createHint).toBe('Geschlossen (erfunden)');
  });
});

describe('createFactsOf: fehlende Angaben für die Rückfrage', () => {
  it('nennt bei Lieferung Rufnummer, Name, Straße und Hausnummer in dieser Reihenfolge', () => {
    const facts = createFactsOf(
      input({
        draft: draftOf({ type: 'delivery', name: '  ', phone: '', street: '', house: '' }),
        preview: deliveryPreview('ok'),
      }),
    );
    expect(facts.missing.map(({ field }) => field)).toEqual([
      'phone',
      'name',
      'street',
      'houseNumber',
    ]);
  });

  it('nennt bei Mitnehmen keine Rufnummer und den Namen nur, wenn der Server ihn erwartet', () => {
    const draft = draftOf({ type: 'takeaway', name: '', phone: '' });
    expect(
      createFactsOf(input({ draft, preview: pickupAccepted({ nameExpected: false }) })).missing,
    ).toEqual([]);
    expect(
      createFactsOf(input({ draft, preview: pickupAccepted({ nameExpected: true }) })).missing.map(
        ({ field }) => field,
      ),
    ).toEqual(['name']);
  });

  it('erwartet ohne Vorschau einen Namen', () => {
    const facts = createFactsOf(
      input({ draft: draftOf({ name: '' }), preview: { kind: 'empty' } }),
    );
    expect(facts.nameExpected).toBe(true);
    expect(facts.missing.map(({ field }) => field)).toEqual(['name']);
  });

  it('unterscheidet Adresslücken von Kundenfeldern', () => {
    expect(isAddressGap('street')).toBe(true);
    expect(isAddressGap('houseNumber')).toBe(true);
    expect(isAddressGap('name')).toBe(false);
    expect(isAddressGap('phone')).toBe(false);
  });
});

describe('submittedTotalOf: Summe der Vorschau beim Senden', () => {
  it('nimmt die gerechnete Summe einer angenommenen Vorschau', () => {
    expect(submittedTotalOf(pickupAccepted(), draftOf(), false, null)).toBe(1400);
  });

  it('nimmt einen gesetzten Betrag nur, wenn die Vorschau ihn nennt', () => {
    expect(submittedTotalOf(pickupAccepted({ manualCents: 1999 }), draftOf(), false, null)).toBe(
      1999,
    );
    const manual = ok(setManualTotal(draftOf(), 1999));
    expect(submittedTotalOf(pickupAccepted(), manual, false, null)).toBeNull();
  });

  it('unter dem Mindestwert nur mit Ausnahme und Fehlbetrag', () => {
    const below = deliveryPreview('below_minimum_order');
    const draft = draftOf({ type: 'delivery' });
    const shortfall = { shortfallCents: 77, minimumCents: 5000 };
    expect(submittedTotalOf(below, draft, true, shortfall)).toBe(3333);
    expect(submittedTotalOf(below, draft, false, shortfall)).toBeNull();
    expect(submittedTotalOf(below, draft, true, null)).toBeNull();
  });

  it('ohne fertige Vorschau keine', () => {
    expect(submittedTotalOf({ kind: 'pending' }, draftOf(), false, null)).toBeNull();
  });
});

describe('submitOptionsOf und connectionReasonOf', () => {
  it('nimmt die Ausnahme und die vorausgewählte Dauer nur, wenn es sie gibt', () => {
    expect(submitOptionsOf(false, null)).toEqual({});
    expect(submitOptionsOf(true, null)).toEqual({ waiveMinimumOrder: true });
    expect(submitOptionsOf(false, 40)).toEqual({ preselectedMinutes: 40 });
    expect(submitOptionsOf(true, 0)).toEqual({ waiveMinimumOrder: true, preselectedMinutes: 0 });
  });

  it('nennt je Verbindungszustand einen Grund, online keinen', () => {
    expect(connectionReasonOf('online')).toBeNull();
    expect(connectionReasonOf('offline')).toBe('Offline: diese Bestellung auf Papier aufnehmen.');
    expect(connectionReasonOf('degraded')).toBe(
      'Server gestört: diese Bestellung auf Papier aufnehmen.',
    );
    expect(connectionReasonOf('checking')).toBe('Verbindung wird geprüft — einen Moment.');
  });
});

describe('outageTextOf: Hinweis nach einer Störung am Knopf', () => {
  const back =
    'Verbindung wieder da — erst in der Übersicht prüfen, dann erneut versuchen oder verwerfen.';
  const open =
    'Während der Störung offen — schon auf Papier aufgenommen? Dann verwerfen, nicht zusätzlich anlegen.';

  it('nennt nichts, wenn die Eingabe nicht während einer Störung offen war oder noch offline ist', () => {
    expect(outageTextOf(draftOf(), false, false)).toBeNull();
    expect(outageTextOf(draftOf(), true, true)).toBeNull();
  });

  it('rät bei einer gesperrten Eingabe, erst in der Übersicht zu prüfen', () => {
    const sent = submitDraft(draftOf(), 1400);
    if (!sent.ok) throw new Error('test setup');
    const locked = applySendOutcome(sent.draft, sent.body, { status: 'unclear' });
    expect(outageTextOf(locked, true, false)).toBe(back);
  });

  it('fragt bei einer änderbaren Eingabe mit Inhalt nach dem Papier, ohne Inhalt nichts', () => {
    expect(outageTextOf(draftOf(), true, false)).toBe(open);
    expect(outageTextOf(createDraft(DRAFT_ID, 'pickup'), true, false)).toBeNull();
  });

  it('nennt während des Sendens nichts', () => {
    const sent = submitDraft(draftOf(), 1400);
    if (!sent.ok) throw new Error('test setup');
    expect(outageTextOf(sent.draft, true, false)).toBeNull();
  });
});
