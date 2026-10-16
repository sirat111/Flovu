# Design System Master File

> **LOGIC:** When building a specific page, first check `pages/[page-name].md`.
> If that file exists, its rules **override** this Master file.
> If not, strictly follow the rules below.

---

**Project:** fluvo
**Generated:** 2026-10-16 (von Hand nach der Generator-Logik von UI UX Pro Max 2.15.0 nachgebildet; Skripte nicht ausgeführt — Herleitung in [HERKUNFT.md](HERKUNFT.md))
**Category:** Digital Signage / Kiosk
**Design Dials:** Variance 2/10 (Centered / Minimal)

**Geltung:** Personal-Oberflächen am Handgerät — Annahme, Küche, Fahrer (Android, ca. 6", Chrome-PWA, ab 360 px Breite). Abweichungen: [pages/annahme.md](pages/annahme.md) (Bestellung von Hand aufnehmen), [pages/inhaber.md](pages/inhaber.md) (SaaS-Profil), [pages/website.md](pages/website.md) (Restaurant-Profil).

**Sprache der Oberfläche:** Deutsch. Beträge `12,50 €` (de-DE, Komma, Tausenderpunkt, Leerzeichen vor €). Zeiten `18:30`, Dauer `45 Min` / `1 Std 15 Min`.

> Lesehilfe: Abschnitte und Tabellen in der Reihenfolge von `format_master_md`. Was der Generator nicht ausgibt, aber `references/pro-rules.md` oder die festen fluvo-Rahmenbedingungen verlangen, steht in eigenen Abschnitten mit **(Ergänzung)** im Titel. Werte, die von einer CSV-Zeile abweichen, sind mit **[angepasst]** markiert; der Grund steht daneben.

---

## Global Rules

### Color Palette

Hell (Light). Markentöne aus colors.csv Z. 175 (Digital Signage / Kiosk), Flächen nach dem Muster von `_derive_dark_palette` umgekehrt aus der Schwester-Zeile Z. 103 (Inventory & Stock Management) — siehe HERKUNFT §4.

| Role | Hex | CSS Variable |
|------|-----|--------------|
| Primary | `#0F172A` | `--color-primary` |
| On Primary | `#FFFFFF` | `--color-on-primary` |
| Secondary | `#1E293B` | `--color-secondary` |
| On Secondary | `#FFFFFF` | `--color-on-secondary` |
| Accent/CTA | `#02A7A7` | `--color-accent` |
| On Accent/CTA | `#000000` | `--color-on-accent` |
| Background | `#F8FAFC` | `--color-background` |
| Foreground | `#0F172A` | `--color-foreground` |
| Card | `#FFFFFF` | `--color-card` |
| Card Foreground | `#0F172A` | `--color-card-foreground` |
| Muted | `#F2F3F4` | `--color-muted` |
| Muted Foreground | `#475569` | `--color-muted-foreground` |
| Border | `#E6E8EA` | `--color-border` |
| Destructive | `#DC2626` | `--color-destructive` |
| On Destructive | `#FFFFFF` | `--color-on-destructive` |
| Ring | `#0F172A` | `--color-ring` |

**Color Notes:** High contrast dark + brand accent + large touch targets (colors.csv Z. 175). Der Platzhalter „brand accent" ist mit dem fluvo-Markenton **Petrol `#02A7A7`** belegt **[angepasst: Kiosk-Accent `#EF4444` war identisch mit Destructive]**. Petrol trägt nur die Hauptaktion (CTA) und „ausgewählt"; nie Status, nie Fehler. Als Füllfläche immer mit schwarzer Schrift (7,08:1); als Text/Symbol auf hellen Flächen nur in der dunkleren Stufe `--color-accent-text`.

### Color Palette — Dark (Ergänzung)

Der Generator schreibt nur eine Palette. pro-rules verlangt „Both themes are tested before delivery (not inferred from a single theme)" und die Kiosk-Regel `brightness-aware-palette` (must_have) verlangt beide. Dunkel ist hier die **native** Kiosk-Palette (colors.csv Z. 175).

| Role | Hex | CSS Variable |
|------|-----|--------------|
| Primary | `#E2E8F0` **[angepasst von `#0F172A`: 1,1:1 auf eigenem Hintergrund]** | `--color-primary` |
| On Primary | `#0F172A` **[angepasst von `#FFFFFF`]** | `--color-on-primary` |
| Secondary | `#1E293B` | `--color-secondary` |
| On Secondary | `#FFFFFF` | `--color-on-secondary` |
| Accent/CTA | `#02A7A7` **[angepasst von `#EF4444`, s. o.]** | `--color-accent` |
| On Accent/CTA | `#000000` | `--color-on-accent` |
| Background | `#020617` | `--color-background` |
| Foreground | `#F8FAFC` | `--color-foreground` |
| Card | `#0E1223` | `--color-card` |
| Card Foreground | `#F8FAFC` | `--color-card-foreground` |
| Muted | `#1A1E2F` | `--color-muted` |
| Muted Foreground | `#94A3B8` | `--color-muted-foreground` |
| Border | `#334155` | `--color-border` |
| Destructive | `#EF4444` | `--color-destructive` |
| On Destructive | `#000000` | `--color-on-destructive` |
| Ring | `#FFFFFF` | `--color-ring` |

Begründung Primary dunkel: Der Generator ersetzt selbst einen unlesbaren Primärton als Textfarbe durch den Vordergrund (`_button_outline_text_color`: „Primary for outline-button text when it is readable, else the foreground"). Hier wird das gleich im Token gelöst, damit Rahmen, Fokus-Rand und Outline-Knopf in beiden Themen dieselbe Rolle benutzen.

### Extended Semantic Tokens (Ergänzung)

Nötig für die festen Rahmenbedingungen (Zustandsfarben, Eingaberahmen ≥ 3:1, Petrol als Text). Aufbau nach dem Drei-Schichten-Gerüst des Nachbar-Skills `design-system` (primitiv → semantisch → Komponente); Komponenten benutzen nur semantische Tokens (quick-reference `color-semantic`).

| Token | Hell | Dunkel | Verwendung |
|---|---|---|---|
| `--color-border-strong` | `#64748B` | `#64748B` | Rahmen von Eingabefeldern, Stepper, Auswahlfeldern, Dialogkante dunkel (UI-Grafik ≥ 3:1). `--color-border` bleibt reine Trennlinie. |
| `--color-accent-text` | `#00777A` | `#2CC4C4` | Petrol als Text, Symbol, 2-px-Auswahlrahmen |
| `--color-accent-subtle` | `#E0F4F4` | `#06292C` | Hintergrund „ausgewählt" (nur mit Rahmen + Haken) |
| `--color-accent-pressed` | `#028F8F` | `#028F8F` | Gedrückt-Zustand der CTA (Schrift schwarz, 5,32:1) |
| `--color-state-pressed` | `#E2E8F0` | `#1E293B` | Gedrückt-Fläche für neutrale Knöpfe/Kacheln |
| `--color-destructive-text` | `#B91C1C` | `#F87171` | Fehlertext, Fehler-Symbol, Fehlerrahmen am Feld |
| `--color-scrim` | `rgb(15 23 42 / 0.6)` | `rgb(0 0 0 / 0.7)` | Abdunklung hinter Dialog/Sheet (gemessen, s. Nachweis) |
| `--status-new-fg` / `-bg` | `#1D4ED8` / `#EFF6FF` | `#93C5FD` / `#172554` | Status **Neu** |
| `--status-waiting-fg` / `-bg` | `#92400E` / `#FFFBEB` | `#FCD34D` / `#422006` | Status **Wartet**, Hinweisband „Warnung", Offline-Band |
| `--status-rejected-fg` / `-bg` | `#B91C1C` / `#FEF2F2` | `#FCA5A5` / `#450A0A` | Status **Abgelehnt**, Hinweisband „Fehler", „vom Server abgelehnt" |
| `--status-cancelled-fg` / `-bg` | `#334155` / `#F1F5F9` | `#CBD5E1` / `#1E293B` | Status **Storniert** (abgeschlossen, keine Handlung nötig) |
| `--status-preorder-fg` / `-bg` | `#6D28D9` / `#F5F3FF` | `#C4B5FD` / `#2E1065` | Status **Vorbestellung** |
| `--status-success-fg` / `-bg` | `#047857` / `#ECFDF5` | `#6EE7B7` / `#022C22` | Bestätigung „angelegt", Liefergebiet „gefunden" |

Herkunft der Zustandsfarben: Inventory-Profil „status traffic-light (green/amber/red)" (products.csv Z. 103, colors-Fokus), Real-Time-Monitoring-Variablen `--live-indicator`/`--critical-color` (styles.csv Z. 32), Logistics „Tracking blue" für **Neu** (colors.csv Z. 50). Für **Vorbestellung** hat die Quelle keine eigene Farbe; Violett ist ergänzt, damit fünf Zustände unterscheidbar bleiben (Flat Design erlaubt 4–6 Volltöne, styles.csv Z. 13: Petrol, Blau, Amber, Rot, Violett, Grün). **Storniert** ist bewusst neutral: Rot (`--color-destructive`) bleibt der **Storno-Handlung** und echten Fehlern vorbehalten; ein abgeschlossener Storno verlangt keine Handlung. Petrol (Marke) und Rot (Fehler/Storno) fallen nie zusammen.

Jeder Zustand hat **Farbe + Text + Symbol** (siehe Statusmarke). Die Farbe allein trägt nie Bedeutung (quick-reference `color-not-only`).

### Contrast Proof (Ergänzung)

Formel: WCAG-2.x-Luminanz, dieselbe wie `_relative_luminance` in `design_system.py`; gerechnet mit eigenem Node-Skript, Werte **abgerundet** auf zwei Stellen. Paare: zuerst exakt der Prüfvertrag der Quelle (`validate_data.py`, `COLOR_CONTRAST_PAIRS` — die **ersten acht Zeilen** jeder Tabelle), dann die Paare, die pro-rules zusätzlich verlangt (Sekundärtext in beiden Modi, Rahmen, Zustände, Scrim gemessen). Ziel 4,5:1 für Text, 3:1 für Fokus, Rahmen und Zustandsgrafik. „– (Info)" = Füllfläche, die immer eine Beschriftung trägt und nie allein einen Zustand anzeigt (WCAG 1.4.11 greift dann nicht).

#### Hell

| Vordergrund | Hintergrund | Werte | Kontrast | Ziel | ok |
|---|---|---|---|---|---|
| on-primary | primary | `#FFFFFF` / `#0F172A` | 17,85:1 | 4,5:1 | ja |
| on-secondary | secondary | `#FFFFFF` / `#1E293B` | 14,62:1 | 4,5:1 | ja |
| on-accent | accent | `#000000` / `#02A7A7` | 7,08:1 | 4,5:1 | ja |
| foreground | background | `#0F172A` / `#F8FAFC` | 17,06:1 | 4,5:1 | ja |
| card-foreground | card | `#0F172A` / `#FFFFFF` | 17,85:1 | 4,5:1 | ja |
| muted-foreground | muted | `#475569` / `#F2F3F4` | 6,82:1 | 4,5:1 | ja |
| on-destructive | destructive | `#FFFFFF` / `#DC2626` | 4,82:1 | 4,5:1 | ja |
| ring | background | `#0F172A` / `#F8FAFC` | 17,06:1 | 3:1 | ja |
| ring | card | `#0F172A` / `#FFFFFF` | 17,85:1 | 3:1 | ja |
| muted-foreground | background | `#475569` / `#F8FAFC` | 7,24:1 | 4,5:1 | ja |
| muted-foreground | card | `#475569` / `#FFFFFF` | 7,57:1 | 4,5:1 | ja |
| foreground | muted | `#0F172A` / `#F2F3F4` | 16,06:1 | 4,5:1 | ja |
| primary | background | `#0F172A` / `#F8FAFC` | 17,06:1 | 4,5:1 | ja |
| primary | card | `#0F172A` / `#FFFFFF` | 17,85:1 | 4,5:1 | ja |
| border-strong | card | `#64748B` / `#FFFFFF` | 4,75:1 | 3:1 | ja |
| border-strong | background | `#64748B` / `#F8FAFC` | 4,54:1 | 3:1 | ja |
| border-strong | muted | `#64748B` / `#F2F3F4` | 4,28:1 | 3:1 | ja |
| accent-text | card | `#00777A` / `#FFFFFF` | 5,35:1 | 4,5:1 | ja |
| accent-text | background | `#00777A` / `#F8FAFC` | 5,12:1 | 4,5:1 | ja |
| accent-text | muted | `#00777A` / `#F2F3F4` | 4,82:1 | 4,5:1 | ja |
| accent-text | accent-subtle | `#00777A` / `#E0F4F4` | 4,69:1 | 4,5:1 | ja |
| foreground | accent-subtle | `#0F172A` / `#E0F4F4` | 15,65:1 | 4,5:1 | ja |
| accent | card | `#02A7A7` / `#FFFFFF` | 2,96:1 | – (Info) | – |
| accent | background | `#02A7A7` / `#F8FAFC` | 2,83:1 | – (Info) | – |
| destructive-text | card | `#B91C1C` / `#FFFFFF` | 6,47:1 | 4,5:1 | ja |
| destructive-text | background | `#B91C1C` / `#F8FAFC` | 6,18:1 | 4,5:1 | ja |
| destructive-text | rejected-bg | `#B91C1C` / `#FEF2F2` | 5,91:1 | 4,5:1 | ja |
| destructive | card | `#DC2626` / `#FFFFFF` | 4,82:1 | 3:1 | ja |
| new-fg | new-bg | `#1D4ED8` / `#EFF6FF` | 6,15:1 | 4,5:1 | ja |
| new-fg | card | `#1D4ED8` / `#FFFFFF` | 6,70:1 | 4,5:1 | ja |
| new-fg | background | `#1D4ED8` / `#F8FAFC` | 6,40:1 | 4,5:1 | ja |
| waiting-fg | waiting-bg | `#92400E` / `#FFFBEB` | 6,83:1 | 4,5:1 | ja |
| waiting-fg | card | `#92400E` / `#FFFFFF` | 7,09:1 | 4,5:1 | ja |
| waiting-fg | background | `#92400E` / `#F8FAFC` | 6,77:1 | 4,5:1 | ja |
| rejected-fg | rejected-bg | `#B91C1C` / `#FEF2F2` | 5,91:1 | 4,5:1 | ja |
| rejected-fg | card | `#B91C1C` / `#FFFFFF` | 6,47:1 | 4,5:1 | ja |
| rejected-fg | background | `#B91C1C` / `#F8FAFC` | 6,18:1 | 4,5:1 | ja |
| cancelled-fg | cancelled-bg | `#334155` / `#F1F5F9` | 9,45:1 | 4,5:1 | ja |
| cancelled-fg | card | `#334155` / `#FFFFFF` | 10,35:1 | 4,5:1 | ja |
| cancelled-fg | background | `#334155` / `#F8FAFC` | 9,89:1 | 4,5:1 | ja |
| preorder-fg | preorder-bg | `#6D28D9` / `#F5F3FF` | 6,47:1 | 4,5:1 | ja |
| preorder-fg | card | `#6D28D9` / `#FFFFFF` | 7,10:1 | 4,5:1 | ja |
| preorder-fg | background | `#6D28D9` / `#F8FAFC` | 6,79:1 | 4,5:1 | ja |
| success-fg | success-bg | `#047857` / `#ECFDF5` | 5,20:1 | 4,5:1 | ja |
| success-fg | card | `#047857` / `#FFFFFF` | 5,48:1 | 4,5:1 | ja |
| success-fg | background | `#047857` / `#F8FAFC` | 5,24:1 | 4,5:1 | ja |
| Dialog-Fläche | Scrim über Hintergrund | `#FFFFFF` / `#6C727E` | 4,83:1 | – (Info) | – |
| Dialog-Rand (border-strong) | Scrim über Hintergrund | `#64748B` / `#6C727E` | 1,01:1 | – (Info) | – |
| Dialogkante gesamt (max. Fläche/Rand) | Scrim über Hintergrund | `-` / `#6C727E` | 4,83:1 | 3:1 | ja |

#### Dunkel

| Vordergrund | Hintergrund | Werte | Kontrast | Ziel | ok |
|---|---|---|---|---|---|
| on-primary | primary | `#0F172A` / `#E2E8F0` | 14,48:1 | 4,5:1 | ja |
| on-secondary | secondary | `#FFFFFF` / `#1E293B` | 14,62:1 | 4,5:1 | ja |
| on-accent | accent | `#000000` / `#02A7A7` | 7,08:1 | 4,5:1 | ja |
| foreground | background | `#F8FAFC` / `#020617` | 19,28:1 | 4,5:1 | ja |
| card-foreground | card | `#F8FAFC` / `#0E1223` | 17,77:1 | 4,5:1 | ja |
| muted-foreground | muted | `#94A3B8` / `#1A1E2F` | 6,44:1 | 4,5:1 | ja |
| on-destructive | destructive | `#000000` / `#EF4444` | 5,58:1 | 4,5:1 | ja |
| ring | background | `#FFFFFF` / `#020617` | 20,17:1 | 3:1 | ja |
| ring | card | `#FFFFFF` / `#0E1223` | 18,59:1 | 3:1 | ja |
| muted-foreground | background | `#94A3B8` / `#020617` | 7,86:1 | 4,5:1 | ja |
| muted-foreground | card | `#94A3B8` / `#0E1223` | 7,25:1 | 4,5:1 | ja |
| foreground | muted | `#F8FAFC` / `#1A1E2F` | 15,79:1 | 4,5:1 | ja |
| primary | background | `#E2E8F0` / `#020617` | 16,36:1 | 4,5:1 | ja |
| primary | card | `#E2E8F0` / `#0E1223` | 15,08:1 | 4,5:1 | ja |
| border-strong | card | `#64748B` / `#0E1223` | 3,90:1 | 3:1 | ja |
| border-strong | background | `#64748B` / `#020617` | 4,23:1 | 3:1 | ja |
| border-strong | muted | `#64748B` / `#1A1E2F` | 3,47:1 | 3:1 | ja |
| accent-text | card | `#2CC4C4` / `#0E1223` | 8,67:1 | 4,5:1 | ja |
| accent-text | background | `#2CC4C4` / `#020617` | 9,41:1 | 4,5:1 | ja |
| accent-text | muted | `#2CC4C4` / `#1A1E2F` | 7,71:1 | 4,5:1 | ja |
| accent-text | accent-subtle | `#2CC4C4` / `#06292C` | 7,19:1 | 4,5:1 | ja |
| foreground | accent-subtle | `#F8FAFC` / `#06292C` | 14,74:1 | 4,5:1 | ja |
| accent | card | `#02A7A7` / `#0E1223` | 6,27:1 | – (Info) | – |
| accent | background | `#02A7A7` / `#020617` | 6,80:1 | – (Info) | – |
| destructive-text | card | `#F87171` / `#0E1223` | 6,72:1 | 4,5:1 | ja |
| destructive-text | background | `#F87171` / `#020617` | 7,29:1 | 4,5:1 | ja |
| destructive-text | rejected-bg | `#F87171` / `#450A0A` | 5,83:1 | 4,5:1 | ja |
| destructive | card | `#EF4444` / `#0E1223` | 4,94:1 | 3:1 | ja |
| new-fg | new-bg | `#93C5FD` / `#172554` | 8,14:1 | 4,5:1 | ja |
| new-fg | card | `#93C5FD` / `#0E1223` | 10,31:1 | 4,5:1 | ja |
| new-fg | background | `#93C5FD` / `#020617` | 11,18:1 | 4,5:1 | ja |
| waiting-fg | waiting-bg | `#FCD34D` / `#422006` | 10,10:1 | 4,5:1 | ja |
| waiting-fg | card | `#FCD34D` / `#0E1223` | 12,89:1 | 4,5:1 | ja |
| waiting-fg | background | `#FCD34D` / `#020617` | 13,99:1 | 4,5:1 | ja |
| rejected-fg | rejected-bg | `#FCA5A5` / `#450A0A` | 8,50:1 | 4,5:1 | ja |
| rejected-fg | card | `#FCA5A5` / `#0E1223` | 9,79:1 | 4,5:1 | ja |
| rejected-fg | background | `#FCA5A5` / `#020617` | 10,62:1 | 4,5:1 | ja |
| cancelled-fg | cancelled-bg | `#CBD5E1` / `#1E293B` | 9,85:1 | 4,5:1 | ja |
| cancelled-fg | card | `#CBD5E1` / `#0E1223` | 12,52:1 | 4,5:1 | ja |
| cancelled-fg | background | `#CBD5E1` / `#020617` | 13,58:1 | 4,5:1 | ja |
| preorder-fg | preorder-bg | `#C4B5FD` / `#2E1065` | 8,25:1 | 4,5:1 | ja |
| preorder-fg | card | `#C4B5FD` / `#0E1223` | 10,07:1 | 4,5:1 | ja |
| preorder-fg | background | `#C4B5FD` / `#020617` | 10,92:1 | 4,5:1 | ja |
| success-fg | success-bg | `#6EE7B7` / `#022C22` | 9,94:1 | 4,5:1 | ja |
| success-fg | card | `#6EE7B7` / `#0E1223` | 12,19:1 | 4,5:1 | ja |
| success-fg | background | `#6EE7B7` / `#020617` | 13,23:1 | 4,5:1 | ja |
| Dialog-Fläche | Scrim über Hintergrund | `#0E1223` / `#010207` | 1,11:1 | – (Info) | – |
| Dialog-Rand (border-strong) | Scrim über Hintergrund | `#64748B` / `#010207` | 4,35:1 | – (Info) | – |
| Dialogkante gesamt (max. Fläche/Rand) | Scrim über Hintergrund | `-` / `#010207` | 4,35:1 | 3:1 | ja |

**Ergebnis:** alle Pflichtpaare bestehen in hell und dunkel. Niedrigster Textwert: `--color-accent-text` auf `--color-accent-subtle` hell 4,69:1; niedrigste UI-Grafik: `--color-border-strong` auf Muted dunkel 3,47:1. Petrol als Füllfläche auf Hell (2,83–2,96:1) ist deshalb **nie** alleiniger Zustandsträger — „ausgewählt" zeigt immer zusätzlich 2-px-Rahmen in `--color-accent-text` und Haken.

Gedrückt-Zustände (gleiche Methode): `--color-on-accent` auf `--color-accent-pressed` 5,32:1 (beide Themen) · Foreground auf `--color-state-pressed` hell 14,48:1 (`#0F172A`/`#E2E8F0`), dunkel 13,98:1 (`#F8FAFC`/`#1E293B`). Deaktiviert (Deckkraft 0.45) ist nach WCAG 1.4.3 ausgenommen, bleibt aber über Text erkennbar.

### Theme Switching (Ergänzung)

- Hell und dunkel sind gleichwertig. Standard: folgt `prefers-color-scheme` des Geräts; im Geräte-Menü umschaltbar (Hell / Dunkel / System), Wahl wird je Gerät gespeichert. Kein automatischer Wechsel nach Uhrzeit (Kiosk: „brightness-aware" heißt hier: beide Paletten tragen in hellem Laden und am Abend).
- `<meta name="color-scheme" content="light dark">`, Tokens unter `:root` und `[data-theme="dark"]`; keine Hex-Werte in Komponenten.
- Dark Mode ist **kein** Invertieren: Flächen dunkel, Marken- und Zustandstöne heller/entsättigt (quick-reference `color-dark-mode`), jeder Wert oben einzeln gemessen.

### Typography

- **Heading Font:** Inter
- **Body Font:** Inter
- **Mood:** Large + Immediate typography (ui-reasoning.csv Z. 175) · minimal, clean, swiss, functional, neutral, professional (typography.csv Z. 6 „Minimal Swiss")
- **Google Fonts:** [Inter + Inter](https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap) — nur als Quellenangabe. **Nicht** zur Laufzeit laden (externer Dienst, DSGVO); Inter ist OFL 1.1 und wird selbst gehostet.

**CSS Import:** (ersetzt den Google-Fonts-`@import` des Generators)
```css
@font-face {
  font-family: "Inter";
  src: url("/fonts/InterVariable.woff2") format("woff2");
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;                 /* quick-reference font-loading */
  unicode-range: U+0000-00FF, U+0100-017F, U+2000-206F, U+20AC; /* Latin, Latin Ext., Satzzeichen, € */
}
:root { --font-sans: "Inter", system-ui, "Roboto", sans-serif; }
```

Nur diese eine Datei wird vorgeladen (quick-reference `font-preload`). Kursiv wird nicht gebraucht.

**Schriftgrößen (Ergänzung, Skala aus quick-reference `font-scale` „12 14 16 18 24 32", ergänzt um 20 und 28 für das Handgerät):**

| Token | Größe / Zeilenhöhe | Gewicht | Verwendung |
|---|---|---|---|
| `--text-xs` | 12 / 16 px | 500 | Nur Zusatz-Labels (Artikelnummer, Zeitstempel). Nie Fließtext, nie unter 12 px. |
| `--text-sm` | 14 / 20 px | 400–500 | Hilfetext, Feld-Label, Statusmarke |
| `--text-base` | 16 / 24 px | 400 | Fließtext, Eingabefelder (mind. 16 px, `readable-font-size`) |
| `--text-md` | 18 / 26 px | 600 | Artikelname, Knopfbeschriftung groß, Preise in Listen |
| `--text-lg` | 20 / 28 px | 600 | Abschnittstitel |
| `--text-xl` | 24 / 30 px | 700 | Bildschirmtitel, Summe |
| `--text-2xl` | 32 / 38 px | 700 | Einzelwerte groß (Kiosk „Large + Immediate"), z. B. Zeitknöpfe Küche |

- Fließtext Zeilenhöhe 1.5 (`line-height`), Überschriften 1.2–1.25; Gewichte 400 / 500 / 600 / 700 (`weight-hierarchy`); Laufweite Standard (`letter-spacing`).
- **Alle Beträge, Mengen, Zeiten und Artikelnummern:** `font-variant-numeric: tabular-nums;` (`number-tabular`).
- Systemschriftgröße wird respektiert: Größen in `rem`, Layout bricht bei 200 % nicht (`dynamic-type`); Umbrechen vor Abschneiden (`truncation-strategy`).

### Spacing Variables

| Token | Value | Usage |
|-------|-------|-------|
| `--space-xs` | `4px` / `0.25rem` | Tight gaps |
| `--space-sm` | `8px` / `0.5rem` | Icon gaps, inline spacing · **Mindestabstand zwischen Tippzielen** |
| `--space-md` | `16px` / `1rem` | Standard padding · Seitenrand am Handgerät |
| `--space-lg` | `24px` / `1.5rem` | Section padding |
| `--space-xl` | `32px` / `2rem` | Large gaps |
| `--space-2xl` | `48px` / `3rem` | Section margins |
| `--space-3xl` | `64px` / `4rem` | Hero padding (am Handgerät ungenutzt) |

Kein `--density`-Regler gesetzt → Standardskala des Generators. 4/8-Raster überall (pro-rules „8dp spacing rhythm").

**Touch (Ergänzung):**

| Token | Wert | Quelle |
|---|---|---|
| `--touch-min` | `48px` | Android 48 dp (quick-reference `touch-target-size`), feste Rahmenbedingung |
| `--touch-kiosk` | `56px` | Kiosk-Profil „Touch targets ≥56px" (products.csv Z. 175) — für Hauptaktion, Mengen-Stepper, Zeitknöpfe, Artikel-Kacheln |
| `--touch-gap` | `8px` | `touch-spacing` |
| `--safe-bottom` | `env(safe-area-inset-bottom)` | `safe-area-awareness` |

### Shadow Depths

| Level | Value | Usage |
|-------|-------|-------|
| `--shadow-sm` | `0 1px 2px rgba(0,0,0,0.05)` | Subtle lift |
| `--shadow-md` | `0 4px 6px rgba(0,0,0,0.1)` | Cards, buttons |
| `--shadow-lg` | `0 10px 15px rgba(0,0,0,0.1)` | Modals, dropdowns |
| `--shadow-xl` | `0 20px 25px rgba(0,0,0,0.15)` | Hero images, featured cards |

**Verwendung [angepasst]:** Die Tabelle ist fester Teil des Generator-Formats; der gewählte Stil sagt aber `--shadow: none` (Minimalism, styles.csv Z. 2), Flat Design „No gradients/shadows" (Z. 13) und das Inventory-Profil „No shadows" (ui-reasoning Z. 103). Nach `effects-match-style` gilt der Stil: Karten und Knöpfe **ohne Schatten**, getrennt durch `--color-border`. Einzig Dialog/Bottom-Sheet und Ausklapplisten dürfen `--shadow-lg` tragen (Ebene, nicht Deko). Im dunklen Thema ist ein Schatten unsichtbar → dort trägt `--color-border-strong` die Kante.

### Radius, Icons, Motion, Layers, Breakpoints (Ergänzung)

| Token | Wert | Begründung |
|---|---|---|
| `--radius-sm` | `2px` | Statusmarke, Auswahlrahmen — Flat `--border-radius: 2px` |
| `--radius-md` | `4px` | Knöpfe, Felder, Karten, Dialog — Flat „0-4px"; der Generator-Standard 8/12/16 px weicht dem Stil (`effects-match-style`) |
| `--icon-sm` / `--icon-md` / `--icon-lg` | `16px` / `20px` / `24px` | pro-rules „icon sizes as tokens"; 20 px im Text (icons.csv `size={20}`), 24 px in Bedienelementen |
| Icon-Familie | Phosphor, Gewicht **regular** (Outline), Strich 16/256 ≈ 1,5 px bei 24 px | icons.csv (105 Einträge, Phosphor 2.1.1, MIT). Als **Inline-SVG** eingebettet, kein Paket zur Laufzeit. Gefüllt nur für „ausgewählt"-Haken, nie gemischt auf einer Ebene. |
| `--duration-press` | `100ms` | Druck-Rückmeldung 80–150 ms (pro-rules „Tap feedback") |
| `--duration-base` | `150ms` | Farbwechsel, Zustandswechsel — Inventory „Fast 150ms transitions" |
| `--duration-enter` | `250ms` | Sheet/Dialog erscheint (Minimalism 200–250 ms) |
| `--duration-exit` | `160ms` | ca. 65 % von enter (`exit-faster-than-enter`) |
| `--ease-out` / `--ease-in` | `cubic-bezier(0.2, 0, 0, 1)` / `cubic-bezier(0.3, 0, 1, 1)` | Ankommen abbremsen, Gehen beschleunigen (`easing`) |
| z-index | `0` Inhalt · `10` Sticky-Kopf · `20` Aktionsleiste · `40` Hinweisband/Offline · `100` Sheet/Dialog · `1000` Toast | `z-index-management` |
| Breakpoints | `360` (Minimum fluvo) · `375` · `768` · `1024` · `1440` | `breakpoint-consistency`; ab 768 zweispaltig (Karte | Warenkorb), ab 1024 Seitenleiste |

Bei `prefers-reduced-motion: reduce` entfallen alle Bewegungen (Dauer → Überblendung ≤ 100 ms oder sofortiger Endzustand); nie 0-ms-Sprünge mitten in einer Eingabe (Additional Forbidden Patterns).

---

## Component Specs

Gemeinsame Regeln: `cursor: pointer` auf allem Antippbaren; `touch-action: manipulation`; Druck-Rückmeldung über Farbe/Fläche, **nie** über Verschieben oder Skalieren der Grenzen (pro-rules „Stable Interaction States"); Fokus sichtbar: `outline: 3px solid var(--color-ring); outline-offset: 2px;` (Accessible & Ethical „Clear focus rings (3-4px)", styles.csv Z. 9). Hover-Regeln des Generators gelten nur mit Maus (`@media (hover: hover)`).

### Buttons

```css
/* Primary Button — eine Hauptaktion je Ansicht (primary-action) */
.btn-primary {
  background: var(--color-accent);        /* #02A7A7 */
  color: var(--color-on-accent);          /* #000000, 7.08:1 */
  min-height: var(--touch-kiosk);         /* 56px  [angepasst: Generator 12px 24px ≈ 44px] */
  padding: 12px 24px;
  border-radius: var(--radius-md);        /* 4px   [angepasst: 8px] */
  font-size: var(--text-md);              /* 18px */
  font-weight: 600;
  transition: background-color var(--duration-base) var(--ease-out);
  cursor: pointer;
  touch-action: manipulation;
}

.btn-primary:active { background: var(--color-accent-pressed); }   /* statt :hover opacity + translateY */
@media (hover: hover) { .btn-primary:hover { background: var(--color-accent-pressed); } }

/* Secondary Button */
.btn-secondary {
  background: transparent;
  color: var(--color-primary);            /* hell #0F172A 17.06:1, dunkel #E2E8F0 16.36:1 */
  border: 2px solid var(--color-primary);
  min-height: var(--touch-min);           /* 48px */
  padding: 10px 22px;                     /* 2px Rand eingerechnet */
  border-radius: var(--radius-md);
  font-weight: 600;
  transition: background-color var(--duration-base) var(--ease-out);
  cursor: pointer;
}
.btn-secondary:active { background: var(--color-state-pressed); }

/* Ergänzung: Destructive (Storno, Entfernen) und Ghost (untergeordnet) */
.btn-destructive { background: var(--color-destructive); color: var(--color-on-destructive); min-height: var(--touch-min); }
.btn-ghost       { background: transparent; color: var(--color-foreground); min-height: var(--touch-min); text-decoration: underline; }
.btn-icon        { inline-size: var(--touch-min); block-size: var(--touch-min); } /* sichtbares Icon 24px, Trefferfläche 48px */
```

| Zustand | Darstellung | Verhalten / ARIA |
|---|---|---|
| Standard | wie oben | `<button type="button">`, sichtbarer Text; Icon daneben `aria-hidden="true"` |
| Gedrückt | Fläche `--color-accent-pressed` bzw. `--color-state-pressed` in ≤ 100 ms | keine Größenänderung |
| Fokus | 3-px-Ring `--color-ring`, 2 px Abstand | Reihenfolge = Lesereihenfolge |
| Deaktiviert | Deckkraft 0.45, `cursor: not-allowed` | natives `disabled`; **nur** wenn der Grund daneben sichtbar steht. Für „Bestellung anlegen" stattdessen aktiv lassen und fehlende Angaben anzeigen (siehe Aktionsleiste). |
| Lädt | Spinner (Phosphor `circle-notch`, dreht nur ohne reduced-motion) + Text „Wird angelegt …", Breite bleibt | `aria-busy="true"`, gegen Doppeltippen gesperrt (`loading-buttons`) |
| Icon-Knopf | 24-px-Symbol, 48-px-Fläche | `aria-label` Pflicht (`aria-labels`); Umschalter mit `aria-pressed` |

Größen: **lg 56 px** (Hauptaktion, Aktionsleiste, Bestellart), **md 48 px** (Standard), kein sm am Handgerät (Nachbar-Skill `design-system`: default 40 px unterschreitet 48 dp → nicht verwendet). Gefährliche Aktionen räumlich getrennt von der Hauptaktion (`destructive-emphasis`).

### Cards

```css
.card {
  background: var(--color-card);          /* [angepasst: Generator setzt Background-Farbe; Card-Rolle ist dafür da] */
  color: var(--color-card-foreground);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);        /* 4px  [angepasst: 12px] */
  padding: var(--space-md);               /* 16px [angepasst: 24px — 360-px-Breite] */
  box-shadow: none;                       /* [angepasst: shadow-md — Stil „no shadow"] */
}
.card[role="button"], a.card { cursor: pointer; transition: background-color var(--duration-base) var(--ease-out); }
.card[role="button"]:active, a.card:active { background: var(--color-state-pressed); }
/* kein :hover translateY(-2px) — Layout bleibt ruhig */
```

Nur antippbare Karten bekommen `cursor: pointer` (Generator setzt es pauschal — auf reinen Informationskarten wäre das ein falsches Signal).

### Inputs

```css
.input {
  min-height: var(--touch-min);           /* 48px */
  padding: 12px 16px;
  background: var(--color-card);
  color: var(--color-card-foreground);
  border: 1px solid var(--color-border-strong); /* [angepasst: #E2E8F0 = 1.2:1, unter 3:1] */
  border-radius: var(--radius-md);
  font-size: 16px;
  transition: border-color var(--duration-base) var(--ease-out);
}
.input:focus-visible {
  border-color: var(--color-primary);
  outline: 3px solid var(--color-ring);   /* [angepasst: box-shadow Primary+20 % Alpha erreicht keine 3:1] */
  outline-offset: 2px;
}
.input[aria-invalid="true"] { border: 2px solid var(--color-destructive-text); }
```

| Teil | Regel |
|---|---|
| Label | immer sichtbar **über** dem Feld, 14 px/500, `<label for>` (`input-labels`, `form-labels`); nie nur Platzhalter |
| Pflicht | Wort „Pflicht" hinter dem Label (nicht nur Sternchen) + `aria-required="true"` |
| Hilfetext | unter dem Feld, 14 px Muted Foreground, `aria-describedby` |
| Fehler | unter dem Feld, Symbol `warning-circle` + Ursache + Lösung („Hausnummer fehlt — bitte ergänzen"), `--color-destructive-text`, `aria-describedby` + `aria-invalid`; geprüft beim Verlassen, nicht je Tastendruck (`inline-validation`, `error-clarity`) |
| Tastatur | passender `type`/`inputmode`: Rufnummer `type="tel"`, PLZ `inputmode="numeric"`, Liefergebühr `inputmode="decimal"`, `autocomplete` wo sinnvoll (`input-type-keyboard`, `autofill-support`) |
| Nur lesen | Fläche Muted, kein Rahmen, Text Foreground — sichtbar anders als deaktiviert (`read-only-distinction`) |
| Deaktiviert | Deckkraft 0.45 + `disabled` |

### Modals

```css
.modal-overlay {
  background: var(--color-scrim);         /* gemessen: Dialogkante hell 4.83:1, dunkel 4.35:1 (über Rand) */
  /* [angepasst: kein backdrop-filter blur(4px) — Stil Flat/Minimal, günstige Android-Geräte; Scrim reicht nachweislich] */
}

.modal {
  background: var(--color-card);          /* [angepasst: „white" → Token, sonst kein Dunkelthema] */
  color: var(--color-card-foreground);
  border: 1px solid var(--color-border-strong); /* trägt die Kante im dunklen Thema */
  border-radius: var(--radius-md);        /* 4px  [angepasst: 16px] */
  padding: var(--space-lg);               /* 24px [angepasst: 32px] */
  box-shadow: var(--shadow-lg);           /* [angepasst: shadow-xl] */
  max-width: 500px;
  width: calc(100% - 32px);               /* [angepasst: 90 % → fester 16-px-Rand] */
}
@media (max-width: 767px) {               /* Bottom-Sheet am Handgerät */
  .modal--sheet { width: 100%; max-height: 90dvh; border-radius: var(--radius-md) var(--radius-md) 0 0;
                  padding-bottom: calc(var(--space-lg) + var(--safe-bottom)); }
}
```

Details zum Dialog unten unter „Dialog".

### Weitere Komponenten (Ergänzung)

Der Generator liefert nur Buttons, Cards, Inputs, Modals. Die Annahme braucht mehr; die folgenden sind für **alle** Personal-Oberflächen gleich. Annahme-eigene Bausteine (Artikel-Kachel, Artikel-Auswahl, Warenkorbzeile, Summenblock, Adressfeld mit Liefergebiet, Bestellart, Zeitwahl) stehen in [pages/annahme.md](pages/annahme.md).

#### Suche (inkl. Nummernsuche)

- **Aufbau:** Feld 48 px, Symbol `magnifying-glass` links (`aria-hidden`), Label „Artikel suchen" (sichtbar oder `aria-label` am `role="search"`-Bereich), Löschen-Knopf `x` (48 px, `aria-label="Suche leeren"`), rechts Umschalter **„123"** (48 px, `aria-pressed`) für die Zifferntastatur (`inputmode="numeric"` ↔ `inputmode="search"`). Feld `type="search"`, `enterkeyhint="search"`, `autocomplete="off"`.
- **Treffer-Logik (Anzeige, vom Server oder aus der zuletzt geladenen Karte):** Eingabe nur aus Ziffern + optional Buchstabe → **Nummernsuche**: zuerst exakte Nummer, dann gleiche Nummer mit Buchstaben-Zusatz in Reihenfolge („23" → **23**, 23a, 23b), danach Nummern, die mit der Eingabe beginnen (230, 231). Sonst Namenssuche (enthält, ohne Groß-/Kleinschreibung, „ä=ae"). Die Nummer steht in jeder Kachel vorn, 12 px tabellarisch.
- **Verhalten:** Ergebnisse ab dem ersten Zeichen, entprellt 150 ms (`debounce-throttle`), keine Eingabeverzögerung; Treffer ersetzen die Kategorie-Ansicht; Leeren stellt Kategorie und Scrollposition wieder her (`state-preservation`).
- **Zustände:** leer (Kategorien sichtbar) · tippt (Treffer) · **kein Treffer**: „Kein Artikel zu „237". Nummer prüfen oder Namen eingeben." + Knopf „Suche leeren" (`No Results`, ux-guidelines Z. 91) · offline: sucht in der zuletzt geladenen Karte, Hinweis „Karte vom 18:02" · Fehler (Karte nie geladen): Hinweisband Fehler mit „Erneut laden".
- **Barrierefreiheit:** Trefferzahl als ganze Phrase in einer `role="status"`-Region: „3 Treffer für 23" — ohne Fokus zu verschieben (`contextual-live-badge-updates`); Treffer als Liste mit Überschrift; Pfeil-/Tab-Reihenfolge = Anzeigereihenfolge.

#### Hinweisband

- **Aufbau:** volle Breite unter dem Kopf, 1 px Rand oben/unten in der Zustandsfarbe, Fläche `-bg`, Text + Symbol in `-fg`, Mindesthöhe 48 px, Text links, optional **eine** Aktion rechts (48-px-Knopf, z. B. „Zurücksetzen", „Erneut versuchen", „Trotzdem anlegen").
- **Arten:** Info (`--status-new-*`, Symbol `info`) · Warnung (`--status-waiting-*`, `warning`) · Fehler / vom Server abgelehnt (`--status-rejected-*`, `warning-circle`) · Erfolg (`--status-success-*`, `check-circle`) · **Offline** (`--status-waiting-*`, `wifi-slash`).
- **Offline-Band (dauerhaft):** solange offline immer sichtbar, nicht wegwischbar, oberhalb des Inhalts (z 40): „**Offline** · 3 Aktionen warten" — Zahl aus der Aktions-Warteschlange; bei 0: „**Offline** · Laufende Bestellungen bleiben sichtbar". Kommt das Netz zurück: „Wieder online · 3 Aktionen gesendet" (Erfolg, 4 s, dann weg). Fehlgeschlagene Aktion nach dem Nachspielen → Fehlerband bleibt, bis bestätigt.
- **Barrierefreiheit:** Info/Erfolg/Offline `role="status"` (höflich), Fehler/Abgelehnt `role="alert"`; kein Fokusraub außer bei abgelehntem Absenden (dann Fokus auf das Band als Fehlerzusammenfassung, `focus-management`). Das Band verdeckt nie das fokussierte Feld (`scroll-padding-top` = Bandhöhe, `focus-not-obscured`).

#### Statusmarke

| Status | Text | Symbol (Phosphor) | Tokens |
|---|---|---|---|
| Neu | „Neu" | `bell-ringing` | `--status-new-fg/-bg` |
| Wartet | „Wartet" (ggf. „Wartet · 4 Min") | `hourglass` | `--status-waiting-fg/-bg` |
| Abgelehnt | „Abgelehnt" | `warning-circle` | `--status-rejected-fg/-bg` |
| Storniert | „Storniert" | `x-circle` | `--status-cancelled-fg/-bg` |
| Vorbestellung | „Vorbestellung 18:30" | `calendar` | `--status-preorder-fg/-bg` |

- Höhe 28 px (Badge lg, Nachbar-Skill `design-system`), Schrift 14 px/600, Symbol 16 px links, Abstand 4 px, Radius 2 px, 1-px-Rand in `-fg`. Nicht antippbar (wenn doch: in einen 48-px-Knopf legen).
- Text immer ausgeschrieben, nie abgeschnitten (`compact-label-overflow`); bricht lieber um.
- `aria-hidden` am Symbol; Statuswechsel einer sichtbaren Bestellung wird als Phrase angesagt („Bestellung 1042: storniert"), `role="status"`.

#### Dialog

- **Wann:** nur für Rückfragen mit Folgen (Ausnahme anlegen, Storno, Abbruch mit ungespeicherter Bestellung — `confirmation-dialogs`, `sheet-dismiss-confirm`); nie für Navigation (`modal-vs-navigation`). Rückgängig per Toast ist vorzuziehen, wo es geht (`undo-support`): Warenkorbzeile entfernen = Toast „Entfernt · Rückgängig", kein Dialog.
- **Aufbau:** Titel als Frage („Trotzdem als Lieferung anlegen?"), ein Satz Folge („Die Ausnahme wird mit deinem Namen protokolliert."), Knöpfe untereinander am Handgerät: Hauptaktion oben (56 px), „Abbrechen" darunter (48 px, sekundär); destruktive Hauptaktion in `.btn-destructive`.
- **Verhalten:** erscheint aus dem Auslöser (Sheet von unten, 250 ms, `modal-motion`), Fokus auf den Titel, Fokusfalle, Zurück-Taste/Esc = Abbrechen, Fokus kehrt zum Auslöser zurück (`escape-routes`). Während das Absenden läuft, bleibt der Dialog offen mit Lade-Knopf.
- **ARIA:** `role="dialog"` bzw. `role="alertdialog"` für destruktiv, `aria-modal="true"`, `aria-labelledby` (Titel), `aria-describedby` (Folge-Satz).

#### Aktionsleiste unten

- **Aufbau:** fest am unteren Rand (z 20), Fläche Card, 1-px-Rand oben, Innenabstand 8/16 px + `--safe-bottom`. Links Summe (24 px/700, tabellarisch; „ca." offline), darunter 14-px-Zeile mit Kurzinfo („3 Artikel · Lieferung"). Rechts **eine** Hauptaktion 56 px („Bestellung anlegen").
- **Fehlende Angaben:** Knopf bleibt bedienbar. Fehlen Pflichtangaben, zeigt die Leiste statt der Summe „Noch 2 Angaben fehlen"; Tippen auf die Hauptaktion springt zur ersten fehlenden Angabe und setzt den Fokus dorthin (`focus-management`). Ein ausgegrauter Knopf ohne Grund ist verboten.
- **Zustände:** bereit · lädt („Wird angelegt …", gesperrt) · angelegt (Erfolg-Band „Bestellung 1042 angelegt · Bon druckt", Leiste leert sich für die nächste Bestellung) · vom Server abgelehnt (Fehlerband oben mit Grund, Warenkorb bleibt unverändert, Fokus auf das Band) · offline (siehe Offline-Band, Text „Wird gesendet, sobald online" — siehe Frage in pages/annahme.md).
- **Abstand:** Seiteninhalt bekommt `padding-bottom` = Leistenhöhe, `scroll-padding-bottom` ebenso — nichts verschwindet hinter der Leiste, Fokus wird nie verdeckt (`fixed-element-offset`, `focus-not-obscured`).

#### Toast

- Unten über der Aktionsleiste, 3–5 s (Rückgängig-Toasts 5 s), `role="status"`, stiehlt keinen Fokus (`toast-dismiss`, `toast-accessibility`); eine Aktion („Rückgängig", 48 px). Nie für Fehler, die eine Handlung verlangen — dafür Hinweisband.

### Screen States (Ergänzung)

Jeder Bildschirm hat alle fünf Zustände, in hell und dunkel.

| Zustand | Darstellung | Beispieltext |
|---|---|---|
| Leer | Symbol 24 px + ein Satz + eine Aktion, mittig im Inhaltsbereich (`empty-states`) | „Noch keine Artikel. Tippe auf einen Artikel oder suche nach Nummer." |
| Laden | < 300 ms nichts zeigen; danach Skelett in Form des Inhalts (Muted-Flächen, ruhiges Pulsieren 1,4 s, ohne reduced-motion statisch) (`progressive-loading`, motion.csv „Loading / Skeleton" Subtle) | — |
| Offline | Offline-Band dauerhaft; Inhalte aus dem Gerät bleiben bedienbar; Beträge mit „ca."; Server-Prüfungen zeigen „offline nicht prüfbar" | „Offline · 3 Aktionen warten" |
| Vom Server abgelehnt | Fehlerband mit Grund in Alltagssprache + Ausweg; betroffenes Element zusätzlich am Ort markiert; nichts wird still verworfen | „Nicht angelegt: Pizza Funghi ist seit 18:40 momentan aus. Artikel ersetzen oder entfernen." |
| Fehler | Fehlerband mit Ursache + „Erneut versuchen" (`error-recovery`, `timeout-feedback`); Eingaben bleiben erhalten | „Keine Antwort vom Server. Eingaben sind gespeichert. Erneut versuchen" |

Beträge kommen immer vom Server. Offline sichtbare Beträge sind die zuletzt vom Server gelieferten Einzelpreise, ihre Summe wird **nur** mit „ca." gezeigt und beim Senden vom Server festgelegt.

---

## Style Guidelines

**Style:** Minimalism & Swiss Style (styles.csv Z. 2) — mit den Regeln von **Flat Design** (Z. 13), dem ersten Stil der Kiosk-Priorität

**Keywords:** Clean, simple, spacious, functional, white space, high contrast, geometric, sans-serif, grid-based, essential

**Best For:** Enterprise apps, dashboards, documentation sites, SaaS platforms, professional tools

**Key Effects:** Subtle hover (200-250ms), smooth transitions, sharp shadows if any, clear type hierarchy, fast loading

Umsetzung für fluvo (Implementation Checklist der Stilzeilen, auf das Handgerät übertragen):

- ☐ Raster: 4-Spalten-Raster am Handgerät, 8 Spalten ab 768, 12 ab 1024 (Minimalism „12-16 columns" gilt ab Desktop)
- ☐ Typohierarchie klar (Größe + Gewicht, nicht Farbe — `visual-hierarchy`)
- ☐ Keine unnötige Deko, keine Verläufe, keine Schatten außer Ebene (Flat „No shadows/gradients")
- ☐ Kontrast gegen das Projektziel gemessen (WCAG 2.2 AA, s. Nachweis)
- ☐ Ein Akzent: Petrol (`--accent-color: single primary only`)
- ☐ Volltöne, max. 6 (Flat `--color-palette: 4-6 solid`)
- ☐ Symbole einfache SVG (Flat `--icons: simplified SVG`)
- ☐ Übergänge 150–250 ms, nur Farbe/Deckkraft (Flat 150–200 ms, Minimalism 200–250 ms)

Kiosk-Leitsätze, übernommen: **ein Zweck je Ansicht**, **große Tippziele (56 px)**, **Offline-Rückfall**, **helligkeitstaugliche Palette**, **keine auffällige Bewegung**. Nicht übernommen: „Auto-rotate content" und „No scroll" (siehe HERKUNFT §6).

### Page Pattern

**Pattern Name:** Immersive/Interactive Experience

- **Conversion Strategy:** Measure engagement for the specific audience and device mix. Performance trade-off. Provide skip option. Mobile fallback essential. Provide skip, keyboard, reduced-motion, and non-3D fallback paths. Pause animation when offscreen/hidden and preserve the completed final state when reduced motion is enabled.
- **CTA Placement:** After interaction complete + Skip option for impatient users
- **Section Order:** Full-screen interactive element > Guided product tour > Key benefits revealed > CTA after completion

**Anwendung:** Das ist ein Landing-Muster (landing.csv Z. 18) und für eine Arbeitsoberfläche nur im Kern brauchbar: **Vollbild, ein Zweck, Hauptaktion nach getaner Eingabe, Abbruch jederzeit**. Tour, Benefits, WebGL/3D entfallen. Seitenaufbau je Bildschirm regelt der Override.

---

## Anti-Patterns (Do NOT Use)

- ❌ Tiny tap targets
- ❌ scroll-heavy layout
- ❌ flashy motion

### Additional Forbidden Patterns

- ❌ **Emojis as icons** — Use SVG icons (Phosphor regular, inline) **[angepasst: Generator nennt Heroicons/Lucide, die Daten (icons.csv) Phosphor]**
- ❌ **Missing cursor:pointer** — All clickable elements must have cursor:pointer
- ❌ **Layout-shifting hovers** — Avoid scale transforms that shift layout
- ❌ **Low contrast text** — Maintain 4.5:1 minimum contrast ratio
- ❌ **Instant state changes** — Always use transitions (150-300ms)
- ❌ **Invisible focus states** — Focus states must be visible for a11y

### fluvo-Rahmen (Ergänzung, nicht verhandelbar)

- ❌ Zustand nur über Farbe — immer Farbe + Text + Symbol
- ❌ Petrol für Status, Fehler oder Storno; Rot als Marken- oder CTA-Farbe
- ❌ Im Client gerechnete Beträge ohne „ca." (Beträge, Gebühren, Summen kommen vom Server)
- ❌ Lautlos verworfene Aktion oder lautlose Server-Ablehnung
- ❌ Offline-Zustand, der verschwindet, solange das Gerät offline ist
- ❌ Externe Icon-Pakete oder Schriften zur Laufzeit (Google Fonts, CDN)
- ❌ Echte Personendaten in Beispielen — nur erkennbar erfundene (`+49 30 23125 2xx`)
- ❌ Ausgegraute Hauptaktion ohne sichtbaren Grund
- ❌ Reine Wisch-Gesten für Entfernen/Storno ohne sichtbaren Knopf (`gesture-alternative`)

---

## Pre-Delivery Checklist

Before delivering any UI code, verify:

- [ ] No emojis used as icons (use SVG instead)
- [ ] All icons from consistent icon set (Phosphor regular, inline SVG) **[angepasst]**
- [ ] `cursor-pointer` on all clickable elements
- [ ] Hover states with smooth transitions (150-300ms) — am Handgerät: **Druck**-Zustände ≤ 100 ms **[angepasst]**
- [ ] Light mode: text contrast 4.5:1 minimum — **und Dark mode, je Token gemessen** **[angepasst]**
- [ ] Focus states visible for keyboard navigation
- [ ] `prefers-reduced-motion` respected
- [ ] Responsive: 375px, 768px, 1024px, 1440px — **plus 360px** **[angepasst]**
- [ ] No content hidden behind fixed navbars
- [ ] No horizontal scroll on mobile

Vollständige Prüfung (kanonische Liste aus pro-rules, Prioritäten, fluvo-Zusätze): [pruefverfahren.md](pruefverfahren.md).
