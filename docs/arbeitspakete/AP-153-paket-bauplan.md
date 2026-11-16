# AP-153 · Bauplan für das Paket (Image) und Bau in der CI

- **Status:** in Arbeit
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-11-14
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-14
- **Phase:** Verifizieren
- **Rang:** 2.9392 — Notwendigkeit: auf dem Server soll genau das laufen, was die CI geprüft hat
- **Epic:** AP-151
- **In Arbeit seit:** 2026-11-14 · **Fertig am:** —

## Ziel

> Als Betreiber will ich aus jedem geprüften Stand ein startfertiges Paket mit eindeutiger Nummer, damit ich jede Fassung gezielt ausliefern und zur vorigen zurückkehren kann.

Ein Dockerfile baut Server-Programm samt fertig gebauter Tablet-App zu einem Image. Die CI baut es nach grüner Prüfung auf `main` und legt es in einer Registry ab.

**Vorführung:** Sirat startet das Paket lokal mit einem Befehl und meldet sich in der App an.

## Einordnung

- **Berührt:** Regel 1 (ein Deployment) · [ADR 0035](../decisions/0035-betriebsschale-auslieferung-https-csp-logger.md) · Registry als möglicher neuer Dienst (Entscheidung aus AP-149)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Betrieb hinter dem Proxy (AP-154), Aufstellung der Container (AP-155)

## Abnahmekriterien

- [ ] Das Image startet ohne Entwicklungswerkzeuge und läuft nicht als Root
- [ ] Im Image liegen keine Geheimnisse und keine Umgebungsdatei
- [ ] Die Start-Prüfung der Umgebung bricht im Container bei fehlenden Werten ab
- [ ] Die CI baut das Image nur nach grünem `pnpm check` und versieht es mit der Commit-Kennung
- [ ] Abhängigkeiten im Image sind an die Lock-Datei gebunden; Basis-Image mit Digest gepinnt
- [ ] Eigenes Image-Ziel für Umbau und Betreiber-Befehle; in die Registry schiebt nur der Lauf auf `main`; ausgegeben wird der Digest; `pnpm audit` ohne kritische Befunde ist Bedingung (ADR 0059)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan |
| 2 | Umsetzung | Dockerfile, CI-Schritt |
| 3 | `code-reviewer`, `security-reviewer` | Prüfen |

## Schritte

Plan des `planner` vom 2026-11-14, von Sirat freigegeben am 2026-11-14.

1. **PR 1 — Image bauen und prüfen, ohne Hochladen:** `Dockerfile` mit zwei Zielen (`app` für den Server, `ops` für Umbau und Betreiber-Befehle), `.dockerignore` als Positivliste, Prüfwerkzeug `tools/image-check` (Einheitstests in `pnpm check`; `pnpm check:image` untersucht ein gebautes Image: Nutzer, verbotene Dateien, Abbruch bei fehlender Umgebung, Antwort auf `/api/health`, sauberes Beenden, Umbau im Ziel `ops`), `pnpm image:serve` für die Vorführung mit dem vorhandenen mkcert-Zertifikat, PR-Lauf baut und prüft nur bei Änderungen am Bauplan.
2. **PR 2 — Hochladen aus `main`** (aus dem Review: der Lauf baut selbst, prüft genau dieses Image und lädt denselben Digest hoch; weil der PR-Lauf nur bei Änderungen am Bauplan startet, ist diese Prüfung das Tor vor der Registry; beim Hochladen keine ausführliche Bau-Herkunft anhängen, Geheimnisse nie als Bau-Argument)**:** Lauf nach Merge mit Code (`pnpm check`, `pnpm audit`, dann Bau, Prüfung, Hochladen nach GHCR mit Commit-Kennung, Ausgabe des Digest); Schreibrecht auf die Registry nur in diesem einen Job; Nachtrag in ADR 0028.

Von Sirat mit freigegeben: Programm läuft im Image wie heute aus TypeScript-Quelltext (kein neues Werkzeug); `ops` bekommt die volle Werkzeug-Installation, schlankere Lösung in AP-156 neu prüfen; Bau nach jedem Merge mit Code, Doku-Merges ausgenommen; keine neuen Fremd-Bausteine in der CI. Nicht Teil: Proxy-Betriebsart (AP-154), Compose-Aufstellung und Betreiber-Skripte gegen entfernte Datenbanken (AP-155), Deploy-Befehl (AP-156), Image-Scanner.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-14 (samt der vier Vorschläge)
- [x] 2 · Testen zuerst — 49 Tests für das Prüfwerkzeug, rot weil das Modul fehlt; übrige Unit-Tests grün
- [x] 3 · Bauen — 50 Tests grün, beide Images gebaut, Image-Prüfung lokal gegen eine Wegwerf-Datenbank bestanden; DB-Tests und der CI-Lauf noch nicht gelaufen
- [x] 4 · Prüfen — drei Runden `code-reviewer` und `security-reviewer` (je frisch, ohne Vorwissen) mit Nachbesserung, dazu eine Abschlussprüfung durch `code-reviewer`; Blocker: keine. Funde: Kundendateien konnten ins Image gelangen, Ordner-Sperren wirkten nicht, eine Prüfung war falsch grün
- [x] 5 · Verifizieren — CI in PR #172 grün (Prüfkette samt DB-Tests, Image-Lauf), gemergt 2026-11-15; lokal grün: Typen, Lint, Prozess-Spuren, Doku, Modulgrenzen, Format, Unit-Tests (8899), `pnpm audit --prod` ohne Befund, Image-Prüfung beider Ziele gegen eine Wegwerf-Datenbank, `security-reviewer` auf dem letzten Stand ohne Befund vor dem Einchecken; DB-Tests lokal nicht gelaufen (keine Umgebungsdatei im Arbeitsordner) — offen bis zur grünen CI in PR #172; Abdeckung des Werkzeugs nicht messbar (liegt unter `tools`)
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-15 (Image lokal gestartet, angemeldet); zwei Befunde daraus in Arbeit (Startbefehl nennt den Grund eines Fehlstarts nicht, Anleitung nennt die Zertifikats-Pfade nicht); `/handoff` steht aus

## Braucht von Sirat

- Code-Ansage liegt vor (2026-11-14); Registry entschieden (ADR 0059: GitHub, privat). Offen: Freigabe des Plans.

## Ergebnis

—
