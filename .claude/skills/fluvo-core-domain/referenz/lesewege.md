# Referenz: Lesewege

Nur lesen bei Arbeit an Listen, Detail, Verlauf oder Suche. Maßgeblich: `order-reads.ts`, `day-orders.ts`, `order-list-rows.ts`, `order-history.ts` in `packages/core/src`, die Lese-Schemas unter `packages/schemas/src/http/`, ADR 0038 und 0041.

## Eine kaputte Zeile kippt nie die Liste (ADR 0041)

- Zeile roh bauen, dann als Ganzes per `safeParse` gegen das Lese-Schema prüfen. Scheitert sie, wandert sie personenfrei nach `incomplete` (Problemart `invalid_list_row`); geloggt werden nur Feldpfad und Zod-Code, nie Werte.
- Widersprüche werden vor dem Bauen benannt, nie still überschrieben: offener Zustand mit Endereignis → `open_with_end_event`, Endzustand ohne Endereignis → `end_state_without_event`.
- Der Ersatzeintrag trägt nur ID, Nummer, Geschäftstag und Problemart. Hält selbst er seine Form nicht, ist das eine verletzte DB-Invariante und wirft (ohne Werte in der Meldung).
- Die gemeinsame Mechanik steht in `order-list-rows.ts` (`classifyPage`, `problemRow`, `invalidRow`); neue Listen nutzen sie, statt sie nachzubauen.
- Was der Inhaber an einer unvollständigen, beendeten Bestellung als gesehen markiert hat (`order.incomplete_reviewed`), verschwindet aus `incomplete`.

## Reihenfolge, Tagesmenge, Obergrenze

- „Jüngstes Endereignis zählt“ wird per `order by seq desc limit 1` bestimmt, nie über `occurred_at` allein.
- Die Seite „Heute“ ist die Vereinigung aus Bestellungen des heutigen Geschäftstags und solchen, deren jüngstes Endereignis in den heutigen Geschäftstag fällt.
- Obergrenze über `limit + 1` lesen und `truncated` setzen; `id` ist letztes Sortierkriterium, damit die Seite stabil bleibt.
- Eine Suche durchsucht genau die Seite, die die Liste zeigt (Liste und `incomplete`), und übernimmt deren `truncated`.

## Personendaten

- Die Rufnummer verlässt den Kern auf keinem Listen- oder Suchweg, nur im Detail; die Suche gibt IDs zurück, und Suchbegriffe mit Personendaten reisen nur im POST-Body (ADR 0038).
- Der Akteur erscheint in Lesewegen nur als Art (`actorKindOf`: `voice | staff | device | system`), nicht als Person; Ausnahmen regelt ADR 0052.
- Ungültige, unbekannte und fremde ID ergeben dasselbe `not_found` (UUID-Prüfung vor der Abfrage, RLS macht fremd zu unbekannt). Über die Existenz entscheidet `orders`: eine Bestellung ohne Ereignisse hat einen leeren Verlauf, kein 404.

## Verlauf

- Positivliste `OrderHistoryEventTypeSchema` (`packages/schemas/src/http/history-reads.ts`): nur ausgewählte `order.*`-Arten, alles andere fällt schon in der Abfrage heraus. Jede Art steht dort oder in `HISTORY_EXCLUDED_EVENT_TYPES`; ein Test erzwingt die Entscheidung für jede neue Art.
- Aus dem Payload kommen nur feste Codes und Ja/Nein-Merkmale, nie Beträge eines gesetzten Gesamtpreises und nie Freitext.
- Ein Eintrag, dessen Form nicht lesbar ist, fehlt und wird unter `skipped` gemeldet; ein Eintrag mit einem einzelnen kaputten Feld bleibt stehen und wird unter `degraded` gemeldet. So kann die Oberfläche „unvollständig“ sagen, statt zu schweigen.

## Karte und Suche

- Die Karte zum Bestellen liest `readOrderingMenu` (`ordering-menu.ts`); archivierte Gerichte fehlen, „momentan aus“ bleibt sichtbar und markiert. Ein Gericht, das sich nicht zeigen lässt, wird einzeln ausgelassen und gemeldet.
- Die Artikelsuche schlägt nur vor und wählt nie aus (`menu-item-suggestions.ts`). Suchtext wird überall über die eine Funktion `normalizeSearchText` (`packages/schemas/src/search-normalize.ts`) normalisiert.
