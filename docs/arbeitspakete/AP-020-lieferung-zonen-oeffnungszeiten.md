# AP-020 · Scheibe 4: Lieferung mit Zone, Mindestbestellwert und Öffnungszeit

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-06
- **Herkunft:** Vorschlag Jarvis (Zuschnitt `planner` aus AP-015, ADR 0018)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 4.4 — Nutzen: Lieferbestellung, der Hauptfall des Piloten
- **Epic:** AP-015
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Anrufer will ich eine Lieferung bestellen, bei der Zone, Liefergebühr, Mindestbestellwert und Öffnungszeit geprüft werden, damit nur gültige Bestellungen entstehen und Ablehnungen sauber zurückkommen.

Größe: 3–4 Tage. Abhängig von: AP-019.

**Vorführung:** Ein Testlauf zeigt vier Fälle: Lieferung in der Zone mit Gebühr und Lieferzeit; Adresse außerhalb → Ablehnung; unter Mindestbestellwert → Ablehnung (Gebühr zählt nicht mit); außerhalb der Öffnungszeit → Ablehnung.

## Einordnung

- **Berührt:** [FEST] Regeln 2–7 aus CLAUDE.md, soweit die Scheibe sie einführt · Zustandskette ADR 0015 · Datenklassen ADR 0016 · Werkzeuge ADR 0017
- **Business Brain:** —
- **Grundlage:** K3 `docs/konzept/modelle/zustand-bestellung.md`, K5 `docs/konzept/modelle/er-durchstich.md` + `docs/konzept/vertraege/datenwoerterbuch.md`, FA-01/FA-05
- **Pakete:** `schemas`, `db`, `core`
- **Nicht Teil dieses Pakets:** alles, was AP-015 als zurückgestellt führt (Voice, Druck, Oberflächen, Kundenstamm, Tresen-Abschluss, TSE)

## Abnahmekriterien

- [ ] Migration für `delivery_zones`, `opening_hours` (mehrere Fenster je Tag), `closures` — RLS + `GRANT` in derselben Migration
- [ ] Liefergebühr fließt in die Summe; Mindestbestellwert gegen den Warenwert ohne Gebühr (FA-01 9a)
- [ ] Zeitprüfung in der Zeitzone des Restaurants, Uhr hereingereicht
- [ ] Alle drei Ablehnungen als typisiertes Ergebnis; Zwei-Tenant-Test je Tabelle

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte von PR-Größe innerhalb der Scheibe |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: FA-01-T1, FA-01-T14, FA-01-T16, FA-05-T9, Öffnungszeit/Ruhetag, Zwei-Tenant-Test |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter`, `type-design-analyzer` | Prüfen ohne Vorwissen |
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
