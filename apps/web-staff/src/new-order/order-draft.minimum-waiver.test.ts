import { describe, expect, it } from 'vitest';
import { CreateOrderBodySchema, type CreateOrderBody, type DeliveryPlace } from '@fluvo/schemas';
import {
  addItem,
  applySendOutcome,
  canWaiveMinimum,
  createDraft,
  observeBusinessDay,
  openDraft,
  emptyDrafts,
  setAddressField,
  setCustomerField,
  setPlace,
  submitDraft,
  updateDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';

// Ausnahme vom Mindestbestellwert (FA-05 Ausnahme 4b): Erst nach der Bestätigung „Trotzdem anlegen“
// trägt der Body einer Lieferung `waive_minimum_order: true`. Ein abgeschickter Body bleibt, wie er
// ist: „Erneut versuchen“ schickt ihn identisch (ADR 0043). Nach einer sicheren Ablehnung „unter dem
// Mindestbestellwert“ gibt es einen neuen Schlüssel, und die Ausnahme ist möglich. Ein gesperrter,
// sendender, angelegter oder vom Vortag mitgenommener Entwurf bietet keine Ausnahme an. Erfundene
// Testdaten.

const DRAFT_A = '0a1a0a1a-0a1a-4a1a-8a1a-00000000000a';
const ITEM_23 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000023';
const LARGE_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002302';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000042';

const ALTDORF: DeliveryPlace = {
  place_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000001',
  zone_id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000001',
  postal_code: '99911',
  district: 'Altdorf (erfunden)',
  display_name: 'Altdorf (erfunden)',
};

const WAIVE = { waiveMinimumOrder: true } as const;

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: edit failed (${edit.reason})`);
  return edit.draft;
}

function completeDelivery(): OrderDraft {
  let draft = ok(addItem(createDraft(DRAFT_A, 'delivery'), ITEM_23, LARGE_23));
  draft = ok(setPlace(draft, ALTDORF));
  draft = ok(setAddressField(draft, 'street', 'Linienweg (erfunden)'));
  draft = ok(setAddressField(draft, 'houseNumber', '7a'));
  return ok(setCustomerField(draft, 'phone', '+49 30 23125 402'));
}

function sent(
  draft: OrderDraft,
  options?: { readonly waiveMinimumOrder?: true },
): { readonly draft: OrderDraft; readonly body: CreateOrderBody } {
  const result = submitDraft(draft, null, options);
  if (!result.ok) throw new Error(`test setup: submit failed (${result.reason})`);
  return result;
}

describe('submitDraft — the minimum order waiver goes only into a confirmed delivery body', () => {
  it('never carries the field without the confirmation', () => {
    const { body } = sent(completeDelivery());
    expect(body).not.toHaveProperty('waive_minimum_order');
  });

  it('carries waive_minimum_order: true on a delivery after the confirmation, valid for the route', () => {
    const { body } = sent(completeDelivery(), WAIVE);
    expect(body).toMatchObject({ order_type: 'delivery', waive_minimum_order: true });
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
  });

  it.each(['pickup', 'takeaway'] as const)('never carries the field on %s', (orderType) => {
    const draft = ok(addItem(createDraft(DRAFT_A, orderType), ITEM_23, LARGE_23));
    const { body } = sent(draft, WAIVE);
    expect(body).not.toHaveProperty('waive_minimum_order');
  });

  it('keeps the field in the sending and the locked body; a retry sends the identical body', () => {
    const first = sent(completeDelivery(), WAIVE);
    expect(first.draft.submission).toMatchObject({ kind: 'sending', body: first.body });

    const locked = applySendOutcome(first.draft, first.body, { status: 'unclear' });
    expect(locked.submission).toMatchObject({ kind: 'locked', body: first.body });

    // „Erneut versuchen“ fragt nicht erneut: derselbe Body, mit dem Feld.
    const retry = sent(locked);
    expect(retry.body).toBe(first.body);
    expect(retry.body).toMatchObject({ waive_minimum_order: true });
  });

  it('a retry of a body sent without the waiver stays without it', () => {
    const first = sent(completeDelivery());
    const locked = applySendOutcome(first.draft, first.body, { status: 'unclear' });
    const retry = sent(locked, WAIVE);
    expect(retry.body).toBe(first.body);
    expect(retry.body).not.toHaveProperty('waive_minimum_order');
  });

  it('after a safe below_minimum_order on the first send: new key, and the waiver becomes possible', () => {
    const first = sent(completeDelivery());
    const rejected = applySendOutcome(first.draft, first.body, {
      status: 'rejected',
      error: 'below_minimum_order',
      paths: [],
    });

    expect(canWaiveMinimum(rejected)).toBe(true);
    const second = sent(rejected, WAIVE);
    expect(second.body.idempotency_key).not.toBe(first.body.idempotency_key);
    expect(second.body).toMatchObject({ waive_minimum_order: true });
  });
});

describe('canWaiveMinimum — only an editable delivery of today offers the waiver', () => {
  it('offers it for an editable delivery', () => {
    expect(canWaiveMinimum(completeDelivery())).toBe(true);
  });

  it('does not offer it for pickup or takeaway', () => {
    expect(canWaiveMinimum(createDraft(DRAFT_A, 'pickup'))).toBe(false);
    expect(canWaiveMinimum(createDraft(DRAFT_A, 'takeaway'))).toBe(false);
  });

  it('does not offer it while sending, when locked or once created', () => {
    const first = sent(completeDelivery());
    expect(canWaiveMinimum(first.draft)).toBe(false);
    expect(canWaiveMinimum(applySendOutcome(first.draft, first.body, { status: 'unclear' }))).toBe(
      false,
    );
    expect(
      canWaiveMinimum(
        applySendOutcome(first.draft, first.body, {
          status: 'created',
          orderId: ORDER_ID,
          orderNumber: '0042',
        }),
      ),
    ).toBe(false);
  });

  it('does not offer it for a draft carried over from the previous business day', () => {
    const first = sent(completeDelivery());
    let state = observeBusinessDay(openDraft(emptyDrafts(), DRAFT_A, 'delivery'), '2026-10-06');
    state = updateDraft(state, DRAFT_A, () => first.draft);
    state = observeBusinessDay(state, '2026-10-07');
    const carried = state.drafts[0];
    if (carried === undefined) throw new Error('test setup: carried draft');
    expect(carried.carriedFrom).toBe('2026-10-06');
    expect(canWaiveMinimum(carried)).toBe(false);
  });
});
