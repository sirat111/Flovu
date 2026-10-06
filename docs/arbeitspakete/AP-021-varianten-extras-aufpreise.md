# AP-021 · Scheibe 5: Größen, Extras und Aufpreise je Größe

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-06
- **Herkunft:** Vorschlag Jarvis (Zuschnitt `planner` aus AP-015, ADR 0018)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 4.5 — Nutzen: echte Speisekarte des Piloten abbildbar (Runden 54–55)
- **Epic:** AP-015
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Anrufer will ich Größen wählen und bepreiste Extras hinzufügen, deren Aufpreis je Größe der Server rechnet und einfriert, damit die Rechnung stimmt und nachrechenbar bleibt.

Größe: 3 Tage. Abhängig von: AP-018, AP-019 (sinnvoll nach AP-020).

**Vorführung:** Ein Testlauf zeigt „kleine Pizza mit extra Zwiebeln" mit dem Aufpreis der kleinen Größe und die nachrechenbare Positionssumme; ein Getränk ohne Größe bekommt automatisch die Standardvariante.

## Einordnung

- **Berührt:** [FEST] Regeln 2–7 aus CLAUDE.md, soweit die Scheibe sie einführt · Zustandskette ADR 0015 · Datenklassen ADR 0016 · Werkzeuge ADR 0017
- **Business Brain:** —
- **Grundlage:** K3 `docs/konzept/modelle/zustand-bestellung.md`, K5 `docs/konzept/modelle/er-durchstich.md` + `docs/konzept/vertraege/datenwoerterbuch.md`, FA-01/FA-05
- **Pakete:** `schemas`, `db`, `core`
- **Nicht Teil dieses Pakets:** alles, was AP-015 als zurückgestellt führt (Voice, Druck, Oberflächen, Kundenstamm, Tresen-Abschluss, TSE)

## Abnahmekriterien

- [ ] Migration für `menu_options` (ohne Preis) und `menu_option_variant_prices` (`surcharge_cents` je Extra und Größe, beide auf denselben Artikel) — RLS + `GRANT` in derselben Migration
- [ ] Regel im Kern: jeder Artikel hat mindestens eine Variante, fehlt die Größe, entsteht die Standardvariante; kein Grundpreis am Artikel
- [ ] `createOrder` friert Variante und Aufpreise ein (`options_snapshot` mit festem Zod-Schema)
- [ ] Preisrechnung um Aufpreise erweitert, weiter reine Funktion; Zwei-Tenant-Test

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte von PR-Größe innerhalb der Scheibe |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: FA-01-T22, Aufpreis je Größe, Standardvarianten-Regel (Runde 55), Nachrechenbarkeit der Position, Zwei-Tenant-Test |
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

- Code-Ansage (angefragt 2026-10-06)
- Vor Beginn: Abnahme von K3 (AP-005) und K5-Ausschnitt (AP-007)

## Ergebnis

—
