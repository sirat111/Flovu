# AP-297 · Werkzeuge aufräumen

- **Status:** in Arbeit
- **Angelegt:** 2026-12-26 · **Zuletzt geändert:** 2026-12-26
- **Herkunft:** Vorschlag Jarvis (offene Reste aus dem Qualitätsaudit Dezember)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-26
- **Phase:** Prüfen
- **Rang:** 2.954297 — Nutzen: Ein rotes Ergebnis nennt seinen Grund, und Nachschlagewerke stimmen wieder
- **Epic:** —
- **In Arbeit seit:** 2026-12-26 · **Fertig am:** —

## Ziel

> Als Sirat will ich, dass Prüfungen nur bei echten Fehlern anhalten und die Nachschlagewerke zum Code passen, damit niemand Zeit mit falschem Alarm oder falschen Angaben verliert.

Eine kurze Netz-Störung hält die Image-Prüfung nicht mehr an. Testdaten tragen keine Mobilnummer mehr, die jemandem gehören kann, und das Datenwörterbuch nennt jede gebaute Tabelle.

**Vorführung:** `pnpm check:traces` bei einer Testdatei mit einer nicht reservierten Mobilnummer: Die Prüfung hält an, nennt Datei und Zeile und schlägt einen reservierten Bereich vor.

## Einordnung

- **Berührt:** [STACK] Datenklassen je Tabelle (ADR 0016), nur beschrieben, nicht geändert · [OFFEN] Q98 und Q112 (Fristen der Betreiber-Tabellen), nur als „offen“ vermerkt
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets:** Fristen festlegen; die Regeln der Modulgrenzen; Festnetznummern in Testdaten maschinell prüfen

## Abnahmekriterien

- [x] Bricht das Laden des Vergleichs-Images ab, versucht es die Image-Prüfung insgesamt dreimal; danach nennt die Meldung den Grund und ob es am Netz, an der Registry, an Docker oder am Verweis im Dockerfile liegt; was beim nächsten Versuch gleich bliebe, wiederholt sie nicht
- [x] Ein echter Fund der Image-Prüfung wird nie wiederholt und nie verdeckt
- [x] `FLOVU_PORT` gilt für alle `serve:…:throwaway`-Befehle; ein ungültiger Wert hält an, bevor ein Container startet
- [ ] Mobilnummern in Code und Testdaten stammen nur aus Bereichen, die die Bundesnetzagentur für Medienproduktionen reserviert; `pnpm check:traces` meldet jede andere (offen: zwei Dateien, siehe Schritt 5)
- [x] Das Datenwörterbuch nennt jede Tabelle, die eine Migration anlegt; eine neue ohne Eintrag macht die Prüfkette rot
- [x] `pnpm typecheck` prüft auch Werkzeuge und Hooks; was noch fehlt, steht als Liste in `tsconfig.tools.json`, die nur kürzer werden darf
- [ ] `tools/` und `.claude/hooks` haben ein einheitliches Format in der Prüfkette
- [x] Das Cockpit nimmt nur lokale Adressen an

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | general-purpose, `fluvo-testlauf` | Teil 1: Tests zuerst, dann bauen |
| 2 | `code-reviewer`, `compliance-guard` | Prüfen ohne Vorwissen; Datenklassen und Löschregeln im Datenwörterbuch |
| 3 | `doc-updater` | Doku nachziehen |

## Schritte

1. Image-Prüfung: Vergleichs-Image vorab laden, Ladefehler begrenzt wiederholen, Ursache nennen.
2. `FLOVU_PORT` an die Wegwerf-Befehle durchreichen, mit Eingabeprüfung.
3. Mobilnummern durch reservierte ersetzen, Regel in `pnpm check:traces`.
4. Datenwörterbuch berichtigen und ergänzen, Test gegen die Migrationen; veraltete Sätze in `packages/modules/README.md` und `vitest.config.ts`.
5. Zwei Ausnahmen der Nummern-Regel auflösen, sobald dort niemand mehr arbeitet: `packages/modules/voice/test/fallback-agent-spec.test.ts` und `apps/web-staff/src/today/day-search.test.ts`; danach die Liste `STILL_OPEN` in `tools/process-traces/phone-numbers.mjs` löschen.
6. Typprüfung für `tools/` und `.claude/hooks` (`tsconfig.tools.json`), Teil von `pnpm typecheck` und der Kurzprüfung. Nur Kommentare mit Typen, kein geändertes Verhalten. Dauer: rund 2 s.
7. Cockpit: Anfragen nur unter `localhost` und `127.0.0.1` mit dem eigenen Port, sonst 403 ohne Inhalt; eine unlesbare Anfrage ergibt 400.
8. Einheitliches Format als eigener Schritt, sobald niemand sonst in diesen Ordnern arbeitet: 187 Dateien. In `.prettierignore` wird aus `.claude/` dann `.claude/*` und `!.claude/hooks/`; die vier Zeilen zu `tools/` entfallen, dafür kommt `tools/cockpit/index.html` hinein. `tools/merge-gate/merge-gate.test.mjs` erwartet dort `.claude/` und zieht mit.
9. Ausgenommene Ordner typisieren und aus der Liste streichen. Heute stehen dort: `.claude/hooks/lib/main-folder.mjs` und `session-state.mjs`, dazu in `tools/`: `backup-demo`, `cockpit`, `db-guard`, `deploy-check`, `doc-budget`, `lint-limits`, `pilot-db`, `proxy-check`, `restore-check`, `risikotests`, `server-check`, `work-packages`. Tests bleiben ausgenommen.
10. Aus der Prüfung eingearbeitet: `pnpm check:image` und `pnpm image:serve` laden das geprüfte Image nie nach (`--pull never`), Meldungen von Docker verlieren Zugangsdaten in Adressen, die Nummern-Regel liest auch `e2e/`, eine Änderung am Datenwörterbuch startet die Prüfkette; Datenwörterbuch an sieben älteren Stellen berichtigt.
11. Drei Tests zu gleichzeitigen Änderungen (Angebote, Angebot am Telefon) zählen nur noch das Warten aufeinander; vorher machte ein kurzes Warten auf andere Testdateien sie manchmal rot.
12. Drei Fragen in `docs/open-questions.md` ergänzen, sobald die Datei frei ist: Q112 um `operator_accounts` und `operator_price_list_versions`, Q10 um die Frist für `print_jobs`, Q98 um Adresse und Telefon in `tenants`.

**Vorschlag (nicht umgesetzt):** `.claude/rules/typescript.md` verlangt für jeden Cast eine Begründung, sagt aber nichts über Casts in JSDoc-Kommentaren der Werkzeuge. Dort festlegen, ob sie ohne Begründung erlaubt sind.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-26
- [x] 2 · Testen zuerst — Tests für Schritte 1 bis 4 geschrieben, waren rot: fehlender Baustein, „Exit-Code 125“ ohne Grund, `FLOVU_PORT` ohne Wirkung, Nummern ungemeldet, 16 Tabellen ohne Eintrag; Tests für Schritte 6 und 7 waren rot; Tests für die Funde aus der Prüfung waren rot
- [ ] 3 · Bauen — Schritte 1 bis 4, 6, 7, 10 und 11 gebaut; offen: Schritte 5, 8, 9 und 12, sobald die Dateien frei sind
- [ ] 4 · Prüfen — `code-reviewer`, `security-reviewer`, `database-reviewer`, `compliance-guard`, `tenant-isolation-guard` (ohne Vorwissen): keine Blocker, Hinweise eingearbeitet; offen: Prüfung der Schritte 5 und 8
- [ ] 5 · Verifizieren — `pnpm check:throwaway` am 2026-12-26 grün (24.613 Tests ohne und 8.755 mit Datenbank); offen: nach den Schritten 5 und 8 erneut; echter Lauf von `pnpm check:image`
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Merge (Stufe „hoch“: Werkzeuge der Prüfkette).

## Ergebnis

Gebaut und geprüft bis auf die offenen Schritte. **Nicht geprüft:** die Image-Prüfung mit echtem Docker-Image, Cockpit im Browser.
