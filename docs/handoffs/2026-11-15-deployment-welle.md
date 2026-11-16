# Übergabe 2026-11-15 · Deployment geplant, erste Pakete gebaut

## Offen / blockiert

- **Warten auf Sirat:** PR #176 (AP-160, `pnpm check:throwaway`) mergen, sobald die CI grün ist; danach einmal `pnpm check` im Hauptordner starten (die Umgebungsdatei muss jetzt alle sieben Datenbank-Werte nennen). Ja zu den vier Punkten in [ADR 0062](../decisions/0062-sicherung-zugang-ort-zeitplan.md), vorher startet AP-157 nicht. Domain kaufen (Q60), Anbieter für Sicherungsspeicher und Wächter wählen, auf dem Testserver Betriebs-Nutzer statt root. Ein namenloses Docker-Volume löschen.
- **Nicht hochgeladen:** Doku-Zweig `docs/deploy-wave` im Arbeitsordner `.claude/worktrees/w-docs-deploy` (AP-160, ADR 0061 und 0062, Pläne und Freigaben von AP-154, AP-089, AP-157, diese Notiz).
- **Hauptordner:** uncommittete Kopien dieser Sitzung liegen neben Änderungen einer zweiten Sitzung (Druck-Modul, AP-115) und stehen dem Nachziehen von `main` im Weg. Die AP-Übersicht enthält beides.
- **Ungeprüft:** ADR 0060, 0061 und 0062 nach der letzten Fassung nicht erneut gegengelesen. Traefik kürzt IPv6 auf /64 — erster Test in AP-154. Echtes Strg+C beim neuen Befehl. Zertifikat am Drucker.

## Nächster Schritt

Nach dem Merge von #176: AP-154 (PR 1, Betriebsart im Server) und AP-089 (PR 1, Meldepunkt) je in eigenem Arbeitsordner starten, Tests zuerst, Prüfkette mit `pnpm check:throwaway`. Die Pläne stehen im Abschnitt „Schritte“ der AP-Dateien auf dem Doku-Zweig. AP-153 braucht noch den zweiten Pull Request (Hochladen von `main`: genau das geprüfte Image, keine ausführliche Bau-Herkunft).

## Entscheidungen

- [ADR 0059](../decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md): netcup, Docker Compose mit eigenem Befehl, Sicherung an zweiten Ort; Server zunächst Testserver.
- [ADR 0060](../decisions/0060-fehler-meldeweg-ohne-sentry.md): eigener Meldeweg statt Sentry, Nachricht nur mit technischen Kennungen.
- [ADR 0061](../decisions/0061-betrieb-hinter-dem-tuersteher.md): Betriebsart hinter dem Türsteher, Traefik unter Vorbehalt.
- Parallel bauen in eigenen Arbeitsordnern; Agenten dürfen dafür eine Wegwerf-Datenbank anlegen.

## Retrospektive

- **Gut:** Gegenlesen vor der Entscheidung fand echte Schwächen (Geheimnisse je Container, Löschregister, Kundendateien im Image). Feste Regeln statt Einzelflicken beendeten die Prüfrunden.
- **Gebremst:** Zwei Sitzungen im selben Ordner; veralteter lokaler Stand ließ AP-149 übersehen; AP-153 brauchte drei Prüfrunden und wurde zehnmal so groß wie geplant; verwaiste Docker-Volumes aus Tests.
- **Ändern:** Vor dem Planen `main` nachziehen. Doku je Sitzung nur im eigenen Arbeitsordner. WIP-Limit ist überschritten (Übersicht führt viele Pakete „in Arbeit“, dazu die Welle) — Vorschlag als ADR: Limit je Welle ausdrücklich festlegen und erledigte Einträge der Übersicht bereinigen.
