# Kritik der 12 Bausteine gegen § 7b (AP-031 Stufe 0)

Stand 2026-10-15 · Gegenstand: Design-System-Artefakt AP-028 (Version 4), 12 Bausteine · Verfahren: `/design` Prüfschritt — zwei unabhängige Prüfungen, zusammengeführt von Jarvis.

- **Prüfung A (Design-Urteil, ohne Vorwissen, ohne § 7b):** Nielsen 27/40; Urteil „Verhalten eigenständig, Optik in Teilen vorlagenhaft".
- **Prüfung B (mechanisch gegen § 7b, § 5, § 7):** 31 Verstöße (0 × P0/P1, 19 × P2, 12 × P3), 10 bewusste Ausnahmen bestätigt, 9 Lücken. Ohne Befund nur `Amount`.

## Wo beide übereinstimmen

| Thema | A | B | Jarvis geprüft |
|---|---|---|---|
| Gedankenstriche und Technik-Sprache in UI-Texten („Server: … — antippen", „Rot — …", „Trotzdem") | P3 | V8–V14 | ja |
| Bedienelemente mit Rand `outline-variant` (1,61:1) unter 3:1 (Kachel, Chip, Segment-Gruppe, Person-Knopf) | Fahrer bei Sonne | V24 | — |
| Jede Vorschau baut Knopf/Marke nach, statt den Baustein einzubinden | Konsistenz 2/4 | V30 | ja |
| Fehlende Bausteine (Suche, Mengen-Stepper, Aktionsleiste unten, Snackbar, veralteter Stand) | P2 | — | → Stufe 1 |
| Vornamen des Personals in Zeilen | — | V31 | — |

## Nur A fand (Urteil, nicht mechanisch prüfbar)

1. **P1 · `OrderRow` widerspricht `StatusBadge`.** In der Zeile ist „Neu" weiß und „Wartet/Storniert/Vorbestellung" gefüllt — genau umgekehrt zur Regel „nur Neu gefüllt". **Von Jarvis an `OrderRow/preview.html` Z. 46–50 gegen `StatusBadge/preview.html` Z. 25–30 bestätigt.**
2. **P1 · `OrderRow` bei 360 px:** Titel mit `nowrap` + `overflow:hidden`, Marke steckt im Titel → Marke wird abgeschnitten; Vorschau zeigt nur breit. **Bestätigt (Z. 25).**
3. **P1 · Tenant-Akzent:** Überschreibt ein Restaurant die `primary`-Familie, hängt „Neu" an dessen Farbe — bei Rot sieht „Neu" wie „Abgelehnt" aus. Hängt an der Frage, ob der Akzent auch in den Werkzeugen gilt (§ 7a).
4. **P2 · Barrierefreiheit:** `aria-label` auf `span` ohne Rolle (Zähler, Verbindung bei 360 px), `role="alert"` im `button`, doppelte Live-Region „n neu"; Fokusring auf dem Hauptknopf zu schwach (Rand `primary` auf `primary`-Fläche unsichtbar).
5. **P3 · Kognitive Last** der Touch-Zeile 7–8 Elemente statt ≈ 4.
6. **Markenfarbe:** `#14B8A6` = Tailwind teal-500; mit teal-getönten Neutralen und M3-Tonstufen „Material You aus Teal". `primary` (≈ 173°) liegt zwischen `success` (≈ 131°) und `info` (≈ 213°). Empfehlung A: in der Teal-Familie bleiben, Richtung Petrol (≈ 185–190°) leicht verschieben, Neutrale deutlich weniger tönen.
7. **Zustandskante auf `radius-lg`** biegt sich mit (NoticeBand) — wirkt wie das generische „abgerundete Fläche mit Akzentstreifen".

## Nur B fand (mechanisch)

Freie Werte (`text-underline-offset 0.15em`, `min-width 200px`, `max-width 440px`, `3.5em`), Zähler als Pille (`radius-full`) im Werkzeug, Segment 32 statt 40 px, Kante ohne Status an neutraler Marke und Bestätigung, Symbole außerhalb des festen Vorrats („Karte" doppelt belegt), Drucker-Knopf im Header entgegen eigener Regel, fehlende `tabular-nums` an Uhrzeiten/Zählern, Platzhalter im Dialog in Browserfarbe, TextField-Regel „nicht, was falsch war" widerspricht § 7b(e). Lücken: § 7b fehlt im Artefakt-README; `::selection`, `caret-color`, Scrollbalken nirgends geregelt; Bewegung je Baustein nicht festgelegt.

## Fehlalarme / bewusst behalten

Rand + `shadow-hairline` an Knopf/Feld (§ 5 gewollt, nur breiter Schatten verboten); Fokus = Rand + `shadow-focus`; Zustandskante; „Neu" als einzige Vollfläche; Ampel gefüllt; `brand` nur im Seitenleisten-Zeichen; keine Bewegung in den Vorschauen.

## Entscheidungen für Sirat

1. Marken-Teal verschieben oder belassen; Neutrale weniger tönen?
2. Tenant-Akzent nur Website oder auch Werkzeuge?
3. Gedankenstriche in abgenommenen Beispieltexten umstellen?
4. Motion-Tokens (Vorschlag § 7b d) übernehmen?
5. Vornamen des Personals in Zeilen oder Rolle/Kürzel?

Alle übrigen Befunde sind Korrekturen ohne Ermessensfrage und werden vom `ui-designer` umgesetzt.
