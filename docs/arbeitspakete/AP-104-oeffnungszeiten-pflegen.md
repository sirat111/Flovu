# AP-104 · Öffnungszeiten und Ausnahmen pflegen

- **Status:** freigegeben
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-09
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** —
- **Rang:** 2.16 — Notwendigkeit: Öffnungszeiten steuern Annahme, Vorbestellung und später die KI (Q15)
- **Epic:** AP-098
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich meine Wochenzeiten mit mehreren Fenstern und Ausnahmen wie Urlaub oder Feiertag selbst pflegen, damit niemand außerhalb der Öffnungszeit bestellt.

**Vorführung:** Eine Mittagspause, ein Fenster über Mitternacht und einen Feiertag eintragen; bei einer betroffenen Vorbestellung erscheint die Warnung mit Liste, nichts wird storniert.

## Einordnung

- **Berührt:** FA-18 · [OFFEN] Q47, Q43 (Zeitzone) · Kern `opening-hours-rule`, `opening-state` · Prototyp `inhaber-oeffnungszeiten`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Automatisches Stornieren betroffener Vorbestellungen (bewusst nie)

## Abnahmekriterien

- [ ] 1 · Pflegebefehle für Wochenregel und Ausnahmen mit den Regeln aus Q47 (Tagesgrenze in keinem Fenster, keine Überschneidung); Rechte per neuer Migration
- [ ] 2 · Routen nur für den Inhaber, Zwei-Tenant-Tests, Event je Änderung
- [ ] 3 · Warnung mit Liste betroffener Vorbestellungen vor dem Speichern
- [ ] 4 · Seite: Woche mit Zeitbalken und „heute“, Ausnahmen
- [ ] 5 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; Abweichungen benannt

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
