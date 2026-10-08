# Konzept fluvo — Artefakt-Landkarte

Stand: 2026-09-23 · Gepflegt von **Jarvis** und `requirements-engineer` · Aufbau angelehnt an Sirats Advansure-Konzept, erweitert um das, was fluvo zusätzlich braucht (Zustandsmodell, Gesprächsdesign, Datenklassen, Ausfälle).

**Zweck:** Hier steht, *was* gebaut wird — so genau, dass man danach bauen und testen kann. Konzipiert wird zuerst nur der **Piloten-Durchstich**: Anruf → Bestellung → Bon (plus Kassieren am Tresen). Seit 2026-09-23 (ADR [0014](../decisions/0014-vorgehen-durchstich-spur.md)) entstehen die Artefakte **fallweise nebenbei zum Code** statt K1–K11 vollständig vorab: Architekturbild, K5-Ausschnitt und K3 stehen vor dem ersten Kern-Code, K2/K8/K9/K10/K11 bleiben dünn und wachsen mit dem Code. Der **Fahrer-Teil** kommt nach dem ersten Piloten als eigene App (ADR 0008, 2026-09-21); Küche, Website und Abrechnung folgen, wenn sie dran sind.

**Arbeiten:** `/konzept` zeigt den Stand und setzt am nächsten Artefakt an. `/council <Frage>` holt vier Stimmen zu einer offenen Entscheidung. Alles entsteht im Gespräch mit Sirat — nichts wird erfunden. Abgenommen werden in der Durchstich-Spur nur die K1-Durchstich-Fälle, K3 und der K5-Ausschnitt.

**Status:** `leer` → `Entwurf` → `mit Sirat durchgegangen` → `abgenommen` (nur nach Kreuzverhör und Sirats Ja; erstmals erreicht von FA-01 am 2026-09-23)

## Artefakte

Reihenfolge ist Absicht: Jedes baut auf dem vorigen auf.

| ID | Artefakt | Ort | Status | Paket | Entspricht Advansure |
|---|---|---|---|---|---|
| K0 | Architekturbild mit Technologie- und Skalierungsaussage | [modelle/architektur.md](modelle/architektur.md) | Entwurf (2026-09-23, ADR 0014) — aus Briefing §4/§5, aktualisiert um ADR 0008–0013; Gegenlesen `architect` und Durchgang mit Sirat stehen aus | — | Briefing §4/§5 |
| K1 | Fachliche Anwendungsfälle (FA-xx) mit Testszenarien | [anwendungsfaelle/](anwendungsfaelle/) | Entwurf (23 von 23, inkl. FA-24; **FA-01 abgenommen 2026-09-23**) — gegengelesen 2026-09-21, Runden 15–18 eingearbeitet (ADR 0007), Runden 21–30 eingearbeitet (B10–B18, B20, FA-19 neu); Einzeldurchsicht FA-01/FA-06/FA-15/FA-05/FA-11 (Runden 32–41, FA-11: Runde 41 eingearbeitet — geänderter Bon auf Anforderung/Variante B, keine Rückfrage offen zu FA-11); Runde 42 (FA-23 — Annahmestopp: Tagesende = Ladenschluss, im Monitoring FA-22 sichtbar); Runde 43 (FA-16/FA-19 — Wechselgeld-Ausgabe ohne Bestätigung, ein Tablet mit PIN-Wechsel, Inhaber bestätigt auch vom Handy; ändert ADR 0007, Nachtrag folgt); Runde 44 (FA-17/FA-18); Runde 45 (FA-13/FA-14 — KI läuft bei Internetausfall im Laden weiter, Server pausiert die KI-Annahme automatisch bei nicht erreichbarem Gerät; Bon-Nachdruck nach Netz-Rückkehr); Runde 46 (FA-14 — Papier-Betrieb beim Ausfall, kein Nachtrag/Variante B, sofortiges Umsteigen; FA-14 ohne offene Rückfrage durchgegangen); Runde 47 (FA-12 — „gültig ab" = Datum, Artikel ohne Preis wird nicht angelegt); Runde 48 (FA-21/FA-22 — Modul-/Paketänderung wirkt sofort, Sperre = keine neuen Bestellungen, Störungs-Ampel im Minutentakt, Betreiber ohne Bestell-/Nummer-Einsicht; Bestätigungen 44/47 eingearbeitet, Lesart-Markierungen entfernt); Runde 49 (Wechselgeld raus, ADR 0012 — kein Wechselgeld-Start/keine Einstellung/kein Abschluss-Anteil; FA-16/FA-19 nachgezogen; FA-20 Onboarding ohne Wechselgeld-Schritt, Geräte-Registrierung als eigener Schritt); Runde 50 (FA-21 Modul abbuchen: offene Vorgänge zu Ende; FA-22 Gelb ab 80 %); **Runde 51 (Kreuzverhör FA-01 eingearbeitet — Bestellart als Pflichtangabe, Notizfeld, bepreiste Extra-Optionen, strukturierte Adresse, bekannte Lieferorte, Zahlungsmöglichkeit, Großbestellungs-Schwelle, Ausnahmen 7b/9b/13a, Sprachen; FA-24 neu; Nachträge in FA-03/05/06/12/20/22)**; **FA-05 abgenommen (Runde 58, 2026-10-06 — Zeitraster je Restaurant, Quittieren = Zeit wählen, KI-ca.-Zeit, Vorbestellungs-Liste/Hervorhebung, Annahmestopp ohne Begründung, Tresen-Zahlarten-Einstellung; Nachträge in FA-01/FA-06/FA-20, K3/K5; Befund `orders.acknowledged` 3-Wert offen → K5/K6)**; **FA-12/FA-17/FA-18 abgenommen (Runden 59/60/61, 2026-10-06 — FA-12: Entfernen = Archivieren, Allergen-Auskunft nur aus der Karte; FA-17: Tagesänderung der Zeit nur heute, Zone-Zuordnung deterministisch über PLZ/Ortsteil-Liste; FA-18: Fenster über Mitternacht, feste Wochenregel nur Inhaber; Nachträge in FA-01/FA-03/FA-05/FA-20/FA-23, K5; K5-Felder `menu_items.archived_at`/`menu_options.archived_at`, `delivery_zone_areas`, `zone_time_overrides`, `opening_hours` über Mitternacht; Vorbehalte Q17/K8/Q6/Q15)**; **FA-15/FA-16 abgenommen (Runden 62/63, 2026-10-06 — FA-15: Nachtrag bestehender Bestellungen nach Internetausfall ohne stilles Puffern, Gutschein-Einlösung mit Mitarbeiter-ID + Gutschein-Zeile je Mitarbeiter; FA-16: zwei getrennte Schritte — Abschluss je Mitarbeiter nie durch offene Bestellungen gesperrt, Tagesabschluss durch den Inhaber, vergessener Tagesabschluss sperrt den Betrieb nicht; Nachträge in FA-14, K3/K5 — neue Tabelle `business_day_closings`, `orders.collected_late`, `cash_settlements.expected_voucher_cents`/`voucher_count`; Vorbehalt Q2)**; **FA-11 abgenommen (Runde 64, 2026-10-06 — Betragsänderung bei schon gedrucktem Liefer-Bon → nicht wegklickbarer Pflicht-Hinweis „Fahrer-Bon neu drucken?" mit protokollierter Wahl `order.reprint_decision`; Ändern nur `received`+unbezahlt, Storno bis Tagesabschluss; Lesart-Markierungen Runde 40 aufgelöst; Nachträge in FA-06, K3/K5; Vorbehalt Q3). Damit sind alle Durchstich-Fälle für AP-017…AP-023 abgenommen: FA-01, 05, 11, 12, 15, 16, 17, 18** | AP-003 | 2.2 + 2.7.1 |
| K2 | Prozessmodell: Gesamtprozess + Sub-Prozess KI-Gespräch | [modelle/](modelle/) | leer | AP-004 | 2.3 |
| K3 | Zustandsmodell der Bestellung mit Übergangstabelle | [modelle/zustand-bestellung.md](modelle/zustand-bestellung.md) | **abgenommen (2026-10-06, Kreuzverhör Runde 56, Sirat)** — mit zwei ausdrücklichen Vorbehalten (Q3 fiskalisch, FA-01 9b „Rückruf nötig"), die AP-017…AP-022 nicht blockieren. Historie: Gegenlesen `architect`; Q13 (ADR 0015); Rest-Unterpunkte 1–2 + `ended_unpaid` (Runde 53); Tagesabschluss blockiert (Runde 55, Q31); Durchgang Runden 52–55; Kreuzverhör Runde 56 (Fälligkeit, nicht zustellbar, Pflichtgrund-Kategorie, Bestellartwechsel, Missbrauch-Zählung, Storno-Grenze); **Nachtrag Runde 63 (Begriff „Tagesabschluss" = Schritt b des Inhabers; Mitarbeiter-Abschluss nie gesperrt; vergessener Tagesabschluss sperrt den Betrieb nicht; K3-T22/T23/T24)** · **Code-Realisierung AP-022 (2026-10-08):** `canTransition`, `advanceOrder`/`cancelOrder`, T1–T7/T13/T14/T16–T19 als Tests; T8–T12/T15/T20–T25 offen (AP-023/AP-024/spätere Scheibe) | AP-005 | — (neu) |
| K4 | Gesprächsdesign der KI: Fluss, Function Calls, Eskalation, Verbote, Testanrufe | [gespraech/](gespraech/) | leer | AP-006 | — (neu) |
| K5 | Datenmodell (ER) + Datenwörterbuch mit DSGVO/GoBD-Klasse | [modelle/er-durchstich.md](modelle/er-durchstich.md), [vertraege/datenwoerterbuch.md](vertraege/datenwoerterbuch.md) | **abgenommen (2026-10-06, Kreuzverhör Runde 57, Sirat)** — mit **vier Vorbehalten** (S1 brutto+`tax_cents`, Q2 `collected_*`/TSE, A1–A6 Löschfristen, A4 Gesundheitsdaten im Notizfeld), die AP-017 **nicht** blockieren. Historie: Gegenlesen `database-reviewer` + `compliance-guard`; Datenklassen (ADR 0016); Runde 54 (Options-/Varianten-Modell + `menu_option_variant_prices`, `price_valid_from` entfällt); Runde 55 (variantenlose Artikel, `base_price_cents` entfällt); Durchgang mit Sirat (Runden 54–55); **Kreuzverhör Runde 57 eingearbeitet (Fassungen/`revision`, Geschäftstag + Tagesgrenze, `tenant_end_reasons`, Grund-Freitext, Name bei Mitnehmen nullable; Leitlinie „anpassbar je Restaurant", ADR 0019); `orders.status` ist kein Platzhalter mehr (K3-Literal-Union)**; **Nachtrag Runde 62/63 (neue Tabelle `business_day_closings`; `orders.collected_late`; `cash_settlements.expected_voucher_cents`/`voucher_count`)** · **Code-Realisierung AP-022 (2026-10-08):** `orders` veränderlich nur über Spaltenliste (`status`), `end_reason_note` + `business_day_closings` realisiert (nur lesen), FK `order_events→orders` NOT VALID, `tenant_end_reasons` noch nicht gebaut (ADR 0021) | AP-007 | — (neu) |
| K6 | Verträge: Kern-Befehle, Ereignis-Katalog, API, Webhooks | [vertraege/](vertraege/) | leer | AP-008 | 2.4 (verbindlicher) |
| K7 | Technische Anwendungsfälle (TU-xx) mit Testszenarien | [anwendungsfaelle/](anwendungsfaelle/) | leer | AP-009 | 2.4 + 2.7.2 |
| K8 | Nicht-funktionale Anforderungen mit Zahlen | [vertraege/nfa.md](vertraege/) | leer | AP-010 | — (neu) |
| K9 | Kontext- und Datenfluss, Ausfall-Tabelle, Rollen und Rechte | [modelle/](modelle/), [vertraege/](vertraege/) | leer | AP-011 | 2.5 |
| K10 | Oberflächen: Wireframes Annahme · Fahrer · Admin, Bon-Layout | [oberflaechen/](oberflaechen/) | leer | AP-012 | — (neu) |
| K11 | Pilot-Erfolgskriterien und MVP-Schnitt | [pilot.md](.) | leer | AP-013 | 1.3 + 3.2 |

Bereits vorhanden und **nicht** neu zu schreiben: Problem, Lösung, Zielgruppe, feste Entscheidungen, Tech-Stack → [../briefing.md](../briefing.md). Das Architekturbild fasst K0 als Durchstich-Entwurf aus Briefing §4/§5 zusammen. Offene Entscheidungen → [../open-questions.md](../open-questions.md).

Parallel, außerhalb dieses Ordners: die zwei Risikotests AP-001 (Rufumleitung) und AP-002 (Drucker). Ihr Ergebnis verändert K1, K4 und K9 — nicht aufschieben.

Rechtliches vor dem **Pilot** (nicht vor dem ersten Code): AVV, Verarbeitungsverzeichnis, DSFA, Löschkonzept mit Fristen. K5 und K9 liefern dafür die Grundlage.

## Vorschlag: fachliche Anwendungsfälle für den Piloten

Stand nach dem Gespräch mit Sirat vom 2026-09-18 (Mitschrift: [anwendungsfaelle/_gespraechsnotizen-K1.md](anwendungsfaelle/_gespraechsnotizen-K1.md)). Schnitt von Sirat am 2026-09-18 bestätigt.

Drei **Bestellarten**: Lieferung · Abholung nach Anruf · Mitnehmen (Kunde kommt ohne Anruf). „Hier essen" (Gastraum) ist für den Piloten **gestrichen** und läuft über die **bestehende Kasse** des Piloten ([ENTSCHIEDEN Sirat 2026-09-22], Mitschrift Runde 37 — ändert den Schnitt vom 2026-09-18). Kein Küchendisplay im Schnitt; ein Bon je Bestellung — bei **Lieferung zwei Exemplare** (eines bleibt an der Annahme, eines geht mit dem Fahrer zum Kunden; ADR 0008).

| ID | Titel | Akteur | Status |
|---|---|---|---|
| FA-01 | KI nimmt Anruf an und Bestellung auf (Lieferung, Abholung, Vorbestellung) | Anrufer, KI-Assistent | **abgenommen** (Sirat, 2026-09-23) — erster abgenommener Fall; Kreuzverhör Runde 51 |
| FA-02 | Stammkunde ruft an | Anrufer, KI-Assistent | Entwurf — abhängig von AP-001/Q1 bzw. Q4, nach dem Test nachziehen |
| FA-03 | KI übergibt an einen Menschen (Eskalation, auch Änderungs-/Stornowunsch) | Anrufer, KI-Assistent, Annahme | Entwurf — abhängig von AP-001/Q1 bzw. Q4, nach dem Test nachziehen |
| FA-04 | Anrufer bricht vor der Bestätigung ab | Anrufer | Entwurf — abhängig von AP-001/Q1 bzw. Q4, nach dem Test nachziehen |
| FA-05 | Bestellung von Hand annehmen (alle drei Bestellarten) | Annahme | **abgenommen** (Sirat, 2026-10-06) — Kreuzverhör Runde 58 |
| FA-06 | Bon wird gedruckt — und was passiert, wenn nicht (mit/ohne Fahrer-QR) | Annahme, Koch | mit Sirat durchgegangen 2026-09-22 |
| FA-07 | Bestellung durch die Küche führen (ohne Küchendisplay: über die Annahme) | Annahme, Koch | entfällt im Piloten (keine Küchen-Status, Sirat 2026-09-18) — ID reserviert |
| FA-08 | Fahrer scannt, liefert aus und kassiert (mehrere je Tour, Scan lösen) | Fahrer | Entwurf — **zurückgestellt** (Fahrer-Teil nach dem ersten Piloten, ADR 0008) |
| FA-09 | Kunde nicht angetroffen / Adresse falsch | Fahrer, Annahme | Entwurf — **zurückgestellt** (ADR 0008) |
| FA-10 | Kassensturz des Fahrers am Schichtende | Fahrer, Inhaber | Entwurf — **zurückgestellt** (ADR 0008) |
| FA-11 | Bestellung ändern oder stornieren | Annahme, Inhaber | **abgenommen** (Sirat, 2026-10-06) — Kreuzverhör Runde 64 (Pflicht-Hinweis bei Betragsänderung gedruckter Liefer-Bon; Ändern nur `received`+unbezahlt; Storno bis Tagesabschluss); Vorbehalt Q3 |
| FA-12 | Speisekarte und Preise pflegen (Entfernen = Archivieren, „momentan aus", Allergene mit Warnung) | Inhaber, Annahme | **abgenommen** (Sirat, 2026-10-06) — Kreuzverhör Runde 59 |
| FA-13 | KI-Annahme ein- und ausschalten (Overflow) | Inhaber, Annahme | mit Sirat durchgegangen 2026-09-22; **Nachtrag Runde 65 (2026-10-06): Klingeldauer/KI-Modus einstellbar (Tastencode-Weg im Piloten, Anbieter als Onboarding-Angabe)** |
| FA-14 | Internet fällt im Laden aus | Annahme | mit Sirat durchgegangen 2026-09-22 |
| FA-15 | Bestellung wird abgeholt bzw. vor Ort übergeben und bezahlt | Annahme, Kunde | **abgenommen** (Sirat, 2026-10-06) — Kreuzverhör Runde 62 (Nachtrag nach Ausfall, Gutschein-Zeile je Mitarbeiter); Vorbehalt Q2 |
| FA-16 | Abschluss je Mitarbeiter und Tagesabschluss | Annahme, Inhaber | **abgenommen** (Sirat, 2026-10-06) — Kreuzverhör Runde 63 (zwei Schritte: Mitarbeiter-Abschluss nie gesperrt, Tagesabschluss durch Inhaber); Vorbehalt Q2 |
| FA-17 | Lieferzonen mit Lieferzeit einstellen | Inhaber, Annahme | **abgenommen** (Sirat, 2026-10-06) — Kreuzverhör Runde 60 |
| FA-18 | Öffnungszeiten, Ruhetage und Urlaub pflegen | Inhaber, Annahme | **abgenommen** (Sirat, 2026-10-06) — Kreuzverhör Runde 61 |
| FA-19 | Schicht beginnen (Annahme-Person meldet sich am Tablet an) | Annahme | mit Sirat durchgegangen 2026-09-22 |
| FA-20 | Restaurant aufnehmen (Onboarding) | Betreiber | mit Sirat durchgegangen 2026-09-22 (Reihenfolge zu bestätigen) |
| FA-21 | Module und Paket eines Restaurants schalten | Betreiber | mit Sirat durchgegangen 2026-09-22 |
| FA-22 | Gesundheitszustand der Restaurants überwachen (ohne Einsicht in Bestellungen) | Betreiber | mit Sirat durchgegangen 2026-09-22 |
| FA-23 | Annahmestopp („keine Lieferung mehr" / „gar nichts mehr") | Annahme, Inhaber | mit Sirat durchgegangen 2026-09-22 |
| FA-24 | Bekannte Lieferorte pflegen und nutzen | Inhaber, Annahme, KI-Assistent | Entwurf (aus Kreuzverhör FA-01, Runde 51) — mit Sirat noch nicht einzeln durchgegangen |

## Rückverfolgung

Füllt sich mit den Artefakten. Jede Zeile muss am Ende lückenlos sein — eine leere Zelle ist ein Befund.

| FA | Prozessschritt | Zustandsübergänge | TU | Verträge / Events | Testszenarien |
|---|---|---|---|---|---|
| | | | | | |
