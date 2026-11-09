# AP-099 · Inhaber: Leiste, Profil und Übersicht

- **Status:** in Arbeit
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-09
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** Planen
- **Rang:** 2.11 — Notwendigkeit: Rahmen für alle weiteren Inhaber-Seiten; zuerst gewünscht (Sirat)
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-09 · **Fertig am:** —

## Ziel

> Als Inhaber will ich nach der Anmeldung auf einen Blick sehen, wie der Tag läuft, und von dort jede Einstellung erreichen, damit ich nicht suchen muss.

**Vorführung:** Am Handy anmelden, Übersicht mit Stand und Tageszahlen sehen, über Leiste und Kacheln zwischen den Seiten wechseln, im Profil abmelden.

## Einordnung

- **Berührt:** FA-16 (Tageszahlen ohne Geld, ADR 0033) · ADR 0050 · Prototyp `inhaber-uebersicht`, `inhaber-profil`, `shared/inhaber.*`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Abschnitt „Was die Annahme geändert hat“ (kommt mit AP-105); Stand von KI und Annahmestopp (Backend fehlt, siehe AP-098)

## Abnahmekriterien

- [ ] 1 · Leiste unten mit den vier Ansichten plus Person wie im Prototyp; Seitenwechsel per Adresse, die Zurück-Taste funktioniert
- [ ] 2 · Lese-Route für die Tageszahlen (Bestellungen, offen, Storno, nicht abgeholt) nur für den Inhaber, mit Zwei-Tenant-Test
- [ ] 3 · Übersicht zeigt den Stand des Betriebs (geöffnet oder geschlossen aus den Öffnungszeiten), die Tageszahlen und alle Bereiche als Kacheln; noch nicht gebaute Bereiche sind als solche erkennbar
- [ ] 4 · Profil-Seite: wer angemeldet ist, Thema, Abmelden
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
