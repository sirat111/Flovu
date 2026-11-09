# AP-100 · Inhaber: Tagesabschluss

- **Status:** freigegeben
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-09
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** —
- **Rang:** 2.12 — Notwendigkeit: der Tag muss abgeschlossen werden können (FA-16); zweiter Wunsch (Sirat)
- **Epic:** AP-098
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich den Tag abschließen und vorher sehen, was noch offen ist, damit am nächsten Morgen nichts Altes herumliegt.

**Vorführung:** Einen Tag mit offenen Bestellungen öffnen, eine davon dort beenden, Zahlen und Storno je Person sehen, den Tag abschließen.

## Einordnung

- **Berührt:** FA-16 · ADR 0033 (Tor ohne Geld) · Prototyp `inhaber-tagesabschluss` · Kern `closeBusinessDay`, `listUnclosedBusinessDays`, `countEndReasonsByActor`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Geld, Kassensturz, Abschluss je Mitarbeiter (ruht, ADR 0033)

## Abnahmekriterien

- [ ] 1 · Lese-Route je Geschäftstag: offene Bestellungen, Zahlen, Storno und Nicht abgeholt je Person; Zwei-Tenant-Test
- [ ] 2 · Seite zeigt „noch offen“ oder „abgeschlossen“ als eine Sache groß; offene Bestellungen lassen sich dort über die bestehenden Wege beenden
- [ ] 3 · Abschließen mit Rückfrage; Ablehnungen des Kerns (noch offen, schon abgeschlossen) als klare Meldung
- [ ] 4 · Nicht abgeschlossene Vortage sind erreichbar
- [ ] 5 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; Abweichungen benannt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | Bau-Agent + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility`, `fluvo-multi-tenant` | Bauen |
| 4 | `code-reviewer`, `react-reviewer`, `tenant-isolation-guard`, `a11y-architect` | Prüfung ohne Vorwissen |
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
