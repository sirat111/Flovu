# AP-018 · Scheibe 2: Speisekarte und Preisrechnung

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-06
- **Herkunft:** Vorschlag Jarvis (Zuschnitt `planner` aus AP-015, ADR 0018)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 4.2 — Nutzen: Preise rechnet nur Code (Regel 5)
- **Epic:** AP-015
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Anrufer will ich den exakten, vom System gerechneten Preis genannt bekommen, damit nie ein Mensch oder die KI rechnet und jeder Cent nachvollziehbar ist.

Größe: 3 Tage. Abhängig von: AP-017.

**Vorführung:** Ein Demo-Skript rechnet für eine kleine Testkarte „2× Pizza klein" und druckt Positionen, Warenwert und enthaltene Steuer Zeile für Zeile in Cent.

## Einordnung

- **Berührt:** [FEST] Regeln 2–7 aus CLAUDE.md, soweit die Scheibe sie einführt · Zustandskette ADR 0015 · Datenklassen ADR 0016 · Werkzeuge ADR 0017
- **Business Brain:** —
- **Grundlage:** K3 `docs/konzept/modelle/zustand-bestellung.md`, K5 `docs/konzept/modelle/er-durchstich.md` + `docs/konzept/vertraege/datenwoerterbuch.md`, FA-01/FA-05
- **Pakete:** `schemas`, `db`, `core`
- **Nicht Teil dieses Pakets:** alles, was AP-015 als zurückgestellt führt (Voice, Druck, Oberflächen, Kundenstamm, Tresen-Abschluss, TSE)

## Abnahmekriterien

- [ ] Migration für `menus`, `menu_categories`, `menu_items` (ohne Preisfeld), `menu_item_variants` (`price_cents`) — je `tenant_id`, zusammengesetzte Fremdschlüssel, RLS + `GRANT` in derselben Migration
- [ ] Preisrechnung als reine Funktion in `core`: Cent-Ganzzahlen, Preis aus der Variante, `line_total = unit_price × quantity`, Warenwert = Summe der Positionen
- [ ] Steuer je Position als brutto + enthaltene USt (`tax_cents`, Bauannahme bis S1); Umstellung auf netto bliebe eine neue Migration ohne Neuberechnung
- [ ] Zwei-Tenant-Test je neue Tabelle und Abfrage

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte von PR-Größe innerhalb der Scheibe |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: Preisanteile aus FA-01-T1/T9 und FA-05-T1, Rundung und Steuer je Position, Zwei-Tenant-Test Speisekarte |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `type-design-analyzer` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage; S1 (Steuerberaterin) muss vor dem ersten echten Einsatz vorliegen (angefragt 2026-10-06)
- Vor Beginn: Abnahme von K3 (AP-005) und K5-Ausschnitt (AP-007)

## Ergebnis

—
