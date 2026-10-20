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

- [x] Straßenlisten aus OSM für **3 Beispiel-PLZ** (Großstadt, Kleinstadt, ländlich), mit Anzahl je PLZ.
- [x] **Zwei Ableitungswege verglichen** (A benannte Straßen in der PLZ-Grenze, B Straßen aus Hausadressen): Überschneidung und was nur ein Weg findet.
- [x] **Ortsteile:** ob je Straße ableitbar.
- [x] **Grenzfälle benannt** (Straßen über mehrere PLZ, gleichnamige in einer PLZ, Schreibweisen `Str.`/`Straße`, Umlaute).
- [x] **Größe hochgerechnet** *(Schätzung)* für ganz Deutschland.
- [x] **Pflege und Lizenz** *(nicht juristisch geprüft)*: Auffrischung, Quelle, Quellenhinweis ODbL.
- [x] **Empfehlung**: trägt / mit Einschränkung / trägt nicht, plus nächste Schritte (ADR-Vorlage, Q6).

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Test durchführen (Abfragen, Auswertung), Ergebnis schreiben |
| 2 | `architect` | Gegenlesen: Trägt die Empfehlung, ist die `tenant_id`-Frage richtig gestellt, passt es zu Q6/ADR 0019 |
| 3 | `doc-updater` | Q6 ergänzen, Übersicht nachziehen |

## Schritte

1. Drei neutrale Beispiel-PLZ festlegen.
2. Je PLZ über die öffentliche Overpass-Schnittstelle abfragen (nur die PLZ, keine Kundendaten); Wegwerf-Skript im Scratchpad.
3. Wege A/B vergleichen, Ortsteile und Grenzfälle auswerten; Hochrechnung, Pflege, Lizenz.
4. Ergebnis und Empfehlung eintragen; `architect` liest gegen.

**Gegengelesen:** `architect`, 2026-10-15 — Empfehlung trägt, keine Blocker; ergänzt: Vorbehalt (e), ODbL (f), Leitplanke „nie Zonen-Autorität", ADR-Punkte zur `tenant_id`-Ausnahme, korrigierte Quellenangabe (FA-17 statt ADR 0019).

## Braucht von Sirat

**Freigabe:** Sirat 2026-10-15 — Test mit drei neutralen PLZ, **ausnahmsweise auf dem freien Bau-Platz** (Klär-Platz durch AP-031 belegt; Test ohne Code, ca. 1 Stunde). Keine PLZ des Piloten.

- Optional, später: ein Gegentest mit einer PLZ aus dem Liefergebiet des Piloten, damit Sirat die Liste aus Ortskenntnis prüfen kann (nicht freigegeben, nicht durchgeführt).

## Ergebnis

Test durchgeführt 2026-10-15; Rohdaten/Skripte nur im Scratchpad, nichts im Repo; gesendet wurde nur die PLZ.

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

1. **Keiner der beiden Wege reicht allein, zusammen sind sie gut.** Weg B (Hausadressen) ist nur so gut wie die Adresspflege vor Ort (in 17166 fehlt fast der Hälfte der Adressen die PLZ → nur 119 statt ~230 Straßen). Weg A (Fläche) findet fast alles, nimmt aber **Grenzstraßen** mit (Hausnummern in einer anderen PLZ). A ∪ B deckt in allen drei Stichproben praktisch alles ab; „nur B"-Straßen sind Einzelfälle.
2. **Grenzstraßen sind für Vorschläge harmlos, für die Zone nicht.** Eine lange Straße gehört zu mehreren PLZ; das Feld darf sie in jeder anbieten, die **Zone entscheidet weiter der Kern** aus der PLZ (FA-17). Folge: Bei Straßen in mehreren PLZ muss die Annahme die PLZ sehen und wählen.
3. **Gleiche Straßennamen in einer PLZ sind häufig** (74405: 18 Namen in Gaildorf **und** Unterrot; 17166: „Dorfstraße" in drei Dörfern). Ein Vorschlag muss immer **Straße + Ort/Ortsteil** zeigen.
4. **Ortsteil lässt sich ableiten, aber nicht aus den Adress-Angaben.** `addr:suburb` steht nur an 3–13 % der Land-Adressen (Berlin 79 %). Verlässlich ginge es nur **räumlich** (Straße der nächsten Orts-/Ortsteilgrenze zuordnen; Grenzen in OSM vorhanden) — ein Rechenschritt beim Import, gebraucht nur, wo ein Restaurant eine PLZ nach Ortsteilen teilt.
5. **Schreibweisen sind kein großes Problem** (fast durchgängig „Straße" ausgeschrieben, Umlaute sauber). Für die Suche trotzdem „str"/„straße", „ß"/„ss", Groß/klein gleich behandeln.
6. **Die öffentlichen Server taugen nicht für den Betrieb** (je Abfrage 20–60 s, Fehler 500/502). Bestätigt den Plan: **einmaliger Import in die eigene Datenbank**, im Betrieb keine Abfrage nach außen.

**Hochrechnung Deutschland** *(Schätzung)*: ca. 8 200 PLZ × 100–200 Straßen ≈ **1–1,5 Mio. Zeilen**, mit Suchindex grob **100–300 MB** in Postgres — unkritisch.

**Pflege und Lizenz** *(nicht juristisch geprüft)*: Gesamtdaten als Deutschland-Auszug (Geofabrik); Import-Job **vierteljährlich** reicht. Lizenz ODbL: kostenlos, Quellenhinweis „© OpenStreetMap-Mitwirkende" dort, wo Vorschläge erscheinen. Die Share-Alike-Weitergabepflicht greift vermutlich nur beim Veröffentlichen der Tabelle — vor dem Bau prüfen lassen.

**Empfehlung: trägt — mit Einschränkungen.** Eine gemeinsame Straßenliste aus OSM (Weg A ∪ B, Straße + Ort/Ortsteil + PLZ) liefert für alle drei Gebietsarten brauchbare Vorschläge, ohne Aufwand je Restaurant und ohne Kundendaten nach außen. Einschränkungen: (a) Grenzstraßen → PLZ sichtbar und wählbar; (b) Ortsteil nur räumlich beim Import; (c) Lücken bei neuen Straßen → **freie Eingabe bleibt immer möglich**; (d) Hausnummern prüft sie nicht; (e) **Vollständigkeit nicht gegen eine amtliche Liste gemessen** (nur gegenseitige Bestätigung A/B in 3 Stichproben); (f) ODbL-Weitergabepflicht ungeklärt, vor dem Bau prüfen.

**Leitplanke für den Bau:** Die Straßenliste **schlägt nur vor** und wird **nie zur Zonen-Autorität** — die Zone bestimmt allein `resolveDeliveryZone` aus PLZ und Ortsteil der Adresse.

**Nächste Schritte (nicht Teil dieses Pakets)**

- ADR „gemeinsame Nachschlage-Tabelle ohne `tenant_id`" (Ausnahme von Regel 6 [FEST], nur mit Sirats Ja; Vorbild `tenants` im RLS-Katalog) → **umgesetzt als ADR 0029 (AP-034)**: Ausnahmeliste mit Begründung, für alle lesbar / `fluvo_app` kein Schreiben / Pflege nur über Import, Lesen ohne Tenant-Kontext, ODbL-Quellenhinweis, nie Personendaten, Datenquelle austauschbar (Regel 10).
- `doc-updater`: Q6 um diesen Kandidaten ergänzen.
- Bau-AP „Straßenvorschläge im Adressfeld" (Import-Job, Tabelle, Suchabfrage, Zustand „Vorschläge" in Baustein 17) → **AP-034**.
- Optional: Gegentest mit einer PLZ des Piloten.
