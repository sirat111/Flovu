# AP-024 · Scheibe 8: Abschluss je Mitarbeiter und Tagesabschluss

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-06
- **Herkunft:** Vorschlag Jarvis (Lücke aus Kreuzverhör FA-15/FA-16, Runden 62–63)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 4.8 — Notwendigkeit: Tresen-Geld und Tagesabschluss sind im Piloten Alltag; AP-022 liest `business_day_closings` nur
- **Epic:** AP-015
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich, dass jeder Mitarbeiter am Schichtende sein Bargeld und seine Gutscheine sauber abgibt und ich am Ende des Geschäftstags den Tag bewusst schließe, damit Geld, Schwund und Storno je Person nachvollziehbar sind und der Tag danach feststeht.

Größe: 4 Tage. Abhängig von: AP-019, AP-022.

**Vorführung:** Ein Demo-Skript zeigt zwei Mitarbeiter-Abschlüsse (Bargeld, Gutschein-Zeile, Anzahl Storno/ohne Bezahlung), einen Tagesabschluss, der wegen einer offenen fälligen Bestellung abgelehnt wird, danach gelingt, und einen Storno-Versuch nach dem Tagesabschluss, der abgelehnt wird.

## Einordnung

- **Berührt:** [FEST] Event-Log append-only, Kassendaten nur anfügen · K3 (Runden 55/56/63), K5 (`cash_settlements`, `staff_shifts`, `business_day_closings`, `orders.collected_*`, `collected_late`) · [OFFEN] Q2 (fiskalische Behandlung, Steuerberaterin)
- **Business Brain:** —
- **Grundlage:** FA-15, FA-16 (abgenommen), FA-19 (Schicht)
- **Nicht Teil dieses Pakets:** TSE/DSFinV-K (Q2), Oberfläche, Fahrer-Kassensturz

## Abnahmekriterien

- [ ] Abschluss je Mitarbeiter: Soll = Summe bar kassiert, Gutschein-Zeile (Anzahl, Summe) getrennt, Anzahl `ended_unpaid`/Storno; gemeldeter Betrag mit Pflicht-Kommentar bei Abweichung; Inhaber bestätigt; offene Bestellungen sperren ihn **nie**
- [ ] Tagesabschluss durch den Inhaber nur, wenn keine an diesem `business_date` fällige Bestellung in `received` steht und alle Mitarbeiter-Abschlüsse des Tages bestätigt sind; schreibt `business_day_closings` + Ereignis `business_day.closed`
- [ ] Vergessener Tagesabschluss sperrt den Betrieb nicht; offener Vortag wird angezeigt; kein automatischer Abschluss
- [ ] „Nachgetragen nach Ausfall" (`collected_late`) im Abschluss sichtbar
- [ ] Zwei-Tenant-Tests; Kassendaten append-only

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte innerhalb der Scheibe; Zuordnung Mitarbeiter-Abschluss ↔ `business_date` klären (K6) |
| 2 | `tdd-guide` + `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-fiscal` | Tests zuerst aus FA-15/FA-16/K3 |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `silent-failure-hunter`, `type-design-analyzer` | Prüfen ohne Vorwissen |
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
- Steuerberaterin für Q2 (der Pilot hat keine eigene)

## Ergebnis

—
