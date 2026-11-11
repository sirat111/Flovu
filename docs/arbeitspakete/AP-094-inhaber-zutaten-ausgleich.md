# AP-094 · Inhaberbereich: Zutaten und Ausgleich je Gericht pflegen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-06
- **Herkunft:** Auftrag Sirat (2026-11-05: Ausgleich wird im Inhaberbereich je Gericht festgelegt)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-05: Kette ohne weitere Freigabe (AP-060, Bau-Kette)
- **Phase:** Sichern
- **Rang:** 2.906 — Notwendigkeit: Ohne Pflege-Seite stehen Zutaten und Ausgleich nur in Testdaten
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-05 · **Fertig am:** 2026-11-06

## Ziel

> Als Inhaber will ich je Gericht die Zutaten pflegen und je Zutat festlegen, was ihr Weglassen ausgleicht, damit „ohne Champignons, dafür Zwiebeln“ bei mir genau so viel kostet, wie ich es will.

Das ist die erste echte Seite des Inhaberbereichs: Einstieg über die Bereichswahl und PIN ([AP-085](AP-085-restaurant-anmeldung-bereichswahl.md)), eine Schale und die Pflege der Zutaten. Der übrige Inhaberbereich ist nicht Teil davon; dafür fehlt noch Sirats Durchsicht von [AP-079](AP-079-prototyp-inhaber-bereich.md).

**Vorführung:** Als Inhaber anmelden, bei der Pizza eine Zutat anlegen und ihren Ausgleich setzen. In der Annahme „ohne …, dafür …“ wählen: Die Summe vom Server zeigt keinen Aufschlag. Als Aushilfe kommt man nicht auf die Seite.

## Einordnung

- **Berührt:** [FEST] Regel 5, 6, 8, 9 · ADR 0019, ADR 0025, ADR 0032, ADR 0044 · FA-12 · Q62
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** übrige Inhaber-Seiten (Speisekarte sonst, Lieferzonen, Zeitraster, Öffnungszeiten, Mitarbeiter), das Datenmodell und die Rechnung ([AP-075](AP-075-positionen-bearbeiten.md))

## Abnahmekriterien

- [x] Die Seite ist im Prototyp gezeichnet, bevor Code entsteht.
- [x] Der Inhaber legt je Gericht Zutaten an, ändert und entfernt sie und setzt je Zutat den Ausgleich; die Annahme sieht es sofort.
- [x] Nur die Rolle Inhaber darf schreiben, der Server prüft das; Zwei-Tenant-Test; jede Änderung steht im Protokoll.
- [x] Bereits angelegte Bestellungen bleiben unverändert.
- [x] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt; axe hell und dunkel; am Handy und am Tablet bedienbar.
- [x] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt (2026-11-06).

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skill `fluvo-design-system` | Seite im Prototyp |
| 2 | `planner`, `architect`, Skill `fluvo-multi-tenant` | Plan, Ort der Inhaber-Oberfläche im Code |
| 3 | `tdd-guide` | Tests zuerst |
| 4 | `tenant-isolation-guard`, `security-reviewer`, `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Schema und Ereignisse → Schreibrechte und Unique-Index → Kern-Befehle → Inhaber-Routen → Seite im Inhaberbereich → Ende-zu-Ende-Test.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, Freigabe Sirat 2026-11-05 für die Kette
- [x] 2 · Testen zuerst — Schema, Rechte, Kern, Routen, API-Client und Seite rot vor dem Code; E2E danach, per Mutation belegt
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect` (ohne Vorwissen), Blocker: keine; Typ, geteiltes Util, 320 px und Erstfokus „Abbrechen“ nachgezogen
- [x] 5 · Verifizieren — `pnpm check` grün (6020 Unit/Web, 2199 DB), `pnpm test:e2e` 596 grün, CI grün (#91), `pnpm audit --prod` ohne Funde
- [x] 6 · Vorführen und Sichern — Sirat hat es am 2026-11-06 gesehen, ohne Einwand

## Braucht von Sirat

Nur die gesammelte Vorführung.

## Ergebnis

Stand 2026-11-05: gebaut und verifiziert. Seite „Speisekarte“ im Inhaberbereich, je Gericht ein Blatt mit Zutaten (anlegen, ändern, entfernen) und Ausgleich in Euro. Nur der Inhaber schreibt (Route und Kern), Ereignisse `menu_ingredient.*` nur mit IDs und Cent, Name je Gericht eindeutig ohne Groß/Klein, Entfernen = archivieren. Bestehende Bestellungen bleiben unverändert.

**Abweichungen vom Prototyp:** Es fehlen „‹ Übersicht“, die Leiste unten und alles außer Zutaten (Preise, Extras, Allergene, Artikel anlegen). Der Knopf heißt weiter „Bearbeiten“. Zusätzliche Zustände für Laden, Störung, Bremse, „nur Inhaber“.

**Offen:**

- Wiederherstellen entfernter Zutaten gibt es nicht.
- Geht die Antwort beim Anlegen verloren, meldet das erneute Speichern „gibt es schon“ statt Erfolg.
- Die Annahme nennt bei einer inzwischen entfernten Zutat die Position, nicht die Zutat.
