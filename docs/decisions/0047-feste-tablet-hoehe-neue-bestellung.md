# 0047 · Feste Tablet-Höhe auf „Neue Bestellung“ nur im vollen Querformat; Tastatur-Fall als eigener Modus (AP-070 Teil E-d1)

- **Status:** vorgeschlagen — Sirats Ja zur Gesamtheit steht aus. Von Sirat entschieden sind bereits: Planfreigabe E-d1 mit F14/F15 (2026-11-01), F16 „installierte App“ (2026-11-02) und „Ja, hinnehmen“ zum Offline-Fall (Punkt 5, 2026-11-02). Die Punkte 1–4 und 6 sind Entscheidungen von Jarvis aus den Prüfrunden.
- **Datum:** 2026-11-02
- **Stufe:** [STACK] — konkretisiert ADR [0032](0032-design-system-fokus.md) (Design-System „Fokus“, Layout in `styles.css`, Werte aus Tokens) für die Seite `/neu` am Annahme-Tablet; benennt Prototyp-Abweichungen nach ADR [0044](0044-prototyp-abgleich-in-jeder-oberflaechen-pruefung.md); berührt ADR [0013](0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md) (Internetausfall → Papier). **Keine [FEST]-Entscheidung wird neu verhandelt**; kein Server-Code.
- **Entschieden von:** siehe Status. Einzelheiten in [AP-070](../arbeitspakete/AP-070-handannahme-oberflaeche.md), Abschnitte „Plan E-d1“ und „E-d1 PR 1“.

## Anlass

Am Tablet scrollte „Neue Bestellung“ als ganze Seite; bei offener Bildschirmtastatur verdeckte sie Treffer und Zettel (Befund Sirat am Gerät, 2026-11-01). Der Prototyp (`annahme-bestellung`) hält die Seite auf Bildschirmhöhe — nur Artikelliste, Positionen und Kunden-Schritt scrollen in sich — und kennt dafür zusätzlich den Modus „Tastatur offen“ (`kb-open`), der Kopf, Bestellart und Hinweise ausblendet.

Der Plan sah die feste Höhe ab 761 px Breite vor. Die Prüfrunden zeigten: Bei geringer Höhe (z. B. 470 px, Tablet mit offener Tastatur) passen Kopf, Bestellart, Suchfeld, Kategorien und Navigationsleiste **physisch nicht** neben zwei Zeilen der Artikelliste — die Liste schrumpfte auf nahezu 0 px, ohne dass die Seite scrollte. Das löst nur das Ausblenden des Tastatur-Modus.

## Entscheidung

1. **Feste Höhe nur im vollen Querformat:** `/neu` füllt die sichtbare Höhe nur bei `(width > 1100px) and (height > 520px)` (CSS-Pixel, Bereichssyntax, Grenzen exklusiv). Darunter scrollt die Seite wie bisher; alles bleibt erreichbar. Gilt nur für `.app-shell.new-order` (Klasse `app-shell--fixed-height`); Übersicht und „Heute“ sind unberührt.
2. **Tastatur-Fall als eigener Modus:** Die offene Tastatur (Resthöhe am Tablet ≈ 400–430 px) liegt bewusst **unter** der Schwelle. Für sie kommt ein eigener Modus `kb-open` (E-d1 PR 2: Erkennung über `visualViewport` + fokussiertes Feld, Ausblenden nach Prototyp, Navigationsleiste aus nach F14, Zettel bleibt nach F15). Eine „Kompaktstufe über die Höhe“ ohne diesen Modus gibt es nicht; die Beschriftung des Suchfelds bleibt sichtbar.
3. **Untergrenzen statt Nullhöhe:** Artikelliste mindestens zwei Zeilen, Positionen zwei Zeilen (eine Zeile bis 760 px Höhe), gerechnet aus echten Zeilenhöhen; reicht der Platz nicht, scrollt die Seite statt eine Liste unsichtbar zu machen. Eine neue oder erhöhte Position wird im eigenen Bereich ins Bild gerollt.
4. **Nichts verschiebt die Seite während des Tippens:** Die Hüllen-Meldung (z. B. „Bestellung angelegt“ bei mehreren Eingaben) schwebt im festen Modus als Karte **unten** in der Eingabespalte über der Leiste; der Offline-Hinweis „auf Papier aufnehmen“ steht dauerhaft **unter der Eingabespalte** und nimmt Platz von der Liste, nicht von Zettel und „Weiter“. Im Prototyp stehen beide oben im Fluss — dort verschoben sie die Seite mitten im Tippen (Fehl-Tipp auf die Zeile darüber).
5. **Offline darf scrollen (Sirat, 2026-11-02, „Ja, hinnehmen“):** Passt am Pilotmaß bei Lieferung mit vielen Positionen und offline der Papier-Hinweis nicht mehr neben zwei Treffer-Zeilen, wird die Seite scrollbar; „Weiter“ muss nach dem Scrollen erreichbar sein. Offline wird ohnehin nichts angelegt (ADR 0013).
6. **Keine lokalen CSS-Variablen im App-CSS:** Abgeleitete Maße werden als `calc()` aus den Tokens ausgeschrieben. Die Design-System-Regel „keine Variablen-Definition im App-CSS“ bleibt unverändert.

**Weitere benannte Prototyp-Abweichungen (ADR 0044):** Leiste unten bleibt bis PR 2; Straßenvorschläge 2,5 statt 4 Zeilen; `.panel` ohne Innenabstand nur im festen Modus; engere Knopf-Abstände bei 1101–1279 px Breite.

## Vorbehalt: Schwellen sind noch nicht am Gerät belegt

Die Schwellen und das Testmaß `PILOT` (1138 × 712, Playwright-Vorlage „Galaxy Tab S4“) sind **Annahmen**. Bei der Vorführung am 2026-11-02 kam die neue Fassung nachweislich am Tablet an (Asset-Hash im Serverlog), die feste Höhe griff aber nicht — das Gerät meldet also höchstens 1100 px Breite oder höchstens 520 px Höhe in CSS-Pixeln. Die Zahlen werden nach der Messung am Pilot-Tablet ([Q79](../open-questions.md)) nachgezogen; Punkt 1 gilt sinngemäß („nur, wo die feste Höhe ohne Ausblenden Platz hat“), die Zahlen nicht.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Feste Höhe nur im vollen Querformat, Tastatur als eigener Modus (vorgeschlagen)** | jede Höhe bleibt bedienbar; keine Liste mit 0 px; Modus kann gezielt ausblenden | zwei Schritte statt einem; bis PR 2 hilft es bei offener Tastatur nicht |
| Feste Höhe ab 761 px Breite (Plan, Prototyp) | näher am Prototyp | bei geringer Höhe verschwindet die Artikelliste, Seite scrollt trotzdem nicht |
| Kompaktstufe über die Höhe (ohne Tastatur-Erkennung) | ein Schritt | blendet die Beschriftung aus, ohne dass eine Tastatur offen ist — widerspricht dem Design-System; vermischt zwei Fälle |
| Meldungen und Offline-Hinweis oben im Fluss (Prototyp) | wie abgenommen | verschieben die Seite mitten im Tippen → falscher Artikel |

## Folgen

- E-d1 PR 1 ist gebaut und verifiziert, aber nicht vorgeführt; nach der Messung (Q79) werden Schwellen und Testmaß angepasst und erneut vorgeführt.
- E-d1 PR 2 baut den Modus `kb-open` auf dieser Grundlage.
- Das Viewport-Meta `interactive-widget=resizes-content` wirkt app-weit (Heute-Suche, Blätter, Anmeldung) — gehört in jeden Gerätedurchgang.
- iPad/Safari ignoriert `interactive-widget`; nicht Ziel des Piloten (Q53).
- Nach Annahme durch Sirat: Skill `fluvo-design-system` um die Regel „feste Höhe nur, wo sie ohne Ausblenden Platz hat“ ergänzen.

## Wann neu bewerten

- Nach der Messung am Pilot-Tablet (Q79), spätestens beim Gerätedurchgang E-e.
- Wenn das Pilot-Gerät wechselt oder doch im Hochformat genutzt wird.
- Wenn der Prototyp für `/neu` überarbeitet wird.
