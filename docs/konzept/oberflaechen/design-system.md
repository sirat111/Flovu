# Design-Framework fluvo — Tokens und Bausteine (K10, Stufe A + B)

> **Status:** **abgenommen** (Sirat, 2026-10-13, nach Kreuzverhör Runden 1–3 und Prüfung `a11y-architect`). Sichtbare Fassung: Design-System-Artefakt in Claude (Jarvis veröffentlicht). Sobald `tokens.css` im Code existiert, gilt der Code als einzige lebende Quelle; dieses Dokument wird dann Historie (§ 7).

**Zweck:** Eine Quelle für Farbe, Schrift, Abstand, Radius, Linie, Schatten und die sechs Zustände — hell und dunkel, in zwei Dichten — und zwölf wiederverwendbare Bausteine, damit jede Oberfläche (Annahme, Inhaber-Bereich, Betreiber-Zentrale, Restaurant-Website) daraus entsteht und nicht je Screen neu erfunden wird. Wireframes je Oberfläche entstehen in AP-012 mit `/design` **nur** aus diesen Tokens und Bausteinen.

**Grundlagen:** [AP-028](../../arbeitspakete/AP-028-design-framework.md) (Beschlüsse 1–12) · Skills `fluvo-design-system` (Abschnitt „Beschlossene Regeln"), `fluvo-ui-design` (Vorgaben je Oberfläche), `fluvo-accessibility` (WCAG 2.2 AA als Bauvorgabe) · K1-Fälle [FA-01](../anwendungsfaelle/FA-01-ki-nimmt-bestellung-auf.md), [FA-05](../anwendungsfaelle/FA-05-annahme-von-hand.md), [FA-11](../anwendungsfaelle/FA-11-aendern-und-stornieren.md), [FA-14](../anwendungsfaelle/FA-14-internetausfall.md), [FA-19](../anwendungsfaelle/FA-19-schicht-beginnen.md), [FA-22](../anwendungsfaelle/FA-22-gesundheitszustand-ueberwachen.md) · ADR 0011 (Inhaber am Handy).

---

## 1. Herleitung

**Vorbild ist die Logik, nicht die Optik.** Übernommen aus Material 3 in der Ausprägung von SaasAble (Phoenixcoded, MIT-Lizenz, `admin/vite/src/themes`): fünf Tonstufen je Farbe (`10` Text auf Fläche · `30` dunkle Variante · `40` Hauptton · `80` gedämpfter Hauptton im dunklen Thema · `90` helle Fläche hinter Text in `10`), eine neutrale **Oberflächen-Treppe statt Schatten**, Karten als Fläche + 1-px-Rand, Radien 8 px für Bedienelemente und 16 px für Container, zwei Schriftgewichte, Haarlinien-Schatten unter Knöpfen und Eingaben, Fokusring 3 px mit 20 % Alpha des Hauptton. MUI wird **nicht** eingeführt — die Regeln werden als eigene CSS-Variablen umgesetzt ([STACK] React + Vite PWA, Astro-Website).

**fluvo-Teal als Saat.** Alle Tonstufen sind aus `#14B8A6` im CIELAB-Farbraum berechnet: Farbton gehalten, Helligkeit (L\*) auf den Zielwert der Stufe gesetzt, Sättigung so weit zurückgenommen, bis der Wert im sRGB-Farbraum liegt; Stufen 80/90 zusätzlich gedämpft (Chroma × 0,45), damit helle Flächen ruhig bleiben. Neutral ist dieselbe Saat mit 8 % Sättigung („leicht teal-getönt, nie reines Grau"), Neutral-Variant mit 18 %. Die Semantikfarben Rot, Bernstein, Blau, Grün und Violett sind nach derselben Methode aus je einer Saat gerechnet, so dass alle Stufen 40 auf Weiß dieselbe Helligkeit und damit dieselben Kontraste haben.

**Warum Stufe 40 und nicht das Marken-Teal.** `#14B8A6` erreicht auf Weiß nur 2,49:1 — als Text oder Knopf-Fläche mit weißer Schrift nicht lesbar (WCAG verlangt 4,5:1 für Text, 3:1 für Bedienelemente). Stufe 40 `#0B6A5F` erreicht 6,48:1 auf Weiß und 6,15:1 auf dem Seitengrund, Weiß darauf 6,48:1. Das Marken-Teal bleibt Logo, App-Icon und große Markenflächen (Website-Hero, Cover) — `brand` ist ein eigener Token, damit niemand ihn „aus Versehen" als Text nimmt.

**Dunkles Thema nach der Material-3-Regel:** Stufe 80 wird zum Hauptton, Stufe 30 zur Fläche, Stufe 90 zum Text auf der Fläche; der Grund ist Neutral 10, die Treppe steigt nach oben.

## 2. Farb-Tokens

Namen sind semantisch (`primary`, nicht `teal-40`). Jeder Token existiert in beiden Themen; der Kontrast ist **beim Anlegen** geprüft (WCAG 2.x relative Luminanz), nicht später in der Komponente. Nachweis = Kontrast des Tokens gegen die Fläche, auf der er laut Verwendung steht. Ein Token ohne Nachweis existiert nicht.

### 2.1 Marke und Primär

| Token | hell | dunkel | Verwendung | Kontrastnachweis (hell · dunkel) |
|---|---|---|---|---|
| `brand` | `#14B8A6` | `#14B8A6` | Nur Logo, App-Icon, große Markenflächen, Markenkachel in der Seitenleiste. Nie Text, nie Knopf. | 2,49:1 auf Weiß — deshalb nie Text |
| `primary` | `#0B6A5F` (Teal 40) | `#9CD1C7` (Teal 80) | Hauptknopf-Fläche, Links, aktive Symbole, Fokus-Rand, Kante „neu" | 6,48:1 auf Weiß, 6,15:1 auf `surface` · 10,08:1 auf `surface` |
| `on-primary` | `#FFFFFF` | `#01201C` (Teal 10) | Text/Symbol auf `primary` | 6,48:1 · 10,09:1 |
| `primary-hover` | `#075048` (Teal 30) | `#B8EDE3` (Teal 90) | Hauptknopf Hover/gedrückt | Weiß darauf 9,33:1 · `on-primary` darauf 13,26:1 |
| `primary-container` | `#B8EDE3` (Teal 90, gedämpft) | `#075048` (Teal 30) | Aktiver Leisteneintrag, gewählte Kachel, Zustand „neu" | — (Fläche; Text siehe nächste Zeile) |
| `on-primary-container` | `#01201C` (Teal 10) | `#B8EDE3` (Teal 90) | Text auf `primary-container` | 13,28:1 · 7,23:1 |

Vollständige Teal-Skala (für spätere Tokens, nicht direkt verwenden): 10 `#01201C` · 20 `#003731` · 30 `#075048` · 40 `#0B6A5F` · 50 `#148578` · 60 `#15A292` · 80 `#9CD1C7` · 90 `#B8EDE3` · 95 `#C6FBF1`.

### 2.2 Neutral: Grund, Treppe, Text, Ränder

| Token | hell | dunkel | Verwendung | Kontrastnachweis (hell · dunkel) |
|---|---|---|---|---|
| `surface` | `#F2FBF9` (N 98) | `#161D1C` (N 10) | Seitengrund und Kartenfläche | Bezugsfläche aller Nachweise |
| `surface-dim` | `#D3DCDA` (N 87) | `#161D1C` | Abgedunkelter Grund hinter Dialogen | — |
| `surface-container-lowest` | `#FFFFFF` | `#111817` | Eingabefelder, Dialogfläche | `on-surface` 17,12:1 · 13,89:1 |
| `surface-container-low` | `#ECF6F4` (N 96) | `#1C2322` | Zeilen-Hover, Seitenleisten-Kopf | — |
| `surface-container` | `#E7F0EE` (N 94) | `#222928` | Seitenleiste, Segment-Gruppe, Kachel in Ruhe | `on-surface-variant` 8,06:1 · `primary` 8,73:1 |
| `surface-container-high` | `#E1EAE8` (N 92) | `#2B3230` | Gewähltes Segment, Nebenknopf gedrückt, Skelett | `on-surface-variant` 7,63:1 · 7,73:1 |
| `surface-container-highest` | `#DBE4E2` (N 90) | `#363D3C` | Deaktivierte Flächen, Zustand „storniert" | `on-surface` 13,21:1 · 8,58:1; `on-surface-variant` 7,22:1 · 6,55:1 |
| `on-surface` | `#161D1C` (N 10) | `#DBE4E2` (N 90) | Haupttext, Beträge | 16,26:1 · 13,21:1 auf `surface` |
| `on-surface-variant` | `#394A47` (NV 30) | `#B7CBC7` (NV 80) | Zweittext, Beschriftungen, Zeitstempel, Gruppenüberschriften, Symbole in Ruhe | 8,89:1 · 10,09:1 auf `surface` |
| `outline` | `#687B77` (NV 50) | `#8A9291` (N 60) | Rand von Eingabefeldern, Trennlinie mit Bedeutung, Symbol „storniert" | 4,25:1 · 5,38:1 — nur Ränder/Symbole, **nicht** Text |
| `outline-variant` | `#B7CBC7` (NV 80) | `#394A47` (NV 30) | Kartenrand, leise Trennlinien, Segment-Rand | 1,61:1 · 1,83:1 — bewusst leise, trägt keine Bedeutung |
| `inverse-surface` | `#2B3230` (N 20) | `#DBE4E2` (N 90) | Tooltip, Snackbar | — |
| `inverse-on-surface` | `#ECF6F4` (N 96) | `#2B3230` (N 20) | Text auf `inverse-surface` | 13,21:1 · 13,21:1 |
| `scrim` | `rgba(22,29,28,0.4)` | `rgba(0,0,0,0.6)` | Abdeckung hinter Dialogen | — |

Neutral-Skala: 10 `#161D1C` · 20 `#2B3230` · 30 `#414847` · 50 `#717977` · 60 `#8A9291` · 80 `#BFC8C6` · 87 `#D3DCDA` · 90 `#DBE4E2` · 92 `#E1EAE8` · 94 `#E7F0EE` · 96 `#ECF6F4` · 98 `#F2FBF9` · 99 `#F5FEFC`; dunkle Zwischenstufen `#111817` · `#1C2322` · `#222928` · `#363D3C`. Neutral-Variant: 30 `#394A47` · 50 `#687B77` · 80 `#B7CBC7` · 90 `#D2E7E3`.

### 2.3 Semantik (Rot · Bernstein · Blau · Grün · Violett)

Gleiche Treppe wie Primär — hell `X` = 40, `X-container` = 90, `on-X-container` = 10, `on-X` = Weiß; dunkel `X` = 80, `X-container` = 30, `on-X-container` = 90, `on-X` = 10.

| Familie | 10 | 30 | 40 | 80 | 90 | Verwendung |
|---|---|---|---|---|---|---|
| `error` (Rot) | `#3A0A00` | `#910911` | `#BE0C19` | `#FFB4A6` | `#FEDBD4` | Gefahr-Knopf, Fehlertext/-rand, Zustand „abgelehnt", Ampel Rot |
| `warning` (Bernstein) | `#291800` | `#683C04` | `#8A5106` | `#EABE96` | `#FFDCBE` | Zustand „wartet", Ampel Gelb, Offline-Band |
| `info` (Blau) | `#021A3F` | `#0B458E` | `#0F5CBA` | `#BAC4F7` | `#DCE1FF` | Ampel Information, Hinweisband ohne Dringlichkeit |
| `success` (Grün) | `#062100` | `#085316` | `#0C6E1F` | `#A9D1A5` | `#C5EDC0` | Bestätigung („gedruckt"), Ampel Grün — **kein** Bestellzustand |
| `purple` (Violett) | `#15075E` | `#4F3492` | `#6A4CAD` | `#D1BEEE` | `#EBDDFF` | Nur Zustand „Vorbestellung" |

Nachweise (gelten für alle fünf Familien, Abweichung ≤ 0,05): Stufe 40 auf Weiß 6,43–6,46:1, auf `surface` 6,11–6,14:1; Weiß auf 40 6,43–6,46:1; 10 auf 90 13,25–13,33:1; 30 auf 90 7,19–7,29:1; **40 auf 90 (Kante auf Fläche) 4,98–5,02:1**; dunkel: 80 auf Neutral 10 10,03–10,07:1; 10 auf 80 10,04–10,09:1; 90 auf 30 7,19–7,29:1; **80 auf 30 (Kante auf Fläche) 5,46–5,50:1**. Container gegen `surface` liegen bei ≈ 1,2:1 (hell) / ≈ 1,8:1 (dunkel) — **die Fläche allein trägt den Zustand nicht**; deshalb gibt es je Zustand eine Kante und ein Symbol (§ 6).

## 3. Die sechs Zustände

Je Zustand drei Tokens als Alias auf die Semantik-Treppe: **Fläche** (`state-x`), **Text** (`state-x-on`), **Kante und Symbol** (`state-x-edge`, 4 px links). Immer Farbe **und** Wort **und** Symbol. Rot und Grün unterscheiden sich auch in der Helligkeit; „storniert" ist bewusst neutral, Storno ist kein Alarm.

**Nur „neu" nutzt die Vollfläche** (Beschluss Kreuzverhör Runde 1, 2026-10-13): „neu" ist eine **Aufforderung** (quittieren), kein bloßer Zustand — die Bestellzeile und die Statusmarke werden vollflächig `primary-container` (Text `on-primary-container`, Kante `primary`). Alle übrigen Bestellzustände (`waiting`, `rejected`, `cancelled`, `preorder`) bleiben **leise**: Kante + Symbol + Wort auf `surface`, keine Vollfläche. `rejected` trägt die Dringlichkeit über `role="alert"`, nicht über die Fläche. Grund: die **Sonnenlicht-Probe** trennt Aufforderung von Zustand — im Scan bei grellem Licht sticht genau das eine heraus, was eine Handlung verlangt, statt dass mehrere Vollflächen um Aufmerksamkeit konkurrieren. Die **Ampel** (`alert-red/-yellow/-info`) ist davon ausgenommen: sie ist ein echter Alarm in der Betreiber-Zentrale (FA-22), kein Bestellzustand in der Liste, und bleibt gefüllt.

| Zustand | Fläche hell · dunkel | Text hell · dunkel | Kante/Symbol hell · dunkel | Wort | Symbol | Fall |
|---|---|---|---|---|---|---|
| `new` | `primary-container` `#B8EDE3` · `#075048` | `on-primary-container` `#01201C` · `#B8EDE3` (13,28 · 7,23) | `primary` `#0B6A5F` · `#9CD1C7` (5,02 · 5,49) | „Neu" | Glocke | FA-01: KI-Bestellung, zu quittieren; Ton + bleibende Markierung + Live-Region |
| `waiting` | `warning-container` `#FFDCBE` · `#683C04` | `on-warning-container` `#291800` · `#FFDCBE` (13,25 · 7,26) | `warning` `#8A5106` · `#EABE96` (4,98 · 5,50) | „Wartet" | Uhr | FA-14: Aktion in der Offline-Warteschlange, Beträge „ca." |
| `rejected` | `error-container` `#FEDBD4` · `#910911` | `on-error-container` `#3A0A00` · `#FEDBD4` (13,32 · 7,24) | `error` `#BE0C19` · `#FFB4A6` (5,01 · 5,48) | „Abgelehnt" + Grund | Warndreieck | Server verwirft die Aktion — `role="alert"`, bleibt bis bestätigt |
| `cancelled` | `surface-container-highest` `#DBE4E2` · `#363D3C` | `on-surface-variant` `#394A47` · `#B7CBC7` (7,22 · 6,55) | `outline` `#687B77` · `#8A9291` (3,46 · 3,49) | „Storniert" | Kreis mit Strich | FA-11; Betrag durchgestrichen |
| `preorder` | `purple-container` `#EBDDFF` · `#4F3492` | `on-purple-container` `#15075E` · `#EBDDFF` (13,33 · 7,29) | `purple` `#6A4CAD` · `#D1BEEE` (5,02 · 5,50) | „Vorbestellung 18:30" | Kalender | FA-01: Lieferzeit später am Tag |
| `alert-red` | `error-container` | `on-error-container` | `error` | „Rot — Drucker offline" | Warndreieck | FA-22: Störung, dringend |
| `alert-yellow` | `warning-container` | `on-warning-container` | `warning` | „Gelb — KI heute 0 Anrufe" | Ausrufezeichen im Kreis | FA-22: auffällig |
| `alert-info` | `info-container` `#DCE1FF` · `#0B458E` | `on-info-container` `#021A3F` · `#DCE1FF` (13,30 · 7,21) | `info` `#0F5CBA` · `#BAC4F7` (4,99 · 5,46) | „Information — Annahmestopp aktiv" | i im Kreis | FA-22, FA-23 |

## 4. Typografie

**Archivo** für alles (freie Google-Font-Familie, OFL) — **mitgeliefert** als woff2 im Repo mit `@font-face`, nie zur Laufzeit von Google geladen (Datenschutz, Offline-PWA). Das Design-System-Artefakt lädt sie zur Ansicht von Google Fonts; das ist die eine bewusste Ausnahme für die Leinwand. Gewichte **400** (Text) und **500** (Beschriftung, Überschriften); **600** allein für den großen Betrag. Überschriften nie fett, keine Versalien. Preise, Summen, Uhrzeiten, Bestellnummern mit `font-variant-numeric: tabular-nums`. Poppins/Nunito bleibt im Logo (Vault-Auftrag „Markenseite nachziehen").

| Stil | kompakt (px Größe/Zeile, Gewicht) | Touch | Verwendung |
|---|---|---|---|
| caption | `compact-caption` 12/16, 400 | `touch-caption` 14/18, 400 | Zeitstempel, Metadaten, Hilfetext, Gruppenüberschriften (dort 500) |
| body | `compact-body` 14/18, 400 | `touch-body` 16/22, 400 | Fließtext, Listenzeilen, Eingaben, Hinweisband |
| label | `compact-label` 14/18, 500 | `touch-label` 18/24, 500 | Knopf, Feld-Beschriftung, Statusmarke, Kachel |
| body-lg | `compact-body-lg` 16/20, 400 | — | Dialogtext |
| title-sm | `compact-title-sm` 18/22, 500 | — | Kartentitel, Dialogtitel |
| title | `compact-title` 20/24, 500 | `touch-title` 22/28, 500 | Seitentitel in der Kopfzeile, Dialog (Touch) |
| headline | `compact-headline` 24/28, 500 | — | Abschnittsüberschrift, größte Überschrift in Werkzeugen |
| amount-sm | (= `compact-label`) | `touch-amount-sm` 20/26, 500 | Betrag in der Zeile |
| amount | `compact-amount` 24/28, **600** | `touch-amount` 32/36, **600** | Soll-Betrag, Tagessumme, Summe im Dialog |
| display-sm / display / display-lg | 28/32 · 32/36 · 40/44, 500 | — | **Nur Website** (Abschnitt, Seitentitel, Speisekarten-Überschrift) |

Abweichung von der Vorgabe mit Begründung: Touch hat zusätzlich `touch-caption` 14/18 (Zweitzeile in Listen — 16 px wäre dort nicht mehr dicht) und `touch-title` 22/28 (Kopfzeile und Dialog brauchen eine Stufe über der Beschriftung 18); kompakt hat `compact-amount` 24/28 in 600 (die Beschlüsse nennen 600 nur „für große Beträge", ohne kompakte Größe — 24 ist die Headline-Größe und damit die größte in Werkzeugen).

## 5. Abstand, Radius, Linie, Schatten, Maße

| Familie | Tokens | Regel |
|---|---|---|
| Abstand (4-px-Raster) | `space-1` 4 · `space-2` 8 · `space-3` 12 · `space-4` 16 · `space-5` 20 · `space-6` 24 · `space-7` 32 · `space-8` 40 · `space-9` 48 · `space-10` 64 | Kartenpolster `space-6` kompakt / `space-4` Touch; zwischen zwei Tippzielen ≥ `space-2`; `space-10` nur Website |
| Radius | `radius-sm` 4 · `radius-md` 8 · `radius-lg` 16 · `radius-full` 999 | 8 für alles, was man anfasst (Knopf, Feld, Segment, Kachel, Leisteneintrag); 16 für alles, was etwas enthält (Karte, Dialog, Hinweisband); 4 für Marken; `full` nur Pillen (Website) und Avatare |
| Linie | `stroke-hairline` 1 · `stroke-icon` 1,75 · `stroke-edge` 4 · `stroke-focus` 3 | Rand · Symbolstrich · Zustandskante · Fokusring |
| Schatten | `shadow-hairline` `0 0.7px 1.4px rgba(22,29,28,.05)` (dunkel `rgba(0,0,0,.3)`) · `shadow-tooltip` `0 4px 12px rgba(22,29,28,.12)` (dunkel `.5`) · `shadow-focus` `0 0 0 3px rgba(11,106,95,.2)` (dunkel `rgba(156,209,199,.3)`) · `shadow-focus-error` `0 0 0 3px rgba(190,12,25,.2)` (dunkel `rgba(255,180,166,.3)`) | Keine Schatten für Tiefe — die Oberflächen-Treppe. Haarlinie unter Knopf/Feld in Ruhe; Tooltip/Menü/Snackbar das Einzige, was schwebt; Fokusring immer **plus** 1-px-Rand in `primary` (Sonnenlicht), nie `outline: none` ohne Ersatz |
| Maße | `touch-target` 48 · `touch-target-primary` 56 · `control-compact-sm` 36 · `control-compact` 40 · `control-compact-lg` 48 · `input-compact` 36 · `header-compact` 48 · `header-touch` 56 · `sidebar-width` 260 · `tile-touch` 72 · `icon-sm` 20 · `icon-md` 24 | Touch nie unter 48 px; ein Hauptknopf je Ansicht mit 56 px |

### Zwei Dichten (`data-density` auf `:root`)

| | kompakt | Touch |
|---|---|---|
| Wer | Inhaber am Rechner, Betreiber-Zentrale | Annahme am Handgerät, Inhaber am Handy |
| Text / Beschriftung | 14 / 14 (500) | 16 / 18 (500) |
| Bedienelement · Eingabefeld · Kopfzeile | 40 (36/48) · 36 · 48 | 48 (Hauptknopf 56) · 48 · 56 |
| Kartenpolster · Listenzeile · Kachel | `space-6` · 48 · 48 | `space-4` · 72 · 72 |
| Navigation | Seitenleiste 260 px (Schiene 40 px) | Menü-Knopf in der Kopfzeile |
| Mindestbreite | — | **360 px** |

### Zwei Themen (`data-theme` auf `:root`)

Beide vollständig; Vorgabe folgt `prefers-color-scheme`; Umschalter je **Gerät**, nicht je Person — er liegt in den **Geräte-Einstellungen**, nicht in der Kopfzeile (Beschluss Runde 2, 2026-10-13). Website nur hell. Jeder Text ≥ 4,5:1 (ab 24 px: 3:1), jede Zustandskante und jedes Bedienelement ≥ 3:1 — in beiden Themen, siehe Nachweise in § 2–3.

### Ikonografie

Inline-SVG mit Strich: `fill: none; stroke: currentColor; stroke-width: 1,75 px; stroke-linecap/linejoin: round`, auf 24er-Raster, dargestellt in `icon-sm` 20 (kompakt) / `icon-md` 24 (Touch). Kein Icon-Paket, keine Emojis. Fester Vorrat: Glocke, Uhr, Warndreieck, Kreis mit Strich, Kalender, Ausrufezeichen im Kreis, i im Kreis, Funk/Funk-aus, Person, Schloss, Drucker, Telefon, Haken, Schließen, Pfeil, Plus, Menü, Liste, Karte, Kasse. Jeder Symbolknopf hat `aria-label`, das Symbol `aria-hidden="true"`.

## 6. Die zwölf Bausteine (Stufe B)

Je Baustein: Zustände, Dichten, Pflicht-Attribute. Ausführlich mit Vorschau im Artefakt (`components/<Name>/README.md`). Neue Bausteine entstehen **im Framework** über `/design`, nicht im Screen.

| # | Baustein | Artefakt | Zustände | Pflicht-Attribute | Fälle |
|---|---|---|---|---|---|
| 1 | Knopf | `Button` | Haupt (`primary`, einmal je Ansicht) · Neben (Rand `outline`, Text `primary`) · Gefahr (`error`, nur Storno/Löschen) · Symbol (40/48 Quadrat); Hover, Fokus, deaktiviert, **wartet** (`aria-busy`, Uhr) | `<button type="button">`, Symbolknopf `aria-label`, wartend `aria-busy="true"` | FA-05, FA-11, FA-14 |
| 2 | Kachel | `Tile` | Standard, Hover, Fokus, gewählt (`primary-container`), nicht verfügbar (durchgestrichen + Symbol + Text), KI-Vorschlag (Glocke, „KI hat 45 genannt") | `aria-pressed`, Gruppe `role="group" aria-label`, `disabled` | FA-05, FA-01/FA-06 (Rasterzeit) |
| 3 | Listenzeile Bestellung | `OrderRow` | neu (**einzige Vollfläche**, `primary-container`, bleibt bis Quittierung) · wartet (Kante, „ca.") · abgelehnt (**leise:** Kante, Grund + nächste Handlung, `role="alert"` — keine Vollfläche) · storniert (Betrag durchgestrichen) · Vorbestellung (Kante + Uhrzeit); Hover, Auswahl, Fokus | `<ul aria-label>`, Zeile `<button>`/`<a>`, Zähler in `role="status"` | FA-01, FA-05, FA-11, FA-14 |
| 4 | Statusmarke | `StatusBadge` | die sechs Zustände (§ 3) + Bestätigung + neutral; **nur „Neu" gefüllt** (`primary-container`), die übrigen Bestellzustände als Kante + Text, die Ampel gefüllt | Symbol `aria-hidden`, „Abgelehnt" `role="alert"` | FA-01, FA-11, FA-14, FA-22 |
| 5 | Hinweisband | `NoticeBand` | Offline (Zahl wartender Aktionen, bleibt) · Hinweis mit „Trotzdem anlegen" · Annahmestopp · Abgelehnt („Verstanden", nie von selbst weg) · Bestätigung (schließbar) | `role="status"`/`role="alert"`, Schließen `aria-label` | FA-05, FA-14, FA-23 |
| 6 | Kopfzeile | `Header` | Titel · Zähler „n neu" · Verbindung (verbunden/offline) · aktive Person mit PIN-Wechsel (ein Knopf); 360-px-Variante | `<header>` + ein `<h1>`, Person `aria-label`, Verbindung/Zähler `role="status"` | FA-19, FA-01, FA-14 |
| 7 | Eingabefeld | `TextField` | Standard, Hover, Fokus, Fehler (Text sagt, was zu tun ist), deaktiviert (mit Grund), nur lesen (Werte vom Server), Zahl (`inputmode`, rechtsbündig), PIN, Mehrzeiler | `<label for>`, `aria-describedby`, `aria-invalid` + `role="alert"`, `required` | FA-05, FA-19, FA-11 |
| 8 | Dialog | `Dialog` | Storno mit Pflichtgrund (Kategorie als `radiogroup` vom Server, Einfachwahl; Freitext **nur bei „Sonstiges“** — sonst ausgeblendet), Handlungsknopf deaktiviert bis Grund steht, Fehler „Grund fehlt“; Touch: Knöpfe untereinander | `role="dialog" aria-modal aria-labelledby aria-describedby`, Chips `role="radiogroup"`/`radio` + `aria-checked`, Fokusfalle, Escape, Rückkehr zum Auslöser | FA-11, ADR 0011, FA-23 |
| 9 | Betrag | `Amount` | groß (600) · klein · Tabelle; vorläufig („ca." + Uhr) · storniert (durchgestrichen) · negativ (`error` + Minuszeichen) · gedämpft | Text, nicht Bild; `tabular-nums`; keine Rechnung im Client | FA-14, FA-16, ADR 0011 |
| 10 | Segment-Schalter | `SegmentedControl` | Standard, gewählt (`primary-container` + 1-px-Rand `primary` + führender Haken, wie `Tile`), Hover, Fokus, nicht verfügbar (durchgestrichen, bleibt sichtbar; mit Grund `aria-disabled`, ohne Grund `disabled`), Zähler (`aria-label`) | `role="radiogroup"`/`radio` + `aria-checked` (Einfachwahl) oder `aria-pressed` (Filter); Segmente selbst 48 px (Touch), Gruppenpolster außen | FA-05, FA-15 |
| 11 | Seitenleiste | `Sidebar` | aktiv (`primary-container`), Hover, Fokus, Zähler, Störung (Wort + Symbol), Schiene (nur Symbole mit `aria-label`); **nur kompakt** | `<nav aria-label>`, `<a href>`, `aria-current="page"`, Gruppen `aria-labelledby` | FA-16, FA-22 |
| 12 | Karte / Kartengruppe | `Card` | Karte · Kartengruppe mit Trennlinien · Ampel-Karte (Kante + Wort + Grund, keine Bestellinhalte) · leer · laden (`aria-busy`, Skelett) | `<section aria-labelledby>`, `aria-busy` + `role="status"` beim Laden | FA-22, FA-16, ADR 0011 |

## 7. Regeln für Screens (ab AP-012, `/design`)

1. Erst die fünf Fragen (`fluvo-ui-design`), dann die bedienten Fälle und die Klickzählung — dann der Screen.
2. Nur Tokens und Bausteine aus diesem Dokument. Fehlt ein Baustein, entsteht er hier, nicht im Screen.
3. Ein Hauptknopf je Ansicht, stabil an derselben Stelle (Touch: unten rechts, 56 px). Hinweise statt Sperren.
4. Jede Ansicht hat leer, laden, offline (dauerhaft, „Offline — 3 Aktionen warten"), abgelehnt (nie lautlos) und Fehler — und die Dunkel-Variante.
5. Die sechs Zustände immer mit Farbe + Wort + Symbol; die Ampel nie ohne Grund im Klartext.
6. Beträge vom Server, formatiert in Cent, `tabular-nums`, nie im Client gerechnet.
7. Werkzeuge streng: keine Verläufe, Blobs, Karten in Karten, übergroßen Überschriften, keinen Text, der den Knopf daneben erklärt, keine Emojis. Website weicher (Pillen, leichte Überschriften) aus denselben Tokens.
8. Referenz Android/Chrome, alles ab 360 px; kein Entwurf, der erst auf einem iPad gut aussieht.
9. Keine Personendaten, wo sie nicht zur Arbeit nötig sind; Nummer vor Name; Freitextfelder mit „ohne Namen", wenn sie protokolliert werden.

### Durchsetzung — drei Zäune (Beschluss Kreuzverhör Runde 3, 2026-10-13)

1. **Hook gegen freie Werte.** Mit dem ersten Oberflächen-Code-AP kommt ein Hook, der freie Hex-, `rgb()`- und `px`-Werte außerhalb von `tokens.css` blockiert — nach demselben Muster wie der Business-Brain-Hook. Was nicht auf der Token-Skala liegt, lässt sich nicht einchecken.
2. **Eine lebende Quelle.** Sobald `tokens.css` im Code existiert, ist **der Code** die einzige lebende Quelle. Dieses Design-System-Artefakt wird dann **nicht mehr nachgezogen, sondern ist Historie**; eine Token-Seite im Cockpit wird aus `tokens.css` erzeugt, nicht von Hand gepflegt.
3. **Eine Farbwahl ist eine Token-Frage.** „Mach den Knopf grün" wird mit „`success` oder ein neuer Token?" beantwortet — nie mit einem Hex-Wert. Neue Farben entstehen als benannte Tokens mit Kontrastnachweis, nicht im Screen.

## 7a. Website und Tenant-Akzent (Beschluss Kreuzverhör Runde 2, 2026-10-13)

**(a) Website-Stimmung als Framework-Varianten.** Die weichere Website-Optik (Pillen-Knöpfe in `radius-full`, Überschriften in Gewicht 400, großzügigere Abstände mit `space-9`/`space-10`) entsteht erst, wenn die Website dran ist — und **immer als Varianten im Framework** (z. B. `Button` Variante „pill", eine leichtere Überschriften-Stufe), **nie frei im Website-Screen**. Die Website nimmt dieselben Tokens wie die Werkzeuge, nur andere Bausteinvarianten.

**(b) Tenant-Akzent über dieselbe Rechnung.** Der Akzent je Restaurant (die Markenfarbe des Tenants) wird mit **derselben CIELAB-Tonstufen-Rechnung** abgeleitet, aus der die Teal-Skala entstand (§ 1): Farbton gehalten, Helligkeit (L\*) auf den Zielwert der Stufen **10/30/40/80/90** gesetzt, Sättigung in den sRGB-Farbraum geschoben, **Chroma bei 80/90 × 0,45**. **Stufe 40 ist immer die Aktionsfarbe mit Weiß darauf** — damit sind die Kontrastnachweise (Text ≥ 4,5:1, Bedienelement/Kante ≥ 3:1, in beiden Themen) für **jede** Restaurant-Farbe automatisch gewahrt, ohne Prüfung je Tenant. Überschrieben werden je Tenant **nur** die `primary`-Familie, Logo und Schrift; **Layout, Abstände und Typografie nie**. Das Rechenskript (dieselbe Methode wie die Teal-Herleitung) kommt **mit der Website-Scheibe in den Code**, nicht in dieses Artefakt.

## 8. Nicht Teil dieses Frameworks

Wireframes je Oberfläche (AP-012) · Bon-Layout · Website-Hero und Marketing-Blöcke · Diagramme, sortierbare Tabellen, Datumswähler · Stufe C (Muster wie „Liste + Detail") — nach den ersten echten Screens · Produktionscode (`tokens.css`, Komponenten) — kommt mit der ersten Oberflächen-Scheibe auf Ansage.

## 9. Offene Fragen

> **Frage an Sirat:** Welches Handgerät nutzt der Pilot (Modell, Bildschirmdiagonale, Auflösung)? Die Touch-Dichte ist auf 360 px Mindestbreite und ≥ 48-px-Ziele ausgelegt; ein sehr kleines oder sehr grobes Display ändert Kachelhöhe (`tile-touch` 72) und Zeilenhöhe. (AP-028 „Braucht von Sirat", AP-002)

> ~~**Frage an Sirat:** Soll der Theme-Umschalter in der Annahme sichtbar in der Kopfzeile stehen oder nur in den Geräte-Einstellungen?~~ **Entschieden 2026-10-13 (Runde 2):** nur in den Geräte-Einstellungen; die Kopfzeile zeigt Person, Verbindung und „n neu".

> ~~**Frage an Sirat:** Reichen vier Chips plus Freitext am Handgerät, oder soll der Freitext bei gewählter Kategorie entfallen?~~ **Entschieden 2026-10-13 (Runde 2):** Freitext nur bei „Sonstiges" (passt zu AP-022: `end_reason_note` nur bei `other`). Dialog-Baustein entsprechend anpassen.

> ~~**Frage an Sirat:** Archivo-woff2 jetzt oder mit der ersten Oberflächen-Scheibe?~~ **Entschieden 2026-10-13 (Runde 2):** mit der ersten Oberflächen-Scheibe (Lizenzdatei OFL dazu).

## 10. Rückverfolgung

- **K1-Fälle:** FA-01 (neu, Vorbestellung, KI-Zeit), FA-05 (Kacheln, Hinweise statt Sperren, Hauptknopf), FA-11 (Storno-Dialog, storniert), FA-14 (Offline-Band, wartet, vorläufige Beträge), FA-19 (aktive Person, PIN), FA-22 (Ampel, keine Bestellinhalte), FA-23 (Annahmestopp), FA-16 (Tagesabschluss-Karte); ADR 0011 (Abschluss am Handy in einer Spalte).
- **Skills:** `fluvo-design-system` (Regeln, Prüfliste, Audit), `fluvo-ui-design` (fünf Fragen, Vorgaben je Oberfläche), `fluvo-accessibility` (Kontrast, Zustände ohne reine Farbcodierung, Prüfliste), `fluvo-offline-pwa` (Offline-Zustände).
- **Agenten:** `ui-designer` (Entwurf), `a11y-architect` (Prüfung), Jarvis (Veröffentlichung, Vorführung).
- **Artefakt:** Design-System „fluvo" in Claude — `README.md` (Markenbuch), `tokens.json`, `components/<Name>/` (12 Bausteine + Cover), `assets/Logos/`.
