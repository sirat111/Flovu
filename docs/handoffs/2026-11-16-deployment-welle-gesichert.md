# Übergabe 2026-11-16 · Deployment-Welle gesichert

## Offen / blockiert

- **AP-157 blockiert** (Vorschlag, Sirat bestätigt oder kippt): Es fehlen ein Anbieter für den zweiten Speicherort samt AVV (Q87), der Wächter-Dienst (AP-158, Q90) und der Testserver mit Domain (AP-156). Ernstfall-Übung (S8) bleibt im Paket.
- **AP-155 nicht fertig:** gemergt ohne Vorführung; Vorführung mit `pnpm server:serve` steht aus (Drehbuch in AP-155), Schritt 8 (Sicherungs-Image in der CI) kommt als eigener Pull Request aus einer anderen Sitzung.
- **AP-156** wartet auf AP-170 (Umgebungsvariablen `FLOVU_*`) und die Domain.
- **Vermutlich erledigt, Phase 6 nie abgeschlossen:** AP-117, AP-119, AP-120, AP-124 bis AP-129, AP-150, AP-160 — gemergt, die AP-Dateien stehen noch auf „in Arbeit“. Sirat klärt je Paket, ob die Vorführung stattfand.
- **Doppelte Nummer:** AP-160 gibt es auf `main` (Wegwerf-Datenbank) und im Hauptordner als uncommittete Datei (Lieferbons). Neben AP-133 und AP-136 liegen Entwurfs-Dateien mit derselben Nummer.
- **Ungeprüft:** Lauf „Image“ für #183 lief beim Schreiben noch; Prüfung von außen, Neustart des Servers, echte Zustellung an einen Wächter.

## Nächster Schritt

AP-170 planen und bauen (andere Sitzung läuft), danach AP-156 nach dem freigegebenen Plan; die Reste aus AP-153, AP-154, AP-089 und AP-155 stehen dort unter „Mitzunehmen“. Parallel: Sirat führt AP-155 mit `pnpm server:serve` vor.

## Entscheidungen

- [ADR 0063](../decisions/0063-produktname-flovu.md): Produkt heißt künftig flovu, Umbenennung als Epic AP-166.
- [ADR 0064](../decisions/0064-server-aufstellung-und-deploy-befehl.md): Server-Aufstellung, TLS zur Datenbank, Wartungsfenster für Umbauten.

## Retrospektive

- **Gut:** Fünf Pakete parallel in eigenen Arbeitsordnern mit Wegwerf-Datenbank; alle vier Vorführungen an einem Tag bestätigt.
- **Gebremst:** Zwei Sitzungen nahmen dieselbe ADR-Nummer; jeder Merge zwang die übrigen Zweige zum Abgleich mit `main`; #183 ging vor Vorführung und Plan-Schritt 8 hinein; 14 APs stehen „in Arbeit“ (Limit 2).
- **Ändern:** ADR- und AP-Nummern vergibt nur die startende Sitzung vorab. Merges einer Welle in fester Reihenfolge. Vorschlag als ADR an Sirat: Phase 6 gleich nach der Vorführung erledigen, nicht gesammelt, damit die Übersicht stimmt.
