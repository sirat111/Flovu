# AP-297 · Werkzeuge aufräumen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-26 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Vorschlag Jarvis (offene Reste aus dem Qualitätsaudit Dezember)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-26
- **Phase:** Vorführen und Sichern
- **Rang:** 2.954297 — Nutzen: Ein rotes Ergebnis nennt seinen Grund, und Nachschlagewerke stimmen wieder
- **Epic:** —
- **In Arbeit seit:** 2026-12-26 · **Fertig am:** 2026-12-28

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
- [x] Mobilnummern in Code und Testdaten stammen nur aus Bereichen, die die Bundesnetzagentur für Medienproduktionen reserviert; `pnpm check:traces` meldet jede andere
- [x] Das Datenwörterbuch nennt jede Tabelle, die eine Migration anlegt; eine neue ohne Eintrag macht die Prüfkette rot
- [x] `pnpm typecheck` prüft auch Werkzeuge und Hooks; was noch fehlt, steht als Liste in `tsconfig.tools.json`, die nur kürzer werden darf
- [x] `tools/` und `.claude/hooks` haben ein einheitliches Format in der Prüfkette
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
5. Die zwei letzten Ausnahmen der Nummern-Regel ersetzt, die Liste der Ausnahmen gelöscht.
6. Typprüfung für `tools/` und `.claude/hooks` (`tsconfig.tools.json`), Teil von `pnpm typecheck` und der Kurzprüfung. Nur Kommentare mit Typen, kein geändertes Verhalten. Dauer: rund 2 s.
7. Cockpit: Anfragen nur unter `localhost` und `127.0.0.1` mit dem eigenen Port, sonst 403 ohne Inhalt; eine unlesbare Anfrage ergibt 400.
8. Einheitliches Format für `tools/` und `.claude/hooks` als eigener Commit, 194 Skripte nachweislich ohne geändertes Verhalten (vorher und nachher gleich, wenn Leerraum und Kommentare entfallen). `.prettierignore` nimmt nur noch `tools/cockpit/index.html` aus. Fünf Werkzeug-Dateien lagen danach über der Größengrenze und sind zerlegt.
9. **Offen, eigenes Paket:** ausgenommene Ordner typisieren und aus der Liste streichen. Heute stehen dort: `.claude/hooks/lib/main-folder.mjs` und `session-state.mjs`, dazu in `tools/`: `backup-demo`, `cockpit`, `db-guard`, `deploy-check`, `doc-budget`, `lint-limits`, `pilot-db`, `proxy-check`, `restore-check`, `risikotests`, `server-check`, `work-packages`. Tests bleiben ausgenommen.
10. Aus der Prüfung eingearbeitet: `pnpm check:image` und `pnpm image:serve` laden das geprüfte Image nie nach (`--pull never`), Meldungen von Docker verlieren Zugangsdaten in Adressen, die Nummern-Regel liest auch `e2e/`, eine Änderung am Datenwörterbuch startet die Prüfkette; Datenwörterbuch an sieben älteren Stellen berichtigt.
11. Drei Tests zu gleichzeitigen Änderungen (Angebote, Angebot am Telefon) zählen nur noch das Warten aufeinander; vorher machte ein kurzes Warten auf andere Testdateien sie manchmal rot.
12. Q10, Q98 und Q112 in `docs/open-questions.md` ergänzt.
13. Startet Docker einen Prüf-Container nicht, endet die Image-Prüfung mit Grund und nächstem Schritt, statt es wie einen Fund zu melden. Der Grund zeigt keine Zugangsdaten der Datenbank. Änderungen an `docs/betrieb-ernstfall.md`, `docs/entwicklung.md` und den Beschreibungen der Prüfer starten die Prüfkette, weil Tests sie lesen.

**Vorschlag (nicht umgesetzt):** `.claude/rules/typescript.md` verlangt für jeden Cast eine Begründung, sagt aber nichts über Casts in JSDoc-Kommentaren der Werkzeuge. Dort festlegen, ob sie ohne Begründung erlaubt sind.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-26
- [x] 2 · Testen zuerst — Tests für Schritte 1 bis 4 geschrieben, waren rot: fehlender Baustein, „Exit-Code 125“ ohne Grund, `FLOVU_PORT` ohne Wirkung, Nummern ungemeldet, 16 Tabellen ohne Eintrag; Tests für Schritte 6 und 7 waren rot; Tests für die Funde aus der Prüfung waren rot
- [x] 3 · Bauen — alles bis auf Schritt 9, der ein eigenes Paket wird
- [x] 4 · Prüfen — `code-reviewer`, `security-reviewer`, `silent-failure-hunter`, `database-reviewer`, `compliance-guard`, `tenant-isolation-guard` (ohne Vorwissen), zuletzt auf dem gemeinsamen Stand mit den Paketen AP-288 bis AP-298: keine Blocker, Hinweise eingearbeitet
- [x] 5 · Verifizieren — `pnpm check:throwaway` am 2026-12-26 auf dem gemeinsamen Stand grün (24.977 Tests ohne und 8.870 mit Datenbank), `pnpm audit --prod` ohne Fund; mit echtem Docker prüfen `pnpm check:image`, `check:server-stack` und `check:deploy` am Pull Request
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-28 bestätigt; nichts vorzuführen, Beleg sind die grünen Prüfungen bei GitHub

## Braucht von Sirat

- Nichts mehr.

## Ergebnis

Gebaut und geprüft bis auf Schritt 9. Das Cockpit lädt im Browser ohne Fehler; eine Anfrage unter fremdem Namen bekommt 403.
