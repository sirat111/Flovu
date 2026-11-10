# 0041 · Fehlpflege kippt keinen Leseweg: Einträge fallen einzeln unter `incomplete` heraus (AP-069)

- **Status:** vorgeschlagen
- **Datum:** 2026-10-27
- **Stufe:** [STACK] — konkretisiert [FEST] Regel 8 (keine Personendaten in Logs) und Regel 9 (eine Speisekarte) für Lesewege, deren Daten der Inhaber selbst pflegt. Baut auf ADR [0035](0035-betriebsschale-auslieferung-https-csp-logger.md) (Logger ohne Personendaten) auf. **Keine [FEST]-Entscheidung wird neu verhandelt.** Entscheidung liegt bei Sirat.
- **Entschieden von:** — (Entwurf `doc-updater` nach AP-069; die Einzelentscheidungen hat Sirat am 2026-10-26 für Karte und Orte getroffen, offen ist nur die Verallgemeinerung)

## Anlass

Die Lesewege der Bestellung von Hand (AP-069: `GET /api/menu`, `POST /api/menu/search`, `GET /api/delivery-places`, `POST /api/streets/search`) lesen Stammdaten, die der Inhaber pflegt und für die es noch keinen Pflegebefehl mit Prüfung gibt (Q47). Prüft eine Route ihre ganze Antwort gegen ein Schema, macht ein einziger kaputt gepflegter Eintrag (leerer Name, negativer Preis, Zone ohne Gebühr, gespeicherte Nicht-RFC-UUID) die ganze Karte oder alle Orte unbrauchbar — HTTP 500 mitten im Betrieb. In der Prüfung von AP-069 Teil A fanden Nachprüfungen zweimal einen weiteren solchen Weg (leere Kategorie, Nicht-RFC-UUID). Sirat hat am 2026-10-26 für Karte und Orte entschieden: „Fehlpflege kippt die Karte nicht.“ Die Bestellübersicht folgt seit AP-065 schon demselben Muster für inkonsistente Belege. Damit künftige Lesewege das nicht neu verhandeln, soll das Muster einmal stehen.

## Entscheidung

1. **Einzeln prüfen, einzeln aussortieren.** Ein Leseweg über gepflegte Daten prüft jeden Eintrag (Kategorie, Artikel, Extra, Ort, Vorschlag) einzeln gegen sein Schema. Ein fehlerhafter Eintrag fällt **allein** heraus; der Rest wird ausgeliefert. Was davon abhängt, fällt mit (eine kaputte Größe nimmt den ganzen Artikel weg, Sirat 2026-10-26).
2. **Mit Grund unter `incomplete`.** Ausgelassene Einträge stehen in der Antwort unter `incomplete` — nur mit ID und einer Problemart aus einer festen Liste (z. B. `surcharge_missing`, `zone_incomplete`), nie mit Namen, Preisen oder anderen Werten. So kann die Inhaber-Ansicht später Pflege-Hinweise zeigen.
3. **Je Tenant entprellt gewarnt.** Die Route schreibt je ausgelassenem Eintrag eine Warnung ins Log — Tenant-ID, Eintrags-ID, Problemart, Feldpfade und Zod-Codes, nie Werte —, je Tenant und Eintrag nur einmal je Prozess und mit Deckel je Tenant (`apps/api/src/maintenance-notes.ts`). Einträge ohne eigene ID in der Antwort (Straßenvorschläge) werden über die Art des Fehlers entprellt.
4. **Lese-Schemas prüfen IDs nur auf Format.** IDs in Antworten werden mit `StoredIdSchema` (`z.guid()`, `packages/schemas/src/http/read-shared.ts`) geprüft, wie Postgres sie speichert; Eingabe-Schemas bleiben streng (`z.uuid()`). Eine gespeicherte Zeile darf eine Antwort nicht kippen.
5. **500 nur bei Programmfehler.** Die Route prüft die zusammengesetzte Antwort zum Schluss trotzdem gegen ihr Lese-Schema; scheitert das trotz Einzelprüfung, ist es ein Programmfehler und bleibt ein 500 mit personenfreiem Log.
6. **Kein Ersatz für Prüfregeln beim Schreiben.** Das Aussortieren macht Fehlpflege sichtbar, verhindert sie aber nicht. Ob `createOrder` und die Datenbank dieselben Regeln durchsetzen, ist Q74.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Einzeln aussortieren mit Grund, entprellt warnen (vorgeschlagen)** | Betrieb läuft trotz Fehlpflege weiter; Hinweis für den Inhaber vorbereitet; Log bleibt leise und personenfrei | Antwort-Schemas werden komplexer (`incomplete`, Prüfung auf doppelte Einträge); Lese- und Eingabe-Schemas prüfen IDs unterschiedlich |
| Ganze Antwort gegen ein Schema, sonst 500 | einfach, streng | ein kaputter Eintrag legt die Annahme lahm — im Stoßgeschäft nicht hinnehmbar |
| Fehlerhafte Einträge still weglassen | einfachste Antwort | Inhaber erfährt nie, warum ein Gericht fehlt; Fehler unsichtbar |
| Fehlpflege nur beim Schreiben verhindern (DB-Regeln, Pflegebefehl) | Ursache statt Symptom | Pflegebefehl gibt es noch nicht (Q47); Altbestand und neue Regeln bleiben ein Risiko — ergänzt dieses Muster, ersetzt es nicht (Q74) |

## Folgen

- **Gebaut (AP-069):** Karte und Artikelsuche (`packages/core/src/ordering-menu.ts`, `apps/api/src/routes/menu.ts`), Orte und Straßenvorschläge (`packages/core/src/delivery-places.ts`, `apps/api/src/routes/delivery.ts`), Schemas in `packages/schemas/src/http/menu-reads.ts`, `delivery-reads.ts`, `read-shared.ts`. Die Bestellübersicht (`apps/api/src/routes/orders.ts`, seit AP-065) folgt demselben Muster.
- **Schwerer wird:** Jeder neue Leseweg über gepflegte Daten braucht Einzelprüfung, `incomplete`-Feld mit fester Problemliste, entprellte Warnung und einen Test „ein kaputter Eintrag kippt die Antwort nicht“ — das ist gewollt.
- **Bekannte Lücke:** Ein Artikel mit Nicht-RFC-ID steht auf der Karte, ist aber nicht bestellbar, weil die Eingabe streng prüft (Q74).
- **Nachzuziehen:** Anzeige der Pflege-Hinweise in der Inhaber-Ansicht (bis dahin nur im Log); Skill `fluvo-multi-tenant` bzw. `fluvo-core-domain` um das Muster ergänzen, sobald der ADR angenommen ist.

## Ergänzung 2026-11-10

Um unvollständig gespeicherte Bestellungen kümmert sich nur der Inhaber (Sirat): Die Annahme nennt sie in Übersicht, „Heute“ und Ausfall-Stand nur als Anzahl ohne Nummer oder Daten („Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.“), die Suche ebenso für einen solchen Treffer; vorgelesen wird das nur, wenn sich die Anzahl ändert. Tageszahlen und Tagesabschluss nennen dem Inhaber unter `incomplete` genau die Bestellungen, die die Annahme-Lesewege aussortieren, mit Nummer, Geschäftstag, Problemart und ob sie offen ist, dazu `truncated` und unter `unchecked` jede Quelle, die sich nicht lesen ließ (das Gefundene der übrigen bleibt; Fehler einmal je Ursache im Log) (`packages/core/src/owner-incomplete-orders.ts`); der Tagesabschluss liest gezielt den gezeigten Tag. Die Übersicht nennt offene mit Nummer und beendete ruhig als Anzahl und führt zum Tagesabschluss des Geschäftstags, wo eine offene gekennzeichnet steht und über die üblichen Befehle beendet wird, auch an einem schon abgeschlossenen Tag.

## Wann neu bewerten

- Wenn ein Pflegebefehl mit Prüfung (Q47) und DB-Prüfregeln (Q74) stehen: prüfen, ob die Einzelprüfung beim Lesen dünner werden kann.
- Vor Mehr-Instanz-Betrieb: Entprellung ist prozesslokal (wie die Drossel, ADR 0036).
- Wenn die Inhaber-Ansicht die Pflege-Hinweise zeigt: ob die Problemarten dafür reichen.
