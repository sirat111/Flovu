# Übergabe 2026-12-08 · Onboarding-Strecke fertig

## Offen / blockiert

- **Wartet auf Sirats Merge:** Pull Request 298 (`feat/ap-118-onboarding-strecke`), mit AP-118, AP-122 und AP-123 auf „fertig (geprüft)“. Die CI lief beim Schreiben noch.
- **Wartet auf den Anwalt:** Q17 (Bestätigungsvorlage für Preise und Allergene) und Q100 (Speisekarten über den KI-Anbieter erfassen). Bis zur Antwort nur öffentliche Kartenteile erfassen, wie im Skill `karte-erfassen` beschrieben.
- **Wartet auf Sirat:** Q21 (Reihenfolge der Onboarding-Schritte); die Checkliste folgt ihr bisher nur „angelehnt“.
- **Ungeprüft:** ein echter Kunde über die ganze Strecke; Laufwerke ohne harte Verknüpfungen (Netz, FAT), dort schreibt `writeNewFile` per Kopie und nicht auf einen Schlag.
- **Bekannt, nicht aus diesem Paket:** `pnpm audit --prod` meldet drei Schwachstellen in `@fastify/static` → `glob` der API.

## Nächster Schritt

Nach dem Merge von 298: lokales `main` nachziehen, den Zweig löschen. Für den ersten echten Kunden der Checkliste `docs/onboarding-checkliste.md` folgen. Den Kunden-Ordner außerhalb des Repos legen Sirat oder Jarvis an, dann den Skill `karte-erfassen` laden. Abschnitte 4 und 5 (Einrichten, Einladung) führt Sirat selbst aus.

## Entscheidungen

Werkzeug ohne neue Bibliothek (Sirat, 2026-12-08): eigener ZIP- und XML-Leser auf `node:zlib`. Das ist kein ADR, denn es gibt keine neue Abhängigkeit (`typescript.md`). Die Abkürzung „ohne Freigaben je Phase“ steht in AP-122 und AP-123.

## Retrospektive

- **Gut:** Die unabhängigen Prüfer haben echte Lücken gefunden: Schreiben war nicht „alles oder nichts“, eine präparierte Datei hätte Gigabytes Speicher belegt, Formeln kamen durch. Alle sind vor dem Merge behoben.
- **Gebremst:** Zwei Testanforderungen waren zu streng (Telefonnummer mit „+“, einzelne Beispielzeile). Sie fielen erst beim Bauen auf. Zwei Regeln von `pnpm check` (Wortgrenze, Liste der Einstiege für die Prüfung auf alte Umgebungsvariablen) griffen erst im vollen Lauf.
- **Ändern:** Vor dem Bauen eines neuen Werkzeugs kurz die Prüfregeln für Einstiege und Doku-Grenzen nachlesen. WIP-Limit: acht APs stehen auf „in Arbeit“ (Limit 2). Sirat sollte entscheiden, welche davon pausieren. Zeitbox: nicht berührt.
