# AP-126 · Bon-Layout als reine Funktion (Druck-Modul S3a)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-12 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Plan `planner` 2026-11-12 für das Druck-Modul, Scheiben aus AP-087
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-12: Code für die Druck-Kette freigegeben, ohne Ansage je Paket
- **Phase:** —
- **Rang:** 2.933 — Notwendigkeit: Inhalt des Bons nach Sirats Vorlage
- **Epic:** AP-087
- **In Arbeit seit:** 2026-11-12 · **Fertig am:** 2026-11-19

## Ziel

> Als Küche will ich alle Bestelldaten klar auf dem Bon, damit nichts nachgefragt wird.

## Einordnung

- **Berührt:** [STACK] ADR 0039, ADR 0056 · Regeln 2, 6, 8, 10 · [Bon-Muster](../konzept/oberflaechen/bon/bon-muster.md), [Bon-Inhalte](../konzept/oberflaechen/bon/bon-inhalte.md)
- **Business Brain:** —

## Abnahmekriterien

- [x] `renderReceipt` ohne Datenbank: Lieferung zwei Exemplare, Abholung und Mitnehmen eines, Vorbestellung, Preis von Hand, Adresse fehlt, ohne Zeit — `receipt-layout.test.ts`
- [x] Größenregel und Aufbau nach Bon-Muster (Testdruck 2026-11-11), Zeitzone des Restaurants, Tausenderpunkt (E9) — `receipt-layout.test.ts`
- [x] Schnappschuss-Tests — ganze Bons Zeile für Zeile in `receipt-layout.test.ts`
- [x] `pnpm check` grün, Prüfung ohne Vorwissen ohne Blocker — siehe Phase 4 und 5

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Tests zuerst |
| 2 | Bau-Agent | Umsetzung gegen die Tests |
| 3 | code-reviewer, type-design-analyzer, compliance-guard | Prüfung ohne Vorwissen |

## Arbeitszyklus

- [x] 1 · Planen — Plan `planner` 2026-11-12, Code freigegeben von Sirat ohne Ansage je Paket
- [x] 2 · Testen zuerst — 34 Layout-Tests, zuerst rot (PR #136)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen; gemergt mit PR #136
- [x] 4 · Prüfen — `code-reviewer`, `compliance-guard` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check` grün lokal und in der CI (PR #136)
- [x] 6 · Vorführen und Sichern — Vorführung mit dem echten Bon am Drucker von Sirat bestätigt (2026-11-19); gemergt #136

## Braucht von Sirat

—

## Ergebnis

—
