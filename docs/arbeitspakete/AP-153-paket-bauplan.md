# AP-153 · Bauplan für das Paket (Image) und Bau in der CI

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-11-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-14
- **Phase:** — (abgeschlossen)
- **Rang:** 2.9392 — Notwendigkeit: auf dem Server soll genau das laufen, was die CI geprüft hat
- **Epic:** AP-151
- **In Arbeit seit:** 2026-11-14 · **Fertig am:** 2026-11-16

## Ziel

> Als Betreiber will ich aus jedem geprüften Stand ein startfertiges Paket mit eindeutiger Nummer, damit ich jede Fassung gezielt ausliefern und zur vorigen zurückkehren kann.

Ein Dockerfile baut Server-Programm samt fertig gebauter Tablet-App zu einem Image. Die CI baut es nach grüner Prüfung auf `main` und legt es in einer Registry ab.

**Vorführung:** Sirat startet das Paket lokal mit einem Befehl und meldet sich in der App an.

## Einordnung

- **Berührt:** Regel 1 (ein Deployment) · [ADR 0035](../decisions/0035-betriebsschale-auslieferung-https-csp-logger.md) · Registry als möglicher neuer Dienst (Entscheidung aus AP-149)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Betrieb hinter dem Proxy (AP-154), Aufstellung der Container (AP-155)

## Abnahmekriterien

- [x] Das Image startet ohne Entwicklungswerkzeuge und läuft nicht als Root — geprüft (`pnpm check:image`: Nutzer, Dateien, Start; #172)
- [x] Im Image liegen keine Geheimnisse und keine Umgebungsdatei — geprüft (`check:image` sucht Schlüsselmaterial und verbotene Dateien); Daten in erlaubten Dateien bleiben Sache des Reviews
- [x] Die Start-Prüfung der Umgebung bricht im Container bei fehlenden Werten ab — geprüft (`check:image`, Fehlstart-Fall)
- [x] Die CI baut das Image nur nach grünem `pnpm check` und versieht es mit der Commit-Kennung — geprüft: erster Lauf „Image“ auf `main` (#178, 2026-11-16) grün, `ci.yml` lief vorher, Tag = Commit-Kennung
- [x] Abhängigkeiten im Image sind an die Lock-Datei gebunden; Basis-Image mit Digest gepinnt — geprüft (#172, Review)
- [x] Eigenes Image-Ziel für Umbau und Betreiber-Befehle; in die Registry schiebt nur der Lauf auf `main`; ausgegeben wird der Digest; `pnpm audit` ohne kritische Befunde ist Bedingung (ADR 0059) — geprüft: Pull Requests laden nichts hoch, der Lauf auf `main` lud `fluvo-app` und `fluvo-ops` hoch, beide Digests stehen im Protokoll; anonymer Abruf ergibt 401, die Pakete sind privat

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

**PR 1 — Bauen und Prüfen ohne Hochladen** (#172, gemergt 2026-11-15): Phasen 1–5 erledigt (Plan freigegeben 2026-11-14; 49 Tests zuerst rot; drei Prüfrunden `code-reviewer` + `security-reviewer`, Funde: Kundendateien konnten ins Image, Ordner-Sperren wirkten nicht, eine Prüfung war falsch grün; CI grün). Vorführung von Sirat bestätigt 2026-11-15; die zwei Befunde daraus (Grund eines Fehlstarts, Zertifikats-Pfade in der Anleitung) sind in `docs/entwicklung.md` und im Startbefehl erledigt.

**PR 2 — Hochladen aus `main`** (Code-Ansage 2026-11-14, parallel gebaut nach Ansage 2026-11-16):

- [x] 1 · Planen — Schritt 2 des freigegebenen Plans
- [x] 2 · Testen zuerst — kein Unit-Test möglich (nur Workflow-Logik); Prüfstein ist der Image-Lauf im Pull Request, der jetzt über denselben Ablauf läuft wie `main`
- [x] 3 · Bauen — `image-build.yml` (Bau, Prüfung, Hochladen in einem Ablauf), `image.yml` ruft ihn für Pull Requests ohne und für `main` mit Hochladen auf, `ci.yml` aufrufbar; Bau-Befehl lokal mit den neuen Schaltern gelaufen
- [x] 4 · Prüfen — `code-reviewer` und `security-reviewer` ohne Vorwissen, Blocker: keine; ergänzt: Hinweis, dass der Abgleich nur für Images einer Plattform gilt
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (9048 Unit-, 3548 DB-Tests), `pnpm audit --prod` ohne Befund; `actionlint` nicht vorhanden, Workflows von Hand und von beiden Prüfern gelesen; Hochladen selbst erst nach dem Merge prüfbar
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-16 („passt alles“); Lauf „Image“ auf `main` grün, Digests im Protokoll, Pakete privat; `/handoff` 2026-11-16

## Braucht von Sirat

- Erledigt: Code-Ansage und Plan (2026-11-14), Registry (ADR 0059: GitHub, privat), Pakete privat (2026-11-16).
- Offen, nicht blockierend: ob ein erneuter Lauf desselben Commits den Tag überschreiben darf (heute ja; ausgeliefert wird nach Digest) — mit AP-156 entscheiden.

## Ergebnis

PR 2: `image-build.yml` baut beide Ziele einmal, prüft genau diese Image-Kennungen und lädt sie nur beim Lauf auf `main` als `ghcr.io/sirat111/fluvo-app` und `fluvo-ops` mit der Commit-Kennung hoch; danach Abgleich Registry gegen geprüftes Image, Digest in Protokoll und Zusammenfassung. Vorher läuft `ci.yml` (`pnpm check`, `pnpm audit`). Ohne Bau-Herkunft, ohne neue Actions; Schreibrecht nur im Hochlade-Job. Doku-Merges lösen nichts aus.

**Abschluss 2026-11-16:** Beide Teile gemergt (#172, #178), von Sirat bestätigt. Funde: Kundendateien konnten zunächst ins Image (Positivliste behoben); eine Prüfung war falsch grün (behoben); der Registry-Abgleich gilt nur für Images einer Plattform.

**Rest, wandert weiter:**
- `ops`-Image schlanker machen und Prüfsumme im Feld `packageManager` → [AP-156](AP-156-deploy-befehl.md) (steht dort schon).
- Tag-Überschreiben bei erneutem Lauf entscheiden → [AP-156](AP-156-deploy-befehl.md).
- Nachtrag in ADR 0028 (CI läuft nach jedem Merge mit Code über den Image-Lauf) → `doc-updater` mit der nächsten Doku-Runde.
- Sicherungs-Image in der CI bauen → Nachzug zu [AP-155](AP-155-server-aufstellung.md) (Schritt 8, eigener Pull Request).
- Image-Namen `fluvo-*` → [AP-172](AP-172-images-tuersteher-flovu.md).
