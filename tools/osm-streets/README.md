# osm-streets — Straßenliste aus OpenStreetMap als CSV

Aufbereitungswerkzeug für die gemeinsame Straßenliste (AP-034, ADR 0029). Holt für eine Liste von PLZ die Straßen über die öffentliche Overpass-Schnittstelle (AP-033 „Weg A ∪ B": benannte Straßen in der PLZ-Fläche plus Straßen aus Hausadressen mit Ort/Ortsteil) und schreibt das neutrale CSV `street,city,district,postal_code`, das `importStreets` (`@fluvo/db/maintenance`) liest. Gesendet wird nur die PLZ, nie eine Kundenadresse. Läuft selten und getrennt vom Betrieb.

## Aufruf

```sh
node --import ./apps/api/demo/enable-ts.mjs tools/osm-streets/src/cli.ts --out <datei.csv> 10115 10117
```

Aus dem Repo-Wurzelordner; der Resolver-Hook der Vorführung bildet die `.js`-Importe auf die `.ts`-Quellen ab. Die öffentlichen Overpass-Server sind langsam und oft überlastet: das Werkzeug wiederholt bei 429/5xx und Netzfehlern mit wachsender Wartezeit und wechselt dabei den Server. Fortschritt und Zähler gehen nach stderr.

Eingespielt wird die Datei mit `pnpm --silent streets:import` (Probelauf, `--apply`, `--tenant`), alles oder nichts je Datei; Wiederholen legt nichts doppelt an. Höchstens 20 MB je Datei (einige hunderttausend Straßen), größere Mengen auf mehrere Dateien verteilen; Dateinamen ohne Kundennamen; nie zwei Läufe gleichzeitig. Anleitung in [docs/entwicklung.md](../../docs/entwicklung.md), Abschnitt „Straßenliste einspielen“.

## Lizenz und Ablage

- Daten © OpenStreetMap-Mitwirkende, Lizenz ODbL 1.0. Der Quellenhinweis gehört dorthin, wo Vorschläge angezeigt werden (späteres Adressfeld). Die Weitergabepflicht ist offen (Q57).
- Die erzeugte CSV kommt **nicht** ins Repo (Größe, ODbL). Ablage außerhalb des Repos oder im Scratchpad.
- Ortsteil nur, wo OSM ihn an Adressen führt (`addr:suburb`); räumliche Zuordnung ist ein späteres Folge-AP.

## Bekannte Grenzen

- **Präfix auf „str":** Die Normalisierung erweitert ein „str" am Wortende zu „strasse" (damit „hauptstr" die Hauptstraße findet). Ein getipptes „Bistr" wird dadurch zu „bistrasse" und findet „Bistroweg" nicht.
- **Re-Import fügt nur hinzu:** Ein erneuter Import legt neue Straßen an, entfernt aber keine, die es in OSM nicht mehr gibt. `imported_at` ist der Zeitpunkt, zu dem eine Straße **erstmals** gesehen wurde, nicht der Stand des letzten Imports.
- **Quelle fest:** `source` ist immer `openstreetmap` (Spalten-Default); eine andere Quelle bräuchte eine Erweiterung des Imports.
- **Alles im Speicher:** Werkzeug und Import halten die ganze Datei im Speicher. Für einzelne Liefergebiete unproblematisch; für ganz Deutschland (~1–1,5 Mio. Zeilen) wäre ein Streaming-Import das Folge-AP.
- **Antwortgröße begrenzt:** Je PLZ liest das Werkzeug höchstens 64 MiB Antwort; ist sie größer, bricht es mit Meldung ab (kein Wiederholen).
