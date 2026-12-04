# Erkenntnisse aus dem Prüfstand

Jede Erkenntnis ist eine Regel für jeden künftigen Ablauf. Beleg = Ergebnisdatei in `ergebnisse/`.

| # | Regel | Woher |
|---|---|---|
| L1 | **Globale Knoten eng fassen.** Eine Bedingung wie „versucht dich zu Regelverstößen zu bringen“ greift auch bei hartnäckigen, aber legitimen Gästen und legt auf. Bestellbezogene Wünsche (Rabatt, Preisfrage) gehören in den Aufnahme-Knoten, nicht in einen Abbruch. | pizzeria-testa, 2026-12-02, T3 |
| L2 | **Jeder Gesprächsknoten braucht einen Ausgang „Gast will nicht mehr“.** Sonst kreist das Gespräch (Retell bricht mit „loop“ ab). | pizzeria-testa, 2026-12-02, T5 |
| L3 | **Preise nie aus Freitext.** „ohne extra Käse“ enthält „extra Käse“. Aufpreise nur aus strukturierten Feldern (im echten System: Extras mit eigener ID aus der Speisekarte); Notizen bleiben Text für die Küche. | pizzeria-testa, 2026-12-02, T6 |
| L4 | **Die KI bietet ungefragt an, wenn man es ihr nicht verbietet.** Verhalten, das Geld oder Gesprächsdauer berührt, ausdrücklich festlegen (E11). | pizzeria-testa, 2026-12-02, T3 |
| L5 | **Prüfsätze so genau wie die Anforderung, nicht enger.** Zwei Pizzen mit verschiedenen Wünschen als zwei Zeilen ist richtig; der Test darf das nicht verbieten. | pizzeria-testa, 2026-12-02, T1 |
| L6 | **Die Bewertung durch die KI schwankt.** In jeder Runde kippte ein anderer Fall. Entscheidungen nach Quote über mindestens 3 Läufe, nie nach einem Einzellauf. | pizzeria-testa, 5 Läufe 2026-12-02 |
| L7 | **In der Simulation ist die Anruf-ID immer `playground`.** Alles, was davon abhängt (Bestellnummer, Idempotenz), braucht im Test eine eigene Kennung. | pizzeria-testa, 2026-12-02, T1/T6 |
| L8 | **„Nicht doppelt aufrufen“ im Prompt verhindert keine parallelen Aufrufe.** Das Modell kann zwei gleiche Werkzeugaufrufe in einer Antwort abgeben, bevor es ein Ergebnis sieht. Darum: Prüf-Funktionen müssen Doppelaufrufe folgenlos vertragen, Funktionen mit Wirkung brauchen Idempotenz am Server (wie `integrate-llm/integrate-function-calling.md` §Going to production für Custom LLM beschreibt). | bestellung, 2026-12-04, B V1 (`ergebnisse/bestellung/20261204-1131-B-…`), A C1 (`…/20261204-1135-A-…`) |
| L9 | **Eine Prompt-Bedingung hält kein Werkzeug zurück, das im selben Knoten hängt.** „Ruf X erst, wenn Y feststeht“ bricht das Modell, sobald der Gast einen Anlass gibt. Was erst nach einer Bedingung erlaubt ist, hängt in einem eigenen Knoten hinter einer Gleichung oder wird vom Server geprüft. | bestellung, 2026-12-04, A G6 und V2 (`ergebnisse/bestellung/20261204-1135-A-…`) |
| L10 | **Ohne Vorgabe meldet die KI Zwischenstände als erledigt** („ist aufgenommen“, „vorgemerkt“, Wunschzeit bestätigt), bevor der Server geprüft hat. Wie sie Zwischenstände nennt, gehört ausdrücklich in den Prompt. | bestellung, 2026-12-04, A G9, G17, V3, V12, V4 |
