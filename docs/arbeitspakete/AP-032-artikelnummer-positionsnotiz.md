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

Danach kennt die Speisekarte eine optionale **Artikelnummer** (Text, nicht Zahl; Pilot nutzt Buchstaben „23a"/„P12"), eine **Artikelsuche über Nummer und Name** in einem Feld und eine kurze löschbare **Positionsnotiz**. Details im Ergebnis.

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

1. **Gemeinsame Such-Normalisierung** `normalizeSearchText` (Groß/klein, ß→ss) aus `schemas/src/street.ts` herauslösen — eine Definition für Artikel und Straßen.
2. **Artikelnummer** `item_number` (Text, max. 16) in `menu.ts`/`menu-commands.ts`, Migration 0012 mit eindeutigem Index je Tenant auf die kleingeschriebene Nummer.
3. **Artikelsuche** `findMenuItemSuggestions` — *Jarvis:* aktive Artikel über RLS lesen und im Code mit `normalizeSearchText` filtern (keine zweite Normalisierung in SQL); Namens-Treffer am **Wortanfang** (*Jarvis:* „sala" findet „Pizza Salami").
4. **Positionsnotiz** `note` (1–140) in `CreateOrderItemSchema`, Migration 0013 (Tabelle `order_item_notes`).
5. **Vorführung** in `pnpm demo`.

Details und Regeln im Ergebnis. Keine HTTP-Route (kommt mit der Annahme-Oberfläche); Nummer nur beim Anlegen, Bearbeiten ist Folge-Scheibe.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, geprüft und vereinfacht von Jarvis), **Sirat hat freigegeben** am 2026-10-16, mit E1–E3
- [x] 2 · Testen zuerst — 10 neue Testdateien + Grants-Matrix + Seed-Helfer; 12 Unit- und 20 DB-Fälle rot wegen fehlender Funktion/Spalte/Tabelle/Feld
- [x] 3 · Bauen — Migrationen 0012/0013, `normalizeSearchText`, `findMenuItemSuggestions`, Notizen in `createOrder`/`amendOrder`. Entscheidungen Jarvis: FK streng auf die Position (neuer Test, erst rot gegen FK auf `orders`); keine Overloads, Alt-Tests importieren den einen Ergebnistyp
- [x] 4 · Prüfen — `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `type-design-analyzer`, `silent-failure-hunter` ohne Vorwissen — **Blocker: keine**. SOLLTE behoben: Notiz getrimmt, reine Leerzeichen abgelehnt; `as`-Cast im Test ersetzt. Compliance-Folgen (Privacy-Scheibe, Löschung über alle Fassungen, Rechtsfrage Notiz ohne Kontakt) in Q10
- [x] 5 · Verifizieren — `pnpm check` grün, `pnpm audit --prod` 0, `pnpm demo` Exit 0 (neuer Abschnitt 18), Scan auf Geheimnisse ohne Treffer. Kein `security-reviewer` nötig (kein Login/Token/Webhook/Zahlung)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung (`pnpm demo` Abschnitt 18) bestätigt am 2026-10-16; `/handoff`, Doku und Code-Übersicht nachgezogen

## Braucht von Sirat

Freigabe und Code-Ansage erteilt 2026-10-16. Entscheidungen Sirat: Suche über Nummer **und** Name; Notiz löschbar statt im Event-Log; **E1** Nummer eindeutig ohne Groß/klein („23A" = „23a") · **E2** Namenssuche am Wortanfang · **E3** Positionsnotiz je Fassung nur anfügen, entfernen per Änderung, endgültiges Löschen nur über den Betreiber-Pfad; Notizlänge **140 Zeichen**; Artikelnummer **mit Buchstaben** (kein Artikelname beginnt mit einer Ziffer).

## Ergebnis

- **Artikelnummer:** optional, Text bis 16 Zeichen, eindeutig je Restaurant ohne Groß/klein (Migration 0012, partieller Unique-Index); Dublette → `item_number_taken`.
- **Artikelsuche** `findMenuItemSuggestions`: Nummern-Präfix zuerst, dann Namen am Wortanfang, ß/ss und Groß/klein egal, nur eigene Karte, schlägt nur vor. Eine Normalisierung `normalizeSearchText` für Artikel und Straßen.
- **Positionsnotiz:** 1–140 Zeichen, getrimmt, in `order_item_notes` (Migration 0013, Klasse a, nur anfügen, FK auf die Position); im Event-Log nur `positions_with_note`. Bei `amendOrder` gilt die Notiz der neuen Eingabe; beim reinen Bestellartwechsel wird sie kopiert.
- Stand 2026-10-16: `pnpm check` grün (unit 620, db 885), `pnpm audit --prod` 0, Vorführung bestätigt.
- **Offene Reste / Hinweise:** Eine Änderung mit `items` ersetzt die ganze Positionsliste — die Annahme-Oberfläche muss bestehende Notizen mitschicken, sonst entfallen sie in der neuen Fassung. Suche schlägt auch nicht verfügbare Artikel vor (Oberfläche soll sie kennzeichnen). Nummer nur beim Anlegen, Umnummerieren ist Folge. HTTP-Route für die Suche kommt mit der Oberfläche. Privacy-Scheibe muss `order_item_notes` aufnehmen (Q10).
