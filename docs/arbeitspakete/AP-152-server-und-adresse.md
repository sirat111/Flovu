# AP-152 · Testserver und Adresse bereitstellen

- **Status:** in Arbeit
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-11-14
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 2.9391 — Notwendigkeit: ohne Server und Domain kann nichts ausgeliefert werden
- **Epic:** AP-151
- **In Arbeit seit:** 2026-11-14 · **Fertig am:** —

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

- [ ] Anmeldung am Server nur mit Schlüssel, nicht mit Passwort
- [ ] Von außen offen sind nur die Ports für Web (80, 443) und der Verwaltungszugang; geprüft von außen, auch für von Docker veröffentlichte Ports
- [ ] Sicherheits-Updates laufen automatisch
- [ ] Die Test-Adresse zeigt auf den Server
- [ ] Die Einrichtung steht als wiederholbare Anleitung in `docs/entwicklung.md` oder einer Betriebsseite, ohne Geheimnisse
- [ ] Eigener Betriebs-Nutzer statt direktem Root-Zugang; der Schlüssel für den Zugang hat eine Passphrase (heute: nur root, Schlüssel ohne Passphrase)
- [ ] Zwei-Faktor-Anmeldung bei Hoster und Domain-Anbieter, CAA-Eintrag, Neustart-Fenster für Updates außerhalb der Öffnungszeit, Zeitabgleich, feste Aufbewahrung der Server-Protokolle; die Prüfung von außen läuft auch über IPv6 (ADR 0059)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Anleitung, Begleitung der Einrichtung |
| 2 | `security-reviewer` | Absicherung prüfen |

## Braucht von Sirat

- Erledigt 2026-11-14: Server bestellt, AVV mit dem Hoster abgeschlossen.
- Offen: Domain (hängt an Q60, sonst neutrale Domain); Zustimmung zu jedem Befehl, der den Server verändert — Jarvis zeigt ihn vorher.

## Ergebnis

—
