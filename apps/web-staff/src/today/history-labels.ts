import type { Channel, HistoryActorKind, OrderHistoryEntry } from '@fluvo/schemas';
import { formatClock } from '../orders/format';
import { REASON_LABEL } from '../orders/reason-labels';
import { ENDED_WITHOUT_HANDOVER_LABEL, STATUS_LABEL } from '../orders/status-labels';

// Verlauf als Text (Detailblatt auf „Heute“): jede Art hat einen deutschen Satz, nie den Code; der
// Akteur erscheint nur als Art, nie als Person (Q10); ein von Hand gesetzter Gesamtpreis nur als
// Merkmal, nie als Betrag (ADR 0048 §7); Weggelassenes nur mit Namen der Karte (ADR 0049); die Uhrzeit in der
// Zeitzone des Restaurants.
// `Record`s und `switch` über die Unions: eine neue Art oder ein neuer Kanal muss hier einen Text
// bekommen.

export const HISTORY_ACTOR_LABEL: Readonly<Record<HistoryActorKind, string>> = {
  voice: 'KI',
  staff: 'Mitarbeiter',
  device: 'Gerät',
  system: 'System',
  operator: 'Betreiber',
  website: 'Website',
};

const CREATED_VIA: Readonly<Record<Channel, string>> = {
  voice: 'Angelegt über die KI',
  manual: 'Angelegt von Hand',
  website: 'Angelegt über die Website',
};

function withRemovals(text: string, removed: readonly string[] | undefined): string {
  return removed === undefined ? text : `${text} · ohne ${removed.join(', ')}`;
}

export function historyEntryText(entry: OrderHistoryEntry): string {
  switch (entry.type) {
    case 'order.created': {
      // Ohne gültigen Kanal wird keiner geraten.
      const created = entry.channel === undefined ? 'Angelegt' : CREATED_VIA[entry.channel];
      return withRemovals(
        entry.manual_total === true ? `${created} · Gesamtpreis von Hand` : created,
        entry.removed_ingredients,
      );
    }
    case 'order.amended': {
      const amended = `Geändert (Fassung ${entry.revision})`;
      return withRemovals(
        entry.manual_total_cleared === true
          ? `${amended} · Gesamtpreis von Hand entfallen`
          : amended,
        entry.removed_ingredients,
      );
    }
    case 'order.delivery_address_completed':
      return 'Adresse nachgetragen';
    case 'order.note_changed':
      return 'Notiz geändert';
    case 'order.time_changed':
      return 'Zeit geändert';
    case 'order.delivered':
      return STATUS_LABEL.delivered;
    case 'order.handed_over':
      return STATUS_LABEL.handed_over;
    case 'order.cancelled':
      return `${STATUS_LABEL.cancelled} · ${REASON_LABEL[entry.reason_code]}`;
    case 'order.ended_unpaid':
      // „Sonstiges“ sagt als Wort nichts; dann wie die Zeile der allgemeine Stand.
      return entry.reason_code === 'sonstiges'
        ? ENDED_WITHOUT_HANDOVER_LABEL
        : REASON_LABEL[entry.reason_code];
    case 'order.acknowledged':
      return 'Quittiert';
    case 'order.printed_unacknowledged':
      return 'Bon ohne Quittieren angefordert';
    default:
      return entry satisfies never;
  }
}

export interface HistoryLine {
  readonly time: string;
  readonly text: string;
  readonly actor: string;
}

export function historyLine(entry: OrderHistoryEntry, timezone: string): HistoryLine {
  return {
    time: formatClock(entry.occurred_at, timezone),
    text: historyEntryText(entry),
    actor: HISTORY_ACTOR_LABEL[entry.actor_kind],
  };
}
