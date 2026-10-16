# Product

<!-- impeccable:product-schema 1 -->

> Variante B des Design-Vergleichs (AP-036). Diese Datei folgt der PRODUCT.md-Vorlage von Impeccable (`reference/init.md`). Sie enthält nur Produktwahrheit, keine visuellen Entscheidungen. Quelle der Wahrheit bleibt [docs/briefing.md](../../../../briefing.md); bei Widerspruch gilt das Briefing. Abweichung von Impeccables Ablauf: Das Init-Interview wurde nicht geführt (Auftrag ohne Rückfragen). Alle Angaben stammen aus dem Auftrag und den Anwendungsfällen FA-02, FA-05, FA-12, FA-14, FA-17; Erschlossenes ist als *Lesart* markiert.

## Platform

web

<!-- Die Annahme läuft als Chrome-PWA auf einem Android-Tablet um 11 Zoll im Querformat, ≈ 1280 × 800 CSS-px (ADR 0030, 2026-10-16; vorher Handgerät ca. 6 Zoll). Küche und Fahrer und kleine Bildschirme bleiben bei Handgerät-Breiten ab 360 px. Nach Impeccable bleibt Mobile-Web „web"; ein PWA-Rahmen macht die Gestaltungssprache nicht nativ. Android-Erwartungen (Zurück-Geste, Tastatur-Einblendung, 48-dp-Ziele) gelten trotzdem. -->

## Users

- **Annahme (Hauptnutzer der ersten Oberfläche):** Mitarbeitende am Tresen eines kleinen Liefer-Restaurants (Pizza, Döner, Asiatisch) im DACH-Raum, oft **Aushilfen ohne Schulung**. Sie nehmen Bestellungen **von Hand** auf: am Telefon (Lieferung, Abholung), das Telefon am Ohr, oder für einen Gast am Tresen (Mitnehmen). Das Tablet steht vor ihnen auf dem Tresen, sie halten es nicht; eine Hand ist frei, der Abstand zum Bildschirm beträgt ca. 50–70 cm (ADR 0030, 2026-10-16). Das passiert gehäuft im **Stoßgeschäft** am Abend, Lärm und Zuruf aus der Küche. Ihr Job: die Bestellung fehlerfrei und schneller als auf dem Durchschlag-Zettel erfassen, Summe und Zeit nennen, anlegen.
- **Küche und Fahrer:** lesen Bestellungen am Handgerät (im ersten Piloten arbeitet die Küche vom gedruckten Bon; FA-07 und der Fahrer-Teil sind zurückgestellt).
- **Inhaber:** pflegt am Handy oder Rechner Speisekarte und Preise (FA-12), Lieferzonen (FA-17) und sieht Umsätze. Ändert Dauerwerte, die die Annahme nicht ändern darf (Preise, Zeitraster, Gebühren, Mindestbestellwert).
- **Endkunden der Restaurant-Website:** bestellen online; die Website trägt das Erscheinungsbild des jeweiligen Restaurants (Theming je Restaurant).

## Product Purpose

fluvo ist eine KI-gestützte Bestell- und Betriebsplattform (Cloud-SaaS) für kleine Liefer-Restaurants. Eine KI nimmt Telefonbestellungen an; ein Kern führt jede Bestellung durch Anruf, Küche, Fahrer und Abrechnung. Die Handannahme ruft denselben Kern-Befehl `createOrder` auf wie Telefon-KI und Website.

Erfolg an der Annahme heißt: keine Rechenfehler, keine verlorenen Zettel, keine Schreibfehler in Adressen (die drei heutigen Schmerzpunkte aus FA-05), und eine Aushilfe legt am ersten Abend ohne Einweisung eine Lieferbestellung an.

## Positioning

Der Server rechnet und prüft, der Mensch an der Annahme entscheidet. Summen, Liefergebühr, Liefergebiet, Mindestbestellwert und Status kommen aus deterministischem Code; die Annahme darf bewusst Ausnahmen machen (außerhalb des Liefergebiets liefern, unter Mindestbestellwert anlegen, trotz Annahmestopp anlegen), ohne Begründung, aber protokolliert. Ein Kassensystem mit Bestellmaske kann diesen Mechanismus nicht wahrheitsgemäß behaupten, weil es dieselbe Bestellung nicht mit der Telefon-KI und der Website über einen gemeinsamen Kern teilt.

## Operating Context

- **Ist-Ablauf heute:** Zettel mit Durchschlag (Kohlepapier), Summe von Hand gerechnet, ein Exemplar bleibt an der Annahme, eines wandert durch die Küche (FA-05).
- **Speisekarte mit Artikelnummern:** Gerichte haben Nummern, oft mit Buchstaben-Zusatz („23", „23a", „23b"); am Tresen wird in Nummern gesprochen. Jeder Artikel hat mindestens eine Variante (Größe); Extras haben einen Aufpreis je Variante (FA-12).
- **Drei Bestellarten im Piloten:** Lieferung, Abholung nach Anruf, Mitnehmen am Tresen (sofort bar bezahlt, der kassierenden Person zugeordnet). „Hier essen" gehört nicht dazu.
- **Liefergebiet:** Zonen als Liste von PLZ und/oder Ortsteilen; je Zone Lieferzeit, Liefergebühr, Mindestbestellwert. Zuordnung macht der Server; passt eine Adresse auf keine oder mehrere Zonen, wählt die Annahme (FA-17).
- **Zeit:** Liefer- und Abholzeit nur aus dem Zeitraster (Standard Lieferung 15 Min bis 2 Std, Abholung 10 bis 60 Min) oder als konkrete Uhrzeit (dann Vorbestellung). Kein Freitext.
- **Internetausfall:** Im Piloten steigt das Personal sofort auf Papier um, ohne Nachtrag; laufende Bestellungen bleiben am Gerät abrufbar; eine technische Warteschlange bleibt als Sicherheitsnetz (FA-14).
- **Stammkunde:** Erkennung nur über die Rufnummer, nie über die Stimme; hinterlegte Adresse wird nie still übernommen, sondern bestätigt (FA-02). Kundeneintrag nur, wenn bei „Adresse merken? — Kunde gefragt" Ja gewählt wurde.
- **Gerät:** Android-Tablet um 11 Zoll, quer, ≈ 1280 × 800 CSS-px (Beispiel Galaxy Tab A9+; genaues Modell offen, Q53), Chrome-PWA, angemeldet mit PIN auf registriertem Gerät; Bon-Drucker im Laden. Querformat ist der Hauptfall, Hochformat darf nicht unmöglich sein. Das Handgerät um 6 Zoll ist nicht mehr Standard der Annahme, bleibt aber die Dichte für Küche, Fahrer und kleine Bildschirme (ADR 0030, 2026-10-16). *Offen:* Druckweg, da das Handgerät mit eingebautem Drucker entfällt (Q53).

## Capabilities and Constraints

- Beträge kommen immer vom Server. Ohne Verbindung darf ein Betrag nur als **„ca."** gezeigt werden.
- Jeder Zustand braucht Text, Symbol und Farbe; Bestellstatus mindestens: neu, wartet, abgelehnt, storniert, Vorbestellung.
- Jeder Screen kennt: leer, laden, offline (dauerhaft sichtbar), vom Server abgelehnt (nie lautlos), Fehler, jeweils hell und dunkel.
- Keine Personendaten in Logs, Fehlermeldungen, URLs. Beispiele nur mit erkennbar erfundenen Daten (Rufnummern `+49 30 23125 xxx`).
- Keine neuen Abhängigkeiten, keine externen Icon-Pakete, keine Emojis als Symbole; Schrift frei lizenziert (OFL/Apache) und selbst gehostet. Ausgangswert Atkinson Hyperlegible Next/Mono; jede Stimmung darf eine eigene Schrift vorschlagen, die nicht auf der Liste überstrapazierter Schriften steht; nach Sirats Wahl gilt sie. Im Produktcode ist eine neue Schrift eine neue Abhängigkeit und eine Rückfrage an Sirat (ADR 0030, 2026-10-16).
- Rechte: Die Annahme darf „momentan aus" schalten, Artikel archivieren, Zonen-Lieferzeit und Abholzeit **nur für heute** ändern. Preise, Zeitraster, Gebühren und Mindestbestellwert ändert nur der Inhaber.
- *Offen:* lokaler Bon-Druck ohne Internet (Q8), fiskalische Behandlung bei Ausfall (Q2), Kartenzahlung am Tresen (Q2), Reichweite des Adress-Vorlesens (Q10).

## Brand Commitments

- Wortmarke **„fluvo"** (klein geschrieben). Markenton **Petrol `#02A7A7`** in Logo und App-Icon; darüber hinaus ist die Palette frei.
- Ton: **ruhig, verlässlich, schnell**. Keine Werbesprache, keine Witze bei Geld, Fehlern oder Datenschutz.
- Oberflächensprache Deutsch; Beträge in Euro mit Komma („12,50 €").
- Die Restaurant-Website trägt das Erscheinungsbild des jeweiligen Restaurants, nicht das von fluvo.

## Evidence on Hand

- Abgenommene Anwendungsfälle: `docs/konzept/anwendungsfaelle/FA-05-annahme-von-hand.md`, `FA-12-speisekarte-und-preise.md`, `FA-17-lieferzonen-und-lieferzeit.md`, `FA-14-internetausfall.md`, `FA-02-stammkunde.md`.
- Es gibt **keine** echte Speisekarte, **keine** Fotos von Gerichten, **keinen** freigegebenen Restaurantnamen, **keine** Nutzungszahlen, **keine** Kundenstimmen. Nichts davon darf erfunden werden. Beispielinhalte in Entwürfen sind erkennbar synthetisch (z. B. „Pizza Beispiel", „Musterstraße 12", `+49 30 23125 201`).
- Der Name des Pilot-Restaurants wird in keinem Artefakt genannt.

## Product Principles

1. **Der Server rechnet, der Mensch entscheidet.** Summen, Zonen, Status kommen vom Server; Ausnahmen trifft die Annahme bewusst, ohne Begründung, mit Protokolleintrag.
2. **Nichts geschieht lautlos.** Ablehnung durch den Server, Offline, fehlender Zonenwert, übersteuerter Annahmestopp sind immer sichtbar und benannt.
3. **Ohne Schulung im Stoßgeschäft.** Einhändig, mit Telefon am Ohr, in wenigen Schritten; jeder Schritt sagt, was als Nächstes fehlt.
4. **Eine Wahrheit, ein Wort.** Eine Speisekarte, ein Begriff je Sache auf allen Oberflächen (Bestellart, Liefergebiet, Vorbestellung, momentan aus).
5. **Sparsam mit Personendaten.** Nur erfassen, was die Bestellung braucht; merken nur nach ausdrücklichem Ja.

## Accessibility & Inclusion

- **WCAG 2.2 AA** auf allen Oberflächen (fluvo-Standard; strenger als Impeccables 2.1 AA). Kontrast berechnet: Text ≥ 4,5:1, große Schrift, UI-Grafik und Zustandsfarben ≥ 3:1, in hell und dunkel.
- Tippziele **≥ 48 px** auf Handgerät und Tablet (strenger als Impeccables 44 px, begründet mit Stress, einer freien Hand und fettigen Fingern); Abstand zwischen Zielen ≥ 8 px (ADR 0030, 2026-10-16).
- Funktioniert ab **360 px** Breite und bei 200 % Textgröße ohne waagrechtes Scrollen; dazu das Annahme-Tablet quer (1280 × 800) und hoch (800 × 1280), auch mit offener Bildschirmtastatur (ADR 0030, 2026-10-16).
- Zustände nie nur über Farbe: immer Farbe + Text + Symbol.
- Bedienbar mit TalkBack und mit externer Tastatur; Zustandswechsel werden angesagt.
- Leichte Sprache in Bedienelementen: Aushilfen, teils mit Deutsch als Zweitsprache.
