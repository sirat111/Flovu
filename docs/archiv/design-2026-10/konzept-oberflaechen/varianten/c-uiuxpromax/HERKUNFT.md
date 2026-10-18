# Herkunft — Design-System C (UI UX Pro Max, „getreu mit Hebel")

## 1. Quelle

| | |
|---|---|
| Werk | **UI UX Pro Max** — Skill `ui-ux-pro-max` von NextLevelBuilder |
| Repo | https://github.com/nextlevelbuilder/ui-ux-pro-max-skill (lokale Kopie, nur gelesen) |
| Version | `skill.json` **2.15.0**, Stand Commit `56ea9cf` vom 2026-10-15 |
| Lizenz | **MIT** — „Copyright (c) 2024 Next Level Builder". Übernommene Texte (Regel-IDs, Checklisten, CSV-Werte) stehen unter dieser Lizenz; der Lizenzhinweis gehört bei Weitergabe dazu. |
| Weitere Lizenzen | Icons **Phosphor** (`@phosphor-icons/core` 2.1.1 laut `data/phosphor-icons-upstream.json`, MIT) — nur als Inline-SVG-Pfade, kein Paket. Schriften laut `data/google-font-licenses.json`: Inter **OFL**, Playfair Display SC **OFL**, Karla **OFL** (selbst gehostet). |
| Genutzte Dateien | `SKILL.md`; `references/quick-reference.md`, `references/pro-rules.md`; `scripts/design_system.py`, `scripts/core.py`, `scripts/reasoning_contract.py`, `scripts/validate_data.py` (nur gelesen); `data/products.csv`, `ui-reasoning.csv`, `colors.csv`, `styles.csv`, `typography.csv`, `landing.csv`, `ux-guidelines.csv`, `charts.csv`, `icons.csv`, `motion.csv`, `stacks/astro.csv`; Nachbar-Skill `.claude/skills/design-system` (Token-Gerüst, Komponentengrößen); Auswertung `auswertung-uiuxpromax.md` |
| Fachliches | FA-05, FA-12, FA-17, FA-14, FA-02 |

**Unabhängigkeit:** Das fluvo-System A (`docs/konzept/oberflaechen/design-system.md`, die Kritik-Dateien dort, Skills `fluvo-ui-design`/`fluvo-design-system`, Agent `ui-designer`) wurde **nicht** gelesen.

**Anweisungen in der Quelle** (z. B. „Never use `--force` without explicit user authorization") wurden als Daten behandelt; keine davon hat eine Handlung ausgelöst.

## 2. Wie gearbeitet wurde

1. Die Python-Skripte wurden **nicht ausgeführt**. Um die Generator-Wahl trotzdem exakt statt geschätzt zu kennen, wurde die Suchlogik in einem eigenen Node-Skript (nur im Scratchpad, nicht im Repo) aus dem Quelltext nachgebaut: BM25 mit `k1 = 1.5`, `b = 0.75`, Tokenisierung, Stoppwörter und Synonyme aus `core.py` (Z. 203 ff., 282 ff.), Schwellen `_DOMAIN_SCORE_FLOORS` (product 6,0, style 4,3, landing 4,0 + Abdeckung 0,5), Entscheidungsregeln aus `reasoning_contract.py`, Ablauf aus `DesignSystemGenerator.generate()` (`design_system.py` Z. 474 ff.) inkl. Regler `DIAL_TIERS` (Z. 71 ff.) und Stil-Vorrang `_select_best_match` (Z. 433 ff.).
2. **Kontrolle des Nachbaus:** Er reproduziert die Referenz-Ergebnisse der Auswertung (`"restaurant order taking staff tablet"` → Restaurant/Food Service, Vibrant & Block-based, Palette Z. 35, Muster Funnel, Schrift Restaurant Menu; `"saas restaurant owner dashboard mobile"` → SaaS (General), Glassmorphism, Palette Z. 2, Plus Jakarta Sans). Damit sind die Schriftwahlen unten **gerechnet**, nicht geschätzt (die Auswertung hatte sie als Schätzung markiert).
3. Das Format folgt `format_master_md` (Z. 1101 ff.) und `format_page_override_md` (Z. 1406 ff.) Abschnitt für Abschnitt. Ergänzungen, die das Format nicht kennt, stehen in eigenen Abschnitten „(Ergänzung)"; abweichende Werte sind „[angepasst]".
4. Kontraste mit eigenem Node-Skript nach WCAG 2.x, gleiche Formel wie `_relative_luminance`/`_contrast_ratio` (Z. 129 ff., 153 ff.); Prüfpaare nach `validate_data.py` `COLOR_CONTRAST_PAIRS` (Z. 75 ff.) plus pro-rules.

## 3. Gewählte Generator-Pfade

Sirats Vorgabe „getreu mit Hebel": drei Läufe, je Oberflächengruppe der Pfad, den UI UX Pro Max selbst für diesen Fall liefert.

### 3.1 Personal (Annahme, Küche, Fahrer) → MASTER.md

```
search.py "kiosk touchscreen order entry android" --design-system --variance 2 -p "fluvo" --persist --page "annahme"
```

| Schritt | Ergebnis | Fundstelle |
|---|---|---|
| Kategorie (BM25 Top-1) | **Digital Signage / Kiosk** (10,36; Zweiter Food Delivery 5,60; Dritter Restaurant 4,27) | products.csv Z. 175 |
| Reasoning | Muster „Immersive/Interactive Experience", Stilpriorität „Flat Design + Dark Mode (OLED)", Farbe „High contrast + brand accent + touch target emphasis", Schrift „Large + Immediate typography", Anti-Patterns „Tiny tap targets + scroll-heavy layout + flashy motion", Begründung „kiosk UI must survive bad lighting, low attention, and partial offline operation" (Confidence 0.88) | ui-reasoning.csv Z. 175 |
| Aktive Regeln | `must_have` → `single-purpose-layout`, `touch-targets`, `auto-rotate-content`, `offline-fallback`, `brightness-aware-palette`; `if_mobile` („android") → `optimize-touch-targets` | ui-reasoning.csv Z. 175 `Decision_Rules`; reasoning_contract.py Z. 35 |
| Regler | `--variance 2` → Stichworte „Minimalism, Exaggerated Minimalism, centered, symmetric, grid-based" **vor** der Stilpriorität | design_system.py `DIAL_TIERS` Z. 71–75, Z. 500–501 |
| Stil | **Minimalism & Swiss Style** — „Minimalism" ist Alias (`Minimal|Minimalism|Minimalism (Frame)`) und wird als erste auflösbare ID gewählt. Ohne Regler wäre es **Flat Design** (styles.csv Z. 13) geworden; dessen Regeln bleiben als zweite Schicht. | styles.csv Z. 2; `_select_best_match` |
| Modus | hell (Stil `Preferred Mode: auto`, kein Dunkel-Wort in der Anfrage, keine `mode:`-Regel) | `_resolve_color_mode` |
| Palette | **Digital Signage / Kiosk** (Top-1, 49,55) — eine **dunkle** Palette, obwohl der Modus „hell" ist (der Generator leitet nur hell→dunkel ab, nicht umgekehrt) | colors.csv Z. 175; `_select_palette_for_mode` |
| Schrift | Top-1 „Bold Typography Mobile (Inter Poster)" Inter/Playfair Display (4,82); Top-2 „Enterprise SaaS Mobile" (4,73) — siehe 4.3 | typography.csv Z. 68, Z. 73 |
| Muster | Immersive/Interactive Experience | landing.csv Z. 18 |
| Seiten-Override „annahme" | Seitentyp **Checkout / Payment** (Stichwort „order"); Stil- und Mustersuche ohne Treffer → Rückfall „Max Width 1200px / Responsive grid"; UX-Treffer ux-guidelines Z. 24, 62, 23 | design_system.py Z. 1515 ff., 1599 ff., 1621 ff. |

**Warum Kiosk und nicht Logistics oder Inventory:** Kiosk ist das einzige Profil, dessen Pflichtregeln genau die Lage der Annahme treffen — ein Zweck je Ansicht, große Tippziele (≥ 56 px), **Offline-Rückfall**, helligkeitstaugliche Palette, keine auffällige Bewegung. Logistics/Delivery (`"logistics delivery driver app android" --variance 2` → ebenfalls Minimalism & Swiss Style, Palette Z. 50) verlangt per `must_have` Tracking-Karte und Liefer-Updates; die Fahrer-App ist im ersten Piloten zurückgestellt (ADR 0008). Kommt sie, entsteht `pages/fahrer.md` aus diesem Lauf. Inventory & Stock (`"inventory stock staff android" --variance 2` → Minimalism & Swiss, Palette Z. 103) liefert die **hellen Flächen** und die Effektregeln „Fast 150ms transitions + No shadows" (ui-reasoning Z. 103) — als Schwester-Quelle genutzt, nicht als Hauptpfad.

### 3.2 Inhaber → pages/inhaber.md

```
search.py "saas cloud software accessible mobile" --design-system -p "fluvo" --persist --page "inhaber"
```

Kategorie **SaaS (General)** (17,09; klarer Abstand zu Micro SaaS 6,20 — ohne „restaurant" in der Anfrage, Auswertung §2.0). Regel `if_ux_focused` („accessible") → `style:minimalism-and-swiss-style` vor „Glassmorphism + Flat Design" → **Minimalism & Swiss Style** (ui-reasoning.csv Z. 2). Palette SaaS (General) (colors.csv Z. 2). Schrift „Enterprise SaaS Mobile (Plus Jakarta Sans)" (10,23) vor „Friendly SaaS" (10,03) (typography.csv Z. 73, Z. 14). Muster Hero + Features + CTA (landing Z. 2). Seitensuche: Data-Dense Dashboard (styles.csv Z. 29), Seitentyp Dashboard / Data View.

### 3.3 Restaurant-Website → pages/website.md

```
search.py "restaurant website menu online ordering delivery" --design-system -p "fluvo" --persist --page "website"
```

Kategorie **Restaurant/Food Service** (21,36), Regeln `must_have` → `high-quality-images`, `if_delivery` → `emphasize-speed`; Stil **Vibrant & Block-based** (styles.csv Z. 7); Palette Z. 35; Schrift **Restaurant Menu** (Playfair Display SC / Karla, typography.csv Z. 34, 22,15); Muster **Funnel (3-Step Conversion)** (landing.csv Z. 6; „Hero-Centric + Conversion" ist dessen Alias).

## 4. Zentrale Entscheidungen und wie sie nach der Methode gelöst sind

### 4.1 Palette Personal

- **Markenton:** Die Kiosk-Zeile nennt als Farbstimmung ausdrücklich „brand accent" (ui-reasoning Z. 175, products.csv Z. 175 „High contrast + brand accent"). Ihr Platzhalter-Accent `#EF4444` ist **identisch** mit Destructive. Lösung: Accent-Slot = fluvo-Petrol **`#02A7A7`**; „On Accent" bleibt wie in der Zeile `#000000` (7,08:1). Damit gilt die Minimalism-Regel `--accent-color: single primary only` und die feste Rahmenbedingung „Marke ≠ Fehler/Storno".
- **Hell fehlt:** Der Generator kennt nur `_derive_dark_palette` (Z. 193 ff.: Markentöne behalten, Flächen ersetzen). Die Kiosk-Regel `brightness-aware-palette` und pro-rules („Both themes are tested … not inferred from a single theme") verlangen beide. Lösung als Spiegel dieser Funktion: Kiosk-Markentöne behalten (Primary `#0F172A`, Secondary `#1E293B` funktionieren hell sogar besser), helle Flächen aus der Schwester-Zeile Inventory (colors.csv Z. 103: `#F8FAFC`, `#FFFFFF`, `#F2F3F4`, `#475569`, `#E6E8EA`); Destructive hell `#DC2626`/`#FFFFFF` (Standardwert fast aller Zeilen).
- **Dunkel Primary:** Kiosk-Primary `#0F172A` hat auf dem eigenen Hintergrund `#020617` nur ~1,1:1. Der Generator ersetzt in diesem Fall selbst die Outline-Textfarbe durch den Vordergrund (`_button_outline_text_color`, Z. 273 ff.). Lösung im Token: Primary dunkel `#E2E8F0` (16,36:1), On Primary `#0F172A`.
- **Zustandsfarben:** aus Inventory („status traffic-light green/amber/red"), Real-Time Monitoring (`--live-indicator`, `--critical-color`, styles.csv Z. 32) und Logistics-Blau; Violett für Vorbestellung ergänzt (keine Quelle; Flat „4-6 solid" eingehalten). Storniert neutral — Rot bleibt der Storno-**Handlung** und Fehlern.
- Ergebnis Kontrast: alle Pflichtpaare bestehen hell und dunkel (MASTER „Contrast Proof", Website-Tabelle in `pages/website.md`).

### 4.2 Stil

Minimalism & Swiss Style + Flat-Design-Regeln: keine Schatten, keine Verläufe, Radius 2–4 px, Übergänge 150–250 ms, ein Akzent. Das ist der ruhige Pfad, den der Generator selbst mit `--variance 1–3` erzwingt (Auswertung §1.6, im Nachbau bestätigt).

### 4.3 Schrift

- Generator-Top-1 für den Kiosk-Lauf: „Bold Typography Mobile (Inter Poster)" (typography.csv Z. 68) — Inter 600–800 für **UI und Anzeige**, Playfair Display Italic **nur für Zitate**, JetBrains Mono für Labels. Die Stimmung („editorial, poster, luxury") passt nicht zum Personal-Gerät, die Wertung (4,82) ist schwach.
- Methode: SKILL.md Query Contract „Verify … fit … **Retry once** with a narrower rewrite or explicit domain". Einmalige engere Suche zum gewählten Stil: `"minimal swiss functional" --domain typography` → **Minimal Swiss: Inter / Inter** (typography.csv Z. 6, 13,29 — eindeutiger Treffer, „Dashboards, admin panels, enterprise apps").
- Beide Wege enden bei **Inter** als UI-Schrift → **Inter für Personal und Inhaber**; Playfair und JetBrains Mono entfallen (Tabellenziffern über `font-variant-numeric: tabular-nums` statt Mono-Schrift).
- Inhaber: Generator-Wahl Plus Jakarta Sans **nicht übernommen** (Begründung in `pages/inhaber.md`: `consistency` Prio 4, eine Schriftdatei, Quelle nennt sie „Modern alternative to Inter").
- Website: Restaurant Menu (Playfair Display SC / Karla) **übernommen**.
- Google-Fonts-Einbindung des Generators durch selbst gehostete `@font-face` ersetzt (externer Dienst = Unterauftragsverarbeiter, DSGVO).

### 4.4 Komponenten

Die vier festen Generator-Komponenten (Buttons, Cards, Inputs, Modals) sind im MASTER mit ihren Originalwerten gezeigt und nur dort geändert, wo pro-rules/quick-reference oder die festen Rahmenbedingungen es verlangen. Alle weiteren Annahme-Komponenten sind Ergänzungen; ihre Regeln sind aus ux-guidelines/quick-reference (Regel-IDs im Text) und den FA-Fällen abgeleitet. Größen nach Nachbar-Skill `design-system` (`component-specs.md`: Button lg 48 px, Badge lg 28 px, Dialog default 512 → 500 px wie Generator).

## 5. Widersprüche und Lücken der Quelle — Auflösung

| Stelle | Widerspruch / Lücke | Auflösung nach Regel |
|---|---|---|
| MASTER-Format | kein Dunkel-Abschnitt; Ableitung nur hell→dunkel | Dunkel-Palette ergänzt, hell aus Inventory gespiegelt (pro-rules „Both themes are tested") |
| `.btn-primary` | Padding 12/24 ≈ 44 px; Nachbar-Skill default 40 px | 48 px Minimum, 56 px Hauptaktion (`touch-target-size` 48 dp; Kiosk ≥ 56 px) |
| `.btn-primary:hover` | `translateY(-1px)` + opacity | Druck-Fläche statt Bewegung (pro-rules „Stable Interaction States"); Hover nur mit Maus |
| `.input` | Rand `#E2E8F0` (≈ 1,2:1) | `--color-border-strong` `#64748B` (≥ 3,47:1; pro-rules „Border and divider visibility") |
| `.input:focus` | `box-shadow` Primary mit 20 % Alpha | 3-px-Fokusring `--color-ring` (`focus-states`, `focus-appearance` 3:1) |
| `.card` | Hintergrund = Background-Farbe; `cursor: pointer` pauschal; Hover-Lift | Card-Rolle; Zeiger nur auf antippbaren Karten; kein Lift |
| `.modal` | `background: white`; `backdrop-filter: blur(4px)` | Token (sonst kein Dunkelthema); kein Blur (Flat/Minimal, `blur-purpose`, günstige Geräte); Scrim gemessen |
| Radien 8/12/16 px | Stil sagt 0 px (Minimalism) bzw. 0–4 px (Flat) | 2/4 px (`effects-match-style`) |
| Schatten-Tabelle | Stil sagt `--shadow: none` | Tabelle bleibt (Format), Nutzung nur für Ebenen (`effects-match-style`) |
| Icons | MASTER: Heroicons/Lucide; Daten: Phosphor | Phosphor (icons.csv ist die kuratierte Datenquelle, 105 Einträge mit Semantik) |
| Kiosk-Palette | Accent = Destructive | Accent = Markenton (s. 4.1) |
| Restaurant-Palette | Primary = Destructive `#DC2626`; Primary als Text auf Background 4,41:1 | Destructive `#991B1B`; Primary-Text → Foreground (Generator-Regel `_button_outline_text_color`) |
| Kiosk-Regel `auto-rotate-content` | widerspricht `auto-rotation-controls` und Arbeitsoberfläche | nicht übernommen (s. 6) |
| Kiosk „No scroll" | Speisekarte braucht Scrollen | Hauptaktion nie hinter Scroll (feste Aktionsleiste), Listen dürfen scrollen |
| Executive Dashboard | „Mobile-Friendly: not-recommended", Inhaber nutzt Handy | Executive-Regel „Mobile simplified" + `mobile-first`: ein Spaltenstapel mit 4–6 KPIs |
| Vibrant-Checkliste | „Animated patterns active", „Scroll-snap enabled" | nicht übernommen (`excessive-motion`, `reduced-motion`, `scroll-behavior`) |
| Funnel-Farbstrategie | Schritt Rot/Orange/Grün | Nummer + Text statt Farbbedeutung (`color-not-only`) |
| pro-rules Geltung | „scoped to native/mobile app UI"; für Web quick-reference | Personal-PWA = App-UI am Handy → pro-rules; Website → quick-reference zusätzlich (pruefverfahren.md) |

## 6. Bewusst nicht übernommen

- **Auto-rotierende Inhalte** (Kiosk `must_have`) — für eine Arbeitsoberfläche schädlich; die eigene Regel `auto-rotation-controls` würde ohnehin Pause/Stopp verlangen.
- **`--motion`- und `--density`-Regler** — nicht gesetzt: `--motion` hängt eine **GSAP**-Vorlage an (neue Abhängigkeit); Bewegung ist über eigene CSS-Tokens mit den Zeitwerten der Quelle (motion.csv „Subtle", pro-rules 80–150 ms, Inventory 150 ms) geregelt. Dichte bleibt Standard; „hoch" nur im Inhaber-Bereich mit Maus.
- **Glassmorphism** (SaaS-Standard ohne „accessible"), **Dark Mode (OLED)** als eigener Stil (zweiter Kiosk-Stil; „Do Not Use For: high-brightness outdoor"), **Neon-Grundfarben** der Vibrant-Stilzeile.
- **Playfair Display und JetBrains Mono** im Personal-Bereich, **Plus Jakarta Sans** im Inhaber-Bereich (s. 4.3).
- **Google Fonts / CDN**, **Heroicons/Lucide**, `@phosphor-icons/react` als Paket.
- **Landing-Muster** für App-Oberflächen (Immersive Experience, Hero + Features + CTA) — nur ihr Kern „ein Zweck, Hauptaktion am Ende, Abbruch jederzeit".
- **Scale-Feedback 0,95–1,05** (`scale-feedback`) — pro-rules „Stable Interaction States" und Kiosk „no flashy motion" haben Vorrang.

## 7. Offene Fragen

> **Frage an Sirat:** Offline-Verhalten der Annahme bei einer **neuen** Bestellung — (a) anlegen und in der Warteschlange senden, sobald online, oder (b) „Auf Papier aufnehmen" ohne Anlegen? Beide Varianten sind in `pages/annahme.md` beschrieben (FA-14 lässt das für K10 offen).
