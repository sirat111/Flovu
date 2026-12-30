import { describe, expect, it } from 'vitest';
import {
  OrderEventTypeSchema,
  OWNER_LOG_AREA,
  OwnerLogChangeSchema,
  OwnerLogEntrySchema,
  OwnerLogEventTypeSchema,
  OwnerLogOperatorStepSchema,
  type OrderEventType,
} from '@fluvo/schemas';

// Der Inhaber sieht im Protokoll jede Handlung des Betreibers, nicht nur Betreten und Verlassen (ADR 0075 Punkt 4,
// Nachtrag 2026-12-25). Erfundene IDs.

// Arten, die im Protokoll fehlen, weil sie nie eine Handlung des Betreibers im Betrieb sind; je Art der Grund. Diese
// Liste ist die Entscheidung: Eine neue Ereignisart, die weder im Protokoll noch hier steht, macht den Test rot. Schreibt
// der Betreiber doch eine davon, weist `appendOrderEvent` sie ab.
//
// Abschluss und Öffnen des Tages stehen im Protokoll (ADR 0082 Punkt 9) und bleiben dem Betreiber trotzdem verschlossen:
// Hier hält ihn nicht `appendOrderEvent` auf, sondern Route und Kern
// (`close-business-day-operator.db.test.ts` im Kern, `operator-blocked-actions.db.test.ts` an der Route).
const NEVER_BY_OPERATOR: Readonly<Partial<Record<OrderEventType, string>>> = {
  'order.printed_unacknowledged': 'löst flovu selbst aus',
  'counter.settlement_confirmed': 'Kasse, für den Betreiber gesperrt',
  'staff.signed_in': 'Anmeldung einer Person',
  'auth.failed': 'Anmeldung einer Person',
  'auth.locked': 'Anmeldung einer Person',
  'invitation.created': 'Geräte und Personen, für den Betreiber gesperrt',
  'invitation.redeemed': 'Geräte und Personen, für den Betreiber gesperrt',
  'consent.revoked': 'Löschung, für den Betreiber gesperrt',
  'customer_data.erased': 'Löschung, für den Betreiber gesperrt',
  'voice_intake.device_unreachable': 'schreibt der Server selbst, keine Handlung einer Person',
  'tenant.created': 'Befehl auf dem Server, kein Zugriff auf den Betrieb',
  'tenant.area_code_changed': 'Befehl auf dem Server, kein Zugriff auf den Betrieb',
  'tenant.transfer_phone_changed': 'für den Betreiber gesperrt',
  'tenant.large_order_changed': 'für den Betreiber gesperrt',
  'tenant.website_limits_changed': 'für den Betreiber gesperrt',
};

const ORDER = { id: 'aaaaaaaa-0000-4000-8000-000000000282', number: '0412' };

const row = (change: Record<string, unknown>, area: string) => ({
  id: 'bbbbbbbb-0000-4000-8000-000000000282',
  at: '2026-12-14T09:00:00.000Z',
  area,
  actor: { kind: 'operator', name: null, role: null },
  warning_confirmed: false,
  change,
});

describe('every event kind is decided for the owner log', () => {
  it('stands in the log or on the list of kinds the operator never writes, never on both', () => {
    const outside = OrderEventTypeSchema.options.filter(
      (type) => !OwnerLogEventTypeSchema.safeParse(type).success,
    );
    expect([...outside].sort()).toEqual(Object.keys(NEVER_BY_OPERATOR).sort());
  });
});

describe('a step of an order done by the operator', () => {
  const STEPS = [
    'order.acknowledged',
    'order.delivered',
    'order.handed_over',
    'order.note_changed',
    'order.time_changed',
    'order.delivery_address_completed',
    'order.reprint_decision',
    'order.reprinted',
    'order.changed_bon_requested',
    'consent.recorded',
  ] as const;

  it('names the steps that stand in the log only by the hand of the operator', () => {
    expect([...OwnerLogOperatorStepSchema.options].sort()).toEqual([...STEPS].sort());
  });

  it.each(STEPS)('%s belongs to the orders and carries only the order', (type) => {
    expect(OWNER_LOG_AREA[type]).toBe('orders');
    const change = { type, order: ORDER };
    expect(OwnerLogChangeSchema.parse(change)).toEqual(change);
    expect(OwnerLogEntrySchema.safeParse(row(change, 'orders')).success).toBe(true);
    for (const extra of [
      { note: 'Klingel defekt (erfunden)' },
      { contact_name: 'Testkundin (erfunden)' },
      { decision: 'yes' },
      { total_cents: 1500 },
    ]) {
      expect(OwnerLogChangeSchema.safeParse({ ...change, ...extra }).success).toBe(false);
    }
  });
});

describe('an order created', () => {
  const created = { type: 'order.created', order: ORDER, combos: [] };

  it('says whether its total was set by hand', () => {
    for (const manual_total of [true, false]) {
      expect(OwnerLogChangeSchema.parse({ ...created, manual_total })).toEqual({
        ...created,
        manual_total,
      });
    }
  });

  // Ein Server von vorher nennt nur Anlagen mit Gesamtpreis von Hand und kennt das Feld nicht.
  it('reads a row without the field as a total set by hand', () => {
    expect(OwnerLogChangeSchema.parse(created)).toEqual({ ...created, manual_total: true });
  });
});

describe('changed contact data of the restaurant', () => {
  it('names only which fields changed, never a value', () => {
    const change = { type: 'tenant.contact_changed', fields: ['phone', 'city'] };
    expect(OwnerLogChangeSchema.parse(change)).toEqual(change);
    expect(OwnerLogEntrySchema.safeParse(row(change, 'hours_zones')).success).toBe(true);
    expect(OwnerLogChangeSchema.safeParse({ ...change, phone: '+49 30 23125 476' }).success).toBe(
      false,
    );
    expect(OwnerLogChangeSchema.safeParse({ ...change, fields: [] }).success).toBe(false);
  });
});
