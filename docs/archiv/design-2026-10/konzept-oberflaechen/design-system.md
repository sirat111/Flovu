# Design-Framework fluvo — Tokens und Bausteine (K10, Stufe A + B)

> **Status:** **abgenommen** (Sirat, 2026-10-13, nach Kreuzverhör Runden 1–3 und Prüfung `a11y-architect`); **verfeinert AP-031 Stufe 0** (Sirat, 2026-10-15: Markenton nach Petrol verschoben, Neutrale weniger getönt, Motion-Tokens, Tenant-Akzent nur Website, Oberflächentexte ohne Gedankenstrich, Rolle statt Vorname). Sichtbare Fassung: Design-System-Artefakt in Claude (Jarvis veröffentlicht). Sobald `tokens.css` im Code existiert, gilt der Code als einzige lebende Quelle; dieses Dokument wird dann Historie (§ 7).

**Zweck:** Eine Quelle für Farbe, Schrift, Abstand, Radius, Linie, Schatten, Bewegung und die sechs Zustände — hell und dunkel, in zwei Dichten — und zwölf wiederverwendbare Bausteine, damit jede Oberfläche (Annahme, Inhaber-Bereich, Betreiber-Zentrale, Restaurant-Website) daraus entsteht und nicht je Screen neu erfunden wird. Wireframes je Oberfläche entstehen in AP-012 mit `/design` **nur** aus diesen Tokens und Bausteinen.

**Grundlagen:** [AP-028](../../arbeitspakete/AP-028-design-framework.md) (Beschlüsse 1–12) · [AP-031](../../arbeitspakete/AP-031-design-bausteine-annahme.md) (Stufe 0: Anti-Slop, Kritik der 12 Bausteine) · Skills `fluvo-design-system` (Abschnitt „Beschlossene Regeln"), `fluvo-ui-design` (Vorgaben je Oberfläche), `fluvo-accessibility` (WCAG 2.2 AA als Bauvorgabe) · K1-Fälle [FA-01](../anwendungsfaelle/FA-01-ki-nimmt-bestellung-auf.md), [FA-05](../anwendungsfaelle/FA-05-annahme-von-hand.md), [FA-11](../anwendungsfaelle/FA-11-aendern-und-stornieren.md), [FA-14](../anwendungsfaelle/FA-14-internetausfall.md), [FA-19](../anwendungsfaelle/FA-19-schicht-beginnen.md), [FA-22](../anwendungsfaelle/FA-22-gesundheitszustand-ueberwachen.md) · ADR 0011 (Inhaber am Handy).

---

## 1. Herleitung

**Vorbild ist die Logik, nicht die Optik.** Übernommen aus Material 3 in der Ausprägung von SaasAble (Phoenixcoded, MIT-Lizenz, `admin/vite/src/themes`): fünf Tonstufen je Farbe (`10` Text auf Fläche · `30` dunkle Variante · `40` Hauptton · `80` gedämpfter Hauptton im dunklen Thema · `90` helle Fläche hinter Text in `10`), eine neutrale **Oberflächen-Treppe statt Schatten**, Karten als Fläche + 1-px-Rand, Radien 8 px für Bedienelemente und 16 px für Container, zwei Schriftgewichte, Haarlinien-Schatten unter Knöpfen und Eingaben, Fokusring 3 px mit 20 % Alpha des Haupttons. MUI wird **nicht** eingeführt — die Regeln werden als eigene CSS-Variablen umgesetzt ([STACK] React + Vite PWA, Astro-Website).

**fluvo-Teal als Saat, Petrol statt Tailwind-Standard (AP-031, 2026-10-15).** Der Markenton ist `#02A7A7` (vorher `#14B8A6`). Grund: `#14B8A6` ist exakt Tailwind `teal-500`, der Standardton vieler KI-Oberflächen — ihn als Saat zu halten liefe § 7b (Anti-Slop) zuwider. Der Ton ist deshalb im CIELAB-Raum auf den Farbton **196°** (Richtung Petrol) gelegt; die Helligkeiten (L\*) der Stufen bleiben unverändert, deshalb sind **alle Kontraste praktisch gleich**. Alle Tonstufen sind aus `#02A7A7` berechnet: Farbton gehalten, Helligkeit (L\*) auf den Zielwert der Stufe gesetzt, Sättigung so weit zurückgenommen, bis der Wert im sRGB-Farbraum liegt; Stufen 80/90 zusätzlich gedämpft (Chroma × 0,45), damit helle Flächen ruhig bleiben. Neutral ist dieselbe Saat mit **deutlich reduzierter Tönung** (Chroma N 1,6 / Neutral-Variant 3,6) — „leicht teal-getönt, nie reines Grau", aber ruhiger als zuvor. Die Semantikfarben Rot, Bernstein, Blau, Grün und Violett sind nach derselben Methode aus je einer Saat gerechnet und **gegenüber dem 2026-10-13-Stand unverändert**, so dass alle Stufen 40 auf Weiß dieselbe Helligkeit und damit dieselben Kontraste haben.

**Warum Stufe 40 und nicht das Marken-Teal.** `#02A7A7` erreicht auf Weiß nur 2,96:1 — als Text oder Knopf-Fläche mit weißer Schrift nicht lesbar (WCAG verlangt 4,5:1 für Text, 3:1 für Bedienelemente). Stufe 40 `#006A69` erreicht 6,43:1 auf Weiß und 6,11:1 auf dem Seitengrund, Weiß darauf 6,43:1. Das Marken-Teal bleibt Logo, App-Icon und große Markenflächen (Website-Hero, Cover) — `brand` ist ein eigener Token, damit niemand ihn „aus Versehen" als Text nimmt.

**Dunkles Thema nach der Material-3-Regel:** Stufe 80 wird zum Hauptton, Stufe 30 zur Fläche, Stufe 90 zum Text auf der Fläche; der Grund ist Neutral 10, die Treppe steigt nach oben.

## 2. Farb-Tokens

Namen sind semantisch (`primary`, nicht `teal-40`). Jeder Token existiert in beiden Themen; der Kontrast ist **beim Anlegen** geprüft (WCAG 2.x relative Luminanz), nicht später in der Komponente. Nachweis = Kontrast des Tokens gegen die Fläche, auf der er laut Verwendung steht. Ein Token ohne Nachweis existiert nicht. Die Zahlen unten sind die für die Petrol-Skala neu gerechneten Werte (CIELAB, 2026-10-15; Komma als Dezimaltrenner).

### 2.1 Marke und Primär

| Token | hell | dunkel | Verwendung | Kontrastnachweis (hell · dunkel) |
|---|---|---|---|---|
| `brand` | `#02A7A7` | `#02A7A7` | Nur Logo, App-Icon, große Markenflächen, Markenkachel in der Seitenleiste. Nie Text, nie Knopf. | 2,96:1 auf Weiß — deshalb nie Text |
| `primary` | `#006A69` (Teal 40) | `#9BD0CF` (Teal 80) | Hauptknopf-Fläche, Links, aktive Symbole, Fokus-Rand, Kante „neu" | 6,43:1 auf Weiß, 6,11:1 auf `surface` · 10,06:1 auf `surface` |
| `on-primary` | `#FFFFFF` | `#002020` (Teal 10) | Text/Symbol auf `primary` | 6,43:1 · 10,03:1 |
| `primary-hover` | `#014F4F` (Teal 30) | `#B7ECEB` (Teal 90) | Hauptknopf Hover/gedrückt | Weiß darauf 9,41:1 · `on-primary` darauf 13,21:1 |
| `primary-container` | `#B7ECEB` (Teal 90, gedämpft) | `#014F4F` (Teal 30) | Aktiver Leisteneintrag, gewählte Kachel, Zustand „neu" | — (Fläche; Text siehe nächste Zeile) |
| `on-primary-container` | `#002020` (Teal 10) | `#B7ECEB` (Teal 90) | Text auf `primary-container` | 13,21:1 · 7,26:1 |

Vollständige Teal-Skala (für spätere Tokens, nicht direkt verwenden): 10 `#002020` · 20 `#013737` · 30 `#014F4F` · 40 `#006A69` · 50 `#038584` · 60 `#03A1A1` · 80 `#9BD0CF` · 90 `#B7ECEB` · 95 `#C5FBFA`.

### 2.2 Neutral: Grund, Treppe, Text, Ränder

| Token | hell | dunkel | Verwendung | Kontrastnachweis (hell · dunkel) |
|---|---|---|---|---|
| `surface` | `#F5FAFA` (N 98) | `#191C1C` (N 10) | Seitengrund und Kartenfläche | Bezugsfläche aller Nachweise |
| `surface-dim` | `#D6DBDB` (N 87) | `#191C1C` | Abgedunkelter Grund hinter Dialogen | — |
| `surface-container-lowest` | `#FFFFFF` | `#141717` | Eingabefelder, Dialogfläche | `on-surface` 17,15:1 · 13,94:1 |
| `surface-container-low` | `#F0F5F5` (N 96) | `#1F2222` | Zeilen-Hover, Seitenleisten-Kopf | — |
| `surface-container` | `#EAEFEF` (N 94) | `#252828` | Seitenleiste, Segment-Gruppe, Kachel in Ruhe | `on-surface-variant` 8,08:1 · `primary` 8,72:1 |
| `surface-container-high` | `#E4E9E9` (N 92) | `#2E3131` | Gewähltes Segment, Nebenknopf gedrückt, Skelett | `on-surface-variant` 7,65:1 · 7,75:1 |
| `surface-container-highest` | `#DFE3E3` (N 90) | `#393C3C` | Deaktivierte Flächen, Zustand „storniert" | `on-surface` 13,26:1 · 8,61:1; `on-surface-variant` 7,25:1 · 6,58:1 |
| `on-surface` | `#191C1C` (N 10) | `#DFE3E3` (N 90) | Haupttext, Beträge | 16,29:1 · 13,26:1 auf `surface` |
| `on-surface-variant` | `#404848` (NV 30) | `#BFC9C8` (NV 80) | Zweittext, Beschriftungen, Zeitstempel, Platzhalter, Gruppenüberschriften, Symbole in Ruhe | 8,91:1 · 10,13:1 auf `surface` |
| `outline` | `#707978` (NV 50) | `#8D9191` (N 60) | Rand von Eingabefeldern und Bedienelementen, Trennlinie mit Bedeutung, Symbol „storniert" | 4,25:1 · 5,38:1 — nur Ränder/Symbole, **nicht** Text |
| `outline-variant` | `#BFC9C8` (NV 80) | `#404848` (NV 30) | Kartenrand, leise Trennlinien | 1,61:1 · 1,83:1 — bewusst leise, trägt keine Bedeutung |
| `inverse-surface` | `#2E3131` (N 20) | `#DFE3E3` (N 90) | Tooltip, Snackbar | — |
| `inverse-on-surface` | `#F0F5F5` (N 96) | `#2E3131` (N 20) | Text auf `inverse-surface` | 13,21:1 · 13,21:1 |
| `scrim` | `rgba(25,28,28,0.4)` | `rgba(0,0,0,0.6)` | Abdeckung hinter Dialogen | — |

Neutral-Skala: 10 `#191C1C` · 20 `#2E3131` · 30 `#444747` · 50 `#747878` · 60 `#8D9191` · 80 `#C3C7C7` · 87 `#D6DBDB` · 90 `#DFE3E3` · 92 `#E4E9E9` · 94 `#EAEFEF` · 96 `#F0F5F5` · 98 `#F5FAFA` · 99 `#F8FDFD`; dunkle Zwischenstufen `#141717` · `#1F2222` · `#252828` · `#393C3C`. Neutral-Variant: 30 `#404848` · 50 `#707978` · 80 `#BFC9C8`.

### 2.3 Semantik (Rot · Bernstein · Blau · Grün · Violett)

Gleiche Treppe wie Primär — hell `X` = 40, `X-container` = 90, `on-X-container` = 10, `on-X` = Weiß; dunkel `X` = 80, `X-container` = 30, `on-X-container` = 90, `on-X` = 10. Die Semantikfarben sind gegenüber dem 2026-10-13-Stand **unverändert**; nur ihre Kontraste gegen die (minimal verschobenen) neutralen Flächen sind neu nachgerechnet und bleiben überall ≥ 4,6 (hell) bzw. ≥ 5,5 (dunkel).

| Familie | 10 | 30 | 40 | 80 | 90 | Verwendung |
|---|---|---|---|---|---|---|
| `error` (Rot) | `#3A0A00` | `#910911` | `#BE0C19` | `#FFB4A6` | `#FEDBD4` | Gefahr-Knopf, Fehlertext/-rand, Zustand „abgelehnt", Ampel Rot |
| `warning` (Bernstein) | `#291800` | `#683C04` | `#8A5106` | `#EABE96` | `#FFDCBE` | Zustand „wartet", Ampel Gelb, Offline-Band |
| `info` (Blau) | `#021A3F` | `#0B458E` | `#0F5CBA` | `#BAC4F7` | `#DCE1FF` | Ampel Information, Hinweisband ohne Dringlichkeit |
| `success` (Grün) | `#062100` | `#085316` | `#0C6E1F` | `#A9D1A5` | `#C5EDC0` | Bestätigung („gedruckt"), Ampel Grün — **kein** Bestellzustand |
| `purple` (Violett) | `#15075E` | `#4F3492` | `#6A4CAD` | `#D1BEEE` | `#EBDDFF` | Nur Zustand „Vorbestellung" |

Nachweise (gelten für alle fünf Familien, Abweichung ≤ 0,05): Stufe 40 auf Weiß 6,43–6,46:1, auf `surface` 6,10–6,13:1; Weiß auf 40 6,43–6,46:1; 10 auf 90 13,25–13,33:1; 30 auf 90 7,19–7,29:1; **40 auf 90 (Kante auf Fläche) 4,98–5,02:1**; dunkel: 80 auf Neutral 10 10,05–10,09:1; 10 auf 80 10,04–10,09:1; 90 auf 30 7,19–7,29:1; **80 auf 30 (Kante auf Fläche) 5,46–5,50:1**. Container gegen `surface` liegen bei ≈ 1,2:1 (hell) / ≈ 1,8:1 (dunkel) — **die Fläche allein trägt den Zustand nicht**; deshalb gibt es je Zustand eine Kante und ein Symbol (§ 6).

## 3. Die sechs Zustände

Je Zustand drei Tokens als Alias auf die Semantik-Treppe: **Fläche** (`state-x`), **Text** (`state-x-on`), **Kante und Symbol** (`state-x-edge`, 4 px links). Immer Farbe **und** Wort **und** Symbol. Rot und Grün unterscheiden sich auch in der Helligkeit; „storniert" ist bewusst neutral, Storno ist kein Alarm.

**Nur „neu" nutzt die Vollfläche** (Beschluss Kreuzverhör Runde 1, 2026-10-13): „neu" ist eine **Aufforderung** (quittieren), kein bloßer Zustand — die Bestellzeile und die Statusmarke werden vollflächig `primary-container` (Text `on-primary-container`, Kante `primary`). Alle übrigen Bestellzustände (`waiting`, `rejected`, `cancelled`, `preorder`) bleiben **leise**: Kante + Symbol + Wort auf `surface`, keine Vollfläche. `rejected` trägt die Dringlichkeit über `role="alert"`, nicht über die Fläche. Grund: die **Sonnenlicht-Probe** trennt Aufforderung von Zustand — im Scan bei grellem Licht sticht genau das eine heraus, was eine Handlung verlangt, statt dass mehrere Vollflächen um Aufmerksamkeit konkurrieren. Die **Ampel** (`alert-red/-yellow/-info`) ist davon ausgenommen: sie ist ein echter Alarm in der Betreiber-Zentrale (FA-22), kein Bestellzustand in der Liste, und bleibt gefüllt. In den **Werkzeugen** hängt „neu" fest an fluvo-`primary`, nie am Tenant-Akzent (§ 7a).

| Zustand | Fläche hell · dunkel | Text hell · dunkel | Kante/Symbol hell · dunkel | Wort | Symbol | Fall |
|---|---|---|---|---|---|---|
| `new` | `primary-container` `#B7ECEB` · `#014F4F` | `on-primary-container` `#002020` · `#B7ECEB` (13,21 · 7,26) | `primary` `#006A69` · `#9BD0CF` (4,96 · 5,52) | „Neu" | Glocke | FA-01: KI-Bestellung, zu quittieren; Ton + bleibende Markierung + Live-Region |
| `waiting` | `warning-container` `#FFDCBE` · `#683C04` | `on-warning-container` `#291800` · `#FFDCBE` (13,25 · 7,26) | `warning` `#8A5106` · `#EABE96` (4,98 · 5,50) | „Wartet" | Uhr | FA-14: Aktion in der Offline-Warteschlange, Beträge „ca." |
| `rejected` | `error-container` `#FEDBD4` · `#910911` | `on-error-container` `#3A0A00` · `#FEDBD4` (13,32 · 7,24) | `error` `#BE0C19` · `#FFB4A6` (5,01 · 5,48) | „Abgelehnt" + Grund | Warndreieck | Server verwirft die Aktion, `role="alert"`, bleibt bis bestätigt |
| `cancelled` | `surface-container-highest` `#DFE3E3` · `#393C3C` | `on-surface-variant` `#404848` · `#BFC9C8` (7,25 · 6,58) | `outline` `#707978` · `#8D9191` (3,46 · 3,50) | „Storniert" | Kreis mit Strich | FA-11; Betrag durchgestrichen |
| `preorder` | `purple-container` `#EBDDFF` · `#4F3492` | `on-purple-container` `#15075E` · `#EBDDFF` (13,33 · 7,29) | `purple` `#6A4CAD` · `#D1BEEE` (5,02 · 5,50) | „Vorbestellung 18:30" | Kalender | FA-01: Lieferzeit später am Tag |
| `alert-red` | `error-container` | `on-error-container` | `error` | „Rot: Drucker offline" | Warndreieck | FA-22: Störung, dringend |
| `alert-yellow` | `warning-container` | `on-warning-container` | `warning` | „Gelb: KI heute 0 Anrufe" | Ausrufezeichen im Kreis | FA-22: auffällig |
| `alert-info` | `info-container` `#DCE1FF` · `#0B458E` | `on-info-container` `#021A3F` · `#DCE1FF` (13,30 · 7,21) | `info` `#0F5CBA` · `#BAC4F7` (4,99 · 5,46) | „Information: Annahmestopp aktiv" | i im Kreis | FA-22, FA-23 |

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

Abweichung von der Vorgabe mit Begründung: Touch hat zusätzlich `touch-caption` 14/18 (Zweitzeile in Listen; 16 px wäre dort nicht mehr dicht) und `touch-title` 22/28 (Kopfzeile und Dialog brauchen eine Stufe über der Beschriftung 18); kompakt hat `compact-amount` 24/28 in 600 (die Beschlüsse nennen 600 nur „für große Beträge", ohne kompakte Größe; 24 ist die Headline-Größe und damit die größte in Werkzeugen).

## 5. Abstand, Radius, Linie, Schatten, Bewegung, Maße

| Familie | Tokens | Regel |
|---|---|---|
| Abstand (4-px-Raster) | `space-1` 4 · `space-2` 8 · `space-3` 12 · `space-4` 16 · `space-5` 20 · `space-6` 24 · `space-7` 32 · `space-8` 40 · `space-9` 48 · `space-10` 64 | Kartenpolster `space-6` kompakt / `space-4` Touch; zwischen zwei Tippzielen ≥ `space-2`; `space-10` nur Website |
| Radius | `radius-sm` 4 · `radius-md` 8 · `radius-lg` 16 · `radius-full` 999 | 8 für alles, was man anfasst (Knopf, Feld, Segment, Kachel, Leisteneintrag); 16 für alles, was etwas enthält (Karte, Dialog, Hinweisband); 4 für Marken und Zähler im Werkzeug; `full` nur Pillen (Website) und Avatare |
| Linie | `stroke-hairline` 1 · `stroke-icon` 1,75 · `stroke-edge` 4 · `stroke-focus` 3 | Rand · Symbolstrich · Zustandskante · Fokusring |
| Schatten | `shadow-hairline` `0 0.7px 1.4px rgba(25,28,28,.05)` (dunkel `rgba(0,0,0,.3)`) · `shadow-tooltip` `0 4px 12px rgba(25,28,28,.12)` (dunkel `.5`) · `shadow-focus` `0 0 0 3px rgba(0,106,105,.2)` (dunkel `rgba(155,208,207,.3)`) · `shadow-focus-error` `0 0 0 3px rgba(190,12,25,.2)` (dunkel `rgba(255,180,166,.3)`) | Keine Schatten für Tiefe — die Oberflächen-Treppe. Haarlinie unter Knopf/Feld in Ruhe; Tooltip/Menü/Snackbar das Einzige, was schwebt; Fokusring am Neben-/Symbolknopf und an Eingaben (Fläche `surface`) `shadow-focus` **plus** 1-px-Rand `primary` (Sonnenlicht), nie `outline: none` ohne Ersatz. **Am Haupt- und Gefahr-Knopf** (farbige Fläche) wäre ein einfarbiger Ring innen oder außen unsichtbar: dort ein **zweifarbiger** Ring — innen `stroke-hairline` in `on-primary` bzw. `on-error` (6,43:1 bzw. 6,45:1 gegen die Fläche hell, 10,03:1 bzw. 10,08:1 dunkel), außen `stroke-focus` in `on-surface` (16,29:1 hell / 13,26:1 dunkel gegen den Grund). `shadow-focus-error` nur noch am fehlerhaften Eingabefeld |
| Bewegung | `motion-fast` 120 ms · `motion-base` 200 ms · `motion-standard` `cubic-bezier(0.2, 0, 0, 1)` | Nur als Signal eines echten Zustandswechsels (Aktion gesendet, Bestellung angelegt, Dialog öffnet), höchstens **ein** Moment je Ansicht, ausklingend (decelerate), **kein** Bounce. Im Ruhezustand bewegt sich nichts (kein Pulsieren, kein Blinken, kein Shimmer im Skelett). Unter `prefers-reduced-motion` Dauer 0, nur der Endzustand (§ 7b d, beschlossen 2026-10-15) |
| Maße | `touch-target` 48 · `touch-target-primary` 56 · `control-compact-sm` 36 · `control-compact` 40 · `control-compact-lg` 48 · `input-compact` 36 · `header-compact` 48 · `header-touch` 56 · `sidebar-width` 260 · `dialog-width` 440 · `tile-touch` 72 · `icon-sm` 20 · `icon-md` 24 | Touch nie unter 48 px; ein Hauptknopf je Ansicht mit 56 px; `dialog-width` statt eines freien px-Werts im Dialog-Baustein |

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

Inline-SVG mit Strich: `fill: none; stroke: currentColor; stroke-width: 1,75 px; stroke-linecap/linejoin: round`, auf 24er-Raster, dargestellt in `icon-sm` 20 (kompakt) / `icon-md` 24 (Touch). Kein Icon-Paket, keine Emojis. Fester Vorrat: Glocke, Uhr, Warndreieck, Kreis mit Strich, Kalender, Ausrufezeichen im Kreis, i im Kreis, Funk/Funk-aus, Person, Personen, Schloss, Drucker, Telefon, Haken, Schließen, Pfeil, Plus, **Minus**, **Lupe (Suche)**, **Papierkorb (entfernen)**, Menü, Liste, Speisekarte, Lageplan, Kasse, Sonne, Mond. (Minus, Lupe und Papierkorb mit AP-031 Stufe 1 ergänzt: Minus für `QuantityStepper`, Lupe für `SearchField`, Papierkorb für das Entfernen in `CartLine` — alle als Inline-SVG im festen Strich-Stil, kein Icon-Paket.) „Speisekarte" (Karte mit Zeilen) und „Lageplan" (Landkarte) sind getrennte Symbole — das Wort „Karte" wird nie doppelt belegt; die Zahlart „Karte" trägt nur Text. Fehlt ein Symbol für einen neuen Baustein, wird es **hier** dem Vorrat hinzugefügt (mit dem Artefakt-README), nicht frei im Baustein gezeichnet. Jeder Symbolknopf hat `aria-label`, das Symbol `aria-hidden="true"`.

## 6. Die zwölf Bausteine (Stufe B)

Je Baustein: Zustände, Dichten, Pflicht-Attribute. Ausführlich mit Vorschau im Artefakt (`components/<Name>/README.md`). Neue Bausteine entstehen **im Framework** über `/design`, nicht im Screen.

| # | Baustein | Artefakt | Zustände | Pflicht-Attribute | Fälle |
|---|---|---|---|---|---|
| 1 | Knopf | `Button` | Haupt (`primary`, einmal je Ansicht) · Neben (Rand `outline`, Text `primary`) · Gefahr (`error`, nur Storno/Löschen) · Symbol (40/48 Quadrat); Hover, Fokus (Haupt/Gefahr: zweifarbiger Ring `on-primary`/`on-error` innen, `on-surface` außen), deaktiviert, **wartet** (`aria-busy`, Uhr, im Wartezustand nicht erneut auslösbar) | `<button type="button">`, Symbolknopf `aria-label`, wartend `aria-busy="true"`; Beschriftung benennt die Handlung, keine Maß-/Platzhaltertexte, keine freie `min-width` | FA-05, FA-11, FA-14 |
| 2 | Kachel | `Tile` | Standard, Hover, Fokus, gewählt (`primary-container`), nicht verfügbar (durchgestrichen + Symbol + Text), KI-Vorschlag (Glocke, „KI hat 45 genannt", ohne Inset-Schatten); **Artikelnummer vor dem Namen** (`tabular-nums`, SR „Nr. 12", hängt an AP-032) | **Zwei Wahl-Modi, gleiche Optik:** Umschalter (`aria-pressed`, mehrere) oder **Einfachwahl** in `role="radiogroup"` mit `role="radio"`/`aria-checked` + führendem Haken (Lieferzeit-Raster, Stammkunde-Adressen). Rand `outline` (≥ 3:1), Gruppe `role="group"`/`radiogroup` + `aria-label`, `disabled` | FA-05, FA-01/FA-06 (Rasterzeit), FA-17 |
| 3 | Listenzeile Bestellung | `OrderRow` | neu (**einzige Vollfläche**, `primary-container`, bleibt bis Quittierung) · wartet (Kante, „ca." ohne eigenes Uhr-Symbol) · abgelehnt (**leise:** Kante, Grund + nächste Handlung, `role="alert"` als **Geschwister** des `<button>`) · storniert (Betrag durchgestrichen) · Vorbestellung (Kante + Uhrzeit); Hover, Auswahl, Fokus; 360-px-Variante | `<ul aria-label>`, Zeile `<button>`/`<a>`; Marke und Nummer in der Zweitzeile (nie im abgeschnittenen Titel); Rolle statt Vorname; Live-Region „n neu" nur in der Kopfzeile | FA-01, FA-05, FA-11, FA-14 |
| 4 | Statusmarke | `StatusBadge` | die sechs Zustände (§ 3) + Bestätigung + neutral; **nur „Neu" gefüllt** (`primary-container`), die übrigen Bestellzustände als Kante + Text, die Ampel gefüllt; Bestätigung und neutral **ohne Kante** (kein Zustand) | Symbol `aria-hidden`, Marke **ohne** `role`; „Abgelehnt" wird im Moment der Ablehnung über eine eigene Live-Region/Geschwister (`role="alert"`) angesagt, nicht über die stehende Marke; `tabular-nums` an Uhrzeiten | FA-01, FA-11, FA-14, FA-22 |
| 5 | Hinweisband | `NoticeBand` | Offline (Zahl wartender Aktionen, bleibt) · Hinweis mit „Trotzdem anlegen" · Annahmestopp · Abgelehnt („Verstanden", nie von selbst weg) · Bestätigung (schließbar) · **neutral (`band--neutral`, ohne Kante, kein Zustand)** für beiläufige, umkehrbare Rückmeldungen („Position entfernt · Rückgängig", CartLine) | `role="status"`/`role="alert"`, Schließen `aria-label`; Zustandskante als gerade innenliegende Leiste (biegt sich nicht am `radius-lg` mit), bei `band--neutral` keine Kante; Texte ohne Gedankenstrich, ohne „Server:" | FA-05, FA-14, FA-23, FA-11 |
| 6 | Kopfzeile | `Header` | Titel · Zähler „n neu" (`tabular-nums`, einzige Live-Region) · Verbindung (verbunden/offline; bei 360 px Symbol als `role="img"`) · aktive Person mit PIN-Wechsel (ein Knopf, Rand `outline`); 360-px-Variante. **Nur** Titel, Zähler, Verbindung, Person — kein Drucker-Knopf | `<header>` + ein `<h1>`, Person `aria-label` ohne Gedankenstrich, Verbindung/Zähler `role="status"` | FA-19, FA-01, FA-14 |
| 7 | Eingabefeld | `TextField` | Standard, Hover, Fokus, Fehler (Problem + Ausweg), deaktiviert (mit Grund), nur lesen (Werte laut Kasse/Server), Zahl (`inputmode`, rechtsbündig), PIN, Mehrzeiler | `<label for>`, `aria-describedby`, `aria-invalid` + `role="alert"`, `required`; Platzhalter in `on-surface-variant` | FA-05, FA-19, FA-11 |
| 8 | Dialog | `Dialog` | Storno mit Pflichtgrund (Kategorie als `radiogroup` vom Server, Einfachwahl; Freitext **nur bei „Sonstiges"**); Handlungsknopf deaktiviert bis Grund steht, Fehler „Grund fehlt. Bitte einen Grund wählen."; Touch: Knöpfe untereinander | `role="dialog" aria-modal aria-labelledby aria-describedby`, Chips `role="radiogroup"`/`radio` + `aria-checked` (Rand `outline`), Fokusfalle, Escape, Rückkehr zum Auslöser; Breite `dialog-width` | FA-11, ADR 0011, FA-23 |
| 9 | Betrag | `Amount` | groß (600) · klein · Tabelle; vorläufig („ca." + Uhr) · storniert (durchgestrichen) · negativ (`error` + Minuszeichen) · gedämpft | Text, nicht Bild; `tabular-nums`; keine Rechnung im Client; keine Animation beim Wechsel | FA-14, FA-16, ADR 0011 |
| 10 | Segment-Schalter | `SegmentedControl` | Standard, gewählt (`primary-container` + 1-px-Rand `primary` + führender Haken, wie `Tile`), Hover, Fokus, nicht verfügbar (durchgestrichen, bleibt sichtbar; mit Grund `aria-disabled`, ohne Grund `disabled`), Zähler (`radius-sm`, kein `aria-label` auf `<span>`) | `role="radiogroup"`/`radio` + `aria-checked` oder `aria-pressed`; Gruppenrand `outline`, Segmente kompakt 40 / Touch 48, Innenradius `radius-sm` | FA-05, FA-15 |
| 11 | Seitenleiste | `Sidebar` | aktiv (`primary-container`), Hover, Fokus, Zähler (`radius-sm`), Störung (Wort + Symbol), Schiene (nur Symbole mit `aria-label`); **nur kompakt** | `<nav aria-label>`, `<a href>`, `aria-current="page"`, Gruppen `aria-labelledby`; Fuß zeigt die Rolle, nicht den Vornamen | FA-16, FA-22 |
| 12 | Karte / Kartengruppe | `Card` | Karte · Kartengruppe mit Trennlinien · Ampel-Karte (Kante als innenliegende Leiste + Wort + Grund, keine Bestellinhalte) · leer · laden (`aria-busy`, Skelett ohne Shimmer) · Handy-Abschluss (Hauptknopf „Abschluss bestätigen", Beträge groß, Differenz sichtbar) | `<section aria-labelledby>`, `aria-busy` + `role="status"` beim Laden | FA-22, FA-16, ADR 0011 |

### 6a. Bausteine für die Bestellannahme (Stufe 1, AP-031, 2026-10-15)

Sechs weitere Bausteine, damit der Annahme-Screen (AP-012) nur noch zusammengesetzt wird. Alle **einhändig** gedacht (Hörer am Ohr, FA-05-Rahmen): Hauptaktionen in der Daumenzone, Auswahl statt Freitext, Beträge **nur vom Server** (Regel 5), Hinweise statt Sperren, abgelehnt nie lautlos. Ausführlich mit Vorschau im Artefakt (`components/<Name>/`). Drei neue Symbole (Minus, Lupe, Papierkorb) sind dem festen Vorrat hinzugefügt (§ 4 Ikonografie unten); das Personen-Symbol war bereits im Vorrat.

**Drei fachliche Entscheidungen Sirat (Runde 2, 2026-10-15), eingearbeitet:** (a) **Stammkunde** in der Handannahme — nach der Rufnummer liefert der Server bekannte Adressen (`AddressField`, Zustand „Kunde erkannt"); **Speichern und Fristen hängen an Q10/FA-02** (Anwalt), die automatische Rufnummer vom Gerät an AP-001 (zurückgestellt). (b) **Artikelnummer** auf Kachel und Suchtreffer, Nummernmodus im `SearchField` — **hängt an AP-032** (Nummern-Feld im Kern). (c) **Notiz je Position** („Wunsch zur Position") in `ItemPicker` und `CartLine` — **hängt an AP-032** (Positions-Notizfeld; der Kern kennt heute nur Extras und eine Bestell-Notiz).

| # | Baustein | Artefakt | Zustände | Pflicht-Attribute | Fälle |
|---|---|---|---|---|---|
| 13 | Artikel-Auswahl (Blatt von unten) | `ItemPicker` | Standard (Größe gewählt, Extras an/aus, Aufpreis je Größe vom Server, Menge, optionaler **Wunsch zur Position**, „Hinzufügen" mit Server-Betrag) · Pflichtwahl fehlt (Fehler am Größen-Feld erst nach Tipp, nicht im Label; Knopf „Größe wählen") · Größe/Extra nicht verfügbar (durchgestrichen, Kreis-mit-Strich, bleibt) · Preis fehlt (`price_missing`, `aria-disabled`, Warndreieck) · lädt (Skelett) · offline (Betrag „ca." in `on-primary`) · Betrag wird berechnet (alter Betrag + Uhr, bleibt auslösbar) | **Blatt, nicht Dialog** (§ 6 Nr. 8 ist der bewussten, nicht rückgängigen Handlung vorbehalten; das Konfigurieren ist häufig und umkehrbar, sitzt in der Daumenzone). `role="dialog" aria-modal="true" aria-labelledby`; Größe `role="radiogroup"`/`radio` + `aria-checked` (Haken), fehlend `aria-invalid` + `aria-errormessage`; Extras `role="group"` + `aria-pressed` (Tile im Umschalt-Modus); Notiz `<label>` + `maxlength=140` + `aria-describedby` (Zähler ab 120, **hängt an AP-032**); Fokusfalle, Escape/Scrim/Ziehen schließt, Rückkehr zur Kachel; Fuß mit `safe-area`-Abstand | FA-05, FA-12 |
| 14 | Mengen-Stepper | `QuantityStepper` | Standard · Fokus · Untergrenze (minus `aria-disabled` bei 1) · Obergrenze (plus `aria-disabled` bei 99, `MAX_POSITION_QUANTITY`) | minus wird an der 1 **gesperrt, nicht „Entfernen"** (Löschen ist eine eigene Handlung, sonst verschwindet bei Menge 1 die Position durch einen erwarteten minus-Tipp). `role="group" aria-labelledby`; Knöpfe `<button>` mit festem `aria-label`; Zahl `role="status" aria-live="polite"` + `tabular-nums` (neue Menge wird vorgelesen) | FA-05, FA-11 |
| 15 | Positionszeile | `CartLine` | Standard · vorläufig (offline, „ca.") · abgelehnt (Kante + Grund + `role="alert"`, leise) · mit Notiz (eigene umbrechende Zeile „Wunsch: …" vom Server, **hängt an AP-032**) · entfernt mit „Rückgängig" (über `NoticeBand` Variante `band--neutral`, ohne Kante, kein neuer Baustein) | Extras **brechen um** statt abzuschneiden; Textblock = „Ändern" (öffnet `ItemPicker`), Stepper und Entfernen getrennt daneben (kein Knopf im Knopf). `<ul>`/`<li>`; „Ändern" `<button aria-label>`; Entfernen `<button aria-label>` (Papierkorb); `QuantityStepper` je Zeile | FA-05, FA-11 |
| 16 | Summenblock | `OrderTotals` | Standard (Lieferung mit Gebühr / Abholung ohne) · unter Mindestbestellwert (Hinweis „noch 2,50 € bis 15,00 €", **keine Sperre**, gegen Warenwert ohne Gebühr) · vorläufig (offline) | Alles vom Server, nichts im Client gerechnet. `role="group" aria-label`; Gesamt als `Amount` groß; Mindestbestellwert-Hinweis `role="status"`; `tabular-nums` | FA-05, FA-17 |
| 17 | Adresse mit Zonenergebnis | `AddressField` | **Stammkunde:** Kunde erkannt (≤ 3 bekannte Adressen als `Tile`-Radiogruppe, zuletzt genutzte vorausgewählt, Name vorbelegt, „Andere Adresse"; datensparsam, **hängt an Q10/FA-02**) · sucht · unbekannt (normale Maske) · offline (kein Abruf). **Zone:** gefunden (band `band--ok` + Lieferzeit-Raster als `Tile`-Radiogruppe) · prüft · außerhalb (Ausweg „Abholung"/„Trotzdem anlegen", FA-05 4a) · mehrdeutig (Zonen-Auswahl) · offline · Abholung/Mitnehmen ohne Adresse | Rufnummer **vor** Name (heute von Hand, Geräte-Nummer offen AP-001); Name bei Mitnehmen freiwillig (FA-05 R57), `required` an Pflichtfeldern. Zone und bekannte Adressen kommen vom Server, nie geraten (FA-17). Felder `<label for>` + `inputmode`/`enterkeyhint`; Stammkunde-/Zonen-/Zeitwahl `radiogroup`/`radio`; keine Rufnummer/kein Name in geloggten `aria-label` | FA-05, FA-17 |
| 18 | Suche und Aktionsleiste | `SearchField` · `ActionBar` | **SearchField:** leer → Kategorien zum Antippen (ohne Tastatur) · Treffer nach Name (Nummer vor dem Namen, `tabular-nums`) · **Nummernmodus** (Eingabe beginnt mit Ziffer → `inputmode="numeric"`; alle Nummern mit dem Präfix als Kacheln, z. B. 23 → 23/23a/23b, Buchstabe antippen; exakter Treffer oben mit Kante `primary` + `<mark>`; Nummer als Text, nie Zahl; buchstaben-führende Nummern wie „P12" über die normale Suche; **hängt an AP-032**) · kein Treffer mit Ausweg („Suche leeren", kein freier Artikel, Regel 9). **ActionBar:** bereit · wartet (`aria-busy`, nicht doppelt auslösbar) · etwas fehlt (Knopf nennt es, Hinweis `info`/`on-surface-variant`) · offline (Summe „ca.") · Tastatur offen (Leiste folgt dem Seitenende) | SearchField `<input type="search" role="searchbox">`, `inputmode` wechselt `search`/`numeric`, `enterkeyhint="search"`, browsereigener Leeren-Knopf ausgeblendet, Leeren `aria-label`, Treffer/Kategorien `role="status"`/`role="group"`. ActionBar fest unten (Daumenzone), 1-px-Oberkante statt Schatten, Hauptknopf 56 px, `safe-area`-Abstand (Wert beim Code), wartend `aria-busy` + `aria-disabled` | FA-05, FA-12 |

## 7. Regeln für Screens (ab AP-012, `/design`)

1. Erst die fünf Fragen (`fluvo-ui-design`), dann die bedienten Fälle und die Klickzählung — dann der Screen.
2. Nur Tokens und Bausteine aus diesem Dokument. Fehlt ein Baustein, entsteht er hier, nicht im Screen.
3. Ein Hauptknopf je Ansicht, stabil an derselben Stelle (Touch: unten rechts, 56 px). Hinweise statt Sperren.
4. Jede Ansicht hat leer, laden, offline (dauerhaft, „Offline · 3 Aktionen warten"), abgelehnt (nie lautlos) und Fehler — und die Dunkel-Variante.
5. Die sechs Zustände immer mit Farbe + Wort + Symbol; die Ampel nie ohne Grund im Klartext.
6. Beträge vom Server, formatiert in Cent, `tabular-nums`, nie im Client gerechnet.
7. Werkzeuge streng: keine Verläufe, Blobs, Karten in Karten, übergroßen Überschriften, keinen Text, der den Knopf daneben erklärt, keine Emojis. Website weicher (Pillen, leichte Überschriften) aus denselben Tokens.
8. Referenz Android/Chrome, alles ab 360 px; kein Entwurf, der erst auf einem iPad gut aussieht.
9. **Rolle statt Vorname und keine Personendaten, wo sie nicht zur Arbeit nötig sind** (Beschluss AP-031, 2026-10-15): In Listen, Zeilen und Karten steht die **Rolle** („Annahme 2", „Inhaber"), nicht der Vorname; der **Vorname erscheint nur im Personenwechsel per PIN** in der Kopfzeile. Nummer vor Name; Freitextfelder mit „ohne Namen", wenn sie protokolliert werden.

### Durchsetzung — drei Zäune (Beschluss Kreuzverhör Runde 3, 2026-10-13)

1. **Hook gegen freie Werte.** Mit dem ersten Oberflächen-Code-AP kommt ein Hook, der freie Hex-, `rgb()`- und `px`-Werte außerhalb von `tokens.css` blockiert — nach demselben Muster wie der Business-Brain-Hook. Was nicht auf der Token-Skala liegt, lässt sich nicht einchecken. **Ausgenommen sind allein die Bühnen- und Rahmenbreiten der Vorschauen** (Demo-Viewport 360 px, `max-width`/`minmax` der Vorschau-Raster, `.sr-only` 1 px) — sie sind kein Baustein-Maß; der Baustein-Code selbst (Höhen, Abstände, Farben, Radien) ist **nicht** ausgenommen.
2. **Eine lebende Quelle.** Sobald `tokens.css` im Code existiert, ist **der Code** die einzige lebende Quelle. Dieses Design-System-Artefakt wird dann **nicht mehr nachgezogen, sondern ist Historie**; eine Token-Seite im Cockpit wird aus `tokens.css` erzeugt, nicht von Hand gepflegt.
3. **Eine Farbwahl ist eine Token-Frage.** „Mach den Knopf grün" wird mit „`success` oder ein neuer Token?" beantwortet — nie mit einem Hex-Wert. Neue Farben entstehen als benannte Tokens mit Kontrastnachweis, nicht im Screen.

## 7a. Website und Tenant-Akzent (Beschluss Kreuzverhör Runde 2, 2026-10-13; präzisiert AP-031, 2026-10-15)

**(a) Website-Stimmung als Framework-Varianten.** Die weichere Website-Optik (Pillen-Knöpfe in `radius-full`, Überschriften in Gewicht 400, großzügigere Abstände mit `space-9`/`space-10`) entsteht erst, wenn die Website dran ist — und **immer als Varianten im Framework** (z. B. `Button` Variante „pill", eine leichtere Überschriften-Stufe), **nie frei im Website-Screen**. Die Website nimmt dieselben Tokens wie die Werkzeuge, nur andere Bausteinvarianten.

**(b) Tenant-Akzent nur auf der Website.** Der Akzent je Restaurant (die Markenfarbe des Tenants) gilt **nur auf der Restaurant-Website**. Die **Werkzeuge (Staff-PWA) nutzen immer die fluvo-Farbe**; insbesondere hängt der Zustand „neu" fest an fluvo-`primary` und **nie** am Tenant-Akzent (sonst sähe „Neu" bei einem Restaurant mit roter Marke aus wie „Abgelehnt"). Der Akzent wird mit **derselben CIELAB-Tonstufen-Rechnung** abgeleitet, aus der die Teal-Skala entstand (§ 1): Farbton gehalten, Helligkeit (L\*) auf den Zielwert der Stufen **10/30/40/80/90** gesetzt, Sättigung in den sRGB-Farbraum geschoben, **Chroma bei 80/90 × 0,45**. **Stufe 40 ist immer die Aktionsfarbe mit Weiß darauf** — damit sind die Kontrastnachweise (Text ≥ 4,5:1, Bedienelement/Kante ≥ 3:1, in beiden Themen) für **jede** Restaurant-Farbe automatisch gewahrt, ohne Prüfung je Tenant. Überschrieben werden je Tenant **nur** die `primary`-Familie, Logo und Schrift; **Layout, Abstände und Typografie nie**. Das Rechenskript (dieselbe Methode wie die Teal-Herleitung) kommt **mit der Website-Scheibe in den Code**, nicht in dieses Artefakt.

## 7b. Gegen den KI-Einheitslook („AI-Slop")

Oberflächen aus Generatoren tragen eine erkennbare Gleichförmigkeit: Verläufe, Glas-Optik, eine Symbol-Kachel über jeder Überschrift, gleichförmige Karten-Raster, Werbefloskeln. fluvo-Werkzeuge sollen aussehen, als wären sie für genau diese Arbeit gemacht — nicht wie eine beliebige SaaS-Vorlage. Dieses Kapitel ergänzt §§ 1–7a (und schreibt sie nicht um).

**Herkunft (in eigenen Worten, zwei offene Quellen):** *Impeccable* (Paul Bakaus, Apache-2.0, impeccable.style) — Katalog typischer KI-Gestaltungsmuster, Mindest-Qualitätsgrenze, die „Arbeitswerkzeug"-Haltung und das zweistufige Kritik-Verfahren (verankert in `/design` und `ui-designer`). *UI UX Pro Max* (nextlevelbuilder, MIT) — nur die UX-Prüfliste (eingearbeitet in `a11y-architect`). Den **Stil-/Paletten-Generator** von UI UX Pro Max nutzen wir nicht: er empfiehlt für Restaurant/Lieferdienst grelle Farben, Parallax und Scroll-Effekte — das Gegenteil unserer Vorgaben.

### (a) Grundsatz: Werkzeug, nicht Schaufenster

Die Staff-PWA (Annahme, Inhaber, Zentrale) ist ein Arbeitswerkzeug: Die Gestaltung liefert Schrift, Palette, Dichte und **ein** prägendes Detail — Navigation und Bedienelemente bleiben erwartbar (Plattform-Standard Android/Chrome, § 7 Regel 8). Die Palette arbeitet funktional (Zustände, Auswahl, Schale); Statusfarben erscheinen nur, wo sie etwas bedeuten (§ 3). Die Website darf weicher sein (§ 7a: Pillen, leichtere Überschriften) — aus denselben Tokens, nie frei im Screen. **Selbsttest je Screen:** Wirkt er ohne Logo wie ein glaubwürdiges Produkt seiner Art — und ist er klarer als der Durchschnitt? Varianten unterscheiden sich in der Organisation (was führt, Aufteilung, Dichte), nie in Dekoration.

**Unser eine prägende Detail:** die **Zustandskante** (4 px, `stroke-edge`, § 5) links an Bestellzeile und Karte, zusammen mit der Regel, dass **nur „neu" eine Vollfläche** trägt (§ 3). Ein ruhiger Scan, in dem genau die eine Aufforderung heraussticht — das ist fluvos wiedererkennbarer Griff, nicht Schmuck. Kein zweites „Signature-Element" dazu erfinden.

### (b) Verbotsliste (mit „stattdessen")

**Fläche**
- Dekoratives Hintergrundgitter, Glas-/Blur-/Glow-Effekte, Halo- oder Spotlight-Flächen → ruhige Fläche aus der Oberflächen-Treppe (§ 2.2), kein Leuchten.
- Dicker farbiger Rand rund um eine Karte → 1-px-Rand `outline-variant`; Farbe trägt nur die **Zustandskante** links (bewusste Ausnahme, siehe unten), und die liegt als gerade innenliegende Leiste, nicht als mitgebogener Rand.
- 1-px-Rand **und** breiter Schlagschatten an derselben Kante → eins von beiden; bei uns Rand, kein Tiefenschatten (§ 5).
- Streifen-/Farbverläufe als Flächen, extreme Radien → Radien bleiben 8 px (Bedienelemente) / 16 px (Container) (§ 5).
- Grob gezeichnete SVG-Maskottchen, Emojis als Symbole → nur der feste Strich-Icon-Vorrat (§ Ikonografie).

**Schrift**
- Eyebrow (kleines Label über der Überschrift), Badge über der Hauptüberschrift, Symbol-Kachel über jeder Überschrift → direkte Überschrift ohne Vorsatz-Elemente.
- Flache Hierarchie (Überschrift ≈ Fließtext) → sichtbar verschiedene Stufen aus § 4.
- Kursive Serifen-„Editorial"-Schlagzeile, Versalien, fette Überschriften → Archivo 400/500, Überschriften 500, nie fett (§ 4).
- Zu enge Laufweite → nicht enger als −0,02…−0,03 em.

**Farbe**
- „KI-Palette": Lila/Cyan-Verläufe, Neon-Akzente, Text mit Farbverlauf, Leucht-Akzente im Dunkelmodus → Semantik-Treppe (§ 2–3); Dunkel nutzt die gedämpfte Stufe 80, kein Neon.
- Reines Grau als Text, reines Schwarz/Grau als Neutral → teal-getönte Neutrale (§ 2.2, bewusste Ausnahme, seit AP-031 deutlich reduziert).
- Creme/Beige als Reflex-Grund → `surface` (§ 2.2).
- Tailwind-Standardton `teal-500` als Markenton → Petrol-Saat `#02A7A7` bei 196° (§ 1).

**Layout**
- Winzige Abschnitts-Nummern ohne echte Reihenfolge, „Hero-Metrik" (Riesenzahl + Nebenzahlen) als Vorlage → Zahl nur, wo sie zählt (Baustein 9 Betrag).
- Identische Symbol-Überschrift-Text-Karten im Raster, Karten in Karten, Karte als Reflex-Container → Karte nur, wenn sie wirklich etwas bündelt (Baustein 12); keine Karte in Karte.
- Gleichförmige Abstände überall → Zusammengehöriges eng, Gruppen weit, über einer Überschrift mehr Abstand als darunter (Raster § 5).

**Bewegung** → siehe (d). **Texte** → siehe (e).

**Bewusste Ausnahmen** (kein Verstoß, mit Grund):
- **Zustandskante** als farbiger Seitenstreifen — trägt einen Status (§ 3), nicht Deko; genau das ist erlaubt.
- **Archivo als einzige Schrift** — bewusst gewählt (§ 4), Hierarchie über Größe/Gewicht/Abstand statt zweiter Familie.
- **Teal-getönte Neutrale** — bewusst (§ 2.2), gerade nicht das verbotene reine Grau.

### (c) Mindest-Qualitätsgrenze

Geprüft am gebauten Ergebnis, nicht an der Absicht:
- Kontrast Text ≥ 4,5:1 (ab 24 px 3:1), Zustände/Bedienelemente ≥ 3:1 — in beiden Themen, beim Anlegen (§ 2).
- Zeilenlänge für Fließtext ~65–75 Zeichen (betrifft v. a. Website und Hinweisbänder).
- Schrift-Stufen und -Gewichte sichtbar verschieden; keine zwei Stufen, die gleich wirken.
- Alle Zustände gestaltet: Ruhe, Hover, Fokus, deaktiviert, laden, leer, offline, Fehler (§ 7 Regel 4) — echte Inhalte statt „Lorem".

**Browser-Standardflächen** — übrig gebliebene Browser-Vorgaben sind das deutlichste Zeichen für „zusammengesetzt statt gestaltet". Jede bekommt Tokens. **`::selection`, `caret-color` und der Scrollbalken werden einmal systemweit in `tokens.css` gesetzt** (mit dem ersten Oberflächen-Code-AP), **nicht je Baustein** — ein Baustein definiert sie nie neu. Die Liste:
- Textmarkierung (`::selection`): Fläche `primary-container`, Text `on-primary-container` (Kontrast 13,21 · 7,26, § 3).
- Schreibmarke (`caret-color`): `primary`.
- Scrollbalken: Griff `outline`, Schiene `surface-container-low`.
- Fokusring: `stroke-focus` 3 px + `shadow-focus` **plus** 1-px-Rand `primary` (§ 5) — nie `outline: none` ohne Ersatz; am Haupt-/Gefahr-Knopf ein zweifarbiger Ring (`on-primary` bzw. `on-error` innen, `on-surface` außen), `shadow-focus-error` nur am fehlerhaften Eingabefeld.
- Platzhaltertext: `on-surface-variant` (nicht heller) — vom Wert und vom Label unterscheidbar.
- Gleich breite Ziffern: `tabular-nums` für Beträge, Summen, Uhrzeiten, Nummern (§ 4).
- Unterstreichungs-Abstand von Links: Unterstreichung in `stroke-hairline`; der genaue `text-underline-offset` ist eine Größe, die beim ersten Oberflächen-Code festgelegt wird — **kein vorhandener Token, nicht still erfinden**.

### (d) Bewegung

- **Wann:** nur als Signal eines echten Zustandswechsels (Aktion gesendet, Bestellung angelegt, Dialog öffnet). Keine Deko-Bewegung: kein Laufband, kein blinkender Cursor, keine beim Überfahren zoomenden Bilder; höchstens **ein** bewusster Bewegungsmoment je Ansicht.
- **Im Ruhezustand bewegt sich nichts** — kein pulsierender Statuspunkt, nichts blinkt dauerhaft, kein Shimmer im Lade-Skelett. „Neu" meldet sich über Ton + bleibende Markierung + Live-Region (§ 3), nicht über Pulsieren.
- **Charakter:** kurz, aus einem sichtbaren Startzustand ausklingend (decelerate), **kein** Feder-/Bounce-Easing.
- **`prefers-reduced-motion`:** respektieren — dann kein Übergang, nur der Endzustand.

> ~~**Frage an Sirat (Vorschlag neuer Tokens):** Bewegung braucht Tokens, die es noch nicht gibt. Vorschlag: `motion-fast` 120 ms, `motion-base` 200 ms; Easing `motion-standard` `cubic-bezier(0.2, 0, 0, 1)`; unter `prefers-reduced-motion` Dauer 0.~~ **Entschieden 2026-10-15 (AP-031):** übernommen als geltende Tokens (`motion-fast` 120 ms, `motion-base` 200 ms, `motion-standard` `cubic-bezier(0.2, 0, 0, 1)`, reduced-motion → Dauer 0). Motion-Tokens tragen keinen Kontrastnachweis, weil sie keine Farbe sind; sie stehen in § 5 und in `tokens.json`.

### (e) Oberflächentexte

- Der Knopf benennt seine Handlung („Bestellung anlegen", „Trotzdem anlegen"), nie „OK"/„Absenden" ohne Bezug; der Nebentext erklärt nicht, was der Knopf daneben tut (§ 7 Regel 7).
- Fehler nennen **Problem + Ausweg** („Grund fehlt. Bitte einen Grund wählen."), nie nur „Fehler".
- Keine Werbefloskeln („nahtlos", „world-class", „next level"), keine erzwungenen Gegensätze; Sprache des Restaurants, nicht der Software.
- **Keine Gedankenstriche in UI-Texten** (Beschluss AP-031, 2026-10-15) — wo ein Gedankenstrich nur trennt, tut es ein Mittelpunkt, Komma, Doppelpunkt oder Punkt. Auch kein „Server:" vor einer Server-Antwort; die Meldung spricht die Sprache des Restaurants.

**Unsere eigenen Beispieltexte (umgestellt 2026-10-15, ohne Gedankenstrich):**
- „Offline · 3 Aktionen warten" (Mittelpunkt statt Gedankenstrich).
- Ampel „Rot: Drucker offline" / „Gelb: KI heute 0 Anrufe" / „Information: Annahmestopp aktiv" (Doppelpunkt).
- „Vorbestellung 18:30" bleibt (keine Floskel, trägt die Uhrzeit).

> ~~**Frage an Sirat:** Die Beispieltexte in §§ 3, 5, 6 wurden am 2026-10-13 mit abgenommen. Sollen die Gedankenstriche darin auf Mittelpunkt/Doppelpunkt umgestellt werden?~~ **Entschieden 2026-10-15 (AP-031):** ja, Gedankenstriche aus **allen** Oberflächentexten (auch den abgenommenen Beispielen); §§ 3, 5, 6 und die Bausteine sind nachgezogen.

### (f) Quellen

Impeccable (Paul Bakaus), Apache-2.0, impeccable.style — Muster-Katalog, Qualitätsgrenze, Kritik-Verfahren. UI UX Pro Max (nextlevelbuilder), MIT — UX-Prüfliste. Beide in eigenen Worten übernommen; kein Code und kein Generator übernommen. Der Impeccable-Detektor (Kommandozeile/Hooks) bleibt als Werkzeug offen → `docs/open-questions.md` Q56.

## 8. Nicht Teil dieses Frameworks

Wireframes je Oberfläche (AP-012) · Bon-Layout · Website-Hero und Marketing-Blöcke · Diagramme, sortierbare Tabellen, Datumswähler · Stufe C (Muster wie „Liste + Detail") — nach den ersten echten Screens · Produktionscode (`tokens.css`, Komponenten) — kommt mit der ersten Oberflächen-Scheibe auf Ansage.

## 9. Offene Fragen

> **Frage an Sirat:** Welches Handgerät nutzt der Pilot (Modell, Bildschirmdiagonale, Auflösung)? Die Touch-Dichte ist auf 360 px Mindestbreite und ≥ 48-px-Ziele ausgelegt; ein sehr kleines oder sehr grobes Display ändert Kachelhöhe (`tile-touch` 72) und Zeilenhöhe. (AP-028 „Braucht von Sirat", AP-002)

> ~~**Frage an Sirat:** Soll der Theme-Umschalter in der Annahme sichtbar in der Kopfzeile stehen oder nur in den Geräte-Einstellungen?~~ **Entschieden 2026-10-13 (Runde 2):** nur in den Geräte-Einstellungen; die Kopfzeile zeigt Person, Verbindung und „n neu".

> ~~**Frage an Sirat:** Reichen vier Chips plus Freitext am Handgerät, oder soll der Freitext bei gewählter Kategorie entfallen?~~ **Entschieden 2026-10-13 (Runde 2):** Freitext nur bei „Sonstiges" (passt zu AP-022: `end_reason_note` nur bei `other`). Dialog-Baustein entsprechend anpassen.

> ~~**Frage an Sirat:** Archivo-woff2 jetzt oder mit der ersten Oberflächen-Scheibe?~~ **Entschieden 2026-10-13 (Runde 2):** mit der ersten Oberflächen-Scheibe (Lizenzdatei OFL dazu).

> ~~**Frage an Sirat (AP-031, 2026-10-15):** Das Marken-Teal `#14B8A6` ist exakt Tailwind `teal-500`. Soll der Markenton verschoben werden?~~ **Entschieden 2026-10-15 (AP-031):** ja, verschoben auf Petrol `#02A7A7` (Farbton 196°), Helligkeiten unverändert, Kontraste praktisch gleich; die Neutralen werden weniger getönt (Chroma N 1,6 / NV 3,6). Das Produkt nutzt weiterhin Stufe 40 `#006A69` (Knöpfe, Links, Kanten) bzw. Dunkel `#9BD0CF`; `brand` `#02A7A7` steht nur auf Logo/App-Icon/großen Markenflächen (nie Text).

## 10. Rückverfolgung

- **K1-Fälle:** FA-01 (neu, Vorbestellung, KI-Zeit), FA-05 (Kacheln, Hinweise statt Sperren, Hauptknopf), FA-11 (Storno-Dialog, storniert), FA-14 (Offline-Band, wartet, vorläufige Beträge), FA-19 (aktive Person, PIN), FA-22 (Ampel, keine Bestellinhalte), FA-23 (Annahmestopp), FA-16 (Tagesabschluss-Karte); ADR 0011 (Abschluss am Handy in einer Spalte).
- **Skills:** `fluvo-design-system` (Regeln, Prüfliste, Audit), `fluvo-ui-design` (fünf Fragen, Vorgaben je Oberfläche), `fluvo-accessibility` (Kontrast, Zustände ohne reine Farbcodierung, Prüfliste), `fluvo-offline-pwa` (Offline-Zustände).
- **Agenten:** `ui-designer` (Entwurf), `a11y-architect` (Prüfung), Jarvis (Veröffentlichung, Vorführung).
- **Artefakt:** Design-System „fluvo" in Claude — `README.md` (Markenbuch), `tokens.json`, `components/<Name>/` (12 Grundbausteine + 7 Annahme-Bausteine `ItemPicker`/`QuantityStepper`/`CartLine`/`OrderTotals`/`AddressField`/`SearchField`/`ActionBar` + Cover), `assets/Logos/`.
- **Anti-Slop (§ 7b, AP-031):** Quellen *Impeccable* (Apache-2.0) und *UI UX Pro Max* (MIT), in eigenen Worten. Kritik-Verfahren verankert in `/design` (Schritt 4+) und `ui-designer`; UX-Prüfliste in `a11y-architect`; Kurz-Prüfliste im Skill `fluvo-ui-design`.
- **AP-031 Stufe 0 (2026-10-15):** Markenton Petrol `#02A7A7` (vorher `#14B8A6`) entschieden (§ 9); Neutrale weniger getönt (§ 1); Motion-Tokens entschieden und als geltend eingetragen (§ 5, § 7b d); Tenant-Akzent nur Website (§ 7a); Oberflächentexte ohne Gedankenstrich (§ 7b e); Rolle statt Vorname (§ 7 Regel 9); die 12 Bausteine gegen § 7b geprüft und korrigiert (Kritik `kritik-2026-10-15-bausteine.md`). Offen: Detektor-Hook → Q56; Unterstreichungs-Abstand (§ 7b c); Pilot-Handgerät (§ 9).
- **AP-031 Stufe 1 (2026-10-15):** sechs Bausteine für die Bestellannahme ergänzt (§ 6a, Nr. 13–18): `ItemPicker`, `QuantityStepper`, `CartLine`, `OrderTotals`, `AddressField`, `SearchField` und `ActionBar` — alle einhändig, Daumenzone, Beträge nur vom Server, Hinweise statt Sperren. Drei Symbole zum Vorrat ergänzt (Minus, Lupe, Papierkorb, § 4). Kern-Bezug nur lesend: `menu.ts` (Varianten/Extras/Aufpreis je Paar), `create-order.ts` (`MAX_POSITION_QUANTITY` 99, Fehlerarten `price_missing`/`outside_delivery_area`/`below_minimum_order`), `delivery-address.ts` (strukturierte Adresse). Keine neuen Farb-/Maß-Tokens. Fälle FA-05, FA-11, FA-12, FA-15, FA-17.
- **AP-031 Stufe 1, Runde 2 (2026-10-15):** drei fachliche Entscheidungen Sirats eingearbeitet (§ 6a): **Stammkunde** in `AddressField` (Zustand „Kunde erkannt", bekannte Adressen vom Server; Speichern/Fristen **hängen an Q10/FA-02**, Geräte-Rufnummer an **AP-001** zurückgestellt); **Artikelnummer** auf `Tile` und im `SearchField`-Nummernmodus (**hängt an AP-032**); **Notiz je Position** in `ItemPicker`/`CartLine` (**hängt an AP-032**). `NoticeBand` um die kantenlose Variante `band--neutral` erweitert; `Tile` um den Einfachwahl-Modus (`role=radio`) und die Artikelnummer. Personen-Symbol war bereits im Vorrat.
