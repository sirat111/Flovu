# AP-238 · Hauptzweig schützen: Merge nur mit grüner Prüfung

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-17 · **Zuletzt geändert:** 2026-12-18
- **Herkunft:** Vorschlag Jarvis
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-17
- **Phase:** —
- **Rang:** 2.9548 — Risiko: `main` nimmt ungeprüfte Stände an; am 2026-12-16 und 2026-12-17 dreimal passiert
- **Epic:** —
- **In Arbeit seit:** 2026-12-17 · **Fertig am:** 2026-12-18

## Ziel

> Als Betreiber will ich, dass GitHub einen Merge nach `main` nur bei grüner Prüfung auf dem neuesten Stand zulässt, damit kein ungeprüfter Code in die Auslieferung gerät — auch nicht versehentlich durch einen Agenten.

Heute ist `main` ungeschützt. Drei Vorfälle: ein Merge vor dem Ende einer laufenden Prüfung, ein Merge bei laufender CI über „Auto-Merge“, und zwei einzeln grüne Pull Requests, die zusammen die Doku-Prüfung rot machten.

**Vorführung:** Sirat sieht am Pull Request dieses Pakets die beiden Torprüfungen `merge-gate` und `e2e-gate`. Nach dem Setzen der Regel weist GitHub den Merge eines Pull Requests mit laufender Prüfung ab, und ein reiner Doku-PR ist nach Sekunden mergebar.

## Einordnung

- **Berührt:** `.claude/rules/git.md` (Absatz „Reine Doku-PRs ohne CI“); ADR 0028 (eine Prüfkette) bleibt unberührt
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** die Prüfungen für Server, Türsteher und Image als Pflicht; eine Warteschlange für Merges

## Abnahmekriterien

- [x] Prüfkette und Browser-Lauf starten bei jedem Pull Request, auch bei Entwürfen, und entscheiden in einem Vorab-Schritt, ob sie laufen müssen. Enger als bisher: Die Prüfkette entfällt nur bei Markdown in `docs/`, `.claude/`, `retell-ai/` sowie `README.md` und `CLAUDE.md`; Doku-Größe und Ist-Architektur prüft das Tor trotzdem. Pfadliste des Browser-Laufs unverändert, dazu das Werkzeug selbst
- [x] Jeder der beiden Abläufe endet mit einer Torprüfung mit eindeutigem Namen (`merge-gate`, `e2e-gate`); sie ist grün, wenn die Prüfung grün war oder zu Recht übersprungen wurde, und rot bei rot, abgebrochen oder gescheitertem Vorab-Schritt
- [x] Im Zweifel läuft die Prüfung: anderer Auslöser als ein Pull Request, anderer Ziel-Zweig als `main`, kein Merge-Commit, Git scheitert oder leere Liste führen zu „läuft“; die Dateiliste stammt aus genau dem geprüften Commit
- [x] Kein Job-Name kommt an einem Pull Request doppelt vor (`check` im Image-Ablauf umbenannt)
- [x] Die Schutz-Regel liegt als Datei im Repo; ein Test hält ihre Pflicht-Prüfungen und die Job-Namen der Abläufe zusammen
- [x] Am Pull Request dieses Pakets erscheinen `merge-gate` und `e2e-gate` und sind grün (2026-12-17; der Vorab-Schritt meldete genau die Dateien des Pakets)
- [x] Regel auf GitHub gesetzt (2026-12-17, zurückgelesen und mit der Datei verglichen): Pflicht-Prüfungen, Zweig auf dem neuesten Stand, nur über Pull Request (ohne Pflicht-Freigabe), kein Überschreiben und Löschen von `main`, keine Ausnahme
- [x] Nach dem Setzen belegt (2026-12-18): Ein Pull Request mit roter Prüfung blieb gesperrt; ein reiner Doku-PR war nach Sekunden mergebar, Prüfkette und Browser-Lauf zu Recht übersprungen. Einen Merge-Versuch bei noch laufender Prüfung hat niemand gefahren
- [x] `.claude/rules/git.md` und `docs/entwicklung.md` beschreiben den neuen Ablauf
- [x] `pnpm check` grün — `pnpm check:throwaway` am 2026-12-17: 19.382 Unit- und 7.765 Datenbank-Tests bestanden; danach nur noch zwei Testdateien des Werkzeugs ergänzt und einzeln grün gefahren (172)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Tests zuerst für Vorab-Entscheidung, Tor-Urteil und den Text der Abläufe, danach die kleinste Umsetzung |
| 2 | `code-reviewer` | Diff ohne Vorwissen |
| 3 | `security-reviewer` | Rechte der Abläufe, Verhalten bei Pull Requests aus fremden Kopien |

## Schritte

1. Werkzeug mit zwei reinen Funktionen: Welche Prüfung muss laufen? Ist das Tor grün?
2. `ci.yml` und `e2e.yml`: Pfadfilter raus, Vorab-Schritt und Torprüfung rein.
3. `image.yml`: Job `check` umbenennen.
4. Schutz-Regel als Datei, Anleitung zum Setzen.
5. Regeln und Anleitung nachziehen.
6. Nach dem Merge: Regel setzen, beide Belege fahren.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-17 („Ja, anlegen“)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 87 Fälle in `tools/merge-gate` (fehlende Funktionen, fehlende Jobs, doppelter Name `check`), später 6 weitere zur Entwurfs-Bedingung
- [x] 3 · Bauen — gezielte Läufe grün (`tools/merge-gate`, `tools/image-check`: 569 Tests), `check:traces` und `check:docs` grün
- [x] 4 · Prüfen — `/review` durch `code-reviewer` (drei Durchgänge) und `security-reviewer` (ohne Vorwissen), Blocker: keine; Funde behoben: Entwürfe blieben mit falschem Grün stehen, Dateiliste hing nicht am geprüften Commit, umgehängter Pull Request, „reine Doku“ zu weit gefasst, Testlücken an Startprogramm und Abläufen
- [x] 5 · Verifizieren — `/verify`: Standards grün (`pnpm check:throwaway`) · Sicherheit: keine neuen Rechte, keine Geheimnisse, keine neue Abhängigkeit · Abdeckung: Entscheidung, Urteil, Startprogramm und Text der Abläufe getestet; zwei Dateinamen-Fälle laufen nur unter Linux
- [x] 6 · Vorführen und Sichern — Sirat hat den Pull Request mit grünen Toren am 2026-12-17 gemergt, die Regel setzen lassen und das Paket am 2026-12-18 als fertig angesagt; Doku nachgezogen

## Braucht von Sirat

- Nichts mehr.

## Ergebnis

Gemergt, die Regel gilt seit 2026-12-17. Der Lauf auf `main` nach dem Merge war grün und hat das Image gebaut.

**Auf GitHub belegt:** Der Vorab-Schritt liest die Dateien aus dem Merge-Commit; die Regel wurde so angenommen wie in der Datei; eine Teil-Änderung der Regel behält die übrigen Felder (Notfall-Befehl). Am ersten Pull Request danach waren beide Tore rot, weil er zusammen mit dem neuen `main` nicht mehr baute — der Merge blieb gesperrt.

**Nicht belegt:** dass das Tor nach einem abgebrochenen Lauf rot meldet, und ein Merge-Versuch bei noch laufender Prüfung. GitHub hat der Regel von sich aus eine Einstellung zu nicht zuordenbaren Änderungen mitgegeben; ihre Wirkung ist ungeprüft.

**Grenze:** Die Regel schützt vor Versehen. Ein Pull Request kann die Abläufe oder das Werkzeug selbst ändern, und wer Verwaltungsrechte hat, kann die Regel abschalten.

**Offene Reste:** Sperre, die Agenten das Ändern der Regel verbietet (Vorschlag, nicht gebaut).
