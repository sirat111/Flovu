# AP-151 · Pilot-Betrieb einrichten: fluvo ins Internet bringen

- **Status:** in Arbeit (Epic, belegt keinen WIP-Platz)
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-11-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot, erster Schritt: Tablet plus Bon)
- **Entsteht Code?** ja — je Scheibe (siehe Übersicht unten)
- **Phase:** —
- **Rang:** 2.939 — Notwendigkeit: ohne Server im Internet erreichen Tablet und Drucker im Restaurant das System nicht
- **Epic:** —
- **In Arbeit seit:** 2026-11-14 · **Fertig am:** —

## Ziel

> Als Betreiber will ich fluvo auf einem gemieteten Server betreiben — gesichert, überwacht und mit einem einzigen Befehl aktualisierbar —, damit der Pilot mit Tablet und Bon-Drucker starten kann.

Dieses Epic sind die Folge-Pakete aus [AP-149](AP-149-pilot-betrieb-server.md). AP-149 liefert die Entscheidungen (Ort des Servers, Auslieferung, Sicherung), dieses Epic richtet ein. Erklärseite für Sirat: [betrieb-deployment.html](../betrieb-deployment.html).

## Einordnung

- **Berührt:** [STACK] Briefing §4 Hosting (Hetzner, Coolify oder Kamal) — Abweichung entschieden in ADR 0059 · Regel 1 (ein Deployment) · [ADR 0035](../decisions/0035-betriebsschale-auslieferung-https-csp-logger.md) (Liste „vor dem ersten Internet-Deployment“) · [OFFEN] Q32, Q52, Q66, Q76, Q87, Q60
- **Business Brain:** Hosting-Recherche (`Hosting-Anbieter — Recherche & Kostenanalyse`, Empfehlung dort offen); keine Annahme mit Status berührt
- **Nicht Teil:** Telefon-KI (zweiter Schritt des Piloten), Löschweg ([AP-088](AP-088-loeschweg-betroffenenrechte.md)), Fehlermeldungen aus Server und App ([AP-089](AP-089-fehler-sichtbarkeit.md)), Abhol-Route des Druckers ([AP-129](AP-129-cloudprnt-route.md)), Restaurant-Einrichtung als Befehl ([AP-120](AP-120-onboard-befehl.md)), Verträge und Prüfung durch Anwalt und Steuerberaterin

## Scheiben

| Rang | AP | Scheibe | Code? | Stand |
|---|---|---|---|---|
| 2.9391 | [AP-152](AP-152-server-und-adresse.md) | Testserver und Adresse bereitstellen | nein | in Arbeit — Server steht, Domain offen |
| 2.9392 | [AP-153](AP-153-paket-bauplan.md) | Bauplan für das Paket (Image) und Bau in der CI | ja — Sirat 2026-11-14 | fertig (geprüft) 2026-11-16 |
| 2.9393 | [AP-154](AP-154-hinter-dem-tuersteher.md) | fluvo hinter dem Türsteher (Reverse-Proxy) | ja — Sirat 2026-11-15 | fertig (geprüft) 2026-11-16; Prüfung von außen in AP-156 |
| 2.9394 | [AP-155](AP-155-server-aufstellung.md) | Aufstellung für den Server und Datenbank im Betrieb | ja — Sirat 2026-11-16 | in Arbeit — gemergt ohne Vorführung, Schritt 8 offen |
| 2.9395 | [AP-156](AP-156-deploy-befehl.md) | Deploy-Befehl und erstes Deployment auf dem Testserver | ja — Sirat 2026-11-16 | freigegeben — wartet auf AP-170 und Domain |
| 2.9396 | [AP-157](AP-157-sicherung-automatisch.md) | Sicherung automatisch, verschlüsselt, zweiter Ort, Alarm | ja — Sirat 2026-11-15 | blockiert — S0–S6 gemergt; Speicher gewählt (OVHcloud), wartet auf AVV, Wächter, Server |
| 2.93965 | [AP-165](AP-165-nach-dem-rueckspielen.md) | Schritte nach einem Rückspielen | ja — Ansage steht aus | vorgeschlagen |
| 2.9397 | [AP-158](AP-158-waechter-von-aussen.md) | Wächter von außen und Notfallplan | nein | vorgeschlagen — Dienste gewählt (Healthchecks.io, updown.io), DPA offen (Q90) |
| 2.9398 | [AP-159](AP-159-produktions-start.md) | Produktions-Server und Pilot-Restaurant | nein | vorgeschlagen |

Außerhalb des Epics, aber Voraussetzung: [AP-089](AP-089-fehler-sichtbarkeit.md) Meldeweg (fertig 2026-11-16), [AP-170](AP-170-betriebsnamen-flovu.md) Umgebungsvariablen `FLOVU_*` vor AP-156.

Reihenfolge wie nummeriert. AP-152 bis AP-158 laufen auf dem Testserver ohne echte Kundendaten und können vor der Rechtsprüfung fertig werden; AP-159 erst danach.

## Abnahmekriterien

- [ ] Alle Scheiben `fertig (geprüft)`.
- [ ] Eine Probebestellung am Pilot-Tablet endet als gedruckter Bon, über den Server im Internet.
- [ ] Der Ernstfall wurde einmal geübt: neuer Server aus der Sicherung, Dauer gemessen.
- [ ] Keine Geheimnisse, keine Kundendaten und kein Name des Piloten im Repo.

## Braucht von Sirat

- Entschieden am 2026-11-14 ([ADR 0059](../decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md)): netcup, Docker Compose mit eigenem Befehl. Gewählt 2026-11-17: OVHcloud als Sicherungsspeicher, Healthchecks.io und updown.io als Wächter (Nachträge in ADR 0062 und 0059).
- Erledigt: Konto und AVV beim Hoster, ein Server steht (zunächst als Testserver). Offen: Domain.
- Offen und für den Fortgang entscheidend (Stand 2026-11-16): Domain (AP-152, AP-156), AVV für den Sicherungsspeicher (OVHcloud gewählt 2026-11-17; Q87, Q90, AP-157), Konten und DPA der Wächter-Dienste (Q90, AP-158).

## Ergebnis

—
