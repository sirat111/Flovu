# AP-276 · Hauptordner bleibt aktuell

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat (Programm nach dem Audit Dezember 2026, freigegeben 2026-12-23)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm)
- **Phase:** Sichern
- **Rang:** 2.954195 — Risiko: neue Sperren und Regeln wirken erst, wenn der Hauptordner sie hat; bisher lag er tagelang zurück
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-27

## Ziel

> Als Sirat will ich, dass sich der Hauptordner beim Start jeder Sitzung selbst auf den Stand von `main` bringt, damit jede Sitzung mit den gültigen Sperren, Agenten und Skills arbeitet.

Die Desktop-App lädt Einstellungen, Hooks, Agenten, Skills und Befehle für alle Sitzungen aus dem Hauptordner. Bisher hielt ihn nichts aktuell, und die Warnung sah nur einen Teil.

**Vorführung:** Sirat startet eine neue Sitzung und sieht im Start-Text, dass der Hauptordner auf dem Stand von `main` ist. In einer Wegwerf-Kopie sieht er dasselbe mit einem 50 Commits alten Ordner, einer ungesicherten Datei im Weg und einem kaputten Hook.

## Einordnung

- **Berührt:** nichts aus [FEST], [STACK] oder [OFFEN]; Regeltext `.claude/rules/git.md`
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets:** Merge-Wächter, neue Sperren, Regeltexte kürzen, Schlüssel in der Umgebung, Cloud

## Abnahmekriterien

- [x] 50 Commits zurück: Nach dem Start ist der Hauptordner aktuell, ungesicherte Dateien daneben bleiben unberührt — geprüft
- [x] Ungesicherte, unversionierte oder ignorierte Datei im Weg, eigener Commit, anderer Zweig: nichts geändert, der Start-Text nennt den Grund — geprüft
- [x] Kein Netz oder keine Antwort: nichts geändert, Meldung, der Start hält die Zeitgrenze — geprüft, auch bei einem Git, das gar nicht antwortet
- [x] Zwei Starts gleichzeitig enden beide sauber — geprüft, dazu 160 Starts zu je vier gleichzeitig
- [x] Steht der Hauptordner danach nicht auf dem Stand von `main`, nennt der Start-Text Zweig, Zahl der Commits und was davon betroffen ist (Einstellungen, Hooks, Agenten, Skills, Befehle) — geprüft
- [x] Ein fehlender oder nicht ladbarer Hook steht im Start-Text, auch wenn er Teile des Start-Hooks selbst trifft — geprüft
- [x] Roadmap, Pakete, Übergabe und Git-Stand kommen aus dem Ordner der Sitzung — geprüft
- [x] Das eingecheckte Ereignis-Protokoll ist weg und kommt nicht wieder — geprüft
- [x] Startzeit vorher und nachher gemessen — gemessen, Werte unten
- [x] `pnpm check:throwaway` grün, neue Tests unter Windows und Linux — geprüft: 22.892 Unit- und Oberflächen-Tests, 8.601 Datenbank-Tests

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, Skill `fluvo-testlauf` | Plan, Tests, Umbau |
| 2 | `code-reviewer`, `security-reviewer`, `silent-failure-hunter` | Prüfung ohne Vorwissen: Der Hook ändert als erster selbst Dateien im Hauptordner |

## Schritte

1. Tests in Wegwerf-Repos, rot gegen den heutigen Hook.
2. Start-Hook in drei unabhängige Teile zerlegen: Hauptordner, Hook-Prüfung, Stand. Fällt einer aus oder überschreitet seine Frist, melden die anderen trotzdem.
3. Nachziehen: `git fetch` mit fester Wartezeit, dann `git merge --ff-only`, ohne Stash und ohne ignorierte Dateien zu überschreiben. Git wird nie hart beendet, sonst blieben Sperren oder halbe Dateien zurück.
4. Warnung auf alle fünf Arten ausweiten, Hooks laden ohne sie auszuführen, Stand aus `cwd`.
5. Protokoll entfernen, Regeltext und Entwicklungs-Doku stimmen.

## Arbeitszyklus

- [x] 1 · Planen — Freigabe durch Sirat am 2026-12-23 (ganzes Programm)
- [x] 2 · Testen zuerst — gegen den alten Hook 47 von 48 rot; später ergänzte Tests ebenfalls zuerst rot
- [x] 3 · Bauen — 57 Tests: unter Windows und unter Linux je 56 grün, einer läuft nur auf dem jeweils anderen System
- [x] 4 · Prüfen — drei Prüfer ohne Vorwissen; ein Blocker (lesende Git-Aufrufe ohne Frist) behoben und nachgeprüft, Sicherheit auch auf der Endfassung geprüft, offene Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün; im ersten Lauf ein Test rot, weil eine erlaubte Namens-Ausnahme noch den alten Dateipfad nannte. `pnpm audit --prod` ohne Fund. Abdeckung nicht gemessen: Die Messung erfasst nur `packages/` und `apps/`, dort hat sich nichts geändert
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-27 bestätigt; nichts vorzuführen, Beleg sind die grünen Prüfungen bei GitHub

## Braucht von Sirat

- Änderung an Hooks ansehen und mergen (Stufe „hoch“); danach den Hauptordner ein letztes Mal von Hand nachziehen, damit der neue Start-Hook dort liegt

## Ergebnis

**Gebaut:** `.claude/hooks/session-start.mjs` ist nur noch der Einstieg. Die drei Teile liegen in `.claude/hooks/lib/`: `main-folder.mjs` (holen, nachziehen, warnen), `hook-health.mjs` mit `load-check.mjs` (eingetragene Hooks laden, ohne sie auszuführen), `session-state.mjs` (Stand aus dem Ordner der Sitzung). Jeder Teil hat eine feste Frist, zusammen 13 von 15 Sekunden.

**Startzeit** (Median): vorher 0,18 Sekunden, nachher 0,65 Sekunden; mit einem Nachziehen über 61 Commits rund 1,1 Sekunden. Ohne Netz rund 0,4 Sekunden, bei einem Server ohne Antwort rund 3,5 Sekunden, mit 4000 geänderten Dateien 3 Sekunden.

**Bewusst so:**

- Beim Verdichten einer laufenden Sitzung und in der Kopie des Piloten wird nur gewarnt, nicht nachgezogen.
- Zwei ältere Erwartungen in `session-start.test.mjs` sind geändert: Der Start-Text warnt jetzt auch, wenn der Hauptordner auf einem anderen Zweig steht oder nur Unkritisches fehlt.
- Git-Hooks und Filter dieses Repos laufen beim Nachziehen mit, wie bei einem `git pull` von Hand. Heute gibt es keine.

**Offen:**

- Sobald ungesicherte oder unversionierte Dateien im Hauptordner auch über `main` kommen, bleibt er stehen und warnt, auch bei gleichem Inhalt. Dort liegen heute einige aus anderen Sitzungen.
- Lokale Änderungen an Hooks oder Einstellungen im Hauptordner selbst meldet der Start-Text nicht eigens; Git zeigt sie dort als geändert.
- Geänderte Befehle und die eigene Rolle gelten sicher erst in der nächsten Sitzung.
