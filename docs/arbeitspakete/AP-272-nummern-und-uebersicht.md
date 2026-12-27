# AP-272 · Nummern und Paket-Übersicht von selbst

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat (Programm nach dem Audit Dezember 2026, freigegeben 2026-12-23)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm)
- **Phase:** Sichern
- **Rang:** 2.95419 — Nutzen: parallele Sitzungen vergeben keine Nummer doppelt und geraten in der Übersicht nicht mehr aneinander
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-27

## Ziel

> Als Sirat will ich, dass Nummern und die Paket-Übersicht von selbst entstehen, damit mehrere Sitzungen gleichzeitig arbeiten können, ohne sich gegenseitig aufzuhalten.

Laut Audit wurden drei Paketnummern doppelt vergeben und vier Migrationen umnummeriert; 23 von 122 Konflikt-Dateien zwischen parallelen Sitzungen waren die Übersicht.

**Vorführung:** Sirat sieht `pnpm number` und `pnpm backlog` im Terminal, das Cockpit nach Rang sortiert und `pnpm check:docs` rot, sobald eine Nummer zweimal vorkommt.

## Einordnung

- **Berührt:** [STACK] ADR 0018 Punkt 5 (Ort des Backlogs, Nachtrag dort) · kein [FEST], kein [OFFEN]
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets:** Wortgrenzen anheben, bestehende Pakete umnummerieren, Regeltexte kürzen, Hook-Verhalten über das Lesen der Übersicht hinaus

## Abnahmekriterien

- [x] `pnpm number ap|adr|migration` nennt die nächste freie Nummer aus allen lokalen und entfernten Zweigen und allen Arbeitsordnern, auch aus nicht eingecheckten Dateien
- [x] Zwei Aufrufe kurz nacheinander oder gleichzeitig bekommen nie dieselbe Nummer; die Reservierung liegt nicht im Repo und verfällt von selbst
- [x] Die Übersicht entsteht aus den AP-Dateien, sortiert nach Rang; zwei Zweige mit je einem neuen Paket lassen sich ohne Konflikt zusammenführen
- [x] Start-Text, Statuszeile, Cockpit und Links funktionieren weiter, auch solange die Übersicht noch in der alten Form vorliegt; die Zahl der Pakete ist verglichen
- [x] Angaben, die nur in der Übersicht standen, sind übernommen oder hier gemeldet
- [x] `pnpm check:docs` ist rot bei doppelter Nummer (Arbeitspaket, ADR, Migration) und warnt ab 90 % einer Wortgrenze, ohne rot zu werden
- [x] `docs/entwicklung.md` nennt die Befehle
- [x] `pnpm check:throwaway` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skill `fluvo-testlauf` | Testläufe einzeln und gezielt |
| 2 | `code-reviewer` | Diff ohne Vorwissen, Schwerpunkt Wettlauf bei der Reservierung und Lesen der Kopfzeilen |
| 3 | `security-reviewer` | Einschleusung, Umgehen der Prüfung in der CI, Öffentliches im Diff |

## Entscheidung: Die Tabelle liegt nicht mehr im Repo

`docs/arbeitspakete/README.md` erklärt nur noch die Arbeitsweise. Die Tabelle rechnet jeder Leser frisch aus den Kopfzeilen der AP-Dateien aus: `pnpm backlog`, Start-Text, Statuszeile und Cockpit nutzen denselben Leser (`tools/work-packages/`).

Verworfen:

- **Erzeugte Tabelle einchecken und mit `check:docs` vergleichen:** Zwei Zweige mit je einem neuen Paket ändern weiter dieselbe Datei. Der Konflikt bliebe, nur seine Lösung wäre einfacher, und jeder Zweig müsste nach jedem fremden Merge neu erzeugen und erneut durch die CI.
- **Zusammenführen per `merge=union` oder eigenem Treiber:** GitHub wendet eigene Treiber nicht an, und `union` verdoppelt Zeilen, deren Status sich geändert hat.
- **Tabelle nach jedem Merge von einem Automaten schreiben lassen:** braucht Schreibrecht am geschützten `main`.

Preis: Auf GitHub ist die Übersicht nicht mehr als Tabelle zu sehen, nur die einzelnen AP-Dateien.

## Schritte

1. Tests für Nummern, Reservierung, Kopfzeilen, Sortierung und Doku-Prüfung
2. `tools/numbers/` (Nummern, Reservierung) und `tools/work-packages/` (Kopfzeilen, Übersicht)
3. Start-Text, Statuszeile und Cockpit auf den gemeinsamen Leser umstellen
4. `check:docs`: doppelte Nummern, unvollständige Kopfzeilen, Vorwarnung
5. Probe mit zwei Zweigen in einer Wegwerf-Kopie, Prüfung ohne Vorwissen
6. Umstellung der Übersicht als eigener, letzter Commit

## Umstellung nach dem Einmischen von `main`

Die Umstellung ist der letzte Commit dieses Zweigs und betrifft nur `README.md` und die Köpfe einzelner AP-Dateien. Hat `main` die Tabelle inzwischen geändert, gibt es beim Einmischen genau einen Konflikt, in der README. Auflösen mit:

```
node tools/work-packages/convert-table.mjs --from origin/main
```

Der Befehl nimmt die Tabelle von `main`, überträgt Statuszusätze, Rang und spätere Daten in die AP-Dateien, schreibt die README neu und listet, was nur in der Tabelle steht. Danach `pnpm check:docs` und die README mit `git add` als gelöst melden.

Für Zweige, die erst nach diesem Paket nach `main` kommen, gilt die Fassung von `main`: `git checkout origin/main -- docs/arbeitspakete/README.md`.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag liegt vor, **Sirat hat freigegeben** am 2026-12-23 (ganzes Programm)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 24 vor dem Bau, danach je Nachbesserung
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer` ohne Vorwissen, zwei Durchgänge, dazu `security-reviewer`; keine Blocker, alle Funde behoben
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-24: 31.083 Tests bestanden (22.531 Unit, 8.552 Datenbank), 19 übersprungen; `pnpm audit --prod` ohne Fund
- [x] 6 · Vorführen und Sichern — von Sirat am 2026-12-27 ohne Vorführung abgeschlossen

## Braucht von Sirat

- Blick auf die Vorführung. Dem Merge und dem Nachtrag in ADR 0018 hat er am 2026-12-24 zugestimmt.

## Ergebnis

`pnpm number` vergibt Nummern mit Reservierung, `pnpm backlog` zeigt die Übersicht aus den AP-Dateien, und `check:docs` meldet doppelte Nummern, falsch benannte oder unvollständige AP-Dateien und nahe Wortgrenzen.

**Probe in einer Wegwerf-Kopie** (geprüft)

- Zwei Zweige mit je einem neuen Paket bekamen AP-273 und AP-274; beide ließen sich ohne Konflikt zusammenführen, beide Pakete stehen in der Übersicht. Eine doppelte Nummer macht `check:docs` rot.
- Fünf offene Entwürfe einzeln eingemischt: Konflikt nur in der README, mit einem Befehl gelöst. Ebenso in umgekehrter Reihenfolge.
- Sechs Prozesse zugleich, 1.200 Nummern, dazu verfallene Reservierungen: keine doppelte, keine Lücke, kein Absturz.

**Zahlen verglichen** (geprüft): Start-Text und Statuszeile 61 offene Pakete vorher, 62 nachher (neu: dieses). Cockpit 245 vorher, 244 nachher: Zwei Begleitdateien (AP-133, AP-136) zählten fälschlich als eigene Pakete und heißen jetzt `entwurf-AP-…`, dieses Paket kam dazu.

**Angaben, die nur in der Tabelle standen**

- In 14 AP-Dateien übernommen: sechs Statuszusätze, acht spätere Daten und ein Rang (AP-236). Dazu von Hand die Begründung von AP-001.
- 82 Angaben enthalten Wörter, die in ihrer AP-Datei nicht vorkommen. Durchgesehen: andere Formulierungen und Bauvermerke („vorgeführt“, „gemergt“), keine fehlende Entscheidung. Die letzte Tabelle bleibt lesbar: `git show e9fd39df:docs/arbeitspakete/README.md`.

**Funde der Prüfer** (alle behoben): falsch benannte Pakete verschwanden still; eine unlesbare Datei löschte Start-Text und Statuszeile; Aufräumen alter Reservierungen ließ gleichzeitige Aufrufe unter Windows abstürzen; die Umstellung verglich nicht alle Spalten; ein Zweig mit einer Datei statt des Ordners störte das Lesen der übrigen Zweige.

**Reste**

- `pnpm test:coverage` lief nicht: Es braucht eine Umgebungsdatei und misst nur `apps/` und `packages/`; dort ist nichts geändert.
- Auf GitHub gibt es die Übersicht nicht mehr als Tabelle.
- Sitzungen in der Cloud sehen die Reservierungen nicht; doppelte Nummern von dort meldet erst `check:docs`.
- Hooks wirken erst, wenn der Hauptordner dieses Paket enthält.
- `tools/work-packages/convert-table.mjs` kann weg, sobald kein offener Zweig die alte Tabelle mehr ändert.
