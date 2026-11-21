# Übergabe 2026-11-21 · Produktion läuft unter app.flovu.de

## Offen / blockiert

- **Im Restaurant (Sirat):** Drucker eintragen, Tablet neu koppeln, Probebestellung bis zum Bon, stornieren, Kundendaten löschen, Objekt unter `deletion-register/` bei OVH ansehen. Erst danach ist [AP-159](../arbeitspakete/AP-159-produktions-start.md) abnehmbar.
- **Aufräumen (Sirat):** updown.io auf die neue Adresse; alte Prüfungen bei Healthchecks.io löschen; Test-Speicher bei OVH in 15 Tagen; Kennwort des Heim-Routers klären.
- **Inhalt des Restaurants:** PLZ der Lieferzonen ungeprüft, keine Lieferzeit, Feiertagszeiten fehlen, „Mindestwert ohne Getränke“ nicht übernommen.
- **Nicht geprüft:** Lebenszeichen über IPv6 von außen; Schritte am Server, die nur Sirat gesehen hat (siehe AP-159 „Ergebnis“); Umlaute der Straßenliste in der Annahme.
- **Ernstfall-Anleitung:** [betrieb-ernstfall.md](../betrieb-ernstfall.md) nennt noch Namen und Tresor-Einträge des Testservers und einen Weg, der heute ohne ssh-agent leer ankam. Für die Produktion ungeprobt.
- **Doku-PRs** für AP-185 und AP-121 sind grün und warten auf Sirats Merge; AP-119 und AP-120 sind vorgeführt, aber noch nicht auf `fertig (geprüft)`.

## Nächster Schritt

`docs/betrieb-ernstfall.md` für die Produktion umschreiben: Kurzname `flovu-prod`, Adresse `app.flovu.de`, Tresor-Einträge der Produktion, geheime Werte über `read -rs` in einer angemeldeten Sitzung. Danach mit Sirat einmal trocken durchgehen. Parallel AP-119 und AP-120 abschließen (Kriterien von AP-119 einzeln gegen die Tests abgleichen).

## Entscheidungen

- Pilot-Start ohne die Schritte nach einem Rückspielen (AP-165 zurückgestellt): ADR 0062, Nachtrag 2026-11-21.
- Rechtsseite liegt laut Sirat vor; Unterlagen nicht im Repo.
- Testbestellungen laufen im Pilot-Restaurant, kein eigenes Test-Restaurant.

## Retrospektive

- **Gut:** Haltepunkte nach jedem Schritt haben drei Fehler vor dem Schaden gefangen (falsches DNS-Ziel, leere Geheimnisse, kaputte letzte Zeile).
- **Gebremst:** Die Anleitung setzte ein Abbild mit Docker und einen Schlüsselbund voraus; DNS-Abfragen vor dem Eintrag haben das Heimnetz für Stunden blockiert. WIP-Limit überschritten: sechs Pakete stehen auf „in Arbeit“, fünf davon warten nur auf den Abschluss.
- **Ändern:** Betriebsanleitungen vor dem Ernstfall einmal auf einem frischen Server durchspielen; vorgeführte Pakete noch am selben Tag schließen.
