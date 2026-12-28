# Gesprächsinventar · wie Gäste beim Piloten bestellen

Erster Entwurf des `retell-architekt`, Phase 1 (PHASEN.md). **Nur Belegtes.** Jede Zeile hat eine
Fundstelle; was nicht belegt ist, steht als `Frage an Sirat`. Keine Namen, Preise oder Geschäftszahlen
des Piloten — nur Größenordnungen.

Belegquellen (Kürzel): **FA-xx** = `docs/konzept/anwendungsfaelle/FA-xx-*.md` · **Schema** =
`packages/schemas/src/create-order.ts` / `order-time.ts` / `delivery-address.ts` · **Qxx** =
`docs/open-questions.md` · **Zielbild** = `retell-ai/PHASEN.md` (Phase 0, Sirat 2026-12-02) · **E/L** =
`wissen/entscheidungen.md` / `erkenntnisse.md` · **BB** = Business Brain (nur gelesen, Zahlen bleiben dort).

Rahmen laut Zielbild: Die KI nimmt **Abholung, Lieferung und Vorbestellung für später am selben Tag**
vollständig auf, liest die Server-Summe vor, legt erst nach ausdrücklichem Ja an (E7). **Alles andere wird
ein Rückruf-Wunsch.** Ziel ~85 % ohne Mensch (BB `Entlastungs-MVP`, A11b [Validated]).

## 1. Anrufarten

| Anruf | Wie oft (nur wenn belegt) | Was die KI tut | Beleg |
|---|---|---|---|
| Bestellung zum **Abholen** | unbekannt (Anteil nicht festgehalten) | selbst: aufnehmen, Summe + Abholzeit vorlesen, anlegen | FA-01 3a; Zielbild |
| Bestellung zur **Lieferung** | unbekannt | selbst: aufnehmen, Adresse/Zone prüfen lassen, Summe + Lieferzeit, anlegen | FA-01 Normalablauf; FA-17 |
| **Vorbestellung** auf eine Wunschzeit | unbekannt | selbst: wie oben, Kennzeichnung „Vorbestellung" + Wunschzeit; nur bei Betrieb zur Wunschzeit | FA-01 3b; Schema `requested_time` |
| Frage nach der **Lieferzeit** | die meisten Anrufer fragen danach | selbst: die je Zone eingestellte Zeit ungefähr nennen („ca. X Min"), nie selbst rechnen | FA-17 Ist-Ablauf; FA-01 Schritt 10 |
| **Bekannter Ort statt Adresse** („Firma Soundso", „am See wie immer") | beim Piloten oft (Mitschrift Runde 51) | selbst, **nur bei Treffer in der Liste** — kein Raten; Zone aus dem Eintrag | FA-24 Ist-Ablauf |
| **Stammkunde** (Rufnummer bekannt) | unbekannt | selbst: gemerkte **Adresse vorlesen** (nie den Namen, Sirat 2026-12-01/AP-194) | FA-02; FA-24 S; AP-194 |
| **Status / „Wo bleibt mein Essen?"** | unbekannt | Rückruf-Wunsch (Status ist V2) | FA-03 Grund 6; Zielbild |
| **Änderung / Storno** einer schon angelegten Bestellung | unbekannt | Rückruf-Wunsch (muss mit Küche geklärt werden) | FA-03 Grund 2 |
| **Beschwerde** | unbekannt | Rückruf-Wunsch | FA-03 Grund 3 |
| **Rabatt / Sonderpreis** | unbekannt | Rückruf-Wunsch — keine Funktion dafür (L4, E11) | FA-03 Grund 1; FA-01 10b |
| **Allergen-Frage** | unbekannt | aus der Karte beantworten; bei Spuren/schwerer Allergie oder ohne Eintrag Rückruf-Wunsch; nie zusagen | FA-01 „Darf nicht"; FA-03 Grund 13 |
| **Ausnahme** Liefergebiet / Mindestbestellwert | unbekannt | Rückruf-Wunsch — die KI entscheidet keine Ausnahme (Schema erlaubt das nur `staff`) | FA-01 7a/9a; Schema `waive_minimum_order` |
| Anrufer spricht **nur Englisch** | unbekannt | selbst auf Englisch (in Phase 6 abzunehmen) | FA-01 2b/T32 |
| Anrufer spricht **weder DE noch EN** | unbekannt | nach dem zweiten Missverständnis Rückruf-Wunsch | FA-01 2b/T33 |
| **Spaßanruf / Schweigen / Abbruch** vor dem Ja | unbekannt | Gespräch sauber beenden, kein Datensatz; jeder Knoten braucht Ausgang „will nicht mehr" | L2; Skill `konzept-gespraechsdesign` §6 |

> **Frage an Sirat:** Welche dieser Anrufe macht beim Piloten den Großteil aus, und kommt etwas vor, das
> hier fehlt (z. B. Tisch-Reservierung, Catering)? Das ist das Tor von Phase 1.

## 2. Pflichtangaben je Bestellart

Abgeleitet aus dem Schema (`CreateOrderInputSchema`). **Erfragt die KI** = muss im Gespräch vorliegen,
bevor zusammengefasst wird. **Server ergänzt** = kommt nicht vom Modell. **Nie erfragen** =
Datensparsamkeit / liest der Server aus dem signierten `call`-Objekt (`flow/bestellung/funktionen.md` §1).

| Angabe | Abholung | Lieferung | Vorbestellung | Wer | Beleg |
|---|---|---|---|---|---|
| Bestellart (pickup/delivery) | ✓ | ✓ | ✓ | KI erfragt (oder leitet sie aus der Adresse ab) | FA-01 Schritt 3; Schema `order_type` |
| Mind. 1 Artikel mit Menge | ✓ | ✓ | ✓ | KI erfragt | Schema `items` (min 1), `quantity` |
| Pflicht-Wahl je Gericht (Pizzagröße, Getränk 0,3/0,5, Dressing oder „ohne Dressing“) | wenn vorhanden | wenn vorhanden | wenn vorhanden | KI erfragt, was die Speisekarten-Funktion als Pflicht meldet; Server lehnt fehlende Wahl ab (`choice_missing`) und nennt sie | Schema `choice_ids` (ADR 0055); Sirat 2026-12-02 (E17) |
| Extras / „ohne" | optional | optional | optional | KI erfragt; **Aufpreis rechnet der Server** | Schema `option_ids`/`removed_ingredient_ids`; FA-01 Schritt 5; L3 |
| Name | ✓ | ✓ | ✓ | KI erfragt **immer** | FA-01 Schritt 8; Schema `contact_name` (optional) |
| Rufnummer | nur wenn nicht übermittelt | nur wenn nicht übermittelt | nur wenn nicht übermittelt | Server liest sie aus dem Anruf (`call`); sonst KI erfragt | FA-01 8a; Grundlagen §Anruf-Ablauf; Q1 |
| Lieferadresse (Straße, Hausnr., PLZ) | — | ✓ | ✓ (bei Lieferung) | KI erfragt; **Zone bestimmt der Server** | Schema `delivery_address`; FA-17; FA-01 „Darf nicht" (Ortsteil nie raten) |
| Ortsteil / Stockwerk | — | optional | optional | KI erfragt wenn genannt (eigene Felder, nicht Notiz) | Schema `city_district`/`floor`; FA-01 T25 |
| Wunschzeit | — | — | ✓ | KI erfragt; schließt die Dauer aus | Schema `requested_time` (+ `refineOneTime`) |
| Zahlungsmöglichkeit angesagt | ✓ | ✓ | ✓ | KI liest aus Stammdatum vor (keine Zahlart je Bestellung) | FA-01 Schritt 10; ADR 0008 |
| Notiz (freier Wunsch an Küche/Fahrer) | optional | optional | optional | KI nimmt auf, liest vor; **keine kostenpflichtigen Wünsche** | Schema `note`; FA-01 Schritt 5; L3 |
| Idempotenz-Schlüssel | ✓ | ✓ | ✓ | Server aus der Angebotsnummer (`quote:<id>`, ADR 0070), nie aus der Anruf-ID | FA-01 13a; L7 |
| Summe, Liefergebühr, Mindestbestellwert | — | — | — | **nur Server**, KI liest vor, rechnet nie | Regel 5; FA-01 „Darf nicht"; Schema (`manual_total_cents` nur `staff`) |

**Nie vom Modell / nie erfragen:** Anrufernummer, Anruf-ID und Restaurant (aus dem signierten `call`-Objekt),
Summe/Gebühr/Zone (Server). Bei einem **gemerkten Kunden** liest die KI nur die **Adresse** vor, **nie den
Namen** (Sirat 2026-12-01, AP-194). Allergien/Gesundheitsdaten erfragt die KI **nie von sich aus** (FA-01).

Name: FA-01 Schritt 8 „KI fragt **immer** nach dem Namen" ist entschieden (Sirat 2026-09-21) und gilt. Kein
Widerspruch zu AP-194: Dort geht es nur darum, dass die KI bei einem gemerkten Kunden den gespeicherten Namen
nicht vorliest.

## 3. Sonderfälle und Ausnahmen (aus den Quellen)

| Fall | Verhalten | Beleg |
|---|---|---|
| Artikel momentan aus | KI sagt es, fragt nach Alternative | FA-01 5a/T13 |
| Adresse außerhalb Liefergebiet | KI bietet Abholung an; Ausnahme-Wunsch → Rückruf-Wunsch | FA-01 7a; FA-17 |
| Adresse nicht auflösbar | einmal nachfragen, Kandidaten nennen (kein Raten); sonst Rückruf-Wunsch | FA-01 7b; FA-24 U |
| Unter Mindestbestellwert | KI nennt MBW (Warenwert ohne Gebühr), fragt nach Ergänzung; Ausnahme → Rückruf-Wunsch | FA-01 9a; FA-17 |
| Annahmestopp „keine Lieferung" | Abholung läuft weiter, Lieferung abgesagt + ggf. Vorbestellung | FA-23; FA-01 3c |
| Annahmestopp „gar nichts" | absagen, nur Vorbestellung (bei Betrieb zur Wunschzeit) | FA-23 |
| Außerhalb der Öffnungszeit / Mittagspause | KI geht **nicht** ran, auch nicht für Vorbestellungen; Pause = „geschlossen" | Q15; FA-18; E5 (Sirat 2026-12-02) |
| Änderung **während** des Gesprächs (vor dem Ja) | normaler Verlauf, neu abgleichen, neue Summe — keine Eskalation | FA-01 10a |
| Mehrere gleiche Artikel mit verschiedenen Wünschen | getrennte Zeilen (so braucht es die Küche) | E12; L5; FA-01 T22 |
| Varianten/Extras | Pflicht-Wahl + Extras als bepreiste Optionen; Server rechnet | FA-01 T22/T24; Schema |
| Kombis / Angebote | KI nimmt Kombis auf (E13): holt sie per Funktion aus dem System, rechnet nie; passt etwas nicht → nachfragen oder Rückruf-Wunsch. **Heute erlaubt das Schema Kombi-Wahl nur `staff`** → Kern-Änderung nötig | E13; Schema `combo_not_allowed` |
| Wunschzeit (Vorbestellung) | KI nennt die **Wunschzeit** als Zusage, nicht die Zonen-Lieferzeit | FA-17; FA-01 3b |
| Großbestellung über Schwelle | sofort → Rückruf-Wunsch; als Vorbestellung mit Vorlauf → regulär | FA-01 9b |
| Übergabe an einen Menschen mitten in der Bestellung | Annahme zeigt sofort: „von der KI, nicht fertig“, mit dem bisher Aufgenommenen (Weg zu bestätigen) | E14 (Sirat 2026-12-02) |
| Anlegen scheitert nach dem Ja | ehrlich sagen, wie es steht, Zettel, durchstellen; Rückruf nur mit Zettel samt Nummer zusagen; idempotent, keine Doppelbestellung | FA-01 13a; L7 |


## 4. Typische Wortlaute (soweit belegt)

- Gäste nennen Gerichte **beim Namen** („eine Pizza Salami", „Pasta Bolognese"), oft mit Menge und
  Bestellart in einem Satz — Beleg: BB `Retell-Testanleitung` (Testanrufe A1–A5, mit der echten Karte des
  Piloten gebaut). Diese Sätze sind **Testeingaben**, kein gemessenes Gäste-Verhalten.
- **Echte Sätze vom Piloten (Sirat 2026-12-02):**
  - „Ja, ich würde eine Pizza, dies, dies, in so bestellen, in die Dings und in die Adresse.“ → Gast schüttet
    **alles in einem Satz** aus, mit Füllwörtern und Lücken (Größe, genaue Adresse, Name fehlen oft). Die KI
    muss das Gesagte behalten und **nur die Lücken** nachfragen.
  - „Eine Bolognese-Tagliatelle zum Abholen, bitte.“ → kurz: Gericht plus Bestellart, **kein Name**. Die KI
    fragt nur den Namen nach, nie eine Adresse.
  - Beides spricht eher für Variante A (Prüfliste); gemessen wird es in V1 und V4 des Vergleichs.
- Sonderwünsche als „ohne …" / „extra …" / „Hälfte scharf" — BB `Retell-Testanleitung` (B1–B5).
- **Wunschpizza aus Belägen** („eine Pizza mit Champignons, Salami und Zwiebeln") — beim Piloten auffällig häufig (Sirat 2026-12-02). Der Server ordnet zu: Pizza der Karte mit genau diesen Belägen, sonst Margherita plus Extras (E18).
- **Bekannte Orte** statt Adresse („Firma Soundso", „am See wie immer") — FA-24, aus der Mitschrift.
- Dialekt und Lärm sind als Risiko bekannt (A11), aber die Testanleitung nutzte allgemeine Dialekte
  (bayrisch/schwäbisch) — **nicht** den tatsächlichen Dialekt der Pilot-Region. → Lücke.
- Ob Gäste **nach Nummern von der Karte** bestellen, ist nicht belegt (die Pilot-Karte in der
  Testanleitung trägt keine Nummern). → Lücke.

> **Frage an Sirat:** Können Sie 5–10 echte Sätze aufschreiben, wie Ihre Gäste bestellen — mit Dialekt,
> typischen Abkürzungen und (falls vorhanden) Karten-Nummern? Davon hängt ab, ob der Testsatz (Phase 6)
> und die Hörhilfe-Wörter (Phase 7) zu echten Anrufen passen und das Phase-1-Tor hält.

## 5. Offene Lücken (nur Sirat/Pilot weiß das)

- **Kombis am Telefon:** KI nimmt sie auf (E13); Kern-Änderung nötig.
- **Außerhalb der Öffnungszeit:** KI geht nicht ran (E5).
- **Eskalationsweg (Q4):** Das Zielbild sagt „Rückruf-Wunsch". Ob zusätzlich live weitergeleitet wird
  (Variante B) und wer das Ticket sieht, ist noch offen — gehört zu AP-194/FA-03.
- **Fahrer-Hinweis:** wird nicht vorgelesen, steht in der Notiz (E15).
- **Ortsvorwahl (Q93):** Server ergänzt die Vorwahl und sucht beide Schreibweisen (E16).

## Widersprüche zwischen Quellen

Gefunden und aufgelöst (2026-12-02): Das Zielbild aus Phase 0 war in zwei Punkten enger formuliert als die
entschiedenen Anwendungsfälle — Vorbestellung „nur am selben Tag" (FA-01 3b: beliebig weit im Voraus, Sirat
2026-09-18) und Allergene „immer Rückruf" (FA-01: hinterlegte Allergene aus der Karte nennen, Spuren →
Weiterleitung). Das war eine Ungenauigkeit von Jarvis, keine neue Entscheidung; das Zielbild in PHASEN.md
folgt jetzt FA-01.
