# AP-106 · Inhaber: Mitarbeiter und Geräte

- **Status:** freigegeben
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-09
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** —
- **Rang:** 2.18 — Notwendigkeit: Personen und Geräte ohne Entwickler verwalten; Schreib-Routen stehen schon
- **Epic:** AP-098
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich Personen anlegen, ihre PIN setzen, sie deaktivieren und Geräte sperren, damit nur Berechtigte an die Annahme kommen.

**Vorführung:** Eine Person anlegen, PIN setzen, deaktivieren; ein Gerät sperren; der Inhaber selbst lässt sich nicht deaktivieren.

## Einordnung

- **Berührt:** ADR 0025 · Routen `/users`, `/devices` (vorhanden) · Prototyp `inhaber-mitarbeiter`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** „Wieder aktivieren“ einer Person (Backend fehlt); neuer Weg, wie ein Geräte-Token aufs Gerät kommt, falls es keinen gibt

## Abnahmekriterien

- [ ] 1 · Lese-Routen für Personen und Geräte, nur Inhaber, Zwei-Tenant-Test
- [ ] 2 · Seite: Person anlegen, PIN setzen (4 bis 6 Ziffern), deaktivieren; Gerät sperren; der Inhaber bleibt aktiv
- [ ] 3 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; Abweichungen benannt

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

Wird beim Bau geklärt: Wie kommt ein neues Gerät heute zu seinem Zugang, und soll „Wieder aktivieren“ mit hinein?

## Ergebnis

—
