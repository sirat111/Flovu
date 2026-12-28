# „Neue Bestellung“ (`/neu`): Vorschau, Entwürfe, Gesamtpreis von Hand

Pfade meinen `apps/web-staff/src/new-order/`, sofern nicht anders genannt. Verhalten bei Ausfall: `ausfall.md`. Anlegen und Schlüssel: `befehle-und-idempotenz.md`.

## Vorschau des Servers (`use-order-preview.ts`, ADR 0040)

- **Jeder Betrag kommt aus `POST /api/orders/preview`** (nach dem Anlegen aus der Bestellung). Beträge zeigt die Seite nur im Zustand `ready`; ohne aktuelle Antwort steht kein Euro-Betrag da.
- **Die Fassung ist der Inhalt dessen, was gerechnet wird** (`quoteDraftOf`): Bestellart, Positionen und bei Lieferung PLZ und Ortsteil — nicht das Entwurfs-Objekt. Kundenangaben, Straße, Hausnummer, Stockwerk und der Stand des Anlegens fragen nicht neu. Eine Lieferung ohne Ort fragt ohne Adresse; der Server nennt dann Warenwert und `incomplete`.
- **Jede Änderung am Zettel ist eine neue Fassung**, auch A → B → A; eine späte Antwort zu einem älteren Lauf wird verworfen. Zur Fassung gehört die Runde (`previewRoundOf`): nach einer sicheren Ablehnung beim Anlegen steht keine alte Antwort mehr da.
- **429:** Die Sperrfrist aus `Retry-After` liegt im API-Objekt (`api/new-order.ts`, `blockedUntil`), nicht im Zustand der Seite — ein Seitenwechsel setzt sie nicht zurück. Nach Ablauf fragt die Seite genau einmal für den stehenden Zettel neu.
- **Nach einem Fehler** (Netz, Zeitlimit, Server) bleibt der Zettel stehen, es erscheint kein Betrag, „Summe erneut berechnen“ fragt über `retry` neu. `invalid` (400) wiederholt nicht.
- **Beim Ändern ruht die Vorschau am gesperrten Zettel** (`held`, `amend/use-amend-preview.ts`): vom Speichern an geht keine Frage hinaus, eine laufende zählt nicht mehr. Der Server hat die Änderung womöglich schon und lehnt die alte Fassung ab (409). Eine Summe, die schon dasteht, bleibt.
- **Zwischenspeicher** (`PreviewMemo`): nur die letzte Antwort je offener Eingabe, höchstens 60 s alt, damit Umschalten zwischen Eingaben nicht neu fragt. Lädt die Karte neu oder fällt die Verbindung weg, wird er geleert.

## Entwürfe (`use-drafts-store.ts`, `order-draft.ts`, ADR 0042)

- **Nur im Arbeitsspeicher**, mit genau einem Besitzer (die App, über der Fehlergrenze der Ansichten). Sie überstehen Seitenwechsel, „Person wechseln“, eine neue Anmeldung und den Absturz einer Ansicht; beim Neu-Einrichten des Geräts werden sie geleert, am Ende des Geschäftstags verworfen. Nie in `localStorage`, IndexedDB oder `history.state`. Ob sie ein Neuladen überstehen sollen, ist offen (Q75) — nicht selbst entscheiden.
- Höchstens `MAX_DRAFTS` (3) offene Eingaben. Nach dem Anlegen bleiben nur ID, Nummer, Summe und die letzten drei Ziffern der Rufnummer.
- **Jede Änderung prüft den aktuellen Stand synchron** (`replace(expected, next)`): sie gilt nur, wenn der Entwurf im Speicher noch der ist, von dem sie ausging — eine alte Kopie überschreibt nie ein eingetroffenes Ergebnis.
- `order-draft.ts` ist reine Logik (Zustand → Zustand), die Seite hält nur Darstellung und Verdrahtung. Neue Regeln dort mit Test, nicht in Komponenten.
- **Warnung vor Verlust:** `submission-signal.ts` trägt `none` | `open` | `pending` ohne Personendaten; Fehlergrenzen und App-Update lesen es. Offene Eingaben halten außerdem eine neue App-Fassung auf (`app-update.md`).

## Gesamtpreis von Hand (ADR 0046, ADR 0048)

Die Annahme darf einen Betrag eintippen; das Tablet rechnet und zeigt trotzdem nichts, was nicht vom Server kommt. Muster für jede Betragseingabe:

- **Parser nur Umwandlung** (`money-input.ts`): `parseEuroInput(text): Cents | null` rechnet auf den Ziffern, nie mit Gleitkomma (`12,50`, `12`, `12,5`, `12.50`; abgelehnt leer, Minus, drei Nachkommastellen, Tausenderpunkt, über der Obergrenze). `isEuroShaped` unterscheidet „zu hoch“ von „nicht lesbar“, `euroInputText` formatiert nur. Grenze, „gleich berechnet“ und Annahme entscheidet der Server.
- **Anzeige nur aus der Antwort** (`use-manual-total.ts`, `manualTotalFactsOf`): der Entwurf trägt nur den Wunsch (`manualTotalCents`, `setManualTotal`/`clearManualTotal`, gesperrt wie `isLocked`; der Körper enthält das Feld nur, wenn gesetzt). „Von Hand X · berechnet Y“ kommt aus `manual_total` der Vorschau. Die fette Summenzeile ist der zahlbare Betrag. Ansagen nennen nie einen Betrag.
- **Angeboten nur**, wenn eine angenommene Summe des Servers dasteht, die Eingabe änderbar ist und die App online ist.
- **Ein gesetzter Wunsch ist nie unsichtbar:** steht keine Summe da (Ablehnung, Mindestwert, leerer Zettel), zeigt eine eigene Zeile „Gesamtpreis von Hand gesetzt · Zurücknehmen“. Der Wunsch bleibt bei Änderungen am Zettel stehen. Gleich der berechneten Summe → nichts gesetzt, mit sichtbarem Hinweis.
- **Blatt bei Ausfall ohne Betrag** (`ManualTotalSheet.tsx`): ein offenes Blatt bleibt offen, zeigt aber weder berechnete Summe noch Server-Betrag, nur den getippten Text; „Übernehmen“ ist `aria-disabled` mit stehendem Grund, Enter gibt dieselbe Rückmeldung. Der Blatt-Status wird aus dem Vorschau-Zustand abgeleitet, nicht eigens gehalten.
- **Blatt-Mechanik wiederverwenden:** das Blatt läuft im `sheet`-Zustand von `NewOrderPage.tsx` und erbt Tipp-Schutz, Fokusfalle, `inert`, Verlauf/Zurück (`tablet-bedienung.md`); `inputmode="decimal"`, `enterKeyHint`.

## Weitere Bausteine der Seite

| Thema | Datei |
|---|---|
| Kartensuche, Extras, Wahlgruppen, Stücke | `use-menu-search.ts`, `ExtrasSection.tsx`, `PositionSheet.tsx`, `piece-amounts.ts` |
| Kunde, Rufnummer, gemerkte Kunden | `CustomerFields.tsx`, `use-remembered-customer.ts` |
| Lieferadresse, Straßenvorschläge | `DeliveryFields.tsx`, `StreetField.tsx`, `use-street-search.ts` |
| Zeitwahl, Öffnungszeiten-Text | `TimeSection.tsx`, `time-text.ts`, `opening-text.ts` |
| Warum Anlegen gesperrt ist | `create-block.ts`, `create-actions.ts` |
| Ansagen | `announcements.ts`, `use-draft-announcements.ts` |
| Fokusziele | `use-draft-focus.ts` |
| Kombi-Angebote am Zettel | `ticket-combos.ts`, `use-ticket-combos.tsx` |
