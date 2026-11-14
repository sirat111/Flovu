import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer das EventDispatch-Schema. Bildet eine Zeile der Tabelle event_dispatch
// ab (K5 DB 2.3): tenant_id, event_id, status, dispatched_at. Diskriminierte Union ueber `status`:
// `pending` ohne dispatched_at, `dispatched` mit Pflicht-dispatched_at. `.strict`: keine unbekannten
// Felder. Geprueft werden diese Grenzen: tenant_id Pflicht, dispatched_at an Status gekoppelt, strict.
import {
  DispatchErrorCodeSchema,
  DispatchedEventSchema,
  EventDispatchSchema,
  EventDispatchStatusSchema,
  SqlStateSchema,
} from '@fluvo/schemas';

// Erfundene, erkennbar unechte IDs.
const EVENT_ID = '44444444-4444-4444-8444-444444444444';
const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const WHEN = '2026-10-06T10:00:00.000Z';

describe('EventDispatchStatusSchema', () => {
  it('accepts pending and dispatched', () => {
    expect(EventDispatchStatusSchema.safeParse('pending').success).toBe(true);
    expect(EventDispatchStatusSchema.safeParse('dispatched').success).toBe(true);
  });

  it('accepts failed, the visible end state after the last attempt (ADR 0056)', () => {
    expect(EventDispatchStatusSchema.safeParse('failed').success).toBe(true);
  });

  it('knows exactly the three states of the database check', () => {
    expect(EventDispatchStatusSchema.options).toEqual(['pending', 'dispatched', 'failed']);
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

  it('accepts a failed row without dispatched_at', () => {
    const result = EventDispatchSchema.safeParse({
      tenant_id: TENANT_ID,
      event_id: EVENT_ID,
      status: 'failed',
    });
    expect(result.success).toBe(true);
  });

  it('rejects a failed row that carries dispatched_at', () => {
    const result = EventDispatchSchema.safeParse({
      tenant_id: TENANT_ID,
      event_id: EVENT_ID,
      status: 'failed',
      dispatched_at: WHEN,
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

// Fehlercode einer gescheiterten Zustellung: nur ein kurzer Code, nie eine Meldung. Dasselbe Muster wie
// der CHECK `event_dispatch_last_error_code_ck` (Migration 0035).
describe('DispatchErrorCodeSchema', () => {
  it('accepts short codes of letters, digits and _ . : -', () => {
    for (const code of ['handler_failed', 'Error', 'printing:timeout', 'a.b-c_1', 'x'.repeat(64)]) {
      expect(DispatchErrorCodeSchema.safeParse(code).success).toBe(true);
    }
  });

  it('rejects an empty code and one longer than 64 characters', () => {
    expect(DispatchErrorCodeSchema.safeParse('').success).toBe(false);
    expect(DispatchErrorCodeSchema.safeParse('x'.repeat(65)).success).toBe(false);
  });

  it('rejects anything that looks like a message: spaces, plus sign, umlauts, line breaks', () => {
    for (const text of [
      'Bon fuer Erika Mustermann',
      '+4930231250999',
      'Drucker_für_Küche',
      'handler_failed\n',
      'handler_failed\nErika',
    ]) {
      expect(DispatchErrorCodeSchema.safeParse(text).success).toBe(false);
    }
  });
});

// SQLSTATE, wie Postgres ihn schreibt: zwei Zeichen Klasse aus der Liste der Postgres-Klassen, drei
// Zeichen Unterklasse. Eine Definition fuer Bericht, Log und Betreiber-Ausgabe; ein Node-Fehlercode oder
// ein erfundenes Wort aus fuenf Grossbuchstaben darf nicht als SQLSTATE durchgehen (Regel 8).
describe('SqlStateSchema', () => {
  it('accepts SQLSTATEs of the numeric classes and of the Postgres letter classes', () => {
    for (const code of [
      '00000',
      '23505',
      '40001',
      '42P01',
      '55P03',
      '57P01',
      'F0000',
      'HV000',
      'P0001',
      'XX000',
    ]) {
      expect(SqlStateSchema.safeParse(code).success).toBe(true);
    }
  });

  it('accepts SQLSTATEs of the classes with a letter in the second place and of class 72', () => {
    for (const code of ['0A000', '3D000', '2BP01', '72000']) {
      expect(SqlStateSchema.safeParse(code).success).toBe(true);
    }
  });

  it('still rejects Node codes and invented words of five capitals', () => {
    for (const code of ['EPIPE', 'EPERM', 'MEIER', 'ECONNREFUSED']) {
      expect(SqlStateSchema.safeParse(code).success).toBe(false);
    }
  });

  it('rejects Node codes, invented words and malformed values', () => {
    for (const code of [
      'EPIPE',
      'EPERM',
      'MEIER',
      'ECONNREFUSED',
      '6A000',
      'P1000',
      '2350',
      '235050',
      '23505\n',
      'abcde',
      '',
    ]) {
      expect(SqlStateSchema.safeParse(code).success).toBe(false);
    }
    expect(SqlStateSchema.safeParse(23505).success).toBe(false);
  });
});

// Ereignis, wie der Verteiler es den Handlern uebergibt. Kennungen wie ueberall als UUID geprueft, nicht
// nur in GUID-Form.
describe('DispatchedEventSchema', () => {
  const ORDER_ID = '22222222-2222-4222-8222-222222222222';
  // GUID-Form ohne gueltige UUID-Version (0) und Variante: von z.guid() angenommen, von z.uuid() nicht.
  const GUID_NOT_UUID = '12345678-1234-0234-0234-123456789abc';
  const valid = {
    id: EVENT_ID,
    tenant_id: TENANT_ID,
    type: 'order.created',
    order_id: ORDER_ID,
    seq: 1,
    payload: { revision: 1 },
    actor: 'system',
    occurred_at: WHEN,
  };

  it('accepts an event with UUID identifiers, and one without an order', () => {
    expect(DispatchedEventSchema.safeParse(valid).success).toBe(true);
    expect(
      DispatchedEventSchema.safeParse({
        ...valid,
        type: 'consent.recorded',
        order_id: null,
        seq: null,
        payload: null,
      }).success,
    ).toBe(true);
  });

  it('rejects an id, tenant_id or order_id that is a GUID but no UUID', () => {
    for (const field of ['id', 'tenant_id', 'order_id'] as const) {
      expect(DispatchedEventSchema.safeParse({ ...valid, [field]: GUID_NOT_UUID }).success).toBe(
        false,
      );
    }
  });

  it('rejects an unknown event type and a payload that is no object', () => {
    expect(DispatchedEventSchema.safeParse({ ...valid, type: 'legacy.unknown_kind' }).success).toBe(
      false,
    );
    expect(DispatchedEventSchema.safeParse({ ...valid, payload: [1, 2] }).success).toBe(false);
  });
});
