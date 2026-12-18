# Übergabe 2026-12-16 · Betreiber-Bereich S3b: Preisliste als Fassungen (AP-214)

## Offen / blockiert

- **Wartet auf Sirat:** Mergen von [Flovu#341](https://github.com/sirat111/Flovu/pull/341), sobald CI und Browser-Tests dort grün sind.
- **Migration 0066 doppelt:** [AP-216](../arbeitspakete/AP-216-betreiber-rechnungsdaten-server.md) nutzt dieselbe Nummer. Wer als Zweiter gemergt wird, erzeugt seine Migration neu, sonst überspringt das Einspiel-Werkzeug sie still.
- **Ungeprüft:** Vorleser von Hand, echtes Windows-Kontrastdesign, 200 % Zoom, andere Browser als Chromium. Kleinere Reste stehen in [AP-214](../arbeitspakete/AP-214-betreiber-preisliste.md) unter „Ergebnis“.

## Nächster Schritt

1. #341 mergen, Zweig `claude/ap-214-betreiber-preisliste-d5d159` löschen.
2. S3d (Vertrag mit Verlauf) als Arbeitspaket anlegen; es braucht die Preisliste und die Kundenliste ([AP-215](../arbeitspakete/AP-215-betreiber-kundenliste.md)). Q112 (Aufbewahrung) ist offen und liegt bei Steuerberaterin und Anwalt. Die Preise am Stichtag liefert `findPriceListVersionOn` aus `@fluvo/db/operator`.

## Entscheidungen

- [ADR 0069](../decisions/0069-betreiber-bereich-abrechnung-und-provision.md), Nachtrag 2026-12-16: eine Tabelle, nur angefügt; „gültig ab“ nur heute oder später; ein Provisionssatz je Fassung.

## Retrospektive

- **Gut:** Fünf Fragen mit Empfehlung auf einmal; danach blieb am Bau nichts mehr zu klären. Acht Prüfer ohne Vorwissen fanden keinen Blocker.
- **Gebremst:** Fünf Anläufe für die volle Prüfkette, weil parallele Sitzungen den Rechner auslasteten. Allein lief sie in 19 Minuten grün durch.
- **Ändern:** Volle Prüfketten laufen nacheinander. Das WIP-Limit von 2 ist in der Übersicht weit überschritten; Sirat sollte entscheiden, was pausiert.
