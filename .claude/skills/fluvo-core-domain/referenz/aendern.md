# Referenz: Bestellung ändern

Nur lesen bei Arbeit an `amendOrder`, Fassungen, Notizen oder der Nachdruck-Entscheidung. Maßgeblich: `amend-order.ts`, `amend-lines.ts`, `amend-right.ts`, `order-revision-write.ts`, `change-order-note.ts`, `record-reprint-decision.ts` in `packages/core/src`, ADR 0022 (mit Nachträgen), ADR 0048.

## Grundsatz

Eine Änderung ist kein Zustandsübergang: der Status bleibt, es entsteht genau ein `order.amended`, `canTransition` wird nicht gefragt. Was keinen Betrag bestimmt (Notiz, nachgetragene Adresse, Wunschzeit), bekommt einen eigenen schlanken Befehl ohne Fassung statt eines Umwegs über `amendOrder`.

## Recht (`mayAmend`)

Erlaubt, solange der Status in `OPEN_STATES` liegt und keine Zahlung erfasst ist; sonst `not_amendable`. Keine Rollen-Unterscheidung: nach einer Zahlung darf niemand ändern, eine Korrektur läuft über Storno und Neuanlage. „Zahlung erfasst“ leitet der Befehl selbst ab, nie aus der Eingabe.

## Fassungen (ADR 0022)

- Jede Änderung schreibt eine neue Fassung, auch ein reiner Bestellartwechsel: `order_items` wird mit `revision + 1` angefügt, nichts überschrieben; dazu eine Zeile in `order_revisions` (der Kopf-Stand dieser Fassung, lesbar ohne Event-Replay).
- Der Kopf `orders` ist die Projektion der gültigen Fassung. Das Kopf-`UPDATE` ist auf Status und bisherige Fassung bedingt; 0 Zeilen trotz Sperre wirft.
- Ohne `items` (reiner Bestellartwechsel) werden die Positionen der gültigen Fassung eingefroren kopiert, samt Positionsnotizen, und nicht neu gegen die Karte aufgelöst. Mit `items` ersetzt die Eingabe die ganze Positionsliste **einschließlich Notizen**: eine Oberfläche muss bestehende Notizen mitschicken, sonst entfallen sie.
- Der Tagespreis eines Angebots gilt am Geschäftstag der Bestellung, nicht am Tag der Änderung (ADR 0065).

## Reihenfolge der Prüfungen unter der Zeilensperre

`not_found` → Schlüssel (`keyUseOf`: `other` → `idempotency_key_reused`, `same` → `changed: false`) → `not_amendable` → `expected_revision` ungleich gültiger Fassung → `revision_changed` → Positionen → Lieferbedingungen → Obergrenzen.

- Die Schlüssel-Prüfung steht vor dem Schreiben, damit beim Replay keine verwaiste Fassung entsteht. Die Wiederholung liefert die Warnungen neu abgeleitet aus der gespeicherten Fassung, nicht still eine leere Liste.
- `expected_revision` ist die optimistische Sperre: die Zeilensperre verhindert doppelte Fassungsnummern, aber ohne das Feld überschreibt die zweite Änderung die erste still. Fehlt es, gewinnt die letzte Änderung.

## Unterschiede zum Anlegen

- **Mindestbestellwert:** beim Ändern nur Warnung `below_minimum_order` im Ergebnis, die Änderung wird gespeichert; beim Anlegen Ablehnung.
- **Obergrenzen** bleiben eine Ablehnung (`invalid_input`), geprüft nach der Liefergebühr, auch im Kopier-Pfad: ein Wechsel zu Lieferung kann die Gesamtgrenze reißen.
- **Öffnungszeit** wird nicht geprüft.
- **Ohne neue Adresse** bleiben Zone und Gebühr eingefroren; nur der Mindestbestellwert für die Warnung wird aktuell gelesen.
- **Gesamtpreis von Hand entfällt** beim Ändern ausdrücklich: Kopf auf `NULL`, die neue Fassung trägt die berechnete Summe, `manual_total_cleared` steht immer im Ereignis. Fassung 1 behält ihren Preis. Die Personen-Ausnahmen des Anlegens nimmt `amendOrder` nicht an.

## Ereignis `order.amended`

Personenfrei: alte und neue Fassung, alter und neuer zahlbarer Betrag, `positions_with_note` (nur Anzahl), `manual_total_cleared`, `combo_groups` (Anzahl und Angebots-IDs), `address_changed` (nur das Merkmal, für den Pflicht-Hinweis am Fahrer-Bon). Die Adresse selbst steht nur per Upsert in `order_customer_details`; die Zeile kann vorher fehlen.

## Notiz ändern (`changeOrderNote`)

- Schreibt nur `order_customer_details.note` (Upsert) und ein leeres Ereignis `order.note_changed`: keine Fassung, kein Kopf, kein Betrag. Ein gesetzter Gesamtpreis bleibt deshalb stehen.
- Der Text steht nie im Ereignis, auch nicht als Hash. Ob eine Wiederholung denselben Inhalt trägt, vergleicht der Befehl darum gegen die gespeicherte Zeile: gleich → `changed: false`, anders → `replay_mismatch`.

## Nachdruck-Entscheidung (`recordReprintDecision`)

Eigener Befehl, nicht Teil von `amendOrder` (ADR 0022 Punkt 9): protokolliert die Wahl aus dem Hinweis nach einer Betragsänderung als `order.reprint_decision`. Kein Statuswechsel, keine Kopfänderung, Schlüssel Pflicht. `to_total_cents` liest der Server vom Kopf, nie aus der Eingabe. Die Bestellzeile wird gesperrt, **bevor** der Ereignis-Schreiber seinen Lock nimmt, in derselben Reihenfolge wie beim Ändern; sonst warten beide aufeinander. Wiederholung mit anderer Wahl → `replay_mismatch`.
