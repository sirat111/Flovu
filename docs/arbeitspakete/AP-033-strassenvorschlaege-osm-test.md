# AP-033 · Straßenvorschläge aus OpenStreetMap: Machbarkeitstest

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-15 · **Zuletzt geändert:** 2026-10-15
- **Herkunft:** Auftrag Sirat (2026-10-15: „Arbeitspaket erstellen und das testen"); Ansatz Vorschlag Jarvis
- **Roadmap-Schritt:** 2 (Vorbereitung manuelle Annahme) · berührt Q6
- **Entsteht Code?** nein — nur ein Wegwerf-Prüfskript im Scratchpad, nichts im Repo
- **Phase:** —
- **Rang:** 4.14 — Risiko: Ob OpenStreetMap verlässlich „Straßen je PLZ" liefert, entscheidet, ob die Straßenvorschläge ohne externen Dienst gehen; vor dem Bau des Adressfelds klären
- **Epic:** —
- **In Arbeit seit:** 2026-10-15 · **Fertig am:** 2026-10-15

## Ziel

> Als Mitarbeiter an der Annahme will ich beim Tippen einer Straße nur Straßen aus dem Liefergebiet vorgeschlagen bekommen, damit ich mich im Stress nicht vertippe und keine Adresse außerhalb der Zonen aufnehme.

Dieses Paket baut das noch nicht. Es prüft nur, ob der geplante Weg trägt: **eine gemeinsame Straßenliste für ganz Deutschland aus OpenStreetMap, gefiltert nach den PLZ der Zonen eines Restaurants**. Damit kein Aufwand je neuem Restaurant entsteht und keine Kundenadresse an einen fremden Dienst geht.

## Einordnung

- **Berührt:** [OFFEN] Q6 (Geocoder, hier als Kandidat „Straßenliste aus OSM") · [FEST] Regel 6 (`tenant_id` an jeder Tabelle — eine gemeinsame Nachschlage-Tabelle wäre eine Ausnahme; **hier nur benannt, nicht entschieden**, Folge-ADR mit `architect`) · FA-17 (Zonen als PLZ/Ortsteil-Liste, Zone kommt vom Server, nie geraten; Radius/Fläche „später", dort mit Verweis auf ADR 0019 „anpassbar je Restaurant") · Baustein 17 `AddressField` (AP-031)
- **Business Brain:** keine Seite betroffen. Getestet wird mit **neutralen Beispiel-PLZ**, nicht mit dem Liefergebiet des Piloten — es sei denn, Sirat gibt es frei.
- **Nicht Teil dieses Pakets:** Einbau ins Produkt (Tabelle, Import-Job, Suchabfrage, Oberfläche) · die Entscheidung zur `tenant_id`-Ausnahme · die Wahl eines Geocoders für die KI am Telefon · Radius-Zonen

## Abnahmekriterien

- [x] Für **3 Beispiel-PLZ** (Großstadt, Kleinstadt, ländliche PLZ mit mehreren Dörfern) liegen Straßenlisten aus OpenStreetMap vor, mit Anzahl je PLZ.
- [x] **Zwei Ableitungswege verglichen:** (A) benannte Straßen innerhalb der PLZ-Grenze, (B) Straßen aus Hausadressen mit PLZ-Angabe. Ergebnis: Überschneidung und was nur ein Weg findet — mit Beispielen.
- [x] **Ortsteile:** geprüft, ob sich je Straße der Ortsteil ableiten lässt (unsere Zonen können Ortsteile nutzen).
- [x] **Grenzfälle benannt:** Straßen über mehrere PLZ, gleichnamige Straßen in verschiedenen Orten einer PLZ, Schreibweisen (`Str.`/`Straße`, Umlaute).
- [x] **Größe hochgerechnet:** *(Schätzung aus den 3 Stichproben, nicht gemessen)* grobe Zeilenzahl und Speicherbedarf für ganz Deutschland.
- [x] **Pflege und Lizenz:** *(aus Kenntnis der Lizenz, nicht juristisch geprüft)* wie oft auffrischen, woher die Gesamtdaten kommen, welcher Quellenhinweis Pflicht ist (ODbL).
- [x] **Empfehlung** in einem Absatz: Weg trägt / trägt mit Einschränkung / trägt nicht — und was als Nächstes kommt (ADR-Vorlage für `architect`, Ergänzung Q6).

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Test durchführen (Abfragen, Auswertung), Ergebnis schreiben |
| 2 | `architect` | Gegenlesen: Trägt die Empfehlung, ist die `tenant_id`-Frage richtig gestellt, passt es zu Q6/ADR 0019 |
| 3 | `doc-updater` | Q6 ergänzen, Übersicht nachziehen |

## Schritte

1. Drei neutrale Beispiel-PLZ festlegen.
2. Je PLZ über die öffentliche Overpass-Schnittstelle von OpenStreetMap abfragen (gesendet wird nur die PLZ, keine Kundendaten; je Abfrage wenige hundert KB). Wegwerf-Skript im Scratchpad.
3. Wege A und B vergleichen, Ortsteile und Grenzfälle auswerten.
4. Hochrechnung Deutschland, Pflege, Lizenz.
5. Ergebnis und Empfehlung hier eintragen; `architect` liest gegen.

**Gegengelesen:** `architect`, 2026-10-15 — Empfehlung trägt, keine Blocker; ergänzt wurden Vorbehalt (e), ODbL als Einschränkung (f), Leitplanke „nie Zonen-Autorität", ADR-Punkte zur `tenant_id`-Ausnahme und eine korrigierte Quellenangabe (FA-17 statt ADR 0019).

## Braucht von Sirat

**Freigabe:** Sirat 2026-10-15 — Test mit drei neutralen PLZ, **ausnahmsweise auf dem freien Bau-Platz** (Klär-Platz durch AP-031 belegt; Test ohne Code, ca. 1 Stunde). Keine PLZ des Piloten.

- Optional, später: ein Gegentest mit einer PLZ aus dem Liefergebiet des Piloten, damit Sirat die Liste aus Ortskenntnis prüfen kann (nicht freigegeben, nicht durchgeführt).

## Ergebnis

Stand 2026-10-15 · Test durchgeführt von Jarvis. Rohdaten und Wegwerf-Skripte nur im Scratchpad der Sitzung, nichts im Repo. Abfragen gingen an die öffentlichen Overpass-Server von OpenStreetMap; gesendet wurde nur die PLZ.

**Beispiel-PLZ:** 10115 (Großstadt, Berlin-Mitte) · 74405 (Kleinstadt mit Teilorten, Gaildorf) · 17166 (ländlich, Teterow und rund 60 Dörfer und Weiler).

**Messwerte** — „A" = benannte Straßen innerhalb der PLZ-Grenze (nur adress-taugliche Straßenarten, ohne Feld-, Fuß- und Parkplatzwege), „B" = Straßennamen aus Hausadressen, die diese PLZ tragen:

| | 10115 Großstadt | 74405 Kleinstadt | 17166 ländlich |
|---|---|---|---|
| Straßen Weg A | 57 | 240 | 228 |
| Straßen Weg B | 47 | 260 | 119 |
| in beiden | 44 | 237 | 113 |
| nur A | 13 | 3 | 115 |
| nur B | 3 | 4 | 1 |
| A ∪ B | 60 | 263 | 234 |
| Hausadressen in der Fläche ohne PLZ-Angabe | 190 von 2 291 | 2 von 3 630 | **2 013 von 4 371** |
| Adressen mit anderer PLZ in der Fläche | 15 | 0 | 1 |

**Was die Zahlen sagen**

1. **Keiner der beiden Wege reicht allein, zusammen sind sie gut.** Weg B (Hausadressen) ist nur so gut wie die Adresspflege vor Ort: in 17166 fehlt fast der Hälfte der Adressen die PLZ, deshalb findet B dort nur 119 statt ~230 Straßen. Weg A (Fläche) findet fast alles, nimmt aber **Grenzstraßen** mit: In 10115 tauchen Friedrichstraße, Oranienburger Straße, Tucholskystraße auf, deren Hausnummern überwiegend in 10117 liegen. Die Vereinigung A ∪ B deckt in allen drei Stichproben praktisch alles ab; „nur B"-Straßen sind Einzelfälle (neue Plätze, Höfe, ein `Caroline-Michaelis-Str.`).
2. **Grenzstraßen sind für Vorschläge harmlos, für die Zone nicht.** Eine lange Straße gehört zu mehreren PLZ. Das Vorschlagsfeld darf sie in jeder dieser PLZ anbieten; die **Zone entscheidet weiter der Kern** aus der PLZ der Adresse (FA-17). Folge für den Bau: Bei Straßen in mehreren PLZ muss die Annahme die PLZ sehen und wählen (oder sie ergibt sich aus der Hausnummer — dafür bräuchte es Hausnummern-Daten, siehe unten).
3. **Gleiche Straßennamen in einer PLZ sind häufig.** 74405: 18 Namen gibt es in Gaildorf **und** Unterrot (Hauptstraße, Daimlerstraße …); 17166: „Dorfstraße" in Dahmen, Groß Wokern und Hohen Demzin. Ein Vorschlag muss deshalb immer **Straße + Ort/Ortsteil** zeigen, nie nur den Straßennamen.
4. **Ortsteil lässt sich ableiten, aber nicht aus den Adress-Angaben.** `addr:suburb` steht nur an 3–13 % der Adressen auf dem Land (Berlin 79 %). In 17166 steht der Dorfname zum Teil im Feld „Ort" (`addr:city` = Groß Wokern, Dalkendorf …), zum Teil steht dort nur „Teterow". Verlässlich ginge es nur **räumlich**: Straße der nächstgelegenen Orts-/Ortsteilgrenze zuordnen (die Grenzen und Ortspunkte sind in OSM vorhanden: 6 / 39 / 68 Stück). Das ist ein zusätzlicher Rechenschritt beim Import, kein Problem im Betrieb. Gebraucht wird er nur, wo ein Restaurant eine Zone **innerhalb** einer PLZ nach Ortsteilen teilt.
5. **Schreibweisen sind kein großes Problem.** Fast durchgängig „Straße" ausgeschrieben (1 Abkürzung in 3 Stichproben), Umlaute sauber. Für die Suche trotzdem nötig: „str"/„straße", „ß"/„ss" und Groß-/Kleinschreibung beim Tippen gleich behandeln.
6. **Die öffentlichen Server taugen nicht für den Betrieb.** Je Abfrage 20–60 Sekunden, mehrfach Fehler 500/502 mit Wiederholung. Bestätigt den Plan: **einmaliger Import in die eigene Datenbank**, im Betrieb keine Abfrage nach außen.

**Hochrechnung Deutschland** *(Schätzung)*: ca. 8 200 PLZ × im Mittel 100–200 Straßen ≈ **1–1,5 Mio. Zeilen** (Straße, PLZ, Ort, Ortsteil). Mit Suchindex grob **100–300 MB** in Postgres — unkritisch.

**Pflege und Lizenz** *(nicht juristisch geprüft)*: Gesamtdaten als Deutschland-Auszug (Geofabrik, täglich aktuell, einige GB); Import-Job **vierteljährlich** reicht. Lizenz ODbL: kostenlos, Quellenhinweis „© OpenStreetMap-Mitwirkende" dort, wo Vorschläge angezeigt werden. Die Weitergabepflicht („Share-Alike") greift nach meinem Verständnis nur, wenn wir die Straßentabelle selbst veröffentlichen — vor dem Bau einmal kurz prüfen lassen.

**Empfehlung: trägt — mit Einschränkungen.** Eine gemeinsame Straßenliste aus OSM (Weg A ∪ B, Straße + Ort/Ortsteil + PLZ) liefert für alle drei Gebietsarten brauchbare Vorschläge, ohne Aufwand je Restaurant und ohne Kundendaten nach außen. Einschränkungen: (a) Grenzstraßen → PLZ bleibt sichtbar und wählbar; (b) Ortsteil nur über räumliche Zuordnung beim Import; (c) Lücken bei ganz neuen Straßen → **freie Eingabe bleibt immer möglich**, die Liste schlägt nur vor; (d) Hausnummern prüft sie nicht; (e) **Vollständigkeit ist nicht gegen eine amtliche Straßenliste gemessen** — „deckt praktisch alles ab" heißt: A und B bestätigen sich gegenseitig, in 3 Stichproben; (f) die ODbL-Weitergabepflicht ist ungeklärt und vor dem Bau zu prüfen.

**Leitplanke für den Bau:** Die Straßenliste **schlägt nur vor** und wird **nie zur Zonen-Autorität** — die Zone bestimmt weiter allein `resolveDeliveryZone` aus PLZ und Ortsteil der erfassten Adresse.

**Nächste Schritte (nicht Teil dieses Pakets)**

- `architect` + Sirat: ADR „gemeinsame Nachschlage-Tabelle ohne `tenant_id`" — Ausnahme von Regel 6 [FEST], daher nur mit Sirats Ja. Vorbild: `tenants` steht heute schon als dokumentierte Ausnahme im RLS-Katalog-Test. Die ADR muss klären: Eintrag in die Ausnahmeliste mit Begründung; RLS-Haltung (für alle lesbar, für `fluvo_app` kein Schreiben, Pflege nur über den Import); wie Lese-Abfragen ohne Tenant-Kontext laufen, obwohl DB-Zugriff sonst nur über `withTenant` geht; ODbL-Quellenhinweis; Zusicherung, dass nie Personendaten hineingelangen; Datenquelle austauschbar halten (Regel 10).
- `doc-updater`: Q6 um diesen Kandidaten und das Ergebnis ergänzen.
- Später eigenes Bau-AP „Straßenvorschläge im Adressfeld" (Import-Job, Tabelle, Suchabfrage, Zustand „Vorschläge" in Baustein 17) — erst wenn die Annahme-Oberfläche gebaut wird.
- Optional: Gegentest mit einer PLZ des Piloten, damit Sirat die Liste aus Ortskenntnis prüft.
