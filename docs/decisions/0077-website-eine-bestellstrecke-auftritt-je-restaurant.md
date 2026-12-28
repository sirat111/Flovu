# 0077 · Website: eine Bestellstrecke, Auftritt je Restaurant

- **Status:** angenommen (Sirat, 2026-12-24), samt neuem Wortlaut für [FEST 19]
- **Datum:** 2026-12-24
- **Stufe:** [FEST] — legt die Auslegung von [FEST 19] fest (Wortlaut-Vorschlag unten); berührt Regel 3 (ein Eingang), Regel 9 (eine Speisekarte), Regel 2 (Modulgrenze).
- **Entschieden von:** Sirat (Grundentscheidungen E1–E5, E13 am 2026-12-24); dieser ADR hält sie fest, die Form legt der Architekt fest, soweit der Bau sie braucht.

## Anlass

flovu bekommt eine eigene Bestell-Website je Restaurant (Baustein 6 der Roadmap, Epic [AP-268](../arbeitspakete/AP-268-website.md), erste Scheibe [AP-269](../arbeitspakete/AP-269-website-schaufenster.md)). [FEST 19] im Briefing sagt heute nur „ein Template, gefüllt aus Tenant-Konfiguration + Speisekarte". Offen war, wie weit zwei Ziele zusammengehen: jedes Restaurant soll **anders aussehen**, und flovu soll **wenige bewegliche Teile** behalten (Solo-Gründer). Sirat hat die Auslegung entschieden: **eine gemeinsame Bestellstrecke für alle, ein eigener Auftritt je Restaurant**. Dieser ADR schreibt die Grenze fest, bevor der erste Website-Code entsteht. Technik und Einbindung regelt [ADR 0078](0078-website-im-einen-deployment.md).

Begriffe: **Auftritt** = das Aussehen und die Inhaltsseiten eines Restaurants (Marke, Bilder, Texte). **Bestellstrecke** = der Weg vom Aussuchen bis zur abgeschlossenen Bestellung. **Vertrags-Test** = ein automatischer Test, der für jeden Auftritt prüft, dass alle Pflichtteile vorhanden sind.

## Entscheidung

Der **Auftritt** ist je Restaurant eigener Code und frei gestaltet. Die **Bestellstrecke** ist für alle Restaurants dieselbe und kommt aus gemeinsamen Bausteinen. **Alles, was flovu weiß** — Karte, Preise, Öffnungszeiten, Adresse, Liefergebiet — kommt immer aus flovu; eine zweite, frei getippte Kopie dieser Daten ist ausgeschlossen (Regel 9). Jede Bestellung läuft über denselben Kern-Befehl `createOrder` (Regel 3). Ein Vertrags-Test prüft je Auftritt die Pflichtteile.

## 1 · Die Grenze zwischen Auftritt und Bestellstrecke

| Teil | Gehört zum **Auftritt** (frei je Restaurant) | Gehört zur **Bestellstrecke** (für alle gleich) |
|---|---|---|
| Aussehen | Startseite, Bildwelt, Schrift, Farben, Anordnung, Tonfall der Texte | Verhalten und Aufbau der Auswahl, des Warenkorbs, des Checkouts |
| Inhaltsseiten | eigene Zusatzseiten (Über uns, Anfahrt, Galerie …) | Pflichtseiten (Impressum, Datenschutz; später Widerruf/AGB) als **Platz**, gefüllt aus flovu |
| Karte **anzeigen** | frei: Reihenfolge, Gruppierung, Bebilderung, Layout der Karte | — |
| Karte **auswählen** | — | Größe/Variante, Extras, „Ohne"-Zutaten, Preis, Allergen-Anzeige, „in den Warenkorb" |
| Abschluss (ab S2) | — | Adresse, Lieferzone, Checkout, Button-Lösung, Bestätigung |

**Sonderstellung der Karte:** Der Auftritt darf die Karte **frei darstellen** — wie sie aussieht, wie Gerichte gruppiert und bebildert werden, entscheidet der Auftritt. Sobald ein Gast aber **auswählt** (Größe, Extra, Preis, Allergene, in den Warenkorb legen), übernimmt die gemeinsame Bestellstrecke. So bleibt das Aussehen frei, die kaufentscheidenden Daten aber einheitlich und immer aus flovu. Der Auftritt liefert nie selbst einen Preis oder einen Allergen-Text; er zeigt nur, was die gemeinsamen Bausteine aus flovu geben.

## 2 · „Was flovu weiß, kommt aus flovu" — und was es heute wirklich gibt

Der Auftritt enthält **kein Gericht, keinen Preis, keine Adresse** als festen Text. Diese Daten liest die Bestellstrecke zur Laufzeit aus flovu. Abgeglichen gegen das heutige Datenmodell:

| Datum | Heute je Restaurant vorhanden? | Quelle |
|---|---|---|
| Name des Restaurants | ja | `tenants.name` |
| Kategorien, Artikel (Name, Beschreibung, Verfügbarkeit, „momentan aus", archiviert) | ja | `menu_categories`, `menu_items` |
| Varianten/Größen mit Preis | ja | `menu_item_variants` (Preis **nur** aus der Variante, FA-12) |
| Extras mit Aufpreis je Größe; „Ohne"-Zutaten mit Ausgleich | ja | `menu_options`, `menu_option_variant_prices`, `menu_item_ingredients` |
| Allergene/Zusatzstoffe je Artikel (LMIV) | ja | `menu_items.allergens` |
| Steuersatz je Artikel | ja | `menu_items.tax_rate` |
| Öffnungszeiten, Ruhetage | ja | Öffnungszeiten (FA-18) |
| Liefergebiet: Ortsteil/PLZ, Gebühr, Mindestbestellwert, Lieferzeit | ja | `delivery_zones` (FA-17) |
| Anschrift + Telefon des Restaurants | ja (für den Bon-Fuß) | `tenant`-Kontakt: Straße, PLZ, Ort, Telefon (ADR 0019) |
| Zeitzone, Geschäftstag-Grenze | ja | `tenants` |

**Lücken, die vor einem echten Kunden-Auftritt zu schließen sind** (für die erfundenen Beispiele in S1 nicht nötig):

- **Vollständige Anbieterkennung für das Impressum fehlt.** Vorhanden sind nur Straße, PLZ, Ort, Telefon (Bon-Fuß). Ein Impressum nach § 5 DDG verlangt je nach Rechtsform mehr: vollständiger Name/Firma und Rechtsform, vertretungsberechtigte Person, Kontakt (in der Regel E-Mail), ggf. Registergericht/Registernummer und Umsatzsteuer-Identifikationsnummer, inhaltlich Verantwortliche. **Welche Felder genau Pflicht sind, bestätigt der Anwalt** (siehe „Offen"); danach braucht es eine Erweiterung des Datenmodells je Restaurant. Hier werden keine Rechtspflichten erfunden.
- **Keine E-Mail-Adresse des Restaurants** im Datenmodell (nur Telefon).
- **Kein Datenschutz-Text** je Restaurant. Die Datenschutzerklärung wird nicht frei getippt, sondern aus einer Vorlage mit den Restaurant-Daten gefüllt; die Vorlage und die nötigen Angaben sind noch festzulegen (Anwalt).
- **Karten-Leseweg nur hinter der Anmeldung und ohne Allergene:** Der Leseweg `readOrderingMenu` (`GET /api/menu`) liefert schon Kategorien, Größen mit Preis, Extras und „Ohne"-Zutaten, aber nur angemeldeten Geräten und bewusst ohne Allergene und Beschreibung (Q17). Die Website braucht eine öffentliche, getrennte Antwortform mit beidem ([ADR 0078](0078-website-im-einen-deployment.md) Punkt 5).
- **Allergen-Haftung offen (Q17):** ob und wie ein Restaurant bestätigen muss, bevor die Website Allergene nennt, ist eine Anwaltsfrage. Für die **erfundenen** Beispiele in S1 unkritisch; vor dem ersten echten Auftritt zu klären.

Bild- und Markenmaterial (Logo, Bildwelt, Schriftwahl, Texte) ist **kein flovu-Datum**, sondern Teil des Auftritt-Codes — es gehört bewusst nicht ins Datenmodell.

## 3 · Der Vertrag eines Auftritts

Jeder Auftritt muss die Pflichtteile tragen; der Vertrags-Test schlägt fehl, wenn einer fehlt. Abgeleitet aus Briefing §6 und den Skills `fluvo-compliance` (Abschnitt Website) und `fluvo-accessibility`.

**Pflichtteile für S1 (Schaufenster), vom Vertrags-Test geprüft:**

| Pflichtteil | Quelle |
|---|---|
| Sichtbarer Link **und** Platz für das **Impressum**, gefüllt aus den Restaurant-Daten | Briefing §6 |
| Sichtbarer Link **und** Platz für die **Datenschutzerklärung** | Briefing §6 |
| **Allergen-Anzeige je Artikel**, vor dem Kauf sichtbar (LMIV) | `fluvo-compliance` |
| Karte **ausschließlich über die gemeinsamen Bausteine** (kein hartcodiertes Gericht, kein hartcodierter Preis) | E3/E4, Regel 9 |
| **Barrierefrei**: axe ohne Verstoß auf Startseite und Karte; Tastaturbedienung, Fokus, Kontrast, Alternativtexte | Briefing §2 Nr. 19 (WCAG 2.1 AA); geprüft wird nach dem Skill `fluvo-accessibility` (WCAG 2.2 AA, schließt 2.1 ein) |
| **Nur technisch notwendige Cookies**, keine externen Schriften, keine Tracker | `fluvo-compliance` |

**Erst mit der Bestellstrecke (S2, Checkout), hier nur vermerkt:** Widerrufs-/AGB-Hinweis, Button-Lösung („zahlungspflichtig bestellen"), Gesamtsumme und Positionen direkt vor dem Bestellknopf.

**Offen (Anwalt), nicht erfunden:** die genauen Pflichtfelder von Impressum und Datenschutzerklärung; ob Widerruf/AGB je Restaurant nötig sind und in welcher Form; Q17 (Allergene). Der Vertrags-Test prüft **Vorhandensein und Herkunft aus flovu**, nicht die juristische Richtigkeit der Texte.

## 4 · Ausdrücklich ausgeschlossen

- **Eine zweite Karte neben flovu.** Kein Auftritt und kein Website-Code hält eine eigene Liste von Gerichten oder Preisen (Regel 9, [FEST 3]).
- **Ein Baukasten, bei dem der Auftritt als Daten entsteht** (heute). Der Auftritt ist Code je Restaurant, nicht ein per Formular zusammengeklickter Datensatz. Ein Selbstbau durch den Inhaber ist nicht Teil dieses Epics (AP-268).
- **Ein zweites System.** Keine getrennte Website-Datenbank, kein getrenntes Deployment, kein zweiter Bestell-Eingang. Alles läuft über flovu (E5) und `createOrder` (Regel 3).
- **Ein Gastkonto mit Anmeldung** ist nicht Teil (E15, bestellt wird als Gast).

## 5 · Vorschlag für den neuen Wortlaut von [FEST 19]

Nur Vorschlag; das Briefing ändert niemand ohne Sirats Ansage (dann durch `doc-updater`).

> **19. Website:** Eine **gemeinsame Bestellstrecke** für alle Restaurants (Auswahl mit Größen und Extras, Warenkorb, Adresse, Checkout, Allergen-Anzeige, Rechtstexte), gefüllt aus Tenant-Konfiguration und Speisekarte. Der **Auftritt** je Restaurant (Startseite, Bildwelt, Schrift, Farben, Texte, Zusatzseiten) ist eigener Code und frei gestaltet; **was flovu weiß** (Karte, Preise, Öffnungszeiten, Adresse, Liefergebiet), kommt immer aus flovu — keine zweite Kopie (Regel 9). Ein Vertrags-Test prüft je Auftritt die Pflichtteile. Bestehende Websites werden ersetzt, nicht angebunden. Barrierefrei nach WCAG 2.1 AA.

## 6 · Wie der Aufwand je Kunde begrenzt bleibt

Die größte Gefahr für einen Solo-Gründer ist, dass jeder Kunde zur eigenen Baustelle wird (Vault-Seite „Agentur-Falle", Annahme A18 `[Validated]` — hier nur als Verweis). Dagegen wirken drei Dinge aus dieser Entscheidung:

- **Die Logik liegt einmal zentral** in der gemeinsamen Bestellstrecke und den Bausteinen; sie wird nicht je Auftritt neu gebaut.
- **Die Daten kommen aus flovu**, nicht aus dem Auftritt; ein Auftritt kann nie eine falsche oder veraltete Karte führen.
- Je Kunde entsteht nur die **Haut** (Layout, Bilder, Texte, Farb-/Schrift-Werte), nicht neue Fachlogik. Der Vertrags-Test hält jeden Auftritt an dieselben Pflichtteile und verhindert, dass ein Auftritt still zur Sonderanfertigung wird.

## Prüfung gegen die zehn Regeln und die Prüfliste

| Punkt | Ergebnis |
|---|---|
| Regel 1 · ein Monolith | eingehalten — eine Datenbank, ein Deployment; die Einbindung regelt ADR 0078. |
| Regel 2 · Modulgrenze | eingehalten — die Website ist eine Oberfläche, kein Modul; sie spricht über den Kern, nie quer. |
| Regel 3 · ein Eingang | eingehalten — jede Bestellung über `createOrder`; der Kanal `website` kommt mit S2. |
| Regel 5 · Gehirn vs. Hände | nicht berührt — kein LLM in der Website. |
| Regel 6 · Mandantentrennung | eingehalten — jeder Auftritt sieht nur die eigene Karte; Zwei-Tenant-Test (ADR 0078). |
| Regel 9 · eine Speisekarte | **Kern dieser Entscheidung** — keine zweite Kopie; der Auftritt zeigt nur, was flovu gibt. |
| Regel 10 · Anbieter hinter Adaptern | nicht berührt (Zahlung/Druck kommen in eigenen ADRs). |
| Prüfliste 7 · Internetausfall | nicht berührt — die Website braucht Internet; Küche und Bon bleiben unverändert. |
| Prüfliste 8 · bewegliche Teile | bewusst begrenzt: eine Bestellstrecke, Auftritt nur als Haut (Punkt 6). |

## Folgen

- **Einfacher:** jedes Restaurant sieht eigen aus, ohne dass die Fachlogik sich vervielfältigt; die Karte ist nie doppelt; der Aufwand je Kunde bleibt die Haut.
- **Schwerer:** je Auftritt ist Code zu pflegen (Gegengewicht: Vertrags-Test und gemeinsame Bausteine); das Datenmodell braucht vor dem ersten echten Auftritt Impressums-/Datenschutz-Felder.
- **Nachzuziehen** (durch `doc-updater`, nicht hier; erst nach Sirats Annahme): [FEST 19] im Briefing nach Punkt 5; `open-questions.md` bei Q37 (Karten-Leseweg entsteht mit dieser Oberfläche) und Q17 (gilt für die Website). Das Datenmodell-Thema Impressum als neuer offener Punkt.

## Wann neu bewerten

- Der Anwalt nennt Pflichtfelder für Impressum/Datenschutz/Widerruf → Datenmodell und Pflichtteile des Vertrags-Tests erweitern.
- Ein Inhaber soll den Auftritt selbst gestalten können (Baukasten) → Punkt 4 neu entscheiden.
- Die Zahl der Auftritte wächst so, dass die Pflege der Haut je Kunde zum Engpass wird → Grenze zwischen „Haut" und „Baustein" neu ziehen (Agentur-Falle).
