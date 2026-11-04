# AP-082 · Heute und Übersicht schlanker: weniger Text, Symbole

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-03 · **Zuletzt geändert:** 2026-11-03
- **Herkunft:** Befund Sirat beim Prototyp-Vergleich (2026-11-03) und systematischer Abgleich
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Ansage steht aus (Epic AP-060, Bau nach Planfreigabe)
- **Phase:** —
- **Rang:** 2.892 — Nutzen: Seiten auf einen Blick lesbar; abgeschnittener Text ist ein sichtbarer Fehler
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich Heute und Übersicht auf einen Blick erfassen, damit ich im Stress nicht lesen muss.

Auf „Heute“ ist „11 Bestellungen, neueste zuerst“ am Rand abgeschnitten (Verdacht: Tabelle mit runden Ecken schneidet die Beschriftung, am Browser bestätigen). Dazu weniger Text, dafür Symbole, nach dem Muster aus AP-079. Erst im Prototyp zeigen, dann bauen.

**Vorführung:** Prototyp-Stand ansehen, dann Heute und Übersicht am Tablet: nichts abgeschnitten, weniger Text, alles Wichtige bleibt als Wort für Vorleser erreichbar.

## Einordnung

- **Berührt:** [STACK] ADR 0032, ADR 0044 · Skill `fluvo-design-system`
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Live-Meldung (AP-067), Tagesabschluss-Hinweis

## Abnahmekriterien

- [ ] Der Text über der Tabelle auf „Heute“ ist vollständig lesbar, mit Test.
- [ ] Zeilen und Kopf tragen weniger Text; Symbole haben einen zugänglichen Namen und ersetzen kein Wort, das nur so erkennbar wäre.
- [ ] Aus dem Abgleich mit erledigt: Spaltenreihenfolge der Übersicht wie im Prototyp, Leerzustand „Alles im Fluss“, Verlauf oben im Blatt auf „Heute“, Ort statt nur PLZ, Stornieren-Blatt nennt Adresse, Name und Summe.
- [ ] Neu laden gemäß Sirats Entscheidung (siehe „Braucht von Sirat“).
- [ ] Blatt auf „Heute“ zeigt offline kein folgenloses „Erneut versuchen“ (wie die Übersicht).
- [ ] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan |
| 2 | Skills `fluvo-design-system`, `fluvo-accessibility` | Bausteine, Barrierefreiheit |
| 3 | `tdd-guide` | Tests zuerst, Umsetzung |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Folgt in Phase 1 (`planner`).

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Angefragt 2026-11-03: **Neu laden.** Sirat will den Knopf auf der Übersicht entfernen, früher war er seine Entscheidung (AP-066), im Prototyp gibt es ihn nicht. Ohne Knopf und ohne AP-067 lädt die Liste nur beim Öffnen, nach eigenen Befehlen, bei Rückkehr in den Tab und nach einem Ausfall neu. Eine Bestellung von einem anderen Gerät erschiene dann erst später.

## Ergebnis

—
