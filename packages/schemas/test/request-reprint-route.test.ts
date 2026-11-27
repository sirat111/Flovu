import { describe, expect, it } from 'vitest';
import {
  RequestReprintBodySchema,
  RequestReprintRefusalSchema,
  RequestReprintResponseSchema,
} from '@fluvo/schemas';

// HTTP-Grenze des Nachdrucks (FA-06 4d): `POST /orders/:id/reprint`. Der Body nennt nur das Exemplar und den Schluessel
// des Tipps; Bestellung kommt aus dem Pfad, Restaurant und Akteur aus der Sitzung. Die Erfolgsantwort sagt nur, dass der
// Nachdruck angefordert ist, keinen Druckzustand. Erfundene IDs.

const body = { copy_label: 'station', idempotency_key: 'reprint-tap-1' } as const;

describe('RequestReprintBodySchema', () => {
  it.each(['station', 'fahrer_kunde', 'single'])('accepts the copy %s', (copy) => {
    expect(RequestReprintBodySchema.safeParse({ ...body, copy_label: copy }).success).toBe(true);
  });

  it.each<readonly [string, Record<string, unknown>]>([
    ['an actor', { actor: 'user:0a11ce00-0000-4000-8000-000000000086' }],
    ['a tenant', { tenant_id: '86868686-8686-4686-8686-868686868686' }],
    ['a role', { role: 'owner' }],
    ['an order id', { order_id: '86868686-8686-4686-8686-868686868686' }],
    ['an unknown field', { surprise: 1 }],
  ])('rejects %s in the body', (_label, extra) => {
    expect(RequestReprintBodySchema.safeParse({ ...body, ...extra }).success).toBe(false);
  });

  it('rejects an unknown copy', () => {
    expect(RequestReprintBodySchema.safeParse({ ...body, copy_label: 'kueche' }).success).toBe(
      false,
    );
  });

  it('requires the copy and the key', () => {
    expect(RequestReprintBodySchema.safeParse({ idempotency_key: 'k-1' }).success).toBe(false);
    expect(RequestReprintBodySchema.safeParse({ copy_label: 'single' }).success).toBe(false);
  });
});

describe('RequestReprintResponseSchema', () => {
  it('the success only says requested', () => {
    expect(RequestReprintResponseSchema.safeParse({ ok: true, requested: true }).success).toBe(
      true,
    );
  });

  it.each<readonly [string, Record<string, unknown>]>([
    ['a changed flag', { ok: true, requested: true, changed: true }],
    ['a print state', { ok: true, requested: true, status: 'queued' }],
    ['requested false', { ok: true, requested: false }],
  ])('the success carries no %s', (_label, answer) => {
    expect(RequestReprintResponseSchema.safeParse(answer).success).toBe(false);
  });

  it('knows every refusal of the route and of the command that answers 409', () => {
    expect([...RequestReprintRefusalSchema.options].sort()).toEqual(
      [
        'copy_not_for_order_type',
        'idempotency_key_reused',
        'no_printer',
        'not_acknowledged',
        'order_cancelled',
        'replay_mismatch',
        'reprint_copy_busy',
        'request_in_progress',
      ].sort(),
    );
    for (const error of RequestReprintRefusalSchema.options) {
      expect(RequestReprintResponseSchema.safeParse({ ok: false, error }).success).toBe(true);
    }
  });

  it('not_found and invalid_input are no refusal: they keep the generic 404 and 400 forms', () => {
    expect(RequestReprintRefusalSchema.safeParse('not_found').success).toBe(false);
    expect(RequestReprintRefusalSchema.safeParse('invalid_input').success).toBe(false);
  });
});
