# Offene Fragen [OFFEN]

Stand: 2026-10-30 (nach AP-070 D1b, D2 und E-b1: Q62 Gesamtpreis beantwortet mit ADR 0046; Q10, Q48, Q52, Q57, Q76 ergänzt; Q78 neu) · Gepflegt vom Agenten `doc-updater`.

Regel: **Nicht raten.** So bauen, dass beide Antworten möglich bleiben, und Sirat fragen.

**Vollständig beantwortete Fragen** (✅ / erledigt / geschlossen) stehen in [open-questions-erledigt.md](open-questions-erledigt.md) — mit Datum und ADR-Verweis, nicht gelöscht. Hier bleiben nur die **offenen** und **teilweise beantworteten** Fragen. Die Nummern Qn bleiben unverändert; neue Fragen bekommen die nächste freie Nummer.

Die Fragen Q1–Q8 stammen aus der Analyse des Briefings vom 2026-09-18 und sind noch nicht mit Sirat durchgesprochen.

---

### Q1 · Rufumleitung: Kommt die Nummer des Anrufers an? (teilweise beantwortet)
**Warum wichtig:** Der Overflow-Modus nutzt „Rufumleitung bei Nichtmelden". Je nach Netzbetreiber wird dabei die Nummer des Restaurants statt der des Anrufers übermittelt — dann funktioniert die Stammkunden-Erkennung per Rufnummer nicht. Außerdem hört der Kunde erst 15–20 Sekunden Klingeln.
**Klären durch:** Test mit dem echten Anschluss des Piloten (Roadmap R1).
**Beide Wege offen halten:** `get_customer_by_phone` muss mit „keine Nummer" umgehen können. Alternative wäre Portierung der Nummer bzw. SIP-Anbindung.
**Teilweise beantwortet (Pilot-Termin 2026-09-25, nachgetragen 2026-10-06, Runde 65):** Durchgeführt mit **Plan B** (Umleitung bei Nichtmelden auf ein eigenes **Handy**, nicht auf die Plattform-Testnummer). Ergebnis: Die **Nummer des Anrufers kam vollständig an** — **aber nur mit Handy geprüft**; die Umleitung griff nach **ca. 5 Sekunden**. **Noch offen (→ AP-001 Stufe 2, zu Hause, ohne erneuten Pilot-Termin):** ob die **Voice-Plattform selbst** die Anrufernummer (`from_number`) genauso anzeigt; außerdem **nicht berichtet/offen:** kürzeste einstellbare Zeit, Besetzt-Umleitung, gleichzeitige Anrufe, der Alltag des Umschaltens (Testprotokoll D5) und **Telefonanbieter/Anschlussart** des Piloten. Details im Testprotokoll AP-001, Abschnitt „Ergebnis Termin 2026-09-25". Die Einstellbarkeit der Klingeldauer/des KI-Modus über Tastencodes ist in **FA-13** (Runde 65) ausgearbeitet, der Anbieter als Onboarding-Angabe in **FA-20**.
**Wer:** Sirat + Netzbetreiber des Piloten; Rest über AP-001 Stufe 2.

**Ergänzung 2026-10-12 (Durchgang K0, Angabe Sirat):** Beim Test am Pilot-Anschluss **kommt die Nummer des Anrufers an**. Damit ist der Kernpunkt beantwortet (Stammkunden-Erkennung am Telefon möglich). Offen bleiben Klingeldauer bis zur KI, Verhalten bei „besetzt“ und Netzbetreiber/Anschlussart → AP-001 bleibt offen für diese Reste.


### Q2 · TSE bei Internetausfall und Signaturzeitpunkt
**Warum wichtig:** Küche und Bon sollen offline laufen, die Cloud-TSE braucht Internet. Offen: Ausfallregeln (Dokumentation, Hinweis auf dem Bon, Nachsignatur) und wann signiert wird — bei Bestellung oder bei Zahlung (bei Barzahlung an der Tür liegen beide auseinander). Ebenso: Online-Zahlungen, Trinkgeld.
**Beide Wege offen halten:** `fiscal_transactions` mit Status `pending / signed / failed_outage`, verknüpft mit einem Event statt mit einem festen Bestellstatus.
**Wer:** Steuerberaterin.

**Ergänzung 2026-09-21 (ADR 0008):** Im ersten Piloten erfasst fluvo bei **Lieferungen** die Bestellung samt Summe, aber **nicht die Barzahlung an der Tür** (Fahrer-Teil kommt später; zwei Bons, Bargeld auf Papier wie heute). Frage an die Steuerberaterin, **vor Pilotstart**: Ist das zulässig? Muss die Barzahlung einer Lieferung im System erfasst werden — und wenn ja, genügt ein Nachtrag bei Rückkehr des Fahrers oder am Schichtende? **Beide Wege offen halten:** Fahrer-Zuordnung und Teilzahlungen je Zahlart im Datenmodell vorsehen; der Mittelweg aus dem Rat (Annahme trägt Fahrer und Zahlart nach) ist der vorbereitete Rückfall.

**Ergänzung 2026-09-22 (K1, Runden 36–37):** Der Pilot hat **bereits ein Kassensystem** (für den Tischbetrieb). fluvo läuft daneben und erfasst im Piloten **nur** Lieferung, Abholung nach Anruf und Mitnehmen — das Bargeld von Abholung/Mitnehmen wird **in fluvo** kassiert, nicht in der bestehenden Kasse; „Hier essen" bleibt komplett bei der bestehenden Kasse. **Frage an die Steuerberaterin (Wortlaut zum Weiterleiten):**

> Ein Liefer-Restaurant nutzt heute ein Kassensystem mit TSE für den Gastraum. Zusätzlich soll eine Software eingeführt werden, die Telefon- und Abholbestellungen erfasst, Bons druckt und für Abhol- und Mitnahmebestellungen die Barzahlung am Tresen aufzeichnet (Betrag, Zeitpunkt, kassierende Person). Lieferungen werden in der Software erfasst, die Barzahlung an der Haustür aber vorerst nicht. Drei Fragen: (1) Darf diese Software Barzahlungen aufzeichnen, während daneben die bestehende TSE-Kasse läuft — oder muss jede Barzahlung ausschließlich in die bestehende Kasse, und die Software hält nur „bezahlt: ja"? (2) Wenn die Software Barzahlungen aufzeichnet: braucht sie dann selbst eine TSE, und ab wann — ab dem ersten Tag des Pilotbetriebs? (3) Ist es zulässig, dass Lieferbestellungen im System stehen, deren Barzahlung an der Tür nicht im System erfasst wird (nur auf Papier)?

**Ergänzung 2026-09-22 (K1, Runde 46 — Internetausfall):** An Tagen mit Internetausfall nimmt das Personal Bestellungen **auf Papier** an und kassiert das Bargeld auf Papier; diese Umsätze werden **nicht** in fluvo nachgetragen ([ENTSCHIEDEN Sirat 2026-09-22, Variante B], FA-14). Damit entstehen an Ausfalltagen **Barumsätze auf Papier neben fluvo**, die weder in fluvo noch (mangels Netz) in der Cloud-TSE erfasst sind. Für die Steuerberaterin: Wie sind solche Bar-Aufzeichnungen auf Papier fiskalisch zu behandeln, und was muss über den Ausfallzeitraum dokumentiert werden?

**Prüfpunkt 2026-09-22 (K1, Runde 49 — ADR 0012, Wechselgeld außerhalb des Systems):** fluvo führt **keinen Wechselgeld-Anfangsbestand** der Kasse/Börse — kein Wechselgeld-Start, keine Einstellung je Restaurant, kein Anteil im Abschluss; der Abschluss je Mitarbeiter zeigt nur die bar kassierten Beträge. Für die Steuerberaterin: **Braucht das Kassenbuch einen Anfangsbestand** (Wechselgeld)? Reicht es, dass fluvo den Anfangsbestand nicht führt, oder muss er außerhalb von fluvo dokumentiert werden? Nur Prüfpunkt, nicht hier entscheiden (ADR 0012).

**Ergänzung 2026-09-23 (K5-Gegenlesen):** Aus dem Datenmodell kommen drei fertig formulierte Steuerberaterin-Fragen hinzu — **S1** (Brutto-Führung des eingefrorenen Positionspreises + `tax_cents` je Position, DSFinV-K-Pflichtangaben nach Löschung der Personendaten), **S2** (darf eine als Test markierte Bestellung `orders.is_test` an die TSE?), **S3** (sind die Freitextfelder des Tresen-Abschlusses `comment`/`discrepancy_reason` fiskalisch aufbewahrungspflichtig und personenbezugsfrei zu halten?). Wortlaut siehe `docs/konzept/vertraege/datenwoerterbuch.md`, Abschnitt „Fragen zur Weiterleitung".

**Ergänzung 2026-10-06 (Pilot-Termin 2026-09-25, Runde 65):** Der Pilot hat **keine eigene Steuerberatung**, die wir einbeziehen könnten (Stufe 4, Frage 6). **Folge:** fluvo braucht eine **eigene** Steuerberaterin, um **S1–S3, Q2 und Q3 vor Pilotstart** zu klären — das kann nicht über den Piloten laufen. Das **Kassensystem** des Piloten wurde **nicht angegeben** (Sirat: für fluvo nicht relevant); für die TSE-Frage (Q2, S2) bleibt es damit offen.

**Ergänzung 2026-10-06 (AP-019, S1):** Aus der Realisierung der Bestellnummer kommt eine fertig formulierte Steuerberaterin-Frage hinzu: Muss die **`order_number` in DSFinV-K lückenlos** sein, oder genügt die **Lückenlosigkeit von `order_events.seq`** (dem append-only Audit-Trail je Bestellung)? Hintergrund: Die Bestellnummer wird über einen Je-Tenant-Zähler (`order_counters`) vergeben; **Lücken bei einem Transaktions-Rollback sind im Bauweg hinnehmbar** — die lückenlose Reihenfolge trägt `order_events.seq`. Bis zur Antwort wird so gebaut; vor dem ersten echten Einsatz muss die Antwort vorliegen.

**Ergänzung 2026-10-06 (AP-020, S1):** Aus der Realisierung der Lieferung kommt eine fertig formulierte Steuerberaterin-Frage hinzu: **Welcher Steuersatz gilt für die Liefergebühr?** Folgt sie als **Nebenleistung der Hauptleistung** (bei gemischten Sätzen in einer Bestellung also anteilig), und muss die **enthaltene USt der Gebühr je Beleg gespeichert** werden (wie `order_items.tax_cents`)? AP-020 speichert die Gebühr (`orders.delivery_fee_cents`) als **reinen Betrag ohne Steueraufteilung**; die Steuerspalten (`delivery_fee_tax_rate`/`_tax_cents`) kämen später **additiv per Migration** ohne Neuberechnung. Bis zur Antwort wird so gebaut.

**Ergänzung 2026-10-07 (AP-021, S1):** Aus der Realisierung der Extras kommt eine fertig formulierte Steuerberaterin-Frage hinzu: **Welcher Steuersatz gilt für den Aufpreis eines Extras?** fluvo rechnet ihn als Teil der Position: `line_total = (Einzelpreis + Σ Aufpreise) × Menge`, die enthaltene USt (`order_items.tax_cents`) auf den ganzen Zeilenbetrag mit dem **Steuersatz des Artikels**. Ist das richtig, auch wenn ein Extra für sich einem anderen Satz unterläge (z. B. Getränke-Zusatz zu einer 7-%-Speise)? Muss der Aufpreis je Extra mit eigenem Satz und eigener USt im Beleg stehen (dann Modelländerung: `options_snapshot` um `tax_rate`/`tax_cents` je Extra)? Bauannahme bis zur Antwort: Aufpreis erbt den Satz der Position (von Sirat am 2026-10-07 als Bauentscheidung bestätigt, keine steuerliche Entscheidung).

**Ergänzung 2026-10-12 (AP-024):** Die **Kassendaten** liegen jetzt als **append-only Fakten** vor (ADR 0023): `order_collections` (Kassier-Fakt je Bestellung, bar/Gutschein), `cash_settlements` (Abschluss je Schicht) + `cash_settlement_confirmations` (Bestätigungs-Fakt) und `business_day_closings` (Tagesabschluss). `fluvo_app` darf auf diesen Tabellen nur `SELECT, INSERT` (kein `UPDATE`/`DELETE`). Der **TSE-Signaturzeitpunkt** (Bestellung vs. Zahlung), `payments`/`fiscal_transactions`, Karte und der fiskalische Storno bleiben **unverändert offen** — AP-024 nimmt sie nicht vorweg (kein fixer `paid`-Status; der Kassen-Fakt ist an ein Ereignis gebunden).

**Ergänzung 2026-10-16 (Gespräch Sirat/Jarvis):** Produktentscheidung neu offen — **Kassiert fluvo im Pilot bei Abholung/Mitnehmen** (so gebaut: `recordCollection`, Schicht-Abschluss, Tagesabschluss; Stand 2026-09-22) **oder nur die bestehende Kasse des Piloten** (fluvo nimmt dann nur auf und druckt den Bon)? Mit Kassieren in fluvo ist fluvo für diesen Teil sehr wahrscheinlich ein Kassensystem mit TSE-Pflicht; ohne entfällt die TSE voraussichtlich, aber Abhol-Bestellungen würden doppelt erfasst. Frage an die Steuerberaterin: **Ist fluvo ohne Kassierfunktion (nur Bestellaufnahme + Bon) ein elektronisches Aufzeichnungssystem nach § 146a AO, und welche GoBD-Pflichten bleiben für die Bestelldaten?** Sirat entscheidet zusammen mit der Antwort vor Pilotstart. Gebautes bleibt; der Kassier-Schritt wäre je Restaurant abschaltbar.

**Ergänzung 2026-10-18 ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)):** Die **Produktfrage ist entschieden — fluvo kassiert vorerst nirgends.** Keine Zahlung in fluvo (auch nicht bei Abholung/Mitnehmen); bezahlt wird an der Kasse des Restaurants, außerhalb von fluvo. Damit ist die seit dem 2026-10-16 offene Produktentscheidung beantwortet (kein Kassieren); Kassier-/Schicht-/Abschluss-Routen werden stillgelegt (AP-040), Code und Migrationen bleiben. **Weiterhin offen an die Steuerberaterin, vor Pilotstart:** Ist fluvo **ohne Kassierfunktion** (nur Bestellaufnahme + Bon + Übergabe-Status) ein elektronisches Aufzeichnungssystem nach **§ 146a AO** mit **TSE-Pflicht**, und welche **GoBD-Pflichten** bleiben für Bons und Bestellsummen? Die Teilfragen aus 2026-09-22 (Barzahlung neben TSE-Kasse) und 2026-10-12 (`collected_*`/TSE-Zeitpunkt) sind für den Piloten **gegenstandslos**, solange nicht kassiert wird — sie leben wieder auf, falls das Kassieren zurückkommt.

**Nachtrag 2026-10-19 (AP-040, Commit 6cadb9f):** Mit der Stilllegung des Kassierens ist der **Tagesabschluss geldfrei** — `closeBusinessDay` prüft nur noch „keine an diesem `business_date` fällige Bestellung mehr offen". Das Ereignis **`business_day.closed` wird weiter in den unveränderlichen GoBD-Trail (`order_events`) geschrieben**, trägt aber **keinen Kassen-/TSE-Bezug** mehr und könnte als **Kassenabschluss missverstanden** werden. Frage an die Steuerberaterin: Darf der Tagesabschluss so (geldfrei, ohne Kassenbezug) **bleiben**, oder muss er **anders benannt/modelliert** werden, damit er nicht als Kassenabschluss gilt? Ein **DSFinV-K-Export hätte im Piloten keine Zahlart-/TSE-Daten** — gewollte Folge der Entscheidung; **nichts wurde gelöscht** (Tabellen und append-only bleiben, ADR 0033).

**Wer:** **eigene** Steuerberaterin von fluvo (nicht die des Piloten — Pilot hat keine), **vor Pilotstart**. Sirat beauftragt/leitet weiter.

### Q3 · Storno und Teilstorno nach Signatur bzw. nach Lieferung
**Warum wichtig:** Der Storno-Pfad ist im Briefing erwähnt, aber nicht modelliert. Unklar: bis zu welchem Status ist Storno möglich, wie läuft er fiskalisch, wer darf ihn auslösen, was passiert mit bereits bezahlten Online-Bestellungen (Erstattung)?
**Ergänzung 2026-09-21 (ADR 0007):** Der **Rechte-Teil ist entschieden.** Vor erfasster Zahlung storniert die **Annahme** frei (abgesichert durch Log/Tagesübersicht, kein Vier-Augen-Prinzip vorab); nach erfasster Zahlung storniert **nur der Inhaber**. Ein **Storno-Grund** ist Pflicht (kurze Auswahl), die Küche bekommt einen deutlich gekennzeichneten **Storno-Bon**. Fahrer dürfen nicht stornieren. **Offen bleibt die fiskalische Seite** (bis zu welchem Zustand, TSE-Behandlung, Erstattung bezahlter Online-Bestellungen) → Steuerberaterin; bis zu welchem Zustand fachlich → K3.
**Ergänzung 2026-09-22 (ADR 0009):** Der Satz „die Küche bekommt einen deutlich gekennzeichneten **Storno-Bon**" ist **überholt.** Bei einem Storno wird **kein Bon** gedruckt; stattdessen erscheint an der **Annahme** ein Hinweis/eine Anzeige, die Küche wird wie heute per Zuruf informiert. Der **Storno-Grund** ist bei **jedem** Storno Pflicht — unabhängig vom Zustand und davon, wer storniert (nicht nur „kurze Auswahl beim Storno"). Risiko: Küche kocht ohne gedruckten Beleg weiter → nicht übersehbarer Hinweis an der Annahme + festgelegter Ausnahmeablauf (FA-06/FA-11).
**Ergänzung 2026-10-08 (AP-022):** AP-022 baut **nur die Rechte-/Zustandsseite** des Storno (und von `ended_unpaid`): Übergangstabelle, Storno-Recht am Merkmal „bezahlt" (`payment_recorded`), Storno aus Endzustand nur Inhaber bis Tagesabschluss, Pflichtgrund als Kategorie. Die **fiskalische** Seite (bis zu welchem Zustand zulässig, TSE/Signatur, Erstattung bezahlter Online-Bestellungen, Teilstorno, DSFinV-K) bleibt **unverändert offen** — AP-022 nimmt sie nicht vorweg: „Zahlung erfasst" ist nur ein Funktionsparameter, nicht persistiert (kein `paid_at`, kein `order.paid`); die Tabelle `business_day_closings` wird nur **gelesen**.
**Ergänzung 2026-10-08 (AP-023):** AP-023 (`amendOrder`) **lehnt jede Änderung nach erfasster Zahlung ab** (nur `received` + unbezahlt, reine Regel `mayAmend`) — eine inhaltliche Korrektur läuft dann nur über Storno (nur Inhaber) + Neuanlage (K3-T25, FA-11-T31). Das nimmt die **fiskalische** Frage **nicht** vorweg: „Zahlung erfasst" bleibt nur ein Funktionsparameter (`payment_recorded`), nichts persistiert; **beide Antworten bleiben möglich** — ob Änderung/Teilstorno nach Zahlung künftig zulässig wird, entscheidet die Steuerberaterin.
**Ergänzung 2026-10-18 ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)):** fluvo kassiert im Piloten nicht — es wird **keine Zahlung erfasst**. Der Zweig „Storno nur durch den Inhaber **nach erfasster Zahlung**" wird im Piloten damit nicht mehr ausgelöst (es gibt kein bezahltes Mitnehmen mehr). **Unberührt** bleibt die zahlungsunabhängige Grenze „Storno aus einem Endzustand (`delivered`/`handed_over`) nur durch den Inhaber, nur bis zum Tagesabschluss des Fälligkeitstags" (FA-11/K3). Die **fiskalische** Seite (Storno, Teilstorno, `ended_unpaid`) bleibt unverändert offen.
**Nachtrag 2026-10-19 (AP-040, Commit 6cadb9f):** Mit der Stilllegung entstehen **keine `order_collections` mehr** — der **fiskalische Storno nach Zahlung** ist im Piloten damit **gegenstandslos**: `payment_recorded` wird serverseitig (ADR 0023) aus dem Kassen-Fakt abgeleitet und ist **dauerhaft `false`**, der Zweig „Storno nur durch den Inhaber **nach** erfasster Zahlung" wird nie ausgelöst. Die zahlungsunabhängige Grenze (Storno aus einem Endzustand nur durch den Inhaber, nur bis zum Tagesabschluss des Fälligkeitstags) bleibt. Die fiskalische Storno-/Teilstorno-Seite lebt wieder auf, falls das Kassieren zurückkommt.
**Wer:** Sirat (Ablauf, für den Rechte-Teil erledigt) + Steuerberaterin (fiskalisch) — **eigene** Steuerberaterin von fluvo, da der Pilot keine hat (siehe Q2, Ergänzung 2026-10-06).

### Q4 · Eskalation, wenn niemand abnimmt
**Warum wichtig:** Die KI geht ran, *weil* niemand abnimmt. Eine Weiterleitung an das Restaurant läuft dann oft ins Leere — die ≈ 15 % Eskalationen wären verloren.
**Mögliche Wege:** Rückruf-Ticket in der Annahme-Oberfläche, SMS/Push an den Inhaber, zweite Nummer. Im MVP vermutlich Rückruf-Ticket.
**Ergänzung 2026-09-18 (K1, Runde 6):** Sirat hat bestätigt, dass Änderungs- und Stornowünsche nach dem Auflegen die KI nie selbst entscheidet, sondern immer an einen Menschen vor Ort weitergibt. Damit wird diese Frage dringender: Nimmt dort niemand ab, hängt der Kunde ohne Weg. FA-03 enthält beide Varianten (Rückruf-Ticket / direkte Weiterleitung) als Vorschlag.
**Ergänzung 2026-09-21 (K1, Runde 15, B6):** Ein **sechster Eskalationsgrund „Frage zu einer laufenden Bestellung"** („Wo bleibt mein Essen?") ist **entschieden** — die KI gibt solche Anrufe an einen Mitarbeiter weiter (ADR 0007, Gespräch). **Offen bleibt der Weg** (Rückruf-Ticket / direkte Weiterleitung, siehe oben) und **ob die Allergen-Auskunft am Telefon eskaliert** (darf die KI aus der Karte antworten oder gibt sie ab?) — von Sirat nicht getrennt beantwortet, nachfragen.
**Ergänzung 2026-10-06 (Pilot-Termin 2026-09-25, Runde 65):** Der Pilot-Termin hat zur **Eskalation** (Weg, wenn niemand abnimmt) **nichts** beigetragen — der für Q4 einschlägige **Schleifen-Test D4** (stellt die KI an dieselbe/zweite Nummer zurück?) wurde **nicht berichtet**, ebenso D2/D3/D5. Der Weg (Rückruf-Ticket vs. Weiterleitung) bleibt also unverändert **offen**. Bekannt ist nur, dass die Umleitung bei Nichtmelden grundsätzlich funktioniert (Plan B, ca. 5 s, nur mit Handy geprüft → Q1).
**Wer:** Sirat, mit dem Piloten besprechen.

### Q5 · Sehr große Speisekarten im Voice-Prompt
**Warum wichtig:** Karten mit 150+ Artikeln und vielen Optionen können Prompt-Größe, Kosten und Latenz sprengen.
**Mögliche Wege:** nur Kategorien und Artikelnamen in den Prompt, Details per `check_menu_item`; oder Suche komplett per Function Call.
**Klären durch:** Messung mit der echten Karte des Piloten.

### Q6 · Geocoder für `validate_address`
**Warum wichtig:** Fehlt im Stack. Er liegt im Latenz-kritischen Pfad des Gesprächs und verarbeitet Adressen (Unterauftragsverarbeiter, EU-Standort, Kosten).
**Kandidaten prüfen:** EU-gehostete Dienste auf OpenStreetMap-Basis, selbst betriebenes Nominatim/Photon, kommerzielle Anbieter. Zeitlimit und Cache sind in jedem Fall nötig.
**Ergänzung 2026-09-22 (K1, Runde 28, B18):** Der Inhaber beschreibt **Zonen als Ortsteile** (Namen), nicht als gezeichnete Fläche. Der Geocoder muss also **Adresse → Ortsteil** zuordnen, damit deterministischer Code die Zone (Gebühr, Mindestbestellwert, Lieferzeit) bestimmen kann. Die **KI rät nie** eine Zone; bei Unsicherheit oder Adresse außerhalb aller Zonen entscheidet die Annahme (→ Q22).
**Präzisierung 2026-10-06 (K1, Runde 60, Kreuzverhör FA-17):** Der Inhaber beschreibt jede Zone als **Liste von PLZ und/oder Ortsteil-Namen** (`delivery_zone_areas`, K5). Die **Zuordnung Adresse → Zone macht deterministischer Code** über PLZ + Ortsteil der strukturierten Adresse — **nicht** der Geocoder. Der **Geocoder** wird damit **nur noch** für die **Existenzprüfung** der Adresse bzw. die **Ergänzung des fehlenden Ortsteils** gebraucht; die Zone-Entscheidung hängt **nicht** an ihm. Folge: **Q6 blockiert AP-020 nicht** — die Zonen-Logik kann ohne gewählten Geocoder gebaut werden; die Geocoder-Wahl bleibt offen, aber unkritisch. Passt eine Adresse auf **keine oder mehrere** Zonen → KI übergibt (FA-03), Annahme wählt (FA-05). Radius/gezeichnete Fläche als weitere Beschreibungsart: später (ADR 0019).
**Ergänzung 2026-10-06 (AP-020, bestätigt):** AP-020 wurde **ohne Geocoder** gebaut — die Zone wird rein über die **PLZ-/Ortsteil-Liste** (`delivery_zone_areas`) deterministisch im Kern bestimmt (reine Funktion `resolveDeliveryZone`, FA-17 Runde 60). Q6 blockierte die Scheibe damit nicht; die Geocoder-Wahl bleibt offen und betrifft nur Existenzprüfung/Ortsteil-Ergänzung.
**Ergänzung 2026-10-15 (AP-033, Machbarkeitstest):** Neuer Kandidat für **Straßenvorschläge im Adressfeld** (und Existenzprüfung auf Straßenebene): eine **gemeinsame, deutschlandweite Straßenliste aus OpenStreetMap** (Straße + Ort/Ortsteil + PLZ), einmalig importiert und vierteljährlich aufgefrischt, gefiltert nach den PLZ der Zonen eines Restaurants — kein Aufwand je Restaurant, keine Kundendaten nach außen, kein Unterauftragsverarbeiter. Test an 3 neutralen PLZ: **trägt mit Einschränkungen** (Grenzstraßen, Ortsteil nur räumlich, Lücken → freie Eingabe bleibt, keine Hausnummern, Vollständigkeit nicht amtlich belegt, ODbL-Weitergabepflicht zu prüfen). Die Liste schlägt nur vor und wird nie zur Zonen-Autorität. Offen: ADR zur Ausnahme von Regel 6 (Tabelle ohne `tenant_id`) — Sirat. Details: [AP-033](arbeitspakete/AP-033-strassenvorschlaege-osm-test.md).
**Ergänzung 2026-10-16 (AP-034 gebaut):** Die **Straßenvorschläge** laufen jetzt **ohne externen Geocoder** über die gemeinsame OSM-Straßentabelle `streets` ([ADR 0029](decisions/0029-strassenliste-ohne-tenant-id.md), Ausnahme von Regel 6) mit der Kern-Suche `findStreetSuggestions` (nur PLZ der eigenen Zonen, Zwei-Tenant-Test); AP-034 ist fertig (geprüft) 2026-10-16. Damit ist für das Vorschlagen kein Unterauftragsverarbeiter nötig. **Offen bleibt die Geocoder-Frage nur noch für die Existenzprüfung der Adresse und die Ergänzung eines fehlenden Ortsteils** (die Straßentabelle belegt die Existenz nicht amtlich und löst Ortsteile nur aus der OSM-Angabe, nicht räumlich). ODbL-Weitergabepflicht → Q57.
**Wer:** Sirat entscheidet nach Vorschlag des `architect` (nur Geocoder-Wahl für Existenzprüfung/Ortsteil-Ergänzung — nicht mehr für die Zone-Zuordnung oder das Straßen-Vorschlagen).

### Q7 · Online-Zahlung: Mollie oder Stripe
**Warum wichtig:** Stripe ist für die SaaS-Abrechnung ohnehin gesetzt — Stripe (Connect) auch für Kundenzahlungen wäre ein Anbieter weniger. Mollie hat EU-Sitz und ist im DACH-Raum verbreitet. Auszahlung direkt an das Restaurant muss in beiden Fällen geklärt werden.
**Beide Wege offen halten:** `PaymentProvider`-Adapter.
**Wer:** Sirat.

### Q8 · Lokaler Bon-Druck ohne Internet
**Warum wichtig:** Eine per HTTPS geladene PWA darf einen Drucker unter lokaler HTTP-Adresse nicht ohne Weiteres ansprechen (Mixed Content / Private Network Access).
**Klären durch:** Test mit echtem Star-Drucker (Roadmap R2). Wege: TLS auf dem Drucker, Bluetooth/USB, oder kleines lokales Hilfsprogramm (widerspräche „keine Software im Laden").
**Ergänzung 2026-09-22 (ADR 0010):** Der Bon einer KI-Bestellung druckt jetzt **erst nach Quittierung** am Annahme-Gerät (nach 2 Minuten ohne Quittierung Notdruck mit Hinweis; von Hand angelegte Bestellungen drucken sofort). **Offen:** das Verhalten der Quittierung und der 2-Minuten-Frist bei **Internet-/Geräteausfall** — signalisiert und quittiert das lokale Gerät auch offline, läuft die Frist lokal? Gehört zu FA-14 (Offline-Verhalten).
**Ergänzung 2026-09-22 (Runde 45):** **Ende B geklärt** — druckt der Bon offline nicht, bleibt die Bestellung am Tablet sichtbar, der Bon wird **nach Netz-Rückkehr nachgedruckt**, und die Küche bekommt solange einen **handgeschriebenen Zettel** ([ENTSCHIEDEN Sirat 2026-09-22], FA-14 Ausnahme 2a). Offen bleibt nur, ob **Ende A** (lokaler Druck) technisch geht → AP-002. Die Quittierungsfrage ist durch die automatische KI-Pause (FA-14, 1a) weitgehend gegenstandslos; Restfall bleibt als Hinweis an K3/K8.
**Ergänzung 2026-10-06 (Pilot-Termin 2026-09-25, Runde 65):** Der Druck läuft beim Piloten **nicht** über einen Netzwerk-Bondrucker, sondern über das **Annahme-Gerät selbst** (Drucker im Gerät eingebaut). Das ändert die technische Grundlage von Q8 (Mixed-Content/PNA gegen einen separaten LAN-Drucker ist dann nicht der Pilot-Fall). Die konkrete Geräte-/Druck-Frage wird **in AP-002** geführt und entschieden (dort umgebaut) — **nicht hier**. Q8 verweist dafür auf **AP-002** („Druck auf dem Annahme-Gerät").
**Ergänzung 2026-10-26 ([ADR 0039](decisions/0039-druckweg-star-tsp143iv-cloudprnt.md)):** Druckweg entschieden — **Star TSP143IV über CloudPRNT**, Druck am Android-Handgerät verworfen. Q8 steht damit wieder auf dem ursprünglichen Fall (separater LAN-Drucker, PWA per HTTPS → Drucker unter lokaler Adresse). Wird in AP-002 am gelieferten Gerät geprüft; bis dahin gilt Ende B (Zettel, Nachdruck).
**Wer:** AP-002 (Gerätetest) / Sirat.

### Q9 · Kostenampel: Was steckt in den gemessenen 0,13 €/Min?
**Warum wichtig:** Test vom 2026-09-18 ergab 0,13 €/Min bei einer Grenze von 0,15 €. Unklar, ob Telefonie-Minuten, Eskalationsanrufe und LLM-Kosten der Function Calls enthalten sind.
**Ergänzung 2026-10-12 (Nachfrage `architect`):** Die Kostenampel-Zahlen im Repo (z. B. 0,13 €/Min, Grenze 0,15 €) sind **nicht vertraulich** und dürfen hier stehen (Sirat, 2026-10-12).
**Wer:** Sirat.

### Q10 · Löschfristen
**Warum wichtig:** Das Löschkonzept braucht konkrete Fristen für Kundenstamm, Lieferadresse an der Bestellung und `voice_calls`.
**Ergänzung 2026-09-21 (K1, ADR 0007):** Sirat hat entschieden, dass je Restaurant ein Kundeneintrag (Rufnummer, Name, Adresse) gespeichert wird — vorbehaltlich Anwalt: (1) **Einwilligungsfrage** der KI bei der Erstbestellung („Soll ich mir Ihre Adresse merken?"), auch bei Handannahme; Nachweis als Protokolleintrag ohne Audio. (2) Löschfrist vorerst **12 Monate** nach der letzten Bestellung. (3) Bei der Wiedererkennung nennt die KI die **volle Adresse** zur Bestätigung — der Hausjurist (Recherche, keine Rechtsberatung) hält das für zu offen und empfiehlt Namensabgleich + Straße ohne Hausnummer. Vom Anwalt zu bestätigen: Rechtsgrundlage und Wortlaut der Frage, Frist, Zulässigkeit des Vorlesens, AVV-Formulierung (fluvo bleibt Auftragsverarbeiter), DSFA-/DSB-Pflicht des Restaurants, Identifizierung bei Auskunft/Löschung per Rufnummer. Der ausformulierte Fragenkatalog liegt im Business Brain (dort Q8.1–Q8.9, Q14–Q16).
**Beide Wege offen halten:** Umfang der vorgelesenen Adresse, Modus (Frage / Hinweis) und Löschfrist als Einstellung je Restaurant bauen, nicht fest verdrahten.
**Datenklassen entschieden (Sirat, 2026-09-23, Runde 52 — ADR 0016 (drei Datenklassen)):** Die dritte Klasse (c) „betrieblich" ist beschlossen: (a) DSGVO-löschbar · (b) GoBD 10 Jahre · (c) betriebliche Stammdaten ohne Personenbezug/Buchungscharakter (Speisekarte, Zonen, Öffnungszeiten, Geräte). Beschäftigtendaten sind nicht (c) und nicht der Kundenlöschung unterworfen (eigene Frist → A5); Löschjobs tabellen-scharf. Abweichung von Briefing §5.2 — Briefing-Änderung nur auf Ansage. Skill `fluvo-compliance` nachgezogen. **Offen bleiben nur die konkreten Fristen/Rechtsfragen an den Anwalt A1–A6** (Wortlaut siehe `docs/konzept/vertraege/datenwoerterbuch.md`, Abschnitt „Fragen zur Weiterleitung").
**Ergänzung 2026-10-08 (AP-023):** Die spätere **Privacy-Scheibe** (Löschweg Klasse a, Q45) muss **Löschung/Auskunft auch adressbezogen** abdecken: AP-023 schreibt beim Wechsel zu Lieferung eine Lieferadresse (`order_customer_details.delivery_*`, Klasse a) per Upsert — **ohne** dass daran eine Rufnummer hängen muss (Lieferzeile ohne Rufnummer). Der Löschweg darf also nicht nur an der Rufnummer ansetzen. Die **alte** Adresse beim Wechsel **zu Abholung** wird in AP-023 noch **nicht geräumt** (vorgemerkt, Datensparsamkeit).
**Ergänzung 2026-10-13 (AP-026, `compliance-guard`):** Mit der HTTP-Grenze entstehen zwei neue Beschäftigten-nahe Tabellen mit **noch offener Löschfrist**: `auth_sessions` (Sitzungen am Gerät, Klasse a/Beschäftigtenbezug über `user_id`, kurze Frist) und `auth_attempts` (Fehlversuch-/Sperrzähler). Beide brauchen eine konkrete Aufbewahrungs-/Löschfrist (zusammen mit A5, § 26 BDSG). **Rechtsfrage zusätzlich:** Die Auth-Ereignisse `staff.signed_in`/`auth.failed`/`auth.locked` liegen personenfrei (nur IDs), aber mit **Beschäftigtenbezug** im unveränderlichen 10-Jahre-Trail (`order_events`, Klasse b) — ist dieser Beschäftigtenbezug im GoBD-Trail über 10 Jahre zulässig, oder muss er gesondert behandelt werden? → Anwalt.
**Ergänzung 2026-10-16 (AP-032, `compliance-guard`):** Neue Klasse-a-Tabelle `order_item_notes` (Freitext-Notiz je Bestellposition, ≤ 140 Zeichen, kann freiwillig genannte Personendaten enthalten). Für die spätere Privacy-Scheibe vorgemerkt: (1) Tabelle in Auskunft/Export/Löschung und Löschjob aufnehmen, mit Vollständigkeitstest; (2) Löschung **über alle Fassungen** einer Bestellung (`WHERE order_id = …`), weil `amendOrder` die Notiz in jede neue Fassung kopiert; (3) **Rechtsfrage:** Eine Bestellung mit Positionsnotiz, aber ohne Name/Telefon (keine `order_customer_details`-Zeile) ist über den Rufnummern-Weg nicht auffindbar — reicht eine fristbasierte Löschung aller Positionsnotizen (unabhängig vom Kundenbezug), und welche Frist? → Anwalt, zusammen mit A1–A6.
**Ergänzung 2026-10-19 (AP-040, Commit 6cadb9f):** Bei der ersten Anmeldung einer Person entsteht **genau eine** `staff_shifts`-Zeile (`signIn` → `beginShift`); weitere Anmeldungen derselben Person verwenden sie wieder (keine neue Zeile). Mit der Stilllegung des Kassierens (ADR 0033) wird sie **nie mehr abgeschlossen** — **je Person bleibt dauerhaft genau eine** Zeile „open" (`staff.signed_in` schreibt `signIn` bei jeder Anmeldung ins Event-Log). Für den Anwalt (zusammen mit A5, § 26 BDSG): **Zweck** (Nachvollziehbarkeit der Anmeldung) und **Aufbewahrungs-/Löschfrist** dieser dauerhaft offenen Schicht-Zeilen klären.
**Ergänzung 2026-10-20 ([ADR 0036](decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md), AP-063):** Die Anmeldung öffnet **keine Schicht mehr** — `signIn` ruft `beginShift` nicht mehr auf. Eine **neue** Anmeldung legt also **keine dauerhaft offene `staff_shifts`-Zeile** mehr an (der 2026-10-19 beschriebene Zustand entsteht für neue Anmeldungen nicht weiter; **bestehende** offene Zeilen bleiben unverändert in der Tabelle, keine Migration). Unberührt und **weiter offen** bleibt die Lösch-/Aufbewahrungsfrist der **Beschäftigtendaten in den unveränderlichen Auth-Ereignissen** (`staff.signed_in`, `auth.failed`, `auth.locked` im 10-Jahre-Trail, nur IDs) — die Anmeldung wird jetzt **allein** über diese Ereignisse nachvollzogen (Anwalt A5, § 26 BDSG; siehe auch Ergänzung 2026-10-13, AP-026).
**Ergänzung 2026-10-20 (AP-063, Anzeige vor der Anmeldung):** Vor der Anmeldung zeigt die Personenliste (`POST /api/auth/people`) den **Anzeigenamen und die Rolle der aktiven Beschäftigten** jedem Inhaber des **Geräte-Tokens** (ADR 0025 Punkt 3, Variante A: „Person antippen + PIN"). Das sind Beschäftigtendaten (kein Kunden-Personenbezug), sichtbar am registrierten Gerät. **Vom Anwalt zu bestätigen** (zusammen mit A5): Zulässigkeit dieser Anzeige aktiver Beschäftigter gegenüber Geräte-Token-Inhabern.
**Ergänzung 2026-10-22 (AP-072 D1, `compliance-guard`):** Der Verlauf einer Bestellung (`GET /api/orders/:id/history`) zeigt jeder angemeldeten Rolle „Mitarbeiter/Gerät hat um HH:MM quittiert, geändert, storniert“ — nur als Art, nie als ID oder Name. In einem kleinen Restaurant ist das trotzdem praktisch personenbeziehbar (wer hatte Dienst?). **Anwaltsfrage (mit A5, § 26 BDSG, ggf. § 87 Abs. 1 Nr. 6 BetrVG):** Ist eine solche Verlaufsanzeige für alle Rollen zulässig oder als Verhaltens-/Leistungskontrolle zu werten und auf bestimmte Rollen (Inhaber) zu begrenzen? Beide Wege offen: die Route hat heute nur `requireSession`; eine Rollenbindung ist additiv möglich. Gebaut und gemergt seit 2026-10-23 (PR #21/#22).
**Ergänzung 2026-10-28 (AP-070 Teil R, [ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md)):** Offene Eingaben der Handannahme mit Kundenangaben (Name, Rufnummer, Notiz, später Adresse) liegen im Arbeitsspeicher des geteilten Tablets und werden am Ende des Geschäftstags verworfen. **Gesperrte** Eingaben (unklarer Ausgang beim Anlegen, [ADR 0043](decisions/0043-genau-einmal-anlegen-tablet-app.md)) verschwinden dagegen nur durch bewusstes „Eingabe verwerfen“ — ihre Haltedauer ist also nicht begrenzt. **Anwaltsfrage:** Ist diese unbegrenzte Haltedauer gesperrter Entwürfe mit Kundenangaben auf dem Tablet mit dem Grundsatz der Speicherbegrenzung (Art. 5 Abs. 1 lit. e DSGVO) vereinbar, oder braucht es eine Höchstdauer (mit welchem Ablauf für die Annahme)?
**Ergänzung 2026-10-29/30 (AP-070 D1b, `compliance-guard`; [ADR 0046](decisions/0046-gesamtpreis-von-hand.md)):** Eine Lieferung unter dem Mindestbestellwert darf die Annahme als Ausnahme anlegen (FA-05 4b); `order.created` hält dann `minimum_order_waived` fest, die **Person** steht als Akteur der Ereigniszeile im 10-Jahres-Trail. Dasselbe gilt künftig für den **Gesamtpreis von Hand** (AP-077: Person, Zeit, berechnete und gesetzte Summe). Beides ist ein Beschäftigtendatum, das Rückschlüsse auf das Verhalten einzelner Beschäftigter zulässt. **Anwaltsfrage (mit A5, § 26 BDSG, ggf. § 87 Abs. 1 Nr. 6 BetrVG):** Ist der Akteur solcher Ausnahmen im unveränderlichen GoBD-Trail zulässig, und darf der Inhaber daraus eine Auswertung „Ausnahmen je Person“ bekommen?
**Wer:** Anwalt (Fristen A1–A6; Löschfristen `auth_sessions`/`auth_attempts` und Auth-Ereignisse im Trail — AP-026; Beschäftigtendaten in den Auth-Ereignissen und Anzeige der aktiven Beschäftigten vor der Anmeldung — AP-063; Frist für Positionsnotizen — AP-032; Verlauf mit Akteur-Art — AP-072; Haltedauer gesperrter Entwürfe auf dem Tablet — AP-070; Akteur von Mindestwert-Ausnahme und Gesamtpreis von Hand — AP-070 D1b, AP-077).

### Q11 · Login-Details für Küche und Fahrer (teilweise beantwortet — Annahme/Inhaber: AP-026, 2026-10-13, ADR 0025)
**Warum wichtig:** PIN bzw. QR-Token sind gesetzt; offen sind Gerätebindung, Sperre nach Fehlversuchen, Gültigkeit des QR-Tokens (Vorschlag: bis „Geliefert", an Schicht gebunden, statt echtem Einmal-Token — sonst scheitert der zweite Scan nach App-Neustart).
**2026-09-22 (Runde 43):** Inhaber-Zugang auch vom Handy → Gerätebindung des Inhaber-Handys, Absicherung durch `security-reviewer` zu klären.
**Teilweise beantwortet 2026-10-13 (AP-026, ADR 0025 — Annahme-/Inhaber-Teil am geteilten Tablet):** **Gerätebindung** per Geräte-Token (256-Bit-Zufall, nur SHA-256-Hash, `revoked_at`); **Anmeldung** = Person antippen + PIN am registrierten Gerät (scrypt); **Sperre** nach **5** Fehlversuchen für **5 Minuten**, gezählt je (Tenant, Gerät) **und** je (Tenant, Person); **Sitzung** bis Personenwechsel oder Abmeldung, keine Pausen-Abmeldung, absoluter Deckel **24 h**; eine aktive Sitzung je Gerät (Wechsel ersetzt die Sitzung, Schicht bleibt offen). **Offen bleibt:** **Fahrer-QR-Token** (ADR 0008, Fahrer-Teil nach dem Piloten), **Offline-Anmeldung** (FA-14/ADR 0013), **Inhaber-E-Mail-Link-Login** (löst den Betreiber-Bootstrap aus AP-026 ab). Q11 ist damit **teilweise**, nicht geschlossen.
**Ergänzung 2026-10-12 (AP-024):** Die Kern-Befehle `settleShift`/`recordCollection`/`beginShift` tragen **keine Rollenbindung** — „wer darf kassieren/abschließen/Schicht beginnen" muss die künftige **HTTP-/Geräte-Grenze** erzwingen (Gerät + PIN der kassierenden Person). Die **Inhaber-Gates** für `confirmSettlement` und `closeBusinessDay` sind im Kern bereits vorhanden. `security-reviewer`-Sollte aus AP-024 (Phase 5), zusammen mit Q40.
**Ergänzung 2026-10-14 (AP-027, ADR 0026):** Der oben als offen genannte **Inhaber-E-Mail-Link-Login** ist gebaut — AP-027 löst das Betreiber-Bootstrap-Provisorium aus AP-026 ab (Einladung/Übergabe per einmaligem, tenant-/zweckgebundenem E-Mail-Link, nur als Hash gespeichert; danach reguläre Geräte-/Personenverwaltung durch den Inhaber). **Weiterhin offen** (Q11 bleibt teilweise): **Fahrer-QR-Token** (ADR 0008, nach dem Piloten) und **Offline-Anmeldung** (FA-14/ADR 0013).
**Wer:** Sirat nach Vorschlag.

### Q12 · Original des Briefings
Das Briefing liegt als Arbeitskopie in `docs/briefing.md`; das Original im Business-Brain-Vault (`outputs/fluvo/technik/fluvo Umsetzungs-Briefing.md`). Welche Datei ist künftig führend, und wie werden Änderungen zurückgespielt?
**Wer:** Sirat.

---

Die Fragen Q13–Q18 stammen aus der Konzeptarbeit K1 (AP-003) vom 2026-09-18; Quelle ist die Mitschrift `docs/archiv/_gespraechsnotizen-K1.md`. **Q13 ist beantwortet → [open-questions-erledigt.md](open-questions-erledigt.md).**

### Q14 · Zahlart Gutschein (Papier-Gutschein des Restaurants)
**Warum wichtig:** Das Briefing kennt als Zahlarten Bar/Karte/Storno; der Papier-Gutschein des Restaurants fehlt dort. In K1 bestätigt: Gutschein ist eine kleine Zahlart beim Kassieren, und eine Bestellung kann **zwei** Zahlarten haben (Gutscheinbetrag + Rest bar, Runde 8). In den Kassensturz des Fahrers geht nur der bar kassierte Teil ein; den Gutschein gibt der Fahrer ab. Offen: fiskalische Behandlung des Gutscheins und ob eine Nummer/Entwertung nötig ist oder „Gutschein über X €" reicht.
**Ergänzung 2026-09-21 (ADR 0008):** Für **Lieferungen im ersten Piloten gegenstandslos** — dort erfasst fluvo weder Bar-Eingang noch Zahlart (Tür-Bargeld läuft wie heute auf Papier, Fahrer-Teil kommt später). Für den **Tresen** (Abholung, Mitnehmen, Hier essen) bleibt der Gutschein als Zahlart relevant, dort wird im System kassiert.
**Beide Wege offen halten:** Zahlung an einer Bestellung als Liste von Teilzahlungen je Zahlart, nicht als eine feste Zahlart.
**Ergänzung 2026-10-18 ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)):** Die **Gutschein-Einlösung entfällt im Piloten** — fluvo kassiert nicht, also gibt es keinen Gutschein-Fakt (FA-15 4a/4b, Gutschein-Zeile im Abschluss FA-16 entfallen). Die Frage (fiskalische Behandlung, Nummer/Entwertung) bleibt für den Fall offen, dass das Kassieren zurückkommt; für den Piloten ist sie ruhend.
**Wer:** fiskalische Behandlung → Steuerberaterin. (Der **kundengebundene** Gutschein im System ist eine eigene, spätere Funktion — von Sirat auf später verschoben, Runde 10, nicht im Piloten-Schnitt.)

### Q15 · KI außerhalb der Öffnungszeit vs. Rufumleitung
**Warum wichtig:** Sirat will, dass das Telefon außerhalb der Öffnungszeit **durchklingelt wie heute** — die KI geht dann nicht ran (Runde 14). Die Rufumleitung bei Nichtmelden greift aber unabhängig von der Uhrzeit; technisch muss verhindert werden, dass die KI außerhalb der Öffnungszeit trotzdem übernimmt. Ergänzt Q1.
**Beide Wege offen halten:** Die KI ist nur aktiv, wenn (a) eingeschaltet **und** (b) innerhalb der Öffnungszeit — die Prüfung liegt im deterministischen Code, nicht bei der KI.
**Technische Grenze (Jarvis, 2026-09-21, ungeprüft bis AP-001):** Die Umleitung liegt beim Netzbetreiber des Restaurants, fluvo kann sie nicht per Software schalten. Ist die Umleitung aktiv und die KI laut fluvo „aus", kann fluvo den Anruf **nicht** so zurückgeben, dass es im Restaurant „klingelt wie heute": Zurückstellen an dieselbe Nummer läuft wieder in die Umleitung (Schleife). Wege: (A) Inhaber schaltet die Umleitung selbst ab (`#61#`/`#21#` oder Kundenportal) — fehleranfällig; (B) Zurückstellen an eine **zweite Nummer ohne Umleitung** — kostet abgehende Minuten; (C) KI nimmt außerhalb der Öffnungszeit ab und sagt nur die Öffnungszeiten an — **weicht von Sirats Entscheidung Runde 14 ab, braucht sein Ja**; (D) Portierung der Nummer — volle Steuerung, hohe Hürde. Testfälle D2–D4 im `testprotokoll-AP-001-rufumleitung.md`.
**Wunsch Sirat (2026-09-21):** Der Mitarbeiter am Telefon schaltet in der Annahme selbst zwischen drei Modi: „KI nimmt alles" · „erst klingeln, dann KI" · „KI aus". **Lösungsvorschlag Jarvis (nicht entschieden, berührt [STACK] → ADR + `architect`):** Umleitung umdrehen — dauerhafte **Sofort-Umleitung** der Hauptnummer auf die fluvo-Zielnummer; fluvo entscheidet je Anruf per deterministischem Code (`call_mode: ai_first | overflow | off` + Öffnungszeit) und klingelt das Restaurant über eine **zweite Rufnummer ohne Umleitung** (oder Router per SIP beim Telefonie-Anbieter angemeldet) an. Erfüllt zugleich „außerhalb der Öffnungszeit klingelt es durch wie heute". Haken: (1) jede Minute läuft über den Telefonie-Anbieter, auch Mensch-Gespräche — Mehrkosten grob 40–75 $/Restaurant/Monat beim Piloten-Volumen, gehört ins Preismodell; (2) fluvo wird Nadelöhr → Fallback beim Telefonie-Anbieter direkt auf die zweite Nummer, Notfall-Code `#21#`, Alarm in der Betreiber-Zentrale, Eintrag in K9; (3) Anzeige der Anrufernummer am Restaurant-Telefon ungeprüft. Eigener Adapter `TelephonyProvider` (Regel 10), neuer Unterauftragsverarbeiter. Vorbedingungen aus AP-001: zweite Rufnummer vorhanden? D3 (Sofort-Umleitung) und D4 (Durchwahl zweite Nummer) bestanden? Betrifft FA-13, FA-20, K4, K8, K9.
**Überlegung Sirat (2026-09-21, noch keine Entscheidung):** statt drei Modi ein Regler „KI übernimmt nach X Sekunden" (sofort / 10 / 15 / 20 / 30 s), und die KI evtl. **nie ganz abschalten** (immer Sicherheitsnetz; außerhalb der Öffnungszeit nur Ansage der Öffnungszeiten). **Würde ADR 0006 ändern** („KI jederzeit an/aus", „klingelt durch wie heute") — nur auf Sirats ausdrückliche Ansage nachziehen. Folge: Ist die KI nie aus und wird die Wartezeit selten geändert, genügt **Variante X** (Netzbetreiber steuert: `*61*Ziel*Sek#` + `*67*`, „KI nimmt alles" per `*21*`, Codes in der App anzeigen) — Mensch-Minuten kostenlos, kein Nadelöhr, keine zweite Nummer, billiger Trunk reicht. **Variante Y** (fluvo steuert, Regler in der App) nur, wenn im Piloten häufig umgeschaltet wird. Empfehlung Jarvis: Pilot mit X starten, Umschalt-Häufigkeit messen (→ K11 Pilot-Kriterien). Technischer Hinweis zu Y: Timeout zählt ab Wählbeginn, 2–4 s Aufbau → sinnvolles Minimum ca. 8–10 s, in AP-001 messen. Notausschalter für den Inhaber bleibt in beiden Varianten nötig.
**Ergänzung 2026-09-21 (K1, Runde 22 — Pilot-Öffnungszeiten):** Der Pilot-Typ hat werktags eine **Mittagspause** — also **mehrere Zeitfenster je Tag** (grob vormittags bis früher Nachmittag und später Nachmittag bis spät abends), am Wochenende ein durchgehendes Fenster mit späterem Beginn (öffentliche Quellen, von Sirat vor Ort zu bestätigen, Termin 2026-09-25). Folge: **In der Mittagspause gilt „außerhalb der Öffnungszeit"** — das Telefon klingelt durch wie heute (Runde 14), die KI übernimmt nicht. FA-18 braucht dafür mehrere Zeitfenster je Tag. **Abgrenzung zum Annahmestopp (FA-23):** Beim Annahmestopp ist geöffnet, aber es wird nichts mehr angenommen — dort **geht die KI ran und sagt ab** (bietet ggf. eine Vorbestellung an, Runde 23); in der Pause geht sie gar nicht ran. Beides deterministisch trennen.
**Ergänzung 2026-09-22 (ADR 0009 / K1, Runde 29):** Es gibt **keinen eigenen Bestellschluss** mehr (kein Feld, keine Einstellung) — solange geöffnet ist, wird angenommen; früh schließen läuft über den Annahmestopp (FA-23). **Offen bleibt:** ob die KI **außerhalb der Öffnungszeit** doch rangeht und dabei **Vorbestellungen** annimmt (zur nächsten Öffnung), oder ob das Telefon dann wie heute nur durchklingelt. Hängt an derselben deterministischen Trennung (KI aktiv nur bei eingeschaltet **und** innerhalb der Öffnungszeit) und an AP-001.
**Ergänzung 2026-10-06 (Pilot-Termin 2026-09-25, Runde 65):** **Bekannt:** Die **Öffnungszeiten** (inkl. Mittagspause) sind beim Termin **bestätigt** — keine Abweichung von den öffentlichen Angaben (FA-18, Stufe 4). Die **Klingeldauer/der KI-Modus ist einstellbar**; im Piloten setzt sie der **Telefonanbieter per Tastencode**, die App zeigt nur den passenden Code (FA-13, Runde 65 — klärt die „drei Modi"-/Regler-Überlegung als **Variante X**, Tastencode-Weg, für den Piloten). **Offen:** der Alltag des Umschaltens (Testprotokoll D5), die kürzeste einstellbare Zeit und ob die KI außerhalb der Öffnungszeit rangeht — alles **nicht berichtet** (→ AP-001). **Variante Y** (fluvo steuert direkt) bleibt für die spätere **SIP-Anbindung**, nicht im Piloten.
**Wer:** mit AP-001 (Risikotest Rufumleitung) und K4 klären; Sirat + Netzbetreiber des Piloten.

### Q16 · Betreiber-Zentrale und Mandantentrennung
**Warum wichtig:** Der Betreiber (fluvo) sieht in der Zentrale je Restaurant nur Gesundheitswerte (KI erreichbar, Drucker online, Fehler, verbrauchte Minuten, Anzahl Bestellungen) — **keine** einzelnen Bestellungen und keine Kundendaten fremder Tenants (Runde 1). Zusätzlich gewünscht: **aktive Benachrichtigung** bei Störung, nicht nur eine Ansicht (Runde 10, Weg offen). Zu klären: Wie werden Überwachung und Benachrichtigung gebaut, ohne die doppelte Mandantentrennung (Regel 6) zu umgehen.
**Beide Wege offen halten:** Gesundheitswerte als getrennte, personenfreie Kennzahlen je Tenant; Benachrichtigungsweg (SMS/Push/E-Mail) noch offen, welche Störungen dringend sind ebenfalls.
**Wer:** in K9 (Rollen und Rechte) mit `tenant-isolation-guard` ausarbeiten; Sirat entscheidet den Benachrichtigungsweg.

### Q17 · Haftung bei selbst gepflegten Allergenen und Steuersatz
**Warum wichtig:** Nur der Inhaber darf Preise, Allergene und Steuersatz ändern (Runde 13), mit deutlicher Warnung und Protokoll (Runde 3). Offen ist die Haftung, wenn der Inhaber selbst falsche Allergen- oder Steuerangaben pflegt.
**Ergänzung 2026-10-27 (AP-069):** Die Speisekarte der Annahme (`GET /api/menu`) zeigt **vorerst keine Allergene** (Entscheidung Sirat 2026-10-26); sie lassen sich später ohne Umbau ergänzen. Damit ist nur die Anzeige an der Annahme zurückgestellt — die Haftungsfrage bleibt für die anderen Kanäle (Telefon-KI, Website) und für die Pflege durch den Inhaber offen.
**Wer:** Anwalt.

### Q18 · Abschluss je Mitarbeiter am Tresen und mehrere Börsen
**Warum wichtig:** Am Tresen kassiert die zuständige Person (Annahme/Tresen); abends können **zwei Leute gleichzeitig** kassieren (Runde 12). Der Abschluss erfolgt **je Mitarbeiter**, jeder mit **eigener Börse** und eigenem Wechselgeld; zurückzugeben = Wechselgeld-Start + Summe der von dieser Person bar kassierten Beträge, der Inhaber bestätigt (Runden 8, 10, 12). Voraussetzung: Jedes Kassieren ist der kassierenden Person zugeordnet (Personenwechsel per PIN am geteilten Gerät → K10, Q11). Neben Lieferung fällt auch das Tagesgeschäft Abholung/Mitnehmen/Hier essen an. Ergänzt Q2. **Hinweis:** Mit fluvo wird jede Bestellung erstmals elektronisch erfasst — die fiskalische Behandlung muss **vor** Pilotstart geklärt sein. (Neutral: keine Aussage über die heutige Kassenführung.)
**Ergänzung 2026-09-21 (ADR 0007):** Der **Ablauf ist entschieden:** Abschluss **in zwei Schritten** — das System zeigt den zurückzugebenden Soll-Betrag (Server rechnet, wird nie überschrieben); der Mitarbeiter bestätigt ihn **oder** meldet einen abweichenden Betrag, und bei Abweichung ist ein **Kommentar Pflicht**; danach bestätigt der Inhaber in seinem Bereich (Code am Hauptgerät, keine Vertretung). Kassiert oder fährt der Inhaber selbst, **bestätigt er sich selbst** (als Selbstbestätigung protokolliert). **Offen bleibt die fiskalische Seite** → Steuerberaterin.
**Wer:** fiskalische Behandlung → Steuerberaterin.

---

Die Fragen Q19–Q21 stammen aus der Konzeptarbeit K1 (AP-003) vom 2026-09-21; Quellen sind die Mitschrift `docs/archiv/_gespraechsnotizen-K1.md` (Runden 15–26 und der Rat), das Gegenlesen `docs/archiv/_gegenlesen-K1.md` und ADR 0007 / 0008.

### Q19 · [FEST 17] und die Fahrer-App im App-Store
**Warum wichtig:** [FEST 17] sagt „PWA auf dem Privathandy, kein App-Store". Sirat will die spätere, eigene Fahrer-App (ADR 0008 — Fahrer-Teil nach dem ersten Piloten) im **App-Store** anbieten (Runde 26, Absicht, keine Entscheidung im Sinne des Briefings). Das kann nicht stillschweigend übernommen werden: Store-Hülle für eine Codebasis oder native App, Entwicklerkonten, Freigabeprozess, Update-Wege, Offline-Verhalten hängen daran.
**Beide Wege offen halten:** Kern-Befehle kanalneutral halten; die Fahrer-Oberfläche als **eigene App getrennt von der Annahme** bauen, damit sie später als PWA **oder** als Store-App ausgeliefert werden kann, ohne Umbau des Kerns.
**Wer:** `architect` bereitet die Folgen vor, Sirat entscheidet ausdrücklich (dann Briefing anpassen, eigener ADR). Fällig, **wenn die Arbeit an der Fahrer-App beginnt** — nicht vor dem ersten Piloten.

### Q20 · Stations-Exemplar des Liefer-Bons (Papier mit Name, Adresse, Rufnummer)
**Warum wichtig:** Im ersten Piloten druckt fluvo bei Lieferung zwei Bons (ADR 0008); ein Exemplar bleibt an der Annahmestation und trägt **Name, Adresse und Rufnummer**. Dieses Papier liegt **außerhalb der Löschfunktion** von fluvo — Aufbewahrungsdauer und Vernichtung müssen ins Löschkonzept und in die Einweisung des Restaurants, sonst sammeln sich Personendaten unkontrolliert.
**Ergänzung 2026-09-22 (K1, Runde 35):** Sirat: Die Stations-Zettel werden heute **abends gesammelt, nicht weggeworfen** — es entsteht also ein wachsender Papierstapel mit Name, Adresse, Rufnummer außerhalb der fluvo-Löschung. Damit wird eine **Aufbewahrungs- und Vernichtungsregel** zwingend (Frist, Wegschließen, Vernichtungsweg), sonst sammeln sich Personendaten unkontrolliert. Gemeinsam mit Q10 durch den Anwalt.
**Beide Wege offen halten:** Aufbewahrungsfrist und Vernichtungsweg als Vorgabe an das Restaurant formulieren, nicht in fluvo verdrahtet.
**Wer:** Anwalt (gemeinsam mit Q10), Umsetzung in der Einweisung des Restaurants (FA-20).

### Q21 · Offene Punkte aus dem Gegenlesen K1, die Sirat noch nicht beantwortet hat
**Warum wichtig:** Beim Gegenlesen der 20 Entwürfe blieben Fragen offen, die einzelne Fälle betreffen, aber noch keine Entscheidung haben. Gesammelt, damit keine beim Durchgehen verloren geht:
- **B18** — Wie beschreibt der Inhaber eine **Zone** (Liste von PLZ/Ortsteilnamen oder gezeichnete Fläche auf der Karte)? Am Handy ist Zeichnen mühsam. Technik danach: Q6.
- **B19** — **entfällt weitgehend durch ADR 0008:** Es gibt im ersten Piloten keinen Fahrer-Kassensturz und kein „Unterwegs", die ursprüngliche Frage (offene „nicht zustellbar"-Meldung / Bestellungen noch Unterwegs beim Kassensturz) hat damit keinen Gegenstand mehr; für die spätere Fahrer-App vorgemerkt.
- **B20** — Die **Testbestellung beim Onboarding** (FA-20) landet in Bestellungen, Bon, Zählung (FA-22) und später Kasse/TSE: Wie wird sie als Test gekennzeichnet bzw. wieder entfernt?
- ✅ **Eigener früherer Bestellschluss (FA-18):** entfällt — es gibt kein Bestellschluss-Feld mehr, früh schließen läuft über den Annahmestopp (ADR 0009, Runde 29).
- ✅ **Geänderter Bon / Storno-Bon bei Lieferung (FA-06/FA-11):** beantwortet — kein Storno-Bon (ADR 0009); der geänderte Bon wird der Annahme angeboten, nicht automatisch gedruckt, und kommt bei Lieferung in zwei Exemplaren, wenn gedruckt (Runden 31, 41).
- ✅ **Hand-Annahme während „gar nichts mehr" (FA-23):** beantwortet — Warnung mit „trotzdem anlegen", keine Sperre (Q23, Runde 39).
- ✅ **Neuer Fall „Schicht beginnen" (B3):** beantwortet — eigener Fall FA-19, im Schnitt (Runde 30).
- **Tagesübersicht / Log des Inhabers:** eigener Fall oder Teil von K10 (Inhaber-Bereich)?
- **Bestellhistorie „das Übliche" (FA-02):** mehrere Adressen, neue Adresse merken, „das Übliche" für Stammkunden.
- ✅ **Papier-Nachtrag nach Internetausfall (FA-14, Runde 45):** beantwortet (Runde 46) — es gibt **keine Karenzzeit** (Umstieg auf Papier praktisch sofort), und die auf Papier angenommenen **Bestellungen und das kassierte Bargeld** werden **nicht** nachgetragen ([ENTSCHIEDEN Sirat 2026-09-22, Variante B]). Abschluss/Abrechnung des Tages wartet bzw. läuft über die Zettel; der Abschluss je Mitarbeiter (FA-16) deckt nur die im System kassierten Beträge, das Papier-Bargeld liegt außerhalb. Fiskalische Seite → Q2. Pilot-Kriterien: Ausfalltage zählen nicht gegen fluvo → K11.
- **Onboarding-Reihenfolge ohne Wechselgeld-Schritt (FA-20, Runde 49):** Lesart Jarvis — Reihenfolge Stammdaten → Module → Rufnummer/KI → Drucker → Öffnungszeiten → Liefergebiet → Speisekarte → Mitarbeiter/PINs → Geräte registrieren → Testbestellung → **Übergabe an den Inhaber per E-Mail-Link**; der Wechselgeld-Schritt entfällt (ADR 0012). **Von Sirat zu bestätigen.** (Haftung bei selbst gepflegten Allergenen/Steuersatz aus FA-12 → siehe Q17, Anwalt.)
- **Schwelle „Annahme-Gerät nicht erreichbar → automatische KI-Pause" (FA-14/FA-13, Runde 45):** Ab welcher Dauer „nicht erreichbar" pausiert der Server die KI-Annahme automatisch? Als **Zahl festzulegen → K8** (technisch, nicht von Sirat); die Pause wird protokolliert und dem Betreiber im Monitoring (FA-22) angezeigt.
**Wer:** Sirat, beim Durchgehen der Fälle.

---

Q29 und Q30 waren die bei der Q13-Entscheidung (Runde 52, ADR 0015) **ausdrücklich nicht mitgeschlossenen** Rest-Unterpunkte aus dem K3-Zustandsmodell (`docs/konzept/modelle/zustand-bestellung.md`). Q27, Q28 und Q31 aus derselben Reihe sind beantwortet → [open-questions-erledigt.md](open-questions-erledigt.md).

### Q29 · Fahrer-Enden (Scan lösen, „nicht zustellbar", Bargeld-Kassensturz)
**Warum wichtig:** Die Fahrer-bezogenen Endübergänge und das Wieder-Lösen des Fahrer-Scans sind mit dem Fahrer-Teil **zurückgestellt** (ADR 0008) und gehören nicht in das Piloten-Zustandsmodell. Vorgemerkt für die spätere Fahrer-App (FA-08/09/10).
**Beide Wege offen halten:** Kern-Befehle kanalneutral; `orders.driver_id`/`payment_method` sind vorbereitet und bleiben im Piloten leer.
**Wer:** Sirat/`architect`, **wenn die Arbeit an der Fahrer-App beginnt** — nicht vor dem ersten Piloten.

### Q30 · Lebenszyklus des Restaurants (in Einrichtung → startklar ↔ gesperrt)
**Warum wichtig:** `tenants.status` (in Einrichtung / startklar / gesperrt) ist ein eigenes Zustandsmodell, **nicht** das der Bestellung — es gehört zu **K9 / FA-20 / FA-21**, nicht in das Bestell-Zustandsmodell K3. Im Datenwörterbuch ist `tenants.status` als Platzhalter geführt.
**Beide Wege offen halten:** Status als erweiterbare Literal-Union je Objekt; nicht mit dem Bestellstatus vermengen.
**Wer:** Sirat, ausarbeiten in K9 (Rollen/Rechte, FA-20/FA-21).

---

Q32–Q34 sind in AP-017 (Scheibe 1, Phase 5, 2026-10-06) als **akzeptierte Abweichungen bzw. Folgeaufgaben** entstanden — offene Punkte, keine Entscheidungen.

### Q32 · TLS zur Datenbank vor dem ersten Betrieb Pflicht
**Warum wichtig:** Im Piloten-Gerüst läuft die lokale PostgreSQL ohne TLS (nur `127.0.0.1`, nie aus dem Netz). Das wurde in AP-017 als Abweichung **akzeptiert** (von Sirat, 2026-10-06), gilt aber nur lokal: Sobald fluvo gegen eine echte, nicht-lokale Datenbank läuft, ist **TLS zur Datenbank Pflicht** — sonst liefen Zugangsdaten und Tenant-Daten unverschlüsselt. Vor dem ersten Betrieb umzusetzen und zu prüfen (Pool-Konfiguration `packages/db/src/pool.ts`).
**Beide Wege offen halten:** TLS-Parameter als Umgebungsvariablen vorsehen, nicht fest aus/ein verdrahten.
**Wer:** Sirat / `security-reviewer`, **vor dem ersten nicht-lokalen Betrieb**.

### Q33 · Eigene Test-DB `fluvo_test` statt lokaler `fluvo` für den Lösch-Schutz
**Warum wichtig:** Der Lösch-Schutz der DB-Tests (`assertLocalTestDatabase`) erlaubt destruktive Operationen (Tabellen verwerfen vor jedem Lauf) auf einer lokalen DB namens `fluvo` **oder** einer, die auf `_test` endet. Solange die Entwicklungs-DB `fluvo` heißt, baut der Test-Setup also die Entwicklungs-DB mit auf. **Sauberer:** eine eigene Test-DB `fluvo_test` nutzen und `fluvo` dem Entwickeln vorbehalten. Das braucht eine Änderung in Sirats lokaler `.env` (`PGDATABASE=fluvo_test` für Testläufe) — Agenten fassen `.env` nicht an.
**Wer:** Sirat (lokale `.env`).

### Q34 · `pnpm test:coverage` soll beide Testprojekte messen
**Warum wichtig:** `pnpm test:coverage` misst derzeit nur das Unit-Testprojekt (`--project unit`); der Kern-Code in `packages/db` (Event-Writer, `withTenant`) wird nur über die DB-Tests abgedeckt und fehlt damit in der Standard-Abdeckungszahl. Die Gesamtabdeckung geht vorläufig nur von Hand (`npx vitest run --coverage --coverage.include='packages/*/src/**'`, siehe `docs/entwicklung.md`). Folgeaufgabe: das Skript so einrichten, dass es beide Projekte misst.
**Wer:** Entwicklung (nächste passende Scheibe).

---

Q35–Q41 sind in AP-018 (Scheibe 2, Phasen 4/5, 2026-10-06) als **akzeptierte Abweichungen bzw. Folgeaufgaben** entstanden — offene Punkte, keine Entscheidungen. Aus dieser Reihe sind Q35, Q36 und Q40 beantwortet → [open-questions-erledigt.md](open-questions-erledigt.md).

### Q37 · Kategorie-Gruppierung und Varianten im Karten-Leseweg
**Warum wichtig:** `listMenuForOrdering` liefert in AP-018 bewusst nur eine flache Liste aktiver Artikel (`id`, `name`, `available`, Archiviertes ausgefiltert, Sortierung `sort_order, id`). Für KI-Prompt, Website und Annahme werden später **Gruppierung nach Kategorie** und die **Varianten/Preise je Artikel** im Leseweg gebraucht. Das wird **mit der jeweiligen Oberfläche** ausgearbeitet (welche Felder, welche Form), nicht vorab.
**Beide Wege offen halten:** Leseweg erweitern, wenn die erste konsumierende Oberfläche entsteht; die eine Karten-Wahrheit bleibt die API (Regel 9).
**Wer:** Entwicklung, mit der ersten konsumierenden Oberfläche (Voice/Website/Annahme).

### Q38 · Gebrandetes `Cents` statt roher `number`
**Warum wichtig:** `Cents` ist heute ein Alias auf `number`. Ein **gebrandeter** Typ (`number & { readonly __brand: 'Cents' }`) würde verhindern, dass versehentlich ein roher Euro-`number` oder eine Menge dort landet, wo Cent erwartet werden — der `type-design-analyzer` hat das in AP-018 als Verbesserung angemerkt (kein Blocker).
**Beide Wege offen halten:** Entscheidung über Branding zentral in `packages/schemas`; bei Einführung alle `Cents`-Stellen gleichzeitig umstellen.
**Wer:** `architect`.

### Q39 · Payload je Ereignistyp als diskriminierte Union
**Warum wichtig:** `order_events.payload` ist heute generisch (die Payload-Form je Ereignistyp wird im Event-Writer **nicht** geprüft, AP-017). Mit mehr Ereignistypen (AP-018 fügte `menu_item.*` hinzu) wächst der Nutzen einer **diskriminierten Union** `type → payload` als eine Definition je Datenform (`typescript.md`), geprüft am Eingang. Gehört zu K6 (Ereignis-Katalog) und wird mit den Bestell-Ereignissen in **AP-019** konkret.
**Beide Wege offen halten:** Payload-Schema je Typ zentral in `packages/schemas`, nicht je Aufrufstelle.
**Wer:** Entwicklung / `architect`, mit **AP-019 / K6**.

### Q41 · `OrderEventType` → `EventType` umbenennen?
**Warum wichtig:** Das Event-Log trägt seit AP-018 auch Ereignisse **ohne Bestellbezug** (`menu_item.created`/`.archived`/`.restored`/`.price_changed`/`.tax_rate_changed`/`.allergens_changed`/`.availability_changed` — ohne `order_id`/`seq`). Der Typname `OrderEventType` ist dafür zu eng; `EventType` träfe es besser. Reine Benennung, kein Verhalten — erwägen, wenn der Ereignis-Katalog in K6 ohnehin angefasst wird.
**Beide Wege offen halten:** Umbenennung an einer Stelle (`packages/schemas`), falls entschieden.
**Wer:** Entwicklung / `architect`, bei der nächsten Arbeit am Ereignis-Katalog (K6).

---

Q42–Q45 sind in AP-019 (Scheibe 3, Phasen 4/5, 2026-10-06) als **akzeptierte Abweichungen bzw. Folgeaufgaben** entstanden — offene Punkte, keine Entscheidungen. Q42 (FK `order_events → orders`) ist erledigt → [open-questions-erledigt.md](open-questions-erledigt.md); die dort vermerkte `VALIDATE CONSTRAINT`-Folgeaufgabe bleibt vor dem ersten echten Betrieb offen.

### Q43 · Validierung `tenants.timezone`/`business_day_cutoff` an der Schreibgrenze
**Warum wichtig:** `createOrder` liest `tenants.timezone` und `tenants.business_day_cutoff` für die Geschäftstag-Berechnung (`businessDateFor`). Beide werden heute **nicht** an einer Schreibgrenze auf Gültigkeit geprüft (gültige IANA-Zone, `HH:MM`), weil es **noch keinen Tenant-Schreibbefehl** gibt. Sobald ein solcher Befehl entsteht (Onboarding/Einstellungen, FA-20), müssen beide Felder dort mit Zod geprüft werden.
**Ergänzung 2026-10-22 (AP-072, `database-reviewer`):** Liegt `business_day_cutoff` in der **Umstellungsstunde** (02:00–02:59 Europe/Berlin), passen `businessDateFor` und `businessDayBoundsUtc` an den Umstellungstagen nicht zusammen (gemessen: Cutoff 02:30 → 2.910 falsche Minuten im Jahr; Cutoff 02:00 → 1.500). Endereignisse in dieser Stunde zählen dann zum falschen Tag. Die Validierung soll eine Tagesgrenze in der Umstellungsstunde **ablehnen** (oder `start` als ersten Zeitpunkt mit `businessDateFor == bd` definieren) — dazu ein Test mit Cutoff 02:30. Außerdem prüft `session-reads.ts` die Zeitzone nur als String (keine IANA-Prüfung wie `tenant.ts`) — eine kaputte Zeitzone würde in der App erst beim Anzeigen werfen (Rest aus AP-072).
**Beide Wege offen halten:** Validierung als Schema-Regel am künftigen Tenant-Schreibbefehl, nicht nachträglich verstreut.
**Wer:** Entwicklung / `architect`, sobald ein **Tenant-Schreibbefehl** entsteht (K9/FA-20).

### Q44 · `is_test` über `createOrder` setzbar machen
**Warum wichtig:** `orders.is_test` existiert (Default `false`), ist aber über `createOrder` **noch nicht setzbar**. Die Testbestellung beim Onboarding (FA-20, B20) muss als Test gekennzeichnet werden können, damit sie in Bon, Zählung und später Kasse/TSE als Test erkennbar bleibt bzw. fiskalisch außen vor bleibt (S2/Q2).
**Beide Wege offen halten:** `is_test` als Eingabefeld von `createOrder` ergänzen, Default bleibt `false`; die fiskalische Behandlung bleibt Q2/S2.
**Wer:** Entwicklung, mit der **Onboarding-Scheibe** (FA-20).

### Q45 · Löschweg Klasse a und Betroffenenrechte als eigene Scheibe
**Warum wichtig:** `order_customer_details` (Klasse a) wird in AP-019 getrennt angelegt, aber der **Löschweg** (ganze Zeile entfernen, Beleg bleibt) und die **Betroffenenrechte** (Auskunft, Löschung per Rufnummer, auch über `known_delivery_places`/`customers`) sind noch nicht gebaut. Das gehört in eine **eigene Scheibe**, zusammen mit den Löschfristen (Anwalt A1–A6, Q10).
**Beide Wege offen halten:** Löschung tabellen-/regelscharf (Klasse a), Beleg (b) bleibt; Fristen als Einstellung, nicht fest verdrahtet.
**Wer:** Entwicklung / `architect` / Sirat, eigene Scheibe nach den Kern-Scheiben (hängt an Q10/A1–A6).

---

Q46–Q48 sind in AP-020 (Scheibe 4, Phasen 4/5, 2026-10-06) als **akzeptierte Abweichungen bzw. Folgeaufgaben** entstanden — offene Punkte, keine Entscheidungen.

### Q46 · Zählt der Zonenbezug im 10-Jahres-Beleg als Personenbezug?
**Warum wichtig:** Eine Lieferbestellung trägt `orders.delivery_zone_id` (Klasse b, bleibt 10 Jahre). Nach Löschung der Kundendaten (Klasse a, `order_customer_details`) bleibt der Zonenbezug am Beleg stehen. Umfasst eine Zone **nur eine einzige PLZ**, grenzt der Zonenbezug den Lieferort so eng ein, dass er faktisch wieder auf einen kleinen Personenkreis zeigen könnte. Befund des `compliance-guard` in AP-020: Ist der verbleibende `delivery_zone_id` im GoBD-Beleg dann noch **personenbezugsfrei**, oder muss er bei der Kundenlöschung ebenfalls entfernt/vergröbert werden?
**Beide Wege offen halten:** `delivery_zone_id` ist nullable (Q22-Pfad); ein späterer Löschweg könnte ihn bei der Kundenlöschung mitnehmen, ohne den Beleg (Summe, Positionen, Gebühr) zu brechen.
**Wer:** Anwalt (gemeinsam mit Q10/A1–A6).

### Q47 · Pflegebefehl für Zonen und Öffnungszeiten (Fehlpflege beim Einrichten abfangen)
**Warum wichtig:** AP-020 legt die Stammdaten-Tabellen (`delivery_zones`, `delivery_zone_areas`, `opening_hours`, `closures`) mit der Laufzeitrolle **nur SELECT** an — es gibt noch **keinen** Schreib-/Pflegebefehl. Solange er fehlt, zeigt sich **Fehlpflege erst als Ablehnung beim Kunden**, nicht beim Einrichten (akzeptierte Abweichung AP-020, Phase 5). Der künftige Pflegebefehl braucht: INSERT/UPDATE-Grants; Validierung „keine Öffnungszeiten gepflegt", „Zone ohne Gebühr oder Mindestbestellwert" (→ sonst `delivery_unavailable`), `tenants.business_day_cutoff` fällt in **kein** Öffnungsfenster (FA-18-T12); `closures.note`; gültige Zeitzone (Q43). Fehlpflege soll **beim Einrichten** auffallen, nicht erst als Ablehnung beim Kunden.
**Beide Wege offen halten:** Validierung als Schema-/Domänenregel am künftigen Pflegebefehl, nicht nachträglich verstreut; Grants mit dem Befehl, nichts auf Vorrat.
**Ergänzung 2026-10-27 (AP-069):** Die Orte des Liefergebiets (`GET /api/delivery-places`) leiten ihren Anzeigenamen aus `delivery_zone_areas` ab (Ortsteil, sonst Ort aus der Straßenliste bzw. „PLZ …“; mehrfache Namen mit PLZ) — **keine neue Namensspalte, keine Migration** (Sirat 2026-10-26). Fehlpflege wird beim Lesen sichtbar statt erst beim Kunden: mehrdeutige oder kaputt gepflegte Gebiete und Orte in Zonen **ohne Gebühr oder Mindestwert** (`zone_incomplete`) fallen einzeln als **Pflege-Hinweis** unter `incomplete` heraus und stehen entprellt je Tenant im Log (Entwurf [ADR 0041](decisions/0041-lesewege-fehlpflege-einzeln-aussortieren.md)). Das ersetzt den Pflegebefehl nicht; die Anzeige der Hinweise in der Inhaber-Ansicht fehlt noch. Zu DB-Prüfregeln (leerer Zonenname, leere PLZ) siehe Q74.
**Wer:** Entwicklung / `architect`, eigene Scheibe (zusammen mit Oberfläche FA-17/FA-18/FA-20).

### Q48 · Q22-Ausnahmepfad (Handannahme außerhalb aller Zonen) als eigene FA-05-Scheibe
**Warum wichtig:** Q22 (beantwortet 2026-09-22) sieht vor, dass die **Annahme** per Ausnahme eine Lieferung an eine Adresse **außerhalb aller Zonen** anlegt — mit **manueller Liefergebühr** und einer Lieferzeit aus dem **15-Minuten-Raster**. AP-020 baut diesen Pfad **nicht**, hält ihn aber offen: `orders.delivery_zone_id` und `orders.delivery_fee_cents` sind **nullable**, der Pfad ist damit ohne Migration möglich. Gehört in eine **eigene FA-05-Scheibe**.
**Beide Wege offen halten:** Zone-Bezug und Gebühr nullable (umgesetzt); der Kern lehnt heute außerhalb aller Zonen mit `outside_delivery_area` ab — der Ausnahmepfad käme als eigener Eingang (Handannahme), nicht über `createOrder` `delivery`.
**Ergänzung 2026-10-29 (AP-070 D1/D1b):** Die Bestellung von Hand am Tablet kann jetzt **unter dem Mindestbestellwert** per Ausnahme anlegen (FA-05 4b, nur Person als Akteur, nur im Ereignisprotokoll; ADR [0040](decisions/0040-quoteorder-eine-rechnung.md) Nachtrag). **Außerhalb aller Zonen bleibt das Anlegen gesperrt** — die Oberfläche zeigt unter dem Feld „Ort“ immer den Ausweg „Nicht im Liefergebiet? Als Abholung aufnehmen“ (Sirat 2026-10-28). Diese Frage bleibt damit unverändert offen.
**Wer:** Entwicklung / `architect` / Sirat, eigene FA-05-Scheibe.

---

Q49 ist in AP-022 (Scheibe 6, Phase 5, 2026-10-08) als **Folgeaufgabe** entstanden — ein offener Punkt, keine Entscheidung.

### Q49 · Konvention der Ergebnis-Typen vereinheitlichen (TS-Typ vs. Zod-Schema)
**Warum wichtig:** Die Kern-Befehle liefern typisierte Ergebnis-Unionen, aber **uneinheitlich definiert**: `createOrder` (AP-019) führt sein `CreateOrderResult` als **reinen TypeScript-Typ**, die neuen Befehle `advanceOrder`/`cancelOrder` (AP-022) führen `AdvanceOrderResult`/`CancelOrderResult` als **Zod-Schema** (mit `z.infer`). Beide Wege funktionieren, aber zwei Konventionen für dieselbe Sache erschweren das Lesen und die nächste Scheibe. Ergebnisse werden an der Grenze **nicht** erneut geparst (sie entstehen im Kern, nicht als Eingabe) — ein Zod-Schema ist dafür streng genommen nicht nötig; umgekehrt gibt ein Schema eine zentrale, eine-Definition-je-Datenform-Fassung. **Kleine Entscheidungsvorlage:** eine Konvention wählen (reiner TS-Typ **oder** Zod-Schema für Ergebnis-Unionen) und die Abweichler bei nächster Berührung angleichen.
**Beide Wege offen halten:** Entscheidung zentral; die bestehende Form nicht einzeln umbauen, bevor die Konvention feststeht.
**Wer:** Entwicklung / `architect` / `type-design-analyzer`, bei der nächsten Arbeit an den Kern-Befehlen (AP-023).

---

Q50 ist in AP-024 (Scheibe 8, Plan Phase 1 / ADR 0023 Punkt 11, 2026-10-12) als **K6-Frage** entstanden — ein offener Punkt, keine Entscheidung.

### Q50 · Verhalten von `createOrder` für einen bereits geschlossenen Geschäftstag
**Warum wichtig:** Mit AP-024 kann ein Geschäftstag per `closeBusinessDay` bewusst geschlossen werden (`business_day_closings`, `unique (tenant_id, business_date)`). Offen ist, was passiert, wenn danach noch eine Bestellung für **genau diesen** `business_date` entsteht — etwa ein spät nachgetragener Tresen-Fall oder eine Vorbestellung, deren Fälligkeit in einen bereits geschlossenen Tag fällt. AP-024 löst das **nicht**: `createOrder` prüft `business_day_closings` nicht und der Advisory-Lock sichert nur Storno/Änderung ↔ Tagesabschluss, nicht die Neuanlage. Varianten: Ablehnung (`day_closed`), Zuordnung zum nächsten offenen Tag, oder Wieder-Öffnen des Tages mit Protokoll.
**Beide Wege offen halten:** `orders.business_date` wird bei Anlage fest aus der Fälligkeit gesetzt; eine spätere Prüfung gegen `business_day_closings` ist additiv möglich, ohne das Datenmodell zu brechen.
**Wer:** Entwicklung / `architect` / Sirat, in **K6** (zusammen mit dem Ereignis-Katalog).

---

Q51 ist im Gespräch Sirat/Jarvis (2026-10-12, AP-025) entstanden — ein offener Punkt, keine Entscheidung. **Nummern-Hinweis:** ADR 0024 §6 schlägt Q51–Q67 als WhatsApp-Kandidaten vor; diese sind **nicht eingetragen**. Da Q51–Q55 jetzt hier vergeben sind, müssen die ADR-0024-Kandidaten bei ihrer Eintragung **ab Q56** umnummeriert werden.

### Q51 · Kontoinhaberschaft Meta/Twilio und Auftreten als Dienstleister vor Gründung
**Warum wichtig:** WhatsApp (Meta) und Telefonie (Twilio) brauchen Konten mit einem rechtlichen Inhaber. Sirat meldet ein **eigenes Gewerbe (Einzelunternehmen)** an; die Konten bei Meta/Twilio laufen damit auf **fluvo**, nicht auf den Piloten. fluvo tritt dem Piloten damit schon vor einer Kapitalgesellschaft als Dienstleister gegenüber.
**Offen (Anwalt):**
- **AVV-Vorlage für den Piloten** (fluvo als Auftragsverarbeiter) — Wortlaut und Zulässigkeit für das Einzelunternehmen.
- Ob ein **späterer Wechsel zur UG** eine **neue Meta-Verifizierung** erzwingt (Vault-Hinweis Q18 — Rechtsform liegt auf dem kritischen Pfad).
**Bauvorgabe (kein Rechtsvorbehalt):** Für Tests wird **nie** die bestehende WhatsApp-Nummer des Piloten genutzt — sonst wandert die Nummer aus seiner App an die API und steht ihm dort nicht mehr zur Verfügung. Für den Test immer eine **neue** Nummer.
**Herkunft:** Gespräch Sirat/Jarvis 2026-10-12, AP-025; hängt an ADR 0024 (WhatsApp, Entwurf) und Vault Q18.
**Wer:** Anwalt (AVV, Verifizierung bei Rechtsformwechsel); Sirat (Gewerbeanmeldung, Nummernwahl für Tests).

---

Q52 ist in AP-026 (Scheibe 9, Phasen 4/5, 2026-10-13) als **Folgeaufgabe** entstanden — ein offener Punkt, keine Entscheidung.

### Q52 · Fehler-Sichtbarkeit und Härtung der HTTP-Grenze vor Internet-Deployment
**Warum wichtig:** AP-026 baut den ersten Fastify-Eingang. Zwei Punkte bleiben bewusst draußen und werden **vor dem ersten nicht-lokalen Betrieb** fällig:
- **Fehler-Sichtbarkeit (Sentry):** Der 500er-Pfad des Error-Handlers ist heute ungetestet und es gibt keine Fehlerüberwachung. **Sentry (EU-Region)** wäre ein **neuer Unterauftragsverarbeiter** (security.md: neuer externer Dienst → Rückfrage + Eintrag) — **ja/nein/wann?** Falls ja: nur personenfreie Ereignisse/IDs, keine Payloads, kein PIN/Token, EU-Standort, AVV. Falls nein: welche Alternative (strukturierte personenfreie Logs, eigenes Aggregat)?
- **Rate-Limit (hier mit aufgenommen statt eigener Frage):** `/auth/login` und `/devices` haben heute **kein HTTP-Rate-Limit** (akzeptierte Abweichung AP-026; Schutz heute: PIN-Sperre 5/5 min + Betreiber-Schlüssel-Entropie ≥ 32 Zeichen). Ein Drossler (`@fastify/rate-limit` o. Ä.) wäre eine **neue Abhängigkeit** — vor einem Internet-Deployment als eigene kleine Scheibe nachzuziehen, zusammen mit engen CORS/Sicherheits-Headern (bereits gesetzt). Bewusst **bei Q52 gebündelt**, weil beide Punkte dieselbe Auslösebedingung haben (HTTP-Grenze vor dem öffentlichen Betrieb härten) und so keine Nummer gegen die ADR-0024-WhatsApp-Kandidaten kollidiert.
**Beide Wege offen halten:** Error-Handler und Rate-Limit-Hook so bauen, dass ein Monitoring-/Drossel-Adapter additiv eingehängt werden kann, ohne die Routen umzubauen; kein externer Dienst ohne Sirats Ja.
- **Wiederholungen sichtbar machen (Nachtrag AP-030):** Eine späte Wiederholung von `createOrder` liefert jetzt die bestehende Bestellung mit HTTP 201 statt eines 500ers — gewollt, aber damit ist ein auffälliger Fall (Wiederholung gegen eine stornierte oder beendete Bestellung) nirgends mehr sichtbar. Sobald es Fehler-Sichtbarkeit gibt: ein personenfreies Signal (Tenant-ID, Bestell-ID, Status) für solche Wiederholungen mitnehmen. Vor dem Anschluss der Telefon-KI außerdem festlegen, dass ein Idempotenz-Schlüssel nie für eine inhaltlich andere Bestellung wiederverwendet wird (Skill `fluvo-voice`).
- **Rate-Limit teilweise umgesetzt (Nachtrag AP-063, [ADR 0036](decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md) D2):** `/api/auth/login` und `/api/auth/people` haben jetzt eine **prozesslokale In-Memory-Drossel** (ohne neue Abhängigkeit, kein Redis; Schlüssel = Hash des Geräte-Tokens, Speicher begrenzt mit Verdrängung + globalem Deckel, Uhr hereingereicht, 429; Warnung im Log beim globalen Deckel). Damit ist die bei AP-026 akzeptierte Abweichung (a) „kein HTTP-Rate-Limit" für diese beiden Pfade im Ein-Instanz-Piloten (ADR 0035) geschlossen. **Weiter offen:** die Drossel ist **nur prozesslokal** — vor **Mehr-Instanz-Betrieb** oder dem **ersten Internet-Deployment** ist ein geteilter/Proxy-seitiger Schutz nachzuziehen (ADR 0036 „Wann neu bewerten"); Sentry/Fehler-Sichtbarkeit bleibt unverändert offen.
- **Lese-Routen ohne Drossel + Fehler-Log je unvollständiger Bestellung (Nachtrag AP-065):** Die neuen Lesewege der Bestellübersicht (`GET /api/orders?view=open|done`, `GET /api/orders/:id`) haben **keine** Drossel (akzeptierte Abweichung AP-065; dieselbe Auslösebedingung wie oben — HTTP-Grenze vor dem öffentlichen Betrieb härten). Außerdem wird je **unvollständiger** Bestellung bei **jedem** Abruf ein Fehler geloggt; das wird **laut**, sobald die Übersicht regelmäßig neu lädt — in **AP-066** zu reduzieren (Log nur einmal bzw. niedriger beim Neuladen).
- **Suche nach dem Rufnummern-Ende (Nachtrag AP-072, `security-reviewer`, 2026-10-22):** `POST /api/orders/search` hatte in Scheibe A keine Drossel (ein Aufruf kostet etwa zwei Tageslisten). **Umgesetzt in AP-072 D1 (2026-10-22, gemergt 2026-10-23):** Drossel je Gerät 30/min, je Mandant 300/min, global 6.000/min, `Retry-After` ([ADR 0036](decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md), Nachtrag 2026-10-23). **Weiter offen:** wie oben nur prozesslokal; die übrigen Lesewege (`GET /api/orders?view=…`, `GET /api/orders/:id`, `GET /api/orders/:id/history`) bleiben ohne Drossel; sobald Rollen **ohne** Rufnummern-Recht entstehen (Küche, Fahrer), muss die Suche rollengebunden werden — heute sehen beide Rollen die Rufnummer ohnehin im Detail.
- **Lesewege der Handannahme (Nachtrag AP-069, 2026-10-27):** Vorschau (`POST /api/orders/preview`), Artikelsuche (`POST /api/menu/search`) und Straßensuche (`POST /api/streets/search`) haben **je eine eigene Drossel** je Gerät, Mandant und global (Muster ADR 0036; nicht die Instanz der Rufnummernsuche). Standardwerte in `apps/api/src/app.ts` je 60/min je Gerät, 600/min je Mandant, 6.000/min global; sie sind eine Annahme und im Pilot-Betrieb zu beobachten. `GET /api/menu` und `GET /api/delivery-places` sind wie die übrigen Lese-Routen ohne Drossel. **Weiter offen:** wie oben nur prozesslokal.
- **Fehler der Tablet-App (Nachtrag 2026-10-28):** Für `apps/web-staff` im Browser eigene Frage [Q76](#q76--die-tablet-app-meldet-fehler-an-keine-fehlerüberwachung); am besten zusammen mit dieser entscheiden.
- **Öffentliche Erreichbarkeitsprüfung (Nachtrag 2026-10-30, AP-070 E-b1, [ADR 0045](decisions/0045-verbindungs-und-stoerungserkennung-tablet-app.md)):** `GET /api/health` ist ohne Anmeldung erreichbar und berührt jetzt die Datenbank (`select 1`). Schutz prozesslokal: Single-Flight, 1-s-Merker, Bremse **120/min je IP ohne globalen Deckel**, gebremst → gemerktes Ergebnis statt 429. **Vor dem ersten Internet-Deployment** (ADR 0035, Nachtrag 2026-10-30): `trustProxy` eng auf die Proxy-Adresse, Bremsschlüssel bei IPv6 auf /64, [AP-076](arbeitspakete/AP-076-db-verbindung-verwerfen.md) (kaputte DB-Verbindungen verwerfen; Fehler ruhender Pool-Verbindungen landen bisher nur auf stderr, nicht im API-Log).
**Herkunft:** AP-026 (Phase 4 Runde 1 `security-reviewer`, Phase 5 akzeptierte Abweichungen a/b); Nachtrag AP-030 (`silent-failure-hunter`); Nachtrag AP-063 (Drossel umgesetzt, ADR 0036 D2); Nachtrag AP-065 (Lese-Routen ohne Drossel, Fehler-Log je unvollständiger Bestellung); Nachtrag AP-072 (Such-Drossel).
**Wer:** Sirat (Sentry ja/nein, neuer Unterauftragsverarbeiter) / Entwicklung / `security-reviewer`, **vor dem ersten nicht-lokalen Betrieb**.

---

Q53 ist in AP-028 (Design-Framework, 2026-10-13) entstanden — ein offener Punkt, keine Entscheidung.

### Q53 · Pilot-Handgerät: Modell, Bildschirmdiagonale, Auflösung
**Warum wichtig:** Das Design-System „Fokus“ (ADR 0032) ist auf Tablet quer **1280 × 800** als Hauptfall ausgelegt, mit 800 und 360 px als weiteren Breiten und Tippzielen von 52 px (in Bestellzeilen 44 px). Ein abweichendes Display kann Lesbarkeit und Zeilenhöhe verschieben — erst mit dem realen Gerät prüfbar. *(Ursprünglich aus AP-028 mit dem inzwischen archivierten Design-Framework.)* Das Gerät bestimmt zugleich den Druckweg (AP-002: Android-Handgerät mit eingebautem 58-mm-Drucker).
**Beide Wege offen halten:** Maße nur über die Tokens in `docs/konzept/oberflaechen/design-system/tokens.css` führen, nicht je Screen verdrahten; am realen Gerät nachjustieren.
**Ergänzung 2026-10-15 (AP-031):** Vom realen Gerät hängt jetzt auch die **safe-area** des unten fixierten `ActionBar`-/`ItemPicker`-Fußes ab (unterer Rand, Gesten-/Navigationsleiste) — am realen Gerät mitzuprüfen.
**Herkunft:** AP-028 „Braucht von Sirat" (Design-Framework archiviert 2026-10-16, ADR 0031 — die Gerätefakten gelten weiter, die Token-Bezüge nicht).
**Wer:** Sirat — **Foto vom Typenschild angefragt 2026-10-13** (Modell, Bildschirmdiagonale, Auflösung); gemeinsam mit AP-002 (Gerät/Druck) und dem Design-System „Fokus“ (Maße).
**Teilantwort Sirat 2026-10-16 (AP-036):** Annahme-Gerät ist ein **Android-Tablet statt des Handgeräts**, Klasse 11 Zoll, 1920 × 1200 px (Beispiel Samsung Galaxy Tab A9+; ≈ 1280 × 800 CSS-Pixel quer). Das genaue Modell beim Piloten ist noch offen. **Folgen:** Annahme wird quer mit mehreren Bereichen nebeneinander entworfen; der Druckweg aus AP-002 (Handgerät mit eingebautem 58-mm-Drucker) ist neu zu klären, weil das Tablet keinen Drucker hat.

---

Q54 und Q55 sind in AP-029 (Codebase aufräumen, 2026-10-15) als **Folgeentscheidungen** entstanden — offene Punkte, keine Entscheidungen.

### Q54 · 18 ungeparste `*ResultSchema` behalten oder streichen?
**Warum wichtig:** In `packages/schemas` liegen 18 `*ResultSchema`, die von **keinem Produktionscode** geparst werden (9 nur von Tests, 9 von niemandem). Ergebnis-Typen der Kern-Befehle entstehen **im Kern** und werden an der Grenze nicht erneut geparst (keine Eingabe) — ein Zod-Schema ist dafür nicht nötig (vgl. Q49, Konvention TS-Typ vs. Zod-Schema). Offen: behalten als **Vertragsdokumentation** einer Datenform an einem Ort (`typescript.md`, „eine Definition je Datenform") oder streichen, weil ungenutzter Code das Lesen und die nächste Scheibe belastet. Die Entscheidung hängt an Q49 (eine Konvention für Ergebnis-Unionen).
**Beide Wege offen halten:** Entscheidung zentral in `packages/schemas` zusammen mit Q49; nicht einzeln umbauen, bevor die Konvention feststeht.
**Herkunft:** AP-029 „Offen / Folge-Scheiben".
**Wer:** Entwicklung / `type-design-analyzer`, gemeinsam mit Q49.

### Q55 · Ruhende Agenten und Skills behalten, als ruhend kennzeichnen oder entfernen?
**Warum wichtig:** Vier Agenten/Skills beschreiben Muster, die der Pilot **nicht** nutzt: `react-reviewer` und `a11y-architect` (noch keine Oberflächen-Scheibe gebaut), `fluvo-printing` (setzt **Star CloudPRNT** voraus — laut AP-002 hat der Pilot **keinen Star-Drucker**, sondern ein Android-Handgerät mit eingebautem 58-mm-Drucker) und `fluvo-offline-pwa` (verlangt eine **Offline-Warteschlange** — ADR 0013 sieht im Piloten **Papier** statt Offline-Warteschlange vor). Ruhende, fachlich überholte Anweisungen können einen Agenten ohne Vorwissen in die falsche Richtung lenken. Offen: behalten (für die spätere Website/Fahrer-App bzw. Nicht-Pilot-Betreiber), **als ruhend kennzeichnen** (Hinweis „nicht im Piloten-Schnitt, siehe AP-002/ADR 0013") oder entfernen.
**Beide Wege offen halten:** Entscheidung je Datei getrennt; `fluvo-printing`/`fluvo-offline-pwa` sind am engsten an überholte Pilot-Annahmen gebunden (AP-002, ADR 0013), die Reviewer-Agenten an die noch ausstehende erste Oberflächen-Scheibe.
**Herkunft:** AP-029 „Braucht von Sirat" / Übergabe 2026-10-15.
**Wer:** Sirat, ohne Eile.

---

Q56 ist in AP-031 (Design-Framework verfeinern, 2026-10-15) entstanden — ein offener Punkt, keine Entscheidung.

### Q56 · Impeccable-Detektor und Design-Hooks im ersten Oberflächen-Code-AP?
**Stand 2026-10-18 ([ADR 0032](decisions/0032-design-system-fokus.md)):** Mit dem Design-System „Fokus“ ist der Neuanfang aus ADR 0031 abgeschlossen; es gibt wieder ein verbindliches Design-System (Werte-Quelle `docs/konzept/oberflaechen/design-system/tokens.css`, Regeln in der dortigen `README.md`). ADR 0032 entscheidet die Impeccable-Detektor-/Hook-Frage **nicht** — sie bleibt für den ersten Oberflächen-Code-AP offen; der eigene Zaun-1-Hook gegen freie Werte ist weiter geplant, jetzt gegen `tokens.css` statt gegen das archivierte `design-system.md`. (Impeccable wurde zwischen dem 16.–18.10. als einmaliges Prüfwerkzeug beim Variantenvergleich eingesetzt, nicht als dauerhafte Abhängigkeit — ADR 0032.) Die Frage war am 2026-10-16 als „gegenstandslos" geführt (Design archiviert); mit ADR 0032 ist sie wieder offen.
**Warum wichtig:** Impeccable (Apache-2.0) bringt ein festes Prüfprogramm mit rund 60 Regeln gegen typische KI-Gestaltungsmuster und Abweichungen vom Design-System, als Kommandozeile (CI-fähig, Exit-Codes) und als Claude-Hooks nach jeder Änderung an Oberflächen-Dateien. Das deckt sich mit Zaun 1 aus `design-system.md` § 7 („Hook gegen freie Werte"). Sinnvoll erst, wenn es Oberflächen-Code gibt.
**Bedenken:** lädt beim ersten Start ein fertiges Programm aus dem Netz und führt es aus (neue Abhängigkeit); der Skill ruft bei neuen Entwürfen den Dienst impeccable.style auf und sendet ohne Abschaltung anonyme Nutzungsdaten (abschaltbar: `DO_NOT_TRACK=1`, `"telemetry": false`); legt eine eigene `DESIGN.md` an — Gefahr einer zweiten Quelle neben `design-system.md`.
**Beide Wege offen halten:** Die Regeln sind als Wissen bereits in `design-system.md` § 7b übernommen (AP-031 Stufe 0); der eigene Zaun-1-Hook bleibt geplant. Ob zusätzlich der Detektor läuft — nur Kommandozeile/CI oder auch Hooks, Telemetrie aus, ohne eigenen Skill —, entscheidet Sirat im ersten Oberflächen-Code-AP.
**Herkunft:** AP-031, Analyse 2026-10-15 (impeccable.style, github.com/pbakaus/impeccable).
**Wer:** Sirat (neue Abhängigkeit) / `security-reviewer` (heruntergeladenes Programm), **im ersten Oberflächen-Code-AP**.

---

Q57 ist aus AP-033/AP-034 (Straßenliste, 2026-10-15) entstanden — ein offener Punkt, **kein Bau-Blocker**. **Nicht juristisch geprüft:** Dies ist eine Einschätzung aus dem Lesen der Lizenztexte, keine Rechtsberatung.

### Q57 · ODbL und die OSM-Straßentabelle: greift Share-Alike, und welcher Hinweis ist Pflicht?
**Frage:** fluvo hält eine aus OpenStreetMap abgeleitete Straßentabelle (Straße, Ort, Ortsteil, PLZ; ADR 0029) in der eigenen Datenbank und zeigt daraus in der Staff-App Straßenvorschläge. Muss fluvo diese Tabelle unter der ODbL 1.0 weitergeben (Share-Alike)? Welchen Quellenhinweis braucht es wo? Was ändert sich, wenn die Restaurant-Website später Vorschläge zeigt?

**Einschätzung (nicht juristisch geprüft):**
1. **Die Tabelle ist sehr wahrscheinlich eine „Derivative Database".** Ein deutschlandweiter, systematischer Auszug aller Straßen (~1–1,5 Mio. Zeilen) ist „Substantial" (Menge oder Qualität, ODbL §1.0). Die OSMF-Leitlinie „Substantial" nennt als unbedenklich nur < 100 Features einmalig oder nicht-systematisch bzw. Gebiete bis ca. 1.000 Einwohner; wiederholte kleine Auszüge zählen als ein großer. Der vierteljährliche Komplettimport liegt weit darüber. Die Normalisierung zu einer Tabelle ist eine „arrangement/adaptation" im Sinn der Definition.
2. **Share-Alike (§4.4) greift nur bei „Publicly Use".** „Publicly" heißt: gegenüber Personen außer fluvo oder Personen unter fluvos Kontrolle (§1.0). Rein interne Nutzung löst §4.4 nicht aus; das Speichern und Verknüpfen der Tabelle in der eigenen DB allein ist keine Weitergabe.
3. **Kritischer Punkt: die Restaurant-Mitarbeiter.** Die Vorschläge in der Staff-App sehen Beschäftigte von Restaurants, also Dritte außerhalb von fluvo. Ob sie „unter fluvos Kontrolle" stehen, ist zweifelhaft (eigene Rechtsträger, nur Kunden) — die Annahme „nur interner Gebrauch" ist daher **nicht sicher**. Ich würde sie nicht als belastbar führen.
4. **Was dann gilt: eher „Produced Work", aber mit Folgen.** Ein einzelner Vorschlag, der auf dem Bildschirm erscheint, ist Ergebnis, nicht zur Extraktion der Originaldaten gedacht — das spricht für „Produced Work" (OSMF-Leitlinie „Produced Work"; Leitlinie „Geocoding": einzelne Ergebnisse und nicht-systematische Sammlungen von Namen/Adressen sind kein „Substantial"-Auszug und lösen kein Share-Alike aus). **Aber:** §4.6 verlangt bei öffentlicher Nutzung eines Produced Work *aus einer Derivative Database* zusätzlich ein Angebot der abgeleiteten Datenbank (oder der Änderungsdatei) in maschinenlesbarer Form. Die Leitlinie „Geocoding" deckt dies nur, solange keine Kopie der Datenbank im Hintergrund liegt; hier liegt sie. Darum ist 4.6 das eigentliche Risiko, nicht 4.4.
5. **Reichweite von Share-Alike ist klein.** Betroffen wäre nur die Straßentabelle selbst. Bestellungen, Zonen, Speisekarten u. a. bleiben getrennt (§4.5: Produced Work bzw. unabhängige Datenbanken als „Collective Database"; OSMF-Leitlinien „Collective Database" und „Horizontal Map Layers"), solange wir keine eigenen Daten *in* die Straßentabelle schreiben. Der Join zur Laufzeit gegen `delivery_zone_areas` ist ein Abfrageergebnis, keine Vermischung der Tabellen — von einem Anwalt bestätigen lassen.
6. **Der Quellenhinweis ist in jedem Fall Pflicht,** sobald Vorschläge Dritten angezeigt werden (§4.3, „Notice for using output"; Leitlinie „Geocoding": Anwendungen, die OSM-Geocoder/-Daten einsetzen, müssen OSM nennen). Form laut OSMF-Attribution-Guidelines: Text „OpenStreetMap" bzw. „© OpenStreetMap-Mitwirkende", Verweis auf die Lizenz (Link auf openstreetmap.org/copyright), **sichtbar nahe am Inhalt ohne Klick**, plus ein erreichbarer Ort mit Herkunft und Lizenz.

**Je Oberfläche:**
| Oberfläche | Wer sieht es | Hinweis | Weitere Folge |
|---|---|---|---|
| Staff-App (Annahme) | Restaurant-Personal (Dritte) | Kleiner Text unter/neben dem Adressfeld „© OpenStreetMap-Mitwirkende" mit Link zur Lizenz; zusätzlich Eintrag in „Über/Lizenzen" | §4.6-Angebot vorsorglich erfüllen (s. Empfehlung) |
| Restaurant-Website (später) | Endkunden, öffentlich — eindeutig „Publicly" | wie oben, sichtbar am Feld; außerdem Impressum-/Datenschutz-Seite | Share-Alike-/§4.6-Frage ist dann nicht mehr ausweichbar; **Abruf-Schnittstelle muss gedrosselt sein** (Rate-Limit, keine Massenabfrage), sonst wird die Liste öffentlich ausleitbar |

**Was ein Anwalt bestätigen müsste:**
- Sind Restaurant-Mitarbeiter gegenüber fluvo „Publicly" (§1.0, „under Your control")?
- Ist eine Anzeige einzelner Vorschläge ein „Produced Work", obwohl die vollständige Tabelle dahinter steht — und löst das §4.6 aus?
- Reicht es, den Import-CSV (Straße, Ort, Ortsteil, PLZ, Quelle, Stand) plus Importskript zum Download anzubieten, um §4.4/§4.6 zu erfüllen? Genügt „Quelle/Stand" je Zeile als Herkunftsnachweis?
- Bleibt die übrige fluvo-Datenbank unberührt, wenn Vorschläge per Join mit eigenen Tabellen verknüpft werden (Collective Database)?
- Wirkt sich die PLZ-Zuordnung aus, falls sie aus einer anderen Quelle als OSM stammt (andere Lizenz)?

**Empfehlung:**
1. **Bauen wie geplant (AP-034), nicht blockieren.** Vorsichtshalber so behandeln, *als ob* Dritte die Vorschläge sehen — nicht auf „nur intern" verlassen.
2. **Quellenhinweis von Anfang an** unter dem Adressfeld der Staff-App und auf einer Lizenzseite (Text und Link wie oben). Kostet nichts, ist in jedem Szenario Pflicht.
3. **Tabelle sauber trennen:** nur öffentliche OSM-Spalten plus `quelle`/`stand`, keine eigenen oder Kundendaten hinein (deckt sich mit ADR 0029). Dann ist ein Share-Alike-Fall auf diese Tabelle beschränkt.
4. **Vorsorglich §4.6 erfüllen,** weil es billig ist: den Import-CSV samt Importskript und Stand als ODbL-Datei zum Abruf bereitstellen (Ort noch zu entscheiden). Die Daten sind öffentlich und enthalten keine Geschäftsgeheimnisse; vorher mit Anwalt klären, nicht aus dem Bauch veröffentlichen.
5. **Vor der Website-Scheibe** die Anwaltsfragen klären und die Abruf-Schnittstelle drosseln.
6. **Rückfall:** Die Quelle ist laut ADR 0029 hinter dem neutralen CSV-Format austauschbar (Regel 10); sollte die ODbL nicht passen, kann eine amtliche Straßenliste (andere Lizenz) einspringen.

**Fundstellen (zuletzt gelesen 2026-10-15; Wortlaut gegen das Original prüfen):**
- ODbL 1.0, Volltext: https://opendatacommons.org/licenses/odbl/1-0/ — §1.0 Definitionen (Derivative Database, Produced Work, Publicly, Substantial, Use), §4.3 Hinweis bei Produced Work, §4.4 Share-Alike, §4.5 Grenzen von Share-Alike, §4.6 Zugang zu Derivative Databases.
- OSMF Community Guidelines (Übersicht): https://osmfoundation.org/wiki/Licence/Community_Guidelines — dort „Produced Work", „Substantial", „Geocoding", „Collective Database", „Horizontal Map Layers".
- „Substantial": https://osmfoundation.org/wiki/Licence/Community_Guidelines/Substantial_-_Guideline
- „Produced Work": https://osmfoundation.org/wiki/Licence/Community_Guidelines/Produced_Work_-_Guideline
- „Geocoding": https://osmfoundation.org/wiki/Licence/Community_Guidelines/Geocoding_-_Guideline
- Attribution: https://osmfoundation.org/wiki/Licence/Attribution_Guidelines
- Hinweis: Die Leitlinien sind Auslegungshilfen der OSMF, keine Gerichtsentscheidungen. Die Abschnittsnummern und Zitate habe ich aus abgerufenen Seitenzusammenfassungen übernommen — vor der Anwaltsrunde im Originaltext gegenlesen.

**Beide Wege offen halten:** Tabelle und Import bleiben austauschbar (ADR 0029); Hinweis und ggf. Bereitstellung sind nachträglich ergänzbar.
**Ergänzung 2026-10-27 (AP-069):** Die Straßenvorschläge sind jetzt über HTTP erreichbar (`POST /api/streets/search`, gedrosselt, Präfix nur im Body nach ADR 0038). Der Quellenhinweis liegt als Konstante `OPENSTREETMAP_ATTRIBUTION` („© OpenStreetMap-Mitwirkende“ + Link) in `packages/schemas/src/street.ts`; **sichtbar ist er noch nirgends** — er muss mit AP-070 unter das Adressfeld der Oberfläche, sobald Vorschläge angezeigt werden (L61). Die Rechtsfragen oben bleiben unverändert offen.
**Ergänzung 2026-10-29 (AP-070 D2, in `main` mit PR #39):** Der Quellenhinweis ist jetzt **sichtbar** — als feste Fußzeile im Vorschlagsfeld der Straße, sobald mindestens ein Vorschlag angezeigt wird, Text aus `OPENSTREETMAP_ATTRIBUTION`, als Link in neuem Tab (Sirat). Der Link ist im Combobox-Muster nicht per Tab-Taste erreichbar (`tabIndex=-1`, benannte Abweichung WCAG 2.1.1; Sirats ausdrückliches Ja steht aus); vorgeschlagen ist eine eigene Seite „Lizenzen / Datenquellen“ als Folgescheibe — sie wäre zugleich der „erreichbare Ort mit Herkunft und Lizenz“ aus Punkt 6. Sirat hat sich den Hinweis am 2026-10-29 erklären lassen; die Rechtsfragen oben liegen **weiter beim Anwalt**.
**Herkunft:** AP-033 / AP-034, ADR 0029 („Wann neu bewerten": ODbL-Prüfung).
**Wer:** Sirat → Anwalt (Gesamtfrage gemeinsam mit den übrigen Rechtsfragen); `compliance-guard` vor der Website-Scheibe.

---

Q59–Q61 sind aus AP-037 / [ADR 0032](decisions/0032-design-system-fokus.md) (Design-System „Fokus“, 2026-10-18) entstanden — offene Punkte, keine Entscheidungen; Q58 ist beantwortet (→ `open-questions-erledigt.md`).

### Q59 · Schrift Nunito im Produkt selbst hosten (DSGVO)
**Warum wichtig:** Das Design-System „Fokus“ nutzt die Schrift Nunito. Wird sie zur Laufzeit von einem externen CDN (z. B. Google Fonts) geladen, überträgt der Browser die IP-Adresse der Nutzer an Dritte — DSGVO-kritisch. ADR 0032 hält als Folge fest, dass Nunito im Produkt **selbst gehostet** werden muss. Umzusetzen mit dem ersten Oberflächen-Code (Font-Dateien im Repo/Build, kein externer Font-Abruf); Lizenz der Schrift (SIL OFL) beachten.
**Beide Wege offen halten:** Font-Einbindung von Anfang an self-hosted; kein externer Font-Abruf in Produktionscode.
**Herkunft:** ADR 0032 „Folgen“.
**Wer:** Entwicklung, im ersten Oberflächen-Code-AP.

### Q60 · Markenprüfung „fluvo“ (Domain, DPMA, EUIPO)
**Warum wichtig:** Das Design-System baut auf Markenfarben, Logo und Tagline von fluvo auf. Die Marke ist laut ADR 0032 „Folgen“ noch **nicht geprüft**: Verfügbarkeit der Domain, Wort-/Bildmarke beim DPMA (Deutschland) und EUIPO (EU), Kollision mit bestehenden Marken. Ändert sich die Marke, ändern sich nur die `--brand-*`-Tokens und die daraus abgeleiteten Rollen (ADR 0032) — der Rest des Design-Systems bleibt. Vor einem öffentlichen Auftritt (Website, App-Store) zu klären.
**Beide Wege offen halten:** Markenwerte ausschließlich über die `--brand-*`-Tokens führen, nicht je Screen verdrahten, damit ein Markenwechsel billig bleibt.
**Herkunft:** ADR 0032 „Folgen“ / „Wann neu bewerten“.
**Wer:** Sirat (Recherche/Beauftragung), ggf. Anwalt/Markenrecherche, vor dem ersten öffentlichen Auftritt.

### Q61 · Test des Annahme-Screens mit einer echten Aushilfe beim Piloten
**Warum wichtig:** Der Referenz-Screen Annahme und das Design-System „Fokus“ sind gegen Prüfwerkzeuge und WCAG AA abgenommen, aber noch **nicht mit einer echten Aushilfe** unter Stoßzeit-Bedingungen getestet (Lesbarkeit, Klickwege, Jetzt-Leiste, Tippziele 52/44/64 px). ADR 0032 nennt diesen Test ausdrücklich als Anlass zur Neubewertung. Erst am realen Gerät (Q53) und mit einer echten Aushilfe beim Piloten belastbar; Ergebnisse fließen in Tippziele, Zeilenhöhen und Spalten zurück.
**Beide Wege offen halten:** Maße und Farben über die Tokens justierbar halten (ADR 0032), nicht je Screen verdrahten.
**Herkunft:** ADR 0032 „Wann neu bewerten“.
**Wer:** Sirat, beim Piloten (gemeinsam mit Q53, reales Gerät).

---

Q62 ist aus dem Durchgang des Handannahme-Prototyps AP-039 (2026-10-18) entstanden — offene Produktentscheidungen, keine Beschlüsse. Die am 2026-10-18 **entschiedenen** Punkte stehen in [FA-05](konzept/anwendungsfaelle/FA-05-annahme-von-hand.md); hier stehen nur die dort als **Annahme** oder „offen bei Sirat" markierten Reste.

### Q62 · Handannahme-Prototyp (AP-039): offene Produktregeln vor dem Code-AP
**Warum wichtig:** Beim Durchgehen des Annahme-Prototyps (`prototyp/annahme-bestellung/`, [AP-039](arbeitspakete/AP-039-prototyp-bestellung-von-hand.md), Abschnitt „Ergebnis") hat Sirat mehrere Punkte nur als **Annahme** gebaut bzw. ausdrücklich als „offen bei Sirat" markiert. Sie müssen vor dem jeweiligen Code-AP entschieden werden, damit der Kern (Preisrechnung, `createOrder`) richtig gebaut wird:
- **Preisregel „Ohne" (nur Weglassen macht nicht billiger):** Wird eine Zutat weggelassen, die ein gleichnamiges Extra hat, gleicht ihr Wert hinzugefügte Extras aus. **Annahme:** reines Weglassen macht **nicht** billiger — der Ausgleich geht höchstens bis zum Wert der hinzugefügten Extras, nie darunter. Gilt diese Obergrenze? (Backend fehlt: Zutatenliste je Gericht statt nur Allergene; Ausgleichsregel in der Preisrechnung `price.ts`/`order-pricing.ts`, FA-12; berührt [FEST] „Preise rechnet nur Code" → `architect`.)
- ~~**Gesamtpreis von Hand — Rechte, Obergrenze, Gründe-Liste:**~~ **Entschieden 2026-10-30 (Sirat):** jede angemeldete Annahme-Kraft (und Inhaber) darf die Gesamtsumme von Hand ändern; **keine Obergrenze**; **kein Grund nötig** (Grund-Feld höchstens freiwillig); **billiger und teurer**. Unverändert: Server rechnet, Änderung im Event-Log mit Person, Zeit, alter und neuer Summe (GoBD); die KI darf das nie ([FEST 11]). Umsetzung: [AP-077](arbeitspakete/AP-077-gesamtpreis-von-hand.md), festgehalten in [ADR 0046](decisions/0046-gesamtpreis-von-hand.md). Hinweis Jarvis: ohne Grenze und Grund ist Missbrauch nur über das Protokoll erkennbar — Auswertung für den Inhaber vormerken.
- **Übersteuern des Annahmestopps bei „keine Lieferung mehr":** FA-05 1d nennt bisher nur „gar nichts mehr" als warnend-übersteuerbar. **Annahme:** eine Lieferung von Hand ist auch bei „keine Lieferung mehr" nur gewarnt und übersteuerbar (protokolliert). Gilt das so? (Backend fehlt: Annahmestopp samt protokolliertem Übersteuern, FA-23.)
- ~~**Name-Pflicht vs. weiche Felder (Konflikt):**~~ **Entschieden 2026-10-27 (Sirat, [AP-070](arbeitspakete/AP-070-handannahme-oberflaeche.md) F1):** „Name Pflicht“ heißt **Hinweis, keine Sperre**. `createOrder` lehnt nie mehr wegen fehlendem Namen ab (`name_required` entfällt); ob ein Name erwartet wird, berechnet nur der Server (`expectsContactName`) und liefert es in der Vorschau als `contact_name_expected` — das Tablet zeigt den Hinweis beim Anlegen. Bestellungen ohne Namen sind regulär; Bon und Übersicht müssen ohne Namen auskommen (AP-070). Die **Lieferadresse bei Lieferung bleibt Pflicht**. Nachgezogen in FA-05 und [ADR 0040](decisions/0040-quoteorder-eine-rechnung.md) (Nachtrag 2026-10-27). Ursprüngliche Frage: Im Prototyp sind Name und Adressfelder **weich** (sperren nicht). Das widerspricht „Name bei telefonischen Bestellungen Pflicht" (FA-05 Schritt 3 / Runde 15) und dem heutigen Backend (`createOrder` verlangt bei Lieferung/Abholung `name_required`, bei Lieferung zusätzlich `delivery_address`). Bleibt der Name weich (dann Backend/Schema optional, Bon/Fahrer mit Lücken), oder bleibt er Pflicht?
- **„Adresse merken?" nach Übernahme eines gemerkten Kunden:** **Annahme:** nach dem Antippen eines gemerkten Kunden steht „Adresse merken?" auf **Ja** (Eintrag besteht schon), umstellbar; Nein lässt ihn unverändert. Gilt diese Vorbelegung? (Zieht einen Teil von FA-02 herein; Backend fehlt: Kundeneintrag + Rufnummer-Suche je Tenant, Weg B.)
**Beide Wege offen halten:** ~~Preisrechnung und `createOrder` so bauen, dass sowohl „Name Pflicht" als auch „Name weich" möglich bleiben;~~ (Name entschieden 2026-10-27) Preis-Ausnahme, Ausgleichsregel und Annahmestopp-Übersteuern als additive Kern-Regeln vorsehen, nicht in der Oberfläche verdrahten.
**Ergänzung 2026-10-27 (AP-069):** Die Vorschau `POST /api/orders/preview` prüft die **Namenspflicht nicht** ([ADR 0040](decisions/0040-quoteorder-eine-rechnung.md) Punkt 6) — „würde angenommen“ in der Vorschau heißt also nicht, dass `createOrder` die Bestellung annimmt; `name_required` kommt erst beim Anlegen (AP-070 muss das sichtbar melden). Die Frage „Name Pflicht oder weich“ bleibt **offen**; nach ihrer Entscheidung ist zu prüfen, ob die Vorschau sie mit anzeigen soll (ADR 0040, „Wann neu bewerten“). **Überholt am 2026-10-27 (AP-070 F1):** Der Namens-Teil ist entschieden (siehe oben); `name_required` gibt es nicht mehr, die Vorschau meldet stattdessen `contact_name_expected` als Hinweis (bewusst weder in `quote` noch in `verdict`).
**Stand 2026-10-27:** Der Namens-Teil ist entschieden; **offen bleiben** Preisregel „Ohne“, Gesamtpreis von Hand (Rechte, Obergrenze, Gründe-Liste), Übersteuern bei „keine Lieferung mehr“ und „Adresse merken?“ nach Übernahme eines gemerkten Kunden.
**Stand 2026-10-30:** Auch der Gesamtpreis von Hand ist entschieden ([ADR 0046](decisions/0046-gesamtpreis-von-hand.md)); zusätzlich Sirat: der **Mindestbestellwert gilt gegen die bestellte (berechnete) Summe**, nicht gegen die gesetzte. Dort noch offen: ob die Liefergebühr im gesetzten Gesamtpreis enthalten ist oder oben drauf kommt (AP-077). **Offen bleiben** Preisregel „Ohne“, Übersteuern bei „keine Lieferung mehr“ und „Adresse merken?“.
**Herkunft:** AP-039 „Ergebnis" (Entscheidungen und Annahmen Sirat 2026-10-18); FA-05-Nachtrag 2026-10-18, Punkte 1, 3, 6, 7, 8.
**Wer:** Sirat (Produktregeln), mit `architect` für die Backend-Folgen (Preisrechnung im Kern [FEST], Preis-Ausnahme auf Bestellebene, ~~`name_required`~~/`delivery_address`), beim jeweiligen Code-AP.

---

Q63 ist aus AP-061 (App-Gerüst der Annahme-App, 2026-10-19) entstanden — ein offener Punkt, keine Entscheidung.

### Q63 · Aktualisierung der Annahme-App auf dauerhaft laufenden Tablets — **dringend vor dem Piloten**
**Warum wichtig:** Die Annahme-App (`apps/web-staff`) ist eine PWA mit Service Worker (AP-061, [ADR 0034](decisions/0034-werkzeugkette-web-staff-importregel-oberflaechen.md)). Ein Service Worker übernimmt eine neu ausgelieferte Fassung erst, wenn alle Fenster/Tabs der App geschlossen wurden. Auf einem Tablet, das im Betrieb dauerhaft läuft und nie geschlossen wird (Q53), bliebe sonst die alte Fassung beliebig lange aktiv — eine neue Version käme nicht an. Zu klären: Wie wird eine neue Fassung zuverlässig übernommen (z. B. `skipWaiting` mit Hinweis und Neuladen in der App, Prüfintervall), ohne eine laufende Annahme zu stören.
**Beide Wege offen halten:** Den Update-Weg (automatisch im Hintergrund vs. sichtbarer Hinweis mit manuellem Neuladen) als bewusste Entscheidung treffen; der Service Worker aus AP-061 bedient vorerst nur die App-Hülle und ist nicht fest auf eine Übernahme-Strategie verdrahtet.
**Ergänzung 2026-10-20 (AP-062, [ADR 0035](decisions/0035-betriebsschale-auslieferung-https-csp-logger.md)):** AP-062 (Betriebsschale) hat die Übernahme-Strategie **nicht** entschieden — die Frage ist bewusst auf **AP-066** verschoben (Jarvis-Entscheidung im Rahmen der Vorab-Freigabe, umkehrbar). Der Service Worker läuft inzwischen am echten Server (Ende-zu-Ende-Test), bedient aber weiterhin nur die App-Hülle; die Übernahme-Strategie bleibt offen.
**Ergänzung 2026-10-20 (AP-064, in der Praxis beobachtet):** Bei der Abnahme von AP-064 ist der beschriebene Effekt **tatsächlich eingetreten** — nach einem neuen Build lieferte Chrome über den Service Worker **weiter die alte App-Fassung** aus, bis hart neu geladen bzw. alle Tabs geschlossen wurden. Das unterstreicht die Dringlichkeit, die Übernahme-Strategie **vor der ersten Tablet-Vorführung** zu klären (AP-066).
**Ergänzung 2026-10-21 (AP-066, erneut beobachtet):** Der Effekt trat beim Bau der Übersicht **erneut** auf — der **Service Worker** hielt die alte Fassung, und zusätzlich **merkt sich der Server die ausgelieferten Dateinamen beim Start**, sodass ein **Neubau erst nach einem Neustart des Servers** (und hartem Neuladen bzw. Schließen aller Tabs) ankommt. AP-066 hat die Übernahme-Strategie **nicht** entschieden; sie bleibt offen und ist mit der ersten Tablet-Vorführung zu klären.
**Ergänzung 2026-10-23 (AP-072, wieder beobachtet):** Bei den Vorführungen der Heute-Seite musste der Service-Worker-Cache **zweimal** von Hand geleert werden, bevor die neue Fassung ankam. Der Workaround steht in `docs/entwicklung.md` (Abschnitt 5); entschieden ist die Übernahme-Strategie weiter nicht. Sie ist vor der fälligen Vorführung beim Piloten (Epic AP-060) zu klären.
**Ergänzung 2026-10-28 (AP-070 Teil B, wieder beobachtet) — jetzt dringend vor dem Piloten:** Bei der Vorführung am 2026-10-28 lief der Browser nach einem Tag **noch mit der alten App-Fassung aus dem Service-Worker-Speicher**, obwohl der Server die neue auslieferte. Sirat hat am 2026-10-27 bestätigt, Q63 vor der nächsten Pilot-Vorführung zu klären (AP-070, F8). Zusätzlich verwirft jede übernommene neue Fassung die offenen Eingaben im Arbeitsspeicher ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md), Q75) — die Übernahme darf also keine laufende oder gesperrte Eingabe überfahren.
**Herkunft:** AP-061 ([ADR 0034](decisions/0034-werkzeugkette-web-staff-importregel-oberflaechen.md)); in der Praxis beobachtet in AP-064, AP-066, AP-072 und AP-070.
**Wer:** Entwicklung (eigene Scheibe), Sirat entscheidet die Strategie — **dringend, geklärt und gebaut vor dem Piloten**.

---

Q64 ist aus AP-062 (Betriebsschale, 2026-10-20) entstanden — ein offener Prüfpunkt, keine Entscheidung.

### Q64 · HTTPS-Aufruf vom zweiten Gerät: Gast-WLAN-Abschottung oder WebKit-Fehler der Hülle?
**Stand 2026-10-30:** Gelöst für den Weg „normales WLAN“: Rechner und Tablet bzw. Handy im **normalen** WLAN der FRITZ!Box (nicht Gast), Zertifikat für die neue Adresse erzeugt — App lädt, Anmeldung und alle Abläufe der Handannahme laufen am Gerät (Sirat, AP-070 E-b1). Ursache bestätigt: Gast-WLAN schottet Geräte ab. Offen bleibt nur, ob Safari/WebKit im Gast-WLAN-Fall etwas anderes zeigen würde — nicht mehr relevant.
**Warum wichtig:** AP-062 wurde **am Entwicklungsrechner selbst** über dessen WLAN-Adresse in Chrome abgenommen (Abweichung, von Sirat am 2026-10-20 akzeptiert). Auf einem **zweiten Gerät (iPhone, Safari)** blieb die Seite **schwarz**. Wahrscheinliche Ursache: Beide Geräte hingen im **Gast-WLAN der FRITZ!Box** (`192.168.179.x`), das die Geräte gegeneinander abschottet — nicht belegt, weil der Server absichtlich keine Geräteadressen loggt (Regel 8). Solange das nicht geklärt ist, ist nicht gesichert, dass die App am realen Tablet überhaupt erreichbar ist; jede Tablet-Vorführung ab Scheibe 4 hängt daran.
**Nachzuholen vor der ersten Vorführung am Tablet:** beide Geräte ins **normale WLAN** (nicht Gast), Zertifikat für die neue Adresse neu erzeugen (mkcert), Probe mit `/api/health`. Bleibt Safari danach schwarz, ist es ein **Fehler der Hülle in WebKit** (dann eigener Code-Punkt), nicht die WLAN-Abschottung. Das Sitzungs-Cookie ist erst mit der Anmeldung (Scheibe 4) prüfbar.
**Beide Wege offen halten:** Server und Hülle so lassen; zuerst die WLAN-/Zertifikats-Ursache ausschließen, bevor ein WebKit-Fehler in der Hülle vermutet und behoben wird.
**Herkunft:** AP-062 „Ergebnis“ (akzeptierte Abweichung Sirat 2026-10-20); Anleitung [betrieb-tablet-vorfuehrung.md](betrieb-tablet-vorfuehrung.md).
**Wer:** Sirat (WLAN-Umstellung, zweites Gerät, Zertifikat) / Entwicklung, **vor der ersten Tablet-Vorführung** (gemeinsam mit Q53, reales Gerät).

---

Q65 ist aus AP-064 (Anmelde-Oberfläche, 2026-10-20) entstanden — eine Lücke für den echten Betrieb, keine Entscheidung.

### Q65 · Inhaber-Oberfläche „Mitarbeiter und Geräte" + Mail-Versand der Einladung
**Warum wichtig:** Serverseitig ist alles vorhanden, um ein Restaurant einzurichten — Personen anlegen (`POST /api/users`), PIN vergeben (`POST /api/users/:id/pin`), ein Tablet registrieren (`POST /api/devices`, Geräte-Code) und den Inhaber per Einladung übernehmen (`POST /api/invitations` + Einlösen, ADR 0026). Es fehlt aber die **Inhaber-Oberfläche** dafür: Mitarbeiter und Geräte lassen sich nur über die Schnittstelle verwalten, nicht in der App. Zusätzlich wird der **Einladungslink nicht per E-Mail versendet** — er muss heute von Hand weitergegeben werden. Ein Mail-Provider wäre ein **neuer Unterauftragsverarbeiter** (security.md, Rückfrage-Pflicht) → Sirats Entscheidung. Ohne beides ist die erste echte Einrichtung beim Piloten nicht ohne Entwicklerhand möglich.
**Beide Wege offen halten:** Die Verwaltung baut auf den bestehenden Routen auf (keine neue Grenze nötig); der Mail-Versand bleibt ein eigener, austauschbarer Adapter hinter der Einladungs-Route (Regel 10), erst nach Provider-Entscheidung.
**Herkunft:** AP-064 „Ergebnis" / „Offen" (Lücke für den echten Betrieb); Routen aus [ADR 0025](decisions/0025-http-grenze-sitzung-geraet-pin.md)/[ADR 0026](decisions/0026-inhaber-zugang-einladung.md).
**Wer:** Sirat (Mail-Provider als Unterauftragsverarbeiter; Umfang der Inhaber-Seite), **vor der ersten echten Einrichtung beim Piloten**.

---

Q66 ist aus AP-065 (Lesewege der Übersicht, 2026-10-21) entstanden — eine Lücke für den echten Betrieb, keine Entscheidung.

### Q66 · Index-Migrationen auf `order_events` ohne `CONCURRENTLY` auf echtem Datenbestand
**Warum wichtig:** AP-065 legt den Teilindex `order_events_tenant_end_occurred_idx` per Migration 0015 an. drizzle-kit fährt Migrationen **in einer Transaktion**, der Index entsteht also **ohne `CONCURRENTLY`** — das **sperrt kurz die Schreibzugriffe** auf das append-only Ereignis-Protokoll (`order_events`), solange der Index gebaut wird. Auf leerer/kleiner Datenbank unkritisch; auf **echtem, gewachsenem** Datenbestand kann es den laufenden Bestell-Betrieb spürbar blockieren. Der Weg für Index-Migrationen auf echten Daten ist **noch nicht festgelegt**.
**Beide Wege offen halten:** Künftige Index-Migrationen auf großen append-only Tabellen so vorbereiten, dass ein Weg mit `CREATE INDEX CONCURRENTLY` (außerhalb der Transaktion) oder ein Wartungsfenster möglich ist — **ohne** die bereits eingecheckten Migrationen zu ändern (Migrationen werden nach dem Einchecken nicht mehr angefasst, neue Migration schreiben; git.md).
**Herkunft:** AP-065 (Phase 5, benannte Abweichung 3).
**Wer:** Sirat / `architect`, **vor dem ersten Wachsen des echten Datenbestands** (vor Produktivbetrieb).

---

Q67 ist aus AP-066 (Übersicht als Oberfläche, 2026-10-21) entstanden — eine Lücke in der Anmeldung, keine Entscheidung.

### Q67 · Kein Weg in der App, einen neuen Geräte-Code einzugeben
**Warum wichtig:** Ein Tablet mit **gesperrtem oder unbekanntem Geräte-Code** zeigt in der App nur die Hinweisfläche „Dieses Tablet ist nicht als Annahme-Gerät eingerichtet" (L25) — es gibt aber **keinen Weg, einen neuen Code einzugeben**. Ein neuer Code kommt heute nur über den **`#token`-Link** (Geräte-Einrichtung) oder durch **Löschen des App-Speichers** an; für eine Aushilfe am Tablet ist beides nicht bedienbar. **Zu klären:** Gehört ein Knopf **„Neuen Code eingeben"** auf die Hinweisfläche (der ein Eingabefeld für den Geräte-Code öffnet), oder bleibt die Geräte-Einrichtung bewusst beim Inhaber über den Link?
**Beide Wege offen halten:** Die Hinweisfläche so bauen, dass ein „Neuen Code eingeben"-Weg additiv ergänzt werden kann; die Geräte-Registrierung bleibt serverseitig unverändert.
**Herkunft:** AP-066 (Rest aus AP-064); gehört zur Inhaber-Scheibe „Mitarbeiter und Geräte" (siehe Q65).
**Wer:** Sirat (Produktentscheidung), bei der Inhaber-Scheibe „Mitarbeiter und Geräte".

---

Q68 ist aus AP-068 (Quittieren, 2026-10-21) entstanden — ein Prüf-Befund des `compliance-guard`, keine Entscheidung.

### Q68 · Datenbankseitiger Schutz der Projektionsspalten (`acknowledged`, `status`) gegen Rückwärts-Änderungen
**Warum wichtig:** Die Laufzeitrolle `fluvo_app` darf `orders.acknowledged` (Migration 0016) und `orders.status` (Migration 0005) per Spalten-Grant ändern. Dass das Merkmal **nur von `false` nach `true`** und der Status **nur vorwärts** wandert, erzwingt heute **allein der Kern-Befehl** (`acknowledgeOrder`, `writeTransition`) — die Datenbank selbst würde ein Zurücksetzen ohne Ereignis zulassen. Kopf und Ereignis-Protokoll (`order_events`, GoBD) könnten dann auseinanderlaufen, wenn ein Fehler im Code oder ein direkter DB-Zugriff die Spalte setzt. **Zu klären:** Soll die DB das zusätzlich absichern (Trigger `BEFORE UPDATE`, der Rückwärts-Übergänge ablehnt und/oder verlangt, dass in derselben Transaktion ein passendes Ereignis angefügt wurde), und gilt das dann **bereichsweit** für alle Projektionsspalten, nicht nur für `acknowledged`?
**Beide Wege offen halten:** Projektionsspalten weiter nur über Kern-Befehle schreiben, die Ereignis und Kopf in einer Transaktion ändern; keine neue Spalte, die ohne Ereignis gesetzt wird. Ein Trigger kann später per neuer Migration additiv dazukommen.
**Herkunft:** AP-068 (Phase 4, `compliance-guard` „Wichtig 2“); betrifft ADR 0021/0022 (Spalten-Grants).
**Wer:** Sirat / `architect` + `database-reviewer`, vor dem Produktivbetrieb; einfachste Form: ein ADR-Nachtrag zu 0021.

---

Q69 ist bei der Vorführung von AP-068 (2026-10-21) entstanden — eine Produktfrage von Sirat, keine Entscheidung.

### Q69 · Bestellnummern: fortlaufend je Restaurant oder täglich ab 1?
**Warum wichtig:** Heute vergibt `order_counters` je Restaurant **eine** fortlaufende Nummer, die nie zurückgesetzt wird (`packages/core/src/create-order.ts`, `nextOrderNumber`); nach einem Jahr Betrieb sind die Nummern vier- bis fünfstellig. Restaurants kennen eher „die 12 von heute“. Gleichzeitig vergebene Bestellungen (KI + Hand) bekommen sicher verschiedene Nummern (Zeilensperre auf dem Zähler, Unique `(tenant_id, order_number)`, Nebenläufigkeitstest). Das Konzept legt nur „je Restaurant eindeutig“ fest (K5, DB 1.2), nichts zu „je Tag“. **Zu klären:** Soll täglich (je Geschäftstag `business_date`) ab 1 gezählt werden? Dann: Zähler je (Restaurant, Geschäftstag), Eindeutigkeit auf (Restaurant, Geschäftstag, Nummer), Übersicht/Heute-Seite/Bon zeigen bei Rückfragen zu gestern das Datum mit; Vorbestellungen zählen zum Geschäftstag ihrer Fälligkeit. Nachvollziehbarkeit für Prüfer bleibt in beiden Fällen über die UUID und das Ereignis-Protokoll.
**Beide Wege offen halten:** Die angezeigte Nummer nirgends als technischen Schlüssel verwenden (heute schon so: `orders.id` ist der Schlüssel, `?order=<uuid>`); keine Abhängigkeit darauf, dass Nummern global fortlaufend sind.
**Herkunft:** Sirat bei der Vorführung von AP-068, 2026-10-21.
**Wer:** Sirat (Produktentscheidung), gern nach Rücksprache mit dem Piloten („Wie nennt ihr heute eure Bestellungen?“); Umsetzung als kleine Scheibe vor der Pilot-Vorführung, weil die Nummer auf jedem Bon und in jedem Gespräch vorkommt.

---

Q70 ist aus AP-072 Scheibe A (Tagesliste und Rufnummern-Suche, 2026-10-22) entstanden — ein Prüf-Befund des `compliance-guard`, keine Entscheidung.

### Q70 · Rufnummern sind nicht normalisiert (kein E.164), obwohl Datenwörterbuch und Skill es verlangen
**Warum wichtig:** `order_customer_details.contact_phone` ist Freitext „wie eingegeben" (`packages/schemas/src/create-order.ts`), das Datenwörterbuch (`docs/konzept/vertraege/datenwoerterbuch.md`, `contact_phone`) und der Skill `fluvo-compliance` (Betroffenenrechte per Rufnummer) setzen **E.164** voraus. Für die Suche nach dem Ende der Rufnummer (AP-072) ist das umgangen (Vergleich nur über die Ziffern). Für **Auskunft und Löschung per Rufnummer** (Modul `privacy`, Q10) bleibt die Lücke: „030 …" und „+49 30 …" passen nicht zusammen, eine Betroffenenanfrage würde Datensätze übersehen. **Zu klären:** Normalisierung beim Anlegen (E.164 in einer eigenen Spalte oder als Ersatz), Rückfall bei nicht parsebaren Eingaben (Voice liefert Freitext), und ob Altdaten nachgezogen werden.
**Beide Wege offen halten:** Keine zweite Rufnummern-Spalte und kein Index mit Personenbezug anlegen, bevor entschieden ist; Suchen und Vergleiche weiter nur über die Ziffernfolge innerhalb einer fachlichen Vorauswahl (Geschäftstag). Keine Suche über alle Zeiträume ([ADR 0038](decisions/0038-suche-mit-personendaten-nur-post-body.md), angenommen 2026-10-26).
**Herkunft:** AP-072 Phase 4 (`compliance-guard` Befund 1); betrifft Q10, Q45, ADR 0038.
**Wer:** `architect` + `compliance-guard` als Entscheidungsvorlage, Sirat entscheidet — **vor der Privacy-Scheibe** (Auskunft/Löschung).

---

Q71 ist aus AP-072 Scheibe B (Reiter „Heute", 2026-10-22) entstanden — ein Hinweis des `compliance-guard`, keine Entscheidung; niedrige Priorität.

### Q71 · Reichweite von AI Act Art. 50: Müssen KI-Bestellungen auch gegenüber Personal und auf Bons gekennzeichnet sein?
**Warum wichtig:** Die Annahme-App zeigt KI-Bestellungen heute mit der Marke „· KI" (Reiter „Heute", Übersicht) — eine freiwillige, betrieblich nützliche Kennzeichnung (Quittierpflicht). Die Offenlegungspflicht nach AI Act Art. 50 Abs. 1 gegenüber dem **Anrufer** erfüllt die Voice-Kette (fester erster Satz, Skill `fluvo-voice`). Offen ist, ob darüber hinaus Belege, Bons oder die Anzeige fürs Personal eine Kennzeichnung brauchen. In `docs/open-questions.md` gab es bisher keinen Eintrag zu Art. 50.
**Beide Wege offen halten:** Der Kanal (`channel: 'voice'`) steht an jeder Bestellung; die Marke lässt sich auf jeder Oberfläche und auf dem Bon additiv ergänzen oder weglassen, ohne Datenmodell-Änderung.
**Herkunft:** AP-072 Phase 4 (`compliance-guard`).
**Wer:** Anwalt (Fragenkatalog), Sirat entscheidet; vor dem Pilot-Start nicht blockierend.

---

Q72 ist aus AP-072 Scheibe D1 (Such-Drossel, 2026-10-22) entstanden — ein Befund von `tenant-isolation-guard` und `security-reviewer`, keine Entscheidung.

### Q72 · Keine Obergrenze für Geräte und Sitzungen je Restaurant
**Warum wichtig:** `POST /api/devices` erlaubt dem Inhaber beliebig viele Geräte; je Gerät eine aktive Sitzung. Alle Drosseln (Anmeldung, Suche) teilen sich einen **globalen** Deckel über alle Mandanten (ADR 0036 D2: 6.000/min). Ein einzelnes Restaurant könnte mit ~200 registrierten Geräten den globalen Deckel füllen und damit anderen Restaurants eine Minute lang die Suche (bzw. die Anmeldung) sperren — kein Datenleck, aber Dienstverweigerung zwischen Mandanten. AP-072 D1 zieht als Sofortmaßnahme einen **Deckel je Mandant** (300/min) vor dem globalen Deckel ein und bindet den Such-Schlüssel ans Gerät statt an die Sitzung. **Zu klären:** Obergrenze für Geräte je Restaurant (z. B. 10 im Starter-Paket, Entitlement), Obergrenze für aktive Sitzungen je Gerät/Restaurant, und ob der globale Deckel je Mandant proportional verteilt werden soll.
**Beide Wege offen halten:** Deckel je Mandant als eigene Drossel-Stufe bauen (ist mit D1 da); Geräte-Obergrenze später als Entitlement-Prüfung in `POST /api/devices` additiv.
**Herkunft:** AP-072 Phase 4 (D1); betrifft ADR 0036, Q52, AP-021 (Entitlements).
**Ergänzung 2026-10-23 (Nachführung nach AP-072):** Der ADR-0036-Nachtrag ist geschrieben ([ADR 0036](decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md), Nachtrag 2026-10-23). Präzisierung zum Text oben: Anmelde- und Such-Drossel haben **je einen eigenen** globalen Deckel (6.000/min), keinen gemeinsamen. Die Such-Drossel hat die Mandanten-Stufe (300/min); die **Anmelde-Drossel** (`/auth/login`, `/auth/people`, Schlüssel = Hash des Geräte-Tokens) hat **keine** — dort besteht das beschriebene Risiko unverändert.
**Wer:** Sirat (Produkt: wie viele Tablets je Restaurant?), `architect`, vor dem zweiten Mandanten im Betrieb.

---

Q73 ist aus AP-074 (Hook-Umbau der Übersicht, 2026-10-21) entstanden — zwei Befunde der Prüfung, bewusst nicht im reinen Umbau behoben; keine Entscheidung.

### Q73 · Idempotenz-Schlüssel und abgelaufene Sitzung in den Befehlen der Übersicht uneinheitlich
**Warum wichtig:** Zwei Ungereimtheiten in `apps/web-staff/src/orders/use-order-commands.ts`, beide aus der Zeit vor AP-074 und beim Umbau unverändert übernommen (kein neues Verhalten erlaubt):
1. **Schlüssel nach `bad_request`:** Scheitert ein Befehl aus der **Rückfrage-Ebene** (Statuswechsel, Storno, „Nie abgeholt“) sicher (`bad_request`, `forbidden`), bleibt die Ebene offen und „Erneut versuchen“ sendet **denselben** Idempotenz-Schlüssel. Beim **Quittieren** wird der Schlüssel nach einer sicheren Ablehnung dagegen **erneuert**. Heute ist das folgenlos, weil ein abgelehnter Befehl nichts schreibt. Die Regel ist aber nicht einheitlich, und ein neuer Versuch (etwa mit anderem Grund) ist fachlich ein neuer Befehl — merkte sich der Server einmal auch Ablehnungen unter dem Schlüssel, würde er ihn als Wiederholung behandeln.
2. **`session_expired` nach Abbau:** Läuft die Sitzung ab, während ein Befehl unterwegs ist, und die Übersicht wird vor der Antwort abgebaut (Wechsel nach „Heute“, Abmelden), meldet der Hook das nicht mehr nach oben (`onExpired` fällt weg, weil nach dem Abbau nichts mehr ausgewertet wird). Die nächste Anfrage der neuen Ansicht bemerkt den Ablauf zwar auch, aber der Weg ist nicht einheitlich.
**Beide Wege offen halten:** Schlüssel-Regel an **einer** Stelle festlegen (Empfehlung: nach sicherer Ablehnung neuer Schlüssel, nach unklarem Ausgang gleicher Schlüssel — so steht es schon im Skill `fluvo-offline-pwa`) und für Ebene und Quittieren gleich anwenden; `session_expired` auch nach Abbau nach oben melden oder bewusst der nächsten Anfrage überlassen. Beides ist ein kleiner Verhaltenswechsel mit Test zuerst, kein Umbau.
**Herkunft:** AP-074 „Ergebnis“, Reste (1) und (2); im Code am 2026-10-23 nachgesehen (`runCommand` prüft nach dem `await` zuerst, ob der Hook noch eingehängt ist; `runLayerCommand` behält den Schlüssel der Ebene, `acknowledge` setzt ihn nach sicherer Ablehnung zurück).
**Wer:** Entwicklung (Jarvis legt eine kleine Scheibe an), am besten zusammen mit AP-073 oder AP-067, die ohnehin in diese Befehle bauen; Sirat entscheidet den Zeitpunkt.

---

Q74 ist aus AP-069 (Lesewege der Bestellung von Hand, 2026-10-26/27) entstanden — ein Befund der Prüfung, keine Entscheidung.

### Q74 · Sollen `createOrder` und die Datenbank dieselben Prüfregeln haben wie die Karte?
**Warum wichtig:** Die Lesewege aus AP-069 prüfen jeden Eintrag einzeln gegen ein Schema und lassen Fehlpflege als Pflege-Hinweis aus (Entwurf [ADR 0041](decisions/0041-lesewege-fehlpflege-einzeln-aussortieren.md)). Beim **Anlegen** und in der **Datenbank** gelten diese Regeln nicht:
- **Leere Namen** (Kategorie, Artikel, Größe, Extra, Zone) und **negative Variantenpreise:** die Karte lässt sie aus, `createOrder` (`resolveOrderLines`) nimmt einen Artikel mit negativem Preis heute noch an.
- **Leerer Zonenname:** führt in der Vorschau zu HTTP 500, die Anlage gelingt. **Leere PLZ** in `delivery_zone_areas` ist in der DB nicht verboten.
- **Nicht-RFC-IDs:** Lese-Schemas prüfen IDs nur auf das Format (`z.guid()`), Eingabe-Schemas streng (`z.uuid()`). Ein Artikel mit einer gespeicherten Nicht-RFC-UUID steht auf der Karte, ist aber nicht bestellbar.
**Zu klären:** Sollen DB (CHECK-Regeln per neuer Migration) und `createOrder`/`amendOrder` dieselben Regeln durchsetzen, sodass Fehlpflege gar nicht erst gespeichert wird? Wie wird mit bereits gespeicherten Zeilen umgegangen, die eine neue Regel verletzen (Migration scheitert sonst)? Und sollen Eingabe-Schemas Nicht-RFC-IDs annehmen, oder sollen solche IDs in der DB ausgeschlossen werden?
**Beide Wege offen halten:** Die Lesewege sortieren weiter einzeln aus (ADR 0041); neue Regeln kommen als **neue** Migration, eingecheckte Migrationen bleiben unverändert (git.md); die Zod-Schemas werden mit den DB-Regeln angeglichen, nicht getrennt davon.
**Herkunft:** AP-069 „Vorgemerkt → Später“ (Prüfregeln, DB-Regeln als Migration); hängt an Q47 (Pflegebefehl).
**Wer:** `architect` + `database-reviewer` als Vorlage, Sirat entscheidet; als eigene kleine Scheibe vor dem Pflegebefehl (Q47) oder mit ihm.

---

Q75 ist aus AP-070 Teil A (Seite „Neue Bestellung“, 2026-10-28) entstanden — eine Datenschutz-Frage, keine Entscheidung.

### Q75 · Sollen offene Bestellungen ein Neuladen oder eine neue App-Fassung überstehen? (teilweise beantwortet — ADR 0042)
**Warum wichtig:** Die offenen Eingaben („Entwürfe“) der Seite „Neue Bestellung“ liegen heute **nur im Arbeitsspeicher** auf App-Ebene (`apps/web-staff/src/new-order/use-drafts-store.ts`) — nach Sirats Entscheidung vom 2026-10-27: Sie überstehen Seitenwechsel, „Person wechseln“ und eine neue Anmeldung, aber **nicht** ein Neuladen der Seite, einen Absturz des Browsers oder die Übernahme einer neuen App-Fassung (Q63). Ein angefangener Zettel geht dann verloren. Damit Entwürfe das überstehen, müssten sie **auf dem Gerät gespeichert** werden (IndexedDB o. Ä.). Ab Teil B stehen darin **Name, Rufnummer und Adresse** — dann lägen Personendaten dauerhaft auf einem geteilten Tablet, das jede angemeldete Person sieht. **Zu klären:** Ja oder nein; falls ja: welche Felder, wie lange (Ablauf), Löschen bei Personenwechsel/Abmelden/Neu-Einrichten, Verschlüsselung, Eintrag im Verarbeitungsverzeichnis.
**Beide Wege offen halten:** Der Entwurfs-Speicher hat genau einen Besitzer (die App) und eine schmale Schnittstelle; eine dauerhafte Ablage ließe sich dort additiv einhängen, ohne die Seite umzubauen. Bis zur Entscheidung nichts davon in `localStorage`, IndexedDB oder `history.state`.
**Teilweise beantwortet 2026-10-28 ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md)):** Für den **Arbeitsspeicher** ist entschieden: Entwürfe überstehen Personenwechsel und neue Anmeldung, werden beim Neu-Einrichten des Geräts geleert und am Ende des Geschäftstags verworfen; gesperrte nur durch bewusstes „Eingabe verwerfen“. Höchstens 3 parallele Eingaben; nach dem Anlegen bleiben nur die letzten 3 Ziffern der Rufnummer. **Offen bleibt nur die Ablage auf dem Gerät** (Überstehen von Neuladen, Absturz, neuer Fassung) samt Feldern, Ablauf, Verschlüsselung und Verarbeitungsverzeichnis. Die Haltedauer gesperrter Entwürfe ist als Anwaltsfrage bei Q10 vermerkt.
**Herkunft:** AP-070 Teil A (Entscheidungen 2026-10-27/28; Hinweis für Teil B: `compliance-guard` prüft die Sichtbarkeit nach dem Personenwechsel); hängt an Q63.
**Wer:** Sirat, mit `compliance-guard` — spätestens vor der Pilot-Vorführung der Bestellung von Hand (nur noch die Ablage auf dem Gerät).

---

Q76 ist aus AP-070 Teil A (Phase 4, 2026-10-27/28) entstanden — eine Lücke für den Betrieb, keine Entscheidung.

### Q76 · Die Tablet-App meldet Fehler an keine Fehlerüberwachung
**Warum wichtig:** `apps/web-staff` schickt Fehler an keine Fehlerüberwachung. Prüft die App eine Server-Antwort mit Zod und sie passt nicht (Schema-Bruch zwischen Server und App, z. B. nach einem Update nur auf einer Seite — vgl. Q63), sieht das Personal einen allgemeinen Fehler, aber **niemand bei fluvo erfährt davon**. Q52 behandelt Sentry bisher nur für den **Server** (500er-Pfad der HTTP-Grenze); für den **Browser** gibt es weder Frage noch ADR. **Sentry (EU-Region)** wäre auch hier ein **neuer Unterauftragsverarbeiter** (security.md) → Rückfrage an Sirat. **Zu klären:** Fehler der App überhaupt melden — über Sentry im Browser, oder personenfrei an einen eigenen Endpunkt des fluvo-Servers (kein neuer Dienst)? Was darf mit: nur Fehlerart, Route, App-Fassung und IDs — nie Payloads, Namen, Rufnummern, Adressen, Suchbegriffe, Geräte-Token (Regel 8, ADR 0037).
**Beide Wege offen halten:** Schema-Brüche in der App weiter als typisiertes Ergebnis führen (`timedRequest`/`readParsed` in `apps/web-staff/src/api/http.ts`), sodass ein Melde-Adapter an **einer** Stelle eingehängt werden kann; kein externer Dienst ohne Sirats Ja.
**Ergänzung 2026-10-30 (AP-070 E-b1, [ADR 0045](decisions/0045-verbindungs-und-stoerungserkennung-tablet-app.md)):** Zwei weitere Stellen, an denen ein Fehler heute nur lokal sichtbar ist: (1) Wirft ein Zuhörer des Transport-Signals (`apps/web-staff/src/connectivity/transport-signal.ts`), steht nur `transport-listener-error` mit der Fehlerart in der **Browser-Konsole** — ein Programmfehler, der die Verbindungserkennung lahmlegen kann, bliebe unbemerkt. (2) Server: Fehler ruhender Datenbank-Verbindungen landen als JSON-Zeile auf **stderr**, nicht im API-Log (wird mit [AP-076](arbeitspakete/AP-076-db-verbindung-verwerfen.md) nachgezogen). Beide gehören in den Melde-Adapter, sobald entschieden ist.
**Herkunft:** AP-070 Teil A Phase 4; ergänzt [Q52](#q52--fehler-sichtbarkeit-und-härtung-der-http-grenze-vor-internet-deployment) (Sentry für den Server; das Briefing nennt Sentry in der EU-Region als Monitoring); [ADR 0037](decisions/0037-anmelde-oberflaeche-geraetetoken-cookie-dauer-csrf.md) (Geräte-Token nie in Fehlerberichte).
**Wer:** Sirat (Sentry ja/nein, neuer Unterauftragsverarbeiter), gemeinsam mit Q52 — vor dem ersten nicht-lokalen Betrieb.

---

Q77 ist aus AP-070 Teil B (Vorführung, 2026-10-28) entstanden — eine Lücke für den Betrieb, keine Entscheidung.

### Q77 · Kein Leseweg zu erledigten Bestellungen vom Vortag
**Warum wichtig:** Bleibt eine Eingabe nach einem unklaren Ausgang beim Anlegen gesperrt ([ADR 0043](decisions/0043-genau-einmal-anlegen-tablet-app.md)), soll die Annahme vor „Eingabe verwerfen“ **erst in der Übersicht prüfen**, ob die Bestellung doch angelegt wurde. Gesperrte Eingaben überstehen das Ende des Geschäftstags ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md)). Die Lesewege der Annahme zeigen aber nur offene Bestellungen und „erledigt heute“ (Übersicht, Heute-Seite) — eine **schon erledigte Bestellung vom Vortag** findet die Annahme nirgends. Die Prüfung einer ungeklärten Eingabe vom Vortag ist damit nicht möglich.
**Zu klären:** Braucht die Annahme einen Blick auf den Vortag (z. B. Heute-Seite mit Wahl „gestern“), oder genügt ein gezielter Weg nur für gesperrte Eingaben (z. B. Abfrage über den Idempotenz-Schlüssel des Entwurfs, ohne Personendaten)? Wie weit zurück, und für welche Rollen?
**Beide Wege offen halten:** Keine Suche über alle Zeiträume bauen ([ADR 0038](decisions/0038-suche-mit-personendaten-nur-post-body.md)); ein Vortags-Weg bleibt fachlich auf einen Geschäftstag begrenzt. Der Hinweis „erst in der Übersicht prüfen“ bleibt bis dahin der einzige Schutz.
**Herkunft:** AP-070 Teil B, Schlussrunde und Vorführung 2026-10-28 („erledigte Bestellungen vom Vortag sind in der Annahme nicht auffindbar“); hängt an Q10 (Haltedauer gesperrter Entwürfe).
**Wer:** Sirat (Produkt), `architect` als Vorlage — vor der Pilot-Vorführung der Bestellung von Hand.

---

Q78 ist aus AP-070 Teil D2 (Straßenvorschläge, 2026-10-29) entstanden — offene Fragen zur Bedienung am Gerät, keine Entscheidung.

### Q78 · Bedienung am Annahme-Tablet: echte Tastatur, installierte App, Großschreibung im Straßenfeld
**Warum wichtig:** Teil E von AP-070 baut die Tablet-Bedienung (Tipp-Schutz, Fokus ins Suchfeld beim Öffnen einer Bestellart, feste Höhe und Modus „Tastatur offen“). Drei Annahmen dahinter sind nicht bestätigt: (1) Wird in der Annahme nur die **Bildschirmtastatur** genutzt, oder auch eine **echte Tastatur**? Davon hängen Tastatur-Kürzel, Tab-Folge und das Verhalten des Vorschlagsfelds ab. (2) Läuft die App am Tablet **installiert** (zum Startbildschirm hinzugefügt, ohne Browserleiste) oder **im Browser**? Das ändert Höhe, Zurück-Geste und das Übernehmen neuer Fassungen (Q63). (3) Soll das Straßenfeld **automatisch großschreiben** (Satzanfang)? Auf dem iPad öffnet Safari die Tastatur außerdem nur, wenn der Fokus noch im selben Tipp gesetzt wird — der Wunsch „Fokus direkt ins Suchfeld“ (Sirat 2026-10-30) ist dort davon abhängig.
**Beide Wege offen halten:** Bedienung zuerst für die Bildschirmtastatur bauen, ohne Tastatur-Wege zu verbauen; Höhen über die Tokens und den Modus `kb-open` steuern, nicht an eine Browserleiste koppeln.
**Herkunft:** AP-070 Teil D2 („Offene Fragen an Sirat“) und Wunsch zu Teil E (E-c2), 2026-10-29/30.
**Wer:** Sirat (am Gerät, mit dem Piloten) — vor der Scheibe E-d1 (feste Tablet-Höhe) bzw. dem Gerätedurchgang E-e.
