# Bausteine für die Annahme (Variante B)

Ergänzung zu `## Components` in [DESIGN.md](DESIGN.md). Impeccable verlangt je interaktivem Element alle Zustände (default, hover, focus, active, disabled, loading, error, dazu selected und success wo sinnvoll) und nennt das Ausliefern mit der Hälfte davon einen Fehler. Diese Datei hält sie je Baustein fest, dazu Texte und Barrierefreiheit. Token-Namen beziehen sich auf das helle Thema; dunkel gilt die Zuordnung aus DESIGN.md („Zuordnung hell zu dunkel").

Alle Beispiele sind erfunden: „Pizza Beispiel", „Musterstraße 12", Rufnummern `+49 30 23125 xxx`.

## Gemeinsame Regeln

- **Tippziel:** mindestens 48 × 48 px, auch wenn das Sichtbare kleiner ist; 8 px Abstand zwischen Zielen. Primärknopf 56 px hoch.
- **Fokus:** 2 px Ring in Petrol-Tiefe (`petrol-deep`, dunkel `petrol-text-night`) mit 2 px Abstand, nur bei `:focus-visible`. In der Aktionsleiste Ring in `on-petrol-deep` (dunkel `ink-night`).
- **Gedrückt:** 2 px Innenring in Tafel-Tinte, 100 ms. Kein Skalieren, kein Federn.
- **Hover:** nur bei `@media (hover: hover)`; leichte Tonstufe, nie eine Funktion.
- **Symbole:** eigene Inline-SVG, 24-px-Raster, 2 px Strich, runde Enden, `currentColor`; dekorativ mit `aria-hidden="true"`, bedeutungstragend immer neben sichtbarem Text. Keine Emojis, keine Unicode-Glyphen, kein Icon-Paket.
- **Texte:** Verb + Objekt auf Knöpfen; nie „OK", „Ja", „Nein", „Absenden". Unpersönliche Ansprache ohne „du" oder „Sie" („Name fehlt.", nicht „Bitte geben Sie …"). Deutsch braucht 30 bis 40 % mehr Platz: keine Beschriftung darf abgeschnitten werden, umbrechen ist erlaubt.
- **Ansagen:** Zustandswechsel, die nicht durch die eigene Handlung im Fokus entstehen (Liefergebiet geprüft, Server-Ablehnung, offline), werden über eine Live-Region angesagt: `polite` für Ergebnisse, `assertive` nur für Ablehnung und Offline.
- **Beträge:** kommen vom Server. Solange eine Antwort aussteht oder keine Verbindung besteht, steht „ca." davor und der Wert ist Leise Tinte.
- **Gerät (ADR 0030, 2026-10-16):** Standard der Annahme ist das Android-Tablet um 11 Zoll quer (≈ 1280 × 800 CSS-px), Hochformat möglich. Dort gilt die **Tablet-Lesestufe** (jede Schriftrolle eine Stufe größer, kleinster Text 16 px) und das Layout „Annahme-Tablet" aus DESIGN.md: Arbeitsbereich links, Bestellzettel rechts. Die Maße unten sind die Handgerät-Dichte (ab 360 px, weiter gültig für Küche, Fahrer und kleine Bildschirme); Abweichungen auf dem Tablet stehen je Baustein.
- **Bildschirmtastatur (ADR 0030, 2026-10-16):** Auf dem Tablet quer verdeckt sie etwa die halbe Höhe. Kein Feld darf unter ihr liegen, wenn es den Fokus hat: Fläche schrumpft (`interactive-widget=resizes-content`), das fokussierte Feld wird in den oberen Teil gescrollt, die Aktionsleiste bleibt sichtbar.

---

## 1. Knopf

*Charakter: fest, eindeutig, sagt was passiert.*

| Variante | Aussehen | Einsatz |
|---|---|---|
| Primär | `fluvo-petrol`, Schrift `ink`, 1 px Kante `petrol-deep`, 56 px | genau einer je Ansicht, meist in der Aktionsleiste |
| Sekundär | `tile-white`, Schrift und 1 px Kante `petrol-deep`, 48 px | Ausweg neben dem Primärknopf („Als Abholung weiter") |
| Leise | ohne Fläche, Schrift `petrol-deep`, 48 px | Nebenhandlungen („Mehr Zeiten", „Zurücksetzen") |
| Zerstörend | `tile-white`, Schrift und Kante `state-rejected` | „Bestellung 0412 stornieren" |

| Zustand | Darstellung |
|---|---|
| Ruhe | wie oben |
| Hover (Zeiger) | Primär: Kante wird 2 px `petrol-deep` (keine neue Farbe); Sekundär/Leise: Fläche `petrol-wash` |
| Fokus | 2-px-Ring mit Abstand |
| Gedrückt | 2-px-Innenring `ink` |
| Lädt | Text wird zur laufenden Handlung („Wird angelegt …"), 3 px Fortschrittsbalken unten im Knopf in `ink`, `aria-busy="true"`, zweiter Tipp wird ignoriert |
| Deaktiviert | `rail-mist`, Schrift `ink-faint`, `aria-disabled="true"` mit Erklärung daneben. Nie beim Primärknopf der Aktionsleiste |
| Fehler | Knopf selbst bleibt unverändert; der Fehler steht im Band oder am Feld |

**Barrierefreiheit:** echtes `<button>`; Name = sichtbare Beschriftung; Symbol-Knöpfe (Menü, Schließen) mit `aria-label` („Menü öffnen", „Blatt schließen").

## 2. Eingabefeld

*Charakter: ein Feld, ein Label, ein Beispiel.*

Aufbau: Label (Label-Stil, `ink`) über dem Feld, 8 px Abstand; Feld 56 px, `tile-white`, 1 px `field-edge`, 8 px Ecken, Schrift 16 px; darunter optional Hilfetext (Meta, `ink-quiet`) oder Fehlertext. Pflicht wird im Label als Wort angezeigt („Name · Pflicht"), optional als „optional" — einheitlich, kein Sternchen.

Passende Tastatur: Rufnummer `inputmode="tel"`, `autocomplete="tel"`; PLZ `inputmode="numeric"`; Name `autocomplete="off"` (fremde Kundendaten gehören nicht in die Autofill-Ablage des Geräts).

| Zustand | Darstellung |
|---|---|
| leer | Platzhalter als Beispiel in `ink-quiet` („z. B. Musterstraße") |
| gefüllt | Text `ink` |
| Fokus | 2 px Kante `petrol-deep` |
| Fehler | 2 px Kante `state-rejected`, darunter Symbol (Kreis mit Strich) + Satz in `state-rejected`: was fehlt und wie („Hausnummer fehlt."), Eingabe bleibt |
| deaktiviert | `rail-mist`, `ink-faint` |
| nur lesen | ohne Kante, `rail-mist`, Text `ink` (z. B. Zone, vom Server gesetzt) |

**Barrierefreiheit:** `<label for>`; Fehler über `aria-describedby` verknüpft und `aria-invalid="true"`; Fehler erscheinen erst beim Verlassen des Felds oder beim Tippen auf den Primärknopf, nicht beim Tippen jedes Zeichens.

## 3. Suche (Name und Nummer)

*Charakter: die schnellste Strecke vom gesprochenen Wort zur Zeile.*

Aufbau: Suchfeld 56 px, klebt oben in der Arbeitsfläche; links Lupe (dekorativ), rechts ein Leise-Knopf „ABC" bzw. „123", der die Tastatur umschaltet, und „Leeren" (Kreuz, 48 × 48, `aria-label="Suche leeren"`). Beim Öffnen einer neuen Bestellung hat das Feld den Fokus mit **Zifferntastatur** (`inputmode="numeric"`), weil am Tresen in Nummern bestellt wird. Label (sichtbar): „Nummer oder Name".

**Tablet (ADR 0030, 2026-10-16):** Suchfeld oben im Arbeitsbereich links (Ansicht „Artikel"), 56 px, Schrift 18 px. Bei offener Tastatur stehen direkt darunter mindestens drei Trefferzeilen; die Liste scrollt unter dem klebenden Feld.

**Nummernsuche:** Ziffern am Anfang werden als Artikelnummer gelesen. „23" zeigt in dieser Reihenfolge: genaue Nummer 23, dann 23a, 23b (Buchstaben alphabetisch), dann längere Nummern mit gleichem Anfang (230, 231). Ein getippter Buchstabe („23b") grenzt auf diesen Artikel ein. Die getippten Ziffern werden in den Nummernmarken der Treffer nicht hervorgehoben (die Marke bleibt überall gleich, The One Marker Rule); stattdessen steht über der Liste „3 Treffer für Nummer 23".

**Namenssuche:** Buchstaben suchen in Artikelnamen und Kategorie, ohne Rücksicht auf Groß/Klein und Umlaute („doener" findet „Döner").

| Zustand | Darstellung |
|---|---|
| leer, noch nichts getippt | darunter die Kategorien als Liste (je Zeile 48 px) und ein lehrender Satz: „Nummer eintippen, z. B. 23. Oder einen Namen, z. B. Margherita." |
| Treffer | Liste der Artikel-Zeilen, Zahl der Treffer als Satz darüber, `aria-live="polite"` |
| ein einziger Treffer | gleiche Liste mit einer Zeile; nichts wird automatisch hinzugefügt |
| keine Treffer | „Kein Artikel mit Nummer 99." + Leise-Knopf „Suche leeren"; bei Namen „Nichts gefunden für ‚Calzon'. Schreibweise prüfen oder Nummer eintippen." |
| Speisekarte lädt | drei Skelett-Zeilen in `rail-mist` mit Platz für die Marke, ohne Bewegung (bei reduzierter Bewegung) bzw. mit 1,2 s ruhigem Helligkeitswechsel |
| offline | Suche funktioniert auf der zuletzt geladenen Karte; über der Liste „Stand der Karte: 17:42" in `ink-quiet` |
| Fehler (Karte nie geladen) | Band Fehler: „Speisekarte konnte nicht geladen werden. Verbindung prüfen." + Knopf „Erneut laden" |

**Barrierefreiheit:** `role="search"` um das Feld; Trefferliste als `<ul>` mit Zahl der Treffer in der Live-Region; Pfeiltasten bewegen bei externer Tastatur durch die Treffer, Eingabe-Taste öffnet die Artikel-Auswahl.

## 4. Artikel-Zeile (Kachel der Trefferliste)

*Charakter: Nummer, Name, Preis ab — sonst nichts.*

Aufbau, 72 px hoch (Tablet 80 px, Nummernmarke 64 × 56 (ADR 0030, 2026-10-16)), volle Breite des Bereichs, `tile-white`, Haarlinie unten: links die **Nummernmarke** (56 × 48), 12 px Abstand, dann Name (Body Strong) und darunter eine Meta-Zeile (Größen „klein · groß" oder Kurzbeschreibung, eine Zeile, mit Auslassung); rechts der Preis „ab 8,50 €" (Amount) und ein Plus-Symbol. Die ganze Zeile ist ein Knopf.

| Zustand | Darstellung |
|---|---|
| bestellbar | wie oben |
| schon im Warenkorb | Nummernmarke gefüllt (`fluvo-petrol`, `ink`) mit Menge „2 ×" unter der Nummer; Name zusätzlich mit „· 2 im Warenkorb" für Screenreader |
| momentan aus | Fläche `rail-mist`, Name `ink-quiet`, rechts statt Preis die Marke „momentan aus" (Symbol durchgestrichener Kreis + Wort); Tippen öffnet einen Hinweis „23a ist momentan aus. Anderen Artikel wählen." und einen Leise-Knopf „Wieder einschalten" (Annahme darf das, FA-12) |
| gedrückt / Fokus | gemeinsame Regeln |
| lädt | Skelett-Zeile |

**Signatur-Moment:** Beim Hinzufügen füllt sich die Nummernmarke in 150 ms mit fluvo-Petrol und die Menge erscheint; die Aktionsleiste zeigt die neue Artikelzahl. Bei reduzierter Bewegung sofort. Kein Fliegen des Artikels in den Warenkorb.

**Barrierefreiheit:** Name des Knopfs: „23a, Pizza Beispiel, ab 8,50 Euro"; bei momentan aus: „23a, Pizza Beispiel, momentan aus".

## 5. Artikel-Auswahl (Größe, Extras, Menge, Notiz)

*Charakter: ein Blatt, eine Entscheidung nach der anderen, Preis vom Server.*

Ein **Blatt von unten** (Android-Standard, kein Dialog), höchstens 90 % der Bildschirmhöhe, oben 16 px Ecken, Griff-Linie, Titel = Nummernmarke + Artikelname (Title). Reihenfolge:

1. **Größe** (nur wenn mehr als eine Variante): Wahl-Chips in einer Zeile oder zwei, je „klein 8,50 €". Vorausgewählt ist nichts, wenn es mehrere gibt; bei einer Variante entfällt der Abschnitt ganz (FA-12: Standardvariante ohne Größennamen).
2. **Extras:** Liste mit Ankreuzfeldern (48 px Zeilen), je „Zwiebeln + 0,50 €". Der Aufpreis hängt an der Größe und aktualisiert sich nach der Größenwahl; ohne gewählte Größe steht „Aufpreis nach Größenwahl". Mehr als vier Extras: die vier häufigsten sichtbar, Rest hinter „Alle Extras (12)".
3. **Menge:** Stepper aus „−", Zahl, „+" (je 48 × 48, Zahl im Mono-Schnitt), Standard 1.
4. **Notiz zum Artikel** (optional): einzeiliges Feld, das beim Tippen wächst; Hilfetext „Für die Küche, z. B. gut durch. Extras mit Aufpreis oben wählen." (FA-05: keine kostenpflichtigen Wünsche als Notiz).
5. **Unten fest:** Primärknopf „In den Warenkorb · 9,00 €" mit dem Server-Preis für diese Auswahl.

| Zustand | Darstellung |
|---|---|
| Größe fehlt | Primärknopf heißt „Größe wählen" und springt zur Größe; Größen-Abschnitt bekommt den Fehlersatz „Größe fehlt." |
| Preis wird geholt | Knopf zeigt „ca. 9,00 €" in leiser Schrift, bis der Server antwortet (höchstens kurz); dann den echten Wert |
| offline | Preis mit „ca." aus der zuletzt geladenen Karte |
| Server lehnt Auswahl ab | Fehlerband im Blatt: „Extra ‚Oliven' ist momentan aus." Auswahl bleibt, das betroffene Extra ist markiert |
| Bearbeiten aus dem Warenkorb | gleiches Blatt, Knopf „Änderung übernehmen · 9,00 €", darunter Zerstörend-Leise „Aus Warenkorb entfernen" |

**Tablet quer: Seitenpanel statt Blatt (ADR 0030, 2026-10-16).** Das Panel kommt von rechts, ist so breit wie der Bestellzettel (480 px) und reicht vom unteren Rand der Bänder bis zum Bildschirmrand; es überdeckt den Bestellzettel für die Dauer der Auswahl. Die Trefferliste links bleibt sichtbar unter der Abdunkelung; ein Tipp dorthin schließt ohne Übernahme. Ecken 16 px links oben und links unten, Schatten „Blatt" nach links. Reihenfolge und Zustände wie oben; der Primärknopf „In den Warenkorb · 9,00 €" sitzt unten an derselben Stelle wie der Primärknopf der Aktionsleiste. Größen-Chips und Extras passen ohne Tastatur; nur die Notiz öffnet sie, dann scrollt das Panel Notiz und Primärknopf über die Tastatur. Hochformat: Blatt von unten, höchstens 70 % der Höhe.

**Barrierefreiheit:** Blatt bzw. Seitenpanel mit `role="dialog"` und `aria-modal="true"`, Fokus beim Öffnen auf dem Titel, beim Schließen zurück auf die Artikel-Zeile; Zurück-Geste und Wischen nach unten schließen ohne Übernahme; Größen als `radiogroup`, Extras als Ankreuzfelder; Stepper-Knöpfe „Menge verringern"/„Menge erhöhen", Zahl als Live-Region.

## 6. Warenkorbzeile

*Charakter: lesbar wie eine Zeile auf dem Bon, bearbeitbar wie eine Liste.*

Aufbau: Nummernmarke (gefüllt), Menge „2 ×" (Mono), Name (Body Strong), darunter Größe und Extras (Meta), darunter die Notiz in `ink-quiet` mit Stift-Symbol; rechts der Zeilenbetrag (Amount, rechtsbündig). Tippen öffnet die Artikel-Auswahl zum Bearbeiten. Links-Wischen ist **keine** Funktion (abgebrochene Gesten bei Stress); Entfernen geht über das Bearbeiten-Blatt oder den Stepper auf 0. Auf dem Tablet quer stehen die Warenkorbzeilen offen im Bestellzettel rechts (480 px, scrollt für sich), nicht in einem Blatt (ADR 0030, 2026-10-16).

| Zustand | Darstellung |
|---|---|
| normal | wie oben |
| entfernt | Zeile verschwindet, Rückmeldung unten über der Aktionsleiste: „Pizza Beispiel entfernt." + Knopf „Rückgängig" (8 s, verlängert sich bei Berührung) — Rückgängig statt Bestätigungsdialog |
| Betrag aussteht / offline | „ca." vor dem Betrag, Betrag in `ink-quiet` |
| vom Server abgelehnt | Zeile mit Fläche `state-rejected-wash`, Symbol + Satz „Momentan aus. Zeile ändern oder entfernen." |
| Großbestellung über Schwelle | Hinweisband Info über dem Warenkorb: „Großbestellung: 24 Artikel." (nur Hinweis, keine Sperre, FA-05) |

**Barrierefreiheit:** Liste `<ul>`; Name je Zeile: „2 mal 23a Pizza Beispiel groß, mit Zwiebeln, 18,00 Euro, bearbeiten".

## 7. Summenblock

*Charakter: der Server rechnet, die Annahme liest vor.*

Unter dem Warenkorb im Abschnitt „Summe": Zeilen Warenwert, Liefergebühr (nur Lieferung), Summe; Beträge rechtsbündig im Mono-Schnitt, Summe in Body Strong. Darunter in Meta: Zahlungsmöglichkeit des Restaurants („Zahlung: bar") und der Mindestbestellwert der Zone.

| Zustand | Darstellung |
|---|---|
| vom Server | Beträge in `ink` |
| wird berechnet | Beträge mit „ca." in `ink-quiet`, Satz „Summe wird geprüft …" |
| offline | alle Beträge „ca.", Satz „Offline: Beträge ungeprüft. Auf dem Bon zählt der Server-Betrag." |
| unter Mindestbestellwert | Hinweisband Warnung im Block: „Warenwert 11,50 € liegt unter dem Mindestbestellwert 15,00 € der Zone 2." Knöpfe „Artikel ergänzen" (Sekundär) und „Trotzdem anlegen" (Leise); Hinweis „Wird protokolliert." (FA-05 4b, keine Begründung) |
| Liefergebühr von Hand | bei Lieferung außerhalb: Feld „Liefergebühr · Pflicht" im Block, Betrag geht an den Server, Summe kommt zurück |
| Server lehnt ab | Fehlerband: was und wie weiter, Summe ausgegraut mit „ca." |

In der **Aktionsleiste** steht nur die Summe; der Block ist die Aufschlüsselung.

**Barrierefreiheit:** Tabelle mit Zeilenköpfen (`<th scope="row">`); Änderung der Summe wird nicht bei jedem Artikel angesagt, nur auf Nachfrage (Aktionsleiste fokussieren).

## 8. Adressfeld mit Liefergebiet-Ergebnis und Stammkunde

*Charakter: strukturiert erfassen, sofort wissen, ob geliefert wird.*

Reihenfolge im Abschnitt „Kunde" (Lieferung): **Rufnummer** zuerst (für die Stammkunden-Erkennung), dann **Name · Pflicht**, dann Adresse als eigene Felder: Straße (mit Vorschlägen aus der Straßenliste der Zone), Hausnummer, PLZ, Ort/Ortsteil, Stockwerk (optional); alternativ Leise-Knopf „Bekannten Lieferort wählen" (FA-24). **Tablet (ADR 0030, 2026-10-16):** Die Kundenmaske liegt im Arbeitsbereich links, Ansicht „Kunde und Zeit", nicht im Bestellzettel. Felder im Raster aus zwei Spalten, damit die Maske in die obere Hälfte über der Tastatur passt: Rufnummer | Name · Pflicht; Straße (breit) | Hausnummer; PLZ | Ort/Ortsteil; Stockwerk. Stammkunden-Hinweis und Liefergebiet-Ergebnis über die Breite des Bereichs darunter, dann „Adresse merken?", dann die Zeitwahl. Beim Fokus in einem Feld rückt die Zeile mit Label und Fehlertext in den sichtbaren oberen Teil. Hochformat: dasselbe Raster in voller Breite.

Dann die Pflichtangabe **„Adresse merken? — Kunde gefragt"** als zwei Wahl-Chips „Ja, merken" / „Nein, nicht merken", ohne Vorauswahl (Weg B, FA-05).

**Stammkunde erkannt** (Rufnummer passt zu einem Kundeneintrag dieses Restaurants): Fläche `petrol-wash`, Symbol Person mit Häkchen, Text „Bekannte Rufnummer. Hinterlegt: Musterstraße 12, 10115 Ortsteil A." Knöpfe „Adresse übernehmen" (Sekundär) und „Andere Adresse" (Leise). Die Adresse wird **nie** still eingesetzt (FA-02); Name wird mit übernommen. „Adresse merken?" bleibt Pflicht. Unbekannte oder unterdrückte Nummer: kein Hinweis.

**Liefergebiet-Ergebnis** direkt unter den Adressfeldern, sobald Straße, Hausnummer und PLZ stehen:

| Zustand | Fläche | Symbol | Text | Aktionen |
|---|---|---|---|---|
| prüft | `rail-mist` | ruhender Kreis (kein Kreisel) | „Liefergebiet wird geprüft …" | – |
| gefunden | `state-ok-wash` | Häkchen im Kreis, `state-ok` | „Zone 2 · Lieferzeit 30 Min · Liefergebühr 2,50 € · Mindestbestellwert 15,00 €" | – |
| gefunden, Zone ohne Lieferzeit | `state-ok-wash` + Hinweiszeile `state-waiting` | Dreieck | „Zone 2 hat keine Lieferzeit. Vorgeschlagen: 1 Std. Inhaber informieren." (FA-17 1a) | – |
| außerhalb | `state-waiting-wash` | Dreieck, `state-waiting` | „Außerhalb des Liefergebiets." | „Als Abholung weiter" (Sekundär), „Trotzdem liefern" (Leise) → öffnet im Summenblock das Feld Liefergebühr; Satz „Ausnahme wird protokolliert." |
| keine oder mehrere Zonen passen | `state-waiting-wash` | Dreieck | „Zone nicht eindeutig. Zone wählen." | Wahl-Chips der passenden bzw. aller Zonen; „Trotzdem liefern (außerhalb)" (FA-05 T23) |
| offline | `rail-mist` | Wolke durchgestrichen | „Offline: Liefergebiet nicht prüfbar. Zone von Hand wählen oder auf Papier aufnehmen." | Wahl-Chips der Zonen (Werte als „ca.") |
| Fehler | `state-rejected-wash` | Kreis mit Strich | „Prüfung fehlgeschlagen. Adresse bleibt erhalten." | „Erneut prüfen" |

**Barrierefreiheit:** Ergebnis in einer `aria-live="polite"`-Region; Fehler „außerhalb" ist keine Feldfehler-Markierung (die Adresse ist nicht falsch), sondern ein Ergebnis. Stammkunden-Hinweis wird angesagt, die Adresse aber erst nach „Adresse übernehmen" eingesetzt. Kein Rufnummern- oder Adresstext in Logs oder URLs.

## 9. Zeitwahl

*Charakter: Raster statt Freitext.*

Abschnitt „Zeit": Wahl-Chips aus dem Raster des Restaurants (Lieferung Standard 15 Min bis 2 Std, Abholung 10 bis 60 Min). Sichtbar sind vier Werte um den Zonenwert, der **vorausgewählt** ist und die Zusatzzeile „Zonenwert" trägt; „Mehr Zeiten" zeigt den Rest. Daneben der Sekundär-Knopf „Uhrzeit wählen" (Standard-Zeitauswahl der Plattform): Eine Uhrzeit macht die Bestellung zur **Vorbestellung**; dann verschwinden die Raster-Chips, es erscheint die Statusmarke „Vorbestellung 19:00" und der Leise-Knopf „Zurück zum Raster". Kein Freitext-Feld für Minuten.

Ist die Zonenzeit heute von der Annahme geändert, steht über den Chips ein Hinweisband Warnung „Zone 2 heute 60 statt 30 Min." mit Leise-Knopf „Zurücksetzen" (FA-17).

**Barrierefreiheit:** `radiogroup` mit Namen „Lieferzeit"; die Vorbestellung wird als Statuswechsel angesagt.

## 10. Hinweisband

*Charakter: ein Satz, der bleibt, bis er nicht mehr stimmt.*

Volle Breite, ohne Ecken wenn oben unter der Kopfleiste, mit 8 px Ecken wenn in einem Abschnitt; Fläche im Hauch des Zustands, links Symbol in der Zustandsfarbe, Titel in Body Strong (Zustandsfarbe), Satz in `ink`, rechts höchstens ein Knopf. Kein farbiger Seitenrand.

| Art | Fläche / Farbe | Symbol | Beispiel |
|---|---|---|---|
| Info | `state-new-wash` / `state-new` | Kreis mit i | „Großbestellung: 24 Artikel." |
| Warnung | `state-waiting-wash` / `state-waiting` | Dreieck | „Annahmestopp aktiv: keine neuen Bestellungen." + „Trotzdem anlegen" (wird protokolliert) |
| Fehler / abgelehnt | `state-rejected-wash` / `state-rejected` | Kreis mit Strich | „Bestellung nicht angelegt: 23a ist momentan aus. Zeile ändern." |
| Erfolg (kurz) | `state-ok-wash` / `state-ok` | Häkchen | „Bestellung 0412 angelegt. Bon wird gedruckt." — als Rückmeldung über der Aktionsleiste, verschwindet nach 6 s, mit Knopf „Ansehen" |

**Vom Server abgelehnt** ist nie lautlos: Fehlerband oben in der Arbeitsfläche, Fokus springt auf das Band, `role="alert"`; alle Eingaben bleiben; der Satz nennt, was abgelehnt wurde, und die eine nächste Handlung. Interne Fehlercodes stehen höchstens klein am Ende („Kennung 7F3A" — nur eine Vorgangs-ID, keine Personendaten).

**Barrierefreiheit:** Warnung und Info `role="status"`, Fehler `role="alert"`; Bänder sind nicht wegwischbar, solange der Zustand gilt; Erfolgsrückmeldung hat genug Zeit (6 s, verlängert bei Berührung oder Fokus).

## 11. Offline-Band

*Charakter: das einzige invertierte Ding auf dem Bildschirm.*

Direkt unter der Kopfleiste, 48 px, `band-slate` mit `on-band` (dunkel: `band-slate-night` mit `on-band-night`), Symbol Wolke durchgestrichen. Bleibt sichtbar auf **jedem** Screen, solange keine Verbindung besteht, und rutscht nicht weg beim Scrollen.

| Lage | Text |
|---|---|
| offline, nichts wartet | „Offline · Neue Bestellungen auf Papier aufnehmen" |
| offline, Aktionen warten | „Offline · 3 Aktionen warten" (zweite Zeile `on-band-quiet`: „Werden gesendet, sobald das Netz zurück ist.") |
| wieder online, sendet | „Verbunden · 3 Aktionen werden gesendet" |
| gesendet | Band verschwindet; Erfolgsrückmeldung „3 Aktionen gesendet." |
| Senden teilweise abgelehnt | Fehlerband „1 Aktion abgelehnt: Bestellung 0415 war schon storniert." + „Ansehen" |

Im Piloten ist Papier der Arbeitsweg beim Ausfall (FA-14); die Warteschlange ist das Sicherheitsnetz. Das Band sagt deshalb zuerst „auf Papier".

> **Frage an Sirat:** Soll die Handannahme bei Offline eine neue Bestellung überhaupt noch am Gerät vormerken lassen (technisch möglich, Warteschlange), oder soll der Primärknopf dann nur „Auf Papier weiter" anbieten? Das Design trägt beides: Variante 1 zeigt „Vormerken (offline)", Variante 2 sperrt das Anlegen mit dem Band-Satz als Erklärung.

**Barrierefreiheit:** Wechsel auf offline und zurück wird `assertive` angesagt; das Band ist eine `region` mit Namen „Verbindung".

## 12. Statusmarke

*Charakter: klein, nicht antippbar, immer dreifach kodiert.*

Höhe 28 px, 4 px Ecken, Label-Stil, Symbol 16 px + Wort. Nicht interaktiv (deshalb bewusst kleiner als 48 px und ohne Kante).

| Status | Fläche | Schrift/Symbol | Symbol | Wort |
|---|---|---|---|---|
| neu | `state-new-wash` | `state-new` | gefüllter Punkt im Ring | „neu" |
| wartet | `state-waiting-wash` | `state-waiting` | Sanduhr | „wartet" |
| abgelehnt | `state-rejected-wash` | `state-rejected` | Kreis mit Kreuz | „abgelehnt" |
| storniert | `rail-mist` | `ink-quiet` | durchgestrichener Kreis | „storniert" (das Wort, nicht durchgestrichen) |
| Vorbestellung | `state-preorder-wash` | `state-preorder` | Uhr | „Vorbestellung 19:00" |

Erkennbar auch in Graustufen: jedes Symbol hat eine andere Form.

**Barrierefreiheit:** als Text im Zusammenhang lesbar („Status: wartet"); keine Farbe ohne Wort.

## 13. Dialog

*Charakter: nur, wenn etwas nicht rückgängig zu machen ist.*

Impeccable: Modal ist nicht die erste Idee. Auf der Annahme gibt es den Dialog nur für Handlungen, die weder ein Band noch „Rückgängig" auffangen kann: **Storno einer angelegten Bestellung** (Bon ist gedruckt) und **Abmelden mit wartenden Offline-Aktionen**.

Aufbau: zentriert, höchstens 400 px breit, 16 px Ecken, 24 px Innenabstand, Schatten „Dialog", Abdunkelung dahinter. Titel (Title) als Frage mit Objekt („Bestellung 0412 stornieren?"), ein Satz zur Folge („Der Bon ist schon gedruckt. Die Küche muss Bescheid bekommen."), zwei Knöpfe übereinander in voller Breite: oben die benannte Handlung (Zerstörend: „Bestellung 0412 stornieren"), darunter „Nicht stornieren" (Sekundär).

**Barrierefreiheit:** natives `<dialog>` mit `showModal()`; Fokus startet auf dem sicheren Knopf („Nicht stornieren"); Zurück-Geste und Escape schließen ohne Handlung; Fokus kehrt zum auslösenden Element zurück.

## 14. Bestellart-Umschalter

*Charakter: eine Wahl, einmal je Bestellung.*

Drei Segmente in der Kopfleiste über die volle Breite (Tablet quer: links in der Kopfleiste, höchstens 560 px breit (ADR 0030, 2026-10-16)): Lieferung, Abholung, Mitnehmen; je 48 px hoch, `rail-mist`; gewählt = `tile-white`, Schrift `petrol-deep`, Häkchen vor dem Wort. Beim Öffnen ist **nichts** gewählt (FA-05: keine Bestellung ohne gewählte Bestellart), der Primärknopf nennt dann „Bestellart wählen". Wechsel nach eingegebener Adresse fragt nicht nach; die Adresse bleibt im Entwurf und erscheint wieder, wenn zurück auf Lieferung gewechselt wird. Bei Annahmestopp „keine Lieferung mehr" trägt das Segment Lieferung die Zusatzzeile „Stopp" und führt beim Antippen zum Warnband mit „Trotzdem anlegen".

**Barrierefreiheit:** `radiogroup` „Bestellart"; bei schmaler Breite und großer Schrift brechen die Wörter um, sie werden nie abgekürzt.

## 15. Aktionsleiste unten

*Charakter: das Petrol-Feld, das immer weiß, was als Nächstes fehlt.*

Klebt unten, `petrol-deep`, mindestens 72 px plus Safe-Area. Links (antippbar, öffnet den Warenkorb als Blatt; auf dem Tablet quer nicht antippbar, weil der Warenkorb darüber offen steht (ADR 0030, 2026-10-16)): „3 Artikel" (Meta, `on-petrol-deep-quiet`) und darunter die Summe (Total, `on-petrol-deep`), ggf. mit „ca.". Rechts der Primärknopf (fluvo-Petrol, 56 px), Beschriftung nach dem ersten fehlenden Schritt:

| Was fehlt | Beschriftung | Tippen bewirkt |
|---|---|---|
| Bestellart | „Bestellart wählen" | Fokus auf den Umschalter |
| Artikel | „Artikel suchen" | Fokus ins Suchfeld |
| Kunde (Lieferung/Abholung) | „Weiter: Kunde" | scrollt zu „Kunde", Fokus auf das erste leere Pflichtfeld |
| Adresse merken? | „Weiter: Adresse merken?" | Fokus auf die Wahl |
| Zeit (wenn nicht vorausgewählt) | „Weiter: Zeit" | scrollt zu „Zeit" |
| Barzahlung bei Mitnehmen | „Bar kassiert · Bestellung anlegen" | legt an, Zahlung der angemeldeten Person zugeordnet |
| nichts | „Bestellung anlegen" | sendet; Lädt-Zustand; danach Erfolgsrückmeldung und leere neue Bestellung |
| Vorbestellung, nichts fehlt | „Vorbestellung anlegen" | wie oben |

| Zustand | Darstellung |
|---|---|
| leer | „Noch keine Artikel", Knopf „Artikel suchen" |
| lädt (sendet) | Knopf im Lädt-Zustand, Leiste bleibt bedienbar für „Warenkorb ansehen" |
| offline | Summe mit „ca.", Knopf je nach Antwort auf die Frage oben („Vormerken (offline)" oder „Auf Papier weiter") |
| abgelehnt | Leiste unverändert, Fehlerband oben, Fokus dort |
| ab 840 px / Tablet quer | Leiste unten im Bestellzettel rechts (480 px), nicht über die volle Breite; Summe in Total 32 px (ADR 0030, 2026-10-16) |
| Bildschirmtastatur offen (Tablet) | Leiste bleibt über der Tastatur sichtbar und bedienbar (ADR 0030, 2026-10-16) |

**Barrierefreiheit:** `region` „Bestellung abschließen"; der Knopf sagt in seinem Namen auch den Betrag („Bestellung anlegen, 23,50 Euro"); kein Bereich verdeckt Inhalt ohne Ausgleich (Arbeitsfläche hat unten so viel Innenabstand wie die Leiste hoch ist).
