import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer das EventDispatch-Schema (AP-017). Bildet eine Zeile der Tabelle event_dispatch
// ab (K5 DB 2.3): tenant_id, event_id, status, dispatched_at. Diskriminierte Union ueber `status`:
// `pending` ohne dispatched_at, `dispatched` mit Pflicht-dispatched_at. `.strict`: keine unbekannten
// Felder. Rot zuerst fuer die neuen Grenzen (tenant_id Pflicht, dispatched_at an Status gekoppelt, strict).
import { EventDispatchSchema, EventDispatchStatusSchema } from '@fluvo/schemas';

// Erfundene, erkennbar unechte IDs.
const EVENT_ID = '44444444-4444-4444-8444-444444444444';
const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const WHEN = '2026-10-06T10:00:00.000Z';

describe('EventDispatchStatusSchema', () => {
  it('accepts pending and dispatched', () => {
    expect(EventDispatchStatusSchema.safeParse('pending').success).toBe(true);
    expect(EventDispatchStatusSchema.safeParse('dispatched').success).toBe(true);
  });

  it('rejects an unknown dispatch status', () => {
    expect(EventDispatchStatusSchema.safeParse('done').success).toBe(false);
  });
});

describe('EventDispatchSchema', () => {
  it('accepts a pending row (tenant_id, event_id) without dispatched_at', () => {
    const result = EventDispatchSchema.safeParse({
      tenant_id: TENANT_ID,
      event_id: EVENT_ID,
      status: 'pending',
    });
    expect(result.success).toBe(true);
  });

  it('accepts a dispatched row with dispatched_at', () => {
    const result = EventDispatchSchema.safeParse({
      tenant_id: TENANT_ID,
      event_id: EVENT_ID,
      status: 'dispatched',
      dispatched_at: WHEN,
    });
    expect(result.success).toBe(true);
  });

  it('rejects a dispatched row without dispatched_at', () => {
    const result = EventDispatchSchema.safeParse({
      tenant_id: TENANT_ID,
      event_id: EVENT_ID,
      status: 'dispatched',
    });
    expect(result.success).toBe(false);
  });

  it('rejects a pending row that carries dispatched_at', () => {
    const result = EventDispatchSchema.safeParse({
      tenant_id: TENANT_ID,
      event_id: EVENT_ID,
      status: 'pending',
      dispatched_at: WHEN,
    });
    expect(result.success).toBe(false);
  });

  it('rejects a row without tenant_id', () => {
    const result = EventDispatchSchema.safeParse({ event_id: EVENT_ID, status: 'pending' });
    expect(result.success).toBe(false);
  });

  it('rejects an unknown field (.strict)', () => {
    const result = EventDispatchSchema.safeParse({
      tenant_id: TENANT_ID,
      event_id: EVENT_ID,
      status: 'pending',
      bogus: 1,
    });
    expect(result.success).toBe(false);
  });

  it('rejects an unknown status', () => {
    const result = EventDispatchSchema.safeParse({
      tenant_id: TENANT_ID,
      event_id: EVENT_ID,
      status: 'done',
    });
    expect(result.success).toBe(false);
  });
});
