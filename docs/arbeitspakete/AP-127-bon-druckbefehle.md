# AP-127 · Bon als StarPRNT-Druckbefehle (Druck-Modul S3b)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-12 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Plan `planner` 2026-11-12 für das Druck-Modul, Scheiben aus AP-087
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-12: Code für die Druck-Kette freigegeben, ohne Ansage je Paket
- **Phase:** —
- **Rang:** 2.934 — Notwendigkeit: am Gerät belegter Druckweg (Text statt Bild)
- **Epic:** AP-087
- **In Arbeit seit:** 2026-11-12 · **Fertig am:** 2026-11-19

## Ziel

> Als Drucker will ich die Bon-Zeilen als Druckbefehle, damit kräftig und lesbar gedruckt wird.

## Einordnung

- **Berührt:** [STACK] ADR 0039, ADR 0056 · Regeln 2, 6, 8, 10 · [Bon-Muster](../konzept/oberflaechen/bon/bon-muster.md), [Bon-Inhalte](../konzept/oberflaechen/bon/bon-inhalte.md)
- **Business Brain:** —

## Abnahmekriterien

- [x] Kodierung in StarPRNT mit Codepage 1252, Umschreibung fremder Zeichen (E6), Größen, fett, weiß auf schwarz, Logo als Raster, Teilschnitt — `starprnt.test.ts`, `cp1252.test.ts`
- [x] Byte-Schnappschuss-Tests — `starprnt.test.ts`
- [x] `pnpm check` grün, Prüfung ohne Vorwissen ohne Blocker — siehe Phase 4 und 5

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Tests zuerst |
| 2 | Bau-Agent | Umsetzung gegen die Tests |
| 3 | code-reviewer, silent-failure-hunter | Prüfung ohne Vorwissen |

## Arbeitszyklus

- [x] 1 · Planen — Plan `planner` 2026-11-12, Code freigegeben von Sirat ohne Ansage je Paket
- [x] 2 · Testen zuerst — 144 Tests im Druck-Paket, zuerst rot (PR #137)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen; gemergt mit PR #137
- [x] 4 · Prüfen — `security-reviewer`, `silent-failure-hunter` (ohne Vorwissen), Blocker: keine (ein Fund behoben)
- [x] 5 · Verifizieren — `pnpm check` grün lokal und in der CI (PR #137)
- [x] 6 · Vorführen und Sichern — Vorführung mit dem echten Bon am Drucker von Sirat bestätigt (2026-11-19); gemergt #137

## Braucht von Sirat

—

## Ergebnis

—
