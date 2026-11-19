# AP-159 · Produktions-Server und Pilot-Restaurant

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-11-17
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 2.9398 — Notwendigkeit: letzter Schritt bis zum ersten echten Bon beim Piloten
- **Epic:** AP-151
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich das Pilot-Restaurant auf dem Produktions-Server einrichten und mit Tablet und Drucker verbinden, damit der Pilot die erste echte Bestellung aufnehmen kann.

Der Produktions-Server wird nach der Anleitung aus AP-152 aufgesetzt, mit eigenen Geheimnissen. Dann: ausliefern, Restaurant anlegen und Karte importieren, Tablet koppeln, Drucker auf die Server-Adresse einstellen, Probebestellung bis zum Bon.

## Einordnung

- **Berührt:** Regel 6 · getrennte Schlüssel je Umgebung (`rules/security.md`) · [OFFEN] Q10, Q45 (Löschweg vor echten Kundendaten), Q63 (App-Aktualisierung am Pilot-Tablet bestätigen), Q8 (Druck ohne Internet)
- **Business Brain:** Piloten-Seite; nach außen „der Pilot“
- **Nicht Teil dieses Pakets:** Telefon-KI; Schulung des Personals

## Abnahmekriterien

- [ ] Voraussetzungen erfüllt: AP-152 bis AP-158 (darin die Ernstfall-Übung aus AP-157 nach [betrieb-ernstfall.md](../betrieb-ernstfall.md), mit Dauer), [AP-129](AP-129-cloudprnt-route.md), [AP-120](AP-120-onboard-befehl.md), [AP-088](AP-088-loeschweg-betroffenenrechte.md), [AP-089](AP-089-fehler-sichtbarkeit.md) fertig; AVV, Verarbeitungsverzeichnis, DSFA und die Prüfung durch Anwalt und Steuerberaterin liegen vor; für Healthchecks.io ein AVV oder die Bestätigung des Anwalts, dass ohne Personendaten keiner nötig ist (AP-158, Q90)
- [ ] Produktions-Geheimnisse sind neu erzeugt und kommen auf dem Testserver nicht vor
- [ ] Das Pilot-Restaurant ist über den Einrichtungs-Befehl angelegt, ohne Handeinträge in der Datenbank
- [ ] Probebestellung am Pilot-Tablet endet als gedruckter Bon; danach als Test markiert oder storniert
- [ ] Sicherung und Wächter laufen auf dem Produktions-Server und haben je einmal gemeldet
- [ ] Gerätedurchgang am Tablet mit Drucker ist abgehakt; Prüfliste für den ersten Abend liegt vor
- [ ] Pilot über den Betreiber-Container angelegt, nicht per Tunnel; Agenten ohne Zugang zur Produktion; Anlage „technische und organisatorische Maßnahmen“ zum AVV liegt vor; Löschregister aktiv (ADR 0059)
- [ ] Server nach `docs/entwicklung.md` „Einmalig auf einem neuen Server“ aufgesetzt, mit neuem Schlüssel und neuen Passwörtern; Betriebs-Nutzer mit einer anderen uid als 1000 (sonst dieselbe wie der Nutzer in den Containern); SSH-Bremse `ufw limit 22/tcp`

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Ablauf, Prüfliste |
| 2 | `security-reviewer`, `compliance-guard` | Freigabe-Prüfung vor dem Start |
| 3 | `e2e-runner` | Durchstich gegen den Produktions-Server mit Testdaten |

## Braucht von Sirat

- Ansage für Server, Deployment und Einrichtung; Termin im Restaurant; Bestätigung der Rechtsseite.

## Ergebnis

—
