import type { DayOrderListItem, DayOrdersResponse } from '@fluvo/schemas';
import { cannotShowSearchText, cannotShowText } from '../orders/cannot-show-text';
import { TodayTable } from './TodayTable';

// Die Tabelle oder, wenn nichts zu zeigen ist, der passende Satz: leerer Tag, nur unvollständig gespeicherte
// Bestellungen (die nennt nur der Inhaber), keine Bestellung zum Suchbegriff (erst, wenn keine Antwort des Servers
// mehr aussteht) oder keine zum Filter.

export function DayBody({
  list,
  shown,
  timezone,
  captionParts,
  query,
  incompleteHits,
  searching,
  phoneUnsearched,
  onOpen,
}: {
  readonly list: DayOrdersResponse;
  readonly shown: readonly DayOrderListItem[];
  readonly timezone: string;
  // Was die Tabellenüberschrift außer der Anzahl nennt (Suche, gewählte Filter), nie der Begriff.
  readonly captionParts: readonly string[];
  // Der getrimmte Suchbegriff, `null` ohne Suche.
  readonly query: string | null;
  // Treffer unter den unvollständig gespeicherten Bestellungen: Sie haben keine Zeile.
  readonly incompleteHits: number;
  // Die Suche nach dem Ende der Rufnummer läuft noch.
  readonly searching: boolean;
  // Die Rufnummer konnte nicht durchsucht werden; gefunden ist nur, was in der Liste steht.
  readonly phoneUnsearched: boolean;
  readonly onOpen?: ((orderId: string, orderNumber: string) => void) | undefined;
}) {
  if (list.orders.length === 0 && list.incomplete.length === 0) {
    return (
      <p className="day__none">
        Noch keine Bestellung heute. Sobald die erste kommt, steht sie hier, auch nachdem sie
        geliefert oder abgeholt ist.
      </p>
    );
  }
  // Es gibt Bestellungen, aber nur unvollständig gespeicherte: „Noch keine Bestellung heute“ wäre falsch.
  if (list.orders.length === 0) {
    return <p className="day__none">Keine Bestellung in der Liste.</p>;
  }
  if (shown.length === 0 && query !== null) {
    if (searching) return <p className="day__none">Rufnummer wird gesucht …</p>;
    if (incompleteHits > 0) {
      return <p className="day__none">{cannotShowSearchText(query, incompleteHits)}</p>;
    }
    // Eine nicht anzeigbare Bestellung wird nur über Nummer und Rufnummer gefunden; „Keine Bestellung zu …“ wäre
    // dann eine Behauptung, die nicht stimmen muss.
    if (list.incomplete.length > 0) {
      const missing = cannotShowText(list.incomplete.length);
      return (
        <p className="day__none">
          {phoneUnsearched
            ? `Keine angezeigte Bestellung zu „${query}“ in Nummer, Name, Straße — Rufnummer konnte nicht durchsucht werden. ${missing}`
            : `Keine angezeigte Bestellung zu „${query}“. ${missing}`}
        </p>
      );
    }
    if (phoneUnsearched) {
      return (
        <p className="day__none">
          {`Keine Bestellung zu „${query}“ in Nummer, Name, Straße — Rufnummer konnte nicht durchsucht werden.`}
        </p>
      );
    }
    return (
      <p className="day__none">
        {`Keine Bestellung zu „${query}“. Nummer, Name, Straße oder die letzten Ziffern der Rufnummer versuchen.`}
      </p>
    );
  }
  if (shown.length === 0) return <p className="day__none">Keine Bestellung mit diesem Filter.</p>;
  return (
    <TodayTable
      orders={shown}
      timezone={timezone}
      businessDate={list.business_date}
      captionParts={captionParts}
      onOpen={onOpen}
    />
  );
}
