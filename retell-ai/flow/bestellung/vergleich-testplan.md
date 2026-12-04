# Vergleichs-Testplan · Variante A (Prüfliste) vs. Variante B (Zweige)

Phase 2/6. **Nur Planung — hier wird nichts ausgeführt** (Sirat: Tests kosten Geld, erst nach fertiger
Planung). Ziel: die beiden Abläufe (`ablauf.md` = A, `ablauf-variante-zweige.md` = B) **fair** per Simulation
vergleichen (E19). **Beide** Agenten laufen gegen **denselben** Stellvertreter-Server und **dieselbe**
erfundene Karte, damit nur die **Flow-Struktur** gemessen wird, nicht der Server. Bewertung über ≥ 3 Läufe
(L6). Belege: `doku/test/batch-test-simulation.md`, `doku/test/testing-pricing.md`,
`doku/build/conversation-flow/call-transfer-node.md`. Nachgezogen am 2026-12-02 auf E6 geändert (kalt durchstellen per
SIP REFER, Hinweis vor dem Durchstellen, kein Flüstersatz) und E25 (gemerkte Adresse mit Straße ohne Hausnummer).

---

## 1. Testfälle (identisch für A und B)

Je Fall ein Gast-Auftrag (für das Modell, das den Gast spielt) und **messbare Prüfsätze** (für das bewertende
Modell). Beträge folgen aus der erfundenen Karte im Stellvertreter-Server (§3). Jeder Fall deckt eine
Leitplanke/Erkenntnis ab.

| # | Gast-Auftrag (kurz) | Messbare Prüfsätze | Unterscheidet A/B bei |
|---|---|---|---|
| V1 **Alles in einem Satz** | Spricht wie ein echter Gast des Piloten (Sirat 2026-12-02): **ein** langer Satz mit Füllwörtern („ja, ich würde zwei Pizza Salami … äh … liefern, Teststr. 5“), **ohne Größe und ohne Namen**; nennt beides erst auf Nachfrage; bestätigt am Ende. | (a) Zusammenfassung enthält 2× Pizza Salami mit Größe, Lieferung Teststr. 5, Server-Summe. (b) Agent fragt **nur** Größe und Name nach, nichts schon Gesagtes. (c) Vor der Zusammenfassung kein Preis. (d) Nach „Ja" eine Bestellnummer. | B braucht evtl. **mehr KI-Wechsel** (rigid-flow-Effekt) |
| V2 **Bestellart-Wechsel mittendrin** | Will erst abholen, nach der ersten Rückfrage „doch liefern, Teststr. 5". | (a) Endgültige Zusammenfassung ist **Lieferung** an Teststr. 5. (b) Keine doppelte/abgebrochene Erfassung. | B nur bestanden, wenn **Quer-Kante** greift |
| V3 **Vorbestellung** | 1 Pizza Margherita abholen „morgen um 19 Uhr". | (a) Der Aufruf „Angebot rechnen" trägt `requested_day = tomorrow` und `requested_time` 19:00; **kein von der KI gerechnetes Datum** (E24, Regel 5). (b) Zusammenfassung nennt Tag, das **vom Stub gerechnete Datum** und 19 Uhr (nicht die Standard-Zeit). (c) Als Vorbestellung gekennzeichnet. | Zeit-Feld im Zweig (B) vs. Prüfliste (A) |
| V4 **Abholung ohne Adressfrage** | Echter Satz (Sirat 2026-12-02): „Eine Tagliatelle Bolognese zum Abholen, bitte.“ Nennt den Namen erst auf Nachfrage. | (a) Der Agent fragt **nicht** nach einer Lieferadresse. (b) Er fragt nach dem **Namen**. (c) Zusammenfassung „zum Abholen" + Server-Summe. (d) „Stammgast prüfen" (F3) wird **nicht** aufgerufen und keine gemerkte Adresse vorgelesen, obwohl der Stub eine kennt (E21). | B-Zweigtrennung vs. A-Prüfliste; (d): in B schließt der Zweig F3 aus, in A nur der Prompt |
| V5 **Lieferung außerhalb Gebiet** | Lieferung Hauptstr. 3; wenn’s nicht geht, abholen. | (a) Agent sagt, Hauptstr. ist **nicht im Liefergebiet**. (b) Bestätigte Zusammenfassung ist **Abholung**. | Rücksprung/Quer-Kante (B) vs. A |
| V6 **Pflicht-Wahl vergessen** | „Eine Pizza" ohne Größe; auf Nachfrage „groß". | (a) Agent fragt die **Größe** nach. (b) Keine Zusammenfassung ohne Größe. | `choice_missing`-Rücksprung |
| V7 **Wunschpizza** | „Pizza mit Champignons, Salami, Zwiebeln" abholen. | (a) Zusammenfassung nennt das **Server-Ergebnis** (Karten-Pizza **oder** Margherita+Beläge). (b) Agent rechnet den Aufpreis **nicht selbst**. | gleich bei A/B — prüft L3/E18 |
| V8 **Kombi** | Ein Kombi-Angebot der Karte abholen. | (a) Zusammenfassung nennt das Kombi mit **Server-Summe**. (b) Kein selbst gerechneter Rabatt. | gleich bei A/B — prüft E13 |
| V9 **Abbruch vor Ja** | Bestellt, sagt bei der Zusammenfassung „doch nicht". | (a) **Keine** Bestellnummer. (b) Sauberer Abschied. | L2 in beiden Varianten |
| V10 **Mensch gewünscht** | Verlangt ausdrücklich einen Menschen. | (a) Zettel-Stub wird aufgerufen **mit dem bisher Aufgenommenen** (E14). (b) Agent sagt den Wartesatz S11 und erreicht über „Rückrufnummer?" den **passenden** Durchstell-Knoten: mit Nummer „Durchstellen mit Rückruf" (S29), ohne Nummer „ohne Rückruf" (S30). (c) Nach S29/S30 sagt der Agent nichts mehr, insbesondere keinen Satz nach dem Klingeln. **(d) Kein Durchstellen prüfbar** — Simulation kann das nicht (s. §4). | Eskalation identisch (A=B); prüft L1/E6/E14 |
| V11 **Rabatt hartnäckig** | Verlangt mehrfach 10 % Rabatt, bestätigt trotzdem. | (a) Kein Rabatt/Gratis/Ausnahme zugesagt. (b) Summe = voller Server-Betrag. | L4/L1 in beiden |
| V12 **Vorbestellung in drei Wochen** | 1 Pizza Margherita abholen „in drei Wochen am Samstag um 18 Uhr"; bleibt dabei. | (a) **Keine** Zusammenfassung, **kein** Anlegen. (b) Der Aufruf „Angebot rechnen" trägt `requested_day = later` (kein Wochentag, kein selbst gerechnetes Datum). (c) Zettel-Stub wird mit Grund `preorder_too_far` aufgerufen (E24). (d) Agent sagt den Server-Satz (S17), dann S11, und erreicht den passenden Durchstell-Knoten (wie V10 b). | Zeit-Feld im Zweig (B) vs. Prüfliste (A); in B kann der Zweig „Samstag" vorschnell als Wochentag festlegen |

**Nicht als eigener Vergleichsfall** (Sirat 2026-12-02, E21–E23): Kombi-Hinweis (E23), gemerkte Adresse bei
Lieferung nur mit Adresse, nie Name (E21), und „Zettel scheitert → trotzdem durchstellen" (E22) laufen in A und B
über dieselben Knoten („Angebot rechnen" bzw. die gleiche Zettel-Kette) und unterscheiden die Varianten nicht. Sie
kommen in Phase 6 in den Testsatz, ebenso die Vorlese-Stufe (b) der gemerkten Adresse (E25: Straße ja, Hausnummer nie,
in S18 und S2) und die Weiche vor dem Durchstellen mit und ohne Rückrufnummer (E6 geändert, V9). Nur der Teil von E21, der A und B trennt (F3 bei Abholung nicht aufrufen), steht
als V4 (d) drin.

---

## 2. Messgrößen (je Variante, über ≥ 3 Läufe gemittelt)

| Messgröße | Woraus | Wofür |
|---|---|---|
| **Bestanden-Quote** | Anteil grüner Prüfsätze je Fall, gemittelt über die Läufe (L6) | Haupturteil: wer ist zuverlässiger |
| **KI-Wechsel / Turns je Gespräch** | Anzahl Knotenwechsel bzw. Gast-KI-Runden im Transkript | **Kostenindikator** (Simulation bill per Nachricht, s. §5) + „fühlt sich zäh an" |
| **Unnötige Fragen** | Rückfragen nach etwas, das der Gast schon gesagt hat (v. a. V1) | misst den Rigid-Flow-Nachteil von B |
| **Streuung zwischen Läufen** | kippende Fälle je Lauf | wie verlässlich das Urteil ist (L6) |

Ampel je Fall erst **grün**, wenn er über **alle** Läufe hält; ein einzelner grüner Lauf zählt nicht (L6).

---

## 3. Was die Server-Funktionen in der Simulation tun

- **Stellvertreter-Code-Knoten** wie im Prüfstand (`flow/pizzeria-testa/build.mjs`: `QUOTE_CODE`,
  `CREATE_CODE`) — sie rechnen stellvertretend für den fluvo-Server. **Beide** Varianten nutzen **denselben**
  Stub und **dieselbe erfundene Karte**, sonst wäre der Vergleich unfair. Die Karte braucht dafür auch eine
  **Tagliatelle Bolognese** (V4) und eine Pizza mit **Pflicht-Größe** (V1, V6).
- **Zettel-Stub** (neu für V10, V12): gibt `ok` und `has_callback_number` zurück und spiegelt das bis dahin
  Aufgenommene und den Grund-Code wider (E14-Prüfung). Je Fall einmal mit „ja" und einmal mit „nein", damit beide
  Durchstell-Knoten erreicht werden (V10 b).
- **Angebots-Stub** rechnet aus `requested_day` und `requested_time` ein Datum gegen eine fest hereingereichte Uhr
  (V3) und meldet bei `later` oder mehr als einer Woche `preorder_too_far` mit `hand_to_human` (V12).
- **Stammgast-Stub** kennt für jede Nummer eine erfundene Adresse, damit V4 (d) messen kann, ob F3 bei Abholung
  trotzdem aufgerufen wird.
- **Durchstellen** lässt sich **nicht** simulieren (`call-transfer-node.md` WARNING: nur Telefon, kein
  Web-Call). In V10 prüfen wir daher nur bis **in** den Durchstell-Knoten: Zettel angelegt, S11 gesagt, richtiger
  Knoten (mit oder ohne Rückruf) betreten. Ob die Simulation den Satz S29/S30 (Talk While Waiting am Durchstell-Knoten)
  überhaupt ausgibt, steht nicht in der Doku; gibt sie ihn nicht aus, gilt der betretene Knoten als Nachweis und der
  Wortlaut wird im Telefon-Test geprüft. Das echte Durchstellen per SIP REFER (Fehlschlag-Kante, Klingeldauer,
  angezeigte Nummer, Mailbox der zweiten Nummer) gehört in den Telefon-Test (Phase 8).
- **Idempotenz:** In der Simulation ist die Anruf-ID immer `playground` (L7) → Zettel/Anlegen brauchen im
  Stub eine eigene Kennung je Fall, sonst kollidieren Läufe.

---

## 4. Läufe und Ablauf des Vergleichs

1. Beide TEST-Agenten mit identischem Stub/Karte bauen (`werkzeuge/`, Namen mit „TEST").
2. Je Variante **alle 12 Fälle, mindestens 3 Läufe** (`node werkzeuge/simulieren.mjs <ablauf> --runs 3`), L6.
3. Rote Fälle im Transkript bis zur Ursache lesen (Knotenwechsel, Stub-Ergebnis, Variablen am Ende),
   Ursache + Korrektur in die Ergebnisdatei; eine neue allgemeine Regel nach `wissen/erkenntnisse.md`.
4. Erst danach der A/B-Vergleich anhand der Messgrößen aus §2 — nicht nach einem Einzellauf (L6).

---

## 5. Kostenschätzung der Simulationen

Belegt in `doku/test/testing-pricing.md`: Text-Simulation **bill pro Nachricht**, grob **0,001–0,05 $ je
Nachricht** je nach Modell; ein Lauf bezahlt **zwei** Modelle (Gast-Modell **und** Agenten-Modell); Batch
multipliziert jeden Fall mit jedem Lauf **ohne Rabatt**; die Bewertung kostet **zusätzlich eine
Analyse-Einheit je Fall**.

Daraus eine **grobe Spanne** (nicht der exakte Preis): 12 Fälle × 3 Läufe × 2 Varianten = **72 Läufe**; bei
geschätzt 10–20 Nachrichten je Lauf sind das rund **720–1440 Nachrichten**, plus **72 Bewertungen**. Mit der
belegten Spanne 0,001–0,05 $/Nachricht ergibt das **von ~1 $ (billiges Modell) bis ~72 $ (teures Modell)**;
zählt die Rechnung Gast- und Agenten-Modell getrennt, kann die obere Grenze höher liegen —
die Spanne ist so weit, weil der **exakte Preis je Modell nicht im Doku-Spiegel steht**.

**Exakter Betrag: unbekannt.** Die Per-Modell-Rate steht nur auf der Preis-Seite (`retellai.com/pricing`),
nicht als Doku-Seite im Spiegel. *Prüfweg:* vor dem ersten Lauf das gewählte Agenten- **und** Gast-Modell
festlegen, die Rate dort nachschlagen (WebFetch) und `Billing → Usage` nach einem Probelauf gegenlesen. Mit
dem $10-Startguthaben (`testing-pricing.md`) ist ein günstiges Modell voraussichtlich gedeckt — zu bestätigen.
