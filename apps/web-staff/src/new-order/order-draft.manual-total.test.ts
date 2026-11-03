import { describe, expect, it } from 'vitest';
import {
  CreateOrderBodySchema,
  OrderQuoteDraftSchema,
  type CreateOrderBody,
  type DeliveryPlace,
} from '@fluvo/schemas';
import type { CreateOrderOutcome } from '../api/new-order';
import {
  addItem,
  applySendOutcome,
  changeQuantity,
  clearManualTotal,
  createDraft,
  emptyDrafts,
  observeBusinessDay,
  openDraft,
  quoteDraftOf,
  removeLine,
  setAddressField,
  setCustomerField,
  setManualTotal,
  setOrderType,
  setPlace,
  submitDraft,
  updateDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';

// Gesamtpreis von Hand am Entwurf (ADR 0048 §8): Der Entwurf merkt sich nur den gesetzten Betrag in Cent
// — gerechnet wird nichts (Regel 5). Er geht als `manual_total_cents` in die Vorschau und in den Body von
// `POST /api/orders`, nur wenn er gesetzt ist. Ein abgeschickter Entwurf ist nicht änderbar; „Erneut
// versuchen“ schickt den abgeschickten Body unverändert (ADR 0043). Ändert sich danach etwas am Zettel
// (Position, Menge, Bestellart, Ort), bleibt der gesetzte Betrag stehen. Die Bestätigung vergleicht
// mit dem gesetzten Betrag, nicht mit der berechneten Summe. Erfundene Testdaten.

const DRAFT_A = '0a1a0a1a-0a1a-4a1a-8a1a-00000000000a';
const ITEM_23 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000023';
const LARGE_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002302';
const SMALL_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002301';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000042';

const ALTDORF: DeliveryPlace = {
  place_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000001',
  zone_id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000001',
  postal_code: '99911',
  district: 'Altdorf (erfunden)',
  display_name: 'Altdorf (erfunden)',
};

const NEUDORF: DeliveryPlace = {
  place_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000003',
  zone_id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000001',
  postal_code: '99912',
  district: 'Neudorf (erfunden)',
  display_name: 'Neudorf (erfunden) (99912)',
};

const MANUAL = 1250;
const COMPUTED = 1400;

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: edit failed (${edit.reason})`);
  return edit.draft;
}

function pickupWithItem(): OrderDraft {
  return ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23));
}

function completeDelivery(): OrderDraft {
  let draft = ok(addItem(createDraft(DRAFT_A, 'delivery'), ITEM_23, LARGE_23));
  draft = ok(setPlace(draft, ALTDORF));
  draft = ok(setAddressField(draft, 'street', 'Linienweg (erfunden)'));
  draft = ok(setAddressField(draft, 'houseNumber', '7a'));
  return ok(setCustomerField(draft, 'phone', '+49 30 23125 411'));
}

function sent(draft: OrderDraft, submittedTotal: number | null = COMPUTED) {
  const result = submitDraft(draft, submittedTotal);
  if (!result.ok) throw new Error(`test setup: submit failed (${result.reason})`);
  return result;
}

const UNCLEAR: CreateOrderOutcome = { status: 'unclear' };
const CREATED: CreateOrderOutcome = { status: 'created', orderId: ORDER_ID, orderNumber: '0042' };

function locked(draft: OrderDraft): { readonly draft: OrderDraft; readonly body: CreateOrderBody } {
  const { draft: sending, body } = sent(draft);
  return { draft: applySendOutcome(sending, body, UNCLEAR), body };
}

describe('Gesamtpreis von Hand: setzen und zurücknehmen', () => {
  it('ein neuer Entwurf hat keinen gesetzten Betrag', () => {
    expect(createDraft(DRAFT_A, 'pickup').manualTotalCents).toBeNull();
    expect(createDraft(DRAFT_A, 'delivery').manualTotalCents).toBeNull();
  });

  it('setzt den Betrag am Entwurf und lässt alles andere unverändert', () => {
    const draft = pickupWithItem();
    const next = ok(setManualTotal(draft, MANUAL));

    expect(next.manualTotalCents).toBe(MANUAL);
    expect(next.lines).toBe(draft.lines);
    expect(next.customer).toBe(draft.customer);
    expect(next.orderType).toBe(draft.orderType);
    expect(next.submission).toEqual(draft.submission);
    // Rein: der alte Entwurf bleibt, wie er war.
    expect(draft.manualTotalCents).toBeNull();
  });

  it('nimmt 0 € an („aufs Haus“)', () => {
    expect(ok(setManualTotal(pickupWithItem(), 0)).manualTotalCents).toBe(0);
  });

  it('ersetzt einen schon gesetzten Betrag', () => {
    const once = ok(setManualTotal(pickupWithItem(), MANUAL));
    expect(ok(setManualTotal(once, 990)).manualTotalCents).toBe(990);
  });

  it('nimmt den Betrag zurück', () => {
    const set = ok(setManualTotal(pickupWithItem(), MANUAL));
    expect(ok(clearManualTotal(set)).manualTotalCents).toBeNull();
  });

  it('Zurücknehmen ohne gesetzten Betrag ist ohne Wirkung (derselbe Entwurf, keine neue Fassung)', () => {
    const draft = pickupWithItem();
    expect(ok(clearManualTotal(draft))).toBe(draft);
  });

  it('derselbe Betrag noch einmal ist ohne Wirkung (derselbe Entwurf)', () => {
    const set = ok(setManualTotal(pickupWithItem(), MANUAL));
    expect(ok(setManualTotal(set, MANUAL))).toBe(set);
  });
});

describe('Gesamtpreis von Hand: gesperrt', () => {
  it('lehnt Setzen und Zurücknehmen ab, während gesendet wird', () => {
    const { draft: sending } = sent(ok(setManualTotal(pickupWithItem(), MANUAL)));

    expect(setManualTotal(sending, 990)).toEqual({ ok: false, reason: 'locked' });
    expect(clearManualTotal(sending)).toEqual({ ok: false, reason: 'locked' });
  });

  it('lehnt Setzen und Zurücknehmen ab, wenn der Ausgang unklar ist (gesperrt)', () => {
    const { draft } = locked(ok(setManualTotal(pickupWithItem(), MANUAL)));

    expect(draft.submission.kind).toBe('locked');
    expect(setManualTotal(draft, 990)).toEqual({ ok: false, reason: 'locked' });
    expect(clearManualTotal(draft)).toEqual({ ok: false, reason: 'locked' });
    expect(draft.manualTotalCents).toBe(MANUAL);
  });

  it('lehnt Setzen ab bei einem Entwurf vom Vortag', () => {
    const { draft: sending } = sent(pickupWithItem());
    let state = openDraft(emptyDrafts(), DRAFT_A, 'pickup');
    state = updateDraft(state, DRAFT_A, () => sending);
    state = observeBusinessDay(state, '2026-10-06');
    state = observeBusinessDay(state, '2026-10-07');
    const carried = state.drafts[0];
    if (carried === undefined) throw new Error('test setup: carried draft');
    expect(carried.carriedFrom).toBe('2026-10-06');

    expect(setManualTotal(carried, MANUAL)).toEqual({ ok: false, reason: 'locked' });
  });

  it('lehnt Setzen ab, wenn die Bestellung angelegt ist', () => {
    const { draft: sending, body } = sent(pickupWithItem());
    const created = applySendOutcome(sending, body, CREATED);

    expect(setManualTotal(created, MANUAL)).toEqual({ ok: false, reason: 'locked' });
  });
});

describe('Gesamtpreis von Hand: Body für POST /api/orders', () => {
  it('trägt manual_total_cents, wenn ein Betrag gesetzt ist — gültig nach dem Schema der Route', () => {
    const { body } = sent(ok(setManualTotal(pickupWithItem(), MANUAL)));

    expect(body.manual_total_cents).toBe(MANUAL);
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
  });

  it('trägt 0 als gesetzten Betrag (nicht weggelassen)', () => {
    const { body } = sent(ok(setManualTotal(pickupWithItem(), 0)));

    expect(body).toHaveProperty('manual_total_cents', 0);
  });

  it('trägt das Feld nicht, wenn kein Betrag gesetzt ist', () => {
    const { body } = sent(pickupWithItem());

    expect(body).not.toHaveProperty('manual_total_cents');
  });

  it('trägt das Feld nicht mehr nach dem Zurücknehmen', () => {
    const set = ok(setManualTotal(pickupWithItem(), MANUAL));
    const { body } = sent(ok(clearManualTotal(set)));

    expect(body).not.toHaveProperty('manual_total_cents');
  });

  it.each(['pickup', 'takeaway'] as const)('trägt das Feld bei %s', (orderType) => {
    const draft = ok(addItem(createDraft(DRAFT_A, orderType), ITEM_23, LARGE_23));
    const { body } = sent(ok(setManualTotal(draft, MANUAL)));

    expect(body).toMatchObject({ order_type: orderType, manual_total_cents: MANUAL });
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
  });

  it('trägt das Feld bei Lieferung, auch zusammen mit der Mindestwert-Ausnahme', () => {
    const draft = ok(setManualTotal(completeDelivery(), MANUAL));
    const result = submitDraft(draft, COMPUTED, { waiveMinimumOrder: true });
    if (!result.ok) throw new Error('test setup: submit failed');

    expect(result.body).toMatchObject({
      order_type: 'delivery',
      manual_total_cents: MANUAL,
      waive_minimum_order: true,
    });
    expect(CreateOrderBodySchema.safeParse(result.body).success).toBe(true);
  });

  it('„Erneut versuchen“ schickt den eingefrorenen Body unverändert, mit dem gesetzten Betrag', () => {
    const { draft, body } = locked(ok(setManualTotal(pickupWithItem(), MANUAL)));
    const again = submitDraft(draft, 999);
    if (!again.ok) throw new Error('test setup: retry failed');

    expect(again.body).toBe(body);
    expect(again.body.manual_total_cents).toBe(MANUAL);
  });

  it('der gesetzte Betrag bleibt nach einer sicheren Ablehnung am wieder änderbaren Entwurf stehen', () => {
    const { draft: sending, body } = sent(ok(setManualTotal(pickupWithItem(), MANUAL)));
    const rejected = applySendOutcome(sending, body, {
      status: 'rejected',
      error: 'item_unavailable',
      paths: [],
    });

    expect(rejected.submission.kind).toBe('editing');
    expect(rejected.manualTotalCents).toBe(MANUAL);
  });
});

// Der Vergleichswert kommt nur aus einer angenommenen Vorschau (die Seite reicht den zahlbaren Betrag
// des Servers herein); der Entwurf setzt nie seinen getippten Betrag ein.
describe('Gesamtpreis von Hand: Summe für den Abgleich in der Bestätigung', () => {
  it('ist der hereingereichte Betrag der Vorschau, nie der gesetzte Betrag des Entwurfs', () => {
    const { draft } = sent(ok(setManualTotal(pickupWithItem(), MANUAL)), 1300);

    expect(draft.submission.kind).toBe('sending');
    if (draft.submission.kind !== 'sending') return;
    expect(draft.submission.submittedTotal).toBe(1300);
  });

  it('ohne angenommene Vorschau (null) bleibt er null, auch mit gesetztem Betrag', () => {
    const { draft } = sent(ok(setManualTotal(pickupWithItem(), MANUAL)), null);

    if (draft.submission.kind !== 'sending') throw new Error('test setup: not sending');
    expect(draft.submission.submittedTotal).toBeNull();
  });

  it('bleibt nach dem Anlegen der hereingereichte Betrag', () => {
    const { draft: sending, body } = sent(ok(setManualTotal(pickupWithItem(), MANUAL)), 1300);
    const created = applySendOutcome(sending, body, CREATED);

    expect(created.submission.kind).toBe('created');
    if (created.submission.kind !== 'created') return;
    expect(created.submission.submittedTotal).toBe(1300);
  });

  it('ohne gesetzten Betrag die berechnete Summe wie bisher', () => {
    const { draft } = sent(pickupWithItem(), COMPUTED);

    if (draft.submission.kind !== 'sending') throw new Error('test setup: not sending');
    expect(draft.submission.submittedTotal).toBe(COMPUTED);
  });
});

describe('Gesamtpreis von Hand: Vorschau-Entwurf', () => {
  it('trägt manual_total_cents, wenn gesetzt — gültig nach dem Schema der Vorschau', () => {
    const quote = quoteDraftOf(ok(setManualTotal(pickupWithItem(), MANUAL)));

    expect(quote).toMatchObject({ order_type: 'pickup', manual_total_cents: MANUAL });
    expect(OrderQuoteDraftSchema.safeParse(quote).success).toBe(true);
  });

  it('trägt das Feld bei Lieferung mit Ort', () => {
    const quote = quoteDraftOf(ok(setManualTotal(completeDelivery(), MANUAL)));

    expect(quote).toMatchObject({ order_type: 'delivery', manual_total_cents: MANUAL });
    expect(OrderQuoteDraftSchema.safeParse(quote).success).toBe(true);
  });

  it('trägt das Feld nicht ohne gesetzten Betrag und nicht nach dem Zurücknehmen', () => {
    const set = ok(setManualTotal(pickupWithItem(), MANUAL));

    expect(quoteDraftOf(pickupWithItem())).not.toHaveProperty('manual_total_cents');
    expect(quoteDraftOf(ok(clearManualTotal(set)))).not.toHaveProperty('manual_total_cents');
  });
});

describe('Gesamtpreis von Hand: bleibt bei Änderungen am Zettel stehen', () => {
  const set = () => ok(setManualTotal(pickupWithItem(), MANUAL));

  it('nach einer weiteren Position', () => {
    expect(ok(addItem(set(), ITEM_23, SMALL_23)).manualTotalCents).toBe(MANUAL);
  });

  it('nach einer anderen Menge', () => {
    const draft = set();
    const lineId = draft.lines[0]?.lineId ?? '';
    expect(ok(changeQuantity(draft, lineId, 1)).manualTotalCents).toBe(MANUAL);
  });

  it('nach dem Entfernen einer von zwei Positionen', () => {
    const draft = ok(addItem(set(), ITEM_23, SMALL_23));
    const second = draft.lines[1]?.lineId ?? '';
    expect(ok(removeLine(draft, second)).manualTotalCents).toBe(MANUAL);
  });

  it('nach dem Wechsel der Bestellart (Abholung → Mitnehmen → Lieferung)', () => {
    const takeaway = setOrderType(set(), 'takeaway');
    const delivery = setOrderType(takeaway, 'delivery');

    expect(takeaway.manualTotalCents).toBe(MANUAL);
    expect(delivery.manualTotalCents).toBe(MANUAL);
  });

  it('nach einem anderen Ort', () => {
    const draft = ok(setManualTotal(completeDelivery(), MANUAL));
    expect(ok(setPlace(draft, NEUDORF)).manualTotalCents).toBe(MANUAL);
  });

  it('der Vorschau-Entwurf trägt nach der Änderung weiter denselben Betrag', () => {
    const quote = quoteDraftOf(ok(addItem(set(), ITEM_23, SMALL_23)));
    expect(quote).toMatchObject({ manual_total_cents: MANUAL });
  });
});
