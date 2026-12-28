# AP-200 · Betriebs-Anleitungen berichtigen und Ernstfall-Übung vorbereiten

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-02 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Auftrag Sirat (Befunde I4-01 und E5-02 des Qualitätsaudits vom 2026-12-02, AP-198)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 2.93964 — Risiko: Im Ernstfall führen falsche Anleitungen in eine Sackgasse; die Wiederherstellung ist ungeübt
- **Epic:** AP-151
- **In Arbeit seit:** 2026-12-02 · **Fertig am:** 2026-12-28

## Ziel

> Als Betreiber will ich Betriebs-Anleitungen ohne falsche Aussagen und ein Übungs-Blatt für den Ernstfall-Weg, damit ich die Wiederherstellung auf einem frischen Server üben und ihre Dauer messen kann.

Das Audit fand 16 falsche Aussagen in den Betriebs-Anleitungen (Zielwert: null) und eine ungeübte Wiederherstellung (geschätzt zwei bis vier Stunden, Zielwert 60 Minuten). Sirat hat am 2026-12-02 entschieden: erst üben, dann über den Zielwert entscheiden. Dieses Paket macht die Übung möglich; die Übung selbst macht Sirat.

## Einordnung

- **Berührt:** nichts [FEST]. Bezug: [ADR 0059](../decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md), [ADR 0062](../decisions/0062-sicherung-zugang-ort-zeitplan.md), [ADR 0066](../decisions/0066-kundeneintrag-und-loeschweg.md) Abschnitt 7
- **Business Brain:** nichts
- **Verwandt, nicht gedoppelt:** [AP-165](AP-165-nach-dem-rueckspielen.md) (Lücke und Nummern nach dem Rückspielen; die Start-Regel verweist darauf); AP-191 (drei Lücken des Ernstfall-Wegs, nur mit Code lösbar; liegt noch ungesichert im Hauptordner); [AP-157](AP-157-sicherung-automatisch.md) (dort landet das Ergebnis der Übung)
- **Nicht Teil dieses Pakets:** Code, `deploy/`, die Übung selbst, der Abschnitt zu Ende-zu-Ende-Tests in `entwicklung.md`

## Abnahmekriterien

- [x] Jede der 16 Aussagen ist berichtigt, archiviert oder als Frage an Sirat geführt (Tabelle unten) — geprüft
- [x] Die Ernstfall-Anleitung lässt eine Übung auf einem frischen Server durchlaufen: Sicherungs-Ort in der Übung, Prüfschritt ohne Zertifikats-Warnung, eine Start-Regel, Übungs-Blatt mit Stoppuhr je Schritt — am Code geprüft, am Server nicht (das ist die Übung)
- [x] Notfallplan mit den Fällen „Es kommt kein Bon“ und „Zertifikat wird nicht erneuert“, aus `README.md` verlinkt — geprüft
- [x] Gegenlesen durch einen frischen Agenten Schritt für Schritt gegen `deploy/server/` und `apps/backup/`, keine offenen Blocker — geprüft
- [x] `pnpm check:docs` und Format-Prüfung grün, kein toter Verweis — geprüft

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Aussagen am Code nachprüfen, Anleitungen berichtigen |
| 2 | `silent-failure-hunter` | Gegenlesen ohne Vorwissen: Ernstfall-Anleitung gegen Skripte und Sicherungs-Programm; sucht Schritte, die still scheitern |

## Schritte

1. Aussagen am Repo nachprüfen; Plan an Sirat (freigegeben 2026-12-02, über die steuernde Sitzung weitergegeben).
2. Ernstfall-Anleitung, Notfallplan, `entwicklung.md`, Tablet-Vorführung berichtigen; Alt-Dateien archivieren.
3. Gegenlesen, Prüfungen, Abschluss.

## Die 16 Aussagen

Nummerierung nach Fundstelle; der Audit-Bericht selbst liegt nicht im Repo. Stellen auf dem Stand von `main` (Commit e442b620).

| # | Fundstelle | Falsche Aussage | Erledigt durch |
|---|---|---|---|
| 1 | `betrieb-ernstfall.md` Z. 43, Schritt 4 | Übung holt mit `fetch --latest`, ohne Speicherort (`prepare-server.sh` setzt nur `local-only`, `apps/backup/src/config.ts` verlangt Endpunkt, Region, Speicher) | berichtigt: Schritt 2.6 setzt den Ort in Übung und Ernstfall |
| 2 | ebd. Z. 39, 65, 77, 97, 105 | Tresor-Einträge der Testzeit (`flovu-restore-test OVHcloud` u. a.) | berichtigt auf Platzhalter; genaue Namen: **Frage an Sirat** (Frage 2) |
| 3 | ebd. Z. 125 | Zertifikats-Warnung bestätigen, obwohl HSTS gesetzt ist | berichtigt: Übung prüft mit `curl.exe` ohne Browser; Ernstfall Schritt 7a: **Frage an Sirat** (Frage 5) |
| 4 | ebd. Z. 112–118 | startet nach dem Rückspielen; Live-Tag sagt „nicht starten“ | berichtigt: eine Start-Regel (Übung startet, Ernstfall hält bis zur Klärung); was „geklärt“ heißt: **Frage an Sirat** (Frage 6) |
| 5 | ebd. Z. 42, 133, 143 | `test.flovu.de` | berichtigt auf `app.flovu.de` |
| 6 | `betrieb-notfallplan.md` Z. 3 | nennt die Produktions-Namen „Testserver“ und rät, sie zu ersetzen | berichtigt |
| 7 | ebd. Z. 73 | Übung „auf dem Testserver“ | berichtigt |
| 8 | ebd. Z. 75 | „Plattenwarnung (AP-158, im Bau)“, obwohl `disk-watch.sh` und Timer existieren | gestrichen |
| 9 | ebd. | Fälle „Drucker fällt aus“ und „Zertifikat wird nicht erneuert“ fehlen | ergänzt als Fall F und G |
| 10 | ebd. | aus `README.md` nicht verlinkt | Verweis in `README.md` |
| 11 | `betrieb-server-absichern.html` Z. 307–308 | Befehl, an dem `setup-host.sh` abbricht (Plattenwarnungs-Dateien fehlen); Datei verwaist | archiviert |
| 12 | `betrieb-deployment.html` Abschn. 7 | „CI auf main“ (`ci.yml` läuft bei Pull Requests und von Hand) | archiviert |
| 13 | ebd. | „lädt nur app und ops hoch“ (`image.yml` baut auch backup) | archiviert |
| 14 | ebd. Abschn. 4, 6 | Aufstellung „im PR“, Deploy-Befehl „geplant“, Server „dient zunächst als Testserver“ | archiviert |
| 15 | `betrieb-tablet-vorfuehrung.md` Z. 91 | „Anmelden folgt mit AP-064“ (fertig) | berichtigt |
| 16 | `entwicklung.md` Z. 582, 592, 675; `FLOVU_OPERATOR_KEY` | „So geht es auf dem Testserver“, Module `intake` und `kitchen` gibt es nicht, Betreiber-Schlüssel undokumentiert | berichtigt; Schlüssel in der Tabelle der `.env` |

Archiviert nach `docs/archiv/betrieb-vor-start/`: `betrieb-deployment.html`, `betrieb-server-absichern.html`, `betrieb-wechsel-produktion.md` (Sirats Ja zum Plan, 2026-12-02). `betrieb-live-tag.md` bleibt als Vorlage für den Neuaufbau, mit Hinweis oben, was davon Geschichte ist.

## Braucht von Sirat

Nichts mehr für dieses Paket. Unbeantwortet und jetzt bei [AP-191](AP-191-ernstfall-weg-luecken.md): die sechs Fragen oben in [betrieb-ernstfall.md](../betrieb-ernstfall.md) (Kurzname im Ernstfall, Namen der Tresor-Einträge, AVV für die Übung mit echten Daten, Zwischenablage für den age-Schlüssel, Gerät für Schritt 7a, was „Lücke geklärt“ heißt). Angefragt 2026-12-02.

**Zusammenführen:** Grundlage der Ernstfall-Anleitung ist Sirats ungesicherte Fassung vom 2026-11-30 aus dem Hauptordner (`docs/betrieb-ernstfall.md`), hier übernommen und weiterbearbeitet; sie ersetzt jene Kopie. Ebenfalls ungesichert im Hauptordner geändert und hier berührt: `README.md` (dort eine Zeile), `docs/arbeitspakete/README.md` (dort eine Zeile), AP-151 und AP-159 (je ein Verweis aufs Archiv). Der Hauptordner wurde nur gelesen.

## Ergebnis

- **Berichtigt:** `betrieb-ernstfall.md` (neu gegliedert: Start-Regel, sechs Fragen an Sirat, Übungs-Blatt), `betrieb-notfallplan.md` (Fall F und G), `entwicklung.md`, `betrieb-tablet-vorfuehrung.md`, `betrieb-live-tag.md` (Hinweis, was Geschichte ist), `README.md`. Archiviert: drei Dateien nach `docs/archiv/betrieb-vor-start/`, Verweise in AP-151, AP-159 und ADR 0059 nachgezogen.
- **Gegenlesen** (`silent-failure-hunter`, ohne Vorwissen): kein Blocker; alle „Erwartet“-Zeilen stimmen mit dem Code überein, die Übung schreibt nichts in den Produktions-Speicher. Drei Hinweise eingearbeitet: `check:restore` deckt nur Schritt 5 ab; Images werden erst in Schritt 4 geholt; in der Übung versucht der Türsteher ACME für den echten Namen (Fehlversuchs-Grenze).
- **Geprüft:** `pnpm check:docs` und Format-Prüfung grün, kein toter Verweis in den berührten Dateien. **Nicht geprüft:** alles am Server; ob das Wegwerf-Zertifikat trägt, zeigt erst die Übung.
- **Offen, nicht Teil dieses Pakets:** die sechs Fragen an Sirat (bei AP-191); die Übung selbst (Ergebnis nach AP-157). Die drei Lücken des Ernstfall-Wegs sind mit AP-191 gebaut.
