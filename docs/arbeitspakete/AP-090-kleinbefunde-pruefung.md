# AP-090 · Kleinbefunde aus der Prüfung von AP-078

- **Status:** in Arbeit
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-08
- **Herkunft:** Vorschlag Jarvis (Prüfung AP-078, 2026-11-04; alle schon vorher vorhanden)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — Sirat 2026-11-05: Kette ohne weitere Freigabe (AP-060, Bau-Kette)
- **Phase:** Verifizieren
- **Rang:** 3.53 — Risiko: einzeln klein, zwei davon treffen den Betrieb (Punkte 1 und 2)
- **Epic:** —
- **In Arbeit seit:** 2026-11-08 · **Fertig am:** —

## Ziel

> Als Annahme will ich keine Serverfehler und toten Bildschirme bei Randfällen, damit ich mich auf das Tablet verlassen kann.

## Einordnung

- **Berührt:** [FEST] Regeln 6 und 8 (Punkte 3, 5) · [OFFEN] Q63 (Punkt 1)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Einzeln nachgeprüft sind bisher nur Punkt 5 (`logger.ts` ohne `redact`) und Punkt 12. Vor dem Bau jeden Punkt am Code bestätigen, Überholtes streichen.

## Abnahmekriterien

Je Punkt behoben oder mit Grund gestrichen:

- [ ] 1 · Offenes Tablet mit altem Stand zeigt nach einem Update nur Fehler, bis es neu lädt (vor dem Live-Gang klären, Q63)
- [x] 2 · Notizen und Kontaktfelder: Nullbyte endet in einem 500er; Notizen ohne Zeilenumbruch-Sperre
- [x] 3 · Joins in `order-reads.ts` nicht zusätzlich an `tenant_id` gebunden (RLS hält heute dicht)
- [x] 4 · Offen- und Erledigt-Liste prüfen nicht je Zeile; eine formwidrige Zeile kippt die Liste (Muster: `day-orders.ts`)
- [ ] 5 · Logger ohne zweite Schwärzung (`redact`), obwohl `fluvo-compliance` sie verlangt: nachziehen oder Skill per ADR ändern
- [ ] 6 · Personendaten-Hook erkennt `delivery_street` und `postal_code` nicht
- [ ] 7 · Wiederverwendeter Schlüssel ergibt 500 statt eines typisierten Codes (auch `completeDeliveryAddress`)
- [ ] 8 · UUID in Großbuchstaben: 500 statt `changed: false` in `amend-order.ts` und `append-order-event.ts`
- [ ] 9 · `completeDeliveryAddress` liest `role` nicht: Rollenrecht vor dem Fahrer-Bau klären
- [ ] 10 · Muster in `idempotency-key.ts` lässt ganze Wörter zu
- [ ] 11 · `CancelSheet`: kein `keepFocusInside`, und die Zurück-Taste schließt nur das Detailblatt
- [ ] 12 · `e2e/lieferung.spec.ts:1055`: `console.log` als Diagnose-Rest
- [ ] 13 · Wackel-Tests unter Last: prüfen, ob durch PR #72 erledigt. Dazu `e2e/heute.spec.ts:917`: Escape vor dem Laden der Tagesliste führt den Fokus auf die Überschrift (4 von 15 Läufen rot)
- [x] 14 · Bestell-Notiz (`change-order-note.ts`, `create-order.ts`) lässt Steuer- und Unsichtbar-Zeichen außer Nullbyte durch; die App-Meldung behauptet Ablehnung. Regel wie bei Adressfeldern
- [ ] 15 · `POST /orders/:id/amend` und `/note` ohne Drossel, anders als `search` und `preview`
- [ ] 16 · `amend`-Route prüft die Pfad-ID nicht: 400 statt 404 wie die Nachbarrouten; Lade-Abfrage in `amend-order.ts` ohne zusätzlichen `tenant_id`-Filter
- [ ] A · `e2e/zeitwahl.spec.ts`: drei Tests rutschen zwischen etwa 03:20 und 04:00 Uhr über die Tagesgrenze (Übergabe 2026-11-06)
- [ ] C · Wackel-Test `e2e/hoehe-tablet-pilot.spec.ts:782` unter Last

**Befund am Code (planner, 2026-11-08):** Punkt 1 im Kern durch AP-093 erledigt (am Pilot-Tablet nicht verifiziert). Punkt 9 nur Entscheidung. Punkt 10 wird eine Kommentar-Klarstellung (Namen sind Buchstaben, per Muster nicht lösbar). Punkt 13 = Wackler `heute.spec.ts:917`. Alle übrigen am Code bestätigt. Keine neue Abhängigkeit, keine [FEST]-Änderung, nur Härtung.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Punkte bestätigen und bündeln |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer` + `tenant-isolation-guard` + `database-reviewer` + `security-reviewer` + `compliance-guard` + `silent-failure-hunter` + `type-design-analyzer` | Prüfung Server und Schemas |
| 4 | `react-reviewer` + `a11y-architect` | Prüfung Storno-Dialog |

## Schritte

Je Schritt ein eigener Zweig und PR gegen `main`.

1. **Textfelder härten** (Punkte 2, 14) — `packages/schemas`: Kontaktfelder und Notizen über die Zeichenregel der Adressfelder, Notiz mit Zeilenumbruch erlaubt.
2. **Mandanten-Härtung der Leseabfragen** (3, 4, 16b) — `order-reads.ts`, Lade-Abfrage in `amend-order.ts`; formwidrige Zeile landet unter „Bitte ansehen“ statt die Liste zu kippen.
3. **Randfälle der Schreibwege** (7, 8, 15, 16a, Logger 5) — typisierte Ablehnung bei fremd genutztem Schlüssel, UUID in Großbuchstaben, 404 statt 400, Drossel 60/min je Gerät für `amend` und `note`, zweite Schwärzungsliste im Logger.
4. **Oberfläche, Tests, Werkzeug** (6, 10, 11, 12, 13, A, C) — Storno-Dialog mit Fokusfalle, Personendaten-Hook für snake_case, Diagnose-Rest weg, uhrabhängige und wackelige e2e-Tests stabil.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, 2026-11-08), **Sirat hat freigegeben** am 2026-11-05 (Kette) und die Entscheidungen 5/7/9/15 am 2026-11-08 getroffen
Schritt 1 (Textfelder, Zweig `feat/ap-090-textfelder`):

- [x] 2 · Testen zuerst — `tdd-guide`, zwei Runden; rot aus dem richtigen Grund (Schema nahm Zeichen an; Nullbyte → 500, U+202E → 200)
- [x] 3 · Bauen — Schema-, Oberflächen- und DB-Tests der betroffenen Wege grün
- [x] 4 · Prüfen — Runde 1: `code-reviewer`, `react-reviewer`, `type-design-analyzer`, `security-reviewer`; zwei Muss (Positions- und Storno-Notiz) → zurück nach 2. Runde 2: frische `code-reviewer` + `react-reviewer`, Blocker/Muss: keine
- [x] 5 · Verifizieren — `pnpm check` lokal dreimal: Typen, Lint, Spuren, Doku, Modulgrenzen, Format grün; Tests je Lauf mit wechselnden Zeitüberschreitungen bei 96 % CPU-Last des Rechners, jede rote Datei einzeln wiederholt grün. GitHub-CI auf PR #94 grün. Keine neue Abhängigkeit, keine Geheimnisse.
- [x] 6 · Vorführen — Sirat am Tablet am 2026-11-08: „passt“; PR #94 von Sirat gemergt (squash)

Schritt 2 (Mandanten-Härtung der Lesewege, Zweig `feat/ap-090-mandanten-lesewege`):

- [x] 2 · Testen zuerst — `tdd-guide`, zwei Runden; rot: ungebundene Lesestellen (Prüfung der gesendeten SQL-Form), formwidrige Zeile kippt Liste bzw. wirft, Ersatzeintrag ungeprüft, Log ohne Feldpfad
- [x] 3 · Bauen — Bindung in offener, erledigter Liste, Detail und amend-Ladeabfrage; Prüfung je Zeile mit geprüftem Ersatzeintrag (`checkedIncompleteOf`, mit day-orders geteilt); `onInvalidRow` für die Übersicht
- [x] 4 · Prüfen — Runde 1: `silent-failure-hunter` zwei Muss (Ersatzeintrag ungeprüft) → zurück nach 2; drei Prüfer brachen technisch ab. Runde 2: frische `code-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `silent-failure-hunter`, Blocker/Muss: keine
- [ ] 5 · Verifizieren — lokaler Volllauf ungültig (Rechner im Ruhezustand, Einzeltests über 2000 s, nur unberührte Oberflächen-Tests rot); gezielte Stufen lokal, maßgeblich GitHub-CI
- [ ] 6 · Vorführen — keine sichtbare Änderung; Nachweis über die Tests

**In Schritt 3 mitnehmen** (Sollte aus Schritt 2): Bindung auch für die Abfragen im Erfolgsweg von `amendOrder` (`resolveAmendedLines`, `deriveWarnings`, `readZoneMinOrderCents`, `cashCollectionExists`); vor dem `throw` bei Schema-Bruch einer Routen-Antwort Feldpfad und Code ins Log (wie bei `preview`).

**Bleibt offen:** Die offene Liste erkennt eine offene Bestellung mit Endereignis nicht (die erledigte Liste meldet sie). Die SQL-Form-Prüfung zählt Vorkommen von `<alias>.tenant_id`, prüft aber nicht das Prädikat selbst.

- [ ] Abschluss — `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Entschieden 2026-11-08 (alle wie empfohlen):
- **Punkt 5 Logger:** zweite Schwärzungsliste nach Feldnamen nachziehen; die Checkliste in `fluvo-compliance` bleibt.
- **Punkt 7 fremd genutzter Schlüssel:** klare typisierte Ablehnung statt Serverfehler.
- **Punkt 9 Adresse nachtragen:** Annahme und Inhaber dürfen weiter, ausdrücklich festgehalten; Rollenrecht erst mit dem Fahrer-Bau.
- **Punkt 15 Drossel:** 60 Aufrufe je Minute und Gerät für „ändern“ und „Notiz“.

Offen: Q63 schließen (durch AP-093 erledigt) — mit dem Abschluss vorlegen.

## Ergebnis

Wird beim Abschluss ausgefüllt.
