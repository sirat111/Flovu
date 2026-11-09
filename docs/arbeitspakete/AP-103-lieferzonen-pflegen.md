# AP-103 · Lieferzonen pflegen

- **Status:** freigegeben
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-09
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** —
- **Rang:** 2.15 — Risiko: heute zeigt sich Fehlpflege erst als Ablehnung beim Kunden (Q47)
- **Epic:** AP-098
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich je Zone Lieferzeit, Gebühr, Mindestwert und Orte selbst pflegen, damit Annahme und KI richtig zusagen.

**Vorführung:** Eine Zone anlegen, Werte ändern, einen Ort hinzufügen (doppelter Ort abgelehnt), Abholzeit ändern; die Annahme rechnet sofort mit den neuen Werten.

## Einordnung

- **Berührt:** FA-17 · [OFFEN] Q47 (Pflegebefehl, wird hier gebaut), Q74 · ADR 0041 · Prototyp `inhaber-lieferzonen`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Tagesänderung der Lieferzeit durch die Annahme (eigenes AP danach), bekannte Lieferorte (FA-24)

## Abnahmekriterien

- [ ] 1 · Pflegebefehle im Kern mit den Regeln aus Q47 (keine Zone ohne Gebühr und Mindestwert, kein doppelter Ort); Rechte per neuer Migration
- [ ] 2 · Routen nur für den Inhaber, Zwei-Tenant-Tests, Event je Änderung
- [ ] 3 · Seite: Zonen als Karten mit drei großen Werten, Orte, Abholzeit; Pflege-Hinweise aus ADR 0041 sichtbar
- [ ] 4 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; Abweichungen benannt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Tests |
| 3 | Bau-Agent + Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-design-system`, `fluvo-accessibility` | Bauen |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

1. Plan durch `planner`
2. Tests zuerst
3. Bauen, Prüfen ohne Vorwissen, `/verify`, PR gegen `main`

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor; freigegeben durch Sirats Bau-Kette vom 2026-11-09
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

—

## Ergebnis

—
