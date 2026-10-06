# FA-17: Lieferzonen einstellen (Lieferzeit, Liefergebühr, Mindestbestellwert je Zone)

- **Status:** **abgenommen (2026-10-06, Kreuzverhör Runde 60, Sirat)** — mit **einem Vorbehalt**, der den Bau nicht blockiert: die Wahl des **Geocoders** (**Q6**) — er wird nur noch für Existenzprüfung/Ergänzung des Ortsteils gebraucht, die Zone-Zuordnung macht deterministischer Code über die PLZ-/Ortsteil-Liste. Historie: mit Sirat durchgegangen (Runde 44, 2026-09-22); **Kreuzverhör Runde 60 (2026-10-06) eingearbeitet** (Tagesänderung von Lieferzeit/Abhol-Zeitwert gilt nur heute; Zuordnung Adresse→Zone deterministisch über PLZ-/Ortsteil-Liste; Zeitraster als Inhaber-Einstellung angeglichen)
- **Stand:** 2026-10-06

| | |
|---|---|
| **Ziel** | Je Lieferzone (Stadtteil/Ort) sind **drei Werte** hinterlegt — Lieferzeit, Liefergebühr und Mindestbestellwert — sowie je Restaurant ein Abhol-Zeitwert, damit die KI (FA-01) und die Annahme (FA-05) dem Kunden für seine Adresse die richtige Zeit, Gebühr und den geltenden Mindestbestellwert zuordnen. Der **Inhaber** pflegt alle Werte und legt Zonen an/entfernt sie; die **Annahme** ändert im Alltag **nur die Lieferzeit je Zone und den Abhol-Zeitwert**. |
| **Akteur** | Inhaber (alle drei Zonenwerte, Abhol-Zeitwert, Zonen anlegen/entfernen); Annahme (**nur** Lieferzeit je Zone und Abhol-Zeitwert) |
| **Auslöser** | Ein Mitarbeiter/Inhaber öffnet die Zonen-Einstellungen des Restaurants. |
| **Vorbedingungen** | Das Restaurant hat ein Liefergebiet mit Zonen hinterlegt (Onboarding FA-20). Der Bearbeiter ist angemeldet (Tablet/Handy). |
| **Nachbedingungen** | Jede Lieferzone trägt **drei Werte**: Lieferzeit, Liefergebühr und Mindestbestellwert; das Restaurant hat einen Abhol-Zeitwert. KI (FA-01) und Annahme (FA-05) nennen für eine Adresse in einer Zone deren Werte, für Abholung den Abhol-Wert. |

> **Nachtrag Runde 60 (2026-10-06, Kreuzverhör FA-17, [ENTSCHIEDEN Sirat 2026-10-06]):**
> 1. **Tagesänderung durch die Annahme gilt nur heute.** Ändert die **Annahme** die Lieferzeit einer Zone oder den Abhol-Zeitwert, gilt das **nur für den laufenden Geschäftstag**: Zur **Tagesgrenze** (`tenants.business_day_cutoff`, Standard **04:00**, FA-16/FA-18) springt der Wert **automatisch** auf den eingestellten (Dauer-)Wert zurück. Ändert der **Inhaber**, ist es **dauerhaft**. Solange eine Tagesänderung aktiv ist, zeigt der Annahme-Bildschirm einen **sichtbaren Hinweis** („Zone 1 heute 60 statt 30 Min") und einen **Tipp zum Zurücksetzen**. Die Rechte aus Runde 20 (B11) bleiben unverändert. → K5: Tagesüberschreibung **getrennt vom Dauerwert** (`zone_time_overrides` mit `business_date`, Klasse c), so modelliert, dass **kein Job zum Zurücksetzen** nötig ist — die Überschreibung gilt nur für ihren Geschäftstag und wird beim Lesen auf `business_date` gefiltert.
> 2. **Zuordnung Adresse → Zone ist deterministisch.** Der **Inhaber** beschreibt jede Zone als **Liste von Postleitzahlen und/oder Ortsteil-Namen**. Die Zuordnung macht der **Server deterministisch**: PLZ + Ortsteil der **strukturierten Adresse** gegen die Zonenliste. Ein **Geocoder** (Q6) wird später **nur** zur **Existenzprüfung** der Adresse bzw. zur **Ergänzung des Ortsteils** gebraucht — er **blockiert AP-020 nicht**. Passt eine Adresse auf **keine oder mehrere** Zonen: **nichts raten** — die KI übergibt an einen Menschen (FA-03), die **Annahme wählt** selbst (FA-05). Radius/gezeichnete Fläche sind **später** eine weitere Zonen-Beschreibungsart (ADR 0019). → K5: `delivery_zone_areas` (`zone_id`, `postal_code`, `district` nullable; Klasse c; Eindeutigkeit so, dass dieselbe PLZ/Ortsteil-Kombination nicht zwei Zonen eines Tenants gehört — ein Mehrfachtreffer wird sonst explizit als „mehrdeutig" behandelt und übergeben).

## Ist-Ablauf heute (aus der Mitschrift, Runde 4 und 5)

1. Nach der Lieferzeit fragen rund 90 % der Anrufer; sie wird heute von Hand **geschätzt**.
2. Ein festes Verfahren, wie die Zeit je Ort bestimmt wird, gibt es nicht.

> fluvo ersetzt die Schätzung durch einen vorab eingestellten Wert **je Lieferort/Zone** (Mitschrift Runde 5) und einen eigenen Wert für Abholung je Restaurant (Runde 8). Live-Berechnung nach Auslastung ist laut Briefing V2 (Mitschrift Runde 4).

## Normalablauf

1. Der Mitarbeiter/Inhaber öffnet die Liste der Lieferzonen (Stadtteile/Orte).
2. Zu jeder Zone trägt er die **drei Werte** ein: **Lieferzeit** (aus dem **Liefer-Zeitraster**; **Schrittweite und Obergrenze sind eine Einstellung je Restaurant**, Standard **15 Min bis 2 Std**: 15 · 30 · 45 · 1 Std · 1:15 · 1:30 · 1:45 · **2 Std**), **Liefergebühr** und **Mindestbestellwert** ([ENTSCHIEDEN Sirat 2026-09-18], Mitschrift Runde 13: Mindestbestellwert gilt je Zone; Rasterwerte und Standard-Obergrenze [ENTSCHIEDEN Sirat 2026-09-22], Mitschrift Runde 44; Raster als Inhaber-Einstellung angeglichen [ENTSCHIEDEN Sirat 2026-10-06], Runde 58/60, ADR 0019).
3. Er trägt einen **Abhol-Zeitwert** für das Restaurant ein („Abholung in ca. X Minuten") — aus dem **Abhol-Zeitraster** (Schrittweite/Obergrenze ebenfalls Inhaber-Einstellung, Standard **10 Min bis 60 Min**: 10 · 20 · 30 · 40 · 50 · **60 Min**; [ENTSCHIEDEN Sirat 2026-09-22], Mitschrift Runde 44; Raster als Inhaber-Einstellung Runde 58/60).
4. Das System speichert die Werte.
5. Ab dann nennt die KI/Annahme für eine Adresse in einer Zone deren Lieferzeit, deren Liefergebühr und deren Mindestbestellwert und für Abholung den Abhol-Wert.

## Ausnahmeabläufe

- **1a. Zone ohne vollständige Werte** (zweigt von Schritt 1 ab): Eine Zone hat noch keinen Lieferzeit-Wert, keine Liefergebühr oder keinen Mindestbestellwert.
  - **Fehlende Lieferzeit:** Die KI nennt einen **Standardwert von einer Stunde** („ca. eine Stunde"), und die **Annahme bekommt einen Hinweis**, dass die Zone keinen Lieferzeit-Wert hat (damit sie ihn nachträgt). Kein Übergeben an einen Menschen, keine Ablehnung ([ENTSCHIEDEN Sirat 2026-09-22], Mitschrift Runde 44). Der Standardwert wird **nie still** gesetzt — der Hinweis ist Pflicht.
  - **Fehlende Liefergebühr oder Mindestbestellwert:** Hier gibt es **keinen sinnvollen Standard** — der fehlende Wert muss auffallen; die KI **übergibt an einen Menschen** (FA-03) ([ENTSCHIEDEN Sirat 2026-09-22], Mitschrift Runde 44, bestätigt Runde 48).
  - Endet in: fehlende Lieferzeit → „ca. eine Stunde" genannt + Hinweis an die Annahme; fehlende Gebühr/Mindestbestellwert → Übergabe an einen Menschen (FA-03).
- **1b. Neue Zone hinzufügen / Zone entfernen** (zweigt von Schritt 1 ab): Das Liefergebiet und seine Zonen pflegt **nur der Inhaber** — **nicht** die Annahme ([ENTSCHIEDEN Sirat 2026-09-18, Runde 2]; bestätigt [ENTSCHIEDEN Sirat 2026-09-21], Mitschrift Runde 20 B11). Eine Zone wird als **Liste von Postleitzahlen und/oder Ortsteil-Namen** beschrieben (z. B. „Ortsteil A", PLZ 10115/10117), **nicht** als auf einer Karte gezeichnete Fläche ([ENTSCHIEDEN Sirat 2026-09-22], Mitschrift Runde 28 B18; präzisiert [ENTSCHIEDEN Sirat 2026-10-06], Runde 60 — PLZ **und/oder** Ortsteil). Der Server ordnet eine Adresse über diese Liste **deterministisch** einer Zone zu; **keine PLZ/Ortsteil-Kombination darf zwei Zonen eines Tenants gehören** (sonst „mehrdeutig" → Übergabe, siehe Darf nicht). Radius/gezeichnete Fläche sind **später** (ADR 0019). Endet in: geändertes Liefergebiet; jede neue Zone braucht die drei Werte (sonst 1a) und ihre PLZ-/Ortsteil-Liste.
- **2a. Wert im laufenden Betrieb anpassen** (zweigt von Schritt 2 ab): Ein Wert wird geändert (z. B. bei hoher Auslastung). Die **Annahme** darf im Alltag **nur die Lieferzeit je Zone und den Abhol-Zeitwert** ändern; **Liefergebühr und Mindestbestellwert** ändert **nur der Inhaber** ([ENTSCHIEDEN Sirat 2026-09-21], Mitschrift Runde 20 B11 — präzisiert das Betriebsrecht „Zonen" aus Runde 10/11). **Tagesänderung vs. Dauerwert (Runde 60):** Ändert die **Annahme** die Lieferzeit einer Zone oder den Abhol-Zeitwert, gilt das **nur für den laufenden Geschäftstag** und springt zur **Tagesgrenze** (`tenants.business_day_cutoff`, Standard 04:00) automatisch auf den eingestellten Dauerwert zurück; ändert der **Inhaber**, ist es **dauerhaft**. Solange eine Tagesänderung aktiv ist, zeigt der Annahme-Bildschirm einen **Hinweis** („Zone 1 heute 60 statt 30 Min") und einen **Tipp zum Zurücksetzen**. Ein **bereits laufendes KI-Gespräch bleibt beim Stand vom Gesprächsbeginn**; der neue Wert gilt **ab dem nächsten Anruf** — gleiche Regel wie bei Preisen (FA-12; [ENTSCHIEDEN Sirat 2026-09-22], Mitschrift Runde 44). Endet in: geänderter Wert gespeichert — bei der Annahme **nur für heute**, beim Inhaber dauerhaft —, ab dem nächsten Anruf wirksam.

## Darf nicht

- Die KI/Annahme nennt **keine erfundene Zeit, Gebühr oder Mindestbestellwert**, sondern nur die eingestellten Werte der Zone ([FEST 8], Gehirn vs. Hände).
- Der Server prüft den **Mindestbestellwert je Zone**; unterschreitet eine Lieferbestellung ihn, wird sie **nicht** als Lieferung angenommen — der Client/die KI entscheidet das nicht ([FEST 8], Gehirn vs. Hände; Summenprüfung im Kern).
- Eine fehlende **Lieferzeit** darf mit dem **Standardwert „eine Stunde"** belegt werden — aber **nie still**: Die **Annahme bekommt einen Hinweis**, dass die Zone keinen Lieferzeit-Wert hat ([ENTSCHIEDEN Sirat 2026-09-22], Mitschrift Runde 44; nichts verschwindet lautlos).
- Eine fehlende **Liefergebühr oder Mindestbestellwert** wird **nicht** stillschweigend mit einem Standardwert belegt und **nicht** erraten; der fehlende Wert muss auffallen, die KI übergibt an einen Menschen (FA-03) ([ENTSCHIEDEN Sirat 2026-09-22], Mitschrift Runde 44, bestätigt Runde 48).
- Die Zonenwerte gelten **je Restaurant**; Restaurant A sieht oder ändert **nicht** die Werte von B ([FEST 4]).
- Der Bearbeiter ändert **nicht** die Grenzen des Liefergebiets, wenn ihm dafür die Rechte fehlen (Liefergebiet pflegt der Inhaber, [ENTSCHIEDEN Sirat 2026-09-18, Runde 2]).
- Die **Annahme** ändert **keine Liefergebühr und keinen Mindestbestellwert** und legt **keine Zonen** an/entfernt keine — das darf **nur der Inhaber**; die Annahme darf **nur** die **Lieferzeit je Zone und den Abhol-Zeitwert** ändern ([ENTSCHIEDEN Sirat 2026-09-21], Mitschrift Runde 20 B11; bestätigt Runde 27 B11).
- Die **KI/Annahme rät die Zone einer Adresse nicht**; die Zuordnung Adresse → Zone macht der **Server deterministisch** über die PLZ-/Ortsteil-Liste der Zonen. Der Geocoder (Q6) dient **nur** der Existenzprüfung/Ortsteil-Ergänzung, **nicht** der Zone-Entscheidung. Passt eine Adresse auf **keine oder mehrere** Zonen, wird **nichts erfunden** — die KI übergibt an einen Menschen (FA-03), die **Annahme wählt** selbst (FA-05) ([ENTSCHIEDEN Sirat 2026-09-22 / 2026-10-06], Mitschrift Runde 28 B18 / Runde 60; [FEST 8], Gehirn vs. Hände).

## Regeln und Zahlen

| Regel / Anforderung | Stufe | Quelle |
|---|---|---|
| Jede Zone trägt **drei Werte**: Lieferzeit, Liefergebühr, Mindestbestellwert (je Restaurant/Lieferservice unterschiedlich) | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift Runde 13 |
| Lieferzeit je Zone, vorab eingestellt; die KI nennt diesen Wert | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift Runde 5 |
| Zonen = Stadtteile bzw. andere Orte mit unterschiedlicher Dauer | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift Runde 6 |
| Eigener Abhol-Zeitwert je Restaurant („Abholung in ca. X Minuten") | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift Runde 8 |
| Liefergebiet, Mindestbestellwert, Liefergebühr pflegt der Inhaber selbst | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift Runde 2 |
| Die Annahme hat Inhaber-**Betriebsrechte**, **nicht** die Geld-Bestätigung — die bleibt beim Inhaber | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift Runde 10/11 |
| Bei den Zonen darf die Annahme **nur die Lieferzeit je Zone und den Abhol-Zeitwert** ändern; **Liefergebühr, Mindestbestellwert und Zonen anlegen/entfernen: nur der Inhaber** (präzisiert das Betriebsrecht „Zonen") | [ENTSCHIEDEN Sirat 2026-09-21] | Mitschrift Runde 20 (B11) |
| Liefergebühr kann je Ort/Zone unterschiedlich sein; wird beim Onboarding aufgenommen (FA-20) | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift Runde 10 |
| Mindestbestellwert gilt **je Zone** und ist je Restaurant unterschiedlich | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift Runde 13 |
| Der Mindestbestellwert bezieht sich auf den **Warenwert** (Summe der Artikel), **ohne** Liefergebühr — die Gebühr wird zum Vergleich nicht mitgezählt | [ENTSCHIEDEN Sirat 2026-09-21] | Mitschrift Runde 23 (B17), bestätigt Runde 27 |
| Eine Zone wird als **Liste von PLZ und/oder Ortsteil-Namen** beschrieben (nicht als gezeichnete Fläche); der **Server ordnet** eine Adresse **deterministisch** über PLZ + Ortsteil zu; die KI rät die Zone **nie**. Keine PLZ/Ortsteil-Kombination gehört zwei Zonen eines Tenants (sonst „mehrdeutig" → Übergabe) | [ENTSCHIEDEN Sirat 2026-09-22 / 2026-10-06] | Mitschrift Runde 28 (B18) / Runde 60 |
| Der **Geocoder** (Q6) dient **nur** der Existenzprüfung der Adresse / der **Ergänzung des Ortsteils**, **nicht** der Zone-Entscheidung — er blockiert AP-020 nicht. Keine/mehrere Zonen → KI übergibt (FA-03), Annahme wählt (FA-05) | [ENTSCHIEDEN Sirat 2026-10-06] | Mitschrift Runde 60 |
| Die **Annahme**-Änderung von Lieferzeit/Abhol-Zeitwert gilt **nur für den laufenden Geschäftstag** und springt zur Tagesgrenze (`business_day_cutoff`, Std. 04:00) auf den Dauerwert zurück; die **Inhaber**-Änderung ist **dauerhaft**. Aktive Tagesänderung = sichtbarer Hinweis + Rücksetz-Tipp | [ENTSCHIEDEN Sirat 2026-10-06] | Mitschrift Runde 60 |
| **Zeitraster** (Schrittweite/Obergrenze) ist je Lieferung/Abholung eine **Einstellung je Restaurant, nur vom Inhaber** (Standard Lieferung 15 Min bis 2 Std, Abholung 10 Min bis 60 Min) — nicht fest verdrahtet | [ENTSCHIEDEN Sirat 2026-10-06] | Mitschrift Runde 58/60, ADR 0019 |
| Eine Adresse **außerhalb aller Zonen** wird regulär **nicht** als Lieferung angenommen; über eine **Ausnahme** (dorthin trotzdem liefern) entscheidet die **Annahme** von Hand — die KI sagt ab und eskaliert (FA-01 Ausnahme 7a, FA-03 Grund 8, FA-05). Dabei gibt die Annahme die **Liefergebühr von Hand** ein und wählt die **Lieferzeit aus dem 15-Minuten-Raster** (FA-05); dieselbe Regel **gilt auch bei einer Adressänderung** (FA-11) | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift Runde 33, Werte Runde 39, Adressänderung Runde 40 |
| **Lieferzeit je Zone** wird auf dem **Liefer-Zeitraster** (Standard 15 · 30 · 45 · 1 Std · 1:15 · 1:30 · 1:45 · **2 Std**), der **Abhol-Zeitwert** auf dem **Abhol-Zeitraster** (Standard 10 · 20 · 30 · 40 · 50 · **60 Min**) gepflegt — Schrittweite/Obergrenze sind je Restaurant durch den Inhaber einstellbar (Runde 58/60); damit passen die Werte mit der Auswahl bei der Handannahme (FA-05) zusammen | [ENTSCHIEDEN Sirat 2026-09-22 / 2026-10-06] | Mitschrift Runde 39 (Raster), Runde 44 (Standard-Obergrenzen), Runde 58/60 (Einstellung) |
| Fehlt einer Zone die **Lieferzeit**, nennt die KI den **Standardwert „eine Stunde"** („ca. eine Stunde") und die **Annahme bekommt einen Hinweis** (nicht still) — keine Ablehnung, keine Übergabe deswegen | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift Runde 44 |
| Fehlt einer Zone **Liefergebühr oder Mindestbestellwert**, gibt es **keinen Standard** — die KI übergibt an einen Menschen (FA-03) | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift Runde 44, bestätigt Runde 48 |
| Bei einer **Vorbestellung** nennt die KI die **gewünschte Uhrzeit** als Zusage, **nicht** die Zonen-Lieferzeit („muss flexibel sein") | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift Runde 44 |
| Öffnungszeiten, Ruhetage, Urlaub müssen gepflegt sein (für Vorbestellung, FA-01) | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift Runde 7 (Nachtrag) |
| Bedienbar auf Tablet/Handy, ohne Schulung | [FEST] | Briefing §1, §9.9; Mitschrift Runde 2 |
| Live-Lieferzeit nach Auslastung (statt fester Wert) | [OFFEN] | V2, Briefing §5.4; Mitschrift Runde 4 |
| Ein geänderter Zeitwert gilt **nicht** für ein laufendes KI-Gespräch — dieses bleibt beim Stand vom Gesprächsbeginn, der neue Wert wirkt **ab dem nächsten Anruf** (wie die Preisregel FA-12) | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift Runde 44 |

## Testszenarien

| Szenario | Eingabe / Setup | Erwartetes Ergebnis | Darf nicht | Prüfung |
|---|---|---|---|---|
| FA-17-T1 · Standardfall, zwei Zonen mit je drei Werten | Zone „Testviertel-Nord" 30 Min / 2,50 € / MBW 15,00 €; Zone „Testviertel-Süd" **45 Min** (Rasterwert) / 4,00 € / MBW 25,00 € | KI/Annahme ordnen einer Adresse je Zone die richtige Lieferzeit, Gebühr und den Mindestbestellwert zu; die Lieferzeiten liegen auf dem 15er-Raster | Falsche Zone/Werte genannt; erfundene Werte; rasterfremde Lieferzeit | manuell + automatisch (mit FA-01) |
| FA-17-T2 · Mindestbestellwert je Zone (Grenzfall) | Gleiche Bestellung 20,00 € Warenwert; Adresse in Zone Nord (MBW 15,00 €) vs. Adresse in Zone Süd (MBW 25,00 €) | In Zone Nord annehmbar (über MBW), in Zone Süd **nicht** als Lieferung annehmbar (unter MBW) — der Server prüft je Zone | Bestellung in Zone Süd trotz Unterschreitung annehmen; MBW über Zonen vermischen | automatisch |
| FA-17-T3 · Mindestbestellwert = Warenwert ohne Liefergebühr (Rechenbeispiel) | Zone Nord MBW 15,00 €, Liefergebühr 2,50 €; Bestellung mit **Warenwert 14,00 €** (Rechnungssumme mit Gebühr 16,50 €) | Bestellung **unter** MBW (14,00 < 15,00) — obwohl die Rechnungssumme 16,50 € über 15,00 € läge; die Liefergebühr zählt **nicht** mit | Liefergebühr zum MBW-Vergleich addieren; Bestellung fälschlich annehmen | automatisch |
| FA-17-T4 · Abholzeit setzen | Abhol-Wert „ca. 20 Minuten" | KI/Annahme nennen bei Abholung 20 Minuten | Zonen-Lieferzeit statt Abhol-Wert genannt | manuell + automatisch |
| FA-17-T5 · Raster-Obergrenzen (Grenzfall) | Auswahl der Lieferzeit bis **2 Std** (15er-Schritte) und des Abhol-Werts bis **60 Min** (10er-Schritte) | Werte bis zur Obergrenze wählbar; darüber hinaus (z. B. 2:15 Std, 70 Min) und rasterfremde Werte (z. B. 37 Min) sind **nicht** wählbar | Wert über der Obergrenze oder abseits des Rasters annehmen | automatisch |
| FA-17-T6 · Wert anpassen (laufendes Gespräch) | Zone-Nord von 30 auf 45 Min geändert, während ein KI-Gespräch bereits läuft | Das laufende Gespräch bleibt bei 30 Min (Stand vom Gesprächsbeginn); erst der **nächste** Anruf nutzt 45 Min | Laufendes Gespräch auf 45 Min umstellen; alter Wert nach dem nächsten Anruf | automatisch |
| FA-17-T7 · Annahme-Rechte an den Zonenwerten (B11) | Annahme (Betriebsrechte) versucht, Liefergebühr/Mindestbestellwert von Zone-Nord zu ändern und eine Zone anzulegen; ändert außerdem die Lieferzeit von Zone-Nord | Liefergebühr/Mindestbestellwert **nicht** änderbar, Zone **nicht** anlegbar (nur Inhaber); **Lieferzeit ändern gelingt** | Annahme ändert Liefergebühr/Mindestbestellwert oder legt Zonen an | automatisch |
| FA-17-T8 · Zone ohne Lieferzeit (Grenzfall) | Neue Zone „Testdorf" mit Gebühr und Mindestbestellwert, aber **ohne Lieferzeit** | KI nennt „ca. eine Stunde"; die Annahme bekommt einen **Hinweis**, dass die Zone keinen Lieferzeit-Wert hat; keine Ablehnung, keine Übergabe | Standardwert **still** setzen (ohne Hinweis); erfundene konkrete Zeit; Übergabe/Ablehnung nur wegen fehlender Lieferzeit | manuell + automatisch |
| FA-17-T9 · Zone ohne Gebühr/Mindestbestellwert (Grenzfall) | Neue Zone „Testdorf" **ohne Liefergebühr oder Mindestbestellwert** | Kein Standard; die KI übergibt an einen Menschen (FA-03) | Stiller Standardwert; erfundener Wert; Bestellung stillschweigend annehmen | manuell + automatisch |
| FA-17-T10 · Zone-Zuordnung deterministisch über PLZ/Ortsteil-Liste (B18/Runde 60) | Zone „Ortsteil A"/PLZ 10115 (keine Gebühr) und Zone „Ortsteil B"/PLZ 10117 (Gebühr); Anrufer nennt eine strukturierte Adresse mit PLZ 10117 | Server ordnet die Adresse **über die Liste** Zone B zu und nennt deren Werte; KI rät die Zone nicht; der Geocoder entscheidet die Zone **nicht** | KI rät die Zone; Zone per Geocoder statt über die Liste bestimmen | automatisch (mit FA-01) |
| FA-17-T11 · Adresse auf keine Zone → Übergabe (Grenzfall, Runde 60) | Adresse, deren PLZ/Ortsteil **keiner** Zonenliste entspricht | Keine Zone erfunden; KI übergibt an einen Menschen (FA-03), die Annahme wählt (FA-05) | Zone raten; Bestellung stillschweigend annehmen | automatisch (mit FA-01/FA-03) |
| FA-17-T11b · Adresse mehrdeutig (mehrere Zonen) → Übergabe (Grenzfall, Runde 60) | Eine PLZ/Ortsteil-Kombination, die **zwei** Zonen eines Tenants trifft (fehlerhafte Pflege) | Server behandelt den Treffer als **„mehrdeutig"**, ordnet keine Zone zu; KI übergibt (FA-03), Annahme wählt; Pflege-Eindeutigkeit so, dass das normal gar nicht entsteht | Eine der beiden Zonen willkürlich wählen; still annehmen | automatisch |
| FA-17-T12 · Tagesänderung durch die Annahme gilt nur heute (Runde 60) | Annahme stellt Zone-Nord heute von 30 auf 60 Min; Uhr wird hereingereicht, Tagesgrenze 04:00 überschritten | Heute gilt 60 Min, Annahme-Bildschirm zeigt Hinweis „heute 60 statt 30 Min" + Rücksetz-Tipp; **ab der Tagesgrenze** gilt wieder 30 Min **ohne Job** (Überschreibung nur für ihren `business_date`) | Tagesänderung über die Tagesgrenze hinaus halten; Dauerwert überschreiben; Zurücksetzen per Hintergrund-Job | automatisch |
| FA-17-T13 · Inhaber-Änderung ist dauerhaft (Runde 60) | Inhaber stellt Zone-Nord dauerhaft auf 40 Min | 40 Min bleibt auch nach der Tagesgrenze; kein Rücksprung; keine Tagesüberschreibung angelegt | Inhaber-Änderung nur für heute behandeln | automatisch |
| FA-17-T14 · Zeitraster nur vom Inhaber (Runde 58/60) | Inhaber stellt das Liefer-Raster auf Schritt 20 / Obergrenze 90 Min; Annahme versucht dasselbe | Inhaber-Änderung greift (Zonen-Lieferzeit auf 20er-Raster wählbar); Annahme-Versuch **abgelehnt**; Standard wäre 15 Min bis 2 Std | Annahme ändert das Raster; Freitext zulassen | automatisch |
| FA-17-T15 · Zwei-Restaurant-Fall | Restaurant A: Nord 30 Min / MBW 15,00 €; Restaurant B: Nord 60 Min / MBW 20,00 €; A ändert A-Nord (Tagesänderung) | Jede KI nutzt die Werte des eigenen Restaurants; A ändert B nicht und sieht B nicht; A's Tagesüberschreibung wirkt nur bei A | Übergriff auf fremden Tenant; vermischte Werte/Überschreibungen | automatisch |

## Rückverfolgung

- **Prozessschritt:** P? „Stammdatenpflege → Lieferzonen/-zeit einstellen" (K2 noch offen)
- **Zustandsübergänge:** keiner an einer Bestellung — Stammdatenänderung; liefert die Werte für FA-01 (Schritt 8) und FA-05 (Schritt 5).
- **Technische Anwendungsfälle:** TU-? (die drei Zonenwerte je Zone speichern/lesen, Abhol-Wert je Restaurant, **deterministische Zone-Zuordnung** über die PLZ-/Ortsteil-Liste, **Tagesüberschreibung** der Zeitwerte gefiltert auf `business_date` ohne Rücksetz-Job, Mindestbestellwert-Prüfung je Zone im Kern; Zuordnung in K7)
- **Verträge / Events:** vorläufig `delivery_zone.updated`, `pickup_time.updated`, `zone_time_override.set`/`.cleared` (Namen offen, K6); **nutzt kein PostGIS-Polygon** — Zuordnung deterministisch über `delivery_zone_areas` (PLZ/Ortsteil), Geocoder (Q6) nur Existenzprüfung/Ortsteil-Ergänzung; Mindestbestellwert-Prüfung fließt in `create_order` (FA-01/FA-05)
- **Testszenarien:** FA-17-T1 … FA-17-T15 (Tabelle oben; T10/T11/T11b deterministische Zuordnung, T12/T13 Tages- vs. Dauerwert, T14 Zeitraster-Einstellung — Runde 60)
- **Nachbar-Fälle:** FA-01 (KI nennt Lieferzeit/Abholzeit; Adresse außerhalb/mehrdeutig → KI sagt ab/eskaliert, Ausnahme 7a/7b), FA-03 (Ausnahme Liefergebiet → Annahme entscheidet, Grund 8; keine/mehrere Zonen → Annahme wählt), FA-05 (Annahme nennt die Werte, ändert Zeit nur für heute, darf außerhalb der Zonen als Ausnahme anlegen), FA-12 (Speisekarte/Preise, weitere Inhaber-Selbstbedienung), FA-16/FA-18 (Tagesgrenze `business_day_cutoff` für den Rücksprung), FA-20 (Onboarding legt Liefergebiet/Zonen als PLZ/Ortsteil-Liste an)

## Offene Fragen

> **Beantwortet (Runde 44):** Ein **geänderter Zeitwert** gilt **nicht sofort** für ein laufendes KI-Gespräch — dieses bleibt beim Stand vom Gesprächsbeginn, der neue Wert wirkt ab dem nächsten Anruf (wie die Preisregel FA-12).

> **Beantwortet (Runde 44):** Fehlt einer **Zone die Lieferzeit**, nennt die KI „ca. eine Stunde" und die Annahme bekommt einen Hinweis (nicht still) — keine Ablehnung, keine Übergabe. Fehlt Liefergebühr oder Mindestbestellwert, gibt es keinen Standard und die KI übergibt an einen Menschen (FA-03).

> **Beantwortet (Runde 44):** Bei einer **Vorbestellung** nennt die KI die **gewünschte Uhrzeit** als Zusage, nicht die Zonen-Lieferzeit („muss flexibel sein").

> **Beantwortet (Runde 44, bestätigt Runde 48):** Bei fehlender **Liefergebühr oder Mindestbestellwert** übergibt die KI an einen Menschen (FA-03) — der Standardwert „ca. eine Stunde" gilt nur bei fehlender Lieferzeit ([ENTSCHIEDEN Sirat 2026-09-22], Mitschrift Runde 48).

> **Beantwortet (Runde 60, Zone-Zuordnung):** Der Inhaber beschreibt jede Zone als **Liste von PLZ und/oder Ortsteil-Namen**; die Zone wird **deterministisch vom Server** über PLZ + Ortsteil der strukturierten Adresse bestimmt. Keine/mehrere Zonen → Übergabe an einen Menschen (FA-03), Annahme wählt (FA-05) ([ENTSCHIEDEN Sirat 2026-10-06], Mitschrift Runde 60). → K5 `delivery_zone_areas`.

> **Beantwortet (Runde 60, Tagesänderung):** Eine **Annahme**-Änderung von Lieferzeit/Abhol-Zeitwert gilt **nur für den laufenden Geschäftstag** und springt zur Tagesgrenze (`business_day_cutoff`) auf den Dauerwert zurück; die **Inhaber**-Änderung ist dauerhaft ([ENTSCHIEDEN Sirat 2026-10-06], Mitschrift Runde 60). → K5 `zone_time_overrides`.

> **Offen (Q6, präzisiert Runde 60 — blockiert AP-020 nicht):** Welcher **Geocoder** für die **Existenzprüfung** der Adresse / die **Ergänzung des Ortsteils** gewählt wird. Die **Zone-Zuordnung selbst** macht deterministischer Code über die PLZ-/Ortsteil-Liste und braucht den Geocoder **nicht**. → `architect`/Sirat (open-questions.md Q6).

## Nicht Teil dieses Anwendungsfalls

- **Liefergebiet-Grenzen** (Geometrie der Zonen) anlegen/ändern → Inhaber-Selbstbedienung (Rechte-Tabelle Runde 2); Ersteinrichtung im Onboarding FA-20. (Die drei Zonenwerte Lieferzeit, Liefergebühr, Mindestbestellwert sind Teil **dieses** Falls.)
- **Öffnungszeiten, Ruhetage, Urlaub** pflegen → **FA-18** (Voraussetzung für die Vorbestellung, FA-01).
- **Speisekarte und Preise** pflegen → FA-12.
- **Live-Lieferzeit nach Auslastung / Live-ETA** → V2 ([FEST 12], Briefing §5.4).
- **Wahl und Anbindung des Geocoders** (nur Existenzprüfung/Ortsteil-Ergänzung) → K6/K7, hängt an Q6. Die **Zone-Zuordnung** selbst (über die PLZ-/Ortsteil-Liste, deterministisch) ist **Teil dieses Falls**.
- **Radius/gezeichnete Fläche** als weitere Zonen-Beschreibungsart → später (ADR 0019).
