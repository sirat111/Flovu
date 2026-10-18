---
name: fluvo (Variante B)
description: Die Leuchttafel über dem Tresen. Petrolgetönte Ruhe, Nummern als Daten, unten eine Aktionsleiste mit der Summe vom Server.
colors:
  counter-ground: "#EEF7F7" # oklch(97% 0.01 195) · Tresen-Grund
  tile-white: "#F9FDFD" # oklch(99.2% 0.004 195) · Kachel-Weiß
  rail-mist: "#E0EDED" # oklch(93.6% 0.014 198) · Leisten-Nebel
  ink: "#081E21" # oklch(22% 0.028 205) · Tafel-Tinte
  ink-quiet: "#415456" # oklch(43% 0.024 205) · Leise Tinte
  ink-faint: "#778384" # oklch(60% 0.014 205) · Blasse Tinte
  hairline: "#CCD9D9" # oklch(87.5% 0.014 200) · Haarlinie
  field-edge: "#66787B" # oklch(56% 0.022 205) · Feldkante
  fluvo-petrol: "#02A7A7" # oklch(66% 0.112 194.8) · fluvo-Petrol
  petrol-deep: "#08464B" # oklch(36% 0.058 203) · Petrol-Tiefe
  petrol-wash: "#C7EDED" # oklch(92% 0.04 195) · Petrol-Hauch
  on-petrol-deep: "#ECF8F7" # oklch(97% 0.012 195) · Hell auf Petrol-Tiefe
  on-petrol-deep-quiet: "#B4DAD9" # oklch(86% 0.04 195) · Leise auf Petrol-Tiefe
  band-slate: "#192931" # oklch(27% 0.026 230) · Band-Schiefer
  on-band: "#EBF3F7" # oklch(96% 0.01 230) · Hell auf Schiefer
  on-band-quiet: "#B8CFDB" # oklch(84% 0.03 230) · Leise auf Schiefer
  state-new: "#17559B" # oklch(45% 0.13 255) · Neu-Blau
  state-new-wash: "#E2EEFE" # oklch(94.5% 0.025 255) · Neu-Blau Hauch
  state-waiting: "#804D0C" # oklch(47% 0.1 65) · Warte-Ocker
  state-waiting-wash: "#FCEBC7" # oklch(94.5% 0.05 85) · Warte-Ocker Hauch
  state-rejected: "#A92321" # oklch(48% 0.17 27) · Abgelehnt-Rot
  state-rejected-wash: "#FDE7E4" # oklch(94.5% 0.025 25) · Abgelehnt-Rot Hauch
  state-ok: "#196632" # oklch(45% 0.11 150) · Passt-Grün
  state-ok-wash: "#DDF4E1" # oklch(94.5% 0.035 150) · Passt-Grün Hauch
  state-preorder: "#6B3E95" # oklch(46% 0.14 305) · Vorbestell-Violett
  state-preorder-wash: "#F1E9FB" # oklch(94.5% 0.025 305) · Vorbestell-Violett Hauch
  counter-ground-night: "#0E1B1C" # oklch(21% 0.018 205) · Tresen-Grund Nacht
  tile-white-night: "#182729" # oklch(26% 0.02 205) · Kachel Nacht
  rail-mist-night: "#081314" # oklch(17.5% 0.016 205) · Leiste Nacht
  ink-night: "#E6EFEF" # oklch(94.5% 0.01 195) · Tinte Nacht
  ink-quiet-night: "#ADBFBE" # oklch(79% 0.02 195) · Leise Tinte Nacht
  ink-faint-night: "#768384" # oklch(60% 0.016 200) · Blasse Tinte Nacht
  hairline-night: "#2C3B3D" # oklch(34% 0.02 205) · Haarlinie Nacht
  field-edge-night: "#768B8C" # oklch(62% 0.024 200) · Feldkante Nacht
  petrol-deep-night: "#053538" # oklch(30% 0.048 203) · Petrol-Tiefe Nacht
  petrol-text-night: "#79D7D3" # oklch(82% 0.09 192) · Petrol-Schrift Nacht
  petrol-wash-night: "#104041" # oklch(34% 0.05 198) · Petrol-Hauch Nacht
  band-slate-night: "#D1E1E9" # oklch(90% 0.02 230) · Band Nacht
  on-band-night: "#0D1D24" # oklch(22% 0.026 230) · Dunkel auf Band Nacht
  on-band-quiet-night: "#2D404A" # oklch(36% 0.03 230) · Leise auf Band Nacht
  state-new-night: "#97C1F7" # oklch(80% 0.09 255) · Neu-Blau Nacht
  state-new-wash-night: "#1E3149" # oklch(31% 0.05 255) · Neu-Blau Hauch Nacht
  state-waiting-night: "#F0C374" # oklch(84% 0.11 80) · Warte-Ocker Nacht
  state-waiting-wash-night: "#3F2C15" # oklch(31% 0.045 70) · Warte-Ocker Hauch Nacht
  state-rejected-night: "#F99E97" # oklch(79% 0.11 25) · Abgelehnt-Rot Nacht
  state-rejected-wash-night: "#4A2321" # oklch(31% 0.06 25) · Abgelehnt-Rot Hauch Nacht
  state-ok-night: "#8CD59B" # oklch(81% 0.11 150) · Passt-Grün Nacht
  state-ok-wash-night: "#1F3724" # oklch(31% 0.045 150) · Passt-Grün Hauch Nacht
  state-preorder-night: "#CBAFED" # oklch(80% 0.09 305) · Vorbestell-Violett Nacht
  state-preorder-wash-night: "#372947" # oklch(31% 0.055 305) · Vorbestell-Violett Hauch Nacht
typography:
  scale:
    # Feste rem-Skala bei 16-px-Wurzel (Operate: nicht fluid, Verhältnis 1,125 bis 1,25).
    # Schlüssel = px, Wert = rem. Eine neue Stufe ist eine Design-Entscheidung.
    # Stufe 32 neu für die Tablet-Lesestufe der Annahme (ADR 0030, 2026-10-16).
    # Die Rollen unten sind die Handgerät-Dichte; die Tablet-Lesestufe hebt sie nach Tabelle in „Typography“.
    # fontFamily: Atkinson ist der Ausgangswert; eine Stimmung darf eine eigene Schrift vorschlagen (ADR 0030, 2026-10-16).
    "14": "0.875rem"
    "16": "1rem"
    "18": "1.125rem"
    "20": "1.25rem"
    "24": "1.5rem"
    "28": "1.75rem"
    "32": "2rem"
  headline:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "normal"
  title:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "normal"
  body:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
  body-strong:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.5
    letterSpacing: "normal"
  label:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0.01em"
  meta:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "normal"
  number:
    fontFamily: "Atkinson Hyperlegible Mono, ui-monospace, monospace"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "normal"
  amount:
    fontFamily: "Atkinson Hyperlegible Mono, ui-monospace, monospace"
    fontSize: "1rem"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "normal"
  total:
    fontFamily: "Atkinson Hyperlegible Mono, ui-monospace, monospace"
    fontSize: "1.75rem"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "normal"
rounded:
  status: "4px"
  mark: "6px"
  control: "8px"
  sheet: "16px"
  count: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  "2xl": "32px"
  "3xl": "48px"
components:
  button-primary:
    backgroundColor: "{colors.fluvo-petrol}"
    textColor: "{colors.ink}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.control}"
    padding: "0 20px"
    height: "56px"
  button-primary-busy:
    backgroundColor: "{colors.fluvo-petrol}"
    textColor: "{colors.ink}"
  button-secondary:
    backgroundColor: "{colors.tile-white}"
    textColor: "{colors.petrol-deep}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "48px"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.petrol-deep}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "48px"
  button-destructive:
    backgroundColor: "{colors.tile-white}"
    textColor: "{colors.state-rejected}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "48px"
  button-disabled:
    backgroundColor: "{colors.rail-mist}"
    textColor: "{colors.ink-faint}"
  input-field:
    backgroundColor: "{colors.tile-white}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "56px"
  input-field-error:
    backgroundColor: "{colors.tile-white}"
    textColor: "{colors.ink}"
  search-field:
    backgroundColor: "{colors.tile-white}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "56px"
  number-mark:
    backgroundColor: "{colors.petrol-wash}"
    textColor: "{colors.petrol-deep}"
    typography: "{typography.number}"
    rounded: "{rounded.mark}"
    width: "56px"
    height: "48px"
  number-mark-in-cart:
    backgroundColor: "{colors.fluvo-petrol}"
    textColor: "{colors.ink}"
  item-row:
    backgroundColor: "{colors.tile-white}"
    textColor: "{colors.ink}"
    typography: "{typography.body-strong}"
    padding: "12px 16px"
    height: "72px"
  item-row-off:
    backgroundColor: "{colors.rail-mist}"
    textColor: "{colors.ink-quiet}"
  choice-chip:
    backgroundColor: "{colors.tile-white}"
    textColor: "{colors.ink}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "48px"
  choice-chip-selected:
    backgroundColor: "{colors.petrol-wash}"
    textColor: "{colors.petrol-deep}"
  order-type-segment:
    backgroundColor: "{colors.rail-mist}"
    textColor: "{colors.ink}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.control}"
    height: "48px"
  order-type-segment-selected:
    backgroundColor: "{colors.tile-white}"
    textColor: "{colors.petrol-deep}"
  cart-line:
    backgroundColor: "{colors.tile-white}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    padding: "12px 16px"
  total-block:
    backgroundColor: "{colors.tile-white}"
    textColor: "{colors.ink}"
    typography: "{typography.amount}"
    padding: "16px"
  action-bar:
    backgroundColor: "{colors.petrol-deep}"
    textColor: "{colors.on-petrol-deep}"
    typography: "{typography.total}"
    padding: "12px 16px"
  zone-result-found:
    backgroundColor: "{colors.state-ok-wash}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  zone-result-outside:
    backgroundColor: "{colors.state-waiting-wash}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  zone-result-checking:
    backgroundColor: "{colors.rail-mist}"
    textColor: "{colors.ink-quiet}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  zone-result-offline:
    backgroundColor: "{colors.rail-mist}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  regular-customer:
    backgroundColor: "{colors.petrol-wash}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
  notice-band-info:
    backgroundColor: "{colors.state-new-wash}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    padding: "12px 16px"
  notice-band-warning:
    backgroundColor: "{colors.state-waiting-wash}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    padding: "12px 16px"
  notice-band-error:
    backgroundColor: "{colors.state-rejected-wash}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    padding: "12px 16px"
  offline-band:
    backgroundColor: "{colors.band-slate}"
    textColor: "{colors.on-band}"
    typography: "{typography.body-strong}"
    padding: "12px 16px"
    height: "48px"
  status-mark-new:
    backgroundColor: "{colors.state-new-wash}"
    textColor: "{colors.state-new}"
    typography: "{typography.label}"
    rounded: "{rounded.status}"
    padding: "4px 8px"
  status-mark-waiting:
    backgroundColor: "{colors.state-waiting-wash}"
    textColor: "{colors.state-waiting}"
    typography: "{typography.label}"
    rounded: "{rounded.status}"
    padding: "4px 8px"
  status-mark-rejected:
    backgroundColor: "{colors.state-rejected-wash}"
    textColor: "{colors.state-rejected}"
    typography: "{typography.label}"
    rounded: "{rounded.status}"
    padding: "4px 8px"
  status-mark-cancelled:
    backgroundColor: "{colors.rail-mist}"
    textColor: "{colors.ink-quiet}"
    typography: "{typography.label}"
    rounded: "{rounded.status}"
    padding: "4px 8px"
  status-mark-preorder:
    backgroundColor: "{colors.state-preorder-wash}"
    textColor: "{colors.state-preorder}"
    typography: "{typography.label}"
    rounded: "{rounded.status}"
    padding: "4px 8px"
  top-rail:
    backgroundColor: "{colors.rail-mist}"
    textColor: "{colors.ink}"
    padding: "8px 16px"
    height: "64px"
  sheet:
    backgroundColor: "{colors.tile-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sheet}"
    padding: "16px"
  dialog:
    backgroundColor: "{colors.tile-white}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sheet}"
    padding: "24px"
---

<!-- PROVISIONAL: Impeccable schreibt DESIGN.md erst nach dem Bau aus dem gebauten Ergebnis (vorher nur als Seed ohne Tokens). Für den Vergleich AP-036 werden die Tokens vorab festgelegt; nach dem ersten Bau ist ein Documenter-Lauf Pflicht, der diese Datei gegen das Gebaute abgleicht. Build schlägt Absicht. -->

# Design System: fluvo (Variante B)

Geltungsbereich: alle **Operate**-Oberflächen von fluvo (Annahme, Küche, Fahrer, Inhaber-Bereich). Die Restaurant-Website ist **Persuade** und trägt die Welt des jeweiligen Restaurants; sie bekommt eine eigene Herleitung (siehe HERKUNFT.md, offene Frage). Die Tokens im Kopf beschreiben das **helle** Thema als Ausgangswert; das dunkle Thema ordnet jede Rolle ihrem Geschwister mit Endung `-night` zu.

## Overview

**Creative North Star: "Die Leuchttafel über dem Tresen"**

In jedem kleinen Liefer-Restaurant hängt sie: die beleuchtete Speisekarten-Tafel mit den großen Nummern, die Gäste und Personal gleichermaßen lesen. Am Tresen wird in Nummern gesprochen („zweimal die 23a, einmal 41 groß"). Dieses System nimmt von der Tafel genau vier Dinge und sonst nichts: eine sehr gut lesbare Schrift, deren Ziffern als Daten gesetzt sind; eine ruhige, aus dem Markenpetrol getönte Palette mit einem festen Petrol-Feld unten; die Dichte eines Tresens (wenige, große, eindeutige Dinge); und eine Signatur, die **Nummernmarke**. Layout, Navigation und Bedienelemente kommen nicht aus der Tafel, sondern sind die bekannten Standards von Web und Android: Knöpfe, Felder, Umschalter, Listen, Blätter von unten.

Die Persönlichkeit ist ruhig, griffig und zahlenfest. Ruhig heißt hier nicht grau: Farbe arbeitet. Der Grund ist leicht petrolgetönt, die Aktionsleiste unten ist ein ganzes Feld in Petrol-Tiefe, das die Summe vom Server trägt, Auswahl ist Petrol-Hauch, und jeder Zustand hat eine eigene Farbe, die nie allein steht. Die Dichte ist „Tresen-Dichte": eine Spalte auf dem Handgerät, Tippziele von 48 px, der Hauptknopf 56 px, eine Sache nach der anderen. Auf dem Annahme-Tablet (Standardgerät der Annahme, ~11 Zoll quer, ≈ 1280 × 800 CSS-px) stehen die Bereiche nebeneinander und die Schrift ist eine Stufe größer; das Handgerät bleibt die Dichte für Küche, Fahrer und kleine Bildschirme (ADR 0030, 2026-10-16).

Bestätigte Ablehnungen: kein Kostüm aus dem Werkzeug des Tresens (kein Durchschlag-Zettel als Hintergrund, kein Thermobon-Streifen als Warenkorb, kein Kassen-Tastenfeld), kein Creme-Grund, kein Neon auf Schwarz, keine Karten in Karten, keine Kicker über Überschriften.

**Key Characteristics:**

- Nummern zuerst: Suche, Trefferzeile, Warenkorbzeile und Bon-Vorschau zeigen dieselbe Nummernmarke.
- Ein festes Farbfeld: die Aktionsleiste in Petrol-Tiefe mit Server-Summe und dem Knopf für den nächsten Schritt.
- Marken-Petrol `#02A7A7` nur als Füllung, nie als Schrift.
- Eine Schriftfamilie in zwei Schnitten: Atkinson Hyperlegible Next für Text, Atkinson Hyperlegible Mono nur für Nummern, Beträge und Uhrzeiten. Das ist der Ausgangswert; jede Stimmung darf eine eigene frei lizenzierte Schrift vorschlagen, nach Sirats Wahl gilt die gewählte (ADR 0030, 2026-10-16).
- Flach in Ruhe; Schatten nur für Blatt und Dialog.
- Jeder Zustand: Farbe, Text und Symbol; Offline ist ein invertiertes Band, das nie verschwindet, solange es gilt.
- Hell ist der Ausgangspunkt der Annahme (helle Tresenbeleuchtung), dunkel ist vollwertig komponiert, nicht invertiert.

## Colors

Petrolgetönte Neutrale mit einem festen Petrol-Feld unten und einer Zustandsfamilie, die echte Arbeit macht. Farbstrategie nach Impeccable: **Restrained** als Boden (Operate), ergänzt um ein **Committed**-Feld, das eine ganze Region besitzt (die Aktionsleiste).

### Primary

- **fluvo-Petrol** (`#02A7A7`): Füllung des Primärknopfs und der Nummernmarke eines Artikels, der schon im Warenkorb liegt. Darauf steht immer Tafel-Tinte. Nie als Schriftfarbe, nie als Linie auf hellem Grund (zu wenig Kontrast).
- **Petrol-Tiefe**: das Feld der Aktionsleiste unten, Schriftfarbe für Links, gewählte Optionen und Ziffern der Nummernmarke, Fokusring auf hellem Grund, Kante des Primärknopfs.
- **Petrol-Hauch**: Fläche für Auswahl (gewählte Größe, gewählte Zeit, gewählte Zeile), Grund der Nummernmarke, Stammkunden-Hinweis.
- **Hell auf Petrol-Tiefe** und **Leise auf Petrol-Tiefe**: Schrift in der Aktionsleiste; die leise Stufe ist aus dem Petrol getönt, nicht grau.

### Secondary

- **Band-Schiefer** mit **Hell auf Schiefer** und **Leise auf Schiefer**: ausschließlich das Offline-Band. Im dunklen Thema kehrt es sich um (heller Schiefer, dunkle Schrift). Es ist die einzige invertierte Fläche im System und deshalb sofort auffindbar.

### Tertiary

Die Zustandsfamilie. Jede Farbe gibt es als Schrift- und Symbolfarbe und als Hauch-Fläche:

- **Neu-Blau**: Status „neu", Info-Hinweise.
- **Warte-Ocker**: Status „wartet", Warnungen, Liefergebiet „außerhalb", Annahmestopp, Tagesänderung der Lieferzeit.
- **Abgelehnt-Rot**: Status „abgelehnt", vom Server abgelehnt, Feldfehler, zerstörende Aktionen.
- **Passt-Grün**: Liefergebiet gefunden, kurze Erfolgsrückmeldung.
- **Vorbestell-Violett**: Status „Vorbestellung", Wunschzeit.
- „storniert" hat bewusst keine eigene Buntfarbe: Leise Tinte auf Leisten-Nebel, durchgestrichenes Symbol und das Wort. Ein beendeter Vorgang tritt zurück.

### Neutral

- **Tresen-Grund**: Seitengrund der Arbeitsfläche, leicht petrolgetönt.
- **Kachel-Weiß**: Felder, Trefferzeilen, Warenkorb, Blatt, Dialog. Fast weiß, nie `#FFFFFF`.
- **Leisten-Nebel**: zweite neutrale Ebene, Kopfleiste, Bestellart-Umschalter, nicht bestellbare Artikel, Laden-Platzhalter.
- **Tafel-Tinte**: Haupttext und Text auf fluvo-Petrol. Wird zwischen den Themen für Text auf fluvo-Petrol nie umgeschaltet. Nie `#000000`.
- **Leise Tinte**: Nebentext, Platzhalter-Beispiele, „momentan aus".
- **Blasse Tinte**: nur deaktivierte Bedienelemente (von der Kontrastpflicht ausgenommen), nie Information.
- **Haarlinie**: rein dekorative Trenner zwischen Listenzeilen.
- **Feldkante**: Rahmen von Eingabefeldern, Wahl-Chips und Mengenstepper (UI-Grafik, ≥ 3:1).

### Named Rules

**The Petrol Is a Fill Rule.** Marken-Petrol `#02A7A7` ist eine Füllung mit Tafel-Tinte darauf, nie eine Schrift- oder Linienfarbe. Wer Petrol als Text braucht, nimmt Petrol-Tiefe (hell) oder Petrol-Schrift Nacht (dunkel).

**The Night Remap Rule.** Das dunkle Thema ist eine Neuzuordnung der Rollen auf die `-night`-Geschwister, keine Invertierung. Flächen werden nach oben heller (Leiste 17,5 %, Grund 21 %, Kachel 26 % L), Zustandsfarben werden zu hellen Schriften auf dunklem Hauch. Tafel-Tinte auf fluvo-Petrol bleibt in beiden Themen gleich.

**The Inverted Band Rule.** Nur das Offline-Band ist invertiert. Keine andere Fläche darf Band-Schiefer benutzen, damit „offline" auf einen Blick erkannt wird.

**The State Triplet Rule.** Kein Zustand nur über Farbe: Farbe, Wort und Symbol erscheinen immer zusammen, auch in der Statusmarke, im Liefergebiet-Ergebnis und im Band.

### Szene: hell oder dunkel

Nach Impeccable entscheidet ein Satz zur Nutzungsszene, nie die Kategorie:

- **Annahme:** Eine Aushilfe steht am Tresen unter heller LED-Deckenbeleuchtung, das Telefon am Ohr, eine Hand frei; das Tablet steht vor ihr auf dem Tresen, sie hält es nicht, Abstand ca. 50–70 cm (ADR 0030, 2026-10-16). **Hell** ist der Ausgangswert; dunkel bleibt über die Geräteeinstellung wählbar.
- **Küche:** heller, heißer Raum, Blick aus einem Meter Abstand. **Hell.**
- **Inhaber:** abends zu Hause oder unterwegs am Handy, oft in gedimmtem Licht. **Folgt der Systemeinstellung**, dunkel ist gleichwertig.
- **Fahrer (später):** draußen bei Tageslicht und nachts. **Folgt der Systemeinstellung**; in der Sonne hell.

**The Scene Picks the Theme Rule.** Annahme- und Küchengeräte starten hell, unabhängig vom Kategorie-Reflex „Profi-Werkzeug = dunkel". Der Inhaber-Bereich folgt dem System.

### Zuordnung hell zu dunkel

| Rolle                        | hell                                      | dunkel                               |
| ---------------------------- | ----------------------------------------- | ------------------------------------ |
| Grund                        | `counter-ground`                          | `counter-ground-night`               |
| Fläche (Feld, Zeile, Blatt)  | `tile-white`                              | `tile-white-night`                   |
| zweite Ebene (Leiste)        | `rail-mist`                               | `rail-mist-night`                    |
| Haupttext                    | `ink`                                     | `ink-night`                          |
| Nebentext                    | `ink-quiet`                               | `ink-quiet-night`                    |
| deaktiviert                  | `ink-faint`                               | `ink-faint-night`                    |
| Trenner                      | `hairline`                                | `hairline-night`                     |
| Feldkante                    | `field-edge`                              | `field-edge-night`                   |
| Petrol-Schrift, Fokusring    | `petrol-deep`                             | `petrol-text-night`                  |
| Auswahlfläche, Nummernmarke  | `petrol-wash`                             | `petrol-wash-night`                  |
| Aktionsleiste (Feld)         | `petrol-deep`                             | `petrol-deep-night`                  |
| Schrift in der Aktionsleiste | `on-petrol-deep` / `on-petrol-deep-quiet` | `ink-night` / `ink-quiet-night`      |
| Primärfüllung                | `fluvo-petrol` + `ink`                    | `fluvo-petrol` + `ink` (unverändert) |
| Offline-Band                 | `band-slate` + `on-band`                  | `band-slate-night` + `on-band-night` |
| Zustand X (Schrift/Symbol)   | `state-X`                                 | `state-X-night`                      |
| Zustand X (Fläche)           | `state-X-wash`                            | `state-X-wash-night`                 |

### Contrast Evidence

Gerechnet mit WCAG-2.x-Relativluminanz aus dem gerundeten 8-Bit-Hexwert (das, was der Bildschirm zeigt), abgerundet auf zwei Stellen. Skript: `tokens.mjs` im Scratchpad dieser Sitzung, Werte unten vollständig übernommen. Mindestwerte: Text 4,5:1; große Schrift, UI-Grafik, Fokusring und Zustandssymbole 3:1. Zeilen mit Mindestwert „–" sind von der Pflicht ausgenommen und tragen nie Information.

| Paar (Vordergrund auf Hintergrund) | Kontrast | Mindestwert | Ergebnis | Verwendung |
|---|---|---|---|---|
| `ink` auf `petrol-wash` | 13,76:1 | 4,5:1 | erfüllt | Text auf Auswahlfläche (gewählte Zeile/Größe) |
| `ink` auf `state-new-wash` | 14,69:1 | 4,5:1 | erfüllt | Fließtext im Hinweisband Info |
| `ink` auf `state-waiting-wash` | 14,65:1 | 4,5:1 | erfüllt | Fließtext im Hinweisband Warnung |
| `ink` auf `state-rejected-wash` | 14,55:1 | 4,5:1 | erfüllt | Fließtext im Hinweisband Fehler/abgelehnt |
| `ink` auf `state-ok-wash` | 14,86:1 | 4,5:1 | erfüllt | Fließtext im Ergebnis gefunden |
| `ink` auf `state-preorder-wash` | 14,60:1 | 4,5:1 | erfüllt | Fließtext im Hinweis Vorbestellung |
| `ink-night` auf `petrol-wash-night` | 9,80:1 | 4,5:1 | erfüllt | Text auf Auswahlfläche |
| `ink-night` auf `state-new-wash-night` | 11,28:1 | 4,5:1 | erfüllt | Fließtext im Hinweisband Info |
| `ink-night` auf `state-waiting-wash-night` | 11,34:1 | 4,5:1 | erfüllt | Fließtext im Hinweisband Warnung |
| `ink-night` auf `state-rejected-wash-night` | 11,55:1 | 4,5:1 | erfüllt | Fließtext im Hinweisband Fehler |
| `ink-night` auf `state-ok-wash-night` | 11,01:1 | 4,5:1 | erfüllt | Fließtext im Ergebnis gefunden |
| `ink-night` auf `state-preorder-wash-night` | 11,43:1 | 4,5:1 | erfüllt | Fließtext im Hinweis Vorbestellung |
| `ink-faint` auf `tile-white` | 3,82:1 | – | ausgenommen | nur deaktivierte Bedienelemente (WCAG-Ausnahme), nie Information |
| `ink-faint-night` auf `tile-white-night` | 3,93:1 | – | ausgenommen | nur deaktivierte Bedienelemente (WCAG-Ausnahme) |
| `hairline` auf `tile-white` | 1,41:1 | – | ausgenommen | rein dekorative Trennlinie, trägt keine Bedeutung |
| `hairline-night` auf `tile-white-night` | 1,32:1 | – | ausgenommen | rein dekorative Trennlinie |
| `ink` auf `counter-ground` | 15,83:1 | 4,5:1 | erfüllt | Haupttext auf Grund |
| `ink` auf `tile-white` | 16,82:1 | 4,5:1 | erfüllt | Haupttext auf Kachel/Feld |
| `ink` auf `rail-mist` | 14,37:1 | 4,5:1 | erfüllt | Haupttext auf Leiste |
| `ink-quiet` auf `counter-ground` | 7,33:1 | 4,5:1 | erfüllt | Nebentext auf Grund |
| `ink-quiet` auf `tile-white` | 7,80:1 | 4,5:1 | erfüllt | Nebentext/Platzhalter auf Feld |
| `ink-quiet` auf `rail-mist` | 6,66:1 | 4,5:1 | erfüllt | Nebentext auf Leiste, Artikel „momentan aus“ |
| `petrol-deep` auf `counter-ground` | 9,69:1 | 4,5:1 | erfüllt | Petrol-Schrift (Link, Auswahltext) auf Grund |
| `petrol-deep` auf `tile-white` | 10,31:1 | 4,5:1 | erfüllt | Petrol-Schrift auf Kachel |
| `petrol-deep` auf `petrol-wash` | 8,43:1 | 4,5:1 | erfüllt | Nummernmarke: Ziffern auf Petrol-Hauch; Auswahl-Chip |
| `ink` auf `fluvo-petrol` | 5,81:1 | 4,5:1 | erfüllt | Knopf-Primär: Tinte auf fluvo-Petrol; Nummernmarke im Korb |
| `on-petrol-deep` auf `petrol-deep` | 9,72:1 | 4,5:1 | erfüllt | Text in der Aktionsleiste |
| `on-petrol-deep-quiet` auf `petrol-deep` | 7,02:1 | 4,5:1 | erfüllt | Nebentext in der Aktionsleiste („ca.“, Artikelzahl) |
| `on-band` auf `band-slate` | 13,32:1 | 4,5:1 | erfüllt | Offline-Band Text |
| `on-band-quiet` auf `band-slate` | 9,25:1 | 4,5:1 | erfüllt | Offline-Band Nebentext |
| `state-new` auf `state-new-wash` | 6,37:1 | 4,5:1 | erfüllt | Statusmarke neu |
| `state-new` auf `tile-white` | 7,29:1 | 4,5:1 | erfüllt | Neu-Blau als Text auf Kachel |
| `state-waiting` auf `state-waiting-wash` | 5,97:1 | 4,5:1 | erfüllt | Statusmarke wartet / Hinweisband Warnung |
| `state-waiting` auf `tile-white` | 6,86:1 | 4,5:1 | erfüllt | Warte-Ocker als Text auf Kachel |
| `state-rejected` auf `state-rejected-wash` | 6,01:1 | 4,5:1 | erfüllt | Statusmarke abgelehnt / Fehlerband |
| `state-rejected` auf `tile-white` | 6,94:1 | 4,5:1 | erfüllt | Fehlermeldung am Feld |
| `state-ok` auf `state-ok-wash` | 6,05:1 | 4,5:1 | erfüllt | Liefergebiet gefunden / Erfolg |
| `state-ok` auf `tile-white` | 6,85:1 | 4,5:1 | erfüllt | Passt-Grün als Text auf Kachel |
| `state-preorder` auf `state-preorder-wash` | 6,47:1 | 4,5:1 | erfüllt | Statusmarke Vorbestellung |
| `state-preorder` auf `tile-white` | 7,45:1 | 4,5:1 | erfüllt | Vorbestell-Violett als Text |
| `ink-quiet` auf `rail-mist` | 6,66:1 | 4,5:1 | erfüllt | Statusmarke storniert (Tinte leise auf Leiste) |
| `field-edge` auf `tile-white` | 4,51:1 | 3:1 | erfüllt | Feldkante gegen Feld |
| `field-edge` auf `counter-ground` | 4,24:1 | 3:1 | erfüllt | Feldkante gegen Grund |
| `petrol-deep` auf `counter-ground` | 9,69:1 | 3:1 | erfüllt | Fokusring gegen Grund |
| `petrol-deep` auf `tile-white` | 10,31:1 | 3:1 | erfüllt | Fokusring gegen Kachel |
| `petrol-deep` auf `fluvo-petrol` | 3,56:1 | 3:1 | erfüllt | Kante Knopf-Primär (petrol-deep) gegen Füllung — Fokusring-Abgrenzung |
| `petrol-deep` auf `counter-ground` | 9,69:1 | 3:1 | erfüllt | Kante Knopf-Primär gegen Grund |
| `fluvo-petrol` auf `petrol-deep` | 3,56:1 | 3:1 | erfüllt | Knopf-Primär in der Aktionsleiste gegen Leistenfeld |
| `on-petrol-deep` auf `petrol-deep` | 9,72:1 | 3:1 | erfüllt | Fokusring in der Aktionsleiste |
| `state-rejected` auf `tile-white` | 6,94:1 | 3:1 | erfüllt | Fehlerkante am Feld |
| `state-waiting` auf `state-waiting-wash` | 5,97:1 | 3:1 | erfüllt | Symbol Warnung im Band |
| `band-slate` auf `counter-ground` | 13,74:1 | 3:1 | erfüllt | Offline-Band gegen Grund |
| `state-ok` auf `state-ok-wash` | 6,05:1 | 3:1 | erfüllt | Symbol gefunden |
| `ink-night` auf `counter-ground-night` | 15,06:1 | 4,5:1 | erfüllt | Haupttext auf Grund |
| `ink-night` auf `tile-white-night` | 13,19:1 | 4,5:1 | erfüllt | Haupttext auf Kachel/Feld |
| `ink-night` auf `rail-mist-night` | 16,12:1 | 4,5:1 | erfüllt | Haupttext auf Leiste |
| `ink-quiet-night` auf `counter-ground-night` | 9,20:1 | 4,5:1 | erfüllt | Nebentext auf Grund |
| `ink-quiet-night` auf `tile-white-night` | 8,06:1 | 4,5:1 | erfüllt | Nebentext/Platzhalter auf Feld |
| `ink-quiet-night` auf `rail-mist-night` | 9,85:1 | 4,5:1 | erfüllt | Nebentext auf Leiste, „momentan aus“, storniert |
| `petrol-text-night` auf `counter-ground-night` | 10,46:1 | 4,5:1 | erfüllt | Petrol-Schrift auf Grund |
| `petrol-text-night` auf `tile-white-night` | 9,16:1 | 4,5:1 | erfüllt | Petrol-Schrift auf Kachel |
| `petrol-text-night` auf `petrol-wash-night` | 6,80:1 | 4,5:1 | erfüllt | Nummernmarke Ziffern auf Petrol-Hauch |
| `ink` auf `fluvo-petrol` | 5,81:1 | 4,5:1 | erfüllt | Knopf-Primär: Tinte auf fluvo-Petrol (unverändert) |
| `ink-night` auf `petrol-deep-night` | 11,41:1 | 4,5:1 | erfüllt | Text in der Aktionsleiste |
| `ink-quiet-night` auf `petrol-deep-night` | 6,97:1 | 4,5:1 | erfüllt | Nebentext in der Aktionsleiste |
| `on-band-night` auf `band-slate-night` | 12,85:1 | 4,5:1 | erfüllt | Offline-Band Text |
| `on-band-quiet-night` auf `band-slate-night` | 8,05:1 | 4,5:1 | erfüllt | Offline-Band Nebentext |
| `state-new-night` auf `state-new-wash-night` | 7,09:1 | 4,5:1 | erfüllt | Statusmarke neu |
| `state-new-night` auf `tile-white-night` | 8,29:1 | 4,5:1 | erfüllt | Neu-Blau Text auf Kachel |
| `state-waiting-night` auf `state-waiting-wash-night` | 8,06:1 | 4,5:1 | erfüllt | Statusmarke wartet / Warnband |
| `state-waiting-night` auf `tile-white-night` | 9,37:1 | 4,5:1 | erfüllt | Warte-Ocker Text auf Kachel |
| `state-rejected-night` auf `state-rejected-wash-night` | 6,67:1 | 4,5:1 | erfüllt | Statusmarke abgelehnt / Fehlerband |
| `state-rejected-night` auf `tile-white-night` | 7,61:1 | 4,5:1 | erfüllt | Fehlermeldung am Feld |
| `state-ok-night` auf `state-ok-wash-night` | 7,42:1 | 4,5:1 | erfüllt | Liefergebiet gefunden |
| `state-ok-night` auf `tile-white-night` | 8,89:1 | 4,5:1 | erfüllt | Passt-Grün Text auf Kachel |
| `state-preorder-night` auf `state-preorder-wash-night` | 6,93:1 | 4,5:1 | erfüllt | Statusmarke Vorbestellung |
| `state-preorder-night` auf `tile-white-night` | 8,00:1 | 4,5:1 | erfüllt | Vorbestell-Violett Text |
| `field-edge-night` auf `tile-white-night` | 4,29:1 | 3:1 | erfüllt | Feldkante gegen Feld |
| `field-edge-night` auf `counter-ground-night` | 4,90:1 | 3:1 | erfüllt | Feldkante gegen Grund |
| `petrol-text-night` auf `counter-ground-night` | 10,46:1 | 3:1 | erfüllt | Fokusring gegen Grund |
| `petrol-text-night` auf `tile-white-night` | 9,16:1 | 3:1 | erfüllt | Fokusring gegen Kachel |
| `fluvo-petrol` auf `counter-ground-night` | 5,94:1 | 3:1 | erfüllt | Knopf-Primär gegen Grund |
| `fluvo-petrol` auf `petrol-deep-night` | 4,50:1 | 3:1 | erfüllt | Knopf-Primär in der Aktionsleiste |
| `ink-night` auf `petrol-deep-night` | 11,41:1 | 3:1 | erfüllt | Fokusring in der Aktionsleiste |
| `state-rejected-night` auf `tile-white-night` | 7,61:1 | 3:1 | erfüllt | Fehlerkante am Feld |
| `band-slate-night` auf `counter-ground-night` | 13,13:1 | 3:1 | erfüllt | Offline-Band gegen Grund |

**Ergebnis:** 82 Pflichtpaare gerechnet, 0 verfehlt. Niedrigster Wert eines Pflichtpaars: 3,56:1 (gegen Mindestwert 3:1). 4 Paare sind als ausgenommen geführt (deaktiviert, dekorativ).

**Nachweis für die Tablet-Lesestufe (ADR 0030, 2026-10-16):** Die Farben sind unverändert, und das Kontrastverhältnis hängt nur von den Farben ab, nicht von der Schriftgröße. Kein Textpaar oben stützt sich auf die Ausnahme „große Schrift ≥ 3:1"; alle Textpaare sind gegen 4,5:1 gerechnet. Größere Stufen ändern also kein Ergebnis, die 82 Pflichtpaare bleiben erfüllt. Neu zu rechnen ist erst, wenn eine Stimmung Farben ändert.

**Je Token (niedrigster gemessener Wert in seiner Pflichtrolle):**

| Token | Name | Thema | Hex | OKLCH | knappster Nachweis |
|---|---|---|---|---|---|
| `counter-ground` | Tresen-Grund | hell | `#EEF7F7` | `oklch(97% 0.01 195)` | 4,24:1 gegen `field-edge` (min 3:1, 7 Paare) |
| `tile-white` | Kachel-Weiß | hell | `#F9FDFD` | `oklch(99.2% 0.004 195)` | 4,51:1 gegen `field-edge` (min 3:1, 11 Paare) |
| `rail-mist` | Leisten-Nebel | hell | `#E0EDED` | `oklch(93.6% 0.014 198)` | 6,66:1 gegen `ink-quiet` (min 4,5:1, 3 Paare) |
| `ink` | Tafel-Tinte | beide | `#081E21` | `oklch(22% 0.028 205)` | 5,81:1 gegen `fluvo-petrol` (min 4,5:1, 11 Paare) |
| `ink-quiet` | Leise Tinte | hell | `#415456` | `oklch(43% 0.024 205)` | 6,66:1 gegen `rail-mist` (min 4,5:1, 4 Paare) |
| `ink-faint` | Blasse Tinte | hell | `#778384` | `oklch(60% 0.014 205)` | keine Pflichtrolle (nur deaktiviert oder dekorativ) |
| `hairline` | Haarlinie | hell | `#CCD9D9` | `oklch(87.5% 0.014 200)` | keine Pflichtrolle (nur deaktiviert oder dekorativ) |
| `field-edge` | Feldkante | hell | `#66787B` | `oklch(56% 0.022 205)` | 4,24:1 gegen `counter-ground` (min 3:1, 2 Paare) |
| `fluvo-petrol` | fluvo-Petrol | beide | `#02A7A7` | `oklch(66% 0.112 194.8)` | 3,56:1 gegen `petrol-deep` (min 3:1, 6 Paare) |
| `petrol-deep` | Petrol-Tiefe | hell | `#08464B` | `oklch(36% 0.058 203)` | 3,56:1 gegen `fluvo-petrol` (min 3:1, 11 Paare) |
| `petrol-wash` | Petrol-Hauch | hell | `#C7EDED` | `oklch(92% 0.04 195)` | 8,43:1 gegen `petrol-deep` (min 4,5:1, 2 Paare) |
| `on-petrol-deep` | Hell auf Petrol-Tiefe | hell | `#ECF8F7` | `oklch(97% 0.012 195)` | 9,72:1 gegen `petrol-deep` (min 4,5:1, 2 Paare) |
| `on-petrol-deep-quiet` | Leise auf Petrol-Tiefe | hell | `#B4DAD9` | `oklch(86% 0.04 195)` | 7,02:1 gegen `petrol-deep` (min 4,5:1, 1 Paare) |
| `band-slate` | Band-Schiefer | hell | `#192931` | `oklch(27% 0.026 230)` | 9,25:1 gegen `on-band-quiet` (min 4,5:1, 3 Paare) |
| `on-band` | Hell auf Schiefer | hell | `#EBF3F7` | `oklch(96% 0.01 230)` | 13,32:1 gegen `band-slate` (min 4,5:1, 1 Paare) |
| `on-band-quiet` | Leise auf Schiefer | hell | `#B8CFDB` | `oklch(84% 0.03 230)` | 9,25:1 gegen `band-slate` (min 4,5:1, 1 Paare) |
| `state-new` | Neu-Blau | hell | `#17559B` | `oklch(45% 0.13 255)` | 6,37:1 gegen `state-new-wash` (min 4,5:1, 2 Paare) |
| `state-new-wash` | Neu-Blau Hauch | hell | `#E2EEFE` | `oklch(94.5% 0.025 255)` | 6,37:1 gegen `state-new` (min 4,5:1, 2 Paare) |
| `state-waiting` | Warte-Ocker | hell | `#804D0C` | `oklch(47% 0.1 65)` | 5,97:1 gegen `state-waiting-wash` (min 4,5:1, 3 Paare) |
| `state-waiting-wash` | Warte-Ocker Hauch | hell | `#FCEBC7` | `oklch(94.5% 0.05 85)` | 5,97:1 gegen `state-waiting` (min 4,5:1, 3 Paare) |
| `state-rejected` | Abgelehnt-Rot | hell | `#A92321` | `oklch(48% 0.17 27)` | 6,01:1 gegen `state-rejected-wash` (min 4,5:1, 3 Paare) |
| `state-rejected-wash` | Abgelehnt-Rot Hauch | hell | `#FDE7E4` | `oklch(94.5% 0.025 25)` | 6,01:1 gegen `state-rejected` (min 4,5:1, 2 Paare) |
| `state-ok` | Passt-Grün | hell | `#196632` | `oklch(45% 0.11 150)` | 6,05:1 gegen `state-ok-wash` (min 4,5:1, 3 Paare) |
| `state-ok-wash` | Passt-Grün Hauch | hell | `#DDF4E1` | `oklch(94.5% 0.035 150)` | 6,05:1 gegen `state-ok` (min 4,5:1, 3 Paare) |
| `state-preorder` | Vorbestell-Violett | hell | `#6B3E95` | `oklch(46% 0.14 305)` | 6,47:1 gegen `state-preorder-wash` (min 4,5:1, 2 Paare) |
| `state-preorder-wash` | Vorbestell-Violett Hauch | hell | `#F1E9FB` | `oklch(94.5% 0.025 305)` | 6,47:1 gegen `state-preorder` (min 4,5:1, 2 Paare) |
| `counter-ground-night` | Tresen-Grund Nacht | dunkel | `#0E1B1C` | `oklch(21% 0.018 205)` | 4,90:1 gegen `field-edge-night` (min 3:1, 7 Paare) |
| `tile-white-night` | Kachel Nacht | dunkel | `#182729` | `oklch(26% 0.02 205)` | 4,29:1 gegen `field-edge-night` (min 3:1, 11 Paare) |
| `rail-mist-night` | Leiste Nacht | dunkel | `#081314` | `oklch(17.5% 0.016 205)` | 9,85:1 gegen `ink-quiet-night` (min 4,5:1, 2 Paare) |
| `ink-night` | Tinte Nacht | dunkel | `#E6EFEF` | `oklch(94.5% 0.01 195)` | 9,80:1 gegen `petrol-wash-night` (min 4,5:1, 11 Paare) |
| `ink-quiet-night` | Leise Tinte Nacht | dunkel | `#ADBFBE` | `oklch(79% 0.02 195)` | 6,97:1 gegen `petrol-deep-night` (min 4,5:1, 4 Paare) |
| `ink-faint-night` | Blasse Tinte Nacht | dunkel | `#768384` | `oklch(60% 0.016 200)` | keine Pflichtrolle (nur deaktiviert oder dekorativ) |
| `hairline-night` | Haarlinie Nacht | dunkel | `#2C3B3D` | `oklch(34% 0.02 205)` | keine Pflichtrolle (nur deaktiviert oder dekorativ) |
| `field-edge-night` | Feldkante Nacht | dunkel | `#768B8C` | `oklch(62% 0.024 200)` | 4,29:1 gegen `tile-white-night` (min 3:1, 2 Paare) |
| `petrol-deep-night` | Petrol-Tiefe Nacht | dunkel | `#053538` | `oklch(30% 0.048 203)` | 4,50:1 gegen `fluvo-petrol` (min 3:1, 4 Paare) |
| `petrol-text-night` | Petrol-Schrift Nacht | dunkel | `#79D7D3` | `oklch(82% 0.09 192)` | 6,80:1 gegen `petrol-wash-night` (min 4,5:1, 5 Paare) |
| `petrol-wash-night` | Petrol-Hauch Nacht | dunkel | `#104041` | `oklch(34% 0.05 198)` | 6,80:1 gegen `petrol-text-night` (min 4,5:1, 2 Paare) |
| `band-slate-night` | Band Nacht | dunkel | `#D1E1E9` | `oklch(90% 0.02 230)` | 8,05:1 gegen `on-band-quiet-night` (min 4,5:1, 3 Paare) |
| `on-band-night` | Dunkel auf Band Nacht | dunkel | `#0D1D24` | `oklch(22% 0.026 230)` | 12,85:1 gegen `band-slate-night` (min 4,5:1, 1 Paare) |
| `on-band-quiet-night` | Leise auf Band Nacht | dunkel | `#2D404A` | `oklch(36% 0.03 230)` | 8,05:1 gegen `band-slate-night` (min 4,5:1, 1 Paare) |
| `state-new-night` | Neu-Blau Nacht | dunkel | `#97C1F7` | `oklch(80% 0.09 255)` | 7,09:1 gegen `state-new-wash-night` (min 4,5:1, 2 Paare) |
| `state-new-wash-night` | Neu-Blau Hauch Nacht | dunkel | `#1E3149` | `oklch(31% 0.05 255)` | 7,09:1 gegen `state-new-night` (min 4,5:1, 2 Paare) |
| `state-waiting-night` | Warte-Ocker Nacht | dunkel | `#F0C374` | `oklch(84% 0.11 80)` | 8,06:1 gegen `state-waiting-wash-night` (min 4,5:1, 2 Paare) |
| `state-waiting-wash-night` | Warte-Ocker Hauch Nacht | dunkel | `#3F2C15` | `oklch(31% 0.045 70)` | 8,06:1 gegen `state-waiting-night` (min 4,5:1, 2 Paare) |
| `state-rejected-night` | Abgelehnt-Rot Nacht | dunkel | `#F99E97` | `oklch(79% 0.11 25)` | 6,67:1 gegen `state-rejected-wash-night` (min 4,5:1, 3 Paare) |
| `state-rejected-wash-night` | Abgelehnt-Rot Hauch Nacht | dunkel | `#4A2321` | `oklch(31% 0.06 25)` | 6,67:1 gegen `state-rejected-night` (min 4,5:1, 2 Paare) |
| `state-ok-night` | Passt-Grün Nacht | dunkel | `#8CD59B` | `oklch(81% 0.11 150)` | 7,42:1 gegen `state-ok-wash-night` (min 4,5:1, 2 Paare) |
| `state-ok-wash-night` | Passt-Grün Hauch Nacht | dunkel | `#1F3724` | `oklch(31% 0.045 150)` | 7,42:1 gegen `state-ok-night` (min 4,5:1, 2 Paare) |
| `state-preorder-night` | Vorbestell-Violett Nacht | dunkel | `#CBAFED` | `oklch(80% 0.09 305)` | 6,93:1 gegen `state-preorder-wash-night` (min 4,5:1, 2 Paare) |
| `state-preorder-wash-night` | Vorbestell-Violett Hauch Nacht | dunkel | `#372947` | `oklch(31% 0.055 305)` | 6,93:1 gegen `state-preorder-night` (min 4,5:1, 2 Paare) |

## Typography

**Display Font:** keine (Operate braucht keine Display-Stimme)
**Body Font:** Atkinson Hyperlegible Next (mit system-ui, sans-serif)
**Label/Mono Font:** Atkinson Hyperlegible Mono (mit ui-monospace, monospace), nur für Nummern, Beträge und Uhrzeiten

Beide Schriften: SIL Open Font License 1.1, Braille Institute; selbst gehostet als WOFF2, geladen werden nur die genutzten Schnitte (Next 400, 600, 700; Mono 500, 700), `font-display: swap` mit metrisch angeglichenem Fallback.

**Schriftwahl je Stimmung (ADR 0030, 2026-10-16):** Atkinson Hyperlegible Next/Mono ist der **Ausgangswert**, nicht mehr die einzige erlaubte Schrift. Jede der drei Stimmungen darf eine eigene Schrift vorschlagen, wenn sie (1) unter SIL OFL 1.1 oder Apache-2.0 steht, (2) selbst gehostet wird (kein Laden von fremden Servern), (3) nicht auf der Liste überstrapazierter Schriften steht (Inter, Roboto, Fraunces, Geist, Plus Jakarta Sans, Space Grotesk; `pruefverfahren.md` § 3.3, Regel `overused-font`) und (4) die Anforderungen dieser Szene erfüllt: unterscheidbare 1/l/I und 0/O, deutsche Umlaute und „ß", Ziffern mit fester Breite (eigener Mono-Schnitt oder `tabular-nums`) für Nummern, Beträge und Uhrzeiten. Der Vorschlag nennt Name, Lizenz und die genutzten Schnitte. Nach Sirats Wahl gilt die gewählte Schrift als Regel und ersetzt hier Atkinson. Im Entwurf ist die Schrift erlaubt; im Produktcode ist sie eine neue Abhängigkeit und braucht vorher Sirats Ja.

**Character:** Eine Arbeitsschrift, die für Lesbarkeit unter schlechten Bedingungen gezeichnet wurde: offene Formen, deutlich verschiedene 1, l und I, 0 und O, kräftige Umlaut-Punkte. Das passt nicht wegen eines Themas, sondern wegen der Szene: Aushilfen ohne Schulung, teils mit Deutsch als Zweitsprache, lesen im Stress bei halbem Blick. Der Mono-Schnitt derselben Familie setzt Nummern und Beträge auf feste Breite, damit „23", „23a" und „112" bündig stehen und Beträge Ziffer unter Ziffer.

### Hierarchy

- **Headline** (700, 24 px / 1.5rem, 1,25): Bildschirmtitel, selten; auf der Annahme meist ersetzt durch die Bestellart im Umschalter.
- **Title** (600, 20 px / 1.25rem, 1,3): Artikelname im Auswahlblatt, Dialogtitel, Abschnittsköpfe („Kunde", „Zeit").
- **Body** (400, 16 px / 1rem, 1,5): Fließtext, Feldinhalt, Hinweistexte. Maximal 65 Zeichen je Zeile in Hinweisen und Dialogen.
- **Body Strong** (600, 16 px, 1,5): Artikelname in der Trefferzeile, Knopfbeschriftung.
- **Label** (600, 14 px / 0.875rem, 0,01em, normale Schreibung): Feldlabels, Statusmarke, Abschnitts-Unterzeilen. Keine Versalien-Labels.
- **Meta** (400, 14 px, 1,4): Größe/Extras unter dem Artikelnamen, Zonen-Details.
- **Number** (Mono 700, 18 px, 1,0): Ziffern der Nummernmarke.
- **Amount** (Mono 500, 16 px, 1,4): Zeilenbeträge, Summenblock.
- **Total** (Mono 700, 28 px / 1.75rem, 1,1): Summe in der Aktionsleiste.

### Tablet-Lesestufe der Annahme (ADR 0030, 2026-10-16)

Das Tablet steht 50–70 cm vor dem Auge, etwa doppelt so weit wie ein Handgerät in der Hand. Die Annahme auf dem Tablet hebt deshalb jede Rolle um eine Stufe der festen Skala; Schnitte, Zeilenhöhen und Laufweiten bleiben. Die Lesestufe gilt für die Annahme ab 840 px Breite (quer 1280 px) und im Hochformat des Tablets (800 px); Küche, Fahrer und Bildschirme unter 600 px bleiben bei der Handgerät-Dichte oben.

| Rolle | Handgerät | Tablet-Lesestufe |
|---|---|---|
| Headline | 24 px | 28 px |
| Title | 20 px | 24 px |
| Body, Body Strong, Feldinhalt | 16 px | 18 px |
| Label, Meta | 14 px | 16 px |
| Number (Nummernmarke) | 18 px | 20 px |
| Amount | 16 px | 18 px |
| Total | 28 px | 32 px (neue Stufe) |

Die Hierarchie bleibt gewahrt: Title 24 / Body 18 = 1,33 (≥ 1,25). Kleinster Text auf dem Tablet: 16 px. Mit der Schrift wachsen die Zeilen mit Text, nicht die Mindestmaße: Trefferzeile 80 statt 72 px, Nummernmarke 64 × 56 statt 56 × 48 px (gleiche Form, gleiche Farben, The One Marker Rule), Eingabefelder und Primärknopf 56 px, alle anderen Tippziele weiter ≥ 48 px. Kontrast: siehe „Nachweis für die Tablet-Lesestufe" unter Contrast Evidence.

### Named Rules

**The Numbers Are Data Rule.** Artikelnummern, Beträge und Uhrzeiten stehen im Mono-Schnitt, alles andere nie. Mono ist hier Messwert, kein Technik-Kostüm. Wählt eine Stimmung eine Schrift ohne Mono-Schnitt, stehen diese Werte in ihren Ziffern mit fester Breite (`tabular-nums`) (ADR 0030, 2026-10-16).

**The Fixed Scale Rule.** Sieben Stufen (14, 16, 18, 20, 24, 28, 32 px; Stufe 32 nur für Total in der Tablet-Lesestufe, ADR 0030, 2026-10-16), feste rem-Werte, kein `clamp()`. Nichts unter 14 px auf dem Handgerät, nichts unter 16 px auf dem Annahme-Tablet; Eingabefelder nie unter 16 px.

**The Mood Picks the Font Rule.** Atkinson Hyperlegible Next/Mono ist der Ausgangswert. Jede Stimmung darf eine eigene frei lizenzierte (SIL OFL oder Apache-2.0), selbst gehostete Schrift vorschlagen, die nicht auf der Liste überstrapazierter Schriften steht; nach Sirats Wahl gilt die gewählte Schrift als Regel. Im Produktcode bleibt eine neue Schrift eine Rückfrage an Sirat (ADR 0030, 2026-10-16).

**The Night Air Rule.** Im dunklen Thema bekommt Fließtext 0,05 mehr Zeilenhöhe (1,55) und 0,01em Laufweite; die Schnitte bleiben gleich.

## Layout

Eine Spalte auf dem Handgerät, ein Raster aus 4-px-Schritten, ein Seitenrand von 16 px. Die Fläche gliedert sich von oben nach unten in feste Regionen:

1. **Kopfleiste** (64 px, Leisten-Nebel): Bestellart-Umschalter über die volle Breite, rechts ein Menüknopf (48 × 48).
2. **Bänder** (je 48 px oder mehr, gestapelt, nicht wegwischbar solange der Zustand gilt): Offline-Band zuerst, dann Annahmestopp, dann Tagesänderung der Lieferzeit.
3. **Arbeitsfläche** (Tresen-Grund, scrollt): Abschnitte „Artikel", „Kunde" (nicht bei Mitnehmen), „Zeit", „Summe"; das Suchfeld klebt beim Scrollen oben.
4. **Aktionsleiste** (mindestens 72 px plus `env(safe-area-inset-bottom)`, Petrol-Tiefe, klebt unten): links Artikelzahl und Server-Summe, rechts der Primärknopf.

Abstands-Rhythmus: 8 px innerhalb einer Gruppe (Label zu Feld, Zeile zu Zeile), 24 px zwischen Gruppen, 32 px vor einem Abschnittskopf und 8 px danach. Innenabstand in Flächen mit Text 12 bis 16 px.

Responsive ist strukturell, nicht fluid:

- **360 bis 599 px:** eine Spalte wie oben (Handgerät-Dichte; gilt unverändert für Küche, Fahrer und kleine Bildschirme). Unter 360 px wird nichts mehr zusätzlich unterstützt.
- **600 bis 839 px:** eine Spalte, Inhalt bis 560 px breit und zentriert; Auswahlblatt als Blatt von unten. Ausnahme Annahme-Tablet im Hochformat (800 px): siehe unten (ADR 0030, 2026-10-16).
- **ab 840 px (Annahme-Tablet quer, Rechner):** Bereiche nebeneinander nach „Annahme-Tablet" unten (ADR 0030, 2026-10-16).
- **ab 1200 px (Inhaber am Rechner):** Inhalt höchstens 1200 px breit; Navigation als Seitenleiste. Die Annahme ist davon ausgenommen und nutzt die volle Breite des Tablets (1280 px) (ADR 0030, 2026-10-16).

### Annahme-Tablet (ADR 0030, 2026-10-16)

Standardgerät der Annahme ist ein Android-Tablet um 11 Zoll, Chrome-PWA, ≈ 1280 × 800 CSS-px quer (Beispiel Galaxy Tab A9+; genaues Modell offen, Q53). **Querformat ist der Hauptfall, Hochformat darf nicht unmöglich sein.** Ein auf 1280 px gestrecktes Handy-Layout ist kein Tablet-Entwurf. Grundsatz: Was gleichzeitig sichtbar sein kann, ist es; gewechselt wird nur der linke Arbeitsbereich, nie der Bestellzettel.

**Querformat 1280 × 800** (Tablet-Lesestufe, Seitenrand 24 px):

1. **Kopfleiste** über die volle Breite (64 px): Bestellart-Umschalter (höchstens 560 px breit, links), rechts Menüknopf. Darunter die Bänder über die volle Breite.
2. **Arbeitsbereich links** (flexibel, bei 1280 px ≈ 776 px): zwei Ansichten, umgeschaltet über ein Zwei-Segment „Artikel · Kunde und Zeit" oben im Bereich und über den Primärknopf („Weiter: Kunde"). *Artikel:* Suchfeld klebt oben, Treffer darunter in einer Spalte. *Kunde und Zeit:* die Kundenmaske (siehe unten), darunter die Zeitwahl.
3. **Bestellzettel rechts** (fest 480 px, eigene Fläche `tile-white`, links eine Haarlinie): Warenkorb (scrollt für sich), darunter Summenblock, ganz unten die Aktionsleiste nur über die Breite des Bestellzettels. Der Bestellzettel bleibt in beiden Ansichten des Arbeitsbereichs sichtbar; der Warenkorb wird hier nie als Blatt geöffnet.

**Ort der Kundenmaske:** im Arbeitsbereich links, Ansicht „Kunde und Zeit", nicht im Bestellzettel (dort wäre sie zu schmal und schöbe den Warenkorb aus dem Blick). Die Felder stehen in einem Raster aus zwei Spalten, damit die ganze Maske in die obere Hälfte passt: Rufnummer | Name; Straße (breit) | Hausnummer; PLZ | Ort/Ortsteil; Stockwerk. Stammkunden-Hinweis und Liefergebiet-Ergebnis stehen direkt unter der Adresse über die Breite des Bereichs, „Adresse merken?" darunter. *Lesart, Frage an Sirat:* Kommt die Rufnummer am Telefon meist zuerst, kann die Ansicht „Kunde und Zeit" auch die erste sein; der Primärknopf führt in beiden Reihenfolgen zum nächsten fehlenden Schritt.

**Form des Seitenpanels für die Artikel-Auswahl:** Statt des Blatts von unten öffnet ein **Seitenpanel von rechts**, genau so breit wie der Bestellzettel (480 px) und vom unteren Rand der Bänder bis zum unteren Bildschirmrand. Es überdeckt für die Dauer der Auswahl den Bestellzettel; die Trefferliste links bleibt sichtbar, ist aber mit der Abdunkelung belegt. Inhalt und Reihenfolge wie im Blatt (Größe, Extras, Menge, Notiz); der Primärknopf „In den Warenkorb · 9,00 €" sitzt unten genau dort, wo sonst der Primärknopf der Aktionsleiste sitzt (gleicher Ort für die freie Hand). Ecken: 16 px nur links oben und links unten; Schatten „Blatt" nach links. Tipp in die Abdunkelung, Zurück-Geste und Escape schließen ohne Übernahme; Fokus kehrt zur Trefferzeile zurück.

**Bildschirmtastatur:** Die Systemtastatur verdeckt quer etwa die Hälfte der Höhe (≈ 400 von 800 px). Regeln:
- Die Seite meldet `interactive-widget=resizes-content` im Viewport-Meta, damit die Fläche bei offener Tastatur schrumpft statt überdeckt zu werden.
- Bei offener Tastatur bleiben sichtbar: Kopfleiste (auf 56 px verdichtet), Offline-Band (falls aktiv), das fokussierte Feld mit seinem Label und Fehlertext, die Aktionsleiste des Bestellzettels. Andere Bänder rücken zu einer Zeile zusammen (Symbol + Titel), bleiben aber da.
- Das fokussierte Feld wird in den oberen Teil der verbleibenden Fläche gescrollt, nie unter die Tastatur. Darum stehen die Eingabefelder der Kundenmaske und das Suchfeld oben in ihrem Bereich.
- Treffer zur getippten Nummer stehen direkt unter dem Suchfeld; bei offener Tastatur sind mindestens drei Trefferzeilen sichtbar.
- Im Seitenpanel liegt nur die Notiz an der Tastatur; beim Fokus scrollt das Panel so, dass Notiz und Primärknopf über der Tastatur stehen.
- Tippen auf eine Fläche ohne Eingabe schließt die Tastatur nicht von allein; dafür gibt es die Systemtaste. Kein eigenes Bildschirm-Tastenfeld (kein Kassen-Tastenfeld).

**Hochformat 800 × 1280** (nicht gezeichnet, aber möglich): eine Spalte in voller Breite (Inhalt bis 752 px), Tablet-Lesestufe; Aktionsleiste unten über die volle Breite; der Warenkorb ist als Blatt von unten erreichbar wie auf dem Handgerät; die Artikel-Auswahl ist ein Blatt von unten (höchstens 70 % der Höhe); die Kundenmaske behält das Zwei-Spalten-Raster.

**The Thumb Owns the Bottom Rule.** Die Hauptaktion liegt immer unten in der Aktionsleiste, nie oben rechts. Auf dem Handgerät ist das der Daumenbereich, auf dem Annahme-Tablet die Ecke unten rechts im Bestellzettel, die die freie Hand ohne Suchen trifft (ADR 0030, 2026-10-16). Oben liegt nur, was einmal je Bestellung gewählt wird (Bestellart).

**The Ticket Stays Rule.** Auf dem Annahme-Tablet bleibt der Bestellzettel (Warenkorb, Summe, Aktionsleiste) immer sichtbar; gewechselt wird nur der Arbeitsbereich links. Einzige Ausnahme ist das Seitenpanel der Artikel-Auswahl, das ihn für einen Moment überdeckt (ADR 0030, 2026-10-16).

**The One Thing at a Time Rule.** Je Entscheidungspunkt höchstens vier sichtbare Optionen auf einmal (Bestellart: drei; Größe: meist zwei bis vier; Zeitraster: die vier nächsten Werte plus „Mehr Zeiten"). Was mehr ist, kommt gestaffelt.

## Elevation & Depth

Flach in Ruhe, Tiefe durch Tonstufen: Leiste, Grund und Kachel unterscheiden sich in der Helligkeit, nicht durch Schatten. Schatten gibt es nur für Ebenen, die über der Arbeitsfläche liegen und sie für einen Moment unterbrechen: das Blatt von unten und den Dialog. Im dunklen Thema tragen Schatten nicht; dort heben sich Blatt und Dialog durch die hellere Kachel-Nacht-Fläche und eine Haarlinie oben ab, der Hintergrund wird mit Tresen-Grund Nacht bei 72 % Deckkraft abgedunkelt.

### Shadow Vocabulary

- **Blatt** (`box-shadow: 0 -4px 16px 0 oklch(22% 0.028 205 / 0.16)`): Auswahlblatt und Warenkorb-Blatt, hell.
- **Dialog** (`box-shadow: 0 8px 32px 0 oklch(22% 0.028 205 / 0.24)`): Dialog, hell.
- **Abdunkelung** (`background: oklch(22% 0.028 205 / 0.48)` hell, `oklch(21% 0.018 205 / 0.72)` dunkel): Fläche hinter Blatt und Dialog.

### Named Rules

**The Flat-By-Default Rule.** Zeilen, Felder, Knöpfe und Bänder haben keinen Schatten. Tiefe bedeutet immer: Hier liegt etwas über der Arbeit und will eine Entscheidung.

## Shapes

Sanft gerundete, eindeutige Formen. Alle Bedienelemente haben dieselben Ecken (8 px), damit gleiche Dinge gleich aussehen. Die Nummernmarke ist mit 6 px etwas eckiger, wie das Nummernfeld auf der Leuchttafel; Statusmarken sind mit 4 px fast eckig und klar kleiner als Knöpfe, damit niemand sie antippen will. Das Blatt von unten und der Dialog haben 16 px an den oberen (Blatt) bzw. allen (Dialog) Ecken. Vollrund ist nur der Mengenzähler am Warenkorb.

Rahmen: Eingabefelder, Wahl-Chips und Mengenstepper haben 1 px Feldkante; Fokus, Auswahl und Fehler zeigen 2 px (Petrol-Tiefe bzw. Abgelehnt-Rot). Listenzeilen haben keinen Rahmen, sondern eine Haarlinie unten. Farbige Seitenränder an Zeilen, Bändern oder Hinweisen gibt es nicht.

## Components

Bedienelemente sind die bekannten Standards; die Welt zeigt sich nur in Schrift, Farbe, Dichte und der Nummernmarke. Ausführliche Zustände, Texte und Barrierefreiheit je Baustein: [bausteine.md](bausteine.md).

### Buttons

- **Shape:** sanft gerundet (8 px), Höhe 56 px für den Primärknopf, 48 px für alle anderen, volle Breite im Blatt und im Dialog.
- **Primary:** fluvo-Petrol mit Tafel-Tinte, 600, 16 px, 1 px Kante in Petrol-Tiefe (hebt den Knopf auf hellem Grund ab). Es gibt je Ansicht genau einen. In der Aktionsleiste nennt er den nächsten Schritt („Weiter: Kunde", „Weiter: Zeit", „Bestellung anlegen").
- **Hover / Focus:** Fokus als 2-px-Ring in Petrol-Tiefe mit 2 px Abstand (in der Aktionsleiste: Ring in Hell auf Petrol-Tiefe). Gedrückt: 2 px Innenring in Tafel-Tinte, 100 ms. Hover nur bei Zeigergeräten, nie mit Funktion.
- **Busy:** Beschriftung wechselt auf die laufende Handlung („Wird angelegt …"), ein kleiner Fortschrittsbalken unten im Knopf, der Knopf nimmt keinen zweiten Tipp an.
- **Secondary:** Kachel-Weiß, Schrift Petrol-Tiefe, 1 px Kante Petrol-Tiefe. **Quiet:** ohne Fläche, Schrift Petrol-Tiefe. **Destructive:** Kachel-Weiß, Schrift und Kante Abgelehnt-Rot, Beschriftung nennt Objekt und Folge.
- **Disabled:** Leisten-Nebel mit Blasser Tinte. Nur wenn eine Handlung grundsätzlich nicht möglich ist; der Primärknopf der Aktionsleiste wird nie deaktiviert.

### Chips

- **Style:** Wahl-Chips (Größe, Zeitraster, „Adresse merken?") in Kachel-Weiß mit 1 px Feldkante, 48 px hoch, 600.
- **State:** gewählt = Petrol-Hauch, 2 px Kante Petrol-Tiefe, Häkchen-Symbol vor dem Text, Schrift Petrol-Tiefe. Einfachauswahl verhält sich wie Radioknöpfe.

### Cards / Containers

- **Corner Style:** Listenzeilen ohne Ecken, Ergebnisflächen (Liefergebiet, Stammkunde) 8 px.
- **Background:** Kachel-Weiß auf Tresen-Grund; Zustandsflächen im jeweiligen Hauch.
- **Shadow Strategy:** keine (siehe Elevation & Depth).
- **Border:** Haarlinie zwischen Zeilen; keine Rahmen um Zeilengruppen.
- **Internal Padding:** 12 px senkrecht, 16 px waagrecht. Karten in Karten gibt es nicht; Treffer und Warenkorb sind Listen.

### Inputs / Fields

- **Style:** Kachel-Weiß, 1 px Feldkante, 8 px Ecken, 56 px hoch, 16 px Schrift. Label immer sichtbar über dem Feld (Label-Stil), Platzhalter nur als Beispiel („z. B. Musterstraße 12").
- **Focus:** 2 px Kante Petrol-Tiefe, keine Leuchtwirkung.
- **Error / Disabled:** 2 px Kante Abgelehnt-Rot, Symbol und Satz unter dem Feld in Abgelehnt-Rot („Name fehlt. Bei Telefonbestellungen ist der Name Pflicht."), Eingabe bleibt erhalten. Deaktiviert: Leisten-Nebel, Blasse Tinte.

### Navigation

- **Style:** keine Unterseiten-Navigation auf der Annahme. Die Kopfleiste trägt den Bestellart-Umschalter (drei Segmente, je 48 px hoch, gewählt = Kachel-Weiß mit Schrift Petrol-Tiefe und Häkchen). Die Android-Zurück-Geste schließt zuerst ein offenes Blatt oder Seitenpanel (Tablet, ADR 0030, 2026-10-16), dann führt sie zur Bestellübersicht; ein angefangener Entwurf bleibt gespeichert. Im Inhaber-Bereich: untere Navigationsleiste mit höchstens vier Zielen am Handy, Seitenleiste ab 1200 px.

### Action Bar

Das feste Petrol-Feld unten. Links zweizeilig: „3 Artikel" (Meta, Leise auf Petrol-Tiefe) und die Summe (Total, Hell auf Petrol-Tiefe); ohne Verbindung steht „ca." vor der Summe. Rechts der Primärknopf. Tippen auf die linke Hälfte öffnet den Warenkorb als Blatt. Leer: „Noch keine Artikel" und der Knopf „Artikel suchen", der ins Suchfeld springt. Auf dem Annahme-Tablet quer liegt die Aktionsleiste nur unten im Bestellzettel (480 px), der Warenkorb steht darüber offen, die linke Hälfte ist deshalb kein Knopf (ADR 0030, 2026-10-16).

### Nummernmarke (Signature Component)

Ein Block von 56 × 48 px links in jeder Trefferzeile, Warenkorbzeile und Bon-Vorschau: Petrol-Hauch, Ziffern im Number-Stil in Petrol-Tiefe, rechtsbündig auf fester Breite („23a"). Liegt der Artikel schon im Warenkorb, füllt sich die Marke mit fluvo-Petrol und zeigt zusätzlich die Menge („2 ×") unter der Nummer. Das ist der einzige gestaltete Bewegungsmoment des Systems: Beim Hinzufügen wechselt die Füllung in 150 ms (`cubic-bezier(0.16, 1, 0.3, 1)`), bei reduzierter Bewegung sofort. Artikel ohne Nummer zeigen eine leere Marke mit Leisten-Nebel, damit die Spalte bündig bleibt. In der Tablet-Lesestufe misst die Marke 64 × 56 px mit Ziffern in 20 px; Form, Farben und Bewegung bleiben gleich (ADR 0030, 2026-10-16).

**The One Marker Rule.** Dieselbe Nummer sieht überall gleich aus: in der Suche, in der Trefferzeile, im Warenkorb, auf dem Bildschirm der Küche. Wer eine Nummer anders setzt, hat einen Fehler gemacht.

### Bewegung

150 bis 250 ms für Zustandswechsel, Austritt schneller als Eintritt: Blatt rein 240 ms, raus 160 ms mit `cubic-bezier(0.16, 1, 0.3, 1)`; Bänder erscheinen ohne Bewegung (Deckkraft 150 ms). Keine Lade-Choreografie, kein Federn, kein Pulsieren. Ausnahme: ein ruhiger Punkt neben „neu" darf pulsieren, solange eine KI-Bestellung wirklich gerade eingeht. Bei `prefers-reduced-motion` entfallen Wege und Skalierungen, Farb- und Deckkraftwechsel mit Bedeutung bleiben (100 ms).

## Do's and Don'ts

### Do:

- **Do** setze Artikelnummern, Beträge und Uhrzeiten im Mono-Schnitt und richte Beträge rechtsbündig aus.
- **Do** halte jedes Tippziel bei mindestens 48 × 48 px, den Primärknopf bei 56 px Höhe, und lass zwischen Zielen mindestens 8 px.
- **Do** zeige jeden Zustand mit Farbe, Wort und Symbol (The State Triplet Rule).
- **Do** schreibe „ca." vor jeden Betrag, der nicht frisch vom Server kommt, und nenne im Offline-Band die Zahl der wartenden Aktionen („Offline · 3 Aktionen warten").
- **Do** beschrifte Knöpfe mit Verb und Objekt („Bestellung anlegen", „Als Abholung weiter", „Trotzdem liefern").
- **Do** halte Eingaben nach einer Ablehnung durch den Server vollständig fest und sag, was abgelehnt wurde und was jetzt geht.
- **Do** komponiere das dunkle Thema über die `-night`-Rollen und prüfe jede neue Farbkombination mit dem Kontrastskript.
- **Do** verwende Skelett-Zeilen in Leisten-Nebel beim Laden der Speisekarte, keine Kreisel mitten im Inhalt.
- **Do** zeige auf dem Annahme-Tablet Arbeitsbereich und Bestellzettel nebeneinander, in der Tablet-Lesestufe, und prüfe jede Ansicht mit offener Bildschirmtastatur (ADR 0030, 2026-10-16).

### Don't:

- **Don't** benutze fluvo-Petrol `#02A7A7` als Schrift- oder Linienfarbe auf hellem Grund.
- **Don't** baue den Durchschlag-Zettel, den Thermobon oder ein Kassen-Tastenfeld als Oberfläche nach.
- **Don't** lege Karten in Karten oder baue die Speisekarte als Raster gleich großer Kacheln mit Bild, Überschrift und Text.
- **Don't** setze Kicker, Versalien-Labels oder Abschnittsnummern über Überschriften.
- **Don't** benutze farbige Seitenränder über 1 px an Zeilen, Bändern oder Hinweisen.
- **Don't** benutze Emojis oder Unicode-Zeichen als Symbole; Symbole sind eigene SVG mit 2 px Strich auf 24-px-Raster.
- **Don't** deaktiviere den Primärknopf der Aktionsleiste stumm; er sagt, was fehlt, und springt dorthin.
- **Don't** öffne einen Dialog, wo ein Band, ein Blatt oder eine Rückgängig-Möglichkeit reicht.
- **Don't** benutze `#000000` oder `#FFFFFF`, Glas-Effekte, Verläufe, Leuchtränder oder harte Versatzschatten.
- **Don't** zeige einen Betrag, der nicht vom Server bestätigt ist, ohne „ca."; eine Offline-Vorschau ist nie der verbindliche Betrag und landet nie auf dem Bon.
- **Don't** strecke das Handy-Layout auf 1280 px und lege kein Eingabefeld dorthin, wo die Bildschirmtastatur es verdeckt (ADR 0030, 2026-10-16).
- **Don't** benutze eine Schrift von der Liste überstrapazierter Schriften oder eine, die von einem fremden Server geladen wird (ADR 0030, 2026-10-16).
