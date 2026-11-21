# Übergabe 2026-11-21 · Kunden-Ordner auf dem Server, Wechsel vorbereitet

## Offen / blockiert

- **AP-121** (Lieferzonen, Öffnungszeiten im Kunden-Ordner) liegt auf `main`; Sirat hat nur den Probelauf gesehen, das echte Anlegen mit Blick in die App steht aus.
- **AP-186** (vorgeschlagen): Auslieferung übersteht eine Netz-Änderung. Bis dahin gilt der Handgriff in `docs/entwicklung.md`, „Ausliefern“, Schritt 3.
- **Wechsel zur Produktion** nach `docs/betrieb-wechsel-produktion.md`: von Sirat noch nicht begonnen. Am Server ungeprobt: `set-secret.sh`, der Zwei-Schritt-Weg aus KeePassXC, die Anleitung selbst.
- **Sirat:** ob `pnpm tenant:create` gleichnamige Restaurants ablehnen soll; Q98 an den Anwalt; Q99 (HSTS); ADR 0059, Nachtrag „Entwurf“ bestätigen; Rechtsseite; Allergen-Bestätigung des Piloten.
- **Testserver:** trägt ein erfundenes Vorlage-Restaurant aus der Vorführung.
- **Aufräumen:** viele gemergte APs stehen weiter auf `in Arbeit`.

## Nächster Schritt

AP-121 mit echtem Anlegen vorführen. Dann der Wechsel-Tag: Testserver neu aufsetzen als Produktion, Pilot-Karte mit Zonen und Zeiten einspielen, Angebote von Hand, Straßenliste, Geräte, Probebestellung bis zum Bon.

## Entscheidungen

- Der Testserver wird neu installiert und Produktions-Server; kein zweiter Server.
- `onboard` lehnt ein gleichnamiges Restaurant ab und nennt nur dessen Kennung.
- Der Betreiber-Container schreibt nichts ins Protokoll des Servers.
- Die Warnung „Bon nicht gedruckt“ bleibt für den Start weg.
- CI-Zeitlimit 45 Minuten.

## Retrospektive

- **Gut:** Die Vorführung am echten Server fand einen Fehler in der Auslieferung, den kein Test zeigte; der Rückfall schützte die Daten wie vorgesehen.
- **Gebremst:** Das Skript meldete „beide Fassungen nicht gesund“, obwohl die App lief; meine Anleitung rechnete die Uhrzeit fürs Protokoll falsch; die CI lief zweimal ans Zeitlimit.
- **Ändern:** Zeiten in Befehlen immer mit Zeitzone. Vor jeder Auslieferung nachsehen, ob sich `compose.yml` an Netzen geändert hat.
