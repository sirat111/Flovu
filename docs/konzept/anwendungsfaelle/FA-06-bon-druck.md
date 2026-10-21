# FA-06: Bon wird gedruckt — und was passiert, wenn nicht (Lieferung: zwei Exemplare)

- **Status:** mit Sirat durchgegangen — **nicht abgenommen** (nur Nachträge eingearbeitet)
- **Stand:** 2026-10-06

| | |
|---|---|
| **Ziel** | Zu jeder angelegten Bestellung wird ein Bon mit allen Daten gedruckt — bei einer **KI-Bestellung erst, nachdem die Annahme das Signal quittiert hat** (spätestens **2 Minuten** nach Eingang druckt der Bon trotzdem), bei einer **von Hand angelegten** Bestellung **sofort** (gilt als direkt quittiert). Bei **Lieferung** in **zwei Exemplaren** desselben Bons (eines bleibt an der Annahmestation, eines geht mit dem Fahrer und danach an den Kunden), bei Abholung/Mitnehmen in **einem** Exemplar; der Bon trägt die Kundenrufnummer (kein Fahrer-QR im ersten Piloten), bei Vorbestellung deutlich gekennzeichnet. Gelingt der Druck nicht, bleibt das für die Annahme sichtbar — keine Bestellung verschwindet ohne Bon. |
| **Akteur** | Annahme, Koch |
| **Auslöser** | Eine Bestellung wurde angelegt (Status **Eingegangen**) — durch die KI (FA-01) oder von Hand (FA-05). |
| **Vorbedingungen** | Das Restaurant hat einen gekoppelten Drucker, der ihm zugeordnet ist. Ein Annahme-Gerät ist angemeldet und kann signalisieren (Ton/Anzeige). Die Bestellung ist angelegt, mit Bestellart und (bei Lieferung) Adresse und Kundenrufnummer. |
| **Nachbedingungen** | Ein Bon liegt gedruckt vor, mit allen Daten der Bestellung. Bei einer **KI-Bestellung** ging dem Druck eine **Quittierung** der Annahme voraus **oder** der Bon wurde nach **2 Minuten** unquittiert gedruckt (mit Hinweis an der Annahme); die Bestellung ist danach als **quittiert** vermerkt. Bei **Lieferung** liegen **zwei Exemplare** desselben Bons vor (unterscheidbar „Station" / „Fahrer/Kunde") mit Kundenrufnummer und **ohne Fahrer-QR**, bei **Abholung/Mitnehmen** **ein** Exemplar (mit Kundenrufnummer), bei **Vorbestellung** deutlich als „Vorbestellung" mit Wunschzeit gekennzeichnet. Konnte nicht gedruckt werden, zeigt die Annahme eine Warnung „Bon nicht gedruckt". |

## Ist-Ablauf heute

1. Die Bestellung wird auf einen Zettel **mit Durchschlag** (Kohlepapier) geschrieben.
2. Ein Exemplar bleibt an der Station (Annahme) als **Kontrolle**, das andere wird durch die Küche gereicht.
3. Der Zettel durchläuft mehrere Stationen; abgestimmt wird durch Zuruf — kein festes Verfahren.

> Das an der Annahme verbliebene Exemplar ist heute die einzige Kontrolle darüber, was gefahren wurde. Für **Lieferungen** druckt fluvo dieses zweite Exemplar wieder (zwei Bons); der Fahrer nimmt sich sein Exemplar an der Station, so weiß die Annahme, **wer was gefahren hat**. Das ersetzt für Lieferungen „ein Exemplar, Kontrolle im System". Für **Abholung/Mitnehmen** bleibt es bei **einem** Exemplar; die Kontrolle liegt dort im **System** (FA-16).

> Die **Stations-Exemplare werden am Abend gesammelt** und aufbewahrt. Damit liegt das Stations-Exemplar mit **Name, Adresse und Rufnummer** dauerhaft auf **Papier außerhalb der Löschfunktion** des Systems — Aufbewahrungsfrist und Vernichtung gehören ins **Löschkonzept** ([OFFEN] Q10, Anwalt) und in die **Einweisung** beim Onboarding (FA-20).

## Normalablauf (Lieferung, KI-Bestellung mit Quittierung)

1. Eine Liefer-Bestellung wird von der **KI** angelegt (FA-01), Status **Eingegangen**; sie ist zunächst **„neu/unquittiert"**. (Eine **von Hand** angelegte Bestellung (FA-05) gilt als **direkt quittiert** → weiter bei Schritt 4, Druck sofort — Ausnahme 1c.)
2. Das **Annahme-Gerät signalisiert** den Eingang: **Ton** + **Anzeige „Neue Bestellung"** mit **Zeitknöpfen** aus dem Raster (z. B. 30 · 45 · 1 Std); die **von der KI genannte Zeit** ist **vorausgewählt und markiert** („KI hat 45 Min genannt", FA-01; Anzeige → K10). Das Signal wiederholt sich bis zur Quittierung — längstens bis zur 2-Minuten-Grenze (Ausnahme 2a).
3. Ein Mitarbeiter **quittiert, indem er eine Zeit antippt**. **Erst dieses Antippen** löst den Druck aus (nicht das Anlegen). Wählt er eine **längere** Zeit als die von der KI genannte, erscheint der Hinweis „Kunde hat 45 Min gehört" — **keine** automatische Kundennachricht im Piloten (Rückruf entscheidet das Personal).
4. Das System erstellt den Bon mit allen Daten: Bestellnummer, Uhrzeit, **die gewählte/bestätigte Zeit**, Positionen mit Optionen und Hinweisen, Summe, Lieferadresse und **Rufnummer des Kunden** (der Fahrer ruft damit an). Zusätzlich stehen auf dem Bon die **Notiz** der Bestellung (freie Anweisung an Küche/Fahrer) und — bei bekanntem Lieferort (FA-24) — der **Fahrer-Hinweis** (z. B. „Tor 2, beim Pförtner"). (Die **Zahlart** steht **nicht** auf dem Bon — für Lieferungen wird im ersten Piloten ohnehin **keine Zahlart und kein Zahlungseingang** im System erfasst, ADR 0008.)
5. Bei **Lieferung** druckt der Drucker des Restaurants **zwei Exemplare** desselben Bons, **unterscheidbar gekennzeichnet** „Station" / „Fahrer/Kunde" (Layout → K10): eines bleibt an der **Annahmestation**, eines geht mit dem **Fahrer** und danach an den **Kunden**. Ein **Fahrer-QR** wird im ersten Piloten **nicht** gedruckt; er kommt mit der Fahrer-App wieder (FA-08, zurückgestellt).
6. Der Koch nimmt einen Bon und arbeitet danach auf Papier (Führung durch die Küche, FA-07, **entfällt im Piloten** — keine Küchen-Status).
7. Das System vermerkt die Bestellung als **quittiert** und den Bon als **gedruckt** (beide Exemplare).

## Ausnahmeabläufe

- **1a. Abholung / Mitnehmen** (zweigt von Schritt 1 ab): Der Bon wird als **ein** Exemplar gedruckt — kein zweites Stations-Exemplar (kein Fahrer, keine Zuordnung nötig), ebenfalls mit **Kundenrufnummer** und ohne Fahrer-QR. Bei einer KI-Bestellung gilt Signal → Quittierung → Druck; von Hand (FA-05) direkt quittiert. Endet in: ein Bon, Rest wie Normalablauf.
- **1b. Vorbestellung** (zweigt von Schritt 1 ab): Bei einer **KI-Vorbestellung** gibt es **keine Zeitknöpfe** — die Zeit **ist** die Wunschzeit; die Annahme quittiert per **„OK"**, danach **Druck** (spätestens nach 2 Minuten, Ausnahme 2a); der Bon ist deutlich als **„Vorbestellung"** mit **Wunschzeit** gekennzeichnet. Eine von Hand angelegte Vorbestellung (FA-05) gilt als direkt quittiert → Bon **sofort**. Ist die Vorbestellung eine **Lieferung**, gelten die zwei Exemplare; sonst ein Exemplar. **Zur Fälligkeit wird kein zweiter Bon gedruckt**; das Restaurant behält die Vorbestellung über den Annahme-Bildschirm im Blick (FA-05/K10). Endet in: gekennzeichneter Bon liegt vor.
- **1c. Von Hand angelegte Bestellung (FA-05) — direkt quittiert** (zweigt von Schritt 1 ab): Eine von der Annahme von Hand angelegte Bestellung gilt als **direkt quittiert**. Es gibt **kein** Signal und **keinen** extra Quittierungsschritt — der Bon wird **sofort** beim Anlegen erstellt und gedruckt (weiter bei Schritt 4). Endet in: Bon sofort gedruckt.
- **2a. Nicht quittiert nach 2 Minuten — Notdruck mit KI-Zeit** (zweigt von Schritt 2 ab): Tippt **niemand** innerhalb von **2 Minuten** nach Eingang eine Zeit an, wird der Bon **trotzdem gedruckt**, mit **Hinweis/Warnung an der Annahme** „unquittiert gedruckt". Der Notdruck trägt die **von der KI genannte Zeit** (`quoted_minutes`, FA-01) — es wurde keine andere gewählt. Bis zur Grenze signalisiert das Gerät weiter (2 Minuten → K8). Endet in: Bon gedruckt (mit KI-Zeit), Bestellung als „unquittiert gedruckt" markiert, Hinweis sichtbar.
- **4a. Drucker offline / Papier leer / Deckel offen** (zweigt von Schritt 5 ab): Der Druck gelingt nicht. Die Annahme bekommt eine **Push-Meldung in der App** mit dem Grund und der betroffenen Bestellung; die Anzeige einer technischen Störung (Drucker, KI, Verbindung) ist **Pflicht** (auch FA-13, FA-14, FA-22). Endet in: sichtbare Push-Meldung „Bon nicht gedruckt"; Bestellung nicht verloren; Nachdruck über 4d.
- **4b. Internet fällt im Laden aus** (zweigt von Schritt 5 ab): → **FA-14**. Ob und wie der Bon dann lokal gedruckt wird, hängt an **Q8 / Risikotest AP-002** und ist offen. Endet in: siehe FA-14; nichts wird stillschweigend als gedruckt vermerkt.
- **4c. Wiederholtes Auslösen (doppelter Druck)** (zweigt von Schritt 5 ab): Je Bestellung und Bon-Art entstehen genau die **vorgesehenen Exemplare** (Lieferung zwei, sonst eines); ein wiederholtes Auslösen — auch eine **doppelte Quittierung** — erzeugt **keinen** weiteren Ausdruck. Endet in: nur die vorgesehenen Exemplare.
- **4d. Nachdruck** (zweigt von Schritt 7 ab): Ein Bon geht verloren oder ist unleserlich; das Personal löst ausdrücklich einen **Nachdruck** aus, der als Aktion des Personals dokumentiert wird. **Der Nachdruck gilt je Exemplar** — bei Lieferung kann ein **einzelnes** Exemplar (Station oder Fahrer/Kunde) nachgedruckt werden. Endet in: erneuter Bon (das nachgedruckte Exemplar), protokolliert.
- **4e. Geänderter Bon — auf Anforderung der Annahme** (ausgelöst durch eine Bearbeitung in **FA-11**): Wird eine Bestellung von Hand geändert, ist der **Systemeintrag Pflicht** (FA-11); der geänderte Bon wird aber **nicht automatisch** gedruckt: fluvo **bietet** der Annahme den Druck an („Geänderten Bon drucken"), und die Annahme **druckt ihn** oder **ergänzt stattdessen den alten Zettel in der Küche handschriftlich** (Schaltfläche → K10). **Wird gedruckt**, ist der Bon **deutlich als „GEÄNDERT" gekennzeichnet**, damit die Küche nicht doppelt kocht. Der geänderte Bon ist eine eigene **Bon-Art**; 4c bleibt gültig. Bei **Lieferung** wird er — wie der Erst-Bon — in **zwei Exemplaren** gedruckt, bei Abholung/Mitnehmen in **einem** (ADR 0008). **Ausnahme:** Ändert sich der **Betrag** einer **Lieferung** mit **bereits gedrucktem Bon**, ist das Anbieten **nicht** frei wegklickbar — es erscheint ein **Pflicht-Hinweis** „Betrag geändert: alt → neu. Fahrer-Bon neu drucken?" mit „Drucken" / „Fahrer anders informiert"; die Wahl wird als `order.reprint_decision` **protokolliert** (ADR 0008; FA-11). Endet in: Systemeintrag erfolgt; geänderter Bon auf Anforderung gedruckt (bei Lieferung zwei Exemplare) **oder** alter Zettel handschriftlich ergänzt; bei Betragsänderung Wahl getroffen und protokolliert.
- **4f. Storno: Anzeige im Log statt Storno-Bon** (ausgelöst durch einen Storno in **FA-11**): Wird eine Bestellung storniert, wird **kein Storno-Bon gedruckt** (ersetzt ADR 0007, siehe ADR 0009). Es gibt **keine eigene Storno-Anzeige** — der Storno ist wie jede Änderung in der **Bestellübersicht / im Log** sichtbar (mit Grund, z. B. „Kunde hat storniert"); die Küche wird per **Zuruf** informiert (FA-11). Endet in: kein Ausdruck; der Storno ist in der Übersicht/im Log sichtbar.

## Darf nicht

- Es wird **kein** Bon je **Küchenstation** gedruckt und **kein** Küchendisplay bedient — die Küche arbeitet auf **einem** Bon, unabhängig von der Zahl der Exemplare.
- Bei **Lieferung** wird das **zweite Exemplar** (Stations-Exemplar) **gedruckt** (ersetzt „ein Exemplar, Kontrolle im System", ADR 0008). Bei **Abholung/Mitnehmen** wird **kein** zweites Exemplar gedruckt.
- Im ersten Piloten wird **kein Fahrer-QR** gedruckt — bei keiner Bestellart; er kommt mit der Fahrer-App wieder (FA-08, ADR 0008).
- Der Bon einer **KI-Bestellung** wird **nicht vor der Quittierung** gedruckt — außer die **2-Minuten-Grenze** ist erreicht; dann druckt er **mit Hinweis „unquittiert gedruckt"**.
- Eine **unquittierte** KI-Bestellung bleibt **nicht lautlos** liegen: Das Gerät signalisiert, bis quittiert wird oder die 2 Minuten ablaufen.
- Eine **von Hand** angelegte Bestellung wartet **nicht** auf ein Signal/eine Quittierung — sie druckt sofort.
- Eine Bestellung bleibt **nicht ohne sichtbaren Hinweis** ohne Bon; ein fehlgeschlagener Druck wird der Annahme angezeigt.
- Ein wiederholt verarbeiteter Auftrag erzeugt **keinen** Ausdruck über die vorgesehenen Exemplare hinaus; ein weiterer Bon entsteht nur durch ausdrücklichen Nachdruck (je Exemplar).
- Ein Bon eines Restaurants geht **nur** an dessen Drucker ([FEST 4]).

## Regeln und Zahlen

| Regel / Anforderung | Stufe | Quelle |
|---|---|---|
| Ein Bon je Bestellung mit allen Daten für die Küche, kein Bon je Küchenstation, kein Küchendisplay | [ENTSCHIEDEN Sirat] | — |
| Bon einer **KI-Bestellung** druckt **erst nach Quittierung**: Gerät signalisiert (Ton + Anzeige „Neue Bestellung" mit **Zeitknöpfen**), die Annahme **quittiert durch Antippen einer Zeit**, dann Druck mit der **gewählten Zeit**. Die **von der KI genannte Zeit** ist vorausgewählt/markiert; eine längere Wahl zeigt „Kunde hat X Min gehört", **keine** automatische Kundennachricht im Piloten | [ENTSCHIEDEN Sirat] | — |
| **2 Minuten** ohne Quittierung → Bon druckt **trotzdem**, mit Hinweis „unquittiert gedruckt", und trägt die **von der KI genannte Zeit** (`quoted_minutes`); bis dahin signalisiert das Gerät weiter | [ENTSCHIEDEN Sirat] | 2 Min → K8 |
| **Vorbestellung**: keine Zeitknöpfe (Zeit = Wunschzeit), Quittierung per „OK"; kein zweiter Bon zur Fälligkeit | [ENTSCHIEDEN Sirat] | — |
| **Von Hand** angelegte Bestellung (FA-05) gilt als **direkt quittiert** → Bon sofort, kein Signal | [ENTSCHIEDEN Sirat] | — |
| **Bei Lieferung zwei Exemplare** desselben Bons (Station + Fahrer/Kunde); bei Abholung/Mitnehmen **ein** Exemplar | [ENTSCHIEDEN Sirat] | ADR 0008 |
| **Kein Fahrer-QR** im ersten Piloten (bei keiner Bestellart); kommt mit der Fahrer-App wieder (FA-08) | [ENTSCHIEDEN Sirat] | ADR 0008 |
| Die zwei Liefer-Exemplare sind unterscheidbar gekennzeichnet „Station" / „Fahrer/Kunde" | [ENTSCHIEDEN Sirat] | Layout K10 |
| Kundenrufnummer steht auf dem Bon — bei Lieferung (der Fahrer ruft damit an) **und** bei Abholung/Mitnehmen | [ENTSCHIEDEN Sirat] | — |
| Auf dem Bon stehen zusätzlich die **Notiz** der Bestellung und — bei bekanntem Lieferort — der **Fahrer-Hinweis** | [ENTSCHIEDEN Sirat] | FA-24 |
| Nachdruck und Doppeldruck-Regel gelten **je Exemplar** | [STACK] | ADR 0008; Skill fluvo-printing |
| Aufbewahrung und Vernichtung des Stations-Exemplars (Name, Adresse, Rufnummer — außerhalb der Löschfunktion) | [OFFEN] Q10 | Löschkonzept / Einweisung FA-20; ADR 0008 |
| Je Bestellung die vorgesehenen Exemplare; kein Ausdruck darüber hinaus durch wiederholtes Auslösen | [STACK] | Skill fluvo-printing (Idempotenz); Briefing §5.3 |
| Nicht bestätigter Druck erscheint als Warnung an der Annahme (nichts verschwindet lautlos) | [STACK] | Skill fluvo-printing |
| Nachdruck ist eine ausdrückliche, protokollierte Aktion des Personals | [STACK] | Skill fluvo-printing |
| **Geänderter Bon** als eigene Bon-Art (nach FA-11): wird der Annahme **zum Druck angeboten**, **nicht automatisch** gedruckt — sie druckt ihn oder ergänzt den alten Küchenzettel handschriftlich (Systemeintrag bleibt Pflicht, FA-11) | [ENTSCHIEDEN Sirat] | — |
| Wird der geänderte Bon gedruckt, ist er **deutlich als „GEÄNDERT" gekennzeichnet**; bei Lieferung **zwei Exemplare**, sonst eines | [ENTSCHIEDEN Sirat] | ADR 0008; K10 |
| **Betragsänderung** einer **Lieferung** mit **bereits gedrucktem Bon** → **nicht wegklickbarer** Pflicht-Hinweis „Betrag geändert: alt → neu. Fahrer-Bon neu drucken?" („Drucken" / „Fahrer anders informiert"); Wahl als `order.reprint_decision` protokolliert. Ohne Betragsänderung / bei Abholung/Mitnehmen: kein Pflicht-Hinweis | [ENTSCHIEDEN Sirat] | ADR 0008; FA-11 |
| **Kein Storno-Bon** und **keine eigene Storno-Anzeige** — der Storno ist in der **Bestellübersicht / im Log** sichtbar, Küche per Zuruf (FA-11) | [ENTSCHIEDEN Sirat] | ADR 0009 (ersetzt ADR 0007) |
| Ein fehlgeschlagener Druck / eine technische Störung (Drucker, KI, Verbindung) wird als **Push in der App** angezeigt; die Anzeige ist **Pflicht** | [ENTSCHIEDEN Sirat] | — |
| Bon offline drucken (ohne Internet) | [OFFEN] Q8 | open-questions.md Q8 / Risikotest AP-002 |
| Nach wie vielen Sekunden ohne Bestätigung die Warnung erscheint | [OFFEN] | Frage an Sirat / K8 |

**[Nachtrag 2026-10-21, AP-068 — Quittieren gebaut, vorerst ohne Zeitwahl und ohne Bon]:** [ENTSCHIEDEN Sirat 2026-10-21, Planfreigabe [AP-068](../../arbeitspakete/AP-068-quittieren.md)] Im Piloten quittiert die Annahme eine KI-Bestellung **mit einem Tipp ohne Zeitwahl** — abweichend von Schritt 2/3, der Regel „quittiert durch Antippen einer Zeit" und FA-06-T16/T17/T18, die damit vorerst nicht gelten. Gebaut ist das Merkmal `orders.acknowledged` mit dem Ereignis `order.acknowledged` (Payload leer, actor = Mitarbeiter-ID); `confirmed_minutes` kommt mit L37 als **optionales** Feld im selben Ereignis. Der **Bon-Druck** beim Quittieren, der 2-Minuten-Notdruck und das Signal kommen mit dem Druck (AP-002); bis dahin löst Quittieren keinen Druck aus. **Von Hand angelegte Bestellungen** (1c) erzeugen **kein** eigenes `order.acknowledged`, sondern werden mit `acknowledged: true` in `order.created` angelegt — die manuelle Route setzt das Merkmal, der Kern verzweigt nicht nach Kanal (Regel 3). „Unquittiert gedruckt" (2a) wird ein **eigenes, unabhängiges** Merkmal mit eigenem Ereignis, kein dritter Wert von `acknowledged` (ADR [0010](../../decisions/0010-bon-nach-quittierung-hier-essen-raus-nie-abgeholt.md), Nachtrag 2026-10-21; K3).

## Testszenarien

| Szenario | Eingabe / Setup | Erwartetes Ergebnis | Darf nicht | Prüfung |
|---|---|---|---|---|
| FA-06-T1 · Standardfall Lieferung (KI, quittiert) | KI-Liefer-Bestellung, Gerät signalisiert, Annahme **quittiert**, Drucker online | Druck **erst nach Quittierung**: **zwei Exemplare**, gekennzeichnet „Station" / „Fahrer/Kunde", mit allen Daten und Kundenrufnummer, **ohne** Fahrer-QR; Bestellung als quittiert vermerkt | Druck vor Quittierung; nur ein Exemplar; QR auf dem Bon; Rufnummer/Kennzeichnung fehlt | manuell am Gerät + automatisch |
| FA-06-T2 · Notdruck nach 2 Minuten mit KI-Zeit (Grenzfall) | KI-Bestellung, KI nannte 45 Min; niemand tippt eine Zeit an; Uhr (hereingereicht) läuft über 2 Minuten | Bon druckt **trotzdem** nach 2 Minuten, **Hinweis „unquittiert gedruckt"**, trägt die **KI-Zeit (45 Min)**; Gerät signalisierte bis dahin | Bon bleibt ungedruckt; Druck ohne Hinweis; andere als die KI-Zeit; Signal verstummt vor Ablauf | automatisch (Uhr hereingereicht) |
| FA-06-T3 · Von Hand angelegt → Bon sofort | Annahme legt Bestellung von Hand an (FA-05) | Bon **sofort** gedruckt (direkt quittiert), **kein** Signal, **kein** extra Quittierungsschritt | Warten auf Signal/Quittierung | manuell + automatisch |
| FA-06-T4 · Doppelte Quittierung (Grenzfall) | Dieselbe KI-Bestellung **zweimal** quittiert | Nur die vorgesehenen Exemplare, kein weiterer Ausdruck | Zweiter Bon-Satz durch doppelte Quittierung | automatisch |
| FA-06-T5 · Standardfall Abholung (KI, quittiert) | KI-Abhol-Bestellung, Annahme quittiert | **Ein** Exemplar nach Quittierung (kein Stations-Exemplar, kein Fahrer-QR), **mit Kundenrufnummer** | Zweites Exemplar; Fahrer-QR; Rufnummer fehlt | manuell + automatisch |
| FA-06-T6 · Vorbestellung (KI, „OK" statt Zeitknöpfe) | KI-Vorbestellung Wunschzeit 19:00, Annahme bestätigt per **„OK"** | **Keine** Zeitknöpfe; Bon nach „OK" (spätestens 2 Min), deutlich „Vorbestellung 19:00" (bei Lieferung zwei Exemplare); **kein** zweiter Bon zur Fälligkeit | Zeitknöpfe anbieten; Kennzeichnung fehlt; zweiter Bon zur Fälligkeit; Druck vor „OK"/ohne 2-Min-Regel | manuell + automatisch |
| FA-06-T7 · Drucker offline (Grenzfall) | Bestellung angelegt, Drucker offline/Papier leer | **Push-Meldung** „Bon nicht gedruckt" mit Grund (Anzeige **Pflicht**); Bestellung bleibt bekannt | Bestellung verschwindet ohne Hinweis; Störung verschluckt | manuell + automatisch |
| FA-06-T8 · Wiederholtes Auslösen (Grenzfall doppelt) | Druck-Auslöser derselben Liefer-Bestellung zweimal | Nur die zwei vorgesehenen Exemplare, kein weiterer Ausdruck | Drittes Exemplar ohne Nachdruck | automatisch |
| FA-06-T9 · Nachdruck einzelnes Exemplar | Personal löst Nachdruck des Stations-Exemplars einer Lieferung aus | Erneut das eine Exemplar, Nachdruck protokolliert; nicht beide erneut | Nachdruck unprotokolliert; beide Exemplare erneut | manuell + automatisch |
| FA-06-T10 · Geänderter Bon Lieferung, auf Anforderung (nach FA-11) | Liefer-Bestellung von Hand geändert (FA-11), Annahme **löst Druck aus** | Geänderter Bon **auf Anforderung**, deutlich **„GEÄNDERT"**, in **zwei Exemplaren** wie der Erst-Bon | Automatischer Druck; ununterscheidbar; nur ein Exemplar; Küche kocht doppelt | manuell + automatisch |
| FA-06-T11 · Geänderter Bon Abholung, auf Anforderung (nach FA-11) | Abhol-Bestellung von Hand geändert, Annahme löst Druck aus | Geänderter Bon **auf Anforderung**, **„GEÄNDERT"**, in **einem** Exemplar | Automatischer Druck; zweites Exemplar; unmarkiert | manuell + automatisch |
| FA-06-T12 · Geänderter Bon nicht gedruckt (nach FA-11) | Bestellung geändert (FA-11), Annahme **druckt nicht** und ergänzt den alten Zettel handschriftlich | Systemeintrag erfolgt (Pflicht, FA-11); **kein** erzwungener Ausdruck durch FA-06 | Geänderten Bon automatisch drucken | manuell + automatisch |
| FA-06-T13 · Storno: sichtbar im Log statt Bon (nach FA-11) | Bestellung storniert (FA-11), Kundenstorno mit Grund | Storno in **Bestellübersicht / Log** sichtbar (mit Grund); **keine eigene Anzeige**, **kein Storno-Bon**; Küche per Zuruf | Storno-Bon drucken | manuell + automatisch |
| FA-06-T14 · Internet weg | Verbindung getrennt beim Anlegen | Verhalten nach FA-14; kein stiller „gedruckt"-Vermerk; lokaler Druck hängt an Q8 | Bon gilt fälschlich als gedruckt | manuell (mit echtem Drucker, AP-002) |
| FA-06-T15 · Zwei-Restaurant-Fall | Restaurant A und B, je eigener Drucker; Bestellung von B | Bon von B geht nur an B's Drucker; A druckt ihn nicht | Bon auf fremdem Drucker | automatisch |
| FA-06-T16 · Quittieren = Zeit wählen, Bon trägt die Zeit | KI-Liefer-Bestellung, KI nannte 45 Min; Annahme tippt **45 Min** an | Quittierung = Antippen; Bon druckt **erst danach**, trägt die **gewählte Zeit (45 Min)**; die KI-Zeit war vorausgewählt/markiert | Druck ohne Zeitwahl; Bon ohne Zeit; KI-Zeit nicht vorausgewählt | manuell am Gerät + automatisch |
| FA-06-T17 · Längere Zeit gewählt → Hinweis, keine Kundennachricht | KI nannte 45 Min; Annahme tippt **1 Std** an | Hinweis „Kunde hat 45 Min gehört"; Bon trägt 1 Std; **keine** automatische Kundennachricht (Rückruf entscheidet das Personal) | Automatische Kundennachricht; Hinweis fehlt | manuell + automatisch |
| FA-06-T18 · Doppelte Quittierung / Zeit zweimal angetippt (Grenzfall) | Dieselbe KI-Bestellung: Zeit zweimal angetippt | Nur die vorgesehenen Exemplare mit der **ersten** gewählten Zeit; kein zweiter Bon-Satz (Idempotenz, 4c) | Zweiter Bon durch doppeltes Antippen; Zeit überschreiben | automatisch |
| FA-06-T19 · Pflicht-Hinweis bei Betragsänderung gedruckter Liefer-Bon (nach FA-11) | Liefer-Bestellung, Bon bereits gedruckt (25,00 €); Annahme ändert so, dass der Betrag auf 32,50 € steigt | **Nicht wegklickbarer** Hinweis „Betrag geändert: 25,00 € → 32,50 €. Fahrer-Bon neu drucken?" mit „Drucken" / „Fahrer anders informiert"; Wahl als `order.reprint_decision` (`printed` \| `driver_informed`, actor-ID, personenfrei) protokolliert. Bei **gleichem** Betrag bzw. Abholung/Mitnehmen **kein** solcher Hinweis | Hinweis wegklickbar/überspringbar; Wahl nicht protokolliert; Pflicht-Hinweis bei gleichem Betrag oder bei Abholung/Mitnehmen | manuell am Gerät + automatisch |

## Rückverfolgung

- **Prozessschritt:** P? „Bestellung angelegt → (KI: signalisieren → quittieren) → Bon drucken" (K2 noch offen)
- **Zustandsübergänge:** keiner am Bestellstatus — der Druck ändert ihn nicht; er ist Folge von **Eingegangen** (`order.created`). Die Bestellung trägt das **Merkmal „quittiert"** (3-Wert: unquittiert → quittiert | unquittiert gedruckt nach 2 Minuten; Merkmal, kein Zustand, K3). Die Quittierung **trägt die gewählte Zeit** (`confirmed_minutes`); der Notdruck trägt die **von der KI genannte Zeit** (`quoted_minutes`). *(Unstimmigkeit angemeldet: `orders.acknowledged` ist in K5 ein Ja/Nein und bildet den dritten Wert „unquittiert gedruckt" nicht ab — K5-Befund.)* **[Nachtrag 2026-10-21, AP-068]:** Befund entschieden — `acknowledged` bleibt Ja/Nein, „unquittiert gedruckt" wird ein unabhängiges Merkmal mit eigenem Ereignis (siehe Nachtrag unter „Regeln und Zahlen", K3).
- **Technische Anwendungsfälle:** TU-? (Eingangssignal, Quittierung, **2-Minuten-Timer** mit hereingereichter Uhr, Druckauftrag anlegen, Drucker-Abfrage, Bestätigung/Warnung, Nachdruck **je Exemplar**, Exemplar-Anzahl je Bestellart; Zuordnung in K7). QR-Erzeugung entfällt im ersten Piloten (FA-08).
- **Verträge / Events:** `order.created` (Auslöser); **Quittierung** (vorläufig `order.acknowledged`, trägt `confirmed_minutes`) bzw. **Ablauf des 2-Minuten-Timers** (`order.printed_unacknowledged`, Notdruck mit `quoted_minutes`) lösen den Druck aus; Druckauftrag mit Status (vorläufig `print.requested` / `print.printed` / `print.failed`), **Exemplar-Kennung** (Station / Fahrer-Kunde) und **Bon-Art** (Original / geändert / Nachdruck), ausgelöst durch `order.amended` (FA-11); `order.cancelled` löst **keinen** Bon und **keine eigene Anzeige** aus — der Storno wird über die **Bestellübersicht / das Log** sichtbar; **`order.reprint_decision`** (`printed` \| `driver_informed`, actor-ID, personenfrei) hält die Wahl beim Pflicht-Hinweis nach Betragsänderung eines gedruckten Liefer-Bons fest; Push-Meldung bei Druckfehler/Störung (K6 noch offen)
- **K-Vermerke:** Merkmal/Zustand **„quittiert"** → **K3**; die **2 Minuten** → **K8**; **Anzeige „Neue Bestellung"** und Signal-/Hinweis-Darstellung → **K10**.
- **Testszenarien:** FA-06-T1 … FA-06-T19 (Tabelle oben)
- **Nachbar-Fälle:** FA-01 (KI legt Bestellung an), FA-05 (Annahme von Hand), FA-07 (Küche arbeitet nach dem Bon) — **entfällt im Piloten**, FA-08 (Fahrer-App später; QR kommt damit wieder) — **zurückgestellt**, FA-11 (löst geänderten Bon aus), FA-14 (Internet weg)

## Offene Fragen

> **Frage an Sirat:** Soll der **Name** des Kunden auf dem Bon stehen? Die KI/Annahme erfasst den Namen immer (FA-01/FA-05), ob er auch **auf dem Bon** erscheint, ist **nicht entschieden** (Zuordnung bei Abholung/Übergabe vs. Datensparsamkeit).

> **Frage an Sirat / K8:** Nach wie vielen **Sekunden** ohne Druckbestätigung soll die Warnung „Bon nicht gedruckt" erscheinen?

> **Frage an Sirat / Risikotest AP-002:** Was passiert mit dem Bon bei **Internetausfall** — lokaler Druck (Q8) oder gar kein Bon bis zur Rückkehr des Netzes? Das entscheidet der Drucker-Test (AP-002).

> **Frage an Sirat / Q10 (Datenschutz, Löschkonzept / Einweisung FA-20):** Das **Stations-Exemplar** des Liefer-Bons trägt **Name, Adresse und Rufnummer** und liegt als Papier **außerhalb der Löschfunktion** des Systems. Wie lange wird es aufbewahrt und wie vernichtet? (ADR 0008 „Folgen".)

> **Frage an architect / K3, Q13:** Eine Liefer-Bestellung endet im ersten Piloten dadurch, dass die **Annahme „geliefert" drückt** — **nicht** automatisch beim Bon-Druck; Zahlart und Bar-Eingang werden dabei nicht erfasst (ADR 0008). Offen für K3 / Q13: wie dieser Übergang in der Statuskette heißt (ohne „Unterwegs"), wie er sich zu „Abgerechnet" verhält, und was mit Liefer-Bestellungen geschieht, bei denen niemand „geliefert" drückt (Sichtbarkeit am Tagesende). *(Diese Frage wird hier einmal geführt; FA-05 verweist hierher.)*

> **Frage an Sirat / Steuerberaterin (Q2):** **Kassenrechtliches Risiko:** Mit fluvo ist jede Liefer-Bestellung samt Summe elektronisch erfasst, die zugehörige **Barzahlung aber nicht** — für Lieferungen wird im ersten Piloten **keine Zahlart und kein Zahlungseingang** erfasst (ADR 0008). Ob das zulässig ist, klärt **nur die Steuerberaterin — vor Pilotstart** (open-questions.md Q2). Verlangt sie die Erfassung, greift Variante (C) als vorbereiteter Rückfall.

## Nicht Teil dieses Anwendungsfalls

- Genaues **Bon-Layout** (Breite 58/80 mm, Zeichensatz, Anordnung, Kennzeichnung der zwei Liefer-Exemplare) → K10.
- **Fiskalischer Block** auf dem Bon (TSE-Signatur, Zeitstempel, DSFinV-K-QR) und der Signaturzeitpunkt → K5/K6, hängt an Q2 (Steuerberaterin).
- Führung durch die **Küche** nach dem Bon → FA-07 (**entfällt im Piloten**).
- **QR-Scan** und Fahrer-Zuordnung → FA-08 (**zurückgestellt**).
- Verhalten bei **Internetausfall** im Detail → FA-14; lokaler Druck hängt an Q8 / AP-002.
