# AP-285 · Offene Fragen und Prüf-Nachweis vor dem Merge

- **Status:** in Arbeit
- **Angelegt:** 2026-12-25 · **Zuletzt geändert:** 2026-12-25
- **Herkunft:** Auftrag Sirat (Verbesserungsprogramm, freigegeben 2026-12-23)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (ganzes Verbesserungsprogramm)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.954197 — Risiko: Ein Agent entscheidet still, was Sirat gehört, oder Code gelangt ungeprüft nach `main`
- **Epic:** —
- **In Arbeit seit:** 2026-12-25 · **Fertig am:** —

## Ziel

> Als Sirat will ich, dass kein Agent eine meiner Fragen still beantwortet und kein Pull Request ohne sichtbares, frisches Review gemergt wird, damit ich mich auf das selbsttätige Mergen verlassen kann.

**Vorführung:** Der Merge-Wächter gegen einen nachgestellten Pull Request, in dem ein Agent Q69 als „beantwortet (Sirat, …)“ einträgt: Er mergt nicht und zitiert die Stelle. Danach derselbe Fall mit fehlendem Prüfer und mit Code nach dem letzten Review.

## Einordnung

- **Berührt:** `.claude/rules/git.md`, Merge-Wächter (AP-251, AP-254), Kurzprüfung (AP-278); [STACK] ADR 0028, Nachtrag „vorgeschlagen“
- **Business Brain:** kein Bezug
- **Stufe:** hoch (Prüfregeln und Hooks)
- **Nicht Teil dieses Pakets:** Umbau der Anweisungen, Zusammenlegen von Prüfern, `.github/workflows/`, Berechtigungen

## Abnahmekriterien

- [x] Eine offene Frage, die verschwindet oder als beantwortet auftaucht, hält den Merge an; bloßes Verschieben nicht
- [x] Eine neue Zeile „Sirat, <Datum>“ oder „Status: angenommen“ in ADR, Arbeitspaket oder Fragen hält an; die Meldung zitiert sie
- [x] Fehlender Prüfer, offener Blocker und Code nach dem geprüften Commit halten an; Einmischen von `main` nicht
- [x] Reine Doku und Dependabot brauchen keinen Nachweis
- [x] Welche Datei welchen Prüfer braucht, steht genau einmal, als Daten
- [x] Die Kurzprüfung nennt beim Hochladen die vorgesehenen Prüfer, ohne zu sperren
- [x] Gegenprobe an den letzten 40 gemergten Pull Requests, Fehlalarme gezählt
- [x] Kein offener Pull Request bleibt beim Übergang hängen

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, Skill `fluvo-testlauf` | Plan, Tests, Bau, Gegenprobe |
| 2 | `code-reviewer`, `security-reviewer`, `silent-failure-hunter` | Prüfung ohne Vorwissen: Der Wächter entscheidet, was ohne Sirat nach `main` gelangt |

## Schritte

1. Git-Leser für den Wächter: Was ändert der Zweig, was kam seit einem geprüften Commit dazu?
2. Entscheidungen erkennen, Prüfer aus Dateien ableiten, Nachweis lesen; alles im Wächter verbinden.
3. Werkzeug `tools/review-proof/`: Prüfer nennen, Nachweis an den Pull Request schreiben.
4. Hinweis in der Kurzprüfung, Regeltexte kürzen, Gegenprobe.

## Arbeitszyklus

- [x] 1 · Planen — Freigabe durch Sirat am 2026-12-23 (ganzes Programm)
- [x] 2 · Testen zuerst — rot, weil die Bausteine fehlten
- [x] 3 · Bauen — gezielte Tests grün
- [x] 4 · Prüfen — `code-reviewer`, `security-reviewer`, `silent-failure-hunter` ohne Vorwissen; Blocker behoben, zuletzt keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (23.433 Unit- und Oberflächen-Tests, 8.601 DB-Tests), `pnpm audit --prod` ohne Fund; ungeprüft: der erste echte Lauf des neuen Wächters
- [ ] 6 · Vorführen und Sichern

## Braucht von Sirat

- Ja zum Merge (Stufe „hoch“) und zum Nachtrag in ADR 0028
- Das Briefing (Abschnitt „Verbindlichkeitsstufen“) sagt zu [OFFEN] noch „so bauen, dass beide Antworten möglich bleiben“; die neue Regel lässt liegen, was von der Antwort abhängt, und baut den Rest. Soll der Satz dort angeglichen werden? Empfehlung: ja, sonst gilt bei Widerspruch das Briefing. Danach folgen die Stellen, die dasselbe anders sagen: Skills `fluvo-fiscal` und `fluvo-offline-pwa`, Agenten `planner` und `type-design-analyzer`.

## Ergebnis

**Ort des Nachweises:** Kommentar am Pull Request, geschrieben von `tools/review-proof`, gelesen nur vom Konto des Repos. Den Text eines Pull Requests überschreibt jede Bearbeitung, eine Datei im Zweig hieße je Eintrag ein neuer Commit samt CI-Lauf. „Keine Blocker“ wird nur eingetragen, wenn das Protokoll der Hooks einen Lauf in derselben Sitzung nach dem genannten Stand belegt. Schutz vor Vergessen, nicht vor Absicht.

**Gegenprobe** an den letzten 40 gemergten Pull Requests (374 bis 415):

- Entscheidungen: 21 angehalten. 12 zu Recht, jeder zitiert eine wirklich eingetragene Entscheidung; alle 12 waren ohnehin Stufe „hoch“. 9 Fehlalarme: 8 aus der Spalte „ja — Sirat <Datum>“ der Paket-Tabelle, die es seit AP-272 nicht mehr gibt, einer aus „Gewählt: 12.10.1 (veröffentlicht …)“. Nach heutigem Stand also 13 von 40, davon ein Fehlalarm.
- Offene Fragen: in diesen 40 keine beantwortet. In den letzten 260 Merges trifft die Regel zwei Pull Requests (249, 316) mit fünf Fragen, alle zu Recht.
- Prüfer: 35 brauchen einen Nachweis, im Mittel rund 4 Prüfer; 3 reine Doku-Änderungen und 2 von Dependabot nicht.
- Gegenprobe und Prüfer fanden Lücken der ersten Fassung, alle mit Test behoben, darunter: ein neuer ADR, der einen alten ablöst; eine Antwort unter einer Frage, die ein Freigabe-Wort enthält; ein Nachweis, der nach einem von Hand gelösten Konflikt nie vollständig wurde; geänderte Zeilen einer Abfrage ohne Prüfer für die Mandantentrennung; eine Entscheidung in einem noch offenen Kästchen oder neben dem Wort „Vorführung“; „Entschieden am <Datum>: …“ ohne seinen Namen (über 100 Stellen in 292 Merges). Erkannt wird jetzt, wo zwei von dreien beieinanderstehen: Name, Entscheidungswort, Datum. Gegenüber der ersten geprüften Fassung geht dabei keine Entscheidung verloren.

**Zuordnung:** Bei `.claude/hooks/` und den Prüf-Werkzeugen kamen `security-reviewer` und `silent-failure-hunter` dazu, bei `apps/api/ops/` `security-reviewer` und `tenant-isolation-guard`; `owner-access.ts` steht jetzt unter „Anmeldung und Rechte“.

**Übergang:** Der Wächter gilt, sobald der Hauptordner auf dem neuen `main` steht.

- Offene Pull Requests haben noch keinen Nachweis. Der Wächter lässt sie liegen, nennt die fehlenden Prüfer und den Befehl. Das Werkzeug kommt mit dem Einmischen von `main` in den Zweig, das GitHub ohnehin verlangt.
- Lief ein Prüfer in derselben Sitzung schon auf dem Stand und kam nichts dazu, das ihn angeht, wird er nur eingetragen; sonst prüft er erneut. Ist die Sitzung zu, prüft die neue.
- Ein Wächter, der beim Merge dieses Pakets schon wartet, kann noch nach den alten Regeln mergen: Er merkt nicht, dass der Hauptordner unter ihm nachgezogen wurde. Deshalb dieses Paket mergen, wenn kein Wächter läuft. Der neue liest seine Fassung beim Start und hält in diesem Fall an.
- Reine Doku und Dependabot sind nicht betroffen. Notausgang bleibt: Sirat mergt von Hand.
