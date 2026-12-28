# Offene Fragen [OFFEN]

Stand: 2026-12-26 · Gepflegt von `doc-updater`.

Regel: **Nicht raten.** Nur was von der Antwort abhängt (im Zweifel hängt es ab), wird nicht gebaut: Sirat fragen.

Beantwortet ist eine Frage nur mit ✅ in der Überschrift; sie steht dann in [open-questions-erledigt.md](open-questions-erledigt.md). Nummern Qn bleiben; neue Fragen bekommen die nächste freie.

---

### Q1 · Rufumleitung: Kommt die Nummer des Anrufers an? (teilweise beantwortet)
Der Overflow-Modus nutzt „Rufumleitung bei Nichtmelden“; je nach Netzbetreiber kommt die Nummer des Restaurants statt des Anrufers an (Stammkunden-Erkennung scheitert), und der Kunde hört erst 15–20 s Klingeln.
**Stand:** Am Pilot-Anschluss **kommt die Anrufernummer an** (Test 2026-09-25, Umleitung auf ein eigenes Handy nach ca. 5 s): **nur mit Handy geprüft**.
**Offen (→ AP-001 Stufe 2, ohne erneuten Pilot-Termin):** ob die Voice-Plattform selbst `from_number` genauso anzeigt; kürzeste einstellbare Klingeldauer; Besetzt-Umleitung; gleichzeitige Anrufe; Alltag des Umschaltens (D5); Telefonanbieter/Anschlussart (Einstellbarkeit in FA-13, Anbieter in FA-20).
**Beide Wege offen halten:** `get_customer_by_phone` muss mit „keine Nummer“ umgehen; Alternative Portierung bzw. SIP.
**Wer:** Sirat + Netzbetreiber des Piloten; Rest über AP-001 Stufe 2.

### Q2 · TSE bei Internetausfall und Signaturzeitpunkt
Offen sind Ausfallregeln und der Signaturzeitpunkt (bei Bestellung oder Zahlung; bei Barzahlung an der Tür liegen beide auseinander), dazu Online-Zahlungen und Trinkgeld.
**Stand:** fluvo **kassiert im Piloten nicht** ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)): keine Zahlung, kein Gutschein-Fakt; bezahlt wird an der Kasse des Restaurants. Kassier-, Schicht- und Abschluss-Code ist stillgelegt (AP-040), Kassendaten liegen als append-only Fakten vor (ADR 0023). Der Tagesabschluss ist geldfrei (`closeBusinessDay` prüft nur „keine fällige Bestellung mehr offen“); `business_day.closed` steht im GoBD-Trail, ohne Kassen- oder TSE-Bezug. Der Pilot hat **keine eigene Steuerberatung**, fluvo braucht eine **eigene** Steuerberaterin.
**Fragen an sie, vor Pilotstart (Wortlaut in `docs/konzept/vertraege/datenwoerterbuch.md`):**
1. Ist fluvo **ohne Kassierfunktion** (nur Bestellaufnahme, Bon, Übergabe-Status) ein elektronisches Aufzeichnungssystem nach **§ 146a AO** mit **TSE-Pflicht**, und welche **GoBD-Pflichten** bleiben für Bons und Bestellsummen?
2. Darf der **geldfreie Tagesabschluss** so bleiben, oder muss er anders benannt/modelliert werden, damit er nicht als Kassenabschluss gilt? Ein DSFinV-K-Export hätte im Piloten keine Zahlart-/TSE-Daten (gewollt). Übersicht und Tagesabschluss zeigen eine „Summe laut Bons, geliefert oder abgeholt“: nur gelesen, nicht gespeichert, nicht im Ereignis, je Bestellung an ihrem Geschäftstag (bei Vorbestellung der Tag der Wunschzeit). Ändert das die Einordnung? Eine Reklamation an einem späteren Tag senkt die Summe des Geschäftstags der Bestellung, solange er nicht abgeschlossen ist; danach lehnt fluvo sie ab (`day_closed`). Zulässig? Seit [ADR 0082](decisions/0082-tagesabschluss-wieder-oeffnen.md) kann der Inhaber einen versehentlichen Abschluss am selben Geschäftstag wieder öffnen und den Tag später erneut abschließen; beide Abschlüsse und das Öffnen bleiben mit Person, Uhrzeit und Grund unveränderlich gespeichert. Ändert das die Einordnung, und was müsste gelten, sobald flovu kassiert?
3. **S1:** Brutto-Führung des eingefrorenen Positionspreises + `tax_cents` je Position; DSFinV-K-Pflichtangaben nach Löschung der Personendaten.
4. **S2:** Darf eine als Test markierte Bestellung (`orders.is_test`) an die TSE?
5. **S3:** Sind die Freitextfelder des Tresen-Abschlusses (`comment`/`discrepancy_reason`) aufbewahrungspflichtig und personenbezugsfrei zu halten?
6. Muss die `order_number` in DSFinV-K **lückenlos** sein, oder genügt die Lückenlosigkeit von `order_events.seq`? (Bauannahme: Zähler `order_counters` je Tenant, Lücken bei Rollback hinnehmbar.)
7. Welcher **Steuersatz gilt für die Liefergebühr** (Nebenleistung der Hauptleistung, bei gemischten Sätzen anteilig)? Muss die enthaltene USt je Beleg gespeichert werden? (Bauannahme: reiner Betrag ohne Steueraufteilung, Steuerspalten später additiv.)
8. Welcher **Steuersatz gilt für den Aufpreis eines Extras**? (Bauannahme: erbt den Satz der Position — Sirat 2026-10-07, Bauentscheidung, keine steuerliche.)
9. Der **geänderte Bon** (Aufdruck „GEÄNDERT“, neue Summe, „vorher X €“) geht bei Lieferung an den Kunden. Ist er ein Korrektur- oder Ausgabebeleg mit eigenen Pflichtangaben oder Aufbewahrung? (Bauannahme: nein, solange fluvo nicht kassiert.)
**Gegenstandslos, solange nicht kassiert wird, lebt mit dem Kassieren wieder auf:** Barzahlung neben bestehender TSE-Kasse aufzeichnen (oder nur „bezahlt: ja“), ab wann eigene TSE? Darf die Türbarzahlung einer Lieferung nur auf Papier stehen? Bar-Aufzeichnungen auf Papier an Ausfalltagen und Dokumentation des Ausfallzeitraums (Variante B, FA-14). Braucht das Kassenbuch einen Wechselgeld-Anfangsbestand (ADR 0012)?
**Weiter offen (kassier-unabhängig):** Signaturzeitpunkt, `payments`/`fiscal_transactions`, Karte, fiskalischer Storno (Q3).
**Beide Wege offen halten:** `fiscal_transactions` mit Status `pending/signed/failed_outage`, an ein Event statt an einen festen Status gebunden; Fahrer-Zuordnung und Teilzahlungen je Zahlart im Datenmodell vorsehen.
**Wer:** **eigene** Steuerberaterin von fluvo, **vor Pilotstart**. Sirat beauftragt und leitet weiter.

### Q3 · Storno und Teilstorno nach Signatur bzw. nach Lieferung
Unklar bleibt die **fiskalische** Seite des Storno.
**Stand (Rechte und Zustände entschieden, ADR 0007/0009, gebaut):** Vor erfasster Zahlung storniert die Annahme frei, danach nur der Inhaber; Grund aus fester Liste immer Pflicht. Kein Storno-Bon, Küche per Zuruf; Fahrer dürfen nicht stornieren. Aus einem Endzustand (`delivered`/`handed_over`) nur der Inhaber und nur bis zum Tagesabschluss des Fälligkeitstags (FA-11/K3). `amendOrder` ändert nur `received` + unbezahlt, sonst Storno + Neuanlage. Der Zahlungs-Zweig greift im Piloten nie (ADR 0033, `payment_recorded` ist dauerhaft `false`) und lebt mit dem Kassieren wieder auf.
**Offen (fiskalisch):** bis zu welchem Zustand zulässig, TSE/Signatur, Erstattung bezahlter Online-Bestellungen, Teilstorno, `ended_unpaid`, DSFinV-K. „Zahlung erfasst“ ist nur ein Funktionsparameter, nichts persistiert: beide Antworten bleiben möglich.
**Wer:** Sirat (Rechte — erledigt) + **eigene** Steuerberaterin (fiskalisch; siehe Q2).

### Q4 · Eskalation, wenn niemand abnimmt
**Stand:** Sechs Eskalationsgründe entschieden (ADR 0007, K1). Weg (Studio E6, E14; gebaut mit Vorlage 13, noch nicht live): erst Rückruf-Zettel (AP-221), dann Durchstellen an die **zweite Nummer, die jedes Restaurant hat** (Pflicht beim Einrichten, Sirat 2026-12-17). Allergen-Fragen: KI bietet an zu verbinden (AP-230).
**Offen:** Schleifen-Test D4; sieht der Inhaber, dass eine neue Nummer im Notfall-Agenten noch nicht live ist (AP-239)?
**Wer:** Sirat, mit dem Piloten.

### Q5 · Sehr große Speisekarten im Voice-Prompt
**Stand:** Namen von Gerichten und Größen im Aufnahme-Knoten bis 4.000 Zeichen, sonst ohne Liste; Hörhilfe über 100 Namen: schwierige Wörter der ganzen Karte (ADR 0068).
**Offen:** Verständnis und Kosten mit und ohne Liste vergleichen.

### Q6 · Geocoder für `validate_address`
Der Dienst läge im latenzkritischen Pfad (Unterauftragsverarbeiter, EU-Standort, Kosten).
**Stand:** Zone und Straßenvorschläge kommen ohne Geocoder aus: Jede Zone hat Namen und Postleitzahl (`delivery_zones`, `resolveDeliveryZone`, [ADR 0053](decisions/0053-lieferzone-benannter-ortsteil.md)), Straßen kommen aus der OSM-Straßentabelle `streets` ([ADR 0029](decisions/0029-strassenliste-ohne-tenant-id.md)). Keine/mehrere Zonen → KI übergibt (FA-03), Annahme wählt (FA-05).
**Offen (unkritisch):** Geocoder **nur noch** für die Existenzprüfung der Adresse und einen fehlenden Ortsteil (die Straßentabelle belegt Existenz nicht amtlich). Kandidaten: EU-OSM-Dienste, Nominatim/Photon, kommerziell; Zeitlimit und Cache nötig. ODbL → Q57.
**Wer:** Sirat nach Vorschlag des `architect`.

### Q7 · Online-Zahlung: Mollie oder Stripe
**Stand (Sirat, 2026-12-24):** Mollie hinter `PaymentProvider`-Adapter, über das Konto des Restaurants; vorher Risikotest im Testmodus ([AP-268](arbeitspakete/AP-268-website.md)).
**Wer:** Sirat nach dem Risikotest.

### Q8 · Lokaler Bon-Druck ohne Internet
Eine per HTTPS geladene PWA darf einen Drucker unter lokaler HTTP-Adresse nicht ohne Weiteres ansprechen (Mixed Content / PNA).
**Stand:** Druckweg **Star TSP143IV über CloudPRNT** ([ADR 0039](decisions/0039-druckweg-star-tsp143iv-cloudprnt.md)). **Ende B geklärt (FA-14):** Druckt der Bon offline nicht, bleibt die Bestellung sichtbar, Nachdruck nach Netz-Rückkehr, Küche bekommt solange einen Zettel. Laut Star-Tabelle kann das Modell (TSP143IV-UE) **kein WebPRNT über LAN**, nur über USB mit Android; am Gerät nicht ausprobiert.
**Offen:** ob **Ende A** mit USB am Android-Gerät oder nur mit einem anderen Modell (z. B. mC-Print3) geht; bis dahin Ende B. Zu entscheiden vor weiteren Restaurants, der Pilot hängt nicht daran.
**Wer:** AP-002 (Gerätetest) / Sirat.

### Q9 · Kostenampel: Was steckt in den gemessenen 0,13 €/Min?
Test vom 2026-09-18 ergab 0,13 €/Min bei einer Grenze von 0,15 €. Unklar, ob Telefonie-Minuten, Eskalationsanrufe und LLM-Kosten der Function Calls enthalten sind. (Die Zahlen sind nicht vertraulich, Sirat 2026-10-12.)
**Wer:** Sirat.

### Q10 · Löschfristen
Das Löschkonzept braucht konkrete Fristen für Kundenstamm, Lieferadresse an der Bestellung und `voice_calls`.
**Stand (Datenklassen entschieden, [ADR 0016](decisions/0016-drei-datenklassen.md)):** (a) DSGVO-löschbar, (b) GoBD 10 Jahre, (c) betrieblich ohne Personenbezug. Beschäftigtendaten sind nicht (c) und nicht der Kundenlöschung unterworfen (eigene Frist, A5); Löschjobs tabellen-scharf. Je Restaurant wird ein Kundeneintrag (Rufnummer, Name, Adresse) gespeichert, vorbehaltlich Anwalt.
**Vorläufig (Anwalt, 2026-11-19):** Kundeneinträge **24 Monate**; als Einstellung gebaut (AP-080/088). Sirat (F5): ab letzter Bestellung; Bestelldaten 24 Monate ab Bestelldatum; Rückruf-Zettel: ADR 0074 B1, Anwaltsfragen im Nachtrag dort.
**Fragen an den Anwalt (Wortlaut A1–A6 in `docs/konzept/vertraege/datenwoerterbuch.md`):**
- **A1–A6:** Rechtsgrundlage und Wortlaut der Einwilligungsfrage („Soll ich mir Ihre Adresse merken?“, auch bei Handannahme, Nachweis als Protokolleintrag ohne Audio); Löschfrist; darf bei Wiedererkennung die **volle Adresse** vorgelesen werden (Hausjurist empfiehlt Namensabgleich + Straße ohne Hausnummer); AVV-Formulierung (fluvo bleibt Auftragsverarbeiter); DSFA-/DSB-Pflicht des Restaurants; Identifizierung bei Auskunft/Löschung per Rufnummer.
- Text „Telefonische Bestellung“ für die Restaurant-Website (KI, „Adresse merken?“, Rückruf, USA): Genügen er und der AVV vor der ersten Bestellung (FA-20)? Restaurant ohne Website? Drei Sätze auf dem [Tresen-Blatt](vorlagen/tresen/tresen-blatt.html)?
- **Positionsnotizen** (`order_item_notes`, Klasse a, ≤ 140 Zeichen, evtl. Personendaten): Ohne Name/Telefon an der Bestellung sind sie über den Rufnummern-Weg nicht auffindbar. Reicht eine fristbasierte Löschung aller Notizen (alle Fassungen), welche Frist?
- **Beschäftigte (A5, § 26 BDSG, ggf. § 87 Abs. 1 Nr. 6 BetrVG).** Zulässig?
  - Löschfrist für `auth_sessions` und `auth_attempts` (Fehlversuche, Sperren).
  - Beschäftigtenbezug in den unveränderlichen Auth-Ereignissen (`staff.signed_in`/`auth.failed`/`auth.locked`, nur IDs) über 10 Jahre; die Anmeldung wird allein darüber nachvollzogen ([ADR 0036](decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md)).
  - Anzeige aktiver Beschäftigter (Anzeigename + Rolle, `POST /api/auth/people`) für Inhaber eines Geräte-Tokens vor der Anmeldung.
  - Verlaufsanzeige einer Bestellung (`GET /api/orders/:id/history`: „Mitarbeiter/Gerät hat um HH:MM quittiert/geändert/storniert“, nur die Art, auch „Gesamtpreis von Hand gesetzt/zurückgenommen“ ohne Beträge) für alle Rollen, oder ist sie Verhaltens-/Leistungskontrolle und auf den Inhaber zu begrenzen? Gebaut; Rollenbindung additiv möglich.
  - Akteur von Ausnahmen (`minimum_order_waived`, Gesamtpreis von Hand) im GoBD-Trail, und eine Auswertung „Ausnahmen je Person“ für den Inhaber?
  - Namen im Tagesabschluss und Inhaber-Protokoll ([ADR 0052](decisions/0052-namen-im-tagesabschluss.md)): Der Inhaber sieht Storno/`ended_unpaid` je Beschäftigtem und wer welche Pflege-Änderung vornahm (Anzeigename live, nie gespeichert oder geloggt). Gehört das in die Datenschutzinformation fürs Personal?
  - Bestellungen im Inhaber-Protokoll (ADR 0052, Nachtrag 2026-11-10): (a) namentliche Zuordnung von Storno, Änderung, „ohne Übergabe beendet“ und Gesamtpreis von Hand ohne Zeitgrenze? (b) Darf der Inhaber dort ältere Bestellungen bis zum Ablauf der Löschfrist (vorerst 12 Monate, A2) samt Rufnummer, Name, Adresse, Notizen (evtl. Allergieangaben, Art. 9) und Gesamtpreis von Hand einsehen, während die Annahme praktisch nur Tagesbestellungen sieht? (c) Darf bei allen übrigen Schritten die Rolle stehen, wenn sie im kleinen Betrieb die Person erkennbar macht, oder nur die Art? (d) Wie lange darf der Name ausgeschiedener Beschäftigter erscheinen?
  - Darf die volle Mitarbeiter-ID in einem 10-Jahre-Protokoll stehen? Und der Zeitpunkt, zu dem das Annahme-Tablet still wurde (`voice_intake.device_unreachable`, [ADR 0045](decisions/0045-verbindungs-und-stoerungserkennung-tablet-app.md))?
- **Auskunft:** Sie zeigt zwei Zeitpunkte am Kundeneintrag nicht: Einwilligung (`consent_logged_at`) und letzte Übernahme (`last_taken_over_at`). Reicht das für Art. 15?
- **Druckaufträge** (`print_jobs`, nur Kennungen): Frist?
- Der Nachtrag einer Adresse schreibt nur ein Ereignis ohne Werte; die alte halbe Angabe ist danach weg. Reicht das als Nachweis?
- Ist die unbegrenzte **Haltedauer gesperrter Entwürfe** mit Kundenangaben auf dem Tablet ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md)) mit der Speicherbegrenzung (Art. 5 Abs. 1 lit. e DSGVO) vereinbar, oder braucht es eine Höchstdauer?
- **Lese-Stand für den Ausfall (ADR 0051):** Auf dem geteilten Tablet liegen Adresse ohne PLZ, Gerichte mit „ohne“ und Notizen als Freitext (ohne Name/Rufnummer) bis Geschäftstagsende bzw. 16 h. (1) Rechtsgrundlage, Art. 9 bei „ohne Nüsse“/Allergie-Notizen, Verarbeitungsverzeichnis, Hinweis an die Annahme? (2) Reicht Löschen erst bei Zugriff ohne Netz? (3) Verzicht auf App-Verschlüsselung, wenn Geräteverschlüsselung und Bildschirmsperre Pflicht fürs Restaurant sind? (4) Anzeige nach Neustart ohne Sitzungsprüfung? (5) Betroffenenlöschung per Rufnummer findet diese Notizen nicht, sie verfallen nur über die Fristen.
- **Sicherungen (Q87):** Höchstdauer (Art. 5 Abs. 1 lit. e)? Darf Gelöschtes bis zum Ablauf in Sicherungen bleiben, wenn es nach einem Rückspielen erneut gelöscht wird (Art. 17), und wie lange ein personenfreies Löschregister? Gilt Art. 15 auch für Sicherungen? Frist für eine defekte Datenbank? Reicht es nach einem Einbruch, Löschungen von Hand zu wiederholen ([ADR 0066](decisions/0066-kundeneintrag-und-loeschweg.md))? **Startwert (ADR 0062):** 30 Tage; Sperre < Aufbewahrung ≤ Höchstdauer.
**Beide Wege offen halten:** Umfang der vorgelesenen Adresse, Modus (Frage/Hinweis) und Löschfrist als Einstellung je Restaurant. Der Löschweg (Q45) darf nicht nur an der Rufnummer ansetzen (Lieferadresse ohne Rufnummer ist möglich).
**Wer:** Anwalt.

### Q11 · Login-Details für Küche und Fahrer (teilweise beantwortet)
**Stand (Annahme und Inhaber entschieden und gebaut, ADR 0025/0026):** Gerätebindung per Geräte-Token, Person antippen + PIN, Sperre nach 5 Fehlversuchen für 5 Minuten, Sitzung höchstens 24 h; Inhaber per einmaligem E-Mail-Link. „Wer darf was“ erzwingt die HTTP-/Geräte-Grenze, die Inhaber-Gates für `confirmSettlement`/`closeBusinessDay` der Kern.
**Offen:** **Fahrer-QR-Token** (ADR 0008, nach dem Piloten) und **Offline-Anmeldung** (FA-14/ADR 0013).
**Wer:** Sirat nach Vorschlag.

### Q12 · Original des Briefings
Das Briefing liegt als Arbeitskopie in `docs/briefing.md`; das Original im Business-Brain-Vault (`outputs/fluvo/technik/fluvo Umsetzungs-Briefing.md`). Welche Datei ist künftig führend, und wie werden Änderungen zurückgespielt?
**Wer:** Sirat.

### Q14 · Zahlart Gutschein (Papier-Gutschein des Restaurants)
Der Papier-Gutschein fehlt im Briefing (nur Bar/Karte/Storno). In K1 bestätigt: eine kleine Zahlart, eine Bestellung kann **zwei** Zahlarten haben. Offen: fiskalische Behandlung und ob Nummer/Entwertung nötig ist oder „Gutschein über X €" reicht.
**Stand:** Im Piloten **gegenstandslos** — fluvo kassiert nicht (ADR 0033), kein Gutschein-Fakt. Lebt wieder auf bei Rückkehr des Kassierens. Der **kundengebundene** Gutschein ist eine eigene, spätere Funktion.
**Beide Wege offen halten:** Zahlung als Liste von Teilzahlungen je Zahlart, nicht als eine feste Zahlart.
**Wer:** fiskalische Behandlung → Steuerberaterin.

### Q15 · KI außerhalb der Öffnungszeit vs. Rufumleitung
Sirat will, dass das Telefon außerhalb der Öffnungszeit **durchklingelt wie heute** (KI geht nicht ran). Die Umleitung bei Nichtmelden greift aber unabhängig von der Uhrzeit. Ergänzt Q1.
**Stand:** Die KI ist nur aktiv, wenn sie eingeschaltet **und** geöffnet ist (Mittagspause zählt als geschlossen, FA-18); das prüft deterministischer Code. Beim **Annahmestopp** (FA-23) ist geöffnet, die KI geht ran und sagt ab (ggf. Vorbestellung). Kein eigener Bestellschluss (ADR 0009). Im Piloten setzt der **Telefonanbieter die Umleitung per Tastencode** (Variante X), die App zeigt nur den Code (FA-13); Variante Y (fluvo steuert per Regler) bleibt für die spätere SIP-Anbindung.
**Technische Grenze (ungeprüft bis AP-001):** Die Umleitung liegt beim Netzbetreiber; ist sie aktiv und die KI „aus“, kann fluvo nicht so zurückgeben, dass es „klingelt wie heute“ (dieselbe Nummer → Schleife). Wege: (A) Inhaber schaltet die Umleitung selbst ab (`#61#`/`#21#`); (B) zweite Nummer ohne Umleitung (kostet abgehende Minuten); (C) KI nimmt ab und sagt nur die Öffnungszeiten an (**weicht von Sirats Entscheidung ab, braucht sein Ja**); (D) Portierung. Überlegung Sirat: ein Regler „KI übernimmt nach X Sekunden“ und die KI evtl. **nie ganz abschalten**; das würde ADR 0006 ändern, nur auf ausdrückliche Ansage.
**Offen:** Geht die KI **außerhalb der Öffnungszeit** doch ran und nimmt **Vorbestellungen** an (ergänzt Q83)? Alltag des Umschaltens (D5) und kürzeste einstellbare Zeit (AP-001; Minimum ca. 8–10 s). Kosten einer Dauer-Umleitung ([Recherche](archiv/handoffs/2026-09-21-rufumleitung-recherche-testprotokolle.md)) gehören ins Preismodell; `TelephonyProvider`-Adapter (Regel 10), neuer Unterauftragsverarbeiter.
**Beide Wege offen halten:** Notausschalter in jeder Variante.
**Wer:** mit AP-001 und K4; Sirat + Netzbetreiber des Piloten.

### Q16 · Betreiber-Zentrale und Mandantentrennung
Der Betreiber sieht je Restaurant nur Gesundheitswerte ohne Personenbezug (KI erreichbar, Drucker online, Fehler, Bestellanzahl), keine Bestellungen oder Kundendaten. Ausnahme nur für die Abrechnung: ADR 0069. Offen: aktive Benachrichtigung bei Störung (Weg, Dringlichkeit), ohne Regel 6 zu umgehen.
**Wer:** in K9 mit `tenant-isolation-guard`; Sirat entscheidet den Benachrichtigungsweg.

### Q17 · Haftung bei selbst gepflegten Allergenen und Steuersatz
Nur der Inhaber darf Preise, Allergene und Steuersatz ändern (Warnung, Protokoll). Offen: Haftung bei falschen Angaben.
**Stand:** Die Annahme (`GET /api/menu`) zeigt keine Allergene (Sirat 2026-10-26). Anwalt: Reicht „Änderung bestätigen“ samt Ereignis als Nachweis? Steuerberaterin: Braucht ein neuer Steuersatz eine Begründung?
**Import ([ADR 0057](decisions/0057-speisekarte-import.md)):** Der Betreiber erfasst, der Kunde bestätigt schriftlich ([Vorlage](onboarding-checkliste.md)). Anwalt: Haftung von flovu, Wirkung der Vorlage (Punkt 7), genügt eine E-Mail, genügen Gruppenbezeichnungen, Bestätigung in der App nötig, bevor KI oder Website Allergene nennen? Steuerberaterin: Darf flovu Steuersätze vorschlagen? Nachweis per Hash in `menu.imported`, Aufbewahrung? **Fällig:** vor dem ersten Kunden über die Vorlage.
**Website ([ADR 0077](decisions/0077-website-eine-bestellstrecke-auftritt-je-restaurant.md)):** zeigt Allergene vor dem Kauf; **fällig** vor dem ersten echten Restaurant dort.
**Wer:** Anwalt; Steuerberaterin für den Import.

### Q18 · Abschluss je Mitarbeiter am Tresen und mehrere Börsen
Abschluss **je Mitarbeiter** mit eigener Börse und eigenem Wechselgeld; abends können zwei Leute gleichzeitig kassieren. Mit fluvo wird jede Bestellung erstmals elektronisch erfasst — fiskalische Behandlung **vor** Pilotstart klären. Ergänzt Q2.
**Stand (Ablauf entschieden, ADR 0007):** Abschluss in zwei Schritten — System zeigt den Soll-Betrag (Server rechnet, nie überschrieben); der Mitarbeiter bestätigt oder meldet eine Abweichung (dann Kommentar Pflicht); danach bestätigt der Inhaber (Code am Hauptgerät, keine Vertretung). Kassiert/fährt der Inhaber selbst, bestätigt er sich selbst (protokolliert).
**Offen:** die fiskalische Seite → Steuerberaterin.
**Wer:** fiskalische Behandlung → Steuerberaterin.

### Q19 · [FEST 17] und die Fahrer-App im App-Store
[FEST 17] sagt „PWA auf dem Privathandy, kein App-Store". Sirat will die spätere eigene Fahrer-App (ADR 0008, nach dem Piloten) im **App-Store** anbieten (Absicht, keine Entscheidung). Daran hängen Store-Hülle vs. native App, Entwicklerkonten, Freigabe, Update-Wege, Offline-Verhalten.
**Beide Wege offen halten:** Kern-Befehle kanalneutral; die Fahrer-Oberfläche als **eigene App getrennt von der Annahme**, damit sie später als PWA **oder** Store-App ausgeliefert werden kann.
**Wer:** `architect` bereitet die Folgen vor, Sirat entscheidet ausdrücklich (dann Briefing + eigener ADR). Fällig, **wenn die Arbeit an der Fahrer-App beginnt**.

### Q20 · Stations-Exemplar des Liefer-Bons (Papier mit Name, Adresse, Rufnummer)
Bei Lieferung druckt fluvo zwei Bons (ADR 0008); ein Exemplar bleibt an der Station mit **Name, Adresse, Rufnummer**, **außerhalb der Löschfunktion**. Sirat: Die Zettel werden abends gesammelt, nicht weggeworfen. Eine **Aufbewahrungs- und Vernichtungsregel** (Frist, Wegschließen, Vernichtungsweg) ist zwingend.
**Steuerberaterin:** Wird die Lieferadresse Teil eines aufbewahrungspflichtigen Belegs, wenn ein Bon mit halber Adresse gedruckt und später ersetzt wird?
**Anwalt (geänderter Bon):** „Geänderten Bon drucken“ erzeugt bei Lieferung zwei weitere Zettel; der ersetzte trägt eventuell eine überholte Adresse. Gilt die Vernichtungsregel auch für ersetzte Bons? Soll das Stations-Exemplar weniger Personendaten tragen (etwa ohne Rufnummer)?
**Beide Wege offen halten:** Frist und Vernichtungsweg als Vorgabe an das Restaurant, nicht in fluvo verdrahtet.
**Wer:** Anwalt (mit Q10), Umsetzung in der Einweisung (FA-20).

### Q21 · Offene Punkte aus dem Gegenlesen K1, die Sirat noch nicht beantwortet hat
- **B20** — **Testbestellung beim Onboarding** (FA-20): Wie wird sie als Test gekennzeichnet bzw. entfernt (landet in Bestellungen, Bon, Zählung, später Kasse/TSE)? → Q44.
- **Tagesübersicht / Log des Inhabers:** eigener Fall oder Teil von K10?
- **Bestellhistorie „das Übliche" (FA-02):** mehrere Adressen, neue Adresse merken, „das Übliche".
- **Onboarding-Reihenfolge ohne Wechselgeld-Schritt (FA-20):** Lesart Jarvis — Stammdaten → Module → Rufnummer/KI → Drucker → Öffnungszeiten → Liefergebiet → Speisekarte → Mitarbeiter/PINs → Geräte → Testbestellung → Übergabe per E-Mail-Link; Wechselgeld-Schritt entfällt (ADR 0012). **Von Sirat zu bestätigen.**
**Wer:** Sirat, beim Durchgehen der Fälle.

### Q29 · Fahrer-Enden (Scan lösen, „nicht zustellbar", Bargeld-Kassensturz)
Die fahrerbezogenen Endübergänge und das Wieder-Lösen des Scans sind mit dem Fahrer-Teil **zurückgestellt** (ADR 0008), nicht im Piloten-Zustandsmodell. Vorgemerkt für die Fahrer-App (FA-08/09/10).
**Beide Wege offen halten:** Kern-Befehle kanalneutral; `orders.driver_id`/`payment_method` vorbereitet, im Piloten leer.
**Wer:** Sirat/`architect`, wenn die Arbeit an der Fahrer-App beginnt.

### Q30 · Lebenszyklus des Restaurants (in Einrichtung → startklar ↔ gesperrt)
`tenants.status` ist ein eigenes Zustandsmodell, **nicht** das der Bestellung — gehört zu K9/FA-20/FA-21, nicht ins K3. Im Datenwörterbuch als Platzhalter geführt.
**Beide Wege offen halten:** Status als erweiterbare Literal-Union je Objekt; nicht mit dem Bestellstatus vermengen.
**Wer:** Sirat, ausarbeiten in K9.

### Q33 · Eigene Test-DB `fluvo_test` statt lokaler `fluvo` für den Lösch-Schutz
Der Lösch-Schutz der DB-Tests (`assertLocalTestDatabase`) erlaubt destruktive Operationen auf einer lokalen DB namens `fluvo` **oder** einer, die auf `_test` endet — solange die Entwicklungs-DB `fluvo` heißt, baut das Test-Setup sie mit auf. Sauberer: eigene `fluvo_test`. Braucht eine Änderung in Sirats lokaler `.env` (`PGDATABASE=fluvo_test`) — Agenten fassen `.env` nicht an.
**Wer:** Sirat (lokale `.env`).

### Q38 · Gebrandetes `Cents` statt roher `number`
`Cents` ist ein Alias auf `number`. Ein gebrandeter Typ (`number & { readonly __brand: 'Cents' }`) verhinderte, dass ein roher Euro-Wert oder eine Menge dort landet, wo Cent erwartet werden. Bei Einführung alle Stellen gleichzeitig umstellen, zentral in `packages/schemas`.
**Wer:** `architect`.

### Q39 · Payload je Ereignistyp als diskriminierte Union
Die Form von `order_events.payload` wird im Event-Writer nicht je Typ geprüft. Mit mehr Ereignistypen wächst der Nutzen einer **diskriminierten Union** `type → payload`, zentral in `packages/schemas`, geprüft am Eingang. Gehört zu K6.
**Wer:** Entwicklung / `architect`.

### Q41 · `OrderEventType` → `EventType` umbenennen?
Das Event-Log trägt auch Ereignisse **ohne Bestellbezug** (`menu_item.*`, ohne `order_id`/`seq`); `EventType` träfe es besser. Reine Benennung an einer Stelle (`packages/schemas`), bei der nächsten Arbeit am Ereignis-Katalog (K6).
**Wer:** Entwicklung / `architect`.

### Q43 · Validierung `tenants.timezone`/`business_day_cutoff` an der Schreibgrenze
`createOrder` rechnet den Geschäftstag aus `tenants.timezone` und `business_day_cutoff`. Fällt die Tagesgrenze in die **Umstellungsstunde** (02:00–02:59 Europe/Berlin), passen `businessDateFor` und `businessDayBoundsUtc` an Umstellungstagen nicht zusammen.
**Stand:** Das Schema des Restaurants (`packages/schemas/src/tenant.ts`) prüft die Zeitzone als IANA-Zone und lehnt eine Tagesgrenze in dieser Stunde ab.
**Offen:** Gilt das an jeder Schreibgrenze, und genügt die Prüfung der Zeitzone nur als String in `session-reads.ts`?
**Beide Wege offen halten:** Validierung als Schema-Regel, nicht verstreut.
**Wer:** Entwicklung / `architect`.

### Q44 · Testbestellung in einem echten Restaurant
Die Testmarke liegt am Restaurant (`tenants.is_test`); `createOrder` übernimmt sie in `orders.is_test`, ohne Eingabefeld (AP-210, E1). Offen bleibt die Testbestellung in einem echten Restaurant beim Onboarding (FA-20, B20: Bon, Zählung, später Kasse/TSE; S2/Q2).
**Wer:** Entwicklung, mit der **Onboarding-Scheibe** (FA-20).

### Q46 · Zählt der Zonenbezug im 10-Jahres-Beleg als Personenbezug?
Eine Lieferbestellung trägt `orders.delivery_zone_id` (Klasse b, 10 Jahre). Nach Löschung der Kundendaten bleibt der Zonenbezug am Beleg. Umfasst eine Zone **nur eine einzige PLZ**, grenzt er den Lieferort so eng ein, dass er faktisch wieder auf einen kleinen Personenkreis zeigen könnte. Ist er dann noch personenbezugsfrei, oder muss er bei der Kundenlöschung entfernt/vergröbert werden?
**Beide Wege offen halten:** `delivery_zone_id` ist nullable (Q22-Pfad); ein späterer Löschweg könnte ihn mitnehmen, ohne den Beleg zu brechen.
**Wer:** Anwalt (mit Q10/A1–A6).

### Q47 · Pflegebefehl für Zonen und Öffnungszeiten (Fehlpflege beim Einrichten abfangen)
**Stand:** Zonen und Öffnungszeiten pflegt der Inhaber inzwischen selbst (AP-103, AP-104, AP-109); Fehlpflege sortieren die Lesewege einzeln aus und melden sie als Pflege-Hinweis (`zone_incomplete`, Entwurf [ADR 0041](decisions/0041-lesewege-fehlpflege-einzeln-aussortieren.md)).
**Offen:** Was sonst erst der Kunde merkt: gar keine Öffnungszeiten; gültige Zeitzone (Q43). Beim Pflegen schon geprüft: Gebühr und Mindestwert einer Zone, kein Öffnungsfenster über die Tagesgrenze (FA-18-T12). DB-Prüfregeln → Q74.
**Beide Wege offen halten:** Validierung als Schema-/Domänenregel am Befehl; Grants mit dem Befehl, nichts auf Vorrat.
**Wer:** Entwicklung / `architect` (FA-17/FA-18/FA-20).

### Q48 · Q22-Ausnahmepfad (Handannahme außerhalb aller Zonen) als eigene FA-05-Scheibe
Q22 (beantwortet 2026-09-22) sieht vor, dass die Annahme per Ausnahme eine Lieferung **außerhalb aller Zonen** anlegt, mit manueller Gebühr und Lieferzeit aus dem 15-Minuten-Raster. Gebaut ist das nicht.
**Stand:** Von Hand geht nur die Ausnahme **unter dem Mindestbestellwert** (FA-05 4b, nur Person als Akteur, nur im Protokoll). Außerhalb aller Zonen lehnt der Kern mit `outside_delivery_area` ab; die Oberfläche bietet „Nicht im Liefergebiet? Als Abholung aufnehmen“ (Sirat 2026-10-28).
**Beide Wege offen halten:** `delivery_zone_id`/`delivery_fee_cents` sind nullable, keine Migration nötig; der Ausnahmepfad käme als eigener Eingang der Handannahme.
**Wer:** Entwicklung / `architect` / Sirat, eigene FA-05-Scheibe.

### Q49 · Konvention der Ergebnis-Typen vereinheitlichen (TS-Typ vs. Zod-Schema)
Die Kern-Befehle liefern typisierte Ergebnis-Unionen **uneinheitlich**: `createOrder` als TS-Typ, `advanceOrder`/`cancelOrder` als Zod-Schema. Nötig ist ein Schema dafür nicht (Ergebnisse sind keine Eingabe), es gibt aber eine zentrale Fassung. Eine Konvention wählen, Abweichler bei nächster Berührung angleichen, nicht vorher einzeln umbauen.
**Wer:** Entwicklung / `architect` / `type-design-analyzer`.

### Q51 · Kontoinhaberschaft Meta/Twilio und Auftreten als Dienstleister vor Gründung
WhatsApp (Meta) und Telefonie (Twilio) brauchen Konten mit rechtlichem Inhaber. Sirat meldet ein **eigenes Gewerbe (Einzelunternehmen)** an; die Konten laufen auf **fluvo**, nicht auf den Piloten. fluvo tritt dem Piloten schon vor einer Kapitalgesellschaft als Dienstleister gegenüber. (Die Nummern Q51–Q67 in ADR 0024 §6 sind Kandidaten für WhatsApp und hier anders vergeben: bei Eintragung neu nummerieren.)
**Offen (Anwalt):** AVV-Vorlage für den Piloten (fluvo als Auftragsverarbeiter): Wortlaut und Zulässigkeit für das Einzelunternehmen; ob ein **späterer Wechsel zur UG** eine **neue Meta-Verifizierung** erzwingt (Vault Q18).
**Bauvorgabe (kein Rechtsvorbehalt):** Für Tests **nie** die bestehende WhatsApp-Nummer des Piloten nutzen, immer eine **neue** Nummer.
**Wer:** Anwalt (AVV, Verifizierung); Sirat (Gewerbeanmeldung, Nummernwahl für Tests).

### Q52 · Fehler-Sichtbarkeit und Härtung der HTTP-Grenze vor Internet-Deployment (teilweise beantwortet — ADR 0060, ADR 0061)
**Stand:** Kein Sentry im Piloten, eigener Meldeweg ([ADR 0060](decisions/0060-fehler-meldeweg-ohne-sentry.md)); Härtung hinter dem Türsteher ([ADR 0061](decisions/0061-betrieb-hinter-dem-tuersteher.md)); Anmeldung und Lesewege prozesslokal gedrosselt ([ADR 0036](decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md) D2 und Nachträge).
**Offen:**
- Prüfung von außen mit echter Domain (Absender bei IPv4/IPv6, Zertifikat, Port 80, Protokolle des Türstehers): Abnahmekriterium von AP-156.
- **Frage an Sirat:** Restaurants hinter einer gemeinsamen öffentlichen Adresse teilen sich die Bremsen je Quelle (Netzrand, Anmeldung, `/health`, Drucker). Hinnehmen oder Töpfe neu bemessen?
- Eine geteilte Drossel erst bei einer zweiten Programm-Instanz.
- Auffällige Idempotenz-Wiederholungen (gegen stornierte/beendete Bestellung) später als tägliche Summe auf den Meldeweg (ADR 0060 Abschnitt 2); vor dem Anschluss der Telefon-KI festlegen, dass ein Idempotenz-Schlüssel nie für eine inhaltlich andere Bestellung wiederverwendet wird.
- Sobald Rollen **ohne** Rufnummern-Recht entstehen (Küche, Fahrer), muss die Suche rollengebunden werden.
**Beide Wege offen halten:** geteilte Drossel und weitere Melde-Umsetzungen additiv einhängbar; kein externer Dienst ohne Sirats Ja.
**Wer:** Sirat (gemeinsame Adresse) / Entwicklung (AP-156), **vor dem ersten nicht-lokalen Betrieb**.

### Q53 · Pilot-Handgerät: Modell, Bildschirmdiagonale, Auflösung
Das Design-System „Fokus“ (ADR 0032) ist auf Tablet quer **1280 × 800** ausgelegt; ein abweichendes Display verschiebt Lesbarkeit, Zeilenhöhe und die **safe-area** des fixierten Fußes.
**Stand (Teilantworten Sirat):** **Android-Tablet** (Klasse 11 Zoll, 1920 × 1200 px; Beispiel Samsung Galaxy Tab A9+), **Chrome und TalkBack**, **installierte App**; gemessen **1280 × 800 CSS-Pixel** bei `devicePixelRatio` **1,5** (Q79). iPad/Safari ist nicht Ziel (Kommentar in `apps/web-staff/src/new-order/use-box-tap.ts` bei Gelegenheit bereinigen).
**Offen:** das **genaue Modell** beim Piloten.
**Beide Wege offen halten:** Maße nur über die Tokens in `docs/konzept/oberflaechen/design-system/tokens.css`, am Gerät nachjustieren.
**Wer:** Sirat; mit AP-002 (Gerät/Druck).

### Q54 · 18 ungeparste `*ResultSchema` behalten oder streichen?
In `packages/schemas` liegen 18 `*ResultSchema` ohne Nutzung im Produktionscode. Behalten als Vertragsdokumentation oder streichen? Hängt an Q49, gemeinsam entscheiden.
**Wer:** Entwicklung / `type-design-analyzer`, mit Q49.

### Q56 · Impeccable-Detektor und Design-Hooks im ersten Oberflächen-Code-AP?
Impeccable (Apache-2.0) bringt ~60 Regeln gegen typische KI-Gestaltungsmuster, als Kommandozeile (CI-fähig) und Claude-Hooks. [ADR 0032](decisions/0032-design-system-fokus.md) entscheidet die Frage **nicht**; die Regeln sind als Wissen übernommen, ein eigener Zaun-1-Hook gegen freie Werte (gegen `tokens.css`) ist geplant.
**Bedenken:** lädt beim ersten Start ein Programm aus dem Netz (neue Abhängigkeit); ruft impeccable.style auf und sendet anonyme Telemetrie (abschaltbar: `DO_NOT_TRACK=1`, `"telemetry": false`); legt eine eigene `DESIGN.md` an (zweite Quelle).
**Offen:** Läuft zusätzlich der Detektor (nur CI oder auch Hooks, Telemetrie aus, ohne eigenen Skill)?
**Wer:** Sirat (neue Abhängigkeit) / `security-reviewer`.

### Q57 · ODbL und die OSM-Straßentabelle: greift Share-Alike, und welcher Hinweis ist Pflicht?
**Nicht juristisch geprüft** (Einschätzung aus den Lizenztexten, keine Rechtsberatung). fluvo hält eine aus OpenStreetMap abgeleitete Straßentabelle (Straße, Ort, Ortsteil, PLZ; ADR 0029) und zeigt daraus Straßenvorschläge. Muss fluvo sie unter der ODbL 1.0 weitergeben (Share-Alike)? Welcher Quellenhinweis wo? Was ändert eine spätere Website?
**Einschätzung:** Die Tabelle ist sehr wahrscheinlich eine „Derivative Database“. Share-Alike (§4.4) greift nur bei „Publicly Use“; ob Restaurant-Mitarbeiter „unter fluvos Kontrolle“ stehen, ist zweifelhaft, „nur intern“ also **nicht belastbar**. Ein einzelner Vorschlag ist eher „Produced Work“, aber §4.6 verlangt dann ein Angebot der abgeleiteten Datenbank: **§4.6 ist das eigentliche Risiko**. Reichweite klein (nur die Straßentabelle). Der **Quellenhinweis** ist Pflicht, sobald Dritte Vorschläge sehen (§4.3): „© OpenStreetMap-Mitwirkende“ + Lizenz-Link nahe am Inhalt, plus ein erreichbarer Ort mit Herkunft/Lizenz. Endkunden einer Website sind eindeutig „Publicly“ → Hinweis + Impressum/Datenschutz, Abruf-Schnittstelle drosseln.
**Was ein Anwalt bestätigen müsste:**
- Sind Restaurant-Mitarbeiter gegenüber fluvo „Publicly“ (§1.0, „under Your control“)?
- Ist die Anzeige einzelner Vorschläge ein „Produced Work“, obwohl die vollständige Tabelle dahintersteht, und löst das §4.6 aus?
- Reichen Import-CSV plus Importskript zum Download für §4.4/§4.6? Genügt „Quelle/Stand“ je Zeile als Herkunftsnachweis?
- Bleibt die übrige fluvo-DB unberührt, wenn Vorschläge per Join verknüpft werden (Collective Database)?
- Wirkt sich die PLZ-Zuordnung aus, falls sie aus einer anderen Quelle als OSM stammt?
**Empfehlung:** nicht blockieren, aber handeln, *als ob* Dritte die Vorschläge sehen: Hinweis von Anfang an, Tabelle sauber getrennt (nur OSM-Spalten + `quelle`/`stand`), §4.6 vorsorglich erfüllen (ODbL-Datei, vorher mit Anwalt), vor der Website-Scheibe klären und drosseln; Rückfall: Quelle hinter dem neutralen CSV-Format austauschen (Regel 10), notfalls amtliche Liste.
**Stand:** Der Quellenhinweis steht als feste Fußzeile im Vorschlagsfeld (`OPENSTREETMAP_ATTRIBUTION`). Sein Link ist nicht per Tab-Taste erreichbar (Abweichung WCAG 2.1.1; Sirats Ja steht aus); eine Seite „Lizenzen / Datenquellen“ ist vorgeschlagen.
**Fundstellen (zuletzt 2026-10-15 gelesen, vor der Anwaltsrunde im Original gegenlesen):** ODbL 1.0 (opendatacommons.org/licenses/odbl/1-0/, §1.0/§4.3–§4.6); OSMF Community Guidelines („Produced Work“, „Substantial“, „Geocoding“, „Collective Database“, „Horizontal Map Layers“); Attribution Guidelines.
**Wer:** Sirat → Anwalt (mit den übrigen Rechtsfragen); `compliance-guard` vor der Website-Scheibe.

### Q61 · Test des Annahme-Screens mit einer echten Aushilfe beim Piloten
Referenz-Screen und Design-System „Fokus“ sind gegen Prüfwerkzeuge und WCAG AA abgenommen, aber **nicht mit einer echten Aushilfe** unter Stoßzeit getestet (Lesbarkeit, Klickwege, Jetzt-Leiste, Tippziele). Belastbar erst am realen Gerät (Q53); Ergebnisse fließen über die Tokens zurück.
**Wer:** Sirat, beim Piloten (mit Q53).

### Q63 · Aktualisierung der Annahme-App auf dauerhaft laufenden Tablets — **dringend vor dem Piloten**
Ein dauerhaft laufendes Tablet soll eine neue Fassung übernehmen, ohne eine laufende oder gesperrte Eingabe zu überfahren ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md), Q75).
**Stand 2026-11-05:** Automatische Übernahme gebaut ([AP-093](arbeitspakete/AP-093-app-update-tablet.md)), Test am Pilot-Tablet und Sirats Bestätigung der Strategie stehen aus.
**Offen (Einzelheiten in AP-093, „Braucht von Sirat“):** Strategie „automatisch, sobald nichts offen ist und 30 Sekunden niemand das Tablet berührt hat“; `/neu` hält immer; oder stattdessen ein sichtbarer Hinweis mit manuellem Neuladen? Dazu die Übernahme in der installierten App am Gerät. Der Asset-Hash im Serverlog belegt nur das Vorabladen, **nicht**, dass die App die neue Fassung zeigt.
**Wer:** Sirat, am Pilot-Tablet (AP-159).

### Q65 · E-Mail-Versand der Einladung (teilweise beantwortet)
Der **Einladungslink** geht heute von Hand hinaus (ADR 0026). Ein Mail-Provider wäre ein **neuer Unterauftragsverarbeiter** → Sirats Entscheidung.
**Entschieden (Sirat, 2026-12-26):** Der Umfang der Inhaber-Seite für Personen, PINs und Geräte (`OwnerStaff.tsx`) bleibt wie gebaut.
**Offen:** Mail-Provider.
**Beide Wege offen halten:** Mail-Versand als eigener, austauschbarer Adapter (Regel 10), erst nach der Provider-Entscheidung.
**Wer:** Sirat, **vor der ersten echten Einrichtung beim Piloten**.

### Q67 · Kein Weg in der App, einen neuen Geräte-Code einzugeben
Ein Tablet mit gesperrtem/unbekanntem Geräte-Code zeigt nur „nicht als Annahme-Gerät eingerichtet“ (L25). Ein neuer Code kommt heute nur über den `#token`-Link oder durch Löschen des App-Speichers; für eine Aushilfe nicht bedienbar. **Zu klären:** Knopf „Neuen Code eingeben“ auf der Hinweisfläche, oder bleibt die Einrichtung beim Inhaber über den Link?
**Beide Wege offen halten:** Der Knopf ist additiv ergänzbar; Registrierung serverseitig unverändert.
**Wer:** Sirat (Produkt), mit Q65.

### Q68 · Datenbankseitiger Schutz der Projektionsspalten (`acknowledged`, `status`) gegen Rückwärts-Änderungen
`fluvo_app` darf `orders.acknowledged` und `orders.status` per Spalten-Grant ändern (Migrationen 0016, 0005). Dass das Merkmal nur `false`→`true` und der Status nur vorwärts wandert, erzwingt **allein der Kern-Befehl**; Kopf und `order_events` (GoBD) könnten auseinanderlaufen. **Zu klären:** DB zusätzlich absichern (Trigger `BEFORE UPDATE`, der Rückwärts-Übergänge ablehnt und/oder ein passendes Ereignis in derselben Transaktion verlangt), und gilt das **bereichsweit** für alle Projektionsspalten?
**Beide Wege offen halten:** Projektionsspalten nur über Kern-Befehle schreiben (Ereignis + Kopf in einer Transaktion); Trigger später per neuer Migration.
**Wer:** Sirat / `architect` + `database-reviewer`, vor dem Produktivbetrieb; einfachste Form: ADR-Nachtrag zu 0021.

### Q69 · Bestellnummern: fortlaufend je Restaurant oder täglich ab 1?
`order_counters` vergibt je Restaurant **eine** fortlaufende, nie zurückgesetzte Nummer; nach einem Jahr vier- bis fünfstellig. Restaurants kennen eher „die 12 von heute“. Das Konzept legt nur „je Restaurant eindeutig“ fest (K5, DB 1.2). **Zu klären:** täglich (je `business_date`) ab 1? Dann: Zähler und Eindeutigkeit je (Restaurant, Geschäftstag), Datum bei Rückfragen zu gestern anzeigen; Vorbestellungen zählen zum Geschäftstag der Fälligkeit. Nachvollziehbarkeit bleibt über UUID und Protokoll.
**Beide Wege offen halten:** Die angezeigte Nummer nirgends als technischen Schlüssel (heute `orders.id`, `?order=<uuid>`); keine Abhängigkeit von global fortlaufenden Nummern.
**Wer:** Sirat (Produkt), gern nach Rücksprache mit dem Piloten; kleine Scheibe vor der Pilot-Vorführung.

### Q71 · AI Act Art. 50: Reicht die Kurzform des KI-Hinweises, und brauchen Personal und Bons eine Kennzeichnung?
Dem **Anrufer** sagt es der feste erste Satz (Skill `fluvo-voice`), ab Vorlage 6 kurz: „KI-Assistent von …“. Offen: ob das ohne Anrede und Verb genügt und ob „KI“ reicht (`retell-ai/flow/bestellung/texte.md` A2); ob Belege, Bons oder die Anzeige fürs Personal eine Kennzeichnung brauchen (heute freiwillig „· KI").
**Beide Wege offen halten:** Der Kanal (`channel: 'voice'`) steht an jeder Bestellung; die Marke additiv ergänzbar/weglassbar.
**Wer:** Anwalt, Sirat entscheidet; vor echten Anrufen Testanruf über echte Leitung (AP-230).

### Q72 · Keine Obergrenze für Geräte und Sitzungen je Restaurant
`POST /api/devices` erlaubt beliebig viele Geräte, je Gerät eine aktive Sitzung. Ein Restaurant mit sehr vielen Geräten könnte den globalen Deckel der **Anmelde-Drossel** (`/auth/login`, `/auth/people`; ADR 0036 D2) füllen und andere eine Minute lang aussperren: Dienstverweigerung zwischen Mandanten, kein Datenleck. Die Such-Drossel hat dafür schon einen Deckel je Mandant, die Anmelde-Drossel nicht.
**Zu klären:** Obergrenze für Geräte je Restaurant (z. B. 10, Entitlement) und für aktive Sitzungen; globaler Deckel je Mandant proportional verteilt?
**Beide Wege offen halten:** beides additiv möglich.
**Wer:** Sirat (wie viele Tablets je Restaurant?), `architect`, vor dem zweiten Mandanten im Betrieb.

### Q73 · Idempotenz-Schlüssel und abgelaufene Sitzung in den Befehlen der Übersicht uneinheitlich
Zwei Ungereimtheiten in `apps/web-staff/src/orders/use-order-commands.ts`:
1. **Schlüssel nach `bad_request`:** Scheitert ein Befehl der Rückfrage-Ebene (Statuswechsel, Storno, „Nie abgeholt“) sicher, sendet „Erneut versuchen“ **denselben** Schlüssel; beim **Quittieren** wird er **erneuert**. Heute folgenlos (ein abgelehnter Befehl schreibt nichts).
2. **`session_expired` nach Abbau:** Läuft die Sitzung ab, während ein Befehl unterwegs ist, und die Übersicht ist vor der Antwort abgebaut, meldet der Hook das nicht nach oben; erst die nächste Anfrage bemerkt es.
**Beide Wege offen halten:** Schlüssel-Regel an **einer** Stelle (Empfehlung: nach sicherer Ablehnung neuer Schlüssel, nach unklarem Ausgang gleicher; so im Skill `fluvo-offline-pwa`); `session_expired` auch nach Abbau melden oder bewusst der nächsten Anfrage überlassen. Test zuerst.
**Wer:** Entwicklung (kleine Scheibe); Sirat entscheidet den Zeitpunkt.

### Q74 · Sollen `createOrder` und die Datenbank dieselben Prüfregeln haben wie die Karte?
Die Lesewege prüfen jeden Eintrag einzeln und lassen Fehlpflege als Hinweis aus (Entwurf [ADR 0041](decisions/0041-lesewege-fehlpflege-einzeln-aussortieren.md)). Beim **Anlegen** und in der **DB** gelten diese Regeln nicht:
- **Leere Namen** (Kategorie, Artikel, Größe, Extra, Zone) und **negative Variantenpreise:** die Karte lässt sie aus, `createOrder` (`resolveOrderLines`) nimmt einen negativen Preis an.
- **Leerer Zonenname:** HTTP 500 in der Vorschau, die Anlage gelingt. Eine leere PLZ verbietet die DB inzwischen.
- **Nicht-RFC-IDs:** Lese-Schemas prüfen nur das Format (`z.guid()`), Eingabe-Schemas streng (`z.uuid()`): Ein solcher Artikel steht auf der Karte, ist aber nicht bestellbar.
**Zu klären:** Sollen DB (CHECK) und `createOrder`/`amendOrder` dieselben Regeln durchsetzen? Umgang mit gespeicherten Zeilen, die eine neue Regel verletzen? Nicht-RFC-IDs annehmen oder in der DB ausschließen?
**Beide Wege offen halten:** Lesewege sortieren weiter einzeln aus; neue Regeln als **neue** Migration, Zod-Schemas angeglichen.
**Wer:** `architect` + `database-reviewer` als Vorlage, Sirat entscheidet; mit Q47.

### Q75 · Sollen offene Bestellungen ein Neuladen oder eine neue App-Fassung überstehen? (teilweise beantwortet — ADR 0042)
**Stand ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md)):** Offene Eingaben der Seite „Neue Bestellung“ liegen **nur im Arbeitsspeicher**, weil Name, Rufnummer und Adresse darin stehen; sie überstehen Seitenwechsel und Personenwechsel, nicht aber ein Neuladen. Nichts davon in `localStorage`/IndexedDB/`history.state`. Der getrennte Nur-Lese-Stand für den Ausfall (ADR 0051) enthält keine Entwürfe.
**Offen (nur noch die Ablage auf dem Gerät):** ja/nein; falls ja: welche Felder, Ablauf, Löschen bei Personenwechsel/Abmelden/Neu-Einrichten, Verschlüsselung, Verarbeitungsverzeichnis. Haltedauer **gesperrter** Entwürfe und Lese-Stand: Q10.
**Beide Wege offen halten:** Der Entwurfs-Speicher hat einen Besitzer und eine schmale Schnittstelle (`use-drafts-store.ts`); eine Ablage wäre additiv.
**Wer:** Sirat, mit `compliance-guard`, spätestens vor der Pilot-Vorführung der Bestellung von Hand.

### Q76 · Die Tablet-App meldet Fehler an keine Fehlerüberwachung
**Entschieden (ADR 0060):** Die App meldet personenfrei an einen eigenen fluvo-Endpunkt; gebaut in AP-089.
**Offen:** die Zustellung an einen echten Wächter (AP-158), vor dem ersten nicht-lokalen Betrieb. Dazu Fehler, die nur am Gerät sichtbar waren und auf den Meldeweg gehören: Fehler ruhender DB-Verbindungen (stderr statt API-Log); verworfene Tipps des Tipp-Schutzes je Grund mitzählen, sonst fällt ein Aussperren niemandem auf.
**Beide Wege offen halten:** Schema-Brüche als typisiertes Ergebnis (`apps/web-staff/src/api/http.ts`); kein externer Dienst ohne Sirats Ja.
**Wer:** Entwicklung (AP-158).

### Q77 · Kein Leseweg zu erledigten Bestellungen vom Vortag
Bleibt eine Eingabe nach unklarem Ausgang gesperrt ([ADR 0043](decisions/0043-genau-einmal-anlegen-tablet-app.md)), soll die Annahme vor „Eingabe verwerfen“ erst in der Übersicht prüfen, ob die Bestellung doch angelegt wurde; gesperrte Eingaben überstehen das Ende des Geschäftstags (ADR 0042). Die Lesewege zeigen aber nur offene Bestellungen und „erledigt heute“; eine erledigte **vom Vortag** findet die Annahme nirgends. **Zu klären:** Blick auf den Vortag (z. B. Heute-Seite „gestern“), oder ein Weg nur für gesperrte Eingaben (Abfrage über den Idempotenz-Schlüssel, ohne Personendaten)? Wie weit zurück, für welche Rollen?
**Beide Wege offen halten:** Keine Suche über alle Zeiträume (ADR 0038); ein Vortags-Weg bleibt auf einen Geschäftstag begrenzt. Bis dahin schützt nur der Hinweis „erst in der Übersicht prüfen“.
**Wer:** Sirat (Produkt), `architect` als Vorlage, vor der Pilot-Vorführung der Bestellung von Hand.

### Q78 · Bedienung am Annahme-Tablet: echte Tastatur, installierte App, Großschreibung im Straßenfeld (teilweise beantwortet)
**Teilantwort (Sirat 2026-11-02, F16):** Der Pilot nutzt die **installierte App** (ohne Browserleiste); Abnahmen und Höhenmessung (Q79) dort.
**Offen:** (1) Gibt es eine echte Tastatur neben der Bildschirmtastatur? Davon hängen Kürzel, Tab-Folge und das Verhalten des Vorschlagsfelds ab. (3) Soll das Straßenfeld automatisch großschreiben?
**Beide Wege offen halten:** Bedienung zuerst für die Bildschirmtastatur, ohne Tastatur-Wege zu verbauen; Höhen über Tokens und Modus `kb-open`.
**Wer:** Sirat (am Gerät, mit dem Piloten).

### Q80 · Tastatur-Erkennung bei Zoom, vergrößerter Anzeige und kleinem Fenster
Der Modus „Tastatur offen“ (`apps/web-staff/src/new-order/keyboard-open.ts`) schaltet ein, wenn ein Feld fokussiert ist und die sichtbare Höhe unter 600 CSS-Pixel liegt. **Seitenzoom ab ~126 %**, **vergrößerte Android-Anzeige** oder ein **niedriges Fenster** sehen genauso aus: Dann fehlen Kopf, Bestellart, Schritte, Kategorien und Leiste ohne Not, und Shift+Tab aus dem Suchfeld verlässt das Dokument.
**Stand:** **Für den Piloten hingenommen (Sirat, 2026-11-03)** — benannte Abweichung von WCAG 1.4.10 und 2.4.3.
**Beide Wege offen halten:** Erkennung nur in `isKeyboardOpen` und `useKeyboardOpen`; dort passt eine robustere Regel hinein („Höhe seit dem Fokus deutlich geschrumpft“, ggf. `navigator.virtualKeyboard`). Keine weiteren Regeln an die Schwelle 600 koppeln.
**Wer:** Entwicklung, vor einem zweiten Gerätetyp oder sobald es am Gerät stört.

### Q81 · Token für den Fokus-Umriss im Design-System „Fokus“
Der Fokus-Umriss (**3 px Linie, 3 px Abstand**, [ADR 0032](decisions/0032-design-system-fokus.md)) steht fest in `bausteine.css`, ohne Token in `tokens.css`. `apps/web-staff/src/styles.css` braucht dieselben Maße (`scroll-padding-bottom`, WCAG 2.4.11) als nackten Wert an zweiter Stelle: Ändert sich der Umriss, läuft der Zuschlag unbemerkt auseinander.
**Beide Wege offen halten:** Zuschlag an einer Stelle mit Kommentar auf `bausteine.css`; sobald ein Token existiert, beide umstellen. Keine lokale CSS-Variable im App-CSS (von `pnpm check` geprüft).
**Wer:** Sirat (Ergänzung im Claude-Design-System „flovu Fokus“) und Jarvis (Nachzug in `tokens.css`, `bausteine.css`, `styles.css`); nicht blockierend für den Piloten.

### Q82 · Steuerliche Behandlung eines von Hand gesetzten Gesamtpreises (Steuerberaterin, zu Q2/Q3/S1)
Die Annahme kann den Gesamtbetrag ohne Begründung niedriger/höher setzen, auch auf 0 € (ADR 0046/0048); die Liefergebühr ist darin enthalten. Gespeichert sind je Position Bruttopreis, Satz (7 %/19 %) und berechnete Steuer, je Bestellfassung Warenwert, Liefergebühr, berechnete und zahlbare Summe, Person (ID) und Zeit. Die Positionssteuer gehört zu den berechneten Preisen: Bei gesetztem Preis darf sie **nie unkorrigiert** auf Bon oder Beleg stehen.
**Bon (Sirat 2026-11-11, AP-087):** Die Differenz steht als eigene Zeile „Aufpreis/Nachlass (von Hand)“ über dem Gesamtbetrag, ohne Steuerzeilen ([Bon-Muster](konzept/oberflaechen/bon/bon-muster.md)); passt die Antwort der Steuerberaterin nicht dazu, wird das Muster angepasst.
**Fragen an die Steuerberaterin:** (1) Wie wird die Differenz auf 7 %, 19 % und die Liefergebühr aufgeteilt (etwa anteilig nach Bruttoumsatz je Satz), und muss die Aufteilung je Beleg gespeichert werden? (2) Muss die Differenz in Beleg und DSFinV-K als eigene Rabatt-/Aufschlagzeile erscheinen (welcher Geschäftsvorfall?), oder genügt der geänderte Endbetrag mit Hinweis „statt X“? (3) Ist 0 € („aufs Haus“) ein normaler Umsatz mit 0 € Entgelt, eine unentgeltliche Wertabgabe oder ein eigener Vorgang, und braucht er eine TSE-Transaktion? (4) Ist ein **höherer** Betrag ein Aufschlag auf die Positionen oder etwas anderes (z. B. Trinkgeld)? (5) Reicht der Beleg ohne Grundangabe nach GoBD, oder ist ein Grund aus einer festen Liste nötig?
**Beide Wege offen halten:** Alles für eine spätere Aufteilung ist gespeichert, keine Steuer wird angezeigt. Nur der Steuersatz der Liefergebühr fehlt (Q2).
**Wer:** Sirat → Steuerberaterin (siehe Q2), vor Pilotstart mit Beleg.

### Q83 · Außerhalb der Öffnungszeit: Hinweis „Geschlossen“ platzieren, Ausnahme „trotzdem anlegen“, und die Telefon-KI
`createOrder` lehnt außerhalb der Öffnungszeit für **alle** Bestellarten mit `closed` ab, die Vorschau nennt über `reopens_at` die nächste Öffnung ([ADR 0040](decisions/0040-quoteorder-eine-rechnung.md), Nachtrag 2026-11-03). Offen:
- **Platzierung des Hinweises „Geschlossen, öffnet … um …“:** oben über der Seite „Neue Bestellung“ oder unter/neben der Eingabespalte?
- **Ausnahme „trotzdem anlegen“:** Darf die Annahme wie beim Annahmestopp (FA-05 1d) mit Protokolleintrag übersteuern, oder bleibt „geschlossen“ eine harte Sperre (heute so gebaut; Ausnahme frühestens mit Vorbestellungen und eigener Regel)?
- **Telefon-KI:** Soll sie außerhalb der Öffnungszeit eine **Abholung** (und Mitnehmen) ablehnen oder eine Vorbestellung anbieten? Ergänzt Q15.
**Beide Wege offen halten:** Eine protokollierte Ausnahme bleibt additiv ergänzbar; die KI-Regel bleibt beim deterministischen Code.
**Wer:** Sirat (Produktregel/Platzierung); KI-Teil mit AP-001 (Q15).

### Q87 · Datensicherung der Pilot-Datenbank: Rhythmus, Ernstfall und GoBD
**Stand:** Sicherung (täglich und vor jedem Deploy, Löschsperre 14 Tage, Aufbewahrung 30 Tage), Rückspiel-Weg und Alarm sind gebaut ([ADR 0059](decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md), [ADR 0062](decisions/0062-sicherung-zugang-ort-zeitplan.md)). Die Ernstfall-Übung auf einem eigenen frischen Server ist zurückgestellt und **keine Voraussetzung für den Pilot** (ADR 0059 Nachtrag 2026-11-19); die Dauer bis zum Wiederanlauf ist ungemessen.
**Fragen an die Steuerberaterin:** Welcher Rhythmus, sobald Bestellungen erfasst werden? Was gilt für nach einem Rückspielen fehlende Bestellungen (Nacherfassung aus der Lücke) und eine defekte Datenbank mit Belegen? Reicht für zehn Jahre die laufende Datenbank plus kurzlebige Sicherungen, oder braucht es eine Langzeitablage? Später: TSE-Signaturen ohne Bestellung, doppelte Bestellnummern (Q69).
**Offen bleiben:** Rhythmus laut Steuerberaterin; Umgang mit Belegen aus der Rückspiel-Lücke; AVV mit OVHcloud bestätigen (Q90).
**Beide Wege offen halten:** Ort und Rhythmus als Einstellung; Löschregister personenfrei.
**Wer:** Steuerberaterin (GoBD), Sirat (AVV); Löschfragen beim Anwalt (Q10).

### Q88 · Zusatzstoffe und Allergene an Extras und Wahlen fehlen im Datenmodell
Allergene stehen nur am Gericht, Zusatzstoffe gar nicht; der Import meldet sie nur als Hinweis. Die Website zeigt deshalb keine Zusatzstoffe; **fällig** vor dem ersten echten Restaurant dort.
**Beide Wege offen halten:** später eigene Felder an Gericht, Extra und Wahl; bis dahin trägt das Gericht die Allergene seiner Extras und Wahlen.
**Wer:** Anwalt (Pflicht, Q17), dann Sirat; `architect` für das Datenmodell.

### Q89 · „Bestellung anlegen“ bei gescheiterter Preisvorschau sperren?
Soll „Bestellung anlegen“ am Tablet gesperrt sein, solange die Preisvorschau gescheitert ist — oder weiter senden und den Server entscheiden lassen (heutiges Verhalten, aufgefallen in [AP-148](arbeitspakete/AP-148-neue-bestellung-anlegen.md))?
**Wer:** Sirat.

### Q90 · Dienstleister für den Internet-Betrieb (Unterauftragsverarbeiter)
[ADR 0059](decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md) bringt neue Dienste:
- **Hoster:** netcup, AVV abgeschlossen 2026-11-14, Unterauftragnehmer Anexia; alle Personendaten.
- **Wächter von außen** (Sirat 2026-11-17): **Healthchecks.io** (Sitz Lettland, Server in Deutschland; Lebenszeichen, Plattenfüllstand, Fehlernachrichten nach ADR 0060) und **updown.io** (Frankreich, DPA vorhanden; `/api/health`, Zertifikatsablauf). Healthchecks.io hat keinen DPA veröffentlicht: Testserver vorerst ohne AVV (Sirat 2026-11-17, nur Testdaten), vor AP-159 zwingend AVV oder Bestätigung des Anwalts, dass keiner nötig ist. Handy-Push über Apple bzw. Google erlaubt (Sirat 2026-11-17), weil die Nachrichten keine Personendaten tragen.
- **Zweiter Sicherungsort** (Sirat 2026-11-17): OVHcloud Object Storage in Deutschland (verschlüsselte Sicherungen, kann sie nicht öffnen); AVV abschließen, auf die Liste für Anwalt und Verarbeitungsverzeichnis.
- **GitHub Container Registry** (Images ohne Personendaten): kein Auftragsverarbeiter, solange das so bleibt. GitHub und die Zertifikatsstelle sitzen in den USA und sehen keine Kundendaten.
**An den Anwalt:** AVV für einen Wächter, der nur Status, Zeit und technische Kennungen ohne Restaurant- oder Personenbezug erhält, und für einen Speicher, der die Daten nicht öffnen kann? Was gilt als „EU-Anbieter“? Ist ein Passwort-Manager mit Produktionsschlüsseln Unterauftragsverarbeiter? Aufbewahrung von IP-Adressen in Server-Protokollen (zu Q10)? Weitere Fragen zu Protokollen mit IDs: ADR 0060; der Zustellweg zu Sirat (Mail, Push) trägt dieselben Inhalte.
**Wer:** Sirat (Wahl, AVV), Anwalt (Liste der Unterauftragsverarbeiter), `compliance-guard`.

### Q91 · Angebote auf dem Beleg: Einzelpreis oder Nachlass, Aufteilung des Kombi-Preises (Steuerberaterin, zu Q82/Q2)
[ADR 0065](decisions/0065-angebote-im-kern.md) friert beim Tagespreis den Angebotspreis als Einzelpreis ein, Kartenpreis und Angebotsname stehen daneben. **Beantwortet (F5, Sirat 2026-11-18):** Laut Sirat hat die Steuerberaterin die Darstellung bestätigt — Angebotspreis als Einzelpreis, Kartenpreis als Hinweis. Mündlich über Sirat, schriftlich ausstehend; für TSE und DSFinV-K-Export eigens zu bestätigen. **Offen (F4, vor den Kombi-Angeboten):** Darf ein Kombi-Preis im Verhältnis der Einzelpreise auf Speisen und Getränke verteilt werden, und muss die Verteilung je Beleg gespeichert werden?
**Wer:** Sirat fragt die Steuerberaterin; `compliance-guard`.
Dazu: Verteilmethode je Beleg vermerken?

### Q92 · Kartenpreis neben dem Angebotspreis: Preisangabenrecht (Anwalt)
Bon, Bestellzettel und Detail nennen beim Tagespreis den Kartenpreis je Stück als Hinweis. **Offen:** Ist das eine Preisermäßigung mit Pflicht zum niedrigsten Preis der letzten 30 Tage, gilt das im Liefergeschäft mit Speisen, und was gilt, wenn der Hinweis später auf Website oder Karte steht? fluvo verhindert nicht, dass der Inhaber den Kartenpreis kurz vor einem Angebot anhebt.
**Wer:** Sirat fragt den Anwalt; `compliance-guard`.

### Q94 · Name und Anschrift bei Rechnungen über 250 € im Beleg behalten?
Müssen Name und Anschrift des Kunden bei Rechnungen über 250 € (Pflichtangaben einer Rechnung) im Beleg erhalten bleiben? Heute löscht die Löschfrist die Kundendaten mit — auch für solche Belege.
**Wer:** Steuerberaterin; Sirat leitet weiter.

### Q95 · Bekannte Lieferorte (FA-24) in den Löschweg aufnehmen
`known_delivery_places` tragen Personenbezug (Name, Fahrer-Hinweis, Adresse) ohne Rufnummer. Sobald sie gebaut werden, muss der Löschweg (`eraseCustomerData`, [ADR 0066](decisions/0066-kundeneintrag-und-loeschweg.md)) sie über die Namens-/Freitextsuche mit erfassen — sonst sind Auskunft und Löschung unvollständig.
**Wer:** Entwicklung / `architect`, mit dem Bau von FA-24.

### Q96 · 24-Monats-Vorgabe als Höchstdauer und Auslöser der Löschfrist
Darf die Vorgabe von 24 Monaten zugleich die Höchstdauer sein (der Inhaber kann nur verkürzen, [ADR 0066](decisions/0066-kundeneintrag-und-loeschweg.md))? Und ist der Auslöser „letzte Bestellung mit Einwilligung" für den Kundeneintrag richtig? Ergänzt Q10 (A1–A2).
**Wer:** Anwalt.

### Q97 · Übersteuern des Annahmestopps bei „keine Lieferung mehr"
FA-05 1d nennt bisher nur „gar nichts mehr" als warnend-übersteuerbar (Q23). Annahme: auch bei „keine Lieferung mehr" wird nur gewarnt und ist übersteuerbar (protokolliert). Gilt das? (Backend fehlt: FA-23.)
**Beide Wege offen halten:** Annahmestopp-Übersteuern als additive Kern-Regel, nicht in der Oberfläche verdrahten.
**Wer:** Sirat (Produktregel), mit `architect` für die Backend-Folgen.

### Q98 · Restaurant-Namen und Spur der Betreiber-Befehle (Anwalt)
(a) Gelten Name, Adresse und Telefon eines Restaurants in `tenants` (bei Einzelunternehmern oft die des Inhabers) als Personendaten? Den Namen behandelt der Code vorsichtshalber so. (b) Was verlangt die Anlage „technische und organisatorische Maßnahmen“ zum AVV bei der Zugriffskontrolle: Reichen SSH-Anmeldung plus Ereignisse in der Datenbank, oder braucht es je Betreiber-Befehl eine Spur (wer, wann, welcher Befehl), auch für lesende Läufe über alle Restaurants, und wie lange? Der Betreiber-Container schreibt kein Protokoll mehr ([ADR 0064](decisions/0064-server-aufstellung-und-deploy-befehl.md) Nachtrag 2026-11-20). (c) Deckt der AVV, dass der Betreiber die Namen aller Restaurants liest: beim Import gegen Doppel ([ADR 0057](decisions/0057-speisekarte-import.md) Nachtrag 2026-11-20) und dauerhaft in `tenant_directory` ([ADR 0069](decisions/0069-betreiber-bereich-abrechnung-und-provision.md) Nachtrag 2026-12-10)? Die Zeile überlebt die Löschung des Restaurants: Braucht sie danach den Namen? Was gehört ins Verarbeitungsverzeichnis und in die Auskunft an den Wirt?
**Betrifft:** [AP-159](arbeitspakete/AP-159-produktions-start.md) (Produktions-Start).
**Wer:** Anwalt.

### Q99 · HSTS-Dauer der Produktion
`FLOVU_HSTS_SECONDS` steht ohne Angabe auf einem Tag (Vorgabe in `deploy/server/compose.yml`, einstellbar in `server.env`). Soll die Produktion länger stehen (z. B. ein Jahr), und ab wann — gleich beim Start oder erst, wenn `app.flovu.de` eine Weile stabil mit gültigem Zertifikat läuft? Ein langer Wert bleibt in den Browsern stehen; fällt HTTPS aus, ist die Seite dort bis zum Ablauf nicht erreichbar.
**Betrifft:** [AP-159](arbeitspakete/AP-159-produktions-start.md) (Produktions-Start).
**Wer:** Sirat.

### Q104 · Eigene Nummer des Restaurants als Anrufer (teilweise beantwortet)
Vorerst gilt das Telefon der Stammdaten als eigene Nummer ([ADR 0066](decisions/0066-kundeneintrag-und-loeschweg.md) Nachtrag 2026-12-11). **Offen:** eigene Angabe, falls die umgeleitete Nummer abweicht.
**Wer:** Sirat.

### Q115 · Zusammenführen zweier Kundeneinträge
Beim Umstellen wird der ältere Eintrag gelöscht, protokolliert als `consent.revoked`. **Offen:** Reicht das? Mehrere Personen am Anschluss?
**Wer:** Sirat, Anwalt.

### Q116 · Betreiber-Zugriff auf den Kundenbetrieb
Genügen Beginn und Ende ohne Grund? Er gibt Gästedaten selbst ein ([AP-245](arbeitspakete/AP-245-betreiber-app-oeffnen.md)). Darf er „Adresse merken?“ beantworten?
**Wer:** Anwalt; siehe [AP-222](arbeitspakete/AP-222-betreiber-kundenzugriff.md).

### Q119 · Abruf der Anrufliste bei Retell
Antwort enthält Rufnummern (AP-218). Deckt der AVV das?
**Wer:** Anwalt.

### Q120 · „Ohne Nüsse“, Allergie-Satz: Allergen-Zusage?
AP-219, AP-226, AP-284.
**Wer:** Anwalt.

### Q111 · Startwerte der Kostensätze
**Wer:** Sirat (Q9).

### Q112 · Aufbewahrung im Betreiber-Bereich
Rechnungsdaten, Verträge, Preislisten, Betreiber-Protokoll (samt Endegrund) und Betreiber-Konten (`operator_accounts`, nur sperrbar): Frist, Löschung?
**Wer:** Steuerberaterin, Anwalt (Q10).

### Q113 · Vertragstext zur Provision
**Wer:** Anwalt.

### Q114 · Rolle bei eigener Abrechnung
Auch Rechnungsdaten: Auskunft, Ansprechpartner?
**Wer:** Anwalt.

Wortlaut Q111–Q114: [Konzept](konzept/betreiber-bereich.md) §7.

### Q118 · Kurzlebiges Angebot der Telefon-KI (`order_quotes`): Rechtsgrundlage und Betroffenenrechte
`order_quotes` ist eine Kopie der Klasse a, höchstens 10 Minuten gültig; nicht im Löschregister, nicht in Auskunft oder Export ([ADR 0070](decisions/0070-angebot-mit-nummer.md), Weg a; AP-205).
**Fragen an den Anwalt** (Bezug Q10, Q45): (1) Trägt Art. 6 Abs. 1 b DSGVO das Speichern für einige Minuten, auch wenn keine Bestellung zustande kommt? (2) Reicht es für Art. 15 und 17, dass ein noch gültiges Angebot nicht erfasst wird, wenn Verarbeitungsverzeichnis und Datenschutzerklärung es nennen? (3) Gilt die Antwort A4 (Gesundheitsdaten im Notizfeld) auch für diese Kopie und die Sicherungen, die sie enthalten?
**Wer:** Anwalt.

### Q124 · Anruf-ID von Retell (`provider_call_id`) im Serverprotokoll?
Der Code loggt sie heute; das [Datenwörterbuch](konzept/vertraege/datenwoerterbuch.md) (`voice_calls`) sagt „nie in URLs“ und führt dieselbe Frage. Personenangabe (Klasse b) oder technische ID wie `order_id`?
**Wer:** Sirat, ggf. Anwalt.

### Q100 · Speisekarten-Erfassung über den KI-Anbieter
Skill `karte-erfassen`: Öffentliche Karten künftiger Kunden gehen an den KI-Anbieter (USA). Zulässig ohne AVV? Was gilt für interne Unterlagen (Personendaten: AVV; Geschäftsgeheimnisse: Einverständnis), Lieferportale, Verarbeitungsverzeichnis?
**Wer:** Anwalt.

### Q121 · Zweite Nummer zum Durchstellen
Kann das private Handy des Inhabers oder Beschäftigter sein; liegt in `tenants`, Sicherungen und fest im Notfall-Agenten bei Retell (USA); je Anruf geht sie als Variable an Retell, sobald Vorlage 13 veröffentlicht ist (noch nirgends). Offen: Rolle von flovu, Frist nach Vertragsende, ob Retell Variablen in Protokollen aufbewahrt, AVV-Deckung. AP-230, AP-239.
**Wer:** Anwalt.

### Q125 · Dienstleister der Telefon-KI und kurze Rohaufnahme bei Retell
**Vor dem ersten echten Anruf.** Twilio (Telefonweg) und Retell (USA, keine EU-Region; dahinter Sprachmodell, Stimme, Spracherkennung Q122) gelten bei uns als Unterauftragsverarbeiter ([ADR 0067](decisions/0067-telefonweg-twilio-retell.md)). Laut Retell-Doku entsteht auch in der strengsten Einstellung kurz eine Aufnahme, gelöscht nach etwa zehn Minuten (nicht am Konto geprüft).
**Offen:** Vereinbar mit § 201 StGB, „kein Audio“ und der Vorgabe im Briefing, die Aufzeichnung abzuschalten? Muss der Gast es vorher erfahren, und was sagt die KI auf Nachfrage? Lässt sich die Aufnahme ganz abschalten? Dazu die Anwaltsfragen 1, 2, 5 und 7 aus ADR 0067 §5 (AVV, Drittland, Anruflisten bei Twilio), das mitgeschickte Transkript (§7) und der Eintrag ins Verarbeitungsverzeichnis.
**Wer:** Anwalt; Sirat mit `architect` („kein Audio“ ist [FEST]); Retell (Abschalten).

### Q122 · Spracherkennung hinter Retell
Fest: Deepgram, bei Ausfall ein anderer (ADR 0068, Version 11). Deckt der AVV alle? Verarbeitungsort?
**Wer:** Anwalt.

### Q123 · Impressum und Datenschutz: Pflichtangaben je Restaurant fehlen im Datenmodell
flovu kennt nur Anschrift und Telefon; weitere Felder: [ADR 0077](decisions/0077-website-eine-bestellstrecke-auftritt-je-restaurant.md) Punkt 2. **Fällig:** vor dem ersten echten Restaurant auf der Website.
**Beide Wege offen halten:** bis dahin Platz und Link mit Platzhaltern.
**Wer:** Anwalt (Pflichtfelder), dann Sirat.
