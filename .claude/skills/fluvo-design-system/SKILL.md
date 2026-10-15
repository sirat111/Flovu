---
name: fluvo-design-system
description: Design-Tokens von fluvo als eine Quelle — Farbe, Abstand, Typografie, Radius, Schatten als CSS-Variablen, hell und dunkel; Prüfliste für PRs, die Styling berühren; kurzer Audit-Ablauf. Laden, sobald mehr als eine Ansicht existiert oder ein PR Styling berührt.
---

# Design-System: Tokens als eine Quelle

> Abgeleitet aus affaan-m/ECC (MIT), `skills/design-system/SKILL.md`, angepasst für fluvo 2026-09-23.

Wie es **eine** Speisekarte gibt (Regel 9) und **eine** Definition je Datenform (`.claude/rules/typescript.md`), gibt es **eine** Quelle für Gestaltungswerte. Komponenten kennen keine Hex-Werte, keine Pixelzahlen für Abstände, keine eigenen Schriftgrößen — nur Tokens.

## Wo die Tokens liegen

- **Ein Paket** für die Staff-PWA: `packages/ui` (falls angelegt) oder `apps/web-staff/src/styles/tokens.css`, solange es nur eine App gibt. Entscheidung beim ersten Styling-PR festhalten; danach nicht wandern lassen.
- Die Website (`apps/site`) übernimmt dieselben **semantischen** Token-Namen; je Tenant werden nur wenige Werte überschrieben (Akzentfarbe, Logo, Schrift) — nie das Layout.
- Tokens sind **CSS-Custom-Properties** auf `:root`, semantisch benannt (Zweck, nicht Farbe): `--color-surface`, `--color-text`, `--color-action`, `--color-state-waiting`, `--color-state-error` — nicht `--blue-500`.
- Skalen, nicht Einzelwerte: Abstand `--space-1 … --space-8` (4-px-Raster), Typo `--text-sm … --text-2xl`, Radius `--radius-sm/md/lg`, Schatten `--shadow-1/2`. Was nicht auf der Skala liegt, gibt es nicht.

```css
:root {
  --color-surface: #ffffff;
  --color-text: #171717;
  --color-action: #0b5cad;
  --color-state-error: #b42318;
  --space-2: 8px;
  --touch-target: 48px;
}
:root[data-theme="dark"] {
  --color-surface: #121212;
  --color-text: #f2f2f2;
  --color-action: #6aa9ff;
}
```

## Hell und dunkel

- Beide Themen sind **vollständig** oder es gibt nur eines. Ein halbes Dunkel-Thema ist schlechter als keins.
- Umschaltung über `data-theme` auf `:root`, Vorgabe folgt `prefers-color-scheme`. Küchen- und Tresen-Geräte stehen oft dauerhaft auf dunkel (Blendung) — die Annahme muss auch dort Kontrast bei Sonnenlicht halten (Skill `fluvo-accessibility`).
- Jeder Zustands-Token (wartet, abgelehnt, storniert, Vorbestellung, Ampel) hat in beiden Themen mind. 3:1 gegen die Fläche; Text 4,5:1. Kontrast wird beim Anlegen eines Tokens geprüft, nicht später in der Komponente.
- Zustände brauchen zusätzlich Text oder Symbol — Tokens ersetzen keine Beschriftung.

## Beschlossene Regeln (AP-028, Kreuzverhör 2026-10-13)

Quelle der Regeln: Material 3 in der Ausprägung von SaasAble (Phoenixcoded, MIT, `admin/vite/src/themes`) — übernommen wird die **Logik**, nicht die Optik. Die maßgebliche Fassung steht in `docs/konzept/oberflaechen/design-system.md` (K10) und im Design-System-Artefakt; sobald `tokens.css` existiert, gilt der Code.

- **Fünf Tonstufen je Farbe** nach Material 3: `10` (Text auf Fläche) · `30` (dunkle Variante, Hover/aktiv) · `40` (Hauptton für Knöpfe, Links, Marken) · `80` (gedämpfte Fläche, dunkles Thema als Hauptton) · `90` (helle Fläche hinter Text in `10`). Token-Namen semantisch: `--color-primary`, `--color-primary-container`, `--color-on-primary-container`, …
- **Primär = fluvo-Teal** `#02A7A7` (Petrol, Farbton 196°; vorher `#14B8A6` = Tailwind `teal-500`, 2026-10-15 verschoben, § 7b) als Markenton (Logo, große Flächen). Knöpfe und Links nehmen **Stufe 40** `#006A69` (abgedunkelt), weil das Original auf Weiß nur ~2,96:1 erreicht. Neutral nur schwach teal-getönt (Chroma N 1,6 / NV 3,6), nie reines Grau.
- **Oberflächen-Treppe statt Schatten:** Grund `98` → Container `96/94/92/90` → Rand `80` → Outline `50`. Karten: Fläche + 1-px-Rand, kein Schatten. Schatten nur als Haarlinie unter Knöpfen/Eingaben (≈ 5 % Alpha), für Tooltips und als **Fokusring** (3 px, Primär 20 % Alpha).
- **Radien:** `--radius-md` 8 px für Bedienelemente und Eingaben, `--radius-lg` 16 px für Karten, `--radius-full` für Pillen (Website) und Avatare.
- **Schrift: Archivo**, mitgeliefert (woff2, nie von Google geladen). Gewichte **400 und 500**; 600 nur für große Beträge. Tabellenziffern (`font-variant-numeric: tabular-nums`) für Preise, Summen, Uhrzeiten. Skala kompakt: 12/16 · 14/18 · 16/20 · 18/22 · 20/24 · 24/28 · 28/32 · 32/36 · 40/44 (Größe/Zeilenhöhe, px). Überschriften in 500, nie fett, keine Versalien.
- **Zwei Dichten** als Token-Sätze, umgeschaltet über `data-density` auf `:root`:
  - *kompakt* (Inhaber am Rechner, Betreiber-Zentrale): Fließtext 14 px, Bedienelemente 40 px, Eingaben 36 px, Zeilenabstand 8 px.
  - *touch* (Annahme am Handgerät, Inhaber am Handy): Fließtext 16 px, Tippflächen **≥ 48 px**, Hauptknopf 56 px, Abstand zwischen Zielen ≥ 8 px. Alles funktioniert ab 360 px Breite.
- **Zwei Themen**, beide vollständig; Standard folgt `prefers-color-scheme`, Umschalter je **Gerät** (`data-theme`), nicht je Person. Website nur hell. Im dunklen Thema wird Stufe 80 zum Hauptton und Stufe 30 zur Fläche (Material-3-Regel).
- **Sechs Zustände** mit eigenem Token-Paar (Fläche + Text): `new` (KI-Bestellung, zu quittieren) · `waiting` (Offline-Warteschlange) · `rejected` (vom Server abgelehnt) · `cancelled` · `preorder` · Ampel `alert-red` / `alert-yellow` / `alert-info`. Immer Farbe **und** Text **und** Symbol; Farben unterscheiden sich auch in der Helligkeit (kein Rot/Grün allein).
- **Kontrast beim Anlegen geprüft:** Text ≥ 4,5:1 (ab 24 px: 3:1), Zustände und Bedienelemente ≥ 3:1 — in beiden Themen. Ein Token ohne Nachweis existiert nicht.
- **Bausteine des Frameworks (12):** Knopf · Kachel · Listenzeile Bestellung · Statusmarke · Hinweisband · Kopfzeile · Eingabefeld · Dialog · Betrag · Segment-Schalter · Seitenleiste · Karte/Kartengruppe. Neue Bausteine entstehen im Framework (`/design`), nicht im Screen.
- **Bewegung (Motion-Tokens, beschlossen AP-031 2026-10-15):** `motion-fast` 120 ms, `motion-base` 200 ms, Easing `motion-standard` `cubic-bezier(0.2, 0, 0, 1)` (ausklingend, kein Bounce); unter `prefers-reduced-motion` Dauer 0. Nur als Signal eines echten Zustandswechsels, höchstens ein Moment je Ansicht; im Ruhezustand bewegt sich nichts (kein Pulsieren, kein Shimmer).
- **Tenant-Akzent nur auf der Website (beschlossen AP-031 2026-10-15):** die Werkzeuge (Staff-PWA) nutzen immer die fluvo-Farbe; der Zustand „neu" hängt fest an fluvo-`primary`, nie am Tenant-Akzent. Nur die Restaurant-Website überschreibt je Tenant die `primary`-Familie, Logo und Schrift (nie Layout/Abstände/Typografie).
- **Rolle statt Vorname (beschlossen AP-031 2026-10-15):** in Listen, Zeilen und Karten steht die Rolle („Annahme 2", „Inhaber"), der Vorname nur im Personenwechsel per PIN in der Kopfzeile.
- **Referenz: Android/Chrome.** Kein MUI, kein CSS-Framework — die Regeln werden als eigene CSS-Variablen umgesetzt.

## Prüfliste für PRs, die Styling berühren

- [ ] Kein Hex-, `rgb`- oder `hsl`-Wert außerhalb der Token-Datei.
- [ ] Keine Abstände, Schriftgrößen oder Radien außerhalb der Skala („13px" ist ein Befund).
- [ ] Neue Tokens sind semantisch benannt und in **beiden** Themen definiert.
- [ ] Tippziele nutzen `--touch-target` (48 px) oder größer; kein Ziel darunter ohne Begründung.
- [ ] Ähnliche Elemente sehen gleich aus (zwei Knöpfe derselben Bedeutung, zwei Karten derselben Art) — sonst gehört die Abweichung in die Komponente, nicht in die Ansicht.
- [ ] Lade-, Leer-, Fehler- und Offline-Zustand sind gestaltet.
- [ ] Bewegung nur als Zustandssignal; `prefers-reduced-motion` beachtet.
- [ ] Keine neue Styling-Abhängigkeit (CSS-Framework, Icon-Paket, Animationsbibliothek) ohne Rückfrage.
- [ ] Nichts, was nach Landingpage aussieht (Verlauf, Blob, Karte in Karte, übergroße Überschrift) — Skill `fluvo-ui-design`.

## Audit-Ablauf (wenn es „irgendwie falsch aussieht")

Kurz, mit Datei:Zeile, ohne Punktetabellen:

1. **Token-Streuner finden:** `rg -n "#[0-9a-fA-F]{3,8}|rgb\(|hsl\(" apps packages --glob '!**/tokens.css'` — jeder Treffer ist ein Kandidat.
2. **Skalenbrüche finden:** Abstände und Schriftgrößen außerhalb der Skala (`rg -n "\b(1[0-9]|2[0-9]|3[0-9])px"`), dann prüfen, ob ein Token fehlt oder falsch gewählt ist.
3. **Zustände vergleichen:** dieselbe Bedeutung (wartet, abgelehnt, storniert) in allen Ansichten mit demselben Token und derselben Beschriftung?
4. **Dunkel durchklicken:** jede Ansicht einmal im Dunkel-Thema, Kontrast der Zustands-Tokens prüfen (axe, Skill `fluvo-accessibility`).
5. **Befund je Punkt:** was, wo, welcher Token oder welche Komponente behebt es. Entscheidungen, die ein Token ändern, stehen im AP; ein Token wird nicht in einer Komponente „lokal korrigiert".

## Nicht Teil dieses Skills

- Wettbewerber-Recherche und automatisch erzeugte Vorschau-Seiten — nicht nötig; Tokens entstehen aus den Vorgaben in `fluvo-ui-design` und K10.
- Konkrete Farbwerte je Tenant der Website — Konfiguration, nicht Code.

## Verwandt

- `fluvo-ui-design` — Richtung vor dem Bauen
- `fluvo-accessibility` — Kontrast, Zustände ohne Farbe
- Agenten `react-reviewer`, `a11y-architect`
