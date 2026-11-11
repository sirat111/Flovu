import { describe, expect, it } from 'vitest';
import {
  CreateOrderBodySchema,
  CreateOrderInputSchema,
  OrderQuoteDraftSchema,
  RescheduleOrderBodySchema,
  RescheduleOrderInputSchema,
  RescheduleOrderResultSchema,
} from '@fluvo/schemas';

// Zeit am Eingang von `createOrder` (FA-05): eine Dauer oder eine Wunschzeit, nie beides. Die Wunschzeit ist
// die Wanduhr des Restaurants; in UTC rechnet nur der Server, das Tablet rechnet nicht.

const ITEM = {
  item_id: '0a11ce00-0000-4000-8000-000000000001',
  variant_id: '0a11ce00-0000-4000-8000-000000000002',
  quantity: 1,
};
const BASE = {
  order_type: 'pickup',
  channel: 'manual',
  actor: 'user:0a11ce00-0000-4000-8000-000000000003',
  idempotency_key: 'time-key',
  items: [ITEM],
} as const;
const REQUESTED = { date: '2026-11-07', time: '19:00' };

describe('the time at the entrance of createOrder', () => {
  it('takes a duration in whole minutes, or none', () => {
    expect(CreateOrderInputSchema.safeParse(BASE).success).toBe(true);
    expect(CreateOrderInputSchema.safeParse({ ...BASE, confirmed_minutes: 45 }).success).toBe(true);
    for (const minutes of [0, -15, 12.5, '45', null]) {
      expect(
        CreateOrderInputSchema.safeParse({ ...BASE, confirmed_minutes: minutes }).success,
      ).toBe(false);
    }
  });

  it('takes a requested time as date and clock of the restaurant', () => {
    expect(CreateOrderInputSchema.safeParse({ ...BASE, requested_time: REQUESTED }).success).toBe(
      true,
    );
    for (const requested of [
      { date: '2026-13-45', time: '19:00' },
      { date: '2026-11-07', time: '25:00' },
      { date: '2026-11-07', time: null },
      { date: '2026-11-07' },
      '2026-11-07T18:00:00.000Z',
    ]) {
      expect(CreateOrderInputSchema.safeParse({ ...BASE, requested_time: requested }).success).toBe(
        false,
      );
    }
  });

  it('rejects a duration together with a requested time, on the route as well', () => {
    const both = { confirmed_minutes: 45, requested_time: REQUESTED };
    expect(CreateOrderInputSchema.safeParse({ ...BASE, ...both }).success).toBe(false);
    const { channel: _channel, actor: _actor, ...body } = BASE;
    expect(CreateOrderBodySchema.safeParse({ ...body, confirmed_minutes: 45 }).success).toBe(true);
    expect(CreateOrderBodySchema.safeParse({ ...body, requested_time: REQUESTED }).success).toBe(
      true,
    );
    expect(CreateOrderBodySchema.safeParse({ ...body, ...both }).success).toBe(false);
  });

  it('lets the preview ask with the day alone: the time may still be open', () => {
    const draft = { order_type: 'pickup', items: [ITEM] };
    expect(
      OrderQuoteDraftSchema.safeParse({
        ...draft,
        requested_time: { date: '2026-11-07', time: null },
      }).success,
    ).toBe(true);
    expect(OrderQuoteDraftSchema.safeParse({ ...draft, requested_time: REQUESTED }).success).toBe(
      true,
    );
  });

  it('keeps a chosen duration out of the preview: it changes no amount', () => {
    expect(
      OrderQuoteDraftSchema.safeParse({
        order_type: 'pickup',
        items: [ITEM],
        confirmed_minutes: 45,
      }).success,
    ).toBe(false);
  });
});

describe('rescheduleOrder', () => {
  const COMMAND = {
    order_id: '0a11ce00-0000-4000-8000-000000000010',
    role: 'annahme',
    actor: 'user:0a11ce00-0000-4000-8000-000000000003',
    idempotency_key: 'reschedule-key',
  } as const;

  it('takes a duration or a clock, exactly one of them', () => {
    expect(
      RescheduleOrderInputSchema.safeParse({ ...COMMAND, confirmed_minutes: 45 }).success,
    ).toBe(true);
    expect(
      RescheduleOrderInputSchema.safeParse({ ...COMMAND, requested_clock: '19:30' }).success,
    ).toBe(true);
    expect(RescheduleOrderInputSchema.safeParse(COMMAND).success).toBe(false);
    expect(
      RescheduleOrderInputSchema.safeParse({
        ...COMMAND,
        confirmed_minutes: 45,
        requested_clock: '19:30',
      }).success,
    ).toBe(false);
  });

  it('keeps role, actor and order out of the route body', () => {
    const body = { idempotency_key: 'reschedule-key', confirmed_minutes: 45 };
    expect(RescheduleOrderBodySchema.safeParse(body).success).toBe(true);
    for (const extra of [{ role: 'owner' }, { actor: 'x' }, { order_id: COMMAND.order_id }]) {
      expect(RescheduleOrderBodySchema.safeParse({ ...body, ...extra }).success).toBe(false);
    }
  });

  it('answers with changed or a code, never with a value', () => {
    expect(RescheduleOrderResultSchema.safeParse({ ok: true, changed: true }).success).toBe(true);
    for (const error of [
      'not_found',
      'not_open',
      'not_today',
      'time_past',
      'closed',
      'replay_mismatch',
      'invalid_input',
    ]) {
      expect(RescheduleOrderResultSchema.safeParse({ ok: false, error }).success).toBe(true);
    }
    expect(
      RescheduleOrderResultSchema.safeParse({ ok: true, changed: true, confirmed_minutes: 45 })
        .success,
    ).toBe(false);
  });
});
