import { describe, expect, it } from 'vitest';
import {
  CancelReasonSchema,
  EndedUnpaidReasonSchema,
  HistoryActorKindSchema,
  OrderHistoryEntrySchema,
  OrderHistoryEventTypeSchema,
  type OrderHistoryEntry,
  type OrderHistoryEventType,
} from '@fluvo/schemas';
import { REASON_LABEL } from '../orders/reason-labels';
import { ENDED_WITHOUT_HANDOVER_LABEL } from '../orders/status-labels';
import { HISTORY_ACTOR_LABEL, historyEntryText, historyLine } from './history-labels';

// Verlauf als Text (Seite „Heute“, Detailblatt): jede Art des Verlaufs hat einen deutschen Satz, nie
// den Code; der Akteur erscheint nur als Art (KI, Mitarbeiter, Gerät, System), nie als Person (Q10);
// die Uhrzeit in der Zeitzone des Restaurants, nicht des Geräts. Die Funktion ist rein und über die
// Union erschöpfend: eine neue Art im Schema muss hier einen Text bekommen. Erfundene Testdaten.

const AT = '2026-10-06T15:55:00.000Z'; // 17:55 Europe/Berlin, 16:55 Europe/London

function entry(input: unknown): OrderHistoryEntry {
  // Die Testdaten müssen die Form haben, die der Server schicken darf.
  return OrderHistoryEntrySchema.parse(input);
}

// Ein Beispiel je Art. `Record` über die Art-Union: fehlt eine Art, meldet es der Typprüfer; der Test
// unten prüft es zusätzlich gegen die Zod-Liste.
const SAMPLE: Readonly<Record<OrderHistoryEventType, OrderHistoryEntry>> = {
  'order.created': entry({
    type: 'order.created',
    occurred_at: AT,
    actor_kind: 'voice',
    reason_code: null,
    channel: 'voice',
    manual_total: false,
  }),
  'order.acknowledged': entry({
    type: 'order.acknowledged',
    occurred_at: AT,
    actor_kind: 'staff',
    reason_code: null,
  }),
  'order.printed_unacknowledged': entry({
    type: 'order.printed_unacknowledged',
    occurred_at: AT,
    actor_kind: 'system',
    reason_code: null,
  }),
  'order.amended': entry({
    type: 'order.amended',
    occurred_at: AT,
    actor_kind: 'staff',
    reason_code: null,
    revision: 2,
    manual_total_cleared: false,
  }),
  'order.delivery_address_completed': entry({
    type: 'order.delivery_address_completed',
    occurred_at: AT,
    actor_kind: 'staff',
    reason_code: null,
  }),
  'order.note_changed': entry({
    type: 'order.note_changed',
    occurred_at: AT,
    actor_kind: 'staff',
    reason_code: null,
  }),
  'order.time_changed': entry({
    type: 'order.time_changed',
    occurred_at: AT,
    actor_kind: 'staff',
    reason_code: null,
  }),
  'order.delivered': entry({
    type: 'order.delivered',
    occurred_at: AT,
    actor_kind: 'device',
    reason_code: null,
  }),
  'order.handed_over': entry({
    type: 'order.handed_over',
    occurred_at: AT,
    actor_kind: 'staff',
    reason_code: null,
  }),
  'order.ended_unpaid': entry({
    type: 'order.ended_unpaid',
    occurred_at: AT,
    actor_kind: 'staff',
    reason_code: 'nicht_abgeholt',
  }),
  'order.cancelled': entry({
    type: 'order.cancelled',
    occurred_at: AT,
    actor_kind: 'staff',
    reason_code: 'kunde_abgesagt',
  }),
};

// Erschöpfung zur Übersetzungszeit: jede Variante der Union ist hier genannt.
function assertHandled(type: OrderHistoryEventType): string {
  switch (type) {
    case 'order.created':
    case 'order.acknowledged':
    case 'order.printed_unacknowledged':
    case 'order.amended':
    case 'order.delivery_address_completed':
    case 'order.note_changed':
    case 'order.time_changed':
    case 'order.delivered':
    case 'order.handed_over':
    case 'order.ended_unpaid':
    case 'order.cancelled':
      return type;
    default:
      return type satisfies never;
  }
}

describe('historyEntryText: Erschöpfung', () => {
  it('hat für jede Art des Verlaufs ein Beispiel und einen Text', () => {
    for (const type of OrderHistoryEventTypeSchema.options) {
      expect(assertHandled(type)).toBe(type);
      const sample = SAMPLE[type];
      expect(sample.type, type).toBe(type);
      const text = historyEntryText(sample);
      expect(text.trim(), type).not.toBe('');
      expect(text, type).not.toContain('order.');
      expect(text, type).not.toContain('_');
    }
  });

  it('gibt jeder Art einen anderen Text', () => {
    const texts = OrderHistoryEventTypeSchema.options.map((type) => historyEntryText(SAMPLE[type]));
    expect(new Set(texts).size).toBe(texts.length);
  });
});

describe('historyEntryText: Wortlaut', () => {
  it('nennt eine Anlage über die KI „Angelegt über die KI“', () => {
    expect(historyEntryText(SAMPLE['order.created'])).toBe('Angelegt über die KI');
  });

  it('nennt eine Anlage von Hand „Angelegt von Hand“', () => {
    const manual = entry({
      type: 'order.created',
      occurred_at: AT,
      actor_kind: 'staff',
      reason_code: null,
      channel: 'manual',
      manual_total: false,
    });
    expect(historyEntryText(manual)).toBe('Angelegt von Hand');
  });

  // Die Website ist ein eigener Kanal und ein eigener Akteur (ADR 0081 Punkt 1).
  it('nennt eine Anlage über die Website „Angelegt über die Website“, durch die Website', () => {
    const website = entry({
      type: 'order.created',
      occurred_at: AT,
      actor_kind: 'website',
      reason_code: null,
      channel: 'website',
      manual_total: false,
    });
    expect(historyLine(website, 'Europe/Berlin')).toEqual({
      time: '17:55',
      text: 'Angelegt über die Website',
      actor: 'Website',
    });
  });

  it('nennt eine Anlage ohne bekannten Kanal nur „Angelegt“, statt einen zu raten', () => {
    const unknown = entry({
      type: 'order.created',
      occurred_at: AT,
      actor_kind: 'system',
      reason_code: null,
      manual_total: false,
    });
    expect(historyEntryText(unknown)).toBe('Angelegt');
  });

  it('nennt bei einer Anlage und einer Änderung, was weggelassen ist, ohne Betrag', () => {
    const created = entry({
      type: 'order.created',
      occurred_at: AT,
      actor_kind: 'staff',
      reason_code: null,
      channel: 'manual',
      manual_total: false,
      removed_ingredients: ['Champignons (erfunden)', 'Mais (erfunden)'],
    });
    expect(historyEntryText(created)).toBe(
      'Angelegt von Hand · ohne Champignons (erfunden), Mais (erfunden)',
    );
    const amended = entry({
      type: 'order.amended',
      occurred_at: AT,
      actor_kind: 'staff',
      reason_code: null,
      revision: 3,
      manual_total_cleared: true,
      removed_ingredients: ['Champignons (erfunden)'],
    });
    expect(historyEntryText(amended)).toBe(
      'Geändert (Fassung 3) · Gesamtpreis von Hand entfallen · ohne Champignons (erfunden)',
    );
  });

  it('nennt Quittieren, Liefern und Übergeben als Wort', () => {
    expect(historyEntryText(SAMPLE['order.acknowledged'])).toBe('Quittiert');
    expect(historyEntryText(SAMPLE['order.delivered'])).toBe('Geliefert');
    expect(historyEntryText(SAMPLE['order.handed_over'])).toBe('Übergeben');
  });

  it('nennt den Druck ohne Quittieren „Bon ohne Quittieren angefordert“, durch das System', () => {
    expect(historyLine(SAMPLE['order.printed_unacknowledged'], 'Europe/Berlin')).toEqual({
      time: '17:55',
      text: 'Bon ohne Quittieren angefordert',
      actor: 'System',
    });
  });

  it('nennt bei einer Änderung die Fassung', () => {
    expect(historyEntryText(SAMPLE['order.amended'])).toBe('Geändert (Fassung 2)');
    const third = entry({
      type: 'order.amended',
      occurred_at: AT,
      actor_kind: 'staff',
      reason_code: null,
      revision: 3,
      manual_total_cleared: false,
    });
    expect(historyEntryText(third)).toBe('Geändert (Fassung 3)');
  });

  it('nennt den Nachtrag der Adresse „Adresse nachgetragen“, ohne einen Wert', () => {
    expect(historyEntryText(SAMPLE['order.delivery_address_completed'])).toBe(
      'Adresse nachgetragen',
    );
    expect(historyLine(SAMPLE['order.delivery_address_completed'], 'Europe/Berlin')).toEqual({
      time: '17:55',
      text: 'Adresse nachgetragen',
      actor: 'Mitarbeiter',
    });
  });

  it('nennt die Änderung der Notiz „Notiz geändert“, ohne den Text', () => {
    expect(historyEntryText(SAMPLE['order.note_changed'])).toBe('Notiz geändert');
  });

  it('nennt das Umstellen „Zeit geändert“, ohne den Wert', () => {
    expect(historyEntryText(SAMPLE['order.time_changed'])).toBe('Zeit geändert');
  });

  it('nennt ein Storno mit dem Grund als Text, nie mit dem Code', () => {
    expect(historyEntryText(SAMPLE['order.cancelled'])).toBe('Storniert · Kunde hat abgesagt');
  });

  it('hat für jeden Storno-Grund den Text aus den Grundlisten', () => {
    for (const reason of CancelReasonSchema.options) {
      const cancelled = entry({
        type: 'order.cancelled',
        occurred_at: AT,
        actor_kind: 'staff',
        reason_code: reason,
      });
      expect(historyEntryText(cancelled), reason).toBe(`Storniert · ${REASON_LABEL[reason]}`);
    }
  });

  it('nennt ein Ende ohne Übergabe mit dem Grund als Wort', () => {
    expect(historyEntryText(SAMPLE['order.ended_unpaid'])).toBe('Nicht abgeholt');
    for (const reason of EndedUnpaidReasonSchema.options) {
      if (reason === 'sonstiges') continue;
      const unpaid = entry({
        type: 'order.ended_unpaid',
        occurred_at: AT,
        actor_kind: 'staff',
        reason_code: reason,
      });
      expect(historyEntryText(unpaid), reason).toBe(REASON_LABEL[reason]);
    }
  });

  it('nennt ein Ende ohne Übergabe mit Grund „Sonstiges“ wie die Zeile „Beendet ohne Übergabe“', () => {
    const other = entry({
      type: 'order.ended_unpaid',
      occurred_at: AT,
      actor_kind: 'staff',
      reason_code: 'sonstiges',
    });
    expect(historyEntryText(other)).toBe(ENDED_WITHOUT_HANDOVER_LABEL);
  });
});

describe('historyEntryText: Gesamtpreis von Hand (ADR 0048)', () => {
  function created(fields: { readonly channel?: string; readonly manual_total: boolean }) {
    return entry({
      type: 'order.created',
      occurred_at: AT,
      actor_kind: 'staff',
      reason_code: null,
      ...fields,
    });
  }

  function amended(revision: number, cleared: boolean) {
    return entry({
      type: 'order.amended',
      occurred_at: AT,
      actor_kind: 'staff',
      reason_code: null,
      revision,
      manual_total_cleared: cleared,
    });
  }

  it('hängt bei einer Anlage mit gesetztem Preis das Merkmal an den Grundtext', () => {
    expect(historyEntryText(created({ channel: 'manual', manual_total: true }))).toBe(
      'Angelegt von Hand · Gesamtpreis von Hand',
    );
  });

  it('nennt das Merkmal auch ohne gültigen Kanal, ohne einen zu raten', () => {
    expect(historyEntryText(created({ manual_total: true }))).toBe(
      'Angelegt · Gesamtpreis von Hand',
    );
  });

  it('ohne gesetzten Preis bleibt es beim Grundtext', () => {
    expect(historyEntryText(created({ channel: 'manual', manual_total: false }))).toBe(
      'Angelegt von Hand',
    );
  });

  it('nennt bei einer Änderung, dass der gesetzte Preis entfallen ist, mit der Fassung', () => {
    expect(historyEntryText(amended(2, true))).toBe(
      'Geändert (Fassung 2) · Gesamtpreis von Hand entfallen',
    );
    expect(historyEntryText(amended(3, true))).toBe(
      'Geändert (Fassung 3) · Gesamtpreis von Hand entfallen',
    );
  });

  it('ohne entfallenen Preis bleibt es bei der Fassung', () => {
    expect(historyEntryText(amended(2, false))).toBe('Geändert (Fassung 2)');
  });

  it('die Zeile des Verlaufs trägt das Merkmal, nennt aber nie einen Betrag (Q10)', () => {
    const lines = [
      historyLine(created({ channel: 'manual', manual_total: true }), 'Europe/Berlin'),
      historyLine(amended(2, true), 'Europe/Berlin'),
    ];

    for (const line of lines) {
      expect(line.text).toContain('Gesamtpreis von Hand');
      expect(line.text).not.toMatch(/€|\d+,\d{2}|_cents/);
      expect(line.actor).toBe('Mitarbeiter');
    }
  });
});

describe('HISTORY_ACTOR_LABEL', () => {
  it('nennt jede Akteur-Art als Wort, nie eine Person', () => {
    expect(HISTORY_ACTOR_LABEL).toEqual({
      voice: 'KI',
      staff: 'Mitarbeiter',
      device: 'Gerät',
      system: 'System',
      operator: 'Betreiber',
      website: 'Website',
    });
  });

  // ADR 0075 Punkt 3: Der Inhaber sieht „der Betreiber“, nie eine Person und nie Interna des Betreibers.
  it('nennt den Betreiber als Betreiber', () => {
    const byOperator = entry({
      type: 'order.cancelled',
      occurred_at: AT,
      actor_kind: 'operator',
      reason_code: 'kunde_abgesagt',
    });
    expect(historyLine(byOperator, 'Europe/Berlin').actor).toBe('Betreiber');
  });

  it('deckt jede Akteur-Art des Schemas ab', () => {
    for (const kind of HistoryActorKindSchema.options) {
      expect(HISTORY_ACTOR_LABEL[kind], kind).toBeTruthy();
    }
    expect(Object.keys(HISTORY_ACTOR_LABEL).sort()).toEqual(
      [...HistoryActorKindSchema.options].sort(),
    );
  });
});

describe('historyLine', () => {
  it('liefert Uhrzeit in der Zeitzone des Restaurants, Text und Akteur-Art', () => {
    expect(historyLine(SAMPLE['order.cancelled'], 'Europe/Berlin')).toEqual({
      time: '17:55',
      text: 'Storniert · Kunde hat abgesagt',
      actor: 'Mitarbeiter',
    });
  });

  it('rechnet die Uhrzeit in der übergebenen Zeitzone, nicht in der des Geräts', () => {
    expect(historyLine(SAMPLE['order.cancelled'], 'Europe/London').time).toBe('16:55');
  });

  it('nennt den Akteur jeder Art', () => {
    expect(historyLine(SAMPLE['order.created'], 'Europe/Berlin').actor).toBe('KI');
    expect(historyLine(SAMPLE['order.delivered'], 'Europe/Berlin').actor).toBe('Gerät');
    const bySystem = entry({
      type: 'order.created',
      occurred_at: AT,
      actor_kind: 'system',
      reason_code: null,
      manual_total: false,
    });
    expect(historyLine(bySystem, 'Europe/Berlin').actor).toBe('System');
  });
});
