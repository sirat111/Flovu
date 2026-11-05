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
  chooseMinutes,
  chooseWhen,
  createDraft,
  quoteDraftOf,
  setPlace,
  setOrderType,
  setPreorderField,
  submitDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';

// Zeit im Entwurf (FA-05 Schritt 5 und 1c): die Wahl der Annahme, nie eine Rechnung. Eine frühere Umstellung
// bleibt nicht hängen: Ohne eigene Wahl gilt der Zonenwert des Servers, und ein neuer Ort oder eine andere
// Bestellart nimmt die Wahl zurück. Eine Vorbestellung schickt Datum und Uhrzeit, nie eine Dauer.

const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000f1';
const ITEM = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const VARIANT = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const TODAY = '2026-11-04';
const NORTH: DeliveryPlace = {
  place_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000001',
  zone_id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000001',
  postal_code: '99911',
  district: 'Altdorf (erfunden)',
  display_name: 'Altdorf (erfunden)',
};

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`Änderung abgelehnt: ${edit.reason}`);
  return edit.draft;
}

function withItem(type: OrderDraft['orderType'] = 'pickup'): OrderDraft {
  return ok(addItem(createDraft(DRAFT_ID, type), ITEM, VARIANT));
}

function bodyOf(
  draft: OrderDraft,
  extra: { readonly preselectedMinutes?: number } = {},
): CreateOrderBody {
  const submit = submitDraft(draft, null, extra);
  if (!submit.ok) throw new Error(`nicht abgeschickt: ${submit.reason}`);
  return submit.body;
}

describe('the duration in the draft', () => {
  it('starts without a choice of its own', () => {
    expect(createDraft(DRAFT_ID, 'delivery').time).toEqual({
      when: null,
      minutes: null,
      date: '',
      clock: '',
    });
  });

  it('sends the value of the server when nothing else was chosen', () => {
    const body = bodyOf(withItem(), { preselectedMinutes: 30 });
    expect(body).toMatchObject({ confirmed_minutes: 30 });
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
  });

  it('sends the chosen value instead', () => {
    const draft = ok(chooseMinutes(withItem(), 45));
    expect(bodyOf(draft, { preselectedMinutes: 30 })).toMatchObject({ confirmed_minutes: 45 });
  });

  it('sends no time when there is neither a choice nor a value', () => {
    expect(bodyOf(withItem())).not.toHaveProperty('confirmed_minutes');
  });

  it('forgets the choice when the place changes: a choice does not stick', () => {
    const delivery = ok(chooseMinutes(withItem('delivery'), 45));
    expect(ok(setPlace(delivery, NORTH)).time.minutes).toBeNull();
  });

  it('forgets the choice when the order type changes: the raster is another one', () => {
    const delivery = ok(chooseMinutes(withItem('delivery'), 45));
    expect(setOrderType(delivery, 'pickup').time.minutes).toBeNull();
  });

  it('asks for no new preview: a duration changes no amount', () => {
    const before = quoteDraftOf(withItem());
    expect(quoteDraftOf(ok(chooseMinutes(withItem(), 45)))).toEqual(before);
  });

  it('is not changed once the order is sent', () => {
    const submit = submitDraft(withItem(), null);
    if (!submit.ok) throw new Error('nicht abgeschickt');
    expect(chooseMinutes(submit.draft, 45)).toEqual({ ok: false, reason: 'locked' });
    expect(chooseWhen(submit.draft, 'preorder', TODAY)).toEqual({ ok: false, reason: 'locked' });
    expect(setPreorderField(submit.draft, 'clock', '19:00')).toEqual({
      ok: false,
      reason: 'locked',
    });
  });
});

describe('the pre-order in the draft', () => {
  const preorder = (draft: OrderDraft = withItem()) => ok(chooseWhen(draft, 'preorder', TODAY));

  it('fills the date with today and leaves the time empty', () => {
    expect(preorder().time).toMatchObject({ when: 'preorder', date: TODAY, clock: '' });
  });

  it('keeps a date chosen earlier when switching back and forth', () => {
    const chosen = ok(setPreorderField(preorder(), 'date', '2026-11-07'));
    const back = ok(chooseWhen(chosen, 'minutes', TODAY));
    expect(ok(chooseWhen(back, 'preorder', TODAY)).time.date).toBe('2026-11-07');
  });

  it('asks the preview with the day alone, and with the time once it is there', () => {
    const day = preorder();
    const draft = quoteDraftOf(day);
    expect(draft).toMatchObject({ requested_time: { date: TODAY, time: null } });
    expect(OrderQuoteDraftSchema.safeParse(draft).success).toBe(true);
    const full = quoteDraftOf(ok(setPreorderField(day, 'clock', '19:00')));
    expect(full).toMatchObject({ requested_time: { date: TODAY, time: '19:00' } });
    expect(OrderQuoteDraftSchema.safeParse(full).success).toBe(true);
  });

  it('asks the preview without a requested time while the date field is empty', () => {
    const empty = ok(setPreorderField(preorder(), 'date', ''));
    expect(quoteDraftOf(empty)).not.toHaveProperty('requested_time');
  });

  it('sends date and time, never a duration', () => {
    const full = ok(setPreorderField(ok(chooseMinutes(preorder(), 30)), 'clock', '19:00'));
    const body = bodyOf(full, { preselectedMinutes: 30 });
    expect(body).toMatchObject({ requested_time: { date: TODAY, time: '19:00' } });
    expect(body).not.toHaveProperty('confirmed_minutes');
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
  });

  it('asks the preview and creates with left-out ingredients beside the time', () => {
    const removal = '0b8b0b8b-0b8b-4b8b-8b8b-000000000001';
    const base = withItem();
    const line = base.lines[0];
    if (line === undefined) throw new Error('test setup: Position');
    const without: OrderDraft = {
      ...base,
      lines: [{ ...line, removedIngredientIds: [removal] }],
    };
    const full = ok(setPreorderField(preorder(without), 'clock', '19:00'));
    const quote = quoteDraftOf(full);
    expect(quote).toMatchObject({
      items: [{ removed_ingredient_ids: [removal] }],
      requested_time: { date: TODAY, time: '19:00' },
    });
    expect(OrderQuoteDraftSchema.safeParse(quote).success).toBe(true);
    const body = bodyOf(full);
    expect(body).toMatchObject({
      items: [{ removed_ingredient_ids: [removal] }],
      requested_time: { date: TODAY, time: '19:00' },
    });
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
  });

  it('goes out for no duration choice: back on duration the requested time stays home', () => {
    const full = ok(setPreorderField(preorder(), 'clock', '19:00'));
    const back = ok(chooseWhen(full, 'minutes', TODAY));
    expect(quoteDraftOf(back)).not.toHaveProperty('requested_time');
    expect(bodyOf(back)).not.toHaveProperty('requested_time');
  });

  it('is not sent without a time or a date', () => {
    expect(submitDraft(preorder(), null)).toEqual({ ok: false, reason: 'time' });
    expect(submitDraft(ok(setPreorderField(preorder(), 'date', '')), null)).toEqual({
      ok: false,
      reason: 'time',
    });
  });

  it('a rejected time gives way as soon as date or time change', () => {
    const full = ok(setPreorderField(preorder(), 'clock', '19:00'));
    const submit = submitDraft(full, null);
    if (!submit.ok) throw new Error('nicht abgeschickt');
    const outcome: CreateOrderOutcome = {
      status: 'rejected',
      error: 'requested_time_past',
      paths: [],
    };
    const rejected = applySendOutcome(submit.draft, submit.body, outcome);
    expect(rejected.submission).toMatchObject({
      kind: 'editing',
      rejection: { error: 'requested_time_past' },
    });
    expect(rejected.step).toBe('customer');
    expect(ok(setPreorderField(rejected, 'clock', '20:00')).submission).toMatchObject({
      rejection: null,
    });
  });

  it('a closed time gives way the same way', () => {
    const full = ok(setPreorderField(preorder(), 'clock', '15:00'));
    const submit = submitDraft(full, null);
    if (!submit.ok) throw new Error('nicht abgeschickt');
    const rejected = applySendOutcome(submit.draft, submit.body, {
      status: 'rejected',
      error: 'closed',
      paths: [],
    });
    expect(ok(setPreorderField(rejected, 'date', '2026-11-07')).submission).toMatchObject({
      rejection: null,
    });
  });
});
