# AP-146 · Neue Bestellung: Ansagen und Darstellungs-Abschnitte herauslösen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Epic AP-138, Scheibe S6)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-13 (Epic AP-138, je Scheibe)
- **Phase:** Sichern
- **Rang:** 3.78 — Notwendigkeit: zweiter Schnitt in der größten Datei der Oberfläche, dazu die Reste aus S5
- **Epic:** AP-138
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-13

## Ziel

> Als Annahme-Kraft will ich, dass die Ansagen für Vorleser und die in sich geschlossenen Darstellungs-Abschnitte der Seite „Neue Bestellung“ eigene Teile sind, damit Änderungen an Ansage oder Darstellung nicht mehr die ganze Seite berühren.

Reine Umstrukturierung: Die App verhält sich danach genau wie vorher.

**Vorführung:** Alle vorhandenen Tests laufen unverändert grün; die Größenwerte der Datei in `tools/lint-limits/frozen-limits.mjs` sind gesunken.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln und Design-System unberührt)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Suche und Artikelbereich (Scheibe S7), Anlegen, Senden und Sperrgründe (Scheibe S8), sichtbare Texte, Verhalten

## Abnahmekriterien

- [x] Die Ansagen für Vorleser liegen außerhalb von `apps/web-staff/src/new-order/NewOrderPage.tsx`
- [x] In sich geschlossene Darstellungs-Abschnitte der Seite sind eigene Komponenten
- [x] Die längste Funktion in `NewOrderPage.tsx` ist um mindestens 250 Zeilen kürzer (1412 → 1155, Komplexität 176 → 124)
- [x] Die vermeidbaren Ausnahmen von der Lint-Regel für Effekt-Abhängigkeiten aus AP-144 sind entfernt (fünf)
- [ ] Tests für die seltenen Fokus-Rückfälle aus AP-144 liegen vor — teilweise: zwei ergänzt; vier weitere lassen sich über die echte Oberfläche nicht auslösen, dafür bewusst kein Test — so abgenommen (Sirat 2026-11-13)
- [x] Kein bestehender Test wurde geändert
- [x] Prüfkette grün (CI des Pull Requests)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Umsetzer-Agent | heutiges Verhalten mit Tests festhalten, dann herauslösen |
| 2 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen, Ansagen unverändert |
| 3 | Jarvis | Prüfkette, Pull Request |

## Schritte

1. Vorhandene Tests grün laufen lassen; wo Verhalten ungetestet ist, zuerst einen Test dafür.
2. Herauslösen, Größenwerte neu messen.
3. Prüfen, verifizieren.

## Arbeitszyklus

- [x] 1 · Planen — Scheibenplan im Epic AP-138; Sirat: „jetzt als Epic“ (2026-11-13)
- [x] 2 · Testen zuerst — 19 neue Tests, zuerst am alten Code grün, mit absichtlichen Fehlern rot
- [x] 3 · Bauen — herausgelöst nach `announcements.ts`, `use-draft-announcements.ts` (acht kleine Hooks) und fünf zustandslose Komponenten; fünf Lint-Ausnahmen entfernt; bestehende Tests unverändert grün
- [x] 4 · Prüfen — unabhängige Prüfung ohne Vorwissen: keine Verhaltensänderung, keine Blocker; 143 Ende-zu-Ende-Tests der Seite grün
- [x] 5 · Verifizieren — `pnpm check` in der CI des Pull Requests grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- Vorführung bestätigen.

## Ergebnis

Stand 2026-11-13, von Sirat bei der Vorführung bestätigt.

- **Entstanden:** unter `apps/web-staff/src/new-order/` die Ansagetexte in `announcements.ts`, Zustand und Effekte der Ansagen in `use-draft-announcements.ts` (acht kleine Hooks) und die zustandslosen Komponenten `AnnouncementRegions.tsx` (Live-Regionen), `DraftNotes.tsx` (Hinweise oben), `EntryTop.tsx` (Bestellart, Schritt-Reiter), `TicketActions.tsx` (Fußleiste des Zettels), `DiscardSheet.tsx` (Rückfrage vor dem Verwerfen); 19 neue Tests.
- **Größe:** längste Funktion von `NewOrderPage.tsx` 1412 → 1155 Zeilen, Komplexität 176 → 124.
- **Offen:** vier seltene Fokus-Rückfälle ohne Test, weil über die echte Oberfläche nicht auslösbar; Ansagen nicht mit einem Vorleser am Gerät geprüft.
