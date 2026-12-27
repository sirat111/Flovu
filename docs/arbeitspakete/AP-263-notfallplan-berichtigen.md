# AP-263 · Notfallplan, der im Ernstfall stimmt

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat (Programm nach dem Audit Dezember 2026, freigegeben 2026-12-23)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 2.939665 — Risiko: Ein Schritt, der nachts nicht stimmt, kostet das Restaurant den Abend
- **Epic:** AP-151
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-27

## Ziel

> Als Betreiber will ich einen Notfallplan, dessen Schritte stimmen und der auch ohne meinen PC trägt, damit ich nachts allein das Richtige tue.

Falsche Aussagen sind berichtigt, fehlende Fälle ergänzt, und jede Angabe ist am Code oder durch Ausprobieren belegt.

## Einordnung

- **Berührt:** nichts [FEST]. [OFFEN] Q87 (Belege aus der Lücke). Bezug: [ADR 0059](../decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md), [ADR 0060](../decisions/0060-fehler-meldeweg-ohne-sentry.md), [ADR 0062](../decisions/0062-sicherung-zugang-ort-zeitplan.md)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Code und `deploy/`; die drei Lücken des Ernstfall-Wegs ([AP-191](AP-191-ernstfall-weg-luecken.md)); die Übungen selbst; `docs/onboarding-checkliste.md`

## Abnahmekriterien

- [x] „Alle Dienste `healthy`“ ist an allen drei Stellen berichtigt; der Zertifikat-Befehl zeigt unter Windows etwas an; „scharf stellen“ gilt nur für `fehler-…` — geprüft
- [x] Druck: Notfallplan und Live-Tag beschreiben die Störungsanzeige; Roadmap und Code-Übersicht führen Störungsanzeige und geänderten Bon nicht mehr als offen — geprüft
- [x] Notfallplan kennt `register-…`, volle Platte mit einem an Test-Abbildern erprobten Ausweg, Rufnummer, Domain, Arbeitsspeicher und den Neustart um 04:00 Uhr — geprüft
- [x] Tabelle der Alarm-Zeiten nur mit belegten Werten, der Rest als „von Sirat nachzusehen“ — geprüft
- [x] Start-Regel in der Ernstfall-Anleitung ohne Verweis auf das verworfene AP-165 — geprüft
- [x] Abschnitt „PC weg“ samt Inhaltsliste für den Umschlag, nur Platzhalter — geprüft
- [x] Laufende Fassung: ein Befehl, der sie nennt; Widersprüche aufgelöst oder als Frage geführt — geprüft
- [x] Gegenleser ohne Vorwissen: keine offenen Blocker — geprüft
- [x] `check:docs`, `check:traces` und Format-Prüfung grün, Verweise gültig — geprüft

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Aussagen belegen, Befehle ausprobieren, Anleitungen schreiben |
| 2 | `silent-failure-hunter` | Gegenlesen ohne Vorwissen gegen `deploy/server/` und `apps/backup/`; sucht Schritte, die still scheitern |

## Schritte

1. Aussagen am Code nachprüfen, Befehle lokal ausprobieren.
2. Notfallplan, Ernstfall-Anleitung, Live-Tag, `entwicklung.md`, Roadmap, Code-Übersicht berichtigen.
3. Gegenlesen, Funde einarbeiten, Prüfungen.

## Braucht von Sirat

Angefragt 2026-12-24:

1. **Welche Fassung läuft in Produktion?** Letzter Beleg im Repo ist `98311ec7` vom 2026-12-17 (AP-233); ein Testgespräch in AP-249 deutet auf eine spätere Auslieferung. Ablesen: Notfallplan, „Welche Fassung läuft?“.
2. **Alarm-Einstellungen** bei updown.io und Healthchecks.io nachsehen (Liste im Notfallplan), dazu, ob die Nachricht nachts klingelt.
3. **Liegt die SSH-Schlüsseldatei im Tresor**, oder nur ihre Passphrase? Sonst bleibt nur der Weg über die Konsole.
4. **Wer ist die Vertrauensperson**, und was braucht sie an Vollmacht (Anwalt)? Antwort nicht ins Repo.
5. **Start-Regel:** Reichen die drei Punkte (Frage 6 in [betrieb-ernstfall.md](../betrieb-ernstfall.md))?

## Ergebnis

- **Berichtigt:** Notfallplan (Dienste-Anzeige, Zertifikat, scharf stellen, Druckeranzeige, Zurückrollen nur einmal und nur nach `deploy ok`, Neustart mit `ssh -t`), Ernstfall-Anleitung (Start-Regel, Frage 6, DNS-Abfrage), Live-Tag (Abschnitte 7 und 10), `entwicklung.md` („Von außen prüfen“), Roadmap (Druck, Notdruck ist ausgeliefert), Code-Übersicht (Druck).
- **Neu im Notfallplan:** Löschliste, Alarm-Zeiten, „Welche Fassung läuft?“, Ausweg bei voller Platte, Fall I (Rufnummer, Domain), Fall J (Arbeitsspeicher), „PC weg“ mit Umschlag.
- **Lokal ausprobiert:** Zertifikat-Befehl an neutralen Adressen (gültig, abgelaufen, nicht erreichbar); Aufräumen der Platte an eigenen Test-Abbildern samt fehlender und leerer Zustandsdatei und laufendem Container; Speicher-Überlauf an einem eigenen Container; DNS-Abfrage; Schreibweise aller Server-Befehle aus PowerShell 5.1.
- **Nur gelesen:** alles am Produktions-Server, die Seiten der Anbieter, die Konsole des Server-Anbieters, die Reihenfolge „PC weg“.
- **Gegenlesen** (`silent-failure-hunter`, ohne Vorwissen): zwei Blocker (Zurückrollen nach gescheitertem Update; neue Passwörter vor dem Aufräumen sichern), acht wichtige Punkte und acht Hinweise. Am Code nachgeprüft und eingearbeitet, bis auf einen: Die Code-Übersicht nennt Störungsanzeige und geänderten Bon weiter nicht als gebaut (Wortgrenze).
- **Offen:** die fünf Punkte unter „Braucht von Sirat“; einmal durchspielen; `docs/open-questions.md` (Q-Eintrag zur Sicherung) verweist noch auf AP-165.

**Abschluss:** von Sirat am 2026-12-27 bestätigt.
