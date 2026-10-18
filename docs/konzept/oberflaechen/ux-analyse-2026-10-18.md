# Usability- und UX-Analyse · Annahme (Übersicht + Bestellung von Hand)

Stand 2026-10-18 · Prototyp AP-038/AP-039 · durchgegangen im Browser bei Tablet quer (1280 × 800), Tablet hoch (800 × 1280) und Handy (390 × 844), Positionen gemessen. Fragen von Sirat: Wie liegen die Knöpfe? Kommt man auf dem Handy leicht wieder heraus? Zu viele oder zu wenige Schritte? Ist die Navigation überall klar?

## Kurzurteil

- **Tablet quer (Hauptfall): gut.** Haupthandlungen liegen unten rechts im Zettel (rechte Hand), große Tippziele, eine Bestellung braucht wenige Tipps. Schwachstelle: Es gibt keinen Weg zur Übersicht, ohne die Eingabe zu verwerfen.
- **Tablet hoch: gut.** Zwei Spalten, alles erreichbar.
- **Handy: noch nicht alltagstauglich.** Kopfbereich zu hoch, „Anlegen“ in Schritt 2 erst nach langem Scrollen, Rufnummer weit unten, Raus kommt man nur über „Abbrechen“ ganz unten.

## Messwerte

| Stelle | Tablet quer | Handy 390 |
|---|---|---|
| Kopf + Bestellart + Schritte, bevor die Suche beginnt | 150 px | **325 px (38 % des Bildschirms)** |
| Rufnummer-Feld | oben im Zettel, sofort sichtbar | **y = 1147 px (Schritt 1), 1759 px (Schritt 2)** — erst nach dem ganzen Artikel-/Formularteil |
| „Weiter“ | unten rechts im Zettel | feste Leiste unten ✓ |
| „Anlegen · Bon drucken“ (Schritt 2) | unten rechts im Zettel | **y = 2361 px**, nicht in der festen Leiste |
| „Abbrechen“ (einziger Weg raus) | neben der Haupthandlung | **ganz unten, y = 1751 / 2437 px** |
| Arbeitsfläche, wenn KI-Bestellung eintrifft | ausreichend | **255 px** zwischen Kopf und KI-Leiste + unterer Leiste; mit Tastatur praktisch nichts |
| Jetzt-Leiste der Übersicht | eine Zeile, 120 px | **270 px, bleibt beim Scrollen stehen (32 %)** |

## Schritte (Tipps ohne Tippen von Text)

| Ablauf | Tipps | Bewertung |
|---|---|---|
| Lieferung, gemerkter Kunde: Rufnummer → Vorschlag, je Artikel 1 Tipp, Weiter, Anlegen, Fertig | 3 + Artikel | sehr gut |
| Lieferung, neuer Kunde: + Straßenvorschlag, „Adresse merken?“ | 5 + Artikel, 4 Felder tippen | gut |
| Abholung | Weiter, Anlegen, Fertig (+ Name tippen) | gut, Schritt 2 fast leer |
| Mitnehmen | Weiter, Anlegen, Fertig | **Schritt 2 überflüssig** (nur freiwilliger Name und Zeit, beides vorbelegt) |
| Position ändern (Extra, Größe) | Zeile → Änderung → Fertig | gut |
| Lieferzeit in der Übersicht ändern | Uhrzeit → Zeit | sehr gut |

Zu viele Schritte gibt es nur bei Mitnehmen (und Abholung mit gemerktem Kunden); zu wenige nirgends — weiche Pflichtfelder fangen Lücken ab, ohne zu sperren.

## Befunde

### Hoch — vor dem Code-AP lösen

1. **Kein Weg zur Übersicht, ohne zu verwerfen (alle Geräte).** Raus geht nur „Abbrechen“ (verwirft) oder Anlegen. Wer mitten in der Eingabe nach einer anderen Bestellung schauen muss, hat keinen Weg. Dazu: Die Zurück-Geste bzw. Zurück-Taste des Geräts verlässt die Seite heute ohne Rückfrage — offene Eingaben gingen verloren.
   **Empfehlung:** Links im Kopf „← Übersicht“ (Eingaben bleiben als Reiter offen und sind in der Übersicht als „2 offene Eingaben“ sichtbar); die Zurück-Geste schließt zuerst ein offenes Blatt, dann führt sie zur Übersicht, nie still verwerfen.
2. **Handy: „Anlegen“ nicht erreichbar ohne langes Scrollen.** In Schritt 2 zeigt die feste untere Leiste nur „4 Artikel · 29,90 €“.
   **Empfehlung:** In Schritt 2 trägt die untere Leiste „Anlegen“ (mit Summe), genau wie „Weiter“ in Schritt 1.
3. **Handy: Rufnummer weit unten.** Sie steht im Zettel, der auf dem Handy unter der Artikelliste liegt — das widerspricht „Rufnummer zuerst“.
   **Empfehlung:** Auf dem Handy die Rufnummer als erstes Feld oben (über der Suche bzw. oben im Formular), Zettel bleibt darunter.
4. **Handy: Kopfbereich frisst den Bildschirm.** Logo, Entwurf-Reiter und „+ Neue Bestellung“ untereinander, darunter Bestellart und Schritte — 325 px bevor die Suche beginnt; mit KI-Leiste bleiben 255 px.
   **Empfehlung:** Auf dem Handy eine Kopfzeile: „← Übersicht · Lieferung ▾ (Entwurf wechseln/neu) · Schritt 1/2“. Bestellart-Wahl in ein Auswahlfeld oder nur am Anfang zeigen; Schritte-Reiter weglassen (die untere Leiste führt). KI-Leiste auf dem Handy einzeilig („Neue KI-Bestellung 0418 · Quittieren“).

### Mittel

5. **Übersicht auf dem Handy: Jetzt-Leiste zu groß und klebend** (270 px, ein Drittel). Dieselbe Bestellung steht zusätzlich in der Spalte „Quittieren“.
   **Empfehlung:** Auf dem Handy kompakt in einer Zeile (Uhrzeit · Nummer · Quittieren), klebt nur in dieser Form; die Bestellung in der Jetzt-Leiste nicht noch einmal in der Spalte zeigen (oder Spalte erst ab der zweiten).
6. **Start-Knöpfe sehen auf dem Handy aus wie Filter.** „Lieferung · Abholung · Mitnehmen“ verlieren unter 640 px ihr „+“ und gleichen dem Bestellart-Umschalter der Eingabeseite.
   **Empfehlung:** „+“ immer zeigen oder ein Knopf „+ Neue Bestellung“, der die Art fragt.
7. **Blätter schließen sich unterschiedlich.** Bestell-Details: „Schließen“ oben rechts; Positionsblatt: nur „Fertig“ unten, kein Schließen oben; Gesamtpreis: „Abbrechen“ unten. Auf dem Handy füllen die Blätter den Bildschirm, ein Schleier zum Danebentippen gibt es dort nicht.
   **Empfehlung:** Jedes Blatt hat oben rechts „Schließen“ (bzw. „Fertig“) und die Haupthandlung unten; die Zurück-Geste schließt das Blatt.
8. **Mitnehmen (und Abholung mit gemerktem Kunden): unnötiger zweiter Schritt.**
   **Empfehlung:** „Anlegen“ schon im Zettel von Schritt 1 anbieten, wenn nichts Nötiges fehlt; Schritt 2 bleibt für Änderungen erreichbar.

### Niedrig

9. **Zwei Umschalter-Reihen** (Bestellart, Schritte) auch auf dem Tablet — funktioniert, aber die Schritte doppeln „Weiter“. Auf dem Tablet so lassen, auf dem Handy weglassen (siehe 4).
10. **Kategorien brechen auf dem Handy in drei Reihen um.** Auf dem Handy als eine waagerecht wischbare Reihe oder kürzere Namen.
11. **„Abbrechen“ direkt neben der Haupthandlung** (Tablet quer). Ein Fehltipp wird durch die Rückfrage „Eingabe verwerfen?“ abgefangen — vertretbar.

## Was gut gelöst ist

- Ein Tipp nimmt einen Artikel auf; Suche nach Nummer zuerst; Tastatur bleibt offen.
- Weiche Pflichtfelder: nichts sperrt unnötig, der Hinweis-Bogen sagt, was fehlt.
- Haupthandlung immer an derselben Stelle (unten rechts im Zettel, unten im Blatt); auf dem Handy „Weiter“ in der festen Leiste.
- Zeitwahl, Summe zum Antippen, gemerkte Kunden: kurze Wege für häufige Ausnahmen.
- Rückfragen nur bei Verlust (Verwerfen, Annahmestopp), Bestätigung nach dem Anlegen mit „Neue Bestellung“.
- Große Tippziele (44/52/64 px), Zustände immer mit Wort.

## Vorschlag zum Vorgehen

Befunde 1–4 (Handy und Rückweg) als kleine Scheibe in AP-039 nachziehen, bevor es abgenommen wird; 5–8 danach in AP-038 (Übersicht, Blätter). 9–11 beim Code-AP mitnehmen.

## Umgesetzt (Sirat 2026-10-18: Punkte 1–4, in AP-039)

| Punkt | Umsetzung | Messung danach (Handy 390) |
|---|---|---|
| 1 Rückweg | Kopf beginnt mit „← Übersicht“ (alle Geräte). Offene Eingaben bleiben erhalten (diese Browser-Sitzung) — beim Knopf und bei der Zurück-Geste; die Übersicht zeigt „Offene Eingabe“ bzw. „2 offene Eingaben“ und führt mit einem Tipp zurück; „+ Lieferung“ usw. legt eine neue Eingabe neben die offenen. Die Zurück-Geste schließt zuerst ein offenes Blatt. | geprüft: Blatt zu per Zurück, dann Übersicht mit „Offene Eingabe“, zurück mit Inhalt |
| 2 Anlegen erreichbar | Untere Leiste in Schritt 2: „← Artikel“ und „Anlegen · Summe“ (gesperrt mit Grund, wenn etwas Hartes fehlt) | Anlegen immer sichtbar (vorher y = 2361) |
| 3 Rufnummer oben | Auf dem Handy steht die Rufnummer als erstes Feld unter der Bestellart, in beiden Schritten; auf dem Tablet bleibt sie oben im Zettel | y = 175 (vorher 1147 bzw. 1759) |
| 4 Kompakter Kopf | Eine Zeile: ← · offene Eingaben (wischbar) · +; Marke und Schritt-Reiter entfallen auf dem Handy (die untere Leiste führt); KI-Leiste ohne Name/Adresse und Balken | Kopf 68 px (vorher 185), Suche ab 243 (vorher 325); Arbeitsfläche bei KI-Bestellung 559 px (vorher 255) |

Geprüft: Kontrast, Tippziele ≥ 44 px und kein waagerechtes Scrollen bei 390 und 1280 px, hell und dunkel (Graphit); keine Konsolenfehler. Offen für AP-038: Punkte 5–8.
