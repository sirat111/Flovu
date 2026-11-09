import { describe, expect, it, vi } from 'vitest';
import type { RescheduleOrderBody } from '@fluvo/schemas';
import { createOrdersApi } from './orders';

// Grenze der App zu `GET` und `POST /orders/:id/time`: Jede Antwort wird am Schema geprüft, je Status ein
// typisiertes Ergebnis, nichts wird geworfen. In der Adresse steht nur die Bestell-ID.

const ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000731';
const BODY: RescheduleOrderBody = { idempotency_key: 'time-1', confirmed_minutes: 40 };
const OPTIONS = {
  kind: 'minutes',
  confirmed_minutes: 20,
  due_at: '2026-11-04T18:00:00.000Z',
  options: [{ minutes: 20, due_at: '2026-11-04T18:00:00.000Z' }],
};

function answer(status: number, body: unknown): typeof fetch {
  return vi.fn(async () =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
}

describe('getOrderTime', () => {
  it('reads the options of the server from the id', async () => {
    const fetchImpl = answer(200, OPTIONS);
    expect(await createOrdersApi(fetchImpl).getOrderTime(ID)).toEqual({
      status: 'ok',
      options: OPTIONS,
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      `/api/orders/${ID}/time`,
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it.each([
    [404, { error: 'not_found' }, 'not_found'],
    [409, { error: 'not_today' }, 'conflict'],
    [401, {}, 'session_expired'],
    [500, {}, 'error'],
  ])('answers %i as a typed result', async (status, body, expected) => {
    expect(await createOrdersApi(answer(status, body)).getOrderTime(ID)).toEqual({
      status: expected,
    });
  });

  it('a form it does not know is an error, never a list of times', async () => {
    expect(await createOrdersApi(answer(200, { kind: 'minutes' })).getOrderTime(ID)).toEqual({
      status: 'error',
    });
  });
});

describe('rescheduleOrder', () => {
  it('sends the body by POST to the id and follows no redirect', async () => {
    const fetchImpl = answer(200, { ok: true, changed: true });
    expect(await createOrdersApi(fetchImpl).rescheduleOrder(ID, BODY)).toEqual({
      status: 'ok',
      changed: true,
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      `/api/orders/${ID}/time`,
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        body: JSON.stringify(BODY),
      }),
    );
  });

  it('names the code of a 409', async () => {
    expect(
      await createOrdersApi(answer(409, { ok: false, error: 'time_past' })).rescheduleOrder(
        ID,
        BODY,
      ),
    ).toEqual({ status: 'conflict', error: 'time_past' });
    expect(
      await createOrdersApi(
        answer(409, { ok: false, error: 'idempotency_key_reused' }),
      ).rescheduleOrder(ID, BODY),
    ).toEqual({ status: 'conflict', error: 'idempotency_key_reused' });
    expect(await createOrdersApi(answer(409, { x: 1 })).rescheduleOrder(ID, BODY)).toEqual({
      status: 'conflict',
      error: null,
    });
  });

  it('names only field paths of a 400, never values', async () => {
    const body = {
      error: 'invalid_input',
      issues: [{ path: 'confirmed_minutes', code: 'invalid' }],
    };
    expect(await createOrdersApi(answer(400, body)).rescheduleOrder(ID, BODY)).toEqual({
      status: 'rejected',
      paths: ['confirmed_minutes'],
    });
  });

  it.each([
    [404, 'not_found'],
    [403, 'forbidden'],
    [401, 'session_expired'],
    [500, 'error'],
  ])('answers %i as a typed result', async (status, expected) => {
    expect(await createOrdersApi(answer(status, {})).rescheduleOrder(ID, BODY)).toEqual({
      status: expected,
    });
  });

  it('a 200 without the success form is an error, never a silent success', async () => {
    expect(await createOrdersApi(answer(200, { ok: true })).rescheduleOrder(ID, BODY)).toEqual({
      status: 'error',
    });
  });
});
