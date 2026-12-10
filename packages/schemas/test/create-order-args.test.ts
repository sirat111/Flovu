import { describe, expect, it } from 'vitest';
import {
  CreateOrderArgsSchema,
  CreateOrderCheckSchema,
  OrderCheckAnswerSchema,
  OrderCheckOutcomeSchema,
} from '@fluvo/schemas';

// Die Argumente von `create_order` (ADR 0070 Punkt 3): Nach dem Ja nennt die KI nur die Nummer des Angebots. Summe,
// Schluessel, Gespraech, Akteur, Kanal und Positionen setzt der Server oder stehen im Angebot; ein Feld dafuer in den
// Argumenten ist ein Fehler der KI. Jeder Fall prueft zuerst, dass die Nummer allein angenommen wird: Ein Schema, das
// gar nichts annimmt, besteht diese Tests nicht. Erfundene Werte.

const QUOTE_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_ID = '66666666-6666-4666-8666-666666666666';

function accepts(args: unknown): boolean {
  return CreateOrderArgsSchema.safeParse(args).success;
}

describe('CreateOrderArgsSchema', () => {
  it('accepts only the number of the quote', () => {
    expect(accepts({ quote_id: QUOTE_ID })).toBe(true);
  });

  it('accepts the number in upper case as well', () => {
    expect(accepts({ quote_id: QUOTE_ID.toUpperCase() })).toBe(true);
  });

  it.each([
    ['expected_total_cents', 2400],
    ['total_cents', 2400],
    ['idempotency_key', `quote:${QUOTE_ID}`],
    ['conversation_ref', OTHER_ID],
    ['actor', 'voice'],
    ['channel', 'voice'],
    ['acknowledged', true],
    ['contact_phone', '+49 30 23125 431'],
    ['items', []],
    ['order_id', OTHER_ID],
  ] as const)('rejects the field %s next to the number', (field, value) => {
    expect(accepts({ quote_id: QUOTE_ID })).toBe(true);
    expect(accepts({ quote_id: QUOTE_ID, [field]: value })).toBe(false);
  });

  it.each([
    ['no number', {}],
    ['a number that is no uuid', { quote_id: 'angebot-1' }],
    ['an empty number', { quote_id: '' }],
    ['a number that is no string', { quote_id: 42 }],
    ['arguments that are no object', null],
    ['a list', [QUOTE_ID]],
  ] as const)('rejects %s', (_label, args) => {
    expect(accepts({ quote_id: QUOTE_ID })).toBe(true);
    expect(accepts(args)).toBe(false);
  });
});

// Lehnt der Kern das Anlegen aus einem Angebot ab — ein Artikel ist seit dem Vorlesen nicht mehr verfuegbar, die Zone
// hat sich geaendert, nach einer Preisaenderung ist die Grenze der Angebote erreicht —, ist das ein erwartbares Ergebnis
// mit dem Code des Kerns, kein Fehler: Die KI uebergibt mit eigenem Satz.
describe('CreateOrderCheckSchema: order_rejected', () => {
  it.each(['item_unavailable', 'outside_delivery_area', 'quote_limit_reached', 'combo_mismatch'])(
    'carries the code %s of the core',
    (reason) => {
      expect(
        CreateOrderCheckSchema.safeParse({
          outcome: 'order_rejected',
          next_step: 'hand_to_human',
          reason,
        }).success,
      ).toBe(true);
    },
  );

  it.each(['total_changed', 'day_closed', 'Artikel weg', ''])(
    'refuses %j as a reason',
    (reason) => {
      expect(
        CreateOrderCheckSchema.safeParse({
          outcome: 'order_rejected',
          next_step: 'hand_to_human',
          reason,
        }).success,
      ).toBe(false);
    },
  );

  it('is an answer of create_order that hands over with a sentence', () => {
    const answer = {
      ok: true,
      tool: 'create_order',
      result: { outcome: 'order_rejected', next_step: 'hand_to_human', reason: 'item_unavailable' },
      next_step: 'hand_to_human',
      say: 'Das kann ich so leider nicht aufnehmen. Ich verbinde Sie mit dem Restaurant.',
    };
    expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(true);
    expect(OrderCheckOutcomeSchema.safeParse('order_rejected').success).toBe(true);
  });
});
