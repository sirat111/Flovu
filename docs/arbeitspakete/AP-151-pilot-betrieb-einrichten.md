# AP-151 · Pilot-Betrieb einrichten: fluvo ins Internet bringen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot, erster Schritt: Tablet plus Bon)
- **Entsteht Code?** ja — je Scheibe (siehe Übersicht unten)
- **Phase:** —
- **Rang:** 2.939 — Notwendigkeit: ohne Server im Internet erreichen Tablet und Drucker im Restaurant das System nicht
- **Epic:** —
- **In Arbeit seit:** 2026-11-14 · **Fertig am:** 2026-12-08

## Ziel

> Als Betreiber will ich fluvo auf einem gemieteten Server betreiben — gesichert, überwacht und mit einem einzigen Befehl aktualisierbar —, damit der Pilot mit Tablet und Bon-Drucker starten kann.

Dieses Epic sind die Folge-Pakete aus [AP-149](AP-149-pilot-betrieb-server.md). AP-149 liefert die Entscheidungen (Ort des Servers, Auslieferung, Sicherung), dieses Epic richtet ein. Erklärseite für Sirat: [betrieb-deployment.html](../archiv/betrieb-vor-start/betrieb-deployment.html).

## Einordnung

- **Berührt:** [STACK] Briefing §4 Hosting (Hetzner, Coolify oder Kamal) — Abweichung entschieden in ADR 0059 · Regel 1 (ein Deployment) · [ADR 0035](../decisions/0035-betriebsschale-auslieferung-https-csp-logger.md) (Liste „vor dem ersten Internet-Deployment“) · [OFFEN] Q32, Q52, Q66, Q76, Q87, Q60
- **Business Brain:** Hosting-Recherche (`Hosting-Anbieter — Recherche & Kostenanalyse`, Empfehlung dort offen); keine Annahme mit Status berührt
- **Nicht Teil:** Telefon-KI (zweiter Schritt des Piloten), Löschweg ([AP-088](AP-088-loeschweg-betroffenenrechte.md)), Fehlermeldungen aus Server und App ([AP-089](AP-089-fehler-sichtbarkeit.md)), Abhol-Route des Druckers ([AP-129](AP-129-cloudprnt-route.md)), Restaurant-Einrichtung als Befehl ([AP-120](AP-120-onboard-befehl.md)), Verträge und Prüfung durch Anwalt und Steuerberaterin

## Scheiben

| Rang | AP | Scheibe | Code? | Stand |
|---|---|---|---|---|
| 2.9391 | [AP-152](AP-152-server-und-adresse.md) | Testserver und Adresse bereitstellen | nein | fertig (geprüft) 2026-11-17 — `test.flovu.de` |
| 2.9392 | [AP-153](AP-153-paket-bauplan.md) | Bauplan für das Paket (Image) und Bau in der CI | ja — Sirat 2026-11-14 | fertig (geprüft) 2026-11-16 |
| 2.9393 | [AP-154](AP-154-hinter-dem-tuersteher.md) | fluvo hinter dem Türsteher (Reverse-Proxy) | ja — Sirat 2026-11-15 | fertig (geprüft) 2026-11-16 |
| 2.9394 | [AP-155](AP-155-server-aufstellung.md) | Aufstellung für den Server und Datenbank im Betrieb | ja — Sirat 2026-11-16 | fertig (geprüft) 2026-11-17 |
| 2.9395 | [AP-156](AP-156-deploy-befehl.md) | Deploy-Befehl und erstes Deployment auf dem Testserver | ja — Sirat 2026-11-16 | fertig (geprüft) 2026-11-17 |
| 2.9396 | [AP-157](AP-157-sicherung-automatisch.md) | Sicherung automatisch, verschlüsselt, zweiter Ort, Alarm | ja — Sirat 2026-11-15 | fertig (geprüft) 2026-11-19 — Übung auf frischem Server zurückgestellt (ADR 0059) |
| 2.93965 | [AP-165](AP-165-nach-dem-rueckspielen.md) | Schritte nach einem Rückspielen | ja — Ansage steht aus | verworfen 2026-12-08 (Sirat) |
| 2.9397 | [AP-158](AP-158-waechter-von-aussen.md) | Wächter von außen und Notfallplan | ja — Sirat 2026-11-18 | blockiert — läuft auf dem Testserver; AVV Healthchecks.io offen (Q90) |
| 2.93975 | [AP-185](AP-185-kunden-ordner-auf-dem-server.md) | Kunden-Ordner auf dem Server einspielen | ja — Sirat 2026-11-20 | fertig (geprüft) 2026-11-21 |
| 2.9398 | [AP-159](AP-159-produktions-start.md) | Produktions-Server und Pilot-Restaurant | nein | in Arbeit — Testserver wird neu installiert und zu `app.flovu.de` (Sirat 2026-11-20) |

Außerhalb des Epics, aber Voraussetzung: [AP-089](AP-089-fehler-sichtbarkeit.md) Meldeweg, [AP-170](AP-170-betriebsnamen-flovu.md) Umgebungsvariablen `FLOVU_*`, [AP-129](AP-129-cloudprnt-route.md) Abhol-Route des Druckers, [AP-088](AP-088-loeschweg-betroffenenrechte.md) Löschweg — alle fertig.

Der Testserver ist vollständig. Offen bis zum Pilot: AP-165, die Rechtsseite und AP-159. Handgriffe für den Wechsel: [betrieb-wechsel-produktion.md](../archiv/betrieb-vor-start/betrieb-wechsel-produktion.md).

## Abnahmekriterien

- [ ] Alle Scheiben `fertig (geprüft)`. — offen: AP-158 blockiert (Vertrag mit Healthchecks.io, Q90), AP-159 in Arbeit; beides braucht Sirat; AP-165 verworfen
- [ ] Eine Probebestellung am Pilot-Tablet endet als gedruckter Bon, über den Server im Internet. — nicht belegt; Sirat im Restaurant (AP-159)
- [ ] Der Ernstfall wurde einmal geübt: neuer Server aus der Sicherung, Dauer gemessen. — nie geübt, zurückgestellt (AP-157); braucht Sirat und einen Wegwerf-Server
- [x] Keine Geheimnisse, keine Kundendaten und kein Name des Piloten im Repo. — per Suche geprüft 2026-12-30: Name und Ort des Piloten und gängige Schlüssel-Muster ohne Treffer in Dateien und Historie, Rufnummern nur aus Test-Reihen oder erkennbar erfunden

## Braucht von Sirat

- Entschieden am 2026-11-14 ([ADR 0059](../decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md)): netcup, Docker Compose mit eigenem Befehl. Gewählt 2026-11-17: OVHcloud als Sicherungsspeicher, Healthchecks.io und updown.io als Wächter (Nachträge in ADR 0062 und 0059).
- Erledigt: Konto und AVV beim Hoster, Server, Domain, Sicherungsspeicher, Konten der Wächter-Dienste.
- Offen (Stand 2026-11-21): Code-Ansage für AP-165 samt Q69 und Antwort der Steuerberaterin (Q87); AVV mit Healthchecks.io oder Bestätigung des Anwalts, AVV mit OVHcloud bestätigen (Q90); AVV, Verarbeitungsverzeichnis, DSFA und Prüfung durch Anwalt und Steuerberaterin; Ansage und Termin für AP-159.

## Ergebnis

Von Sirat am 2026-12-08 abgeschlossen. Server, Auslieferung, Sicherung und Produktion unter app.flovu.de stehen (AP-152 bis AP-157, AP-185). AP-165 ist verworfen.

**Beim Abschluss nicht erfüllt, als eigene Pakete weitergeführt:** Probebestellung am Pilot-Tablet bis zum gedruckten Bon (AP-159); Ernstfall-Übung auf neuem Server (vorbereitet in AP-200, geübt nicht; heute trägt sie kein offenes Paket); Wächter von außen, blockiert durch den AVV mit Healthchecks.io (AP-158, Q90).
