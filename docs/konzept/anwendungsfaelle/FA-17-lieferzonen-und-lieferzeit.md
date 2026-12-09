# FA-17: Lieferzonen einstellen (Lieferzeit, Liefergebühr, Mindestbestellwert je Zone)

- **Status:** **abgenommen (2026-10-06, Sirat)** — mit **einem Vorbehalt**, der den Bau nicht blockiert: die Wahl des **Geocoders** (**Q6**); er wird nur für Existenzprüfung/Ergänzung des Ortsteils gebraucht, die Zone-Zuordnung macht deterministischer Code über die PLZ-/Ortsteil-Liste.
- **Stand:** 2026-10-06

| | |
|---|---|
| **Ziel** | Je Lieferzone (Stadtteil/Ort) sind **drei Werte** hinterlegt — Lieferzeit, Liefergebühr und Mindestbestellwert — sowie je Restaurant ein Abhol-Zeitwert, damit die KI (FA-01) und die Annahme (FA-05) dem Kunden für seine Adresse die richtige Zeit, Gebühr und den geltenden Mindestbestellwert zuordnen. Der **Inhaber** pflegt alle Werte und legt Zonen an/entfernt sie; die **Annahme** ändert im Alltag **nur die Lieferzeit je Zone und den Abhol-Zeitwert**. |
| **Akteur** | Inhaber (alle drei Zonenwerte, Abhol-Zeitwert, Zonen anlegen/entfernen); Annahme (**nur** Lieferzeit je Zone und Abhol-Zeitwert) |
| **Auslöser** | Ein Mitarbeiter/Inhaber öffnet die Zonen-Einstellungen des Restaurants. |
| **Vorbedingungen** | Das Restaurant hat ein Liefergebiet mit Zonen hinterlegt (Onboarding FA-20). Der Bearbeiter ist angemeldet (Tablet/Handy). |
| **Nachbedingungen** | Jede Lieferzone trägt **drei Werte**: Lieferzeit, Liefergebühr und Mindestbestellwert; das Restaurant hat einen Abhol-Zeitwert. KI (FA-01) und Annahme (FA-05) nennen für eine Adresse in einer Zone deren Werte, für Abholung den Abhol-Wert. |

## Ist-Ablauf heute

1. Nach der Lieferzeit fragen rund 90 % der Anrufer; sie wird heute von Hand **geschätzt**.
2. Ein festes Verfahren, wie die Zeit je Ort bestimmt wird, gibt es nicht.

> flovu ersetzt die Schätzung durch einen vorab eingestellten Wert **je Lieferort/Zone** und einen eigenen Wert für Abholung je Restaurant. Live-Berechnung nach Auslastung ist laut Briefing V2.

## Normalablauf

1. Der Mitarbeiter/Inhaber öffnet die Liste der Lieferzonen (Stadtteile/Orte).
2. Zu jeder Zone trägt er die **drei Werte** ein: **Lieferzeit** (aus dem **Liefer-Zeitraster**; **Schrittweite und Obergrenze sind eine Einstellung je Restaurant**, Standard **15 Min bis 2 Std**: 15 · 30 · 45 · 1 Std · 1:15 · 1:30 · 1:45 · **2 Std**), **Liefergebühr** und **Mindestbestellwert**.
3. Er trägt einen **Abhol-Zeitwert** für das Restaurant ein („Abholung in ca. X Minuten") — aus dem **Abhol-Zeitraster** (Schrittweite/Obergrenze ebenfalls Inhaber-Einstellung, Standard **10 Min bis 60 Min**: 10 · 20 · 30 · 40 · 50 · **60 Min**).
4. Das System speichert die Werte.
5. Ab dann nennt die KI/Annahme für eine Adresse in einer Zone deren Lieferzeit, deren Liefergebühr und deren Mindestbestellwert und für Abholung den Abhol-Wert.

## Ausnahmeabläufe

- **1a. Zone ohne vollständige Werte** (zweigt von Schritt 1 ab):
  - **Fehlende Lieferzeit:** Die KI nennt einen **Standardwert von einer Stunde** („ca. eine Stunde"), und die **Annahme bekommt einen Hinweis**, dass die Zone keinen Lieferzeit-Wert hat. Kein Übergeben an einen Menschen, keine Ablehnung. Der Standardwert wird **nie still** gesetzt — der Hinweis ist Pflicht.
  - **Fehlende Liefergebühr oder Mindestbestellwert:** Hier gibt es **keinen sinnvollen Standard** — der fehlende Wert muss auffallen; die KI **übergibt an einen Menschen** (FA-03).
- **1b. Neue Zone hinzufügen / Zone entfernen** (zweigt von Schritt 1 ab): Das Liefergebiet und seine Zonen pflegt **nur der Inhaber** — **nicht** die Annahme. Eine Zone wird als **Liste von Postleitzahlen und/oder Ortsteil-Namen** beschrieben (z. B. „Ortsteil A", PLZ 10115/10117), **nicht** als gezeichnete Fläche. Der Server ordnet eine Adresse über diese Liste **deterministisch** einer Zone zu; **keine PLZ/Ortsteil-Kombination darf zwei Zonen eines Tenants gehören** (sonst „mehrdeutig" → Übergabe). Radius/gezeichnete Fläche sind **später** (ADR 0019). Jede neue Zone braucht die drei Werte (sonst 1a) und ihre PLZ-/Ortsteil-Liste.
- **2a. Wert im laufenden Betrieb anpassen** (zweigt von Schritt 2 ab): Die **Annahme** darf im Alltag **nur die Lieferzeit je Zone und den Abhol-Zeitwert** ändern; **Liefergebühr und Mindestbestellwert** ändert **nur der Inhaber**. **Tagesänderung vs. Dauerwert:** Ändert die **Annahme** die Lieferzeit einer Zone oder den Abhol-Zeitwert, gilt das **nur für den laufenden Geschäftstag** und springt zur **Tagesgrenze** (`tenants.business_day_cutoff`, Standard 04:00, FA-16/FA-18) automatisch auf den eingestellten Dauerwert zurück; ändert der **Inhaber**, ist es **dauerhaft**. Solange eine Tagesänderung aktiv ist, zeigt der Annahme-Bildschirm einen **Hinweis** („Zone 1 heute 60 statt 30 Min") und einen **Tipp zum Zurücksetzen**. Ein **bereits laufendes KI-Gespräch bleibt beim Stand vom Gesprächsbeginn**; der neue Wert gilt **ab dem nächsten Anruf** (gleiche Regel wie bei Preisen, FA-12).

## Darf nicht

- Die KI/Annahme nennt **keine erfundene Zeit, Gebühr oder Mindestbestellwert**, sondern nur die eingestellten Werte der Zone ([FEST 8], Gehirn vs. Hände).
- Der Server prüft den **Mindestbestellwert je Zone**; unterschreitet eine Lieferbestellung ihn, wird sie **nicht** als Lieferung angenommen — der Client/die KI entscheidet das nicht (Summenprüfung im Kern).
- Eine fehlende **Lieferzeit** darf mit dem **Standardwert „eine Stunde"** belegt werden — aber **nie still**: Die **Annahme bekommt einen Hinweis**.
- Eine fehlende **Liefergebühr oder Mindestbestellwert** wird **nicht** stillschweigend mit einem Standardwert belegt und **nicht** erraten; die KI übergibt an einen Menschen (FA-03).
- Die Zonenwerte gelten **je Restaurant**; Restaurant A sieht oder ändert **nicht** die Werte von B ([FEST 4]).
- Der Bearbeiter ändert **nicht** die Grenzen des Liefergebiets, wenn ihm dafür die Rechte fehlen (Liefergebiet pflegt der Inhaber).
- Die **KI/Annahme rät die Zone einer Adresse nicht**; die Zuordnung Adresse → Zone macht der **Server deterministisch** über die PLZ-/Ortsteil-Liste. Der Geocoder (Q6) dient **nur** der Existenzprüfung/Ortsteil-Ergänzung, **nicht** der Zone-Entscheidung. Passt eine Adresse auf **keine oder mehrere** Zonen, wird **nichts erfunden** — die KI übergibt an einen Menschen (FA-03), die **Annahme wählt** selbst (FA-05).

## Regeln und Zahlen

| Regel / Anforderung | Stufe | Quelle |
|---|---|---|
| Jede Zone trägt **drei Werte**: Lieferzeit, Liefergebühr, Mindestbestellwert (je Restaurant unterschiedlich) | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift |
| Lieferzeit je Zone, vorab eingestellt; Zonen = Stadtteile/Orte mit unterschiedlicher Dauer; die KI nennt diesen Wert | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift |
| Eigener Abhol-Zeitwert je Restaurant („Abholung in ca. X Minuten") | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift |
| Liefergebiet, Mindestbestellwert, Liefergebühr pflegt der Inhaber selbst; die Annahme hat Inhaber-**Betriebsrechte**, **nicht** die Geld-Bestätigung | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift |
| Bei den Zonen darf die Annahme **nur die Lieferzeit je Zone und den Abhol-Zeitwert** ändern; **Liefergebühr, Mindestbestellwert und Zonen anlegen/entfernen: nur der Inhaber** | [ENTSCHIEDEN Sirat 2026-09-21] | Mitschrift (B11) |
| Mindestbestellwert gilt **je Zone**; er bezieht sich auf den **Warenwert** (Summe der Artikel), **ohne** Liefergebühr | [ENTSCHIEDEN Sirat 2026-09-18 / 2026-09-21] | Mitschrift (B17) |
| Eine Zone wird als **Liste von PLZ und/oder Ortsteil-Namen** beschrieben (nicht als gezeichnete Fläche); der **Server ordnet** eine Adresse **deterministisch** über PLZ + Ortsteil zu; die KI rät die Zone **nie**. Keine PLZ/Ortsteil-Kombination gehört zwei Zonen eines Tenants (sonst „mehrdeutig" → Übergabe) | [ENTSCHIEDEN Sirat 2026-09-22 / 2026-10-06] | Mitschrift (B18) |
| Der **Geocoder** (Q6) dient **nur** der Existenzprüfung / der **Ergänzung des Ortsteils**, **nicht** der Zone-Entscheidung — er blockiert AP-020 nicht. Keine/mehrere Zonen → KI übergibt (FA-03), Annahme wählt (FA-05) | [ENTSCHIEDEN Sirat 2026-10-06] | Mitschrift |
| Die **Annahme**-Änderung von Lieferzeit/Abhol-Zeitwert gilt **nur für den laufenden Geschäftstag** und springt zur Tagesgrenze (`business_day_cutoff`, Std. 04:00) auf den Dauerwert zurück; die **Inhaber**-Änderung ist **dauerhaft**. Aktive Tagesänderung = sichtbarer Hinweis + Rücksetz-Tipp | [ENTSCHIEDEN Sirat 2026-10-06] | Mitschrift |
| **Zeitraster** (Schrittweite/Obergrenze) ist je Lieferung/Abholung eine **Einstellung je Restaurant, nur vom Inhaber** (Standard Lieferung 15 Min bis 2 Std, Abholung 10 Min bis 60 Min) | [ENTSCHIEDEN Sirat 2026-10-06] | Mitschrift, ADR 0019 |
| Eine Adresse **außerhalb aller Zonen** wird regulär **nicht** als Lieferung angenommen; über eine **Ausnahme** entscheidet die **Annahme** von Hand (KI sagt ab und eskaliert, FA-01 Ausnahme 7a, FA-03 Grund 8, FA-05). Dabei gibt die Annahme die **Liefergebühr von Hand** ein und wählt die **Lieferzeit aus dem 15-Minuten-Raster**; gilt auch bei einer Adressänderung (FA-11) | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift |
| Fehlt einer Zone die **Lieferzeit**, nennt die KI den **Standardwert „eine Stunde"** und die **Annahme bekommt einen Hinweis** (nicht still) — keine Ablehnung, keine Übergabe | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift |
| Fehlt einer Zone **Liefergebühr oder Mindestbestellwert**, gibt es **keinen Standard** — die KI übergibt an einen Menschen (FA-03) | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift |
| Bei einer **Vorbestellung** nennt die KI die **gewünschte Uhrzeit** als Zusage, **nicht** die Zonen-Lieferzeit | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift |
| Öffnungszeiten, Ruhetage, Urlaub müssen gepflegt sein (für Vorbestellung, FA-01) | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift |
| Ein geänderter Zeitwert gilt **nicht** für ein laufendes KI-Gespräch — der neue Wert wirkt **ab dem nächsten Anruf** (wie FA-12) | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift |
| Bedienbar auf Tablet/Handy, ohne Schulung | [FEST] | Briefing §1, §9.9 |
| Live-Lieferzeit nach Auslastung (statt fester Wert) | [OFFEN] | V2, Briefing §5.4 |

## Umsetzung (AP-020)

Die Zone-Zuordnung ist als reine Funktion `resolveDeliveryZone(address, areas)` gebaut. **Matchregel „genauere gewinnt":** ein Treffer auf PLZ **und** Ortsteil schlägt einen Treffer auf PLZ-only; bleiben auf der obersten Spezifität **≥ 2** Zonen, ist das Ergebnis **mehrdeutig** → `outside_delivery_area` (nichts raten, Übergabe). Gematcht wird über eine **normalisierte** Form (PLZ ohne Leerzeichen, Ortsteil `trim` + Kleinschreibung), gesichert durch einen Unique-Index `(tenant_id, replace(postal_code,' ',''), lower(trim(coalesce(district,''))))`. **Ohne Geocoder** — rein über die PLZ-/Ortsteil-Liste. Die Zonentabelle ist Klasse c, Laufzeitrolle **nur SELECT**; ein Pflegebefehl (Fehlpflege beim Einrichten abfangen) folgt (Q47). Die Tagesüberschreibung der Zeitwerte wird beim Lesen auf `business_date` gefiltert und braucht **keinen Rücksetz-Job**.

## Testszenarien

| Szenario | Eingabe / Setup | Erwartetes Ergebnis | Darf nicht | Prüfung |
|---|---|---|---|---|
| FA-17-T1 · Standardfall, zwei Zonen mit je drei Werten | Zone „Testviertel-Nord" 30 Min / 2,50 € / MBW 15,00 €; Zone „Testviertel-Süd" **45 Min** / 4,00 € / MBW 25,00 € | KI/Annahme ordnen einer Adresse je Zone die richtige Lieferzeit, Gebühr und den Mindestbestellwert zu; die Lieferzeiten liegen auf dem 15er-Raster | Falsche Zone/Werte; erfundene Werte; rasterfremde Lieferzeit | manuell + automatisch (mit FA-01) |
| FA-17-T2 · Mindestbestellwert je Zone (Grenzfall) | Bestellung 20,00 € Warenwert; Adresse in Zone Nord (MBW 15,00 €) vs. Zone Süd (MBW 25,00 €) | In Zone Nord annehmbar, in Zone Süd **nicht** als Lieferung annehmbar — der Server prüft je Zone | Bestellung in Zone Süd trotz Unterschreitung annehmen; MBW über Zonen vermischen | automatisch |
| FA-17-T3 · MBW = Warenwert ohne Liefergebühr (Rechenbeispiel) | Zone Nord MBW 15,00 €, Liefergebühr 2,50 €; **Warenwert 14,00 €** (Rechnungssumme mit Gebühr 16,50 €) | Bestellung **unter** MBW (14,00 < 15,00); die Liefergebühr zählt **nicht** mit | Liefergebühr zum MBW-Vergleich addieren; fälschlich annehmen | automatisch |
| FA-17-T4 · Abholzeit setzen | Abhol-Wert „ca. 20 Minuten" | KI/Annahme nennen bei Abholung 20 Minuten | Zonen-Lieferzeit statt Abhol-Wert genannt | manuell + automatisch |
| FA-17-T5 · Raster-Obergrenzen (Grenzfall) | Lieferzeit bis **2 Std** (15er-Schritte), Abhol-Wert bis **60 Min** (10er-Schritte) | Werte bis zur Obergrenze wählbar; darüber (z. B. 2:15 Std, 70 Min) und rasterfremde Werte (z. B. 37 Min) **nicht** | Wert über der Obergrenze oder abseits des Rasters annehmen | automatisch |
| FA-17-T6 · Wert anpassen (laufendes Gespräch) | Zone-Nord von 30 auf 45 Min geändert, während ein KI-Gespräch läuft | Das laufende Gespräch bleibt bei 30 Min; erst der **nächste** Anruf nutzt 45 Min | Laufendes Gespräch umstellen; alter Wert nach dem nächsten Anruf | automatisch |
| FA-17-T7 · Annahme-Rechte an den Zonenwerten (B11) | Annahme versucht, Liefergebühr/MBW von Zone-Nord zu ändern und eine Zone anzulegen; ändert außerdem die Lieferzeit | Liefergebühr/MBW **nicht** änderbar, Zone **nicht** anlegbar (nur Inhaber); **Lieferzeit ändern gelingt** | Annahme ändert Liefergebühr/MBW oder legt Zonen an | automatisch |
| FA-17-T8 · Zone ohne Lieferzeit (Grenzfall) | Neue Zone „Testdorf" mit Gebühr und MBW, aber **ohne Lieferzeit** | KI nennt „ca. eine Stunde"; die Annahme bekommt einen **Hinweis**; keine Ablehnung, keine Übergabe | Standardwert **still** setzen; erfundene konkrete Zeit; Übergabe/Ablehnung nur wegen fehlender Lieferzeit | manuell + automatisch |
| FA-17-T9 · Zone ohne Gebühr/MBW (Grenzfall) | Neue Zone „Testdorf" **ohne Liefergebühr oder MBW** | Kein Standard; die KI übergibt an einen Menschen (FA-03) | Stiller Standardwert; erfundener Wert; stillschweigend annehmen | manuell + automatisch |
| FA-17-T10 · Zone-Zuordnung deterministisch über PLZ/Ortsteil-Liste | Zone „Ortsteil A"/PLZ 10115 und Zone „Ortsteil B"/PLZ 10117 (Gebühr); Anrufer nennt strukturierte Adresse mit PLZ 10117 | Server ordnet die Adresse **über die Liste** Zone B zu; KI rät die Zone nicht; der Geocoder entscheidet die Zone **nicht** | KI rät die Zone; Zone per Geocoder bestimmen | automatisch (mit FA-01) |
| FA-17-T11 · Adresse auf keine Zone → Übergabe (Grenzfall) | Adresse, deren PLZ/Ortsteil **keiner** Zonenliste entspricht | Keine Zone erfunden; KI übergibt (FA-03), die Annahme wählt (FA-05) | Zone raten; stillschweigend annehmen | automatisch (mit FA-01/FA-03) |
| FA-17-T11b · Adresse mehrdeutig (mehrere Zonen) → Übergabe (Grenzfall) | Eine PLZ/Ortsteil-Kombination, die **zwei** Zonen eines Tenants trifft (fehlerhafte Pflege) | Server behandelt den Treffer als **„mehrdeutig"**, ordnet keine Zone zu; KI übergibt (FA-03), Annahme wählt; Pflege-Eindeutigkeit verhindert das normal | Eine der beiden Zonen willkürlich wählen; still annehmen | automatisch |
| FA-17-T12 · Tagesänderung durch die Annahme gilt nur heute | Annahme stellt Zone-Nord heute von 30 auf 60 Min; Uhr hereingereicht, Tagesgrenze 04:00 überschritten | Heute gilt 60 Min, Annahme-Bildschirm zeigt Hinweis + Rücksetz-Tipp; **ab der Tagesgrenze** gilt wieder 30 Min **ohne Job** (Überschreibung nur für ihren `business_date`) | Tagesänderung über die Tagesgrenze halten; Dauerwert überschreiben; Rücksetzen per Hintergrund-Job | automatisch |
| FA-17-T13 · Inhaber-Änderung ist dauerhaft | Inhaber stellt Zone-Nord dauerhaft auf 40 Min | 40 Min bleibt auch nach der Tagesgrenze; kein Rücksprung; keine Tagesüberschreibung angelegt | Inhaber-Änderung nur für heute behandeln | automatisch |
| FA-17-T14 · Zeitraster nur vom Inhaber | Inhaber stellt das Liefer-Raster auf Schritt 20 / Obergrenze 90 Min; Annahme versucht dasselbe | Inhaber-Änderung greift; Annahme-Versuch **abgelehnt**; Standard wäre 15 Min bis 2 Std | Annahme ändert das Raster; Freitext zulassen | automatisch |
| FA-17-T15 · Zwei-Restaurant-Fall | Restaurant A: Nord 30 Min / MBW 15,00 €; Restaurant B: Nord 60 Min / MBW 20,00 €; A ändert A-Nord (Tagesänderung) | Jede KI nutzt die Werte des eigenen Restaurants; A ändert B nicht und sieht B nicht; A's Tagesüberschreibung wirkt nur bei A | Übergriff auf fremden Tenant; vermischte Werte/Überschreibungen | automatisch |

## Rückverfolgung

- **Prozessschritt:** P? „Stammdatenpflege → Lieferzonen/-zeit einstellen" (K2 noch offen)
- **Zustandsübergänge:** keiner an einer Bestellung — Stammdatenänderung; liefert die Werte für FA-01 (Schritt 8) und FA-05 (Schritt 5).
- **Technische Anwendungsfälle:** TU-? (die drei Zonenwerte je Zone speichern/lesen, Abhol-Wert je Restaurant, **deterministische Zone-Zuordnung** über die PLZ-/Ortsteil-Liste, **Tagesüberschreibung** der Zeitwerte gefiltert auf `business_date` ohne Rücksetz-Job, Mindestbestellwert-Prüfung je Zone im Kern; Zuordnung in K7)
- **Verträge / Events:** vorläufig `delivery_zone.updated`, `pickup_time.updated`, `zone_time_override.set`/`.cleared` (Namen offen, K6); **nutzt kein PostGIS-Polygon** — Zuordnung deterministisch über `delivery_zone_areas` (PLZ/Ortsteil, Klasse c), Geocoder (Q6) nur Existenzprüfung/Ortsteil-Ergänzung; Tagesüberschreibung `zone_time_overrides` mit `business_date` (Klasse c); Mindestbestellwert-Prüfung fließt in `create_order` (FA-01/FA-05)
- **Testszenarien:** FA-17-T1 … FA-17-T15 (inkl. T11b)
- **Nachbar-Fälle:** FA-01 (KI nennt Lieferzeit/Abholzeit; Adresse außerhalb/mehrdeutig → KI sagt ab/eskaliert, Ausnahme 7a/7b), FA-03 (Ausnahme Liefergebiet → Annahme entscheidet, Grund 8; keine/mehrere Zonen → Annahme wählt), FA-05 (Annahme nennt die Werte, ändert Zeit nur für heute, darf außerhalb der Zonen als Ausnahme anlegen), FA-12 (Speisekarte/Preise), FA-16/FA-18 (Tagesgrenze `business_day_cutoff` für den Rücksprung), FA-20 (Onboarding legt Liefergebiet/Zonen als PLZ/Ortsteil-Liste an)

## Offene Fragen

> **Offen (Q6 — blockiert AP-020 nicht):** Welcher **Geocoder** für die **Existenzprüfung** der Adresse / die **Ergänzung des Ortsteils** gewählt wird. Die **Zone-Zuordnung selbst** macht deterministischer Code über die PLZ-/Ortsteil-Liste und braucht den Geocoder **nicht**. → `architect`/Sirat (open-questions.md Q6).

## Nicht Teil dieses Anwendungsfalls

- **Liefergebiet-Grenzen** (Geometrie der Zonen) anlegen/ändern → Inhaber-Selbstbedienung; Ersteinrichtung im Onboarding FA-20. (Die drei Zonenwerte sind Teil **dieses** Falls.)
- **Öffnungszeiten, Ruhetage, Urlaub** pflegen → **FA-18**.
- **Speisekarte und Preise** pflegen → FA-12.
- **Live-Lieferzeit nach Auslastung / Live-ETA** → V2 ([FEST 12], Briefing §5.4).
- **Wahl und Anbindung des Geocoders** (nur Existenzprüfung/Ortsteil-Ergänzung) → K6/K7, hängt an Q6. Die **Zone-Zuordnung** selbst ist **Teil dieses Falls**.
- **Radius/gezeichnete Fläche** als weitere Zonen-Beschreibungsart → später (ADR 0019).
