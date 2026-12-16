# Bon-Muster · Was auf dem Bon steht

- **Status:** Aufbau und Größen von Sirat am Drucker bestätigt (Testdruck 2026-11-11, danach nur Datum und Minuten bei sofortiger Bestellung entfernt); die Text-Muster der Sonderfälle werden mit AP-126 zu Tests
- **Stand:** 2026-11-11
- **Gehört zu:** [AP-087](../../../arbeitspakete/AP-087-druck-modul.md) (F4, Scheibe S3 `renderReceipt`) · [FA-06](../../anwendungsfaelle/FA-06-bon-druck.md) · [ADR 0008](../../../decisions/0008-fahrer-teil-spaeter-zwei-bons.md), [0009](../../../decisions/0009-storno-ohne-bon-annahmestopp-statt-bestellschluss.md), [0010](../../../decisions/0010-bon-nach-quittierung-hier-essen-raus-nie-abgeholt.md), [0022](../../../decisions/0022-bestellung-aendern-fassungen-spaltengrant.md), [0039](../../../decisions/0039-druckweg-star-tsp143iv-cloudprnt.md), [0046](../../../decisions/0046-gesamtpreis-von-hand.md)

Alle Daten sind erfunden. Nach der Abnahme werden die Muster zu Schnappschuss-Tests von `renderReceipt`; ab dann ist der Test maßgeblich.

## Lesehilfe

- Ein Muster ist **48 Zeichen** breit, das ist eine Zeile auf 80-mm-Papier (am Gerät gemessen, AP-002).
- `L I E F E R U N G` mit Leerzeichen zwischen den Buchstaben steht für **doppelt breite Schrift** (24 Zeichen je Zeile). Am Gerät geprüft: doppelt breit und hoch, fett, Umlaute, ß, €.
- Positionszeilen (`2x 12 Pizza …`) druckt der Drucker **fett**.
- `#####`-Balken umrahmen Hinweise, die man nicht übersehen darf. Ob der Drucker stattdessen weiß auf schwarz kann, ist am Gerät nicht geprüft.

## Aufbau, von oben nach unten (Vorgabe Sirat 2026-11-11)

![Bon-Vorlage: Lieferung und Vorbestellung](bon-vorlage.png)

Das Bild ist 1:1 in Druckpunkten des Star TSP143IV gezeichnet: 80 mm Papier, 72 mm Druckbreite = 576 Punkte, 48 Zeichen je Zeile. Die Schrift im Bild ist ein Ersatz für die Druckerschrift, Breiten und Zeilen stimmen.

1. **flovu-Logo** oben in der Mitte.
2. **Bestellnummer** groß.
3. **Bestellart** groß; bei Lieferung darunter das Exemplar („Station“ oder „Fahrer/Kunde“, 1 bzw. 2 von 2, ADR 0008).
4. **Vorbestellung** als schwarzer Balken mit weißer Schrift, damit sie auffällt.
5. **Für:** Uhrzeit groß. Bei Vorbestellung darunter das Datum; bei sofortiger Bestellung **kein** Datum und **keine** Minutenangabe (Sirat 2026-11-11).
6. **Eingang:** Datum und Uhrzeit.
7. Trennlinie.
8. **Speisen:** Menge, Name mit Größe, Betrag rechts, fett. Darunter eingerückt Auswahl, Extras (`+`), Weggelassenes (`-`) und die Notiz zur Position.
9. **Liefergebühr** (nur Lieferung) und **Gesamtbetrag** groß. **Preis von Hand** (ADR 0046): eine eigene Zeile „Aufpreis (von Hand) +2,50 €“ bzw. „Nachlass (von Hand) -3,00 €“ über dem Gesamtbetrag, damit die Rechnung auf dem Bon aufgeht; der Gesamtbetrag ist der gesetzte Betrag, die Liefergebühr steht davor wie sonst (Sirat 2026-11-11). Der berechnete Betrag steht nicht auf dem Bon. Minus als „-“, weil die Codepage 1252 des Druckers kein eigenes Minuszeichen kennt.
10. Trennlinie.
11. **Kunde:** Name, Adresse, Telefon, Notiz zur Bestellung.
12. **Restaurant** ganz unten: Name, Adresse, Telefon.

**Am Gerät gedruckt (2026-11-11):** Alle drei Muster kamen als Bild (`image/png`, 576 Punkte, ohne Rasterung, Teilschnitt) über CloudPRNT aus dem TSP143IV, jedes bestätigt mit `200 OK`. Abholen bis Bestätigung: erster Bon rund 15 s, die beiden folgenden je rund 6 s. Damit sind Logo und schwarzer Balken als Bild druckbar. Als Text mit Druckbefehlen (Logo als Raster, Umkehrdruck) ist das noch nicht geprüft.

**Befund am Gerät (Sirat 2026-11-11):** Als Bild gedruckt ist der Bon zu klein und zu blass, große schwarze Flächen werden grau. In der eingebauten Druckerschrift (StarPRNT-Befehle) druckt er kräftig und gut lesbar. **Der Bon wird deshalb als Text mit Druckbefehlen gebaut, nicht als Bild;** nur das Logo bleibt eine kleine Rastergrafik. Weiß auf schwarz (`ESC 4`) druckt als Befehl sauber.

**Größen (am Gerät gedruckt 2026-11-11, von Sirat bestätigt):** groß (doppelt breit und hoch, fett) nur Bestellnummer, Bestellart, Vorbestellung, Uhrzeit, Summe und bei Lieferung die Lieferzone; Artikelzeilen doppelt hoch und fett (48 Zeichen, Preis rechts); alles andere in normaler Größe. Alles größer zu drucken war zu groß (Sirat).

> Die Text-Muster weiter unten stammen aus dem ersten Entwurf mit anderer Reihenfolge. Sie werden nach Sirats Abnahme des Bildes auf diesen Aufbau umgestellt; die Fälle (Notdruck, Geändert, Nachdruck, Adresse fehlt, Preis von Hand, Test) bleiben.

**Steht nie auf dem Bon:** Zahlart (ADR 0008, 0033), Fahrer-QR (ADR 0008), Steuerzeilen (Q82: die Positionssteuer passt bei gesetztem Preis nicht; der Bon ist kein Kassenbeleg, Q2), Storno (ADR 0009, kein Storno-Bon).

**Offen gehalten:** Die Kanal-Angabe „KI-Telefon“ / „von Hand“ ist ergänzbar oder weglassbar (Q71). Der TSE-Block der Kasse kann später unten angefügt werden (Q2).

## Muster

### 1 · Lieferung, Exemplar „Station“ (KI-Bestellung, quittiert)

Bleibt an der Annahme. Zwei Exemplare je Lieferung (ADR 0008).

```text
================================================
     L I E F E R U N G   ·   S T A T I O N
                Exemplar 1 von 2
================================================
N r .   0 4 1 2
Eingang 19:42 · KI-Telefon, quittiert 19:43
Z E I T   2 0 : 2 7
45 Min dem Kunden zugesagt
------------------------------------------------
Max Mustermann
Tel. +49 30 23125 001
Teststraße 12, 2. OG
12345 Musterstadt · Zone Nord
------------------------------------------------
2x 12 Pizza Salami, groß                   23,00
     Teig: dünn
     + Extra Käse
     + Peperoni
     - ohne Zwiebeln
     » gut durchbacken
1x 41 Tiramisu                              4,50
------------------------------------------------
Notiz: Bitte nicht klingeln, Baby schläft
------------------------------------------------
Warenwert                                27,50 €
Liefergebühr                              2,50 €
S U M M E                           3 0 , 0 0 €
================================================
        Bestellung 0412 · gedruckt 19:43
```

### 2 · Lieferung, Exemplar „Fahrer/Kunde“

Geht mit dem Fahrer und danach an den Kunden. Gleicher Inhalt, andere Kennung; unten Name und Telefon des Restaurants (Frage R4).

```text
================================================
L I E F E R U N G   ·   F A H R E R / K U N D E
                Exemplar 2 von 2
================================================
N r .   0 4 1 2
Eingang 19:42 · KI-Telefon, quittiert 19:43
Z E I T   2 0 : 2 7
45 Min dem Kunden zugesagt
------------------------------------------------
Max Mustermann
Tel. +49 30 23125 001
Teststraße 12, 2. OG
12345 Musterstadt · Zone Nord
------------------------------------------------
2x 12 Pizza Salami, groß                   23,00
     Teig: dünn
     + Extra Käse
     + Peperoni
     - ohne Zwiebeln
     » gut durchbacken
1x 41 Tiramisu                              4,50
------------------------------------------------
Notiz: Bitte nicht klingeln, Baby schläft
------------------------------------------------
Warenwert                                27,50 €
Liefergebühr                              2,50 €
S U M M E                           3 0 , 0 0 €
================================================
     Pizzeria Beispiel · Tel. 030 23125 000
        Bestellung 0412 · gedruckt 19:43
```

### 3 · Abholung (von Hand angelegt)

Ein Exemplar, mit Rufnummer, ohne Adresse. Mitnehmen sieht gleich aus, Kopf „MITNEHMEN“, Name nur wenn erfasst.

```text
================================================
                A B H O L U N G
================================================
N r .   0 4 1 3
Eingang 19:50 · von Hand
Z E I T   2 0 : 1 0
20 Min dem Kunden zugesagt
------------------------------------------------
Erika Beispiel
Tel. +49 30 23125 002
------------------------------------------------
1x 12 Pizza Salami, klein                   9,50
1x 50 Cola 0,33 l                           2,50
------------------------------------------------
Warenwert                                12,00 €
S U M M E                           1 2 , 0 0 €
================================================
        Bestellung 0413 · gedruckt 19:50
```

### 4 · Mitnehmen ohne Zeit und ohne Name

Solange die Zeitwahl (AP-073) fehlt, steht „Ohne Zeitangabe“ statt einer leeren Zeile.

```text
================================================
               M I T N E H M E N
================================================
N r .   0 4 1 4
Eingang 19:55 · von Hand
Ohne Zeitangabe
------------------------------------------------
Tel. +49 30 23125 003
------------------------------------------------
1x 41 Tiramisu                              4,50
------------------------------------------------
Warenwert                                 4,50 €
S U M M E                             4 , 5 0 €
================================================
        Bestellung 0414 · gedruckt 19:55
```

### 5 · Vorbestellung (Lieferung, Exemplar „Station“)

Kein zweiter Bon zur Fälligkeit (FA-06 1b).

```text
================================================
     L I E F E R U N G   ·   S T A T I O N
                Exemplar 1 von 2
================================================
N r .   0 4 1 2
################################################
           V O R B E S T E L L U N G
################################################
Eingang 14:05 · KI-Telefon, bestätigt 14:06
F R   1 5 . 1 1 .   1 9 : 0 0
Wunschzeit des Kunden
------------------------------------------------
Max Mustermann
Tel. +49 30 23125 001
Teststraße 12, 2. OG
12345 Musterstadt · Zone Nord
------------------------------------------------
2x 12 Pizza Salami, groß                   23,00
     Teig: dünn
     + Extra Käse
     + Peperoni
     - ohne Zwiebeln
     » gut durchbacken
1x 41 Tiramisu                              4,50
------------------------------------------------
Notiz: Bitte nicht klingeln, Baby schläft
------------------------------------------------
Warenwert                                27,50 €
Liefergebühr                              2,50 €
S U M M E                           3 0 , 0 0 €
================================================
        Bestellung 0412 · gedruckt 19:43
```

### 6 · Notdruck nach 2 Minuten ohne Quittierung

Trägt die von der KI genannte Zeit (FA-06 2a). Gebaut ist der Balken mit der Unterzeile „Von selbst gedruckt · bitte noch quittieren“ und der Zeit als „ca. 45 Min (KI)“; das Muster zeigt den ersten Entwurf.

```text
================================================
     L I E F E R U N G   ·   S T A T I O N
                Exemplar 1 von 2
================================================
N r .   0 4 1 2
################################################
         N I C H T   Q U I T T I E R T
################################################
Eingang 19:42 · KI-Telefon
Z E I T   2 0 : 2 7
Zeit laut KI: 45 Min · nach 2 Min gedruckt
------------------------------------------------
Max Mustermann
Tel. +49 30 23125 001
Teststraße 12, 2. OG
12345 Musterstadt · Zone Nord
------------------------------------------------
2x 12 Pizza Salami, groß                   23,00
     Teig: dünn
     + Extra Käse
     + Peperoni
     - ohne Zwiebeln
     » gut durchbacken
1x 41 Tiramisu                              4,50
------------------------------------------------
Notiz: Bitte nicht klingeln, Baby schläft
------------------------------------------------
Warenwert                                27,50 €
Liefergebühr                              2,50 €
S U M M E                           3 0 , 0 0 €
================================================
        Bestellung 0412 · gedruckt 19:44
```

### 7 · Geänderter Bon (Variante: Änderungen markiert)

Ganze Bestellung in der neuen Fassung, Neues mit „NEU“, Weggefallenes unter „ENTFÄLLT“ (Frage R3).

```text
================================================
     L I E F E R U N G   ·   S T A T I O N
                Exemplar 1 von 2
================================================
N r .   0 4 1 2
################################################
                G E Ä N D E R T
################################################
           Fassung 2 · geändert 19:58
------------------------------------------------
Eingang 19:42 · KI-Telefon, quittiert 19:43
Z E I T   2 0 : 2 7
45 Min dem Kunden zugesagt
------------------------------------------------
Max Mustermann
Tel. +49 30 23125 001
Teststraße 12, 2. OG
12345 Musterstadt · Zone Nord
------------------------------------------------
2x 12 Pizza Salami, groß                   23,00
     Teig: dünn
     + Extra Käse
     + Peperoni
     - ohne Zwiebeln
     » gut durchbacken
1x 50 Cola 0,33 l                           2,50
     NEU
ENTFÄLLT: 1x 41 Tiramisu
------------------------------------------------
Notiz: Bitte nicht klingeln, Baby schläft
------------------------------------------------
Warenwert                                25,50 €
Liefergebühr                              2,50 €
S U M M E                           2 8 , 0 0 €
vorher                                   30,00 €
================================================
        Bestellung 0412 · gedruckt 19:58
```

### 8 · Nachdruck eines Exemplars

Je Exemplar, beliebig oft (F1). Ein neuer Versuch nach Fehler trägt kein „NACHDRUCK“ (F7).

```text
================================================
L I E F E R U N G   ·   F A H R E R / K U N D E
                Exemplar 2 von 2
================================================
N r .   0 4 1 2
################################################
               N A C H D R U C K
################################################
       Nachdruck 20:05 · Erstdruck 19:43
Eingang 19:42 · KI-Telefon, quittiert 19:43
Z E I T   2 0 : 2 7
45 Min dem Kunden zugesagt
------------------------------------------------
Max Mustermann
Tel. +49 30 23125 001
Teststraße 12, 2. OG
12345 Musterstadt · Zone Nord
------------------------------------------------
2x 12 Pizza Salami, groß                   23,00
     Teig: dünn
     + Extra Käse
     + Peperoni
     - ohne Zwiebeln
     » gut durchbacken
1x 41 Tiramisu                              4,50
------------------------------------------------
Notiz: Bitte nicht klingeln, Baby schläft
------------------------------------------------
Warenwert                                27,50 €
Liefergebühr                              2,50 €
S U M M E                           3 0 , 0 0 €
================================================
     Pizzeria Beispiel · Tel. 030 23125 000
        Bestellung 0412 · gedruckt 20:05
```

### 9 · Lieferung ohne Straße und Hausnummer

„ADRESSE NACHTRAGEN“ doppelt breit statt einer leeren Zeile (FA-06-T20, ADR 0022).

```text
================================================
     L I E F E R U N G   ·   S T A T I O N
                Exemplar 1 von 2
================================================
N r .   0 4 1 2
Eingang 19:42 · KI-Telefon, quittiert 19:43
Z E I T   2 0 : 2 7
45 Min dem Kunden zugesagt
------------------------------------------------
Max Mustermann
Tel. +49 30 23125 001
A D R E S S E   N A C H T R A G E N
12345 Musterstadt · Zone Nord
------------------------------------------------
2x 12 Pizza Salami, groß                   23,00
     Teig: dünn
     + Extra Käse
     + Peperoni
     - ohne Zwiebeln
     » gut durchbacken
1x 41 Tiramisu                              4,50
------------------------------------------------
Notiz: Bitte nicht klingeln, Baby schläft
------------------------------------------------
Warenwert                                27,50 €
Liefergebühr                              2,50 €
S U M M E                           3 0 , 0 0 €
================================================
        Bestellung 0412 · gedruckt 19:43
```

### 10 · Gesamtpreis von Hand gesetzt

Gesetzter Betrag groß, berechneter klein darunter (ADR 0046). Keine Steuerzeilen (Q82).

```text
================================================
                A B H O L U N G
================================================
N r .   0 4 1 5
Eingang 20:01 · von Hand
Z E I T   2 0 : 2 0
20 Min dem Kunden zugesagt
------------------------------------------------
Erika Beispiel
Tel. +49 30 23125 002
------------------------------------------------
1x 12 Pizza Salami, klein                   9,50
1x 50 Cola 0,33 l                           2,50
------------------------------------------------
Warenwert                                12,00 €
S U M M E                           1 0 , 0 0 €
Preis von Hand gesetzt         berechnet 12,00 €
================================================
        Bestellung 0415 · gedruckt 20:01
```

### 11 · Testbestellung (Kopf)

Nur der Kopf; der Rest wie bei jeder Bestellung (B20, Q44).

```text
================================================
                A B H O L U N G
================================================
N r .   0 0 0 1
################################################
          T E S T B E S T E L L U N G
################################################
                Nicht zubereiten
```

## Fragen an Sirat

**R1 (F4) entschieden (Sirat 2026-11-11):** Der Name steht im Kundenblock.

**R2 entschieden (Sirat 2026-11-11):** Der Betrag steht rechts je Speise; Extras zeigen keinen eigenen Aufpreis (E7).

**R3 entschieden (Sirat 2026-11-11):** Geänderter Bon mit „NEU“ und „ENTFÄLLT“ (E4). Alle weiteren Inhalte und Grenzfälle: [bon-inhalte.md](bon-inhalte.md).

**R4 entschieden (Sirat 2026-11-11):** Das Restaurant mit Adresse steht ganz unten auf jedem Bon.
