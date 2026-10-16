# AP-032 · Speisekarte und Bestellposition: Artikelnummer, Suche und Notiz je Position

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-15 · **Zuletzt geändert:** 2026-10-16
- **Herkunft:** Vorschlag Jarvis — Entscheidung Sirat in AP-031 Runde 2 (2026-10-15)
- **Roadmap-Schritt:** 1 (Vorbereitung Bauschritt 2: manuelle Annahme)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-16
- **Phase:** fertig
- **Rang:** 4.13 — Notwendigkeit: Telefonkunden bestellen nach Nummer („die 23, groß") und mit Sonderwünschen („ohne Zwiebel"); ohne beides bildet die Annahme den Alltag des Piloten nicht ab
- **Epic:** AP-015
- **In Arbeit seit:** 2026-10-16 · **Fertig am:** 2026-10-16

## Ziel

> Als Mitarbeiter an der Annahme will ich einen Artikel über seine Speisekarten-Nummer oder seinen Namen finden und zu jeder Position einen kurzen Wunsch notieren, damit eine Telefonbestellung so schnell und genau aufgenommen wird, wie der Kunde sie sagt.

Danach kennt die Speisekarte eine optionale **Artikelnummer** je Artikel — **Text, nicht Zahl** (Pilot nutzt Buchstaben: „23a", „P12"), eindeutig je Restaurant. Es gibt **eine Artikelsuche über Nummer und Name** in einem Feld (Kunden nennen mal die Nummer, mal den Namen, mal beides — Sirat 2026-10-16): Nummern-Treffer per Präfix zuerst, dann Namens-Treffer, tolerant gegen Groß/klein und ß/ss; das System wählt nie selbst aus. Eine Bestellposition kann eine kurze **Notiz** tragen (max. 140 Zeichen), die **löschbar** wie die Bestellnotiz gespeichert wird (Datenklasse a, ADR 0016) — **nicht** im Event-Log; dort steht nur, dass die Position eine Notiz hat (Sirat 2026-10-16). Auf dem Bon erscheint sie später an der richtigen Position.

**Vorführung:** Abschnitt in `pnpm demo` — Artikel mit Nummer anlegen, per Nummer und per Name finden, Bestellung mit Positionsnotiz anlegen; die Notiz steht an der Position, auch nach einer Änderung (Fassung), und nicht im Event-Log.

## Einordnung

- **Berührt:** [FEST] Regel 3 (ein Eingang `createOrder`), Regel 7 (Event-Log), Regel 9 (eine Speisekarte) · Schemas `menu.ts`, `create-order.ts` (`CreateOrderItem`), `amend-order.ts` · DB-Migration (neue Spalten, kein Ändern bestehender Migrationen) · Bon-Inhalt (später, Druck-AP)
- **Personendaten:** Freitext an der Position kann Personendaten enthalten → Hinweis „ohne Namen" wie bei der Storno-Notiz, Längengrenze, nie in Logs; `compliance-guard` prüft
- **Business Brain:** keine Seite berührt
- **Nicht Teil dieses Pakets:** Oberfläche (AP-031 / AP-012), Bon-Layout, KI-Gesprächsführung (die KI darf die Nummer später ebenfalls nutzen — eigenes Thema)

## Abnahmekriterien

- [x] Test zuerst: Artikelnummer optional, eindeutig je Tenant (Zwei-Tenant-Test: gleiche Nummer in zwei Restaurants erlaubt)
- [x] Test zuerst: Artikelsuche findet per Nummer (Präfix, zuerst) und per Name (Groß/klein, ß/ss), nur in der eigenen Speisekarte (Zwei-Tenant-Test)
- [x] Test zuerst: Position mit Notiz wird angelegt und löschbar gespeichert (nicht im Event-Log, dort nur „hat Notiz"); Längengrenze 140 greift; leere Notiz wird abgelehnt
- [x] Notiz bleibt bei `amendOrder` erhalten bzw. ist änderbar (Fassung)
- [x] Schemas sind die eine Definition (`z.infer`), Migration neu, RLS unverändert wirksam
- [x] `compliance-guard` ohne Blocker (Freitext)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte, Datei-Liste |
| 2 | `tdd-guide`, Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst |
| 3 | Umsetzung | kleinste Änderung |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `type-design-analyzer` | Prüfen |

## Schritte

Plan von `planner` (2026-10-16), von Jarvis geprüft und an zwei Stellen vereinfacht (markiert mit *Jarvis*).

1. **Gemeinsame Such-Normalisierung** — `normalizeSearchText` (Groß/klein, ß→ss, Leerzeichen) aus `schemas/src/street.ts` herauslösen; die Straßen-Normalisierung baut darauf auf (eine Definition). Straßen-Tests bleiben grün.
2. **Artikelnummer** — `item_number` optional (Text, max. 16) in `menu.ts`/`menu-commands.ts`; Migration 0012: Spalte + eindeutiger Index je Tenant auf die **kleingeschriebene** Nummer („23A" = „23a"); `createMenuItem` meldet `item_number_taken`. Zwei-Tenant-Test: gleiche Nummer in zwei Restaurants erlaubt, doppelt im selben abgelehnt.
3. **Artikelsuche** `findMenuItemSuggestions` im Kern — *Jarvis:* statt gespeicherter Suchspalten werden die aktiven Artikel des eigenen Restaurants (über RLS) gelesen und im Code mit `normalizeSearchText` gefiltert. Eine Speisekarte hat wenige hundert Artikel; so gibt es nur **eine** Normalisierung und keine zweite in SQL, die abweichen könnte. Reihenfolge: Nummern-Präfix zuerst, dann Namens-Treffer am **Wortanfang** (*Jarvis:* „sala" findet „Pizza Salami" — reiner Präfix des ganzen Namens fände nur „Pizza…"). Ohne Treffer leere Liste; das System wählt nie selbst aus. Zwei-Tenant-Test, archivierte Artikel ausgeschlossen.
4. **Positionsnotiz** — `note` (1–140) in `CreateOrderItemSchema` (gilt auch für `amendOrder`); Migration 0013: Tabelle `order_item_notes` je `(tenant_id, order_id, revision, position_no)` mit Fremdschlüssel auf die Position, RLS + Policy, `fluvo_app` nur SELECT/INSERT. Löschen nur über den Betreiber-Pfad wie `order_customer_details` (Datenklasse a, ADR 0016). Im Event-Log nur die Zahl `positions_with_note`, nie der Text. `amendOrder`: Notizen der neuen Fassung aus der Eingabe, beim reinen Bestellartwechsel kopiert. Tests: Schema (leer/141 abgelehnt), DB (Zeile da, Event ohne Text), Fassungen, Grants, Zwei-Tenant.
5. **Vorführung** in `pnpm demo` — Nummern in zwei Restaurants, Suche per Nummer/Name/ß, Mandantentrennung, Bestellung mit Notiz, Änderung, Event-Log ohne Notiztext.

Keine HTTP-Route (kommt mit der Annahme-Oberfläche). Nummer nur beim Anlegen eines Artikels; Bearbeiten ist Folge-Scheibe.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, geprüft und vereinfacht von Jarvis), **Sirat hat freigegeben** am 2026-10-16, mit E1–E3
- [x] 2 · Testen zuerst — `tdd-guide`, 2026-10-16: 10 neue Testdateien + Grants-Matrix + Seed-Helfer; von Jarvis nachgeprüft: 12 Unit- und 20 DB-Fälle rot, alle wegen fehlender Funktion/Spalte/Tabelle/Feld; bestehende 606 Unit- und 850 DB-Tests grün
- [x] 3 · Bauen — 2026-10-16: Migrationen 0012 (Artikelnummer) und 0013 (`order_item_notes`), `normalizeSearchText`, `findMenuItemSuggestions`, Notizen in `createOrder`/`amendOrder`; von Jarvis nachgeprüft: `pnpm check` grün (unit 618, db 885). Entscheidungen Jarvis: Test-Aufbau korrigiert (Abholung ohne Namen → `name_required`, Assertions unverändert); FK streng auf die Position (neuer Test, erst rot gegen FK auf `orders`); keine Overloads, Alt-Tests importieren den einen Ergebnistyp. Folge-Notiz: Suche schlägt auch nicht verfügbare Artikel vor
- [x] 4 · Prüfen — 2026-10-16: `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `type-design-analyzer`, `silent-failure-hunter` ohne Vorwissen — **Blocker: keine**. SOLLTE behoben (Test zuerst rot): Notiz wird getrimmt, reine Leerzeichen abgelehnt; neuer Test nutzt den einen Ergebnistyp; `as`-Cast im Test ersetzt. Compliance-Folgen (Privacy-Scheibe, Löschung über alle Fassungen, Rechtsfrage Notiz ohne Kontakt) in Q10 eingetragen
- [x] 5 · Verifizieren — 2026-10-16: **`pnpm check` grün (unit 620, db 885)**, `pnpm audit --prod` 0, `pnpm demo` Exit 0 (neuer Abschnitt 18, Review ohne Vorwissen: Blocker keine), Scan auf Geheimnisse/Vertrauliches ohne Treffer. Kein `security-reviewer` nötig (kein Login, Token, Webhook, Zahlung). Hinweis: Ein Lauf parallel zu `pnpm demo` war rot (beide teilen die Test-DB) — allein wiederholt grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung (`pnpm demo` Abschnitt 18) bestätigt am 2026-10-16; `/handoff`, Doku und Code-Übersicht nachgezogen

## Braucht von Sirat

- ~~Freigabe und Code-Ansage~~ — erteilt 2026-10-16, mit Suche über Nummer **und** Name und Notiz löschbar statt im Event-Log
- ~~Freigabe des Plans~~ — erteilt 2026-10-16 mit den Empfehlungen: **E1** Nummer eindeutig ohne Groß/klein („23A" = „23a") · **E2** Namenssuche am Wortanfang (nicht „enthält" mitten im Wort) · **E3** Positionsnotiz je Fassung nur anfügen; entfernen per Änderung (neue Fassung ohne Notiz), endgültiges Löschen nur über den Betreiber-Pfad
- Länge der Positionsnotiz → **140 Zeichen** (Sirat, 2026-10-15)
- Form der Artikelnummer → **mit Buchstaben** (Sirat, 2026-10-15); kein Artikelname beginnt mit einer Ziffer

## Ergebnis

- **Artikelnummer:** optional, Text bis 16 Zeichen, eindeutig je Restaurant ohne Groß/klein (Migration 0012, partieller Unique-Index); Dublette → `item_number_taken`.
- **Artikelsuche** `findMenuItemSuggestions`: Nummern-Präfix zuerst, dann Namen am Wortanfang, ß/ss und Groß/klein egal, nur eigene Karte, schlägt nur vor. Eine Normalisierung `normalizeSearchText` für Artikel und Straßen.
- **Positionsnotiz:** 1–140 Zeichen, getrimmt, in `order_item_notes` (Migration 0013, Klasse a, nur anfügen, FK auf die Position); im Event-Log nur `positions_with_note`. Bei `amendOrder` gilt die Notiz der neuen Eingabe; beim reinen Bestellartwechsel wird sie kopiert.
- Stand 2026-10-16: `pnpm check` grün (unit 620, db 885), `pnpm audit --prod` 0, Vorführung bestätigt.
- **Offene Reste / Hinweise:** Eine Änderung mit `items` ersetzt die ganze Positionsliste — die Annahme-Oberfläche muss bestehende Notizen mitschicken, sonst entfallen sie in der neuen Fassung. Suche schlägt auch nicht verfügbare Artikel vor (Oberfläche soll sie kennzeichnen). Nummer nur beim Anlegen, Umnummerieren ist Folge. HTTP-Route für die Suche kommt mit der Oberfläche. Privacy-Scheibe muss `order_item_notes` aufnehmen (Q10).
