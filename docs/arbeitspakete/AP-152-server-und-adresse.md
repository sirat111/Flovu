# AP-152 · Testserver und Adresse bereitstellen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 2.9391 — Notwendigkeit: ohne Server und Domain kann nichts ausgeliefert werden
- **Epic:** AP-151
- **In Arbeit seit:** 2026-11-14 · **Fertig am:** 2026-11-17

## Ziel

> Als Betreiber will ich einen abgesicherten Testserver mit eigener Adresse, damit jede neue Fassung zuerst dort läuft und nicht beim Piloten.

Am Ende steht ein Linux-Server mit Docker, erreichbar unter einer Test-Adresse, und eine Anleitung, nach der der Produktions-Server später genauso aufgesetzt wird.

**Stand 2026-11-14:** Sirat hat einen Server bei netcup bestellt und eingerichtet (Debian 13, Docker, Firewall, Anmeldung nur mit Schlüssel, automatische Updates, Zeitabgleich); der AVV mit netcup ist abgeschlossen. Sirat: „Erst hier testen“ — dieser Server ist **zunächst der Testserver** und trägt nur Testdaten. Jarvis hat lesenden Zugang geprüft (Dienste aktiv, keine Container). Die Adresse des Servers steht nicht im Repo.

**Vor echten Kundendaten zu entscheiden (Sirat):** Dieser Server wird neu aufgesetzt und zum Produktions-Server, dazu ein kleiner Testserver — oder er bleibt Testserver und Produktion bekommt einen zweiten. In beiden Fällen gilt [ADR 0059](../decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md) Frage 11: neue Geheimnisse, kein Schlüssel eines Agenten auf dem Produktions-Server.

## Einordnung

- **Berührt:** [STACK] Hosting (Entscheidung aus [AP-149](AP-149-pilot-betrieb-server.md)) · [OFFEN] Q60 (Markenprüfung der Domain) · neuer Unterauftragsverarbeiter: Hoster
- **Business Brain:** Hosting-Recherche; keine Annahme berührt
- **Nicht Teil dieses Pakets:** Produktions-Server (AP-159), etwas ausliefern (AP-156)

## Abnahmekriterien

- [x] Anmeldung am Server nur mit Schlüssel, nicht mit Passwort — geprüft (`sshd -T`)
- [ ] Von außen offen sind nur die Ports für Web (80, 443) und der Verwaltungszugang; geprüft von außen, auch für von Docker veröffentlichte Ports — geprüft 2026-11-17: über IPv4 nur 22, 80 und 443, Docker veröffentlicht nur 80 und 443 (AP-155); in der Produktion ebenso (AP-159); nicht geprüft: alle Ports über IPv6 von außen; braucht einen Anschluss mit IPv6 (Sirat)
- [x] Sicherheits-Updates laufen automatisch — geprüft
- [x] Die Test-Adresse zeigt auf den Server — geprüft (test.flovu.de, A und AAAA)
- [x] Die Einrichtung steht als wiederholbare Anleitung in `docs/entwicklung.md` oder einer Betriebsseite, ohne Geheimnisse — `docs/entwicklung.md` „Einmalig auf einem neuen Server“, dazu `deploy/server/host/setup-host.sh` und `sshd-flovu.conf`
- [x] Eigener Betriebs-Nutzer statt direktem Root-Zugang; der Schlüssel für den Zugang hat eine Passphrase — geprüft: `flovu` kommt hinein, root wird abgewiesen
- [x] Zwei-Faktor-Anmeldung bei Hoster und Domain-Anbieter, CAA-Eintrag, Neustart-Fenster für Updates außerhalb der Öffnungszeit, Zeitabgleich, feste Aufbewahrung der Server-Protokolle; die Prüfung von außen läuft auch über IPv6 (ADR 0059) — 2FA von Sirat bestätigt, CAA geprüft, Neustart 04:00, Zeitabgleich und 14 Tage Protokolle geprüft; IPv6 siehe oben

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Anleitung, Begleitung der Einrichtung |
| 2 | `security-reviewer` | Absicherung prüfen |

## Braucht von Sirat

- Erledigt 2026-11-14: Server bestellt, AVV mit dem Hoster abgeschlossen.
- Erledigt 2026-11-17: Domain flovu.de, Zwei-Faktor-Anmeldung, Einrichtung am Server (Sirat hat jeden Befehl selbst ausgeführt).

## Ergebnis

Testserver abgesichert (2026-11-17): Betriebs-Nutzer `flovu` mit Schlüssel samt Passphrase, root gesperrt, Docker protokolliert über journald (14 Tage, 2 GB), Neustart nach Updates um 04:00, Rechnername `flovu-test`, Firewall nur 22/80/443. Offen und an AP-156 übergeben: Prüfung von außen über IPv6 und nach dem ersten Ausliefern. Der alte Schlüssel ohne Passphrase öffnet den Server nicht mehr.
