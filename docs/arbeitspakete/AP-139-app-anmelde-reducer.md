# AP-139 · App: Anmelde-Übergänge als eigene Funktion

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Epic AP-138, Scheibe S1)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-13 (Epic AP-138, je Scheibe)
- **Phase:** Sichern
- **Rang:** 3.71 — Notwendigkeit: erste und risikoärmste Scheibe des Epics, reine Zustandslogik
- **Epic:** AP-138
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-13

## Ziel

> Als Gründer will ich, dass die Zustandsübergänge der Anmeldung in einer eigenen, einzeln testbaren Funktion liegen, damit Änderungen an Anmeldung und PIN-Eingabe nicht mehr die ganze App-Hülle berühren.

Reine Umstrukturierung: Die App verhält sich danach genau wie vorher.

**Vorführung:** Alle vorhandenen Tests der App-Hülle laufen unverändert grün; der Komplexitätswert von `App.tsx` in `tools/lint-limits/frozen-limits.mjs` ist gesunken.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln und Design-System unberührt)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Bildschirme aus `renderScreen` herauslösen (Scheibe S10), sichtbare Texte, Verhalten

## Abnahmekriterien

- [x] Der Anmelde-Zweig des `reducer` in `apps/web-staff/src/App.tsx` liegt als reine Funktion in einer eigenen Datei
- [x] Kein bestehender Test wurde geändert; alle `App.*.test.tsx` sind grün (21 Dateien, 419 Tests)
- [x] Der Komplexitätswert von `App.tsx` in `frozen-limits.mjs` ist gesunken (97 → 80); die neuen Dateien liegen unter den allgemeinen Grenzen
- [x] Prüfkette ohne Datenbank grün (Typen, Lint, Prozess-Spuren, Doku-Grenzen, Modulgrenzen, Format, 8075 Unit- und Oberflächen-Tests); die Datenbank-Tests laufen in der CI des Pull Requests, weil diese Arbeitskopie keine eigene Datenbank hat

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Umsetzer-Agent | Übergänge mit einem eigenen Test festhalten, dann herauslösen |
| 2 | `code-reviewer`, `react-reviewer` | Prüfung ohne Vorwissen |
| 3 | Jarvis | `pnpm check` |

## Schritte

1. Vorhandene Tests grün laufen lassen; heutige Übergänge mit einem eigenen Test festhalten.
2. Herauslösen, Größenwerte neu messen.
3. Prüfen, verifizieren.

## Arbeitszyklus

- [x] 1 · Planen — Scheibenplan im Epic AP-138; Sirat: „jetzt als Epic“ (2026-11-13)
- [x] 2 · Testen zuerst — 41 neue Fälle halten die Übergänge fest; am alten Code grün, mit zwei absichtlichen Fehlern rot
- [x] 3 · Bauen — herausgelöst nach `signin-reducer.ts`, Typen nach `app-state.ts`; alle bestehenden Tests unverändert grün
- [x] 4 · Prüfen — `code-reviewer` ohne Vorwissen hat den alten und den neuen Ablauf Aktion für Aktion verglichen: keine Verhaltensänderung, Blocker: keine; zwei Hinweise bereinigt
- [x] 5 · Verifizieren — siehe Abnahmekriterien; keine neue Abhängigkeit
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- Vorführung bestätigen.

## Ergebnis

Stand 2026-11-13, von Sirat bei der Vorführung bestätigt.

- **Entstanden:** `apps/web-staff/src/signin-reducer.ts` (Übergänge der Anmeldung), `app-state.ts` (Zustands- und Aktions-Typen, wörtlich verschoben), `signin-reducer.test.ts`.
- **Größe:** Die herausgelöste Funktion sank von Komplexität 97 auf 57. Der Wert der ganzen Datei `App.tsx` sinkt nur auf 80, weil die Bildschirme (`AppScreens`, `renderScreen`) selbst bei 80 liegen; das ist Scheibe S10.
- **Nicht geprüft:** `react-reviewer` ist nicht gelaufen (keine Komponente, kein Effekt und kein Ref berührt). Dass Anmelde-Aktionen auf anderen Bildschirmen wirkungslos bleiben, sichern nur die bestehenden Oberflächen-Tests.
- **Folge:** Scheibe S10 löst die Bildschirme heraus und sollte dabei auch den Haupt-`reducer` einzeln testbar machen.
