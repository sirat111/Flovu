---
version: 1
slug: "annahme-bestellung-von-hand"
primary_target: "apps/web-staff — Route „Neue Bestellung von Hand“ (noch nicht gebaut)"
related_targets: ["apps/web-staff — Bestellübersicht der Annahme (noch nicht gebaut)", "apps/web-staff — Bon-Vorschau (noch nicht gebaut)"]
---

## Scope

**Operate**-Modus: Die Besucherin erledigt eine Aufgabe. Eine Mitarbeiterin der Annahme legt eine Bestellung von Hand an, am Telefon (Lieferung, Abholung) oder für einen Gast am Tresen (Mitnehmen), auf einem Android-Tablet um 11 Zoll quer (≈ 1280 × 800 CSS-px, Modell offen Q53) in der Chrome-PWA (ADR 0030, 2026-10-16). Das Handgerät um 6 Zoll (ab 360 px) bleibt als Dichte für kleine Bildschirme gültig, ist aber nicht mehr Standard der Annahme. Code-geführt (Operate ist bei Impeccable immer code-geführt, kein Bild-Comp). Fachliche Grundlage: FA-05, dazu FA-02, FA-12, FA-14, FA-17.

## Audience, job, constraints

- **Wer:** Annahme, oft Aushilfe ohne Schulung, Telefon am Ohr, eine Hand frei, Stoßgeschäft am Abend, Lärm. Das Tablet steht auf dem Tresen, sie hält es nicht; Abstand ca. 50–70 cm (ADR 0030, 2026-10-16).
- **Job:** Was der Kunde sagt, in der Reihenfolge erfassen, in der er es sagt; Summe und Zeit vorlesen; anlegen. Bon kommt sofort (Handannahme gilt als quittiert).
- **Was zuerst gelesen wird:** gewählte Bestellart, Treffer zur getippten Nummer, Summe vom Server, der nächste fehlende Schritt.
- **Wichtige Zustände:** leer, Karte lädt, Artikel momentan aus, Liefergebiet gefunden/außerhalb/prüft/offline/nicht eindeutig, Stammkunde erkannt, unter Mindestbestellwert, Annahmestopp aktiv, Vorbestellung, offline (Papier), vom Server abgelehnt, Fehler, angelegt.
- **Häufigkeit:** dutzende Male je Abend, in Spitzen mehrere in wenigen Minuten.
- **Feste Grenzen:** 48-px-Ziele, Annahme-Tablet 1280 × 800 quer als Hauptfall und 800 × 1280 hoch als möglich (ADR 0030, 2026-10-16), ab 360 px, WCAG 2.2 AA hell und dunkel, Beträge nur vom Server (sonst „ca."), Zeit nur aus Raster oder als Uhrzeit, „Adresse merken?" Pflicht bei Telefon, Name Pflicht bei Telefon, Ausnahmen ohne Begründung aber protokolliert.

## Welt-Herleitung (Impeccable, „Create the visual world")

**Mechanismus in einem Satz:** Der Server rechnet und prüft, die Annahme entscheidet. **Szene:** Tresen unter heller LED-Beleuchtung, Telefon am Ohr, das Tablet steht vor der Aushilfe (ADR 0030, 2026-10-16). **Kulturraum:** das kleine Liefer-Restaurant im DACH-Raum. **Rut (ausgeschlossen):** das Kassen-Kachelraster mit Kategorienreitern und Bon-Streifen rechts; sein vorhersagbares Gegenteil, die leere Chat-artige Eingabe.

Sieben Kandidaten aus der Welt der Zielgruppe (nicht aus ihren Werkzeugen), nach Resonanz geordnet, aus fünf Materialfamilien:

| Rang | Kandidat | Familie | warum er trägt | wie er aussieht |
|---|---|---|---|---|
| 1 | **Leuchttafel über dem Tresen** mit nummerierten Gerichten | Beschilderung | Personal und Gäste sprechen in Nummern; die Nummer ist die gemeinsame Sprache von Telefon, Tresen und Küche | heller Grund, große Ziffernfelder, ein Akzent |
| 2 | Hauswurf-Flyer mit nummerierter Karte | Druck | jede Wohnung hat ihn in der Schublade; Nummer und Preis nebeneinander | dichte Spalten, fette Nummern, zweifarbig |
| 3 | Pizzakarton, einfarbig auf Wellpappe gedruckt | Verpackung | das Ding, das beim Kunden ankommt | Kraftbraun, eine Druckfarbe, grobe Schrift |
| 4 | Emaille-Straßenschild und Hausnummer | Stadt | Liefern heißt: das richtige Schild finden | Kobaltblau, weiße Versalien, gerundete Ecken |
| 5 | Tarifzonen-Plan des Nahverkehrs | Stadtgrafik | Lieferzonen sind Zonen mit Preis und Zeit | Farbflächen je Zone, klare Linien |
| 6 | Gefliester Imbiss-Tresen | Ort | sauber, abwischbar, hell | weiße Fliesen, Fugenraster, Chrom |
| 7 | Durchschlag-Bestellblock | Werkzeug (nur ein Kandidat erlaubt) | heutiger Ablauf | liniertes Papier, Blau-Durchschlag |

**Würfel:** `impeccable concept-seed` wurde nicht ausgeführt (kein Download, keine Ausführung fremder Skripte); keine Katalog-Herausforderer. Bewertet auf Impeccables zwei Achsen:
- **Gewählt: Leuchttafel (1).** Identifikation hoch (jede Aushilfe kennt sie), Produktklarheit hoch (Nummer zuerst = schnellste Eingabe).
- **Konkurrenzfähig:** Tarifzonen-Plan (5) — stark für das Liefergebiet, aber nur für einen Teil der Aufgabe. Übernommene Disziplin: Zonen tragen ihre drei Werte immer zusammen in einer Zeile („Zone 2 · 30 Min · 2,50 € · 15,00 €").
- **Abgelehnt:** Pizzakarton (3) und Fliesen (6) liefern Material, keine Produktklarheit; Raster und Kraftbraun wären auf einem Arbeitsbildschirm Kostüm. Übernommene Disziplin vom Flyer (2): Nummer und Preis stehen auf derselben Zeile, bündig. Durchschlag-Block (7): Werkzeug-Kostüm, auf Operate verboten.
- **Standard-Ausgang (immer angeboten, nie empfohlen):** Material-3-Standard mit Kategorienreitern und Kachelraster.

## Direction contract

THESIS: Die Annahme ist eine Nummern-Strecke: Nummer tippen, Größe wählen, weiter; die Summe vom Server steht immer unten im Daumenfeld (Tablet: unten im Bestellzettel, der immer sichtbar bleibt (ADR 0030, 2026-10-16)). Verweigert das Kassen-Kachelraster mit Kategorienreitern und Bon-Streifen.
OWN-WORLD: petrolgetönter Tresen-Grund, Kachel-Weiß, unten ein festes Feld in Petrol-Tiefe; fluvo-Petrol nur als Füllung von Primärknopf und Nummernmarke im Korb. Atkinson Hyperlegible Next, Ziffern im Mono-Schnitt (Ausgangswert; je Stimmung darf eine eigene frei lizenzierte Schrift vorgeschlagen werden (ADR 0030, 2026-10-16)). 8-px-Ecken, flach, Zustände blau, ocker, rot, grün, violett, immer mit Wort und Symbol.
STORY: Die Aushilfe versteht, dass sie nur eingibt, was der Kunde sagt; geprüft und gerechnet wird für sie. Sie glaubt der Summe, weil sie vom Server kommt oder ehrlich „ca." heißt. Sie legt an.
FIRST VIEWPORT (Annahme-Tablet, Hauptfall (ADR 0030, 2026-10-16)): 1280 × 800 quer, Tablet-Lesestufe: Kopfleiste 64 px über die volle Breite mit Lieferung · Abholung · Mitnehmen, rechts Menü; Bänder falls aktiv; links Arbeitsbereich (≈ 776 px) mit Zwei-Segment „Artikel · Kunde und Zeit", Suchfeld 56 px oben mit Fokus und Zifferntastatur, Trefferzeilen 80 px mit Nummernmarke 64 × 56; rechts Bestellzettel 480 px: Warenkorb, Summenblock, unten Aktionsleiste „2 Artikel · 18,50 €" mit Primärknopf für den nächsten Schritt. Bei offener Tastatur (≈ halbe Höhe) bleiben Suchfeld, mindestens drei Treffer und die Aktionsleiste sichtbar.
FIRST VIEWPORT (Handgerät, kleine Bildschirme): 360 × 740: Kopfleiste 64 px mit Lieferung · Abholung · Mitnehmen; Bänder falls aktiv; Suchfeld 56 px, Fokus, Zifferntastatur; Trefferliste, Nummernmarke links; Aktionsleiste 72 px: „2 Artikel · 18,50 €", rechts Primärknopf mit nächstem Schritt.
FORM: Leuchttafel, Rang 1 von 7; seed: none (unavailable)
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Signatur-Geste: „Nummer tippen, Marke füllt sich"

Die eine Signatur, die die Welt auf dieser Arbeitsoberfläche beisteuern darf (Impeccable: Schrift, Palette, Dichte und **ein** signature move):

1. Neue Bestellung öffnet mit Fokus im Suchfeld und **Zifferntastatur**.
2. Die Aushilfe tippt, was der Kunde sagt: „23". Die Liste zeigt 23, 23a, 23b, dann 230 …, jede Zeile mit der **Nummernmarke** links (Petrol-Hauch, Ziffern Petrol-Tiefe, Mono, feste Breite).
3. Ein Tipp auf 23a öffnet das Blatt (Größe, Extras, Menge, Notiz; auf dem Tablet quer als Seitenpanel von rechts über dem Bestellzettel (ADR 0030, 2026-10-16)) oder, bei einem Artikel ohne Größe und ohne Pflicht-Extras, legt ihn direkt in den Warenkorb.
4. Die Marke **füllt sich** mit fluvo-Petrol und zeigt „1 ×". Das ist der einzige gestaltete Bewegungsmoment (150 ms; bei reduzierter Bewegung sofort). Dieselbe Marke steht danach in der Warenkorbzeile und auf dem Küchenbildschirm.
5. Das Suchfeld leert sich und behält den Fokus: die nächste Nummer.

Begleitend, nicht Teil der Signatur, aber Teil des Vertrags: Der Primärknopf der Aktionsleiste nennt immer den nächsten fehlenden Schritt und springt dorthin; er wird nie stumm deaktiviert.

## Ablauf je Bestellart

- **Ort auf dem Tablet (ADR 0030, 2026-10-16):** Artikel und Kunde und Zeit sind zwei Ansichten des linken Arbeitsbereichs; der Bestellzettel rechts bleibt stehen. Die Kundenmaske liegt links in einem Zwei-Spalten-Raster in der oberen Hälfte, damit die Bildschirmtastatur sie nicht verdeckt (Regeln in DESIGN.md „Annahme-Tablet").
- **Lieferung:** Bestellart → Artikel → Kunde (Rufnummer, ggf. Stammkunde übernehmen, Name, Adresse, Liefergebiet-Ergebnis, „Adresse merken?") → Zeit (Zonenwert vorausgewählt) → „Bestellung anlegen".
- **Abholung:** Bestellart → Artikel → Kunde (Rufnummer, Name, „Adresse merken?" entfällt mangels Adresse) → Zeit (Abhol-Raster) → anlegen. *Lesart:* Weg B fragt „Adresse merken?"; ohne Adresse gibt es nichts zu merken — Rückfrage unten.
- **Mitnehmen:** Bestellart → Artikel → Name (optional, je Einstellung Pflicht) → „Bar kassiert · Bestellung anlegen".
- **Vorbestellung:** in jeder Bestellart über „Uhrzeit wählen"; Statusmarke Vorbestellung, Knopf „Vorbestellung anlegen".

## Bildschirmzustände

| Zustand | Was zu sehen ist |
|---|---|
| leer (neu geöffnet) | Umschalter ohne Wahl, Suchfeld mit Fokus, lehrender Satz „Nummer eintippen, z. B. 23. Oder einen Namen, z. B. Margherita.", Aktionsleiste „Noch keine Artikel" + „Bestellart wählen" |
| laden | Skelett-Zeilen mit Platz für die Nummernmarke; Kopfleiste und Aktionsleiste sofort da |
| offline | invertiertes Band unter der Kopfleiste: „Offline · Neue Bestellungen auf Papier aufnehmen" bzw. „Offline · 3 Aktionen warten"; alle Beträge „ca."; Liefergebiet „nicht prüfbar" |
| vom Server abgelehnt | Fehlerband oben mit Fokus und Ansage, Eingaben vollständig erhalten, betroffene Zeile oder Feld markiert, eine nächste Handlung |
| Fehler (unerwartet) | Fehlerband „Bestellung konnte nicht gesendet werden. Eingaben bleiben erhalten." + „Erneut senden"; nie automatisch verworfen |
| Annahmestopp | Warnband beim Öffnen mit „Trotzdem anlegen" (protokolliert, ohne Begründung) |
| angelegt | Erfolgsrückmeldung „Bestellung 0412 angelegt. Bon wird gedruckt." + „Ansehen"; neue leere Bestellung mit Fokus im Suchfeld |
| hell / dunkel | hell als Ausgangswert der Annahme; dunkel über die Geräteeinstellung, Zuordnung nach DESIGN.md |

## Open decisions

> **Frage an Sirat:** Offline-Verhalten der Handannahme: am Gerät vormerken (Warteschlange) oder nur auf Papier verweisen? (Siehe bausteine.md, Offline-Band.)

> **Frage an Sirat:** Abholung nach Anruf hat keine Adresse. Entfällt dort die Pflichtangabe „Adresse merken?" oder wird gefragt, ob Name und Rufnummer gemerkt werden sollen?

> **Frage an Sirat:** Soll ein Artikel ohne Größe und ohne Pflicht-Extras mit einem Tipp direkt in den Warenkorb (schneller), oder öffnet immer das Blatt (einheitlicher)? Entwurf: direkt, mit „Rückgängig".

> **Frage an Sirat:** Haben wirklich alle Artikel beim Piloten eine Nummer, und gibt es Nummern mit mehr als einem Buchstaben („23ab")? Davon hängt die Breite der Nummernmarke ab (Entwurf: bis 4 Zeichen).

> **Frage an Sirat (ADR 0030, 2026-10-16):** Sagt der Kunde am Telefon zuerst Artikel oder zuerst Rufnummer und Adresse? Entwurf: Ansicht „Artikel" zuerst (Nummer ist die schnellste Eingabe); der Primärknopf trägt beide Reihenfolgen.

> **Frage an Sirat (ADR 0030, 2026-10-16):** Artikel-Auswahl auf dem Tablet als Seitenpanel, das den Bestellzettel kurz überdeckt (Entwurf), oder als Panel zwischen Treffern und Bestellzettel, das die Trefferliste schmaler macht?

> **Frage an Sirat (ADR 0030, 2026-10-16):** Welches Tablet-Modell genau, und wie wird ohne Handgerät mit eingebautem Drucker gedruckt (Q53)? Das Layout hängt davon nicht ab, die Bon-Rückmeldung „Bon wird gedruckt." schon.

> **Frage an Sirat:** Für die Bestätigung eingehender KI-Vorbestellungen nennt FA-05 „OK". Impeccable verlangt benannte Handlungen; Entwurf: „Vorbestellung bestätigen". Passt das?
