# AP-039 · Prototyp: Annahme · Bestellung von Hand

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-18 · **Zuletzt geändert:** 2026-10-18
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** K10
- **Entsteht Code?** nein (Prototyp)
- **Phase:** —
- **Rang:** 4.19 — Notwendigkeit: zweite Seite der Annahme; ohne sie kein Telefon- und Tresen-Ablauf von Hand
- **Epic:** AP-038
- **In Arbeit seit:** 2026-10-18 · **Fertig am:** 2026-10-18

## Ziel

> Als Aushilfe am Tresen will ich eine Bestellung von Hand so schnell aufnehmen, wie der Kunde spricht, damit ich nebenbei telefonieren und kassieren kann.

Prototyp-Seite `prototyp/annahme-bestellung/` aus dem Design-System „Fokus“: Bestellart wählen, Artikel per Nummer oder Name suchen, Größe und Extras, Positionsnotiz, Kunde mit Straßenvorschlägen, Liefergebiet, Summe vom Server (im Prototyp vorgerechnet), anlegen.

## Einordnung

- **Berührt:** FA-05 (abgenommen), FA-17 (Zonen), AP-032 (Artikelnummer, Positionsnotiz), AP-034 (Straßenvorschläge), ADR 0010 (von Hand = direkt quittiert, Bon sofort) · Schemas `create-order.ts`, `menu.ts`, `delivery-address.ts`, `street.ts`, `delivery-zone.ts`
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Stammkunde (FA-02, noch Entwurf), Vorbestellung mit Wunschzeit (Backend speichert keine Zeit), Produktionscode

## Abnahmekriterien

- [x] Alle drei Bestellarten; Pflichtangaben je Art wie in FA-05 (mit Sirats Änderungen 18.10., FA-05 nachgezogen)
- [x] Zustände: leer, Suche mit Treffern, Artikel momentan aus, außerhalb des Liefergebiets, unter Mindestbestellwert, geschlossen, vom Server abgelehnt, offline, angelegt (dazu Annahmestopp, Großbestellung)
- [x] Fehlende Bausteine (z. B. Suchfeld mit Nummern-Treffern, Warenkorb, Adressfeld, Mengenwahl) im Design-System ergänzt (Repo `bausteine.css` und Artifact, 18.10.)
- [x] Prüfungen wie in AP-038 (a11y-architect erledigt, Befunde behoben; UX-Analyse, Punkte 1–4 umgesetzt); Sirat hat die Seite bestätigt (Schlussabnahme 2026-10-18)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + `fluvo-design-system` | Entwurf |
| 2 | `a11y-architect` | Barrierefreiheit |

## Braucht von Sirat

- Start-Ansage und Durchsicht.

## Ergebnis

Prototyp-Seiten in `prototyp/annahme-bestellung/`, von Sirat am 2026-10-18 bestätigt (Seite 1 „Artikel", Seite 2 „Kunde und Adresse", Positionsblatt, Gesamtpreis, Abholung, gemerkte Kunden, Rufnummer ohne Vorwahl). Entscheidungen Sirat 2026-10-18:

- **Keine harten Pflichtfelder:** leere Felder (Rufnummer, Name, Straße, Hausnummer, Ort, „Adresse merken?") sperren nicht; der erste Tipp auf „Anlegen" nennt sie („Leer: …", orange), der Knopf heißt „Trotzdem anlegen", der zweite Tipp legt an. Hart bleiben nur Nicht-Felder: kein Artikel, Artikel inzwischen aus, außerhalb, unter Mindestwert, offline.
- **Rufnummer** steht oben im Bestellzettel (jederzeit erfassbar), Pflicht aber weich. Tastatur bleibt beim Aufnehmen offen, schließt nur über „Weiter" oder freie Fläche (kompakte Ansicht). „Adresse merken?" nicht gefragt = **Nein** (kein Kundeneintrag, Weg B).
- **Themen-Umschalter** (Auto · Hell · Dunkel) gehört in die Einstellungen, nicht in den Kopf jeder Seite. Mehrere offene Eingaben als Umschalter; Eingangs-Leiste unten für KI-Bestellungen mit „Quittieren"/„Abbrechen".
- **Ort statt PLZ:** „Ort" als Auswahlliste der festen Orte/Ortsteile des Liefergebiets, dazu „Anderer Ort (nicht im Liefergebiet)" mit Freitext. Jeder Ort ist ein Gebiet einer Zone (`delivery_zone_areas`: PLZ + Ortsteil) und gibt die PLZ unsichtbar an `createOrder` — kein Schema-Umbau. Lücke: Gebiet nur mit PLZ braucht einen gepflegten Ortsnamen (FA-17). Straße mit Vorschlägen (`findStreetSuggestions`), Liefergebiet live, Lieferzeit-Raster mit Zonenwert vorausgewählt. Im Prototyp erfundene Orte, keine echten Ortsnamen im Repo.
- **Position bearbeiten (Seitenblatt):** Größe (umstellbar), Extras mit Aufpreis der Größe, Menge als **Stückliste** (jedes Stück einzeln, „Alle gleich ändern", „+ Noch ein Stück", × je Stück; gleiche Stücke werden beim „Fertig" zusammengefasst), Positionsnotiz (≤ 140), Zeilenpreis; Änderungen sofort. Extras als Auswahlliste „+ Extra hinzufügen" je Gericht (Getränke ohne); „doppelt Zwiebeln" wäre ein eigenes Extra. **„− Zutat weglassen"** aus den Zutaten; weggelassene Zutat mit gleichnamigem Extra gleicht hinzugefügte Extras aus (Annahme, offen bei Sirat: nur Weglassen macht nicht billiger). Pizza halb/halb als Positionsnotiz. Backend-gedeckt: `variant_id`, `option_ids` ≤ 10 ohne Doppelte, `quantity`, `note`.
- **Gesamtpreis:** nur der Gesamtpreis ist von Hand änderbar, kein Preis je Position. Die fette Summenzeile ist selbst der Knopf (Stift-Symbol, Vorleser-Name „Summe …, Gesamtpreis ändern", 44 px) → Blatt mit Kartenpreis (Warenwert + Liefergebühr), neuem Endbetrag, Grund aus Liste (Reklamation, Stammkunde, Aktion, Fehler auf der Karte, Sonstiges mit Freitext); ohne gültigen Betrag/Grund kein Übernehmen (Hinweis statt stiller Sperre); „Kartenpreis wiederherstellen". Zettel/Handy-Leiste/Bestätigung zeigen „Gesamtpreis geändert (Grund), statt <Kartenpreis>", nicht nur farbig. Positionen bleiben zum Kartenpreis, Mindestbestellwert zählt den Warenwert. Offen bei Sirat: wer darf (jede Annahme oder nur Inhaber), Obergrenze, Gründe-Liste.
- **Knöpfe:** „Anlegen · Bon drucken"/„Weiter" und „Abbrechen" auf Tablet quer nebeneinander (2 : 1) in 52 px statt übereinander 64 px, damit Positionen sichtbar bleiben — **Abweichung von „Fokus"** (64 px), Regel im Design-System angepasst. Tablet hoch und Handy unverändert.
- **Abholung / Mitnehmen (FA-05 1a):** Schritt 2 „Kunde" wie Abholung — Name weich (Aufruf über Bestellnummer, FA-05 Runde 57), „Fertig in"/Abholzeit aus dem Abhol-Raster (10–60 Min, Abhol-Zeitwert vorausgewählt, nur für diese Bestellung), Notiz für die Küche; **kein „Kunde merken?"** (Kundeneinträge nur über „Adresse merken?" bei Lieferung). **fluvo kassiert vorerst nichts** (Hinweis „Bezahlt wird an der Kasse des Restaurants. fluvo kassiert nicht."): die zuerst gebaute Kassieren-Seite ist entfernt, Abholung/Mitnehmen enden über „Abgeholt"/„Übergeben" (`handed_over` ohne Geld) → **ADR 0033** (angenommen); Tresen-Kassierung/Schicht ruhen, Tagesabschluss ohne Geld, Gutschein entfällt. Übersicht und `prototyp/index.html` angeglichen. Stilllegen im Code: AP-040.
- **Gemerkte Kunden über die Rufnummer:** ab 3 Ziffern Liste gemerkter Kunden (Nummer, Name, Adresse; Treffer irgendwo in der Nummer, „030…" = „+49 30…"); Antippen (oder Pfeil + Enter) füllt Rufnummer, Name, bei Lieferung Adresse, Lieferzeit neu vorausgewählt; „Bekannter Kunde: … übernommen". „Adresse merken?" steht danach auf Ja, umstellbar. Zieht einen Teil von FA-02 (Entwurf) in dieses Paket.
- **Rufnummer ohne Vorwahl:** Rufnummern erscheinen und werden eingegeben ohne die Ortsvorwahl des Restaurants („23125 017" statt „+49 30 23125 017"); andere Vorwahlen/Handynummern mit führender 0; mit Vorwahl getippt findet die Suche trotzdem.
- **Zustände gebaut und geprüft (1280/390 px, hell/dunkel, Blatt offen/zu):** leer, Suche mit Treffern, Artikel momentan aus, außerhalb, unter Mindestwert, vom Server abgelehnt, offline, angelegt; geschlossen (FA-18, Anlegen gesperrt); Annahmestopp (FA-23/FA-05 1d: „gar nichts mehr"/„keine Lieferung mehr", keine Sperre — Hinweis-Blatt „wird protokolliert", „Trotzdem anlegen"/„Nicht anlegen"; „keine Lieferung mehr" ist wie „gar nichts mehr" übersteuerbar — Annahme); Großbestellung (FA-05, nur Hinweis, sperrt nicht); Gesamtpreis geändert.

**Abschluss:** Barrierefreiheit geprüft (`a11y-architect`): 1 Blocker, 3 Muss, 4 Sollte — behoben (Seitenblatt als echter Dialog `role=dialog`/`aria-modal`/Hintergrund `inert`, Fokus hinein/zurück, offene Eingaben als Umschalter statt Reiter, Straßen-Hinweis am Feld, Zonen-Ansage nicht doppelt, Pfeil ohne Bewegung bei „weniger Bewegung"). Bewusst nicht geändert: Tab-Reihenfolge Rufnummer nach dem linken Formular (im Produkt prüfen). Offen: Durchgang von Hand mit Screenreader und 200 % Zoom. Bausteine `kandidaten.css` → `design-system/bausteine.css` aufgelöst, Kontrastprüfung um 6 Farbpaare erweitert (grün beide Themen); Artifact „fluvo Fokus" Version 3 (neue Bausteine TimePick, ItemSearch, Ticket, Field, PositionSheet, IncomingBar, Confirmation; angepasst NowBar, OrderRow, Lane, Sheet, Button, Segmented, Markenbuch, Referenz-Screen). **FA-05** nachgezogen, offene Produktregeln als **Q62**.

**UX-Analyse** ([ux-analyse-2026-10-18.md](../konzept/oberflaechen/ux-analyse-2026-10-18.md)): Punkte 1–4 umgesetzt („← Übersicht" mit erhaltenen offenen Eingaben, Zurück-Geste schließt zuerst ein Blatt; Handy: „Anlegen · Summe" und „← Artikel" in der unteren Leiste, Rufnummer als erstes Feld, Kopf in einer Zeile, KI-Leiste kompakt). Punkte 5–8 offen für AP-038/später.

**Lücken im Backend** (im Prototyp mit „Backend fehlt" markiert):

- gewählte Liefer-/Abholzeit (`confirmed_minutes`) und Raster-Einstellung je Restaurant;
- „Adresse merken?"/Kundeneintrag mit Nachweis (ADR 0007) und Suche nach Rufnummer je Tenant (nur Kunden mit Ja, Weg B; Rufnummer ist Personendatum — nicht in URL/Log);
- Ortsvorwahl als Einstellung je Restaurant; Server ergänzt sie und speichert die volle Nummer (heute `contact_phone` freier Text, keine Normalisierung);
- „trotzdem ohne" Name/Adresse (Schema optional, Bon/Fahrer mit Lücken), Ausnahmen „trotzdem liefern" (Q48) und „unter Mindestbestellwert"; ohne Ort fehlen Zone/Gebühr/Lieferzeit; Name bei Lieferung und Abholung heute Pflicht (`name_required`), FA-05 ändert sich;
- Preis je Gericht: Zutatenliste je Gericht (heute nur Allergene) und Ausgleichsregel (`price.ts`/`order-pricing.ts`, FA-12); Preis-Ausnahme auf Bestellebene mit Grund/Rolle/Event-Log (GoBD/Kasse, auf Bon und TSE-Beleg) — gerechnet im Kern, berührt **[FEST 5]**, mit `architect`;
- Öffnungszeit: `createOrder` prüft sie heute nur bei Lieferung (`resolveDeliveryTerms` → `closed`), Abholung/Mitnehmen gehen durch;
- Annahmestopp und protokolliertes Übersteuern; `large_order_threshold` je Restaurant (K5 vorgesehen, nicht gebaut);
- Vorab-Prüfung Liefergebiet/Summe vor dem Anlegen; HTTP-Routen für Artikel- und Straßensuche; Speisekarten-Leseweg mit Kategorien und Größen (Q37).
