# Offene Fragen [OFFEN]

Stand: 2026-11-13 · Gepflegt vom Agenten `doc-updater`. (Die Verlaufs-Historie trägt Git.)

Regel: **Nicht raten.** So bauen, dass beide Antworten möglich bleiben, und Sirat fragen.

**Vollständig beantwortete Fragen** stehen in [open-questions-erledigt.md](open-questions-erledigt.md) — mit Datum und ADR-Verweis. Hier bleiben nur die **offenen** und **teilweise beantworteten** Fragen. Die Nummern Qn bleiben unverändert; neue Fragen bekommen die nächste freie Nummer.

---

### Q1 · Rufumleitung: Kommt die Nummer des Anrufers an? (teilweise beantwortet)
Der Overflow-Modus nutzt „Rufumleitung bei Nichtmelden"; je nach Netzbetreiber kommt dann die Nummer des Restaurants statt der des Anrufers an (dann scheitert die Stammkunden-Erkennung per Rufnummer), und der Kunde hört erst 15–20 s Klingeln.
**Stand:** Am Pilot-Anschluss **kommt die Anrufernummer an** (Sirat, K0 2026-10-12) — der Kernpunkt ist beantwortet. Pilot-Test 2026-09-25 mit **Plan B** (Umleitung auf ein eigenes Handy): Nummer kam vollständig an, Umleitung nach ca. 5 s — **nur mit Handy geprüft**.
**Offen (→ AP-001 Stufe 2, ohne erneuten Pilot-Termin):** ob die Voice-Plattform selbst `from_number` genauso anzeigt; kürzeste einstellbare Klingeldauer; Besetzt-Umleitung; gleichzeitige Anrufe; Alltag des Umschaltens (D5); Telefonanbieter/Anschlussart (Einstellbarkeit in FA-13, Anbieter in FA-20).
**Beide Wege offen halten:** `get_customer_by_phone` muss mit „keine Nummer" umgehen; Alternative Portierung bzw. SIP.
**Wer:** Sirat + Netzbetreiber des Piloten; Rest über AP-001 Stufe 2.

### Q2 · TSE bei Internetausfall und Signaturzeitpunkt
Offen sind Ausfallregeln und der Signaturzeitpunkt (bei Bestellung oder Zahlung — bei Barzahlung an der Tür liegen beide auseinander), dazu Online-Zahlungen und Trinkgeld.
**Stand:** fluvo **kassiert im Piloten nicht** ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)) — keine Zahlung, kein Gutschein-Fakt; bezahlt wird an der Kasse des Restaurants. Kassier-/Schicht-/Abschluss-Code bleibt stillgelegt bestehen (AP-040), Kassendaten liegen als append-only Fakten vor (ADR 0023), nichts gelöscht. Der Tagesabschluss ist geldfrei (`closeBusinessDay` prüft nur „keine fällige Bestellung mehr offen"); `business_day.closed` steht weiter im GoBD-Trail (`order_events`), ohne Kassen-/TSE-Bezug. Der Pilot hat **keine eigene Steuerberatung** — fluvo braucht eine **eigene** Steuerberaterin.
**Fragen an die eigene Steuerberaterin, vor Pilotstart (Wortlaut in `docs/konzept/vertraege/datenwoerterbuch.md`):**
1. Ist fluvo **ohne Kassierfunktion** (nur Bestellaufnahme + Bon + Übergabe-Status) ein elektronisches Aufzeichnungssystem nach **§ 146a AO** mit **TSE-Pflicht**, und welche **GoBD-Pflichten** bleiben für Bons und Bestellsummen?
2. Darf der **geldfreie Tagesabschluss** (`business_day.closed`, ohne Kassenbezug) so bleiben, oder muss er anders benannt/modelliert werden, damit er nicht als Kassenabschluss gilt? (DSFinV-K-Export hätte im Piloten keine Zahlart-/TSE-Daten — gewollt.) **Ergänzung 2026-11-10:** Übersicht und Tagesabschluss zeigen eine „Summe laut Bons, geliefert oder abgeholt“ — nur gelesen, nicht gespeichert, nicht im Ereignis, je Bestellung an ihrem Geschäftstag (bei Vorbestellung der Tag der Wunschzeit). Ändert das die Einordnung? Eine Reklamation an einem späteren Kalendertag senkt die Summe des Geschäftstags der Bestellung, solange dieser nicht abgeschlossen ist; danach lehnt fluvo die Reklamation ab (`day_closed`) — ist das so zulässig?
3. **S1:** Brutto-Führung des eingefrorenen Positionspreises + `tax_cents` je Position; DSFinV-K-Pflichtangaben nach Löschung der Personendaten.
4. **S2:** Darf eine als Test markierte Bestellung (`orders.is_test`) an die TSE?
5. **S3:** Sind die Freitextfelder des Tresen-Abschlusses (`comment`/`discrepancy_reason`) aufbewahrungspflichtig und personenbezugsfrei zu halten?
6. Muss die `order_number` in DSFinV-K **lückenlos** sein, oder genügt die Lückenlosigkeit von `order_events.seq`? (Bauannahme: Je-Tenant-Zähler `order_counters`, Lücken bei Rollback hinnehmbar, Reihenfolge trägt `order_events.seq`.)
7. Welcher **Steuersatz gilt für die Liefergebühr** — Nebenleistung der Hauptleistung (bei gemischten Sätzen anteilig)? Muss die enthaltene USt je Beleg gespeichert werden? (Bauannahme: Gebühr als reiner Betrag ohne Steueraufteilung, Steuerspalten später additiv.)
8. Welcher **Steuersatz gilt für den Aufpreis eines Extras**? (Bauannahme: Aufpreis erbt den Satz der Position — Sirat 2026-10-07, Bauentscheidung, keine steuerliche.)
**Gegenstandslos, solange nicht kassiert wird (ADR 0033), lebt wieder auf bei Rückkehr des Kassierens:** Barzahlung neben bestehender TSE-Kasse aufzeichnen (oder nur „bezahlt: ja") und ab wann eigene TSE? Zulässig, dass Türbarzahlung einer Lieferung nicht im System steht (nur Papier)? Behandlung der Bar-Aufzeichnungen auf Papier an Ausfalltagen und Dokumentation des Ausfallzeitraums (Variante B, FA-14). Braucht das Kassenbuch einen Wechselgeld-Anfangsbestand (ADR 0012)?
**Weiter offen (kassier-unabhängig):** TSE-Signaturzeitpunkt (Bestellung vs. Zahlung), `payments`/`fiscal_transactions`, Karte, fiskalischer Storno (Q3).
**Beide Wege offen halten:** `fiscal_transactions` mit Status `pending/signed/failed_outage`, an ein Event statt an einen festen Status gebunden; Fahrer-Zuordnung und Teilzahlungen je Zahlart im Datenmodell vorsehen.
**Wer:** **eigene** Steuerberaterin von fluvo, **vor Pilotstart**. Sirat beauftragt/leitet weiter.

### Q3 · Storno und Teilstorno nach Signatur bzw. nach Lieferung
Unklar bleibt die **fiskalische** Seite des Storno: bis zu welchem Status zulässig, TSE-Behandlung, Erstattung bezahlter Online-Bestellungen, Teilstorno, DSFinV-K.
**Stand (Rechte-/Zustandsseite entschieden, ADR 0007/0009, gebaut AP-022):** Vor erfasster Zahlung storniert die Annahme frei (abgesichert durch Log/Tagesübersicht); nach erfasster Zahlung nur der Inhaber. Storno-Grund bei jedem Storno Pflicht (Kategorie). **Kein** Storno-Bon — Hinweis an der Annahme, Küche per Zuruf. Fahrer dürfen nicht stornieren. Zahlungsunabhängige Grenze: Storno aus einem Endzustand (`delivered`/`handed_over`) nur durch den Inhaber, nur bis zum Tagesabschluss des Fälligkeitstags (FA-11/K3). `amendOrder` lehnt jede Änderung nach erfasster Zahlung ab (nur `received` + unbezahlt); Korrektur dann nur über Storno + Neuanlage.
**Durch ADR 0033 im Piloten gegenstandslos:** `payment_recorded` ist dauerhaft `false` — der Zweig „Storno nur durch Inhaber **nach** erfasster Zahlung" wird nie ausgelöst. Lebt wieder auf bei Rückkehr des Kassierens.
**Offen (fiskalisch):** bis zu welchem Zustand zulässig, TSE/Signatur, Erstattung, Teilstorno, `ended_unpaid`, DSFinV-K. „Zahlung erfasst" ist nur ein Funktionsparameter, nichts persistiert — beide Antworten bleiben möglich.
**Wer:** Sirat (Rechte — erledigt) + **eigene** Steuerberaterin (fiskalisch; siehe Q2).

### Q4 · Eskalation, wenn niemand abnimmt
Die KI geht ran, *weil* niemand abnimmt; eine Weiterleitung läuft dann oft ins Leere — die ≈ 15 % Eskalationen wären verloren.
**Stand:** Sechs Eskalationsgründe entschieden, zuletzt „Frage zu einer laufenden Bestellung" → KI gibt an einen Mitarbeiter weiter (ADR 0007). Änderungs-/Stornowünsche nach dem Auflegen gibt die KI immer an einen Menschen vor Ort (K1). Umleitung bei Nichtmelden funktioniert grundsätzlich (Plan B, ca. 5 s, nur Handy → Q1).
**Offen:** der **Weg** (Rückruf-Ticket vs. direkte Weiterleitung; FA-03 enthält beide; MVP vermutlich Rückruf-Ticket) und ob die **Allergen-Auskunft am Telefon eskaliert**. Schleifen-Test D4 wurde nicht berichtet.
**Wer:** Sirat, mit dem Piloten besprechen.

### Q5 · Sehr große Speisekarten im Voice-Prompt
Karten mit 150+ Artikeln und vielen Optionen können Prompt-Größe, Kosten und Latenz sprengen. **Wege:** nur Kategorien und Namen in den Prompt, Details per `check_menu_item`; oder Suche komplett per Function Call.
**Klären durch:** Messung mit der echten Karte des Piloten.

### Q6 · Geocoder für `validate_address`
Liegt im latenzkritischen Pfad und verarbeitet Adressen (Unterauftragsverarbeiter, EU-Standort, Kosten).
**Stand:** Die **Zonen-Zuordnung** macht deterministischer Code über die PLZ-/Ortsteil-Liste (`delivery_zone_areas`, `resolveDeliveryZone`), **nicht** der Geocoder (AP-020 ohne Geocoder gebaut). **Straßenvorschläge** laufen über die gemeinsame OSM-Straßentabelle `streets` ([ADR 0029](decisions/0029-strassenliste-ohne-tenant-id.md), Ausnahme von Regel 6, `findStreetSuggestions`, nur PLZ der eigenen Zonen, Zwei-Tenant-Test; AP-034 fertig). Für beides kein Unterauftragsverarbeiter nötig. Keine/mehrere Zonen → KI übergibt (FA-03), Annahme wählt (FA-05).
**Offen (unkritisch, blockiert nichts):** Geocoder-Wahl **nur noch** für die Existenzprüfung der Adresse und die Ergänzung eines fehlenden Ortsteils (die Straßentabelle belegt Existenz nicht amtlich). Kandidaten: EU-OSM-Dienste, Nominatim/Photon, kommerziell — Zeitlimit und Cache nötig. ODbL → Q57.
**Wer:** Sirat nach Vorschlag des `architect` (nur Existenzprüfung/Ortsteil-Ergänzung).

### Q7 · Online-Zahlung: Mollie oder Stripe
Stripe ist für die SaaS-Abrechnung gesetzt (Connect auch für Kundenzahlungen = ein Anbieter weniger); Mollie hat EU-Sitz und ist im DACH-Raum verbreitet. Auszahlung direkt ans Restaurant in beiden Fällen zu klären.
**Beide Wege offen halten:** `PaymentProvider`-Adapter.
**Wer:** Sirat.

### Q8 · Lokaler Bon-Druck ohne Internet
Eine per HTTPS geladene PWA darf einen Drucker unter lokaler HTTP-Adresse nicht ohne Weiteres ansprechen (Mixed Content / PNA).
**Stand:** Druckweg entschieden — **Star TSP143IV über CloudPRNT** ([ADR 0039](decisions/0039-druckweg-star-tsp143iv-cloudprnt.md)); Der Bon einer KI-Bestellung druckt erst nach Quittierung (nach 2 Min Notdruck; Handbestellungen sofort — ADR 0010). **Ende B geklärt (FA-14):** druckt der Bon offline nicht, bleibt die Bestellung sichtbar, Nachdruck nach Netz-Rückkehr, Küche bekommt solange einen Zettel.
**Befund 2026-11-05:** Laut Star-Tabelle kann das gelieferte Modell (TSP143IV-UE) **kein WebPRNT über LAN**, nur über USB mit Android; am Gerät noch nicht ausprobiert.
**Offen:** ob **Ende A** mit USB am Android-Gerät oder nur mit einem anderen Modell (z. B. mC-Print3) geht; bis dahin Ende B. Zu entscheiden vor weiteren Restaurants, der Pilot hängt nicht daran.
**Wer:** AP-002 (Gerätetest) / Sirat.

### Q9 · Kostenampel: Was steckt in den gemessenen 0,13 €/Min?
Test vom 2026-09-18 ergab 0,13 €/Min bei einer Grenze von 0,15 €. Unklar, ob Telefonie-Minuten, Eskalationsanrufe und LLM-Kosten der Function Calls enthalten sind. (Die Zahlen sind nicht vertraulich, Sirat 2026-10-12.)
**Wer:** Sirat.

### Q10 · Löschfristen
Das Löschkonzept braucht konkrete Fristen für Kundenstamm, Lieferadresse an der Bestellung und `voice_calls`.
**Stand (Datenklassen entschieden, [ADR 0016](decisions/0016-drei-datenklassen.md)):** Drei Klassen — (a) DSGVO-löschbar, (b) GoBD 10 Jahre, (c) betrieblich ohne Personenbezug/Buchungscharakter. Beschäftigtendaten sind nicht (c) und nicht der Kundenlöschung unterworfen (eigene Frist → A5); Löschjobs tabellen-scharf. Je Restaurant wird ein Kundeneintrag (Rufnummer, Name, Adresse) gespeichert, vorbehaltlich Anwalt.
**Fragen an den Anwalt (Wortlaut A1–A6 in `docs/konzept/vertraege/datenwoerterbuch.md`):**
- **A1–A6:** Rechtsgrundlage und Wortlaut der Einwilligungsfrage („Soll ich mir Ihre Adresse merken?", auch bei Handannahme, Nachweis als Protokolleintrag ohne Audio); Löschfrist (vorerst **12 Monate** nach der letzten Bestellung); Zulässigkeit, bei Wiedererkennung die **volle Adresse** vorzulesen (Hausjurist empfiehlt Namensabgleich + Straße ohne Hausnummer); AVV-Formulierung (fluvo bleibt Auftragsverarbeiter); DSFA-/DSB-Pflicht des Restaurants; Identifizierung bei Auskunft/Löschung per Rufnummer.
- Löschfrist für `auth_sessions` (Sitzungen, kurze Frist) und `auth_attempts` (Fehlversuch-/Sperrzähler), mit A5, § 26 BDSG.
- Ist der **Beschäftigtenbezug** in den unveränderlichen Auth-Ereignissen (`staff.signed_in`/`auth.failed`/`auth.locked`, nur IDs) im 10-Jahre-Trail über 10 Jahre zulässig? Die Anmeldung wird seit [ADR 0036](decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md) allein über diese Ereignisse nachvollzogen (keine `staff_shifts`-Zeile mehr; bestehende offene Zeilen bleiben, keine Migration).
- Frist für **Positionsnotizen** (`order_item_notes`, Klasse a, ≤ 140 Zeichen, können freiwillig Personendaten enthalten): Eine Bestellung mit Notiz, aber ohne Name/Telefon ist über den Rufnummern-Weg nicht auffindbar — reicht eine fristbasierte Löschung aller Notizen, welche Frist? (Löschung über alle Fassungen, `WHERE order_id = …`.)
- Zulässigkeit der **Anzeige aktiver Beschäftigter** (Anzeigename + Rolle, `POST /api/auth/people`) gegenüber Geräte-Token-Inhabern vor der Anmeldung (mit A5).
- Ist die **Verlaufsanzeige** einer Bestellung (`GET /api/orders/:id/history`: „Mitarbeiter/Gerät hat um HH:MM quittiert/geändert/storniert", nur als Art, nie ID/Name) für alle Rollen zulässig oder als Verhaltens-/Leistungskontrolle zu werten und auf den Inhaber zu begrenzen (A5, § 26 BDSG, ggf. § 87 Abs. 1 Nr. 6 BetrVG)? Gilt auch für das Merkmal „Gesamtpreis von Hand gesetzt/zurückgenommen" (ohne Beträge). Gebaut/gemergt seit 2026-10-23; Rollenbindung additiv möglich.
- Ist der **Akteur** von Ausnahmen (Mindestwert-Ausnahme `minimum_order_waived`, Gesamtpreis von Hand) im GoBD-Trail zulässig, und darf der Inhaber daraus eine Auswertung „Ausnahmen je Person" bekommen (A5, § 26 BDSG, ggf. § 87 Abs. 1 Nr. 6 BetrVG)?
- **Namentliche Zählung im Tagesabschluss und Inhaber-Protokoll ([ADR 0052](decisions/0052-namen-im-tagesabschluss.md)):** Der Inhaber sieht Storno/`ended_unpaid` je Beschäftigtem und im Protokoll, wer welche Pflege-Änderung vorgenommen hat, jeweils mit **Anzeigenamen** (live aus `users.display_name`, nur für `owner`, nie gespeichert/geloggt) — ist diese Auswertung der Arbeit einzelner Beschäftigter zulässig, und gehört sie in die Datenschutzinformation fürs Personal (A5, § 26 BDSG, ggf. § 87 Abs. 1 Nr. 6 BetrVG)?
- **Bestellungen im Inhaber-Protokoll (ADR 0052, Nachtrag 2026-11-10):** (a) Ist die namentliche Zuordnung von Storno, Änderung, „ohne Übergabe beendet“ und Gesamtpreis von Hand zu Beschäftigten für den Inhaber ohne Zeitgrenze zulässig (§ 26 BDSG, § 87 Abs. 1 Nr. 6 BetrVG, Datenschutzinformation fürs Personal)? (b) Darf der Inhaber über das Protokoll ältere Bestellungen bis zum Ablauf der Löschfrist (vorerst 12 Monate, A2) samt Kundendaten einsehen — Rufnummer, Name, Adresse, Bestell- und Positionsnotizen (evtl. Allergieangaben, Art. 9), Gesamtpreis von Hand —, während die Annahme praktisch nur Tagesbestellungen sieht? (c) Ist die Rolle („Annahme“/„Inhaber“) bei allen übrigen Schritten zulässig, wenn sie im kleinen Betrieb die Person erkennbar macht, oder nur die Art? (d) Wie lange darf der Name ausgeschiedener (deaktivierter) Beschäftigter angezeigt werden (A5)?
- Ist die unbegrenzte **Haltedauer gesperrter Entwürfe** mit Kundenangaben auf dem Tablet ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md)) mit der Speicherbegrenzung (Art. 5 Abs. 1 lit. e DSGVO) vereinbar, oder braucht es eine Höchstdauer?
- Der Nachtrag einer Adresse schreibt nur ein Ereignis ohne Werte; die alte halbe Angabe ist danach weg — reicht das als Nachweis? Darf die volle Mitarbeiter-ID in einem 10-Jahre-Protokoll stehen?
- **Lese-Stand für den Ausfall (ADR 0051):** Er legt auf dem geteilten Tablet Adresse ohne PLZ, Gerichte mit „ohne" und Bestell-/Positionsnotizen als Freitext (ohne Name/Rufnummer) bis Geschäftstagsende bzw. 16 h ab. (1) Rechtsgrundlage, Art. 9 bei „ohne Nüsse"/Allergie-Notizen, Verarbeitungsverzeichnis, Hinweis an die Annahme für Notizen? (2) Reicht Löschen erst bei Zugriff ohne Netz? (3) Verzicht auf App-Verschlüsselung, wenn Geräteverschlüsselung und Bildschirmsperre Pflicht fürs Restaurant sind? (4) Anzeige nach Neustart ohne Sitzungsprüfung zulässig? (5) Betroffenenlöschung per Rufnummer findet diese Notizen auf dem Gerät nicht — sie verfallen nur über die Fristen.
- **Sicherungen der Pilot-Datenbank (Q87):** Höchstdauer (Art. 5 Abs. 1 lit. e)? Darf Gelöschtes bis zum Ablauf in Sicherungen bleiben, wenn es nach einem Rückspielen erneut gelöscht wird (Art. 17), und wie lange ein personenfreies Löschregister? Gilt Art. 15 auch für Sicherungen? Frist für eine defekte Datenbank? **Startwert (ADR 0062):** 30 Tage; Sperre < Aufbewahrung ≤ Höchstdauer.
**Beide Wege offen halten:** Umfang der vorgelesenen Adresse, Modus (Frage/Hinweis) und Löschfrist als Einstellung je Restaurant. Der Löschweg (Q45) darf nicht nur an der Rufnummer ansetzen (AP-023 schreibt eine Lieferadresse ohne Rufnummer).
**Wer:** Anwalt (alle genannten Fristen/Rechtsfragen). Sirat leitet weiter.

### Q11 · Login-Details für Küche und Fahrer (teilweise beantwortet — Annahme/Inhaber: AP-026, 2026-10-13, ADR 0025)
PIN bzw. QR-Token sind gesetzt; offen waren Gerätebindung, Sperre nach Fehlversuchen, Gültigkeit des QR-Tokens.
**Stand (Annahme-/Inhaber-Teil, ADR 0025/0026):** **Gerätebindung** per Geräte-Token (256-Bit-Zufall, nur SHA-256-Hash, `revoked_at`); **Anmeldung** = Person antippen + PIN (scrypt); **Sperre** nach **5** Fehlversuchen für **5 Minuten**, gezählt je (Tenant, Gerät) **und** je (Tenant, Person); **Sitzung** bis Personenwechsel/Abmeldung, absoluter Deckel **24 h**, eine aktive Sitzung je Gerät. **Inhaber-E-Mail-Link-Login** gebaut (AP-027, einmaliger tenant-/zweckgebundener Link, nur als Hash). Kern-Befehle ohne Rollenbindung — die HTTP-/Geräte-Grenze erzwingt „wer darf was"; Inhaber-Gates für `confirmSettlement`/`closeBusinessDay` im Kern vorhanden.
**Weiterhin offen (bleibt teilweise):** **Fahrer-QR-Token** (ADR 0008, nach dem Piloten) und **Offline-Anmeldung** (FA-14/ADR 0013).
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
**Stand:** Die KI ist nur aktiv, wenn (a) eingeschaltet **und** (b) innerhalb der Öffnungszeit — Prüfung im deterministischen Code. Öffnungszeiten (inkl. **Mittagspause** → mehrere Zeitfenster je Tag, FA-18) beim Pilot-Termin bestätigt. In der Mittagspause gilt „außerhalb der Öffnungszeit"; beim **Annahmestopp** (FA-23) ist geöffnet, die KI geht ran und sagt ab (ggf. Vorbestellung) — beides deterministisch getrennt. **Kein eigener Bestellschluss** mehr (ADR 0009). Klingeldauer/KI-Modus einstellbar; im Piloten setzt der **Telefonanbieter per Tastencode** (**Variante X**), die App zeigt nur den Code (FA-13). **Variante Y** (fluvo steuert per Regler) bleibt für die spätere SIP-Anbindung.
**Technische Grenze (ungeprüft bis AP-001):** Die Umleitung liegt beim Netzbetreiber; ist sie aktiv und die KI „aus", kann fluvo nicht so zurückgeben, dass es „klingelt wie heute" (dieselbe Nummer → Schleife). Wege: (A) Inhaber schaltet die Umleitung selbst ab (`#61#`/`#21#`); (B) zweite Nummer ohne Umleitung (kostet abgehende Minuten); (C) KI nimmt außerhalb der Öffnungszeit ab und sagt nur die Öffnungszeiten an (**weicht von Sirats Entscheidung ab, braucht sein Ja**); (D) Portierung. Überlegung Sirat: ein Regler „KI übernimmt nach X Sekunden" und die KI evtl. **nie ganz abschalten** — würde ADR 0006 ändern, nur auf ausdrückliche Ansage.
**Offen:** ob die KI **außerhalb der Öffnungszeit** doch rangeht und **Vorbestellungen** annimmt (ergänzt Q83); Alltag des Umschaltens (D5) und kürzeste einstellbare Zeit (→ AP-001; Minimum ca. 8–10 s). Dauer-Umleitung über den Anbieter (grob 40–75 $/Restaurant/Monat beim Piloten-Volumen) gehört ins Preismodell; `TelephonyProvider`-Adapter (Regel 10), neuer Unterauftragsverarbeiter.
**Beide Wege offen halten:** KI aktiv nur bei eingeschaltet **und** innerhalb der Öffnungszeit; Notausschalter in jeder Variante.
**Wer:** mit AP-001 und K4; Sirat + Netzbetreiber des Piloten.

### Q16 · Betreiber-Zentrale und Mandantentrennung
Der Betreiber sieht je Restaurant nur personenfreie Gesundheitswerte (KI erreichbar, Drucker online, Fehler, Minuten, Bestellanzahl) — keine Bestellungen, keine Kundendaten fremder Tenants. Gewünscht zusätzlich: aktive Benachrichtigung bei Störung, ohne die doppelte Mandantentrennung (Regel 6) zu umgehen.
**Beide Wege offen halten:** Gesundheitswerte als getrennte, personenfreie Kennzahlen je Tenant; Benachrichtigungsweg (SMS/Push/E-Mail) und welche Störungen dringend sind offen.
**Wer:** in K9 mit `tenant-isolation-guard`; Sirat entscheidet den Benachrichtigungsweg.

### Q17 · Haftung bei selbst gepflegten Allergenen und Steuersatz
Nur der Inhaber darf Preise, Allergene und Steuersatz ändern (mit Warnung und Protokoll). Offen ist die Haftung bei selbst gepflegten falschen Allergen-/Steuerangaben.
**Stand:** Die Speisekarte der Annahme (`GET /api/menu`) zeigt vorerst **keine Allergene** (Sirat 2026-10-26); später ohne Umbau ergänzbar. Haftungsfrage bleibt für Telefon-KI, Website und die Pflege durch den Inhaber offen. Anwalt: Reicht ein Klick auf „Änderung bestätigen“ als Bestätigung und das Ereignis mit `warning_confirmed`, Person und Zeit als Nachweis? Steuerberaterin: Braucht eine Neuzuordnung des Steuersatzes eine dokumentierte Begründung?
**Import ([ADR 0057](decisions/0057-speisekarte-import.md)):** Der Betreiber legt Allergene und Steuersatz im Auftrag an, der Kunde bestätigt schriftlich. Anwalt: Haftung von fluvo? Bestätigung in der App nötig, bevor KI oder Website Allergene nennen? Gruppenbezeichnungen genug? Zusatzstoffe ab wann Pflicht (Q88)? Steuerberaterin: Hash in `menu.imported` als Nachweis genug, Aufbewahrung der Bestätigung? **Fällig:** vor der ersten Allergen-Ausgabe.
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
Im ersten Piloten druckt fluvo bei Lieferung zwei Bons (ADR 0008); ein Exemplar bleibt an der Station mit **Name, Adresse, Rufnummer** — **außerhalb der Löschfunktion**. Sirat: die Zettel werden abends gesammelt, nicht weggeworfen → wachsender Papierstapel mit Personendaten. Eine **Aufbewahrungs- und Vernichtungsregel** (Frist, Wegschließen, Vernichtungsweg) wird zwingend.
**Frage an die Steuerberaterin:** Wird die Lieferadresse Teil eines aufbewahrungspflichtigen Belegs, wenn ein Bon mit halber Adresse gedruckt und später ersetzt wird?
**Beide Wege offen halten:** Aufbewahrungsfrist und Vernichtungsweg als Vorgabe an das Restaurant, nicht in fluvo verdrahtet.
**Wer:** Anwalt (mit Q10), Umsetzung in der Einweisung (FA-20).

### Q21 · Offene Punkte aus dem Gegenlesen K1, die Sirat noch nicht beantwortet hat
Einzelfall-Fragen ohne Entscheidung, noch offen:
- **B20** — **Testbestellung beim Onboarding** (FA-20): Wie wird sie als Test gekennzeichnet bzw. entfernt (landet in Bestellungen, Bon, Zählung, später Kasse/TSE)? → Q44.
- **Tagesübersicht / Log des Inhabers:** eigener Fall oder Teil von K10?
- **Bestellhistorie „das Übliche" (FA-02):** mehrere Adressen, neue Adresse merken, „das Übliche".
- **Onboarding-Reihenfolge ohne Wechselgeld-Schritt (FA-20):** Lesart Jarvis — Stammdaten → Module → Rufnummer/KI → Drucker → Öffnungszeiten → Liefergebiet → Speisekarte → Mitarbeiter/PINs → Geräte → Testbestellung → Übergabe per E-Mail-Link; Wechselgeld-Schritt entfällt (ADR 0012). **Von Sirat zu bestätigen.**
- **Schwelle „Annahme-Gerät nicht erreichbar → automatische KI-Pause" (FA-14/FA-13):** Ab welcher Dauer pausiert der Server die KI-Annahme? Als Zahl → K8; die Pause wird protokolliert und im Monitoring (FA-22) angezeigt.
(B18 → in Q6 geklärt; B19 entfällt durch ADR 0008; Übriges beantwortet: ADR 0009, FA-19, Q2 und Q23 in `open-questions-erledigt.md`.)
**Wer:** Sirat, beim Durchgehen der Fälle.

### Q29 · Fahrer-Enden (Scan lösen, „nicht zustellbar", Bargeld-Kassensturz)
Die fahrerbezogenen Endübergänge und das Wieder-Lösen des Scans sind mit dem Fahrer-Teil **zurückgestellt** (ADR 0008), nicht im Piloten-Zustandsmodell. Vorgemerkt für die Fahrer-App (FA-08/09/10).
**Beide Wege offen halten:** Kern-Befehle kanalneutral; `orders.driver_id`/`payment_method` vorbereitet, im Piloten leer.
**Wer:** Sirat/`architect`, wenn die Arbeit an der Fahrer-App beginnt.

### Q30 · Lebenszyklus des Restaurants (in Einrichtung → startklar ↔ gesperrt)
`tenants.status` ist ein eigenes Zustandsmodell, **nicht** das der Bestellung — gehört zu K9/FA-20/FA-21, nicht ins K3. Im Datenwörterbuch als Platzhalter geführt.
**Beide Wege offen halten:** Status als erweiterbare Literal-Union je Objekt; nicht mit dem Bestellstatus vermengen.
**Wer:** Sirat, ausarbeiten in K9.

### Q32 · TLS zur Datenbank vor dem ersten Betrieb Pflicht
Lokal läuft PostgreSQL ohne TLS (nur `127.0.0.1`, akzeptiert in AP-017). Gegen eine nicht-lokale DB ist **TLS Pflicht**. Pool: `packages/db/src/pool.ts`.
**Entschieden ([ADR 0059](decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md), Sirat 2026-11-14), umzusetzen in AP-155:** DB im internen Docker-Netz desselben Servers ohne offenen Port → begründeter Verzicht; verwaltete DB → TLS mit Zertifikatsprüfung.
**Beide Wege offen halten:** TLS-Parameter als Umgebungsvariablen, nicht fest verdrahtet.
**Wer:** Sirat / `security-reviewer`, **vor dem ersten nicht-lokalen Betrieb**.

### Q33 · Eigene Test-DB `fluvo_test` statt lokaler `fluvo` für den Lösch-Schutz
Der Lösch-Schutz der DB-Tests (`assertLocalTestDatabase`) erlaubt destruktive Operationen auf einer lokalen DB namens `fluvo` **oder** einer, die auf `_test` endet — solange die Entwicklungs-DB `fluvo` heißt, baut das Test-Setup sie mit auf. Sauberer: eigene `fluvo_test`. Braucht eine Änderung in Sirats lokaler `.env` (`PGDATABASE=fluvo_test`) — Agenten fassen `.env` nicht an.
**Wer:** Sirat (lokale `.env`).

### Q37 · Kategorie-Gruppierung und Varianten im Karten-Leseweg
`listMenuForOrdering` liefert bewusst nur eine flache Liste aktiver Artikel. Für KI-Prompt, Website und Annahme werden später **Gruppierung nach Kategorie** und **Varianten/Preise je Artikel** gebraucht — mit der jeweiligen Oberfläche, nicht vorab.
**Beide Wege offen halten:** Leseweg erweitern, wenn die erste konsumierende Oberfläche entsteht; die eine Karten-Wahrheit bleibt die API (Regel 9).
**Wer:** Entwicklung, mit der ersten konsumierenden Oberfläche.

### Q38 · Gebrandetes `Cents` statt roher `number`
`Cents` ist heute ein Alias auf `number`. Ein gebrandeter Typ (`number & { readonly __brand: 'Cents' }`) würde verhindern, dass ein roher Euro-`number` oder eine Menge dort landet, wo Cent erwartet werden (`type-design-analyzer`-Anmerkung, kein Blocker).
**Beide Wege offen halten:** Entscheidung zentral in `packages/schemas`; bei Einführung alle Stellen gleichzeitig umstellen.
**Wer:** `architect`.

### Q39 · Payload je Ereignistyp als diskriminierte Union
`order_events.payload` ist heute generisch (Form je Typ wird im Event-Writer nicht geprüft). Mit mehr Ereignistypen wächst der Nutzen einer **diskriminierten Union** `type → payload` (eine Definition je Datenform), geprüft am Eingang. Gehört zu K6.
**Beide Wege offen halten:** Payload-Schema je Typ zentral in `packages/schemas`.
**Wer:** Entwicklung / `architect`, mit AP-019 / K6.

### Q41 · `OrderEventType` → `EventType` umbenennen?
Das Event-Log trägt seit AP-018 auch Ereignisse **ohne Bestellbezug** (`menu_item.*`, ohne `order_id`/`seq`). `OrderEventType` ist zu eng; `EventType` träfe es besser. Reine Benennung — erwägen, wenn der Ereignis-Katalog in K6 ohnehin angefasst wird.
**Beide Wege offen halten:** Umbenennung an einer Stelle (`packages/schemas`).
**Wer:** Entwicklung / `architect`, bei der nächsten Arbeit am Ereignis-Katalog (K6).

### Q43 · Validierung `tenants.timezone`/`business_day_cutoff` an der Schreibgrenze
`createOrder` liest `tenants.timezone`/`business_day_cutoff` für die Geschäftstag-Berechnung; beide werden heute **nicht** an einer Schreibgrenze auf Gültigkeit geprüft (IANA-Zone, `HH:MM`), weil es noch keinen Tenant-Schreibbefehl gibt. Zusätzlich (AP-072): Liegt `business_day_cutoff` in der **Umstellungsstunde** (02:00–02:59 Europe/Berlin), passen `businessDateFor` und `businessDayBoundsUtc` an Umstellungstagen nicht zusammen (Cutoff 02:30 → 2.910 falsche Minuten/Jahr; 02:00 → 1.500) — die Validierung soll eine Tagesgrenze in dieser Stunde ablehnen, dazu ein Test mit Cutoff 02:30. `session-reads.ts` prüft die Zeitzone nur als String (keine IANA-Prüfung wie `tenant.ts`).
**Beide Wege offen halten:** Validierung als Schema-Regel am künftigen Tenant-Schreibbefehl, nicht verstreut.
**Wer:** Entwicklung / `architect`, sobald ein **Tenant-Schreibbefehl** entsteht (K9/FA-20).

### Q44 · `is_test` über `createOrder` setzbar machen
`orders.is_test` existiert (Default `false`), ist über `createOrder` noch nicht setzbar. Die Testbestellung beim Onboarding (FA-20, B20) muss als Test gekennzeichnet werden können (Bon, Zählung, später Kasse/TSE; S2/Q2).
**Beide Wege offen halten:** `is_test` als Eingabefeld von `createOrder`, Default `false`; fiskalische Behandlung bleibt Q2/S2.
**Wer:** Entwicklung, mit der **Onboarding-Scheibe** (FA-20).

### Q45 · Löschweg Klasse a und Betroffenenrechte als eigene Scheibe
`order_customer_details` (Klasse a) wird getrennt angelegt, aber der **Löschweg** (ganze Zeile entfernen, Beleg bleibt) und die **Betroffenenrechte** (Auskunft, Löschung per Rufnummer, auch über `known_delivery_places`/`customers`) sind noch nicht gebaut. Gehört in eine **eigene Scheibe**, mit den Löschfristen (Anwalt A1–A6, Q10). Der Löschweg darf nicht nur an der Rufnummer ansetzen (AP-023: Lieferadresse ohne Rufnummer); Positionsnotizen (`order_item_notes`) mit aufnehmen (Löschung über alle Fassungen). Löschkonzept und Löschjob müssen Sicherungen einbeziehen; um Löschanfragen nach einem Rückspielen nachzuholen, braucht es ein personenfreies Löschregister (Q87).
**Eingeplant: AP-088.**
**Beide Wege offen halten:** Löschung tabellen-/regelscharf (Klasse a), Beleg (b) bleibt; Fristen als Einstellung.
**Wer:** Entwicklung / `architect` / Sirat, eigene Scheibe (hängt an Q10/A1–A6).

### Q46 · Zählt der Zonenbezug im 10-Jahres-Beleg als Personenbezug?
Eine Lieferbestellung trägt `orders.delivery_zone_id` (Klasse b, 10 Jahre). Nach Löschung der Kundendaten bleibt der Zonenbezug am Beleg. Umfasst eine Zone **nur eine einzige PLZ**, grenzt er den Lieferort so eng ein, dass er faktisch wieder auf einen kleinen Personenkreis zeigen könnte. Ist er dann noch personenbezugsfrei, oder muss er bei der Kundenlöschung entfernt/vergröbert werden?
**Beide Wege offen halten:** `delivery_zone_id` ist nullable (Q22-Pfad); ein späterer Löschweg könnte ihn mitnehmen, ohne den Beleg zu brechen.
**Wer:** Anwalt (mit Q10/A1–A6).

### Q47 · Pflegebefehl für Zonen und Öffnungszeiten (Fehlpflege beim Einrichten abfangen)
Die Stammdaten-Tabellen (`delivery_zones`, `delivery_zone_areas`, `opening_hours`, `closures`) sind **nur SELECT** angelegt — es gibt **keinen** Pflegebefehl, Fehlpflege zeigt sich erst als Ablehnung beim Kunden. Der künftige Befehl braucht: INSERT/UPDATE-Grants; Validierung „keine Öffnungszeiten", „Zone ohne Gebühr/Mindestbestellwert" (→ sonst `delivery_unavailable`), `business_day_cutoff` fällt in **kein** Öffnungsfenster (FA-18-T12); `closures.note`; gültige Zeitzone (Q43).
**Stand (AP-069):** Die Orte des Liefergebiets (`GET /api/delivery-places`) leiten ihren Namen aus `delivery_zone_areas` ab (keine neue Spalte, keine Migration). Fehlpflege wird beim Lesen sichtbar: mehrdeutige/kaputte Gebiete und Zonen **ohne Gebühr/Mindestwert** (`zone_incomplete`) fallen als **Pflege-Hinweis** unter `incomplete` heraus, entprellt je Tenant im Log (Entwurf [ADR 0041](decisions/0041-lesewege-fehlpflege-einzeln-aussortieren.md)). Ersetzt den Pflegebefehl nicht; die Anzeige in der Inhaber-Ansicht fehlt. DB-Prüfregeln → Q74.
**Beide Wege offen halten:** Validierung als Schema-/Domänenregel am künftigen Befehl; Grants mit dem Befehl, nichts auf Vorrat.
**Wer:** Entwicklung / `architect`, eigene Scheibe (mit Oberfläche FA-17/FA-18/FA-20).

### Q48 · Q22-Ausnahmepfad (Handannahme außerhalb aller Zonen) als eigene FA-05-Scheibe
Q22 (beantwortet 2026-09-22) sieht vor, dass die Annahme per Ausnahme eine Lieferung **außerhalb aller Zonen** anlegt — mit manueller Gebühr und Lieferzeit aus dem 15-Minuten-Raster. AP-020 baut den Pfad nicht, hält ihn aber offen (`delivery_zone_id`/`delivery_fee_cents` nullable, ohne Migration möglich).
**Stand (AP-070 D1/D1b):** Die Bestellung von Hand kann jetzt **unter dem Mindestbestellwert** per Ausnahme anlegen (FA-05 4b, nur Person als Akteur, nur im Ereignisprotokoll). **Außerhalb aller Zonen bleibt das Anlegen gesperrt** — die Oberfläche zeigt unter „Ort" den Ausweg „Nicht im Liefergebiet? Als Abholung aufnehmen" (Sirat 2026-10-28). Frage bleibt offen.
**Beide Wege offen halten:** Zone-Bezug und Gebühr nullable (umgesetzt); der Kern lehnt außerhalb aller Zonen mit `outside_delivery_area` ab — der Ausnahmepfad käme als eigener Eingang (Handannahme).
**Wer:** Entwicklung / `architect` / Sirat, eigene FA-05-Scheibe.

### Q49 · Konvention der Ergebnis-Typen vereinheitlichen (TS-Typ vs. Zod-Schema)
Die Kern-Befehle liefern typisierte Ergebnis-Unionen, aber **uneinheitlich**: `createOrder` als reiner TS-Typ, `advanceOrder`/`cancelOrder` als Zod-Schema. Ergebnisse werden an der Grenze nicht erneut geparst (keine Eingabe) — ein Zod-Schema ist dafür nicht nötig; umgekehrt gibt ein Schema eine zentrale Fassung. Eine Konvention wählen und die Abweichler bei nächster Berührung angleichen.
**Beide Wege offen halten:** Entscheidung zentral; nicht einzeln umbauen, bevor die Konvention feststeht.
**Wer:** Entwicklung / `architect` / `type-design-analyzer`, bei der nächsten Arbeit an den Kern-Befehlen.

### Q51 · Kontoinhaberschaft Meta/Twilio und Auftreten als Dienstleister vor Gründung
WhatsApp (Meta) und Telefonie (Twilio) brauchen Konten mit rechtlichem Inhaber. Sirat meldet ein **eigenes Gewerbe (Einzelunternehmen)** an; die Konten laufen auf **fluvo**, nicht auf den Piloten. fluvo tritt dem Piloten schon vor einer Kapitalgesellschaft als Dienstleister gegenüber. **Nummern-Hinweis:** ADR 0024 §6 schlägt Q51–Q67 als WhatsApp-Kandidaten vor (nicht eingetragen); da Q51–Q55 hier vergeben sind, müssen diese Kandidaten bei Eintragung **ab Q56** umnummeriert werden.
**Offen (Anwalt):** AVV-Vorlage für den Piloten (fluvo als Auftragsverarbeiter) — Wortlaut und Zulässigkeit für das Einzelunternehmen; ob ein **späterer Wechsel zur UG** eine **neue Meta-Verifizierung** erzwingt (Rechtsform auf dem kritischen Pfad, Vault Q18).
**Bauvorgabe (kein Rechtsvorbehalt):** Für Tests **nie** die bestehende WhatsApp-Nummer des Piloten nutzen — immer eine **neue** Nummer.
**Wer:** Anwalt (AVV, Verifizierung); Sirat (Gewerbeanmeldung, Nummernwahl für Tests).

### Q52 · Fehler-Sichtbarkeit und Härtung der HTTP-Grenze vor Internet-Deployment
**Entschieden (Sirat 2026-11-15, [ADR 0060](decisions/0060-fehler-meldeweg-ohne-sentry.md)):** kein Sentry im Piloten, eigener Meldeweg; gebaut in AP-089. Offen bleiben Rate-Limit und Härtung (AP-154).
Zwei Punkte bleiben bewusst draußen, fällig **vor dem ersten nicht-lokalen Betrieb**:
- **Fehler-Sichtbarkeit (Sentry):** Der 500er-Pfad ist ungetestet, keine Fehlerüberwachung. **Sentry (EU-Region)** wäre ein **neuer Unterauftragsverarbeiter** — **ja/nein/wann?** Falls ja: nur personenfreie Ereignisse/IDs, keine Payloads, kein PIN/Token, EU-Standort, AVV. Falls nein: welche Alternative? Betrifft auch die Tablet-App (Q76) — zusammen entscheiden.
- **Rate-Limit:** `/api/auth/login`, `/api/auth/people`, die Rufnummernsuche (`/api/orders/search`) und die Handannahme-Lesewege (`/api/orders/preview`, `/api/menu/search`, `/api/streets/search`) haben eine **prozesslokale In-Memory-Drossel** je Gerät/Mandant/global (ohne neue Abhängigkeit, kein Redis; 429/`Retry-After`; [ADR 0036](decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md) D2 + Nachträge). Richtwerte z. B. Suche 30/300/6.000 je Min; Handannahme-Lesewege 60/600/6.000. `GET /api/orders?view=…`, `/api/orders/:id`, `/api/orders/:id/history`, `GET /api/menu`, `GET /api/delivery-places` bleiben **ohne Drossel**. `GET /api/health` ist ohne Anmeldung erreichbar und berührt die DB (`select 1`), geschützt prozesslokal (Single-Flight, 1-s-Merker, 120/min je IP ohne globalen Deckel).
**Weiter offen:** Die Drossel ist **nur prozesslokal** — vor **Mehr-Instanz-Betrieb** oder dem **ersten Internet-Deployment** ein geteilter/Proxy-seitiger Schutz, dazu `trustProxy` eng auf die Proxy-Adresse, Bremsschlüssel bei IPv6 auf /64, enge CORS/Sicherheits-Header (gesetzt), [AP-076](arbeitspakete/AP-076-db-verbindung-verwerfen.md) (ruhende DB-Verbindungen; Fehler landen bisher nur auf stderr). Sentry bleibt offen. Sobald Fehler-Sichtbarkeit da ist: auffällige Idempotenz-Wiederholungen (gegen stornierte/beendete Bestellung) personenfrei (Tenant-ID, Bestell-ID, Status) mitnehmen; vor dem Anschluss der Telefon-KI festlegen, dass ein Idempotenz-Schlüssel nie für eine inhaltlich andere Bestellung wiederverwendet wird. Das Log je unvollständiger Bestellung bei jedem Abruf → mit AP-066 reduzieren. Sobald Rollen **ohne** Rufnummern-Recht entstehen (Küche, Fahrer), muss die Suche rollengebunden werden.
**Eingeplant: AP-089.**
**Beide Wege offen halten:** Error-Handler und Rate-Limit-Hook so bauen, dass ein Monitoring-/Drossel-Adapter additiv eingehängt werden kann; kein externer Dienst ohne Sirats Ja.
**Wer:** Sirat (Sentry ja/nein) / Entwicklung / `security-reviewer`, **vor dem ersten nicht-lokalen Betrieb**.

### Q53 · Pilot-Handgerät: Modell, Bildschirmdiagonale, Auflösung
Das Design-System „Fokus" (ADR 0032) ist auf Tablet quer **1280 × 800** ausgelegt (weitere Breiten 800/360 px, Tippziele 52 px, in Bestellzeilen 44 px). Ein abweichendes Display verschiebt Lesbarkeit und Zeilenhöhe; auch die **safe-area** des unten fixierten Fußes hängt vom Gerät ab.
**Stand (Teilantworten Sirat):** Annahme-Gerät ist ein **Android-Tablet** (Klasse 11 Zoll, 1920 × 1200 px; Beispiel Samsung Galaxy Tab A9+), **Chrome und TalkBack**, als **installierte App** (ohne Browserleiste). Am Tablet gemessen (→ Q79): **1280 × 800 CSS-Pixel**, `devicePixelRatio` **1,5**. iPad/Safari nicht Ziel (iPad-/Safari-Kommentare in `apps/web-staff/src/new-order/use-box-tap.ts`/`NewOrderPage.tsx` bei nächster Berührung bereinigen). Druckweg CloudPRNT (ADR 0039; das Tablet hat keinen Drucker).
**Offen:** das **genaue Modell** beim Piloten.
**Beide Wege offen halten:** Maße nur über die Tokens in `docs/konzept/oberflaechen/design-system/tokens.css`, am Gerät nachjustieren.
**Wer:** Sirat — genaues Modell; mit AP-002 (Gerät/Druck).

### Q54 · 18 ungeparste `*ResultSchema` behalten oder streichen?
In `packages/schemas` liegen 18 `*ResultSchema` ohne Produktionscode-Nutzung (9 nur Tests, 9 niemand). Ergebnis-Typen entstehen im Kern und werden an der Grenze nicht geparst — ein Schema ist nicht nötig (vgl. Q49). Behalten als Vertragsdokumentation oder streichen, weil ungenutzter Code belastet. Hängt an Q49.
**Beide Wege offen halten:** Entscheidung zentral mit Q49; nicht einzeln umbauen.
**Wer:** Entwicklung / `type-design-analyzer`, mit Q49.

### Q55 · Ruhende Agenten und Skills behalten, als ruhend kennzeichnen oder entfernen?
Vier Agenten/Skills beschreiben Muster, die der Pilot **nicht** nutzt: `react-reviewer` und `a11y-architect` (noch keine Oberflächen-Scheibe), `fluvo-printing` (setzt Star CloudPRNT voraus) und `fluvo-offline-pwa` (Offline-Warteschlange — ADR 0013 sieht Papier vor). Ruhende, überholte Anweisungen können einen Agenten ohne Vorwissen fehlleiten. Behalten, als ruhend kennzeichnen oder entfernen.
**Beide Wege offen halten:** Entscheidung je Datei getrennt.
**Wer:** Sirat, ohne Eile.

### Q56 · Impeccable-Detektor und Design-Hooks im ersten Oberflächen-Code-AP?
Impeccable (Apache-2.0) bringt ~60 Regeln gegen typische KI-Gestaltungsmuster, als Kommandozeile (CI-fähig) und Claude-Hooks — deckt sich mit Zaun 1 des Design-Systems „Fokus". Sinnvoll erst mit Oberflächen-Code.
**Stand ([ADR 0032](decisions/0032-design-system-fokus.md)):** Es gibt wieder ein verbindliches Design-System (Werte-Quelle `tokens.css`). ADR 0032 entscheidet die Impeccable-/Hook-Frage **nicht** — bleibt für den ersten Oberflächen-Code-AP offen; der eigene Zaun-1-Hook gegen freie Werte ist geplant (gegen `tokens.css`); die Regeln sind als Wissen übernommen.
**Bedenken:** lädt beim ersten Start ein Programm aus dem Netz (neue Abhängigkeit); ruft impeccable.style auf und sendet anonyme Telemetrie (abschaltbar `DO_NOT_TRACK=1`, `"telemetry": false`); legt eine eigene `DESIGN.md` an (zweite Quelle).
**Beide Wege offen halten:** Zaun-1-Hook bleibt geplant; ob zusätzlich der Detektor läuft (nur CI oder auch Hooks, Telemetrie aus, ohne eigenen Skill) — entscheidet Sirat.
**Wer:** Sirat (neue Abhängigkeit) / `security-reviewer`, **im ersten Oberflächen-Code-AP**.

### Q57 · ODbL und die OSM-Straßentabelle: greift Share-Alike, und welcher Hinweis ist Pflicht?
**Nicht juristisch geprüft** (Einschätzung aus den Lizenztexten, keine Rechtsberatung). fluvo hält eine aus OpenStreetMap abgeleitete Straßentabelle (Straße, Ort, Ortsteil, PLZ; ADR 0029) in der eigenen DB und zeigt daraus Straßenvorschläge. Muss fluvo sie unter der ODbL 1.0 weitergeben (Share-Alike)? Welcher Quellenhinweis wo? Was ändert sich mit einer späteren Website?
**Einschätzung:** Die Tabelle ist sehr wahrscheinlich eine „Derivative Database" (systematischer Komplettauszug → „Substantial"). Share-Alike (§4.4) greift nur bei „Publicly Use"; rein interne Nutzung nicht. Kritisch: die **Restaurant-Mitarbeiter** sehen die Vorschläge — ob sie „unter fluvos Kontrolle" stehen, ist zweifelhaft, „nur intern" ist **nicht belastbar**. Ein einzelner Vorschlag ist eher „Produced Work", aber §4.6 verlangt bei öffentlicher Nutzung eines Produced Work *aus einer Derivative Database* ein Angebot der abgeleiteten Datenbank — **§4.6 ist das eigentliche Risiko, nicht §4.4**. Reichweite klein (nur die Straßentabelle; der Laufzeit-Join ist ein Abfrageergebnis). Der **Quellenhinweis** ist Pflicht, sobald Vorschläge Dritten angezeigt werden (§4.3): „© OpenStreetMap-Mitwirkende" + Lizenz-Link, sichtbar nahe am Inhalt, plus ein erreichbarer Ort mit Herkunft/Lizenz. Website (später): Endkunden sind eindeutig „Publicly" → Hinweis + Impressum/Datenschutz; Share-Alike/§4.6 nicht mehr ausweichbar; **Abruf-Schnittstelle drosseln**.
**Was ein Anwalt bestätigen müsste:**
- Sind Restaurant-Mitarbeiter gegenüber fluvo „Publicly" (§1.0, „under Your control")?
- Ist die Anzeige einzelner Vorschläge ein „Produced Work", obwohl die vollständige Tabelle dahintersteht — und löst das §4.6 aus?
- Reicht es, den Import-CSV (Straße, Ort, Ortsteil, PLZ, Quelle, Stand) plus Importskript zum Download anzubieten, um §4.4/§4.6 zu erfüllen? Genügt „Quelle/Stand" je Zeile als Herkunftsnachweis?
- Bleibt die übrige fluvo-DB unberührt, wenn Vorschläge per Join mit eigenen Tabellen verknüpft werden (Collective Database)?
- Wirkt sich die PLZ-Zuordnung aus, falls sie aus einer anderen Quelle als OSM stammt (andere Lizenz)?
**Empfehlung:** bauen wie geplant (AP-034), nicht blockieren, aber behandeln, *als ob* Dritte die Vorschläge sehen; Quellenhinweis von Anfang an unter dem Adressfeld + Lizenzseite; Tabelle sauber trennen (nur OSM-Spalten + `quelle`/`stand`, ADR 0029); vorsorglich §4.6 erfüllen (Import-CSV + Skript + Stand als ODbL-Datei, vorher mit Anwalt); vor der Website-Scheibe Anwaltsfragen klären und Schnittstelle drosseln; Rückfall: Quelle hinter dem neutralen CSV-Format austauschbar (Regel 10), notfalls amtliche Liste.
**Stand (AP-070 D2, PR #39):** Der Quellenhinweis ist **sichtbar** — feste Fußzeile im Vorschlagsfeld, Text aus `OPENSTREETMAP_ATTRIBUTION` (`packages/schemas/src/street.ts`), Link in neuem Tab. Der Link ist im Combobox-Muster nicht per Tab-Taste erreichbar (`tabIndex=-1`, benannte Abweichung WCAG 2.1.1; Sirats Ja steht aus); eine Seite „Lizenzen / Datenquellen" ist vorgeschlagen. Rechtsfragen weiter beim Anwalt.
**Fundstellen (zuletzt 2026-10-15 gelesen, vor der Anwaltsrunde im Original gegenlesen):** ODbL 1.0 (opendatacommons.org/licenses/odbl/1-0/, §1.0/§4.3–§4.6); OSMF Community Guidelines („Produced Work", „Substantial", „Geocoding", „Collective Database", „Horizontal Map Layers"); Attribution Guidelines (Auslegungshilfen, keine Gerichtsentscheidungen).
**Beide Wege offen halten:** Tabelle und Import austauschbar (ADR 0029); Hinweis und Bereitstellung nachträglich ergänzbar.
**Wer:** Sirat → Anwalt (mit den übrigen Rechtsfragen); `compliance-guard` vor der Website-Scheibe.

### Q59 · Schrift Nunito im Produkt selbst hosten (DSGVO)
Von einem externen CDN (z. B. Google Fonts) geladen, überträgt der Browser die Nutzer-IP an Dritte — DSGVO-kritisch. ADR 0032 hält fest: Nunito **selbst hosten** (Font-Dateien im Repo/Build, kein externer Abruf; Lizenz SIL OFL).
**Beide Wege offen halten:** Font-Einbindung von Anfang an self-hosted.
**Wer:** Entwicklung, im ersten Oberflächen-Code-AP.

### Q60 · Markenprüfung „flovu“ (teilweise beantwortet)
„fluvo“ kollidiert mit einer eingetragenen Marke; Sirat hat am 2026-11-16 „flovu“ gewählt ([ADR 0063](decisions/0063-produktname-flovu.md), Epic [AP-166](arbeitspakete/AP-166-umbenennung-flovu.md)). **Offen:** Anwaltsprüfung (nahe: FLOVUE, FLOV), dann Domain (ADR 0059 Frage 5) und welche internen Namen wechseln.
**Beide Wege offen halten:** bis dahin nichts umbenennen, keine Domain kaufen.
**Wer:** Sirat (Anwalt), danach Jarvis.

### Q61 · Test des Annahme-Screens mit einer echten Aushilfe beim Piloten
Referenz-Screen und Design-System „Fokus" sind gegen Prüfwerkzeuge und WCAG AA abgenommen, aber noch **nicht mit einer echten Aushilfe** unter Stoßzeit getestet (Lesbarkeit, Klickwege, Jetzt-Leiste, Tippziele 52/44/64 px). Erst am realen Gerät (Q53) und mit einer Aushilfe belastbar; Ergebnisse fließen in Tippziele, Zeilenhöhen, Spalten zurück.
**Beide Wege offen halten:** Maße und Farben über die Tokens justierbar.
**Wer:** Sirat, beim Piloten (mit Q53).

### Q62 · Handannahme-Prototyp (AP-039): offene Produktregeln vor dem Code-AP
Beim Durchgehen des Annahme-Prototyps ([AP-039](arbeitspakete/AP-039-prototyp-bestellung-von-hand.md)) hat Sirat Punkte nur als Annahme gebaut; sie müssen vor dem jeweiligen Code-AP entschieden werden (Kern: Preisrechnung, `createOrder`). Entschiedenes steht in [FA-05](konzept/anwendungsfaelle/FA-05-annahme-von-hand.md).
**Entschieden und gebaut** (Einzelheiten in den ADRs): Name nur Hinweis ([ADR 0040](decisions/0040-quoteorder-eine-rechnung.md)), Gesamtpreis von Hand ([ADR 0046](decisions/0046-gesamtpreis-von-hand.md)/[ADR 0048](decisions/0048-preis-ausnahme-merkmal-im-anlege-ereignis.md); Steuerfolge → Q82), weiche Adressfelder ([ADR 0040](decisions/0040-quoteorder-eine-rechnung.md)/[ADR 0022](decisions/0022-bestellung-aendern-fassungen-spaltengrant.md)), Preisregel „Ohne“ ([ADR 0049](decisions/0049-ohne-zutaten-ausgleich.md)).
**Offen:**
- **Übersteuern des Annahmestopps bei „keine Lieferung mehr":** FA-05 1d nennt bisher nur „gar nichts mehr" als warnend-übersteuerbar. Annahme: auch bei „keine Lieferung mehr" nur gewarnt und übersteuerbar (protokolliert). Gilt das? (Backend fehlt: FA-23.)
- **„Adresse merken?" nach Übernahme eines gemerkten Kunden:** Annahme: steht auf **Ja** (Eintrag besteht), umstellbar; Nein lässt ihn unverändert. Gilt diese Vorbelegung? (FA-02; Backend fehlt: Kundeneintrag + Rufnummer-Suche je Tenant, Weg B.)
**Beide Wege offen halten:** Annahmestopp-Übersteuern und Ausgleichsregel als additive Kern-Regeln, nicht in der Oberfläche verdrahten.
**Wer:** Sirat (Produktregeln), mit `architect` für die Backend-Folgen, beim jeweiligen Code-AP.

### Q63 · Aktualisierung der Annahme-App auf dauerhaft laufenden Tablets — **dringend vor dem Piloten**
Die Annahme-App (`apps/web-staff`) ist eine PWA mit Service Worker (AP-061, [ADR 0034](decisions/0034-werkzeugkette-web-staff-importregel-oberflaechen.md)), der eine neue Fassung erst übernimmt, wenn alle Fenster geschlossen wurden. Auf einem dauerhaft laufenden Tablet (Q53) bliebe die alte Fassung beliebig lange aktiv. Mehrfach eingetreten (AP-064/066/072/070): nach einem Neubau lieferte Chrome weiter die alte Fassung, bis hart neu geladen bzw. alle Tabs geschlossen; zusätzlich merkt sich der Server die ausgelieferten Dateinamen beim Start. Workaround in `docs/entwicklung.md` (Abschnitt 5).
**Technische Ursache:** `sw.js` ruft `skipWaiting` nur auf eine `SKIP_WAITING`-Nachricht, die `register.ts` nie sendet; die neue Fassung bleibt „wartend", bis **alle** Fenster geschlossen sind — bei der **installierten App** (Q78): aus der Übersicht der letzten Apps wegwischen, nicht Zurück/Home. Der Asset-Hash im Serverlog belegt nur das Vorabladen, **nicht**, dass die App die neue Fassung zeigt — **kein** Nachweis; nötig ist eine sichtbare Fassungskennung oder die Update-Strategie selbst.
**Zu klären:** zuverlässige Übernahme (z. B. `skipWaiting` mit Hinweis und Neuladen, Prüfintervall) ohne eine laufende Annahme zu stören — und für die installierte PWA ohne Tabs. Die Übernahme darf keine laufende/gesperrte Eingabe im Arbeitsspeicher überfahren ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md), Q75).
**Beide Wege offen halten:** Update-Weg (automatisch vs. sichtbarer Hinweis mit manuellem Neuladen) als bewusste Entscheidung; der Service Worker bedient vorerst nur die App-Hülle.
**Stand 2026-11-05:** Automatische Übernahme gebaut ([AP-093](arbeitspakete/AP-093-app-update-tablet.md)), Test am Pilot-Tablet und Sirats Bestätigung der Strategie stehen aus.

### Q64 · HTTPS-Aufruf vom zweiten Gerät: Gast-WLAN-Abschottung oder WebKit-Fehler der Hülle?
**Stand (gelöst für „normales WLAN"):** Rechner und Tablet/Handy im **normalen** WLAN der FRITZ!Box (nicht Gast), Zertifikat für die neue Adresse erzeugt — App lädt, Anmeldung und alle Abläufe laufen am Gerät (Sirat). Ursache bestätigt: Gast-WLAN schottet Geräte ab.
**Offen (nicht mehr relevant):** ob Safari/WebKit im Gast-WLAN-Fall etwas anderes zeigen würde.
**Wer:** Sirat / Entwicklung; Anleitung [betrieb-tablet-vorfuehrung.md](betrieb-tablet-vorfuehrung.md).

### Q65 · Inhaber-Oberfläche „Mitarbeiter und Geräte" + Mail-Versand der Einladung
Serverseitig ist alles vorhanden (Personen `POST /api/users`, PIN `POST /api/users/:id/pin`, Tablet `POST /api/devices`, Inhaber per Einladung `POST /api/invitations`, ADR 0026). Es fehlt die **Inhaber-Oberfläche** (Verwaltung nur über die Schnittstelle) und der **E-Mail-Versand des Einladungslinks** (heute von Hand). Ein Mail-Provider wäre ein **neuer Unterauftragsverarbeiter** → Sirats Entscheidung. Ohne beides keine erste echte Einrichtung ohne Entwicklerhand.
**Beide Wege offen halten:** Verwaltung baut auf den bestehenden Routen; Mail-Versand als eigener, austauschbarer Adapter (Regel 10), erst nach Provider-Entscheidung.
**Wer:** Sirat (Mail-Provider; Umfang der Inhaber-Seite), **vor der ersten echten Einrichtung beim Piloten**.

### Q66 · Index-Migrationen auf `order_events` ohne `CONCURRENTLY` auf echtem Datenbestand
AP-065 legt den Teilindex `order_events_tenant_end_occurred_idx` per Migration 0015 an. drizzle-kit fährt Migrationen in einer Transaktion, der Index entsteht also **ohne `CONCURRENTLY`** — sperrt kurz die Schreibzugriffe auf das append-only `order_events`. Auf leerer DB unkritisch; auf echtem Datenbestand kann es den Betrieb spürbar blockieren. Der Weg ist noch nicht festgelegt.
**Entschieden (ADR 0059, Sirat 2026-11-14), umzusetzen in AP-155/AP-156:** im Piloten Umbauten nur im Deploy-Befehl außerhalb der Öffnungszeit, mit `lock_timeout`; `CONCURRENTLY` erst, wenn ein Umbau auf dem Testserver spürbar sperrt.
**Beide Wege offen halten:** Künftige Index-Migrationen auf großen append-only Tabellen so vorbereiten, dass `CREATE INDEX CONCURRENTLY` (außerhalb der Transaktion) oder ein Wartungsfenster möglich ist — ohne die eingecheckten Migrationen zu ändern (git.md).
**Wer:** Sirat / `architect`, **vor dem ersten Wachsen des echten Datenbestands** (vor Produktivbetrieb).

### Q67 · Kein Weg in der App, einen neuen Geräte-Code einzugeben
Ein Tablet mit gesperrtem/unbekanntem Geräte-Code zeigt nur die Hinweisfläche „nicht als Annahme-Gerät eingerichtet" (L25) — es gibt **keinen Weg, einen neuen Code einzugeben**. Ein neuer Code kommt heute nur über den `#token`-Link oder durch Löschen des App-Speichers; für eine Aushilfe nicht bedienbar. **Zu klären:** Knopf „Neuen Code eingeben" auf der Hinweisfläche, oder bleibt die Geräte-Einrichtung beim Inhaber über den Link?
**Beide Wege offen halten:** Hinweisfläche so bauen, dass ein „Neuen Code eingeben"-Weg additiv ergänzbar ist; Registrierung serverseitig unverändert.
**Wer:** Sirat (Produkt), bei der Inhaber-Scheibe „Mitarbeiter und Geräte" (Q65).

### Q68 · Datenbankseitiger Schutz der Projektionsspalten (`acknowledged`, `status`) gegen Rückwärts-Änderungen
`fluvo_app` darf `orders.acknowledged` (Migration 0016) und `orders.status` (Migration 0005) per Spalten-Grant ändern. Dass das Merkmal nur `false`→`true` und der Status nur vorwärts wandert, erzwingt heute **allein der Kern-Befehl** — die DB würde ein Zurücksetzen ohne Ereignis zulassen; Kopf und `order_events` (GoBD) könnten auseinanderlaufen. **Zu klären:** DB zusätzlich absichern (Trigger `BEFORE UPDATE`, der Rückwärts-Übergänge ablehnt und/oder ein passendes Ereignis in derselben Transaktion verlangt), und gilt das **bereichsweit** für alle Projektionsspalten?
**Beide Wege offen halten:** Projektionsspalten nur über Kern-Befehle schreiben (Ereignis + Kopf in einer Transaktion); Trigger später per neuer Migration additiv.
**Wer:** Sirat / `architect` + `database-reviewer`, vor dem Produktivbetrieb; einfachste Form: ADR-Nachtrag zu 0021.

### Q69 · Bestellnummern: fortlaufend je Restaurant oder täglich ab 1?
`order_counters` vergibt je Restaurant **eine** fortlaufende, nie zurückgesetzte Nummer; nach einem Jahr vier- bis fünfstellig. Restaurants kennen eher „die 12 von heute". Gleichzeitige Bestellungen bekommen sicher verschiedene Nummern (Zeilensperre, Unique `(tenant_id, order_number)`). Das Konzept legt nur „je Restaurant eindeutig" fest (K5, DB 1.2). **Zu klären:** täglich (je `business_date`) ab 1? Dann: Zähler je (Restaurant, Geschäftstag), Eindeutigkeit auf (Restaurant, Geschäftstag, Nummer), Datum bei Rückfragen zu gestern anzeigen; Vorbestellungen zählen zum Geschäftstag der Fälligkeit. Nachvollziehbarkeit bleibt über UUID und Ereignis-Protokoll.
**Beide Wege offen halten:** Die angezeigte Nummer nirgends als technischen Schlüssel (heute `orders.id`, `?order=<uuid>`); keine Abhängigkeit auf global fortlaufende Nummern.
**Wer:** Sirat (Produkt), gern nach Rücksprache mit dem Piloten; kleine Scheibe vor der Pilot-Vorführung.

### Q70 · Rufnummern sind nicht normalisiert (kein E.164), obwohl Datenwörterbuch und Skill es verlangen
`order_customer_details.contact_phone` ist Freitext „wie eingegeben", Datenwörterbuch und Skill `fluvo-compliance` setzen **E.164** voraus. Für die Suche nach dem Rufnummern-Ende (AP-072) umgangen (Vergleich nur über Ziffern). Für **Auskunft/Löschung per Rufnummer** (Q10) bleibt die Lücke: „030 …" und „+49 30 …" passen nicht zusammen, eine Anfrage übersähe Datensätze. **Zu klären:** Normalisierung beim Anlegen (E.164 in eigener Spalte oder als Ersatz), Rückfall bei nicht parsebaren Eingaben (Voice liefert Freitext), ob Altdaten nachgezogen werden.
**Beide Wege offen halten:** Keine zweite Rufnummern-Spalte und keinen Index mit Personenbezug anlegen, bevor entschieden ist; Suchen nur über die Ziffernfolge innerhalb einer fachlichen Vorauswahl (Geschäftstag), keine Suche über alle Zeiträume ([ADR 0038](decisions/0038-suche-mit-personendaten-nur-post-body.md)).
**Wer:** `architect` + `compliance-guard` als Vorlage, Sirat entscheidet — **vor der Privacy-Scheibe**.

### Q71 · Reichweite von AI Act Art. 50: Müssen KI-Bestellungen auch gegenüber Personal und auf Bons gekennzeichnet sein?
Die Annahme-App zeigt KI-Bestellungen mit der Marke „· KI" (freiwillig, Quittierpflicht). Die Offenlegungspflicht nach Art. 50 Abs. 1 gegenüber dem **Anrufer** erfüllt die Voice-Kette (fester erster Satz, Skill `fluvo-voice`). Offen: ob Belege, Bons oder die Anzeige fürs Personal eine Kennzeichnung brauchen.
**Beide Wege offen halten:** Der Kanal (`channel: 'voice'`) steht an jeder Bestellung; die Marke additiv ergänzbar/weglassbar.
**Wer:** Anwalt (Fragenkatalog), Sirat entscheidet; vor Pilot-Start nicht blockierend.

### Q72 · Keine Obergrenze für Geräte und Sitzungen je Restaurant
`POST /api/devices` erlaubt beliebig viele Geräte; je Gerät eine aktive Sitzung. Ein Restaurant mit ~200 Geräten könnte den globalen Deckel (ADR 0036 D2: 6.000/min) füllen und anderen eine Minute lang Suche/Anmeldung sperren — Dienstverweigerung zwischen Mandanten, kein Datenleck. AP-072 D1 zieht einen **Deckel je Mandant** (300/min) vor dem globalen ein und bindet den Such-Schlüssel ans Gerät. **Präzisierung:** Anmelde- und Such-Drossel haben **je einen eigenen** globalen Deckel (6.000/min); die Such-Drossel hat die Mandanten-Stufe, die **Anmelde-Drossel** (`/auth/login`, `/auth/people`) **keine** — dort besteht das Risiko unverändert. **Zu klären:** Obergrenze für Geräte je Restaurant (z. B. 10, Entitlement), für aktive Sitzungen, und ob der globale Deckel je Mandant proportional verteilt wird.
**Beide Wege offen halten:** Deckel je Mandant als eigene Drossel-Stufe (da); Geräte-Obergrenze später als Entitlement-Prüfung additiv.
**Wer:** Sirat (wie viele Tablets je Restaurant?), `architect`, vor dem zweiten Mandanten im Betrieb.

### Q73 · Idempotenz-Schlüssel und abgelaufene Sitzung in den Befehlen der Übersicht uneinheitlich
Zwei Ungereimtheiten in `apps/web-staff/src/orders/use-order-commands.ts`, aus der Zeit vor AP-074 unverändert übernommen:
1. **Schlüssel nach `bad_request`:** Scheitert ein Befehl der Rückfrage-Ebene (Statuswechsel, Storno, „Nie abgeholt") sicher, sendet „Erneut versuchen" **denselben** Idempotenz-Schlüssel; beim **Quittieren** wird er nach sicherer Ablehnung **erneuert**. Heute folgenlos (ein abgelehnter Befehl schreibt nichts), aber uneinheitlich — merkte sich der Server Ablehnungen, würde ein neuer Versuch (anderer Grund) als Wiederholung behandelt.
2. **`session_expired` nach Abbau:** Läuft die Sitzung ab, während ein Befehl unterwegs ist, und die Übersicht wird vor der Antwort abgebaut, meldet der Hook das nicht mehr nach oben (`onExpired` fällt weg). Die nächste Anfrage bemerkt es auch, aber der Weg ist nicht einheitlich.
**Beide Wege offen halten:** Schlüssel-Regel an **einer** Stelle (Empfehlung: nach sicherer Ablehnung neuer Schlüssel, nach unklarem Ausgang gleicher — so im Skill `fluvo-offline-pwa`) für Ebene und Quittieren gleich; `session_expired` auch nach Abbau melden oder bewusst der nächsten Anfrage überlassen. Kleiner Verhaltenswechsel mit Test zuerst.
**Wer:** Entwicklung (kleine Scheibe), am besten mit AP-073 oder AP-067; Sirat entscheidet den Zeitpunkt.

### Q74 · Sollen `createOrder` und die Datenbank dieselben Prüfregeln haben wie die Karte?
Die Lesewege (AP-069) prüfen jeden Eintrag einzeln gegen ein Schema und lassen Fehlpflege als Pflege-Hinweis aus (Entwurf [ADR 0041](decisions/0041-lesewege-fehlpflege-einzeln-aussortieren.md)). Beim **Anlegen** und in der **DB** gelten diese Regeln nicht:
- **Leere Namen** (Kategorie, Artikel, Größe, Extra, Zone) und **negative Variantenpreise:** die Karte lässt sie aus, `createOrder` (`resolveOrderLines`) nimmt einen negativen Preis heute an.
- **Leerer Zonenname:** HTTP 500 in der Vorschau, die Anlage gelingt. **Leere PLZ** in `delivery_zone_areas` ist in der DB nicht verboten.
- **Nicht-RFC-IDs:** Lese-Schemas prüfen nur das Format (`z.guid()`), Eingabe-Schemas streng (`z.uuid()`). Ein Artikel mit Nicht-RFC-UUID steht auf der Karte, ist aber nicht bestellbar.
**Zu klären:** Sollen DB (CHECK per neuer Migration) und `createOrder`/`amendOrder` dieselben Regeln durchsetzen? Umgang mit bereits gespeicherten Zeilen, die eine neue Regel verletzen? Nicht-RFC-IDs annehmen oder in der DB ausschließen?
**Beide Wege offen halten:** Lesewege sortieren weiter einzeln aus (ADR 0041); neue Regeln als **neue** Migration (git.md); Zod-Schemas mit den DB-Regeln angleichen.
**Wer:** `architect` + `database-reviewer` als Vorlage, Sirat entscheidet; eigene kleine Scheibe vor dem Pflegebefehl (Q47) oder mit ihm.

### Q75 · Sollen offene Bestellungen ein Neuladen oder eine neue App-Fassung überstehen? (teilweise beantwortet — ADR 0042)
Die offenen Eingaben („Entwürfe") der Seite „Neue Bestellung" liegen **nur im Arbeitsspeicher** (`apps/web-staff/src/new-order/use-drafts-store.ts`). Ab Teil B stehen darin **Name, Rufnummer, Adresse** — eine dauerhafte Ablage (IndexedDB o. Ä.) legte Personendaten dauerhaft auf ein geteiltes Tablet.
**Teilweise beantwortet ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md)):** Für den **Arbeitsspeicher** entschieden: Entwürfe überstehen Seitenwechsel, „Person wechseln" und neue Anmeldung, werden beim Neu-Einrichten geleert und am Ende des Geschäftstags verworfen; gesperrte nur durch bewusstes „Eingabe verwerfen". Höchstens 3 parallele Eingaben; nach dem Anlegen bleiben nur die letzten 3 Ziffern der Rufnummer. Nichts davon in `localStorage`/IndexedDB/`history.state`.
**Offen (nur noch die Ablage auf dem Gerät):** ja/nein; falls ja: welche Felder, Ablauf, Löschen bei Personenwechsel/Abmelden/Neu-Einrichten, Verschlüsselung, Verarbeitungsverzeichnis. Haltedauer **gesperrter** Entwürfe als Anwaltsfrage bei Q10.
**Gebaut daneben (ADR 0051):** Ein **getrennter Nur-Lese**-Stand für den Ausfall liegt als **ein** Datensatz in IndexedDB (reduzierte offene Liste ohne Name/Rufnummer; Löschung über Geräte-Code, Alter 16 h, Geschäftstag-Ende, Sitzung 24 h). Die **Entwürfe** bleiben davon unberührt und liegen weiter nur im Arbeitsspeicher; Rechtsfragen dazu bei Q10.
**Beide Wege offen halten:** Der Entwurfs-Speicher hat einen Besitzer (die App) und eine schmale Schnittstelle; eine dauerhafte Ablage additiv einhängbar.
**Wer:** Sirat, mit `compliance-guard` — spätestens vor der Pilot-Vorführung der Bestellung von Hand (nur noch die Ablage).

### Q76 · Die Tablet-App meldet Fehler an keine Fehlerüberwachung
**Entschieden (ADR 0060):** die App meldet personenfrei an einen eigenen fluvo-Endpunkt; gebaut in AP-089.
`apps/web-staff` schickt Fehler an keine Fehlerüberwachung. Passt eine mit Zod geprüfte Server-Antwort nicht (Schema-Bruch nach einseitigem Update — vgl. Q63), sieht das Personal einen allgemeinen Fehler, **niemand bei fluvo erfährt davon**. Q52 behandelt Sentry bisher nur für den **Server**. **Sentry (EU-Region)** wäre auch hier ein **neuer Unterauftragsverarbeiter** → Rückfrage. **Zu klären:** melden über Sentry im Browser oder personenfrei an einen eigenen fluvo-Endpunkt (kein neuer Dienst)? Mit darf: nur Fehlerart, Route, App-Fassung, IDs — nie Payloads, Namen, Rufnummern, Adressen, Suchbegriffe, Geräte-Token (Regel 8, [ADR 0037](decisions/0037-anmelde-oberflaeche-geraetetoken-cookie-dauer-csrf.md)).
**Weitere lokal-sichtbare Fehler für den Melde-Adapter:** ein werfender Zuhörer des Transport-Signals (`connectivity/transport-signal.ts`, heute nur `transport-listener-error` in der Konsole — kann die Verbindungserkennung lahmlegen); Fehler ruhender DB-Verbindungen auf stderr statt im API-Log (AP-076); der Tipp-Schutz verwirft Klicks still (`use-sheet-tap-guard.ts`/`use-box-tap.ts`) — verworfene Tipps je Grund (`second_click`, `untouched`, `foreign_row`) personenfrei mitzählen, sonst fällt ein Aussperren niemandem auf.
**Beide Wege offen halten:** Schema-Brüche weiter als typisiertes Ergebnis (`timedRequest`/`readParsed` in `apps/web-staff/src/api/http.ts`), Melde-Adapter an **einer** Stelle einhängbar; kein externer Dienst ohne Sirats Ja.
**Wer:** Sirat (Sentry ja/nein), gemeinsam mit Q52 — vor dem ersten nicht-lokalen Betrieb.

### Q77 · Kein Leseweg zu erledigten Bestellungen vom Vortag
Bleibt eine Eingabe nach unklarem Ausgang gesperrt ([ADR 0043](decisions/0043-genau-einmal-anlegen-tablet-app.md)), soll die Annahme vor „Eingabe verwerfen" erst in der Übersicht prüfen, ob die Bestellung doch angelegt wurde. Gesperrte Eingaben überstehen das Ende des Geschäftstags (ADR 0042). Die Lesewege zeigen aber nur offene Bestellungen und „erledigt heute" — eine erledigte Bestellung **vom Vortag** findet die Annahme nirgends. **Zu klären:** Blick auf den Vortag (z. B. Heute-Seite „gestern"), oder ein gezielter Weg nur für gesperrte Eingaben (Abfrage über den Idempotenz-Schlüssel, ohne Personendaten)? Wie weit zurück, für welche Rollen?
**Beide Wege offen halten:** Keine Suche über alle Zeiträume (ADR 0038); ein Vortags-Weg bleibt auf einen Geschäftstag begrenzt. Der Hinweis „erst in der Übersicht prüfen" bleibt bis dahin der einzige Schutz.
**Wer:** Sirat (Produkt), `architect` als Vorlage — vor der Pilot-Vorführung der Bestellung von Hand.

### Q78 · Bedienung am Annahme-Tablet: echte Tastatur, installierte App, Großschreibung im Straßenfeld (teilweise beantwortet)
Teil E von AP-070 baut die Tablet-Bedienung (Tipp-Schutz, Fokus ins Suchfeld, feste Höhe, Modus „Tastatur offen"). Drei unbestätigte Annahmen: (1) echte Tastatur neben der Bildschirmtastatur? (davon hängen Kürzel, Tab-Folge, Verhalten des Vorschlagsfelds ab); (2) installierte App oder im Browser?; (3) soll das Straßenfeld automatisch großschreiben?
**Teilantwort (Sirat 2026-11-02, F16):** (2) beantwortet — **der Pilot nutzt die installierte App** (ohne Browserleiste). Abnahmen und Höhenmessung (Q79) dort; die Fassungsübernahme (Q63) muss für die installierte App gelöst werden.
**Offen:** (1) echte Tastatur und (3) Großschreibung; der Safari-Teil ist durch Q53 (Android/Chrome) nachrangig.
**Beide Wege offen halten:** Bedienung zuerst für die Bildschirmtastatur, ohne Tastatur-Wege zu verbauen; Höhen über Tokens und Modus `kb-open`, nicht an eine Browserleiste koppeln.
**Wer:** Sirat (am Gerät, mit dem Piloten) — vor E-d1 bzw. dem Gerätedurchgang E-e.

### Q80 · Tastatur-Erkennung bei Zoom, vergrößerter Anzeige und kleinem Fenster
Der Modus „Tastatur offen" (`apps/web-staff/src/new-order/keyboard-open.ts`) schaltet ein, wenn ein Feld fokussiert ist und die sichtbare Höhe (`visualViewport.height × scale`, Rückfall `innerHeight`) unter 600 CSS-Pixel liegt. Eine offene Tastatur ist davon nicht unterscheidbar von **Seitenzoom ab ~126 %**, **vergrößerter Android-Anzeige** oder **niedrigem Fenster** (Laptop, DeX, geteilter Bildschirm) — dann sind Kopf, Bestellart, Schritte, Kategorien und Leiste ausgeblendet, obwohl keine Tastatur Platz braucht; Shift+Tab aus dem Suchfeld verlässt das Dokument. Beide a11y-Prüfer werten das als Muss. Für den Piloten (Tablet, normale Anzeige, Bildschirmtastatur) vermutlich nicht relevant; alles kommt zurück, sobald das Feld den Fokus verliert.
**Stand:** **Für den Piloten hingenommen (Sirat, 2026-11-03)** — benannte Abweichung von WCAG 1.4.10 und 2.4.3.
**Beide Wege offen halten:** Erkennung in einer reinen Funktion (`isKeyboardOpen`) und einem Hook (`useKeyboardOpen`); eine robustere Regel („Höhe seit dem Fokus deutlich geschrumpft", ggf. `navigator.virtualKeyboard`) dort einsetzbar, ohne `kb-open` umzubauen. Keine weiteren Regeln an die feste Schwelle 600 koppeln.
**Wer:** Entwicklung — robuste Erkennung als eigene Scheibe vor einem zweiten Gerätetyp oder sobald es am Gerät stört.

### Q81 · Token für den Fokus-Umriss im Design-System „Fokus“
Der Fokus-Umriss ist im Design-System „Fokus" ([ADR 0032](decisions/0032-design-system-fokus.md)) als **3 px Linie mit 3 px Abstand** fest in `bausteine.css` geschrieben, ohne Token in `tokens.css`. Seit E-d1 PR 2 braucht `apps/web-staff/src/styles.css` dieselben Maße (`scroll-padding-bottom` an `html:has(.has-nav)` um 3 px + 3 px erhöht, WCAG 2.4.11) — als nackter Wert an zweiter Stelle. Ändert sich der Umriss, läuft der Zuschlag unbemerkt auseinander; „Werte nur aus Tokens" ist nicht einhaltbar.
**Beide Wege offen halten:** Zuschlag in `styles.css` an einer Stelle mit Kommentar auf `bausteine.css`; sobald ein Token existiert, beide Stellen darauf umstellen. Keine lokale CSS-Variable im App-CSS (von `pnpm check` geprüft).
**Wer:** Sirat (Ergänzung im Claude-Design-System „fluvo Fokus") und Jarvis (Nachzug in `tokens.css`, `bausteine.css`, `styles.css`); nicht blockierend für den Piloten.

### Q82 · Steuerliche Behandlung eines von Hand gesetzten Gesamtpreises (Steuerberaterin, zu Q2/Q3/S1)
Seit AP-077 (ADR 0046/0048) kann die Annahme den Gesamtbetrag ohne Begründung niedriger/höher setzen, auch auf 0 €; die Liefergebühr ist im gesetzten Betrag enthalten. fluvo speichert je Position Bruttopreis, Steuersatz (7 %/19 %) und berechnete Steuer, je Bestellfassung Warenwert, Liefergebühr, berechnete Summe, zahlbaren Betrag, Person (ID) und Zeit. Die Positionssteuer bezieht sich auf die berechneten Preise, nicht auf den gezahlten Betrag — sie darf bei gesetztem Preis **nie unkorrigiert** auf Bon/Beleg ausgewiesen werden (Merkpunkt AP-002, Fiskal-Modul).
**Bon (Sirat 2026-11-11, AP-087):** Die Differenz steht als eigene Zeile „Aufpreis/Nachlass (von Hand)“ über dem Gesamtbetrag, ohne Steuerzeilen ([Bon-Muster](konzept/oberflaechen/bon/bon-muster.md)); passt die Antwort der Steuerberaterin nicht dazu, wird das Muster angepasst.
**Fragen an die Steuerberaterin:** (1) Wie wird die Differenz zwischen berechneter und gezahlter Summe auf 7 % und 19 % (und die Liefergebühr) aufgeteilt — etwa anteilig nach Bruttoumsatz je Satz — und muss diese Aufteilung je Beleg gespeichert werden? (2) Muss die Differenz im Beleg/Bon und in der DSFinV-K als eigene Rabatt-/Aufschlagzeile erscheinen (welcher Geschäftsvorfall-/Buchungstyp?), oder genügt der geänderte Endbetrag mit Hinweis „statt X"? (3) Ist ein Gesamtbetrag von 0 € („aufs Haus") ein normaler Umsatz mit 0 € Entgelt, eine unentgeltliche Wertabgabe oder ein eigener Vorgang, und braucht er eine TSE-Transaktion? (4) Ist ein **höherer** gesetzter Betrag steuerlich ein Aufschlag auf die Positionen oder etwas anderes (z. B. Trinkgeld)? (5) Reicht der Beleg mit geänderter Summe ohne Grundangabe für die Nachvollziehbarkeit nach GoBD, oder ist ein Grund aus einer festen Liste nötig?
**Beide Wege offen halten:** Alles für eine spätere Aufteilung Nötige ist gespeichert (Positionen mit Brutto und Satz, beide Summen, Gebühr, Akteur, Zeit); keine Steuer wird heute angezeigt. Bis zur Antwort wird so gebaut; vor dem ersten echten Einsatz mit Beleg muss die Antwort vorliegen. Nebenlücke: der Steuersatz der Liefergebühr ist nicht gespeichert (siehe Q2) — bei gesetztem Preis wichtiger, weil die Gebühr im Betrag steckt.
**Wer:** Sirat → Steuerberaterin (fluvo hat noch keine; siehe Q2) — vor Pilotstart mit Beleg.

### Q83 · Außerhalb der Öffnungszeit: Hinweis „Geschlossen“ platzieren, Ausnahme „trotzdem anlegen“, und die Telefon-KI
Seit AP-084 ([ADR 0040](decisions/0040-quoteorder-eine-rechnung.md), Nachtrag 2026-11-03) prüft die Rechnung die Öffnungszeit für **alle** Bestellarten; `createOrder` lehnt außerhalb der Öffnungszeit mit `closed` ab (vorher nur Lieferung), die Vorschau nennt über `reopens_at` die nächste Öffnung. Drei offene Punkte:
- **Platzierung des Hinweises „Geschlossen, öffnet … um …":** oben über der Seite „Neue Bestellung" oder unter/neben der Eingabespalte? Die Summe bleibt sichtbar (AP-081), das Anlegen ist gesperrt.
- **Ausnahme „trotzdem anlegen":** Darf die Annahme außerhalb der Öffnungszeit wie beim Annahmestopp (FA-05 1d) mit Protokolleintrag übersteuern, oder bleibt „geschlossen" eine harte Sperre? AP-084 baut bewusst **keine** Ausnahme (frühestens mit Vorbestellungen und eigener Regel).
- **Telefon-KI außerhalb der Öffnungszeit:** Soll die KI eine **Abholung** (und Mitnehmen) ablehnen — jetzt, da `createOrder` sie mit `closed` abweist — oder eine Vorbestellung anbieten? Ergänzt Q15.
**Beide Wege offen halten:** „Geschlossen" sperrt heute hart; so bauen, dass eine protokollierte Ausnahme additiv ergänzbar bleibt. Die KI-Regel bleibt beim deterministischen Code (nicht beim LLM).
**Wer:** Sirat (Produktregel/Platzierung); KI-Teil mit der Voice-Scheibe und AP-001 (Q15).

### Q84 · Gelöschte Kundendaten sehen aus wie ein kaputter Beleg
[ADR 0016](decisions/0016-drei-datenklassen.md) Punkt 3 löscht die Zeile mit den Kundendaten hart, der Beleg bleibt. Seit AP-078 (Nachtrag in ADR 0040) gilt eine Lieferung ohne PLZ oder ohne Kundenzeile als kaputt. Eine gelöschte Lieferung erschiene dann in der Annahme als „Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.“ und beim Inhaber als unvollständig gespeichert, mit Warnung im Log, und ihr Detail antwortete dauerhaft mit einem Fehler. Heute tritt das nicht auf, weil der Löschweg noch nicht gebaut ist. Betroffen ist auch die Lese-Ansicht des Inhabers (`GET /api/owner-log/orders/:id`), die dasselbe Detail liest.
**Beide Wege offen halten:** Der Löschweg muss „gelöscht" von „kaputt" unterscheiden können (eigenes Merkmal oder Eintrag im Ereignis-Log). Gehört in die Scheibe zum Löschweg (Q10/Q45), nicht in AP-078.
**Wer:** `architect` beim Bau des Löschwegs; Sirat nur, falls die Anzeige für den Inhaber eine Produktfrage wird.

### Q85 · Telefon-KI am bekannten Lieferort: ohne Adresse oder volle Adresse?
[FA-24](konzept/anwendungsfaelle/FA-24-bekannte-lieferorte.md) sagt: Nennt der Anrufer einen bekannten Ort, übernimmt die KI die Zone und braucht „keine Adresse". [ADR 0040](decisions/0040-quoteorder-eine-rechnung.md) (Nachtrag 2026-11-04) und AP-078 verlangen von der KI die volle Adresse; `createOrder` lehnt eine Lücke von jedem Akteur außer einer Person ab. Heute nicht erreichbar (kein KI-Eingang), aber der Bau stößt darauf. Die Regel prüft, ob ein Wert da ist, nicht ob er stimmt (`street: '-'` besteht sie) — das muss der KI-Eingang selbst prüfen; bei einer Person sind solche Werte erlaubt.
**Beide Wege offen halten:** Die Akteur-Regel sitzt an einer Stelle im Schema. Eine Ausnahme für bekannte Orte käme dort dazu, ohne die Rechnung zu berühren.
**Wer:** Sirat, vor dem Voice-Bau; `architect` und `voice-integrator` für die Form.

### Q86 · E2E-Tests in der GitHub-CI
Die Oberflächen-Tests (Playwright) laufen nur lokal, Fehler fallen erst vor der Vorführung auf. In der CI würden sie jeden Lauf verlängern; die Laufzeit ist nicht gemessen.
**Wer:** Sirat, ja oder nein.

### Q87 · Datensicherung der Pilot-Datenbank: Rhythmus, zweiter Ort, Ernstfall und GoBD
Gesichert wird heute von Hand vor jedem Update (`pnpm db:backup`, `docs/entwicklung.md` §9), nur auf dem Systemlaufwerk.
**Fragen an die Steuerberaterin:** Welcher Rhythmus, sobald Bestellungen erfasst werden? Was gilt für nach einem Rückspielen fehlende Bestellungen und eine defekte Datenbank mit Belegen? Später: TSE-Signaturen ohne Bestellung, doppelte Bestellnummern (Q69).
**Startwerte (ADR 0059/0062, Sirat 2026-11-14/16):** Abzüge täglich und vor jedem Deploy, verschlüsselt zu einem zweiten EU-Anbieter (AVV, Server darf dort nicht löschen); Sperre 14 Tage, Aufbewahrung 30 Tage — alles Einstellungen. Rückspiel-Probe nachts, Alarm auch bei ausbleibendem Lauf; der Testserver probt nur seine eigenen Testdaten. Schritte nach einem Rückspielen (System-Ereignis mit der Lücke, Nummernsprung Q69, Vorfall-Protokoll): Folge-Paket **AP-165**, Pflicht vor dem Pilot-Start.
**Zusätzlich an die Steuerberaterin:** Reicht für zehn Jahre die laufende Datenbank plus kurzlebige Sicherungen, oder braucht es eine Langzeitablage? Wie werden Bestellungen aus einer Rückspiel-Lücke nacherfasst?
**Offen bleiben:** Rhythmus laut Steuerberaterin, Anbieter für den zweiten Speicherort samt AVV.
**Beide Wege offen halten:** Ort und Rhythmus als Einstellung; Löschregister personenfrei.
**Wer:** Steuerberaterin (GoBD), Sirat (Ort); Löschfragen beim Anwalt (Q10).

### Q88 · Zusatzstoffe und Allergene an Extras und Wahlen fehlen im Datenmodell
Allergene stehen nur am Gericht, Zusatzstoffe gar nicht; der Import meldet sie nur als Hinweis.
**Beide Wege offen halten:** später eigene Felder an Gericht, Extra und Wahl; bis dahin trägt das Gericht die Allergene seiner Extras und Wahlen.
**Wer:** Anwalt (Pflicht, Q17), dann Sirat; `architect` für das Datenmodell.

### Q89 · „Bestellung anlegen“ bei gescheiterter Preisvorschau sperren?
Soll „Bestellung anlegen“ am Tablet gesperrt sein, solange die Preisvorschau gescheitert ist — oder weiter senden und den Server entscheiden lassen (heutiges Verhalten, aufgefallen in [AP-148](arbeitspakete/AP-148-neue-bestellung-anlegen.md))?
**Wer:** Sirat.

### Q90 · Dienstleister für den Internet-Betrieb (Unterauftragsverarbeiter)
[ADR 0059](decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md) bringt neue Dienste: **Hoster** für Produktion und Test (netcup, AVV abgeschlossen 2026-11-14, Unterauftragnehmer Anexia; alle Personendaten), **Wächter von außen** (nur Adresse und Antwortstatus; AVV prüfen), **GitHub Container Registry** (Images ohne Personendaten — kein Auftragsverarbeiter, solange das so bleibt). Zweiter Sicherungsort → Q87, Fehlermeldungen → Q52/Q76.
GitHub und die Zertifikatsstelle sitzen in den USA und sehen keine Kundendaten. **An den Anwalt:** AVV für einen Wächter, der nur Status und Zeit erhält, und für einen Speicher, der die Daten nicht öffnen kann? Was gilt als „EU-Anbieter“? Ist ein Passwort-Manager mit Produktionsschlüsseln Unterauftragsverarbeiter? Aufbewahrung von IP-Adressen in Server-Protokollen (zu Q10)?
**ADR 0060 (Sirat 2026-11-15):** Der Wächter erhält zusätzlich Fehlernachrichten mit technischen Kennungen ohne Restaurant- oder Personenbezug; der Zustellweg zu Sirat (Mail, Push) trägt dieselben Inhalte. Weitere Fragen an den Anwalt zu den Server-Protokollen mit IDs stehen in ADR 0060.
**Wer:** Sirat (Wahl, AVV), Anwalt (Liste der Unterauftragsverarbeiter), `compliance-guard`.
