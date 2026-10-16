# Website Page Overrides

> **PROJECT:** fluvo
> **Generated:** 2026-10-16 (von Hand nachgebildet; eigener Generator-Lauf `"restaurant website menu online ordering delivery" --design-system`, Seitenanfrage `--page "website"`)
> **Page Type:** Landing / Marketing (Startseite) bzw. Checkout / Payment (Bestellstrecke)

> ⚠️ **IMPORTANT:** Rules in this file **override** the Master file (`MASTER.md`).
> Only deviations from the Master are documented here. For all other rules, refer to the Master.

**Oberfläche:** Restaurant-Website für Endkunden (Speisekarte, Online-Bestellung, Öffnungszeiten), **je Restaurant gethemt**. Die Website gehört dem Restaurant, nicht fluvo: Petrol erscheint hier **nicht** (höchstens „Bestellsystem: fluvo" im Fuß).

**Generator-Ergebnis dieses Laufs** (Herleitung HERKUNFT §3.3): Kategorie **Restaurant/Food Service** (products.csv Z. 35, BM25 21,36), Regeln `must_have` → `high-quality-images`, `if_delivery` → `emphasize-speed`; Stil **Vibrant & Block-based** (styles.csv Z. 7); Palette Restaurant/Food Service (colors.csv Z. 35); Schrift **Restaurant Menu** (typography.csv Z. 34); Muster **Funnel (3-Step Conversion)** (landing.csv Z. 6, Alias von „Hero-Centric + Conversion"); Modus hell.

---

## Page-Specific Rules

### Layout Overrides

- **Max Width:** 1200px (standard) — Inhalt `max-w-6xl`, Seitenrand 16/24/32 px (`container-width`).
- **Layout:** Full-width sections, centered content — Farbblöcke über die volle Breite (Vibrant „block layout"), Inhalt zentriert.
- **Sections (Funnel, auf Bestellen übertragen):** Hero (Name des Restaurants, „Jetzt geöffnet · Lieferung ca. 45 Min", Hauptaktion „Jetzt bestellen") > **Schritt 1 Auswahl** (Speisekarte nach Kategorien) > **Schritt 2 Lieferung oder Abholung** (Adresse → Liefergebiet-Ergebnis, Zeit) > **Schritt 3 Bestellen** (Zusammenfassung mit Server-Summe, Bezahlen über gehostete Zahlseite) > Fuß (Öffnungszeiten, Impressum, Datenschutz, „Bestellsystem: fluvo").
- **Fortschritt:** Schrittanzeige „1 Auswahl · 2 Lieferung · 3 Bestellen" mit Nummer + Text, Zurück jederzeit (`multi-step-progress`). Warenkorb am Handy als Bottom-Sheet (products.csv Z. 96: „cart as bottom sheet"), am Desktop als Seitenspalte.

### Spacing Overrides

- **Content Density:** Low — Abschnittsabstand **48 px** (Vibrant `--block-gap: 48px`), Kacheln 16 px Abstand. Tippziele ≥ 48 px (Kunden-Handy), Hauptaktion 56 px.

### Typography Overrides

- **Heading Font:** Playfair Display SC · **Body Font:** Karla (Restaurant Menu; Notiz der Quelle: „Small caps Playfair for menu headers, Karla for descriptions"). Beide OFL, **selbst gehostet** (kein Google-Fonts-Aufruf).
- Hero-Überschrift `clamp(2rem, 5vw, 3rem)` (Vibrant „large type 32px+"), Kategorie-Titel 28 px, Artikelname 18/700 Karla, Beschreibung 16/400, Preis 18/700. Ob die Karla-Datei Tabellenziffern (`tnum`) enthält, beim Einbau prüfen; sonst Preise rechtsbündig setzen.
- Zeilenlänge Fließtext 60–75 Zeichen am Desktop, 35–60 am Handy (`line-length-control`).

### Color Overrides

- **Strategy:** Funnel-Strategie „Step colors 1 Red / 2 Orange / 3 Green, CTA brand color" **nicht** übernommen — Rot/Grün tragen sonst Fehler/Erfolg-Bedeutung; Schritte werden über Nummer + Text unterschieden. CTA = Accent.
- **Palette (Standard-Thema, colors.csv Z. 35):**

| Role | Hex (hell) | Hex (dunkel, nach `_derive_dark_palette`) | CSS Variable |
|------|-----|-----|--------------|
| Primary | `#DC2626` | `#DC2626` | `--color-primary` |
| On Primary | `#FFFFFF` | `#FFFFFF` | `--color-on-primary` |
| Secondary | `#F87171` | `#F87171` | `--color-secondary` |
| On Secondary | `#0F172A` | `#0F172A` | `--color-on-secondary` |
| Accent/CTA | `#A16207` | `#A16207` | `--color-accent` |
| On Accent/CTA | `#FFFFFF` | `#FFFFFF` | `--color-on-accent` |
| Background | `#FEF2F2` | `#0F172A` | `--color-background` |
| Foreground | `#450A0A` | `#F8FAFC` | `--color-foreground` |
| Card | `#FFFFFF` | `#111827` | `--color-card` |
| Card Foreground | `#450A0A` | `#F8FAFC` | `--color-card-foreground` |
| Muted | `#F0EDF1` | `#1E293B` | `--color-muted` |
| Muted Foreground | `#475569` | `#CBD5E1` | `--color-muted-foreground` |
| Border | `#FECACA` | `#334155` | `--color-border` |
| Destructive | `#991B1B` **[angepasst von `#DC2626` = Primary]** | `#B91C1C` **[angepasst]** | `--color-destructive` |
| On Destructive | `#FFFFFF` | `#FFFFFF` | `--color-on-destructive` |
| Ring | `#DC2626` | `#DC2626` (erster Kandidat ≥ 3:1 auf `#0F172A`) | `--color-ring` |

**Color Notes:** Appetizing red + warm gold [Accent adjusted from #CA8A04]. Ergänzende Rollen: `--color-primary-text` hell `#450A0A` (Generator-Regel: Primary als Outline-Text nur bei ≥ 4,5:1, sonst Foreground — `#DC2626` auf `#FEF2F2` erreicht nur 4,41:1), dunkel `#F87171`; `--color-accent-text` hell `#A16207`, dunkel `#CA8A04` (der vor der Anpassung ursprüngliche Wert besteht auf Dunkel); `--color-destructive-text` hell `#991B1B`, dunkel `#FCA5A5`; `--color-border-strong` hell `#64748B`, dunkel `#94A3B8`.

**Kontrastnachweis Website (gleiche Methode wie MASTER):**

#### Hell

| Vordergrund | Hintergrund | Werte | Kontrast | Ziel | ok |
|---|---|---|---|---|---|
| on-primary | primary | `#FFFFFF` / `#DC2626` | 4,82:1 | 4,5:1 | ja |
| on-secondary | secondary | `#0F172A` / `#F87171` | 6,45:1 | 4,5:1 | ja |
| on-accent | accent | `#FFFFFF` / `#A16207` | 4,92:1 | 4,5:1 | ja |
| foreground | background | `#450A0A` / `#FEF2F2` | 14,75:1 | 4,5:1 | ja |
| card-foreground | card | `#450A0A` / `#FFFFFF` | 16,14:1 | 4,5:1 | ja |
| muted-foreground | muted | `#475569` / `#F0EDF1` | 6,52:1 | 4,5:1 | ja |
| on-destructive | destructive | `#FFFFFF` / `#991B1B` | 8,31:1 | 4,5:1 | ja |
| ring | background | `#DC2626` / `#FEF2F2` | 4,41:1 | 3:1 | ja |
| ring | card | `#DC2626` / `#FFFFFF` | 4,82:1 | 3:1 | ja |
| muted-foreground | background | `#475569` / `#FEF2F2` | 6,92:1 | 4,5:1 | ja |
| muted-foreground | card | `#475569` / `#FFFFFF` | 7,57:1 | 4,5:1 | ja |
| border-strong | card | `#64748B` / `#FFFFFF` | 4,75:1 | 3:1 | ja |
| border-strong | background | `#64748B` / `#FEF2F2` | 4,35:1 | 3:1 | ja |
| accent-text | card | `#A16207` / `#FFFFFF` | 4,92:1 | 4,5:1 | ja |
| accent-text | background | `#A16207` / `#FEF2F2` | 4,50:1 | 4,5:1 | ja |
| primary-text | background | `#450A0A` / `#FEF2F2` | 14,75:1 | 4,5:1 | ja |
| primary-text | card | `#450A0A` / `#FFFFFF` | 16,14:1 | 4,5:1 | ja |
| destructive-text | card | `#991B1B` / `#FFFFFF` | 8,31:1 | 4,5:1 | ja |
| destructive-text | background | `#991B1B` / `#FEF2F2` | 7,59:1 | 4,5:1 | ja |

#### Dunkel

| Vordergrund | Hintergrund | Werte | Kontrast | Ziel | ok |
|---|---|---|---|---|---|
| on-primary | primary | `#FFFFFF` / `#DC2626` | 4,82:1 | 4,5:1 | ja |
| on-secondary | secondary | `#0F172A` / `#F87171` | 6,45:1 | 4,5:1 | ja |
| on-accent | accent | `#FFFFFF` / `#A16207` | 4,92:1 | 4,5:1 | ja |
| foreground | background | `#F8FAFC` / `#0F172A` | 17,06:1 | 4,5:1 | ja |
| card-foreground | card | `#F8FAFC` / `#111827` | 16,95:1 | 4,5:1 | ja |
| muted-foreground | muted | `#CBD5E1` / `#1E293B` | 9,85:1 | 4,5:1 | ja |
| on-destructive | destructive | `#FFFFFF` / `#B91C1C` | 6,47:1 | 4,5:1 | ja |
| ring | background | `#DC2626` / `#0F172A` | 3,69:1 | 3:1 | ja |
| ring | card | `#DC2626` / `#111827` | 3,67:1 | 3:1 | ja |
| muted-foreground | background | `#CBD5E1` / `#0F172A` | 12,02:1 | 4,5:1 | ja |
| muted-foreground | card | `#CBD5E1` / `#111827` | 11,94:1 | 4,5:1 | ja |
| border-strong | card | `#94A3B8` / `#111827` | 6,91:1 | 3:1 | ja |
| border-strong | background | `#94A3B8` / `#0F172A` | 6,96:1 | 3:1 | ja |
| accent-text | card | `#CA8A04` / `#111827` | 6,03:1 | 4,5:1 | ja |
| accent-text | background | `#CA8A04` / `#0F172A` | 6,07:1 | 4,5:1 | ja |
| primary-text | background | `#F87171` / `#0F172A` | 6,45:1 | 4,5:1 | ja |
| primary-text | card | `#F87171` / `#111827` | 6,41:1 | 4,5:1 | ja |
| destructive-text | card | `#FCA5A5` / `#111827` | 9,34:1 | 4,5:1 | ja |
| destructive-text | background | `#FCA5A5` / `#0F172A` | 9,40:1 | 4,5:1 | ja |

- **Theming je Restaurant:** Ein Restaurant darf Primary, Accent und das Hero-Bild setzen. Jede Restaurant-Farbe läuft vor dem Speichern durch denselben Prüfvertrag (`COLOR_CONTRAST_PAIRS` + Zusatzpaare oben); besteht sie nicht, wird sie abgelehnt mit Grund („Schrift auf Ihrer Farbe hat nur 3,1:1 — mindestens 4,5:1 nötig") — nie still verändert. **Primary darf nicht Destructive sein** und muss sich in der Helligkeit um mind. 1,5:1 von Destructive abheben (Standard: 1,82:1); Fehler zeigen immer zusätzlich Symbol + Text.

### Component Overrides

- Avoid **(Ergänzung)**: „Animated patterns active" und „continuous pattern movement" (Vibrant-Checkliste) — widerspricht `excessive-motion`, `reduced-motion` und `motion-meaning`
- Avoid **(Ergänzung)**: Scroll-Snap auf der Speisekarte (stört Lesen/Zurück, `scroll-behavior`)
- Avoid **(Ergänzung)**: Neonfarben aus der Stilzeile (`#39FF14`, `#BF00FF` …) — die Palette kommt aus colors.csv, nicht aus der Stilzeile
- Avoid **(Ergänzung)**: „Trotzdem liefern" — die Ausnahme außerhalb des Liefergebiets trifft nur die Annahme; die Website bietet „Abholung" an
- Avoid: Low-quality imagery · Outdated hours (Anti-Patterns der Kategorie, ui-reasoning Z. 35)

---

## Page-Specific Components

- **Artikel-Karte (Kunde):** optional Foto (WebP/AVIF, `aspect-ratio` 4:3 reserviert, `loading="lazy"` unterhalb des Falzes — Constraint `high-quality-images`; **kein** Platzhalter-Stockfoto, ohne Foto reine Textkarte), Name, Beschreibung, Allergene als Text-Link „Allergene" (aus der Karte, wörtlich), Preis „ab 8,50 €", Knopf „Hinzufügen" 48 px. „Momentan aus": Karte bleibt sichtbar, Text „Momentan nicht verfügbar", Knopf entfällt.
- **Öffnungszeiten-Marke:** „Jetzt geöffnet · bis 22:30" (`clock`, Erfolg) / „Geschlossen · öffnet morgen 11:30" (`clock`, neutral) — aus derselben Server-Quelle wie Annahme und KI (Anti-Pattern „Outdated hours").
- **Liefergebiet (Kunde):** wie Annahme-Adressfeld, aber Zustände nur **gefunden** („Wir liefern zu Ihnen · ca. 45 Min · Liefergebühr 2,50 €" — Constraint `emphasize-speed`), **außerhalb** („Leider außerhalb unseres Liefergebiets." + „Stattdessen abholen"), **prüft**, **offline**, **Fehler**.
- **Zusammenfassung:** Summe nur vom Server; Zahlung ausschließlich über die gehostete Zahlseite des Anbieters (keine Kartendaten auf der Seite).
- **Bildschirmzustände:** leer (Kategorie ohne Artikel: „Gerade nichts in dieser Kategorie"), laden (Skelett), **offline** (Band „Keine Verbindung — Ihre Auswahl bleibt erhalten, Bestellen ist erst wieder online möglich"; Bestellen gesperrt mit diesem Grund), **vom Server abgelehnt** („Bestellung nicht angenommen: Pizza Funghi ist gerade nicht verfügbar. Ersetzen oder entfernen." — Warenkorb bleibt), Fehler („Senden fehlgeschlagen · Erneut versuchen").

---

## Recommendations

- Effects: Large sections (48px+ gaps), animated patterns, bold hover (color shift), scroll-snap, large type (32px+), 200-300ms — übernommen: 48-px-Abschnitte, große Überschriften, Farbwechsel bei Hover/Druck 200 ms; nicht übernommen: animierte Muster, Scroll-Snap (s. o.)
- CTA Placement: Each step: mini-CTA. Final: main CTA — je Schritt „Weiter", am Ende „Zahlungspflichtig bestellen"
- Hero-Regeln (landing.csv Z. 33, Alias des Muster-Namens in products.csv): Hero darf das erste Bild dominieren, ohne den Hinweis auf weiteren Inhalt zu verdecken; bei reduzierter Bewegung statischer Hero; CTA-Text ≥ 4,5:1
- Stack (astro.csv): Inseln mit null JS als Standard, Warenkorb/Bestellstrecke als einzige Insel (`client:visible`), `<Picture />` für Bilder, Inhalt ohne JS lesbar (Karte, Öffnungszeiten)
- Performance: CLS < 0.1, Schriften `font-display: swap`, nur Überschriften-Schnitt vorladen
