# AP-094 · Inhaberbereich: Zutaten und Ausgleich je Gericht pflegen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Auftrag Sirat (2026-11-05: Ausgleich wird im Inhaberbereich je Gericht festgelegt)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — Sirat 2026-11-05: Kette ohne weitere Freigabe (AP-060, Bau-Kette)
- **Phase:** —
- **Rang:** 2.906 — Notwendigkeit: Ohne Pflege-Seite stehen Zutaten und Ausgleich nur in Testdaten
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich je Gericht die Zutaten pflegen und je Zutat festlegen, was ihr Weglassen ausgleicht, damit „ohne Champignons, dafür Zwiebeln“ bei mir genau so viel kostet, wie ich es will.

Das ist die erste echte Seite des Inhaberbereichs: Einstieg über die Bereichswahl und PIN ([AP-085](AP-085-restaurant-anmeldung-bereichswahl.md)), eine Schale und die Pflege der Zutaten. Der übrige Inhaberbereich ist nicht Teil davon; dafür fehlt noch Sirats Durchsicht von [AP-079](AP-079-prototyp-inhaber-bereich.md).

**Vorführung:** Als Inhaber anmelden, bei der Pizza eine Zutat anlegen und ihren Ausgleich setzen. In der Annahme „ohne …, dafür …“ wählen: Die Summe vom Server zeigt keinen Aufschlag. Als Aushilfe kommt man nicht auf die Seite.

## Einordnung

- **Berührt:** [FEST] Regel 5, 6, 8, 9 · ADR 0019, ADR 0025, ADR 0032, ADR 0044 · FA-12 · Q62
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** übrige Inhaber-Seiten (Speisekarte sonst, Lieferzonen, Zeitraster, Öffnungszeiten, Mitarbeiter), das Datenmodell und die Rechnung ([AP-075](AP-075-positionen-bearbeiten.md))

## Abnahmekriterien

- [ ] Die Seite ist im Prototyp gezeichnet, bevor Code entsteht.
- [ ] Der Inhaber legt je Gericht Zutaten an, ändert und entfernt sie und setzt je Zutat den Ausgleich; die Annahme sieht es sofort.
- [ ] Nur die Rolle Inhaber darf schreiben, der Server prüft das; Zwei-Tenant-Test; jede Änderung steht im Protokoll.
- [ ] Bereits angelegte Bestellungen bleiben unverändert.
- [ ] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt; axe hell und dunkel; am Handy und am Tablet bedienbar.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skill `fluvo-design-system` | Seite im Prototyp |
| 2 | `planner`, `architect`, Skill `fluvo-multi-tenant` | Plan, Ort der Inhaber-Oberfläche im Code |
| 3 | `tdd-guide` | Tests zuerst |
| 4 | `tenant-isolation-guard`, `security-reviewer`, `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Folgt in Phase 1 (`planner`).

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, Freigabe Sirat 2026-11-05 für die Kette
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Nichts vor dem Bau. Vorführung gesammelt nach der Kette.

## Ergebnis

—
