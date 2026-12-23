import { describe, expect, it, vi } from 'vitest';
import type { AmendOrderBody, ChangeOrderNoteBody } from '@fluvo/schemas';
import { createOrdersApi } from './orders';

// Grenze der App zu `POST /orders/:id/amend` und `POST /orders/:id/note`. Beim Ändern zählt wie beim Anlegen
// (ADR 0043), ob der Ausgang SICHER ist: Alles, was die App nicht sicher versteht, ist `unclear`. In der
// Adresse steht nur die Bestell-ID, die Notiz nur im Body (Regel 8).

const ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000712';
const OK = {
  ok: true,
  order_id: ID,
  revision: 2,
  status: 'received',
  changed: true,
  warnings: [],
};
const BODY: AmendOrderBody = {
  idempotency_key: 'amend-1',
  items: [
    {
      item_id: '0a0a0a0a-0a0a-4a0a-8a0a-000000000001',
      variant_id: '0a0a0a0a-0a0a-4a0a-8a0a-000000000002',
      quantity: 1,
    },
  ],
};
const NOTE_BODY: ChangeOrderNoteBody = { idempotency_key: 'note-1', note: 'Hof links (erfunden)' };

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

function apiWith(fetchImpl: typeof fetch) {
  return createOrdersApi(fetchImpl);
}

describe('amendOrder', () => {
  it('sends the body by POST to the id, follows no redirect', async () => {
    const fetchImpl = answer(200, OK);

    await apiWith(fetchImpl).amendOrder(ID, BODY);

    expect(fetchImpl).toHaveBeenCalledWith(
      `/api/orders/${ID}/amend`,
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        body: JSON.stringify(BODY),
      }),
    );
  });

  it('a 200 with the state of each copy passes it on (FA-11: the changed bon is only offered)', async () => {
    const printCopies = [
      { copy_label: 'station', print: 'out' },
      { copy_label: 'fahrer_kunde', print: 'pending' },
    ];

    const result = await apiWith(answer(200, { ...OK, print_copies: printCopies })).amendOrder(
      ID,
      BODY,
    );

    expect(result).toEqual({
      status: 'ok',
      revision: 2,
      changed: true,
      warnings: [],
      printCopies,
    });
  });

  it('a 200 with the reprint notice of the server passes it on (ADR 0022 point 9)', async () => {
    const notice = {
      reason: 'amount',
      copies: 'both',
      from_total_cents: 1800,
      to_total_cents: 3300,
      notice_seq: 4,
    };

    const result = await apiWith(answer(200, { ...OK, reprint_notice: notice })).amendOrder(
      ID,
      BODY,
    );

    expect(result).toEqual({
      status: 'ok',
      revision: 2,
      changed: true,
      warnings: [],
      reprintNotice: notice,
    });
  });

  it('a 200 with a notice of an unknown reason is unclear, not a guess', async () => {
    const result = await apiWith(
      answer(200, {
        ...OK,
        reprint_notice: {
          reason: 'name',
          from_total_cents: 1800,
          to_total_cents: 1800,
          notice_seq: 4,
        },
      }),
    ).amendOrder(ID, BODY);

    expect(result).toEqual({ status: 'unclear' });
  });

  it('a 200 with an unknown copy state is unclear, not a guess', async () => {
    const result = await apiWith(
      answer(200, { ...OK, print_copies: [{ copy_label: 'station', print: 'printed' }] }),
    ).amendOrder(ID, BODY);

    expect(result).toEqual({ status: 'unclear' });
  });

  it('a 200 with the success form is ok, with revision, change and warnings', async () => {
    const result = await apiWith(
      answer(200, { ...OK, changed: false, warnings: ['below_minimum_order'] }),
    ).amendOrder(ID, BODY);

    expect(result).toEqual({
      status: 'ok',
      revision: 2,
      changed: false,
      warnings: ['below_minimum_order'],
    });
  });

  it.each([
    ['outside_delivery_area'],
    ['delivery_unavailable'],
    ['item_unavailable'],
    ['price_missing'],
    ['not_amendable'],
    ['revision_changed'],
    ['idempotency_key_reused'],
  ])('a 409 with %s is a safe rejection', async (error) => {
    const result = await apiWith(answer(409, { ok: false, error })).amendOrder(ID, BODY);

    expect(result).toEqual({ status: 'rejected', error, paths: [] });
  });

  it('a 400 is a safe rejection with field paths, never values', async () => {
    const result = await apiWith(
      answer(400, {
        error: 'invalid_input',
        issues: [{ path: 'delivery_address.street', code: 'too_small' }],
      }),
    ).amendOrder(ID, BODY);

    expect(result).toEqual({
      status: 'rejected',
      error: 'invalid_input',
      paths: ['delivery_address.street'],
    });
  });

  it('a 404 is a safe rejection: the order or a position is unknown to the server', async () => {
    const result = await apiWith(answer(404, { error: 'not_found' })).amendOrder(ID, BODY);

    expect(result).toEqual({ status: 'rejected', error: 'not_found', paths: [] });
  });

  it('a 404 without the code of the server is a general rejection', async () => {
    const result = await apiWith(answer(404, { oops: true })).amendOrder(ID, BODY);

    expect(result).toEqual({ status: 'rejected', error: 'unknown', paths: [] });
  });

  it('a foreign origin is a safe rejection', async () => {
    const result = await apiWith(answer(403, { error: 'forbidden_origin' })).amendOrder(ID, BODY);

    expect(result).toEqual({ status: 'rejected', error: 'forbidden_origin', paths: [] });
  });

  // The server checks the permission before it does anything: nothing was changed.
  it('a missing permission is a safe rejection', async () => {
    const result = await apiWith(answer(403, { error: 'forbidden' })).amendOrder(ID, BODY);

    expect(result).toEqual({ status: 'rejected', error: 'forbidden', paths: [] });
  });

  it('a 401 is session_expired', async () => {
    const result = await apiWith(answer(401, { error: 'unauthorized' })).amendOrder(ID, BODY);

    expect(result).toEqual({ status: 'session_expired' });
  });

  it.each<readonly [string, typeof fetch]>([
    ['a 500', answer(500, { error: 'internal' })],
    ['a 200 without the success form', answer(200, { ok: true })],
    ['a 200 that reports a failure', answer(200, { ok: false, error: 'not_amendable' })],
    ['a 409 with an unknown code', answer(409, { ok: false, error: 'something_new' })],
    ['a 403 without a code of the server', answer(403, { message: 'blocked by a proxy' })],
    ['a 502', answer(502, {})],
    ['a broken body', vi.fn(async () => Promise.resolve(new Response('kaputt', { status: 200 })))],
    ['a network failure', vi.fn(async () => Promise.reject(new TypeError('offline')))],
  ])('%s is unclear', async (_label, fetchImpl) => {
    expect(await apiWith(fetchImpl).amendOrder(ID, BODY)).toEqual({ status: 'unclear' });
  });
});

describe('changeOrderNote', () => {
  it('sends the note only in the body', async () => {
    const fetchImpl = answer(200, { ok: true, changed: true });

    await apiWith(fetchImpl).changeOrderNote(ID, NOTE_BODY);

    expect(fetchImpl).toHaveBeenCalledWith(
      `/api/orders/${ID}/note`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify(NOTE_BODY) }),
    );
  });

  it('a 200 with the success form carries changed', async () => {
    const result = await apiWith(answer(200, { ok: true, changed: false })).changeOrderNote(
      ID,
      NOTE_BODY,
    );

    expect(result).toEqual({ status: 'ok', changed: false });
  });

  it.each([['not_amendable'], ['replay_mismatch'], ['idempotency_key_reused']])(
    'a 409 names %s',
    async (error) => {
      const result = await apiWith(answer(409, { ok: false, error })).changeOrderNote(
        ID,
        NOTE_BODY,
      );

      expect(result).toEqual({ status: 'conflict', error });
    },
  );

  it('an unreadable 409 is a conflict without a code', async () => {
    const result = await apiWith(answer(409, { nonsense: 1 })).changeOrderNote(ID, NOTE_BODY);

    expect(result).toEqual({ status: 'conflict', error: null });
  });

  it('a 400 names the field paths', async () => {
    const result = await apiWith(
      answer(400, { error: 'invalid_input', issues: [{ path: 'note', code: 'too_big' }] }),
    ).changeOrderNote(ID, NOTE_BODY);

    expect(result).toEqual({ status: 'rejected', paths: ['note'] });
  });

  it.each<readonly [number, string]>([
    [404, 'not_found'],
    [403, 'forbidden'],
    [401, 'session_expired'],
    [500, 'error'],
  ])('a %i is %s', async (status, expected) => {
    const result = await apiWith(answer(status, { error: 'x' })).changeOrderNote(ID, NOTE_BODY);

    expect(result).toEqual({ status: expected });
  });

  it('a network failure is reported as such', async () => {
    const result = await apiWith(
      vi.fn(async () => Promise.reject(new TypeError('offline'))),
    ).changeOrderNote(ID, NOTE_BODY);

    expect(result).toEqual({ status: 'network' });
  });
});
