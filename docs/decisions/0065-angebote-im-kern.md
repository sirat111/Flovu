# 0065 · Angebote im Kern: Tagespreis ersetzt den Variantenpreis, Kombi als gebundene Gruppe (AP-175)

- **Status:** angenommen — Tagespreis (Punkte 1–5 und 8) und Kombi (Punkte 6–7, Sirat 2026-11-19); Nachtrag 2026-11-19 (Datenmodell der Kombi) vorgeschlagen
- **Datum:** 2026-11-17
- **Stufe:** [STACK] — neue Fähigkeit innerhalb von [FEST] Regel 1 (Monolith), 2 (Modulgrenze), 3 (ein Eingang), 4 (Server entscheidet), 5 (Preise sind Code), 6 (`tenant_id` + RLS), 7 (Beleg nur anfügen), 9 (eine Speisekarte) und Briefing §2 [FEST 3, 8, 11]. **Keine [FEST]-Entscheidung wird neu verhandelt.** Ergänzt ADR [0040](0040-quoteorder-eine-rechnung.md), [0049](0049-ohne-zutaten-ausgleich.md), [0054](0054-groessen-je-kategorie.md), [0055](0055-pflichtauswahl-am-gericht.md); berührt [0022](0022-bestellung-aendern-fassungen-spaltengrant.md) (Ändern), [0046](0046-gesamtpreis-von-hand.md)/[0048](0048-preis-ausnahme-merkmal-im-anlege-ereignis.md) (Gesamtpreis von Hand) und [0033](0033-fluvo-kassiert-vorerst-nicht.md).
- **Entschieden von:** Sirat — Plan freigegeben 2026-11-17, Vorführung des Tagespreises bestätigt 2026-11-18, Punkte 6–7 angenommen 2026-11-19; Entwurf `architect`

## Anlass

Sirat will „Angebote“ ([AP-175](../arbeitspakete/AP-175-angebote.md)): Der Inhaber legt Angebote mit Geltung, Gerichten und Preis an. Zwei Arten:

- **Tagespreis:** fester Preis je Gericht einer Gruppe, z. B. „Montag: Pizzen 28 cm außer Nr. 10 und 21 je 7,00 €“ (erfundenes Beispiel), vom Server automatisch gerechnet.
- **Kombi:** mehrere Gerichte zu einem Gesamtpreis, z. B. „10 Wings, 10 Nuggets, Krautsalat, 1 l Softgetränk 20,00 €“ oder „2 Pizzen 32 cm mit höchstens 4 Belägen, großer Salat, 1 Flasche Cola 28,00 €“ (erfundene Beispiele). Die Annahme schlägt die Kombi vor, wenn die Positionen passen.

Angebote stehen weder im Briefing noch in der Roadmap noch im Code. Heute hilft nur der Gesamtpreis von Hand (ADR 0046), der aber den Gesamtbetrag ändert, nicht den Preis eines Gerichts, und der für KI und Website gesperrt ist. Zu klären ist, wo Angebote leben, wie sie in die eine Rechnung kommen und wie sie auf dem Beleg eingefroren werden.

## Von Sirat festgelegt (2026-11-17)

1. Es zählt der Tag, an dem das Essen rausgeht; bei einer Vorbestellung der Tag der Wunschzeit.
2. Die Geltung ist einstellbar: jeden Tag, einzelne Wochentage, Sonntag/Feiertag.
3. Der Tagespreis rechnet automatisch; die Kombi wird in der Annahme vorgeschlagen.
4. Angebotstag ist der Geschäftstag: Eine Bestellung um 00:30 nach einem Samstagabend zählt als Samstag (Punkt 5 der Entscheidung).
5. Feiertage trägt der Inhaber selbst als Datum ein (Variante B unten).

Bauannahmen aus AP-175, von Sirat nicht widersprochen, aber nicht ausdrücklich bestätigt: Extras kommen beim Tagespreis obendrauf; Angebote gelten für alle Bestellarten und sind je Angebot einschränkbar; treffen mehrere zu, gewinnt der günstigere Preis; gebuchte Positionen behalten ihren Preis.

## Entscheidung (Vorschlag)

1. **Angebote gehören dem Kern, nicht einem Modul.** Tabellen in `packages/db`, Schemas in `packages/schemas`, Auflösung und Rechnung in `packages/core`. Begründung: Briefing §3 und §5.1 ordnen Speisekarte und Preise dem Kern zu; Module sind Sichten (§2 [FEST 2]). Ein Modul `promotions` könnte den Preis in `createOrder` nicht synchron bestimmen, ohne dass der Kern ein Modul importiert (Regel 2), und ein Event-Abnehmer käme zu spät. Angebote sind Teil der einen Karte (Regel 9): Annahme, KI und Website lesen sie über dieselbe API, der Voice-Prompt höchstens als Cache.

2. **Stammdaten (Klasse c, je Restaurant, ADR 0019).** Ein Angebot hat Name, Art (`daily_price` | `combo`), Geltung (Wochentage als Menge, dazu das Merkmal `holidays` für eingetragene Feiertage, siehe „Feiertage“), erlaubte Bestellarten, aktiv/aus, `archived_at`. Entfernen heißt archivieren, gelöscht wird nichts. Jede neue Tabelle trägt `tenant_id`, RLS mit FORCE und Policy in derselben Migration, zusammengesetzte FKs auf `(tenant_id, …)`, Zwei-Tenant-Test. Schreiben nur Rolle Inhaber; jede Änderung als Protokoll-Ereignis nur mit IDs (Muster `menu_item.*`, ADR 0052).
   - **Auswahl beim Tagespreis als Regel, nicht als Liste von Varianten:** Kategorie + Kategorie-Größe (ADR 0054) mit ausgeschlossenen Gerichten, oder einzelne Gerichte (je Gericht dessen Varianten). Folge: Ein später angelegtes Gericht der Kategorie ist automatisch im Angebot. Das muss die Inhaber-Seite sagen.
   - **Einschränkung nur nach Bestellart, nie nach Kanal.** Ein Angebot „nur am Telefon“ oder „nur online“ verstieße gegen Regel 3 (der Kern kennt keine Kanäle) und ist mit diesem ADR nicht möglich.

3. **Tagespreis ersetzt den Variantenpreis, alles andere rechnet unverändert darauf.** In `resolveOrderLines` wird je Position nach dem Lesen des Variantenpreises das günstigste geltende Tagespreis-Angebot gesucht. Trifft eines zu und liegt sein Preis **unter** dem Variantenpreis, wird `unit_price_cents` der Angebotspreis. Wahl (ADR 0055), Extras und Ausgleich (ADR 0049) rechnen wie heute in `effectiveUnitPriceCents`: `(Einzelpreis + Σ Wahl + Σ Extras − Ausgleich) × Menge`. Der Ausgleich bleibt gegen die Extras gekappt; die Untergrenze „nie unter den Variantenpreis“ aus ADR 0049 heißt künftig „nie unter den geltenden Einzelpreis“. Bei gleichem Preis entscheidet eine feste Ordnung (Name nach Code-Unit, dann Reihenfolge der Karte, dann ID), damit der eingefrorene Angebotsname auf jedem Rechner gleich ist. Die Einzelpreis-Obergrenze prüft weiter den effektiven Preis.

4. **Eingefroren auf der Bestellzeile (Regel 7, ADR 0022).** `order_items` bekommt additiv den **Kartenpreis** der Variante (`list_price_cents`, `NULL` ohne Angebot) und den **Angebotsnamen** als Kopie samt Angebots-ID (`NULL` ohne Angebot). `unit_price_cents` bleibt der tatsächlich berechnete Einzelpreis, damit `line_total` mit der bestehenden Formel selbsttragend nachrechenbar bleibt. CHECKs: beide Felder gemeinsam gesetzt oder gemeinsam leer; `unit_price_cents < list_price_cents`. Die Lese- und Beleg-Schemas führen die Felder als Pflicht ohne Vorgabewert (Muster ADR 0049 Punkt 10). Spaltenform und Index entscheidet der `database-reviewer` mit dem Plan von AP-176.
   - **Warum das mit GoBD verträglich ist:** Ersetzt wird nicht ein gespeicherter Wert, sondern es wird zum Bestellzeitpunkt ein anderer Wert eingefroren. Die Zeile hält beides fest (Kartenpreis und Angebotspreis), sie wird nie geändert, und eine spätere Änderung oder Archivierung des Angebots erreicht sie nicht, weil sie nur Kopien trägt. Ob der Angebotspreis als Einzelpreis genügt oder fiskalisch als Kartenpreis plus Nachlass ausgewiesen werden muss, ist offen (F5); beide Darstellungen lassen sich aus der Zeile ableiten.

5. **Maßgeblicher Tag = Geschäftstag der Bestellung.** Ohne Wunschzeit der laufende Geschäftstag, mit Wunschzeit der Geschäftstag der Wunschzeit (`businessDateFor`, Zeitzone des Restaurants, Uhr hereingereicht). Das ist dieselbe Zurechnung wie bei den Öffnungszeiten (FA-18: ein Fenster über Mitternacht gehört zum Beginntag) und derselbe Wert wie `orders.business_date`, eine unveränderliche Belegspalte (ADR 0022 Punkt 3). Dadurch bleibt der Angebotstag nachvollziehbar, und `rescheduleOrder` kann ihn nicht verschieben (nur innerhalb des Geschäftstags, ADR 0022 Nachtrag). Von Sirat bestätigt (F1).
   - `quoteOrder` bestimmt den Tag einmal und reicht ihn an die Auflösung der Waren; Vorschau und `createOrder` rechnen damit identisch (ADR 0040).
   - **Ändern:** Übernommene Positionen behalten ihren eingefrorenen Preis samt Angebot (ADR 0022 Nachtrag 2026-11-13). Neue und geänderte Positionen werden gegen den Geschäftstag **der Bestellung** aufgelöst, nicht gegen heute. Dabei zählt die Bestellart **nach** der Änderung. Eine als volle Position erneut gesendete Zeile gilt als neu und wird neu bepreist; unveränderte Zeilen schickt der Client deshalb als Übernahme.

6. **Kombi nur auf ausdrückliche Wahl; Vorschlag und Prüfung sind deterministischer Kern-Code.** Die Rechnung liefert zusätzlich passende Kombi-Vorschläge (reine Funktion über die aufgelösten Positionen, kein LLM, Regel 5). Gewählt wird über die Eingabe von `createOrder` — nur Angebots-ID und Zuordnung der Positionen, nie ein Betrag. Der Server prüft Bestandteile, Geltung und Bestellart und rechnet den Preis; passt etwas nicht, typisiertes Ergebnis, keine Ausnahme.

7. **Kombi als gebundene Gruppe eigener Zeilen (Empfehlung, Bau erst mit S4).** Die Bestandteile bleiben eigene Zeilen in `order_items` mit eigenem Gericht, eigener Größe, eigenen Extras und **eigenem Steuersatz**. Sie tragen eine Gruppenkennung; die Gruppe hält Kombi-Name, Angebots-ID, Kombi-Preis und Summe der Kartenpreise als eingefrorene Kopie. Der Kombi-Preis wird deterministisch auf die Bestandteile verteilt (Vorschlag: im Verhältnis der Kartenpreise, Rundungsrest nach fester Ordnung, Summe exakt gleich dem Kombi-Preis). Beim Ändern ist die Gruppe nur als Ganzes übernehmbar oder auflösbar; eine Teilübernahme mit verteilten Preisen gibt es nicht. Die Verteilmethode steht unter Vorbehalt der Steuerberaterin (F4).

8. **Wechselwirkungen.**
   - **Gesamtpreis von Hand (ADR 0046/0048):** unverändert. Angebote ändern die berechnete Summe; `manual_total_cents` bleibt der unabhängige zahlbare Betrag.
   - **Mindestbestellwert:** gilt gegen den Warenwert nach Angebotspreisen, weil ADR 0046 Punkt 4 die berechnete Summe meint. Sirat zur Kenntnis (F7).
   - **KI und Website:** Der Tagespreis wirkt dort ohne eigenen Code, weil alle Kanäle `createOrder` rufen. Ob die KI eine Kombi vorschlagen oder wählen darf, entscheidet Sirat mit der Voice-Scheibe ([FEST 11]: die KI sagt keine Rabatte zu; eine Kombi ist ein Kartenpreis, kein gewährter Nachlass, aber das ist abzustimmen).
   - **fluvo kassiert nicht (ADR 0033):** keine Zahlungslogik berührt. Bon und Bestellzettel zeigen eingefrorene Werte.
   - **Offline:** Küche und Bon drucken aus eingefrorenen Zeilen und sind nicht betroffen. Der Offline-Lesestand der Annahme (ADR 0051) sollte die Angebote zur Anzeige mitführen, damit die Papier-Ersatzannahme (ADR 0013) die richtigen Preise sieht; maßgeblich bleibt der Server.

9. **Keine neuen beweglichen Teile.** Kein Dienst, keine Abhängigkeit, kein Job, kein externer Anbieter. Neu sind Tabellen, Spalten, eine Funktion in der Rechnung und Protokoll-Ereignisse.

## Feiertage — Variante B gewählt, Form entschieden

„Sonntag“ ist ein Wochentag und braucht nichts Neues. „Feiertag“ braucht eine Quelle. Heute gibt es `closures` mit `kind = 'feiertag'`; dieser Eintrag **schließt** den Tag (FA-18) und taugt nicht für „geöffnet, mit Feiertagspreis“.

| Variante | Dafür | Dagegen |
|---|---|---|
| **A · Feste Liste je Bundesland im Code** (feste Daten plus Ostern-abhängige, selbst gerechnet) | Inhaber muss nichts pflegen; reine, testbare Funktion; kein Vergessen | Restaurant braucht die Einstellung Bundesland (später Kanton/Bundesland AT/CH); regionale Sonderfälle (Fronleichnam nur in Teilen einzelner Länder, Ortsfeiertage) passen nicht ins Raster; Gesetzesänderungen verlangen Code-Pflege; eine fertige Bibliothek wäre eine neue Abhängigkeit (Rückfrage) |
| **B · Inhaber trägt Feiertage als Datum ein** | genau die Tage, die das Restaurant meint, auch Brückentage oder eigene Aktionstage; kein Länderwissen im Code; passt zu ADR 0019 | jährliche Pflege; vergessener Eintrag = falscher Preis ohne Warnung |
| **C · Liste aus A als Vorschlag, Inhaber bestätigt oder ergänzt je Jahr** | wenig Pflege, trotzdem Kontrolle | zwei Wege, mehr Oberfläche und Tests; trägt die Nachteile von A teilweise mit |
| ~~D · Externer Feiertags-Dienst~~ | immer aktuell | neuer Unterauftragsverarbeiter und Netzabhängigkeit in der Rechnung; widerspricht Regel 10 und Prüfliste Punkt 8 — verworfen |

**Form (Sirat, 2026-11-18):** eine eigene Tabelle `offer_holidays` je Restaurant (Datum, freiwillige Bezeichnung) neben den Schließtagen; `closures` bedeutet weiter „geschlossen“ und bleibt unverändert. Das Angebot trägt das Merkmal `holidays` und gilt am Wochentag **oder** an einem eingetragenen Feiertag. Ein Feiertag kommt nur dazu und schaltet kein Wochentags-Angebot ab. Feiertage pflegt nur der Inhaber auf der Seite der Angebote. Maßgeblich ist der Geschäftstag der Bestellung (Punkt 5); angelegte Bestellungen bleiben eingefroren (Punkt 4), ein später eingetragener oder entfernter Feiertag erreicht sie nicht. Technische Grenze: Eintrag höchstens zwei Jahre im Voraus.

## Offen — Fragen an Sirat (S) und die Steuerberaterin (StB)

- **F1:** beantwortet — Geschäftstag (Sirat, 2026-11-17).
- **F2:** beantwortet — Variante B, der Inhaber trägt die Tage ein (Sirat, 2026-11-17); Form des Eintrags entschieden (Sirat, 2026-11-18, siehe „Feiertage“).
- **F3:** beantwortet (Sirat, 2026-11-19) — Ein Belag über die inklusive Zahl hinaus kostet den normalen Kartenaufpreis; andere Extras kommen obendrauf; der „Ohne“-Ausgleich wirkt wie sonst (nur gegen Extras, nie unter den Anteil); die inklusive Belag-Zahl gilt je Stück eines Bestandteils; bei mehr Belägen sind die billigsten gratis (Gleichstand feste Ordnung); die Kombi ersetzt den Tagespreis auf gebundenen Zeilen (Verteilung über Kartenpreise, Vorschlag nur, wenn billiger als ohne); wählen darf vorerst nur das Personal (Annahme, Inhaber), KI und Website erst mit der Voice-Scheibe ([FEST 11]). Form siehe Nachtrag 2026-11-19.
- **F4 (StB, vor S4):** Darf der Kombi-Preis im Verhältnis der Einzelverkaufspreise auf Speisen (7 %/19 % je Bestellart) und Getränke (19 %) verteilt werden, und muss die Verteilung je Beleg gespeichert und ausgewiesen werden?
- **F5 (StB, zu Q82/Q2):** Genügt beim Tagespreis der Angebotspreis als Einzelpreis, oder ist er in Beleg und DSFinV-K als Kartenpreis mit Nachlasszeile zu führen?
- **F6 (S):** Die Bauannahmen aus AP-175 (Extras obendrauf, günstigster gewinnt, Einschränkung nach Bestellart) ausdrücklich bestätigen.
- **F7 (S, zur Kenntnis):** Der Mindestbestellwert prüft den Warenwert nach Angebotspreisen.

## Betrachtete Alternativen

**Ort**

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Im Kern (gewählt)** | eine Rechnung für alle Kanäle; keine Abhängigkeit zwischen Modulen; Teil der einen Karte | Kern wächst |
| Eigenes Modul `promotions` | Kern bleibt schlank | Kern müsste das Modul fragen (Regel 2) oder der Preis entstünde nachträglich über Events, also nach dem Einfrieren |
| Nur Gesamtpreis von Hand (heute) | kein Code | falsche Preise auf jeder Zeile, für KI und Website gesperrt, Fehler je Bestellung |

**Tagespreis auf dem Beleg**

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Angebotspreis als Einzelpreis, Kartenpreis und Name daneben eingefroren (gewählt)** | Formel für `line_total` unverändert; Wahl, Extras und Ausgleich rechnen wie heute; beide Darstellungen fiskalisch ableitbar | Bedeutung von `unit_price_cents` wird „berechneter Einzelpreis“ statt „Kartenpreis“, Leser mit Kartenbezug müssen `list_price_cents` nehmen |
| Kartenpreis als Einzelpreis, Nachlass je Zeile als eigene Spalte | Kartenpreis bleibt sichtbar | Formel und alle Beleg-Prüfungen (`refineFrozenLineTotal`) ändern sich; Nachlass trifft auf die Kappung des Ausgleichs (ADR 0049) und braucht eigene Reihenfolge-Regeln |
| Angebot als Nachlass auf die Bestellsumme | eine Zeile | verliert den Bezug zum Gericht und zum Steuersatz; dasselbe Problem wie Q82 |

**Kombi**

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Gebundene Gruppe eigener Zeilen mit verteiltem Preis (empfohlen)** | Steuersatz je Bestandteil bleibt; Küche sieht Gerichte; Extras je Bestandteil; Ändern als Ganzes | neue Gruppen-Daten; Verteilung braucht Bestätigung (F4); krumme Einzelbeträge auf den Zeilen |
| Verteilung auf bestehende Zeilen ohne Gruppe (Vorschlag aus dem Auftrag) | kein neues Datenobjekt | Teilübernahme beim Ändern (ADR 0022 Nachtrag 2026-11-13) behielte verteilte Preise ohne Kombi; Bon kann die Kombi nicht zeigen; Herkunft der krummen Preise nicht nachvollziehbar |
| Eine Kombi-Zeile mit Gesamtpreis, Bestandteile als Unterzeilen zu 0 € | Bon zeigt einen Preis | eine Zeile hat nur einen Steuersatz — Speise und Getränk lassen sich so nicht trennen; Extras und Ausgleich je Bestandteil passen nicht |
| Kombi als eigenes Gericht der Karte | kein neuer Mechanismus | Wahl der Bestandteile (welches Getränk, welche Pizza) wäre eine riesige Wahlgruppe; Steuersatz je Bestandteil fehlt; zweite Kopie der Gerichte |

**Wahl der Kombi**

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Vorschlag, ausdrückliche Wahl (Sirat)** | keine Überraschung am Telefon; Annahme behält die Kontrolle | ohne Wahl zahlt der Gast mehr |
| Automatisch günstigste Zuordnung | immer bester Preis | Zuordnung mehrdeutig bei vielen Positionen; Ergebnis für Annahme und Gast schwer nachvollziehbar |

## Prüfung gegen die zehn Regeln

1 Monolith: keine neuen Teile · 2 Modulgrenze: alles im Kern · 3 ein Eingang: alle Kanäle über `createOrder`, keine Kanalweiche · 4 Server entscheidet: Angebot und Kombi prüft der Server · 5 Preise sind Code: Auflösung, Vorschlag und Verteilung deterministisch, Uhr hereingereicht · 6 neue Tabellen mit `tenant_id`, RLS, Zwei-Tenant-Test · 7 `order_items` nur anfügen, Angebot als Kopie · 8 Ereignisse nur mit IDs · 9 Angebote sind Teil der einen Karte · 10 kein externer Anbieter (Variante D verworfen).

## Folgen

- **AP-176 (S1):** Migration additiv (Angebots-Tabellen, Spalten an `order_items`, Grants `SELECT` für `fluvo_app`, Schreib-Grants mit S2); `resolveOrderLines` bekommt den Geschäftstag; `QuoteLine`, `OrderItemSchema` und Detail-Position führen Kartenpreis und Angebot. Tests zuerst: Tagespreis an Tag und Nicht-Tag, günstigster gewinnt mit fester Ordnung, Angebot über Kartenpreis wirkt nicht, Wahl/Extras/Ausgleich auf den Angebotspreis, Geschäftstag über Mitternacht und bei Vorbestellung, Ändern mit übernommener und neuer Position, Zwei-Tenant, ausgeschaltet/archiviert.
- **S4 ([AP-182](../arbeitspakete/AP-182-kombi-kern.md)):** Datenmodell der Gruppe im Nachtrag 2026-11-19; gebaut nach F3, vor F4 unter Vorbehalt.
- **Nachzuziehen (`doc-updater`, nach Sirats Zustimmung):** Briefing §5.2 (Angebote in der Speisekarte), Roadmap Schritt 3, `open-questions.md` (F1–F7, F5 zu Q82), FA-12, Datenwörterbuch, K5, Skill `fluvo-core-domain`.

## Nachtrag 2026-11-19: Datenmodell der Kombi (S4)

**Status des Nachtrags:** vorgeschlagen (Entwurf `architect` für AP-182). Grundlage sind Punkte 6–7 und F3, von Sirat am 2026-11-19 angenommen. Gebaut wird vor der Antwort zu F4 (Q91 Teil 2); die Verteilung steht deshalb unter Vorbehalt und an genau einer Stelle.

**Stammdaten (additiv, neue Migration)**

- `offers.kind` erlaubt `daily_price` und `combo`. Eine Kombi trägt kein `category_id`/`size_id` (CHECK: nur beim Tagespreis); `price_cents` ist der Kombipreis. Geltung, Bestellarten, Feiertage, aktiv und archiviert wie beim Tagespreis.
- **Bestandteile** je Kombi: Anzahl (≥ 1, „2 Pizzen“ = Anzahl 2), inklusive Belag-Zahl je Stück (≥ 0), Reihenfolge, `archived_at`.
- **Auswahl je Bestandteil** in der Form des Tagespreises: Kategorie + Kategorie-Größe mit ausgeschlossenen Gerichten, oder eine Liste einzelner Gerichte mit Größe.
- **Inklusive Beläge** je Bestandteil über den Namen des Extras, ohne Groß-/Kleinschreibung, für alle Gerichte des Bestandteils; eindeutig je Bestandteil unter den aktiven. Der Name ist ein Verweis, kein Preis: Der Aufpreis kommt weiter aus der Karte. **Risiko:** Benennt der Inhaber ein Extra um, fällt es still aus der Kombi und kostet wieder Aufpreis. Die Inhaber-Pflege (S5) warnt, wenn ein eingetragener Name bei keinem Gericht des Bestandteils mehr vorkommt.
- Jede neue Tabelle: `tenant_id`, RLS mit FORCE und Policy in derselben Migration, zusammengesetzte FKs auf `(tenant_id, …)`, Zwei-Tenant-Test; Schreiben nur Inhaber, Protokoll-Ereignisse nur mit IDs. Spaltennamen und Indizes entscheidet der `database-reviewer`.

**Beleg (additiv, neue Migration)**

- **Kombi-Gruppe je Fassung:** `tenant_id`, `order_id`, `revision`, Gruppennummer (je Fassung ab 1), Angebots-ID, eingefrorener Name, Kombipreis, Summe der Kartenpreise (Variantenpreise der gebundenen Zeilen, ohne Wahl und Extras). CHECK Kombipreis < Summe der Kartenpreise. `fluvo_app` nur `SELECT, INSERT` (Regel 7, ADR 0022 Punkt 1).
- `order_items.combo_group_no` (`NULL` = keine Kombi) mit FK auf die Gruppe derselben Fassung. Angebots-ID und Name stehen nur an der Gruppe: Eine Kombi-Zeile trägt `list_price_cents`, aber kein `offer_id`/`offer_name_snapshot`, und hat Menge 1.
- Der CHECK aus Punkt 4 wird deshalb in der neuen Migration ersetzt (die eingecheckte bleibt unverändert): Tagespreis-Zeile weiter streng `unit_price_cents < list_price_cents`, Kombi-Zeile `unit_price_cents <= list_price_cents`, weil ein Anteil nach Rundung gleich dem Kartenpreis sein kann.
- Inklusive Beläge stehen im `options_snapshot` mit 0 € und dem Kennzeichen „inklusive“; fehlt das Kennzeichen (alle älteren Zeilen), heißt das „nicht inklusive“. `line_total` rechnet mit der bestehenden Formel nach (ADR 0049 Punkt 10, ADR 0055 Punkt 5).

**Rechnung**

- Auf gebundenen Zeilen ist der Einzelpreis der Anteil am Kombipreis; ein Tagespreis wirkt dort nicht. Wahl-Aufpreise, nicht inklusive Extras und Mehr-Beläge kommen mit dem Kartenaufpreis obendrauf. Von den gewählten inklusiv-fähigen Belägen eines Stücks sind die billigsten bis zur inklusiven Zahl gratis; Gleichstand nach fester Ordnung (Name nach Code-Unit, dann Reihenfolge der Karte, dann ID).
- Der „Ohne“-Ausgleich kappt wie in ADR 0049 gegen die berechneten Aufpreise; inklusive Beläge zählen dabei mit 0 €. Der Preis fällt nie unter den Anteil.
- **Verteilfunktion an genau einer Stelle** als austauschbare Strategie: Kombipreis im Verhältnis der Kartenpreise, Rundung nach größtem Rest, Gleichstand nach fester Ordnung der Positionen; die Summe der Anteile ist exakt der Kombipreis. Ein Wechsel nach Antwort der Steuerberaterin betrifft nur neue Bestellungen; eingefrorene Anteile bleiben.
- Zuordnung, Prüfung und Verteilung sind gemeinsame Bausteine neben `resolveOrderLines`/`freezeOrderLines`, weil `amendOrder` `quoteOrder` nicht nutzt (ADR 0040 Punkt 2). Der Vorschlag ist eine reine Funktion; er erscheint nur, wenn die Zeilen mit Kombi billiger sind als ohne (mit Tagespreis, Extras, Ausgleich), und ändert ohne Wahl keinen Preis (ADR 0040 Punkt 8).

**Eingang**

- `createOrder`, Vorschau und `amendOrder` nehmen optional `combos: [{ offer_id, item_indexes }]`, nie einen Betrag. Zugelassen nur für Akteur-Art `staff` (Annahme, Inhaber) nach dem Muster von ADR 0048 Punkt 2, nie über den Kanal; Eingänge für KI und Website entstehen ohne das Feld, bis Sirat mit der Voice-Scheibe entscheidet.
- Typisierte Ergebnisse je Kombi statt Ausnahmen: Angebot unbekannt, aus oder archiviert; gilt nicht am Geschäftstag oder für die Bestellart; Positionen passen nicht zu den Bestandteilen; Position doppelt vergeben; Menge ≠ 1; Kombipreis nicht unter der Summe der Kartenpreise. Die Codes legt der Plan fest.
- Jeder Bestandteil ist eine Position mit Menge 1. Dieselbe Kombi darf mehrmals vorkommen, auf getrennten Positionen.
- **Zuordnung günstig für den Gast** (Festlegung 2026-11-19): Passen Positionen auf mehrere Bestandteile mit unterschiedlichen inklusiven Belägen, ordnet der Server mit minimalen Kosten zu (Gleichstand: Preis, dann möglichst wenige Stücke aus Positionen mit Menge über 1, dann kleinste Summe der Positionsnummern, bei der Wahl zuletzt je Position der kleinere Bestandteil). Der Vorschlag nutzt dieselbe Zuordnung und sucht die größte Ersparnis, allerdings schrittweise je Vorschlag und mit höchstens einem zweiten Versuch, wenn die Kombi auf der ersten Auswahl nicht wirkt; eine noch bessere Auswahl kann deshalb selten fehlen. Gewählt wird ausdrücklich, und der Server prüft jede Wahl. Höchstens 20 Stücke je Kombi, höchstens 10 Vorschläge.
- **Menge über 1 im Vorschlag** (2026-11-19): Eine Position mit Menge n gibt Stücke an mehrere Vorschläge ab, insgesamt höchstens n; solche Vorschläge sind als „muss aufgeteilt werden“ gekennzeichnet. Gewählt wird erst nach dem Aufteilen.
- **Ändern:** Eine Gruppe wird nur als Ganzes übernommen, also alle ihre Positionen per Verweis (ADR 0022 Nachtrag 2026-11-13) mit Menge 1; der Server kopiert Gruppe und Anteile eingefroren in die neue Fassung. Fehlt ein Verweis oder ändert sich die Menge, kommt ein typisiertes Ergebnis. Aufgelöst wird, indem die Positionen als neue gesendet werden; sie rechnen dann frisch gegen den Geschäftstag der Bestellung. `combos` verweist nur auf neue Positionen.

**Prüfung gegen die Regeln.** 3: ein Eingang, Berechtigung über den Akteur, keine Kanalweiche · 5: kein Betrag im Eingang; Zuordnung, Belag-Regel und Verteilung sind deterministischer Code, Uhr hereingereicht · 6: neue Tabellen mit `tenant_id`, RLS mit FORCE, Zwei-Tenant-Test · 7: Gruppe und Zeilen nur anfügen, Name und Preise als Kopie; eine spätere Änderung der Kombi oder der Verteilregel erreicht keinen Beleg · 9: inklusive Beläge verweisen auf Extras der einen Karte, kein zweiter Preis. Küche und Bon drucken weiter aus eingefrorenen Zeilen und überstehen einen Internetausfall unverändert.

## Nachtrag 2026-12-12: Kombis am Telefon (AP-220, V12)

Löst „Eingänge für KI und Website entstehen ohne das Feld, bis Sirat mit der Voice-Scheibe entscheidet“ für die KI ab; Grundlage sind die Studio-Entscheidungen E13 und E23 (`retell-ai/wissen/entscheidungen.md`). Für die Website gilt der Satz weiter.

- **Wer:** Die Kombi-Wahl ist für die Akteur-Arten `staff` und `voice` erlaubt, denn eine Kombi ist ein Kartenpreis, kein Rabatt. System, Gerät und ein fehlender Akteur bekommen weiter `combo_not_allowed`. Gesamtpreis von Hand und Mindestwert-Ausnahme bleiben nur beim Personal. Seit [ADR 0075](0075-betreiber-zugriff-auf-kundenbetrieb.md) (Nachtrag 2026-12-16 zur zweiten Scheibe) darf auch der Betreiber im Betrieb eines Kunden Kombis wählen (Akteur-Art `operator`); die beiden Ausnahmen bleiben auch für ihn zu.
- **Was die KI nennt:** nur `offer_id` je gewünschtem Stück oder „ja“/„nein“ auf einen Hinweis, nie Betrag, Ersparnis oder Positionen. Der Server ordnet die Positionen zu, teilt Mengen auf und rechnet mit derselben Zuordnung und derselben Rechnung wie die Annahme (`saveConversationQuote`, `combo-assign.ts`).
- **Gewünschte Kombi:** Gilt sie heute oder für die Bestellart nicht, oder kennt das Restaurant sie nicht, kommt `combo_unavailable` (fremd und unbekannt gleich). Fehlt ein Gericht, kommt `combo_incomplete`. Beides legt kein Angebot ab und macht ältere ungültig. Kostet die Kombi nicht weniger als die Kartenpreise, rechnet der Server ohne sie. Ist sie nur teurer als ein gerade geltender Tagespreis, gilt sie wie bei der Annahme, weil der Gast sie ausdrücklich genannt hat.
- **Hinweis:** höchstens einmal je Gespräch und nur, wenn der Vorschlag der Annahme (`suggestCombos`) etwas spart. Gemerkt wird er in `order_quotes` als sofort ungültiges Angebot unter der Kennung des Gesprächs, also ohne neue Tabelle und mit demselben Löschweg (ADR 0070). Ein Hinweis, den die KI nicht sagen konnte, zählt nicht. Nach „ja“ gilt die Kombi so oft, wie sie passt, auch wenn der Gast sie zusätzlich beim Namen nennt.
- **Grenzen des Hinweises:** Das Gedächtnis hält so lange wie ein Angebot (10 Minuten, ADR 0070). Danach kann der Hinweis noch einmal kommen, und ein sehr spätes „ja“ wirkt nicht mehr; die Zusammenfassung nennt dann keine Kombi und den Kartenpreis. Legt der Gast direkt beim Hinweis auf, zählt das nicht als verlorenes Angebot, weil noch keines gültig war.
- **Änderung zwischen Vorlesen und Ja:** Kostet die Kombi einen anderen Betrag, kommt eine neue Zusammenfassung. Ist sie abgeschaltet oder nicht mehr günstiger, lehnt der Server ab (`order_rejected`) und es entsteht keine Bestellung, wie beim Anlegen durch die Annahme.
- **Zusammenfassung:** Beläge, die in der Kombi inklusive sind, hört der Gast mit, ohne „extra“.
- **Artikelprüfung:** Nennt der Gast ein Angebot, antwortet `check_menu_item` mit Kennung und Bestandteilen, ohne Preis. Ein gleichnamiges Gericht geht vor.

## Wann neu bewerten

- Wenn die Steuerberaterin eine Nachlasszeile oder eine andere Verteilung verlangt (F4, F5).
- Wenn Angebote nach Kanal, nach Kunde (Stammkunde) oder als Prozent-Rabatt oder Gutschein kommen sollen — Kanal berührt Regel 3, Gutscheine ADR 0033.
- Wenn fluvo wieder kassiert oder die TSE scharf geschaltet wird.
