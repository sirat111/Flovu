# AP-031 · Design-Framework verfeinern: Bausteine für die Bestellannahme

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-15 · **Zuletzt geändert:** 2026-10-15
- **Herkunft:** Auftrag Sirat („Verfeinerung des Design-Frameworks", 2026-10-15, „keine AI-Slop"); Zuschnitt Vorschlag Jarvis; Stufe 0 nach Analyse von Impeccable und UI UX Pro Max
- **Roadmap-Schritt:** K10 (Vorbereitung Bauschritt 2: manuelle Annahme)
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 4.9 — Notwendigkeit: Die 12 Grundbausteine (AP-028) reichen nicht, um eine Bestellung von Hand aufzunehmen; der erste Annahme-Screen (AP-012, `/design`) würde sonst Bausteine im Screen erfinden (verboten, design-system.md § 7 Regel 2)
- **Epic:** —
- **In Arbeit seit:** 2026-10-15 · **Fertig am:** 2026-10-15

## Ziel

> Als Mitarbeiter an der Annahme will ich eine Telefon- oder Tresenbestellung mit wenigen Tipps erfassen können — Artikel, Größe, Extras, Menge, Adresse, Summe —, damit im Stress nichts falsch oder doppelt aufgenommen wird.

Danach hat das Framework (Stufe B, zweite Lieferung) die fehlenden Bausteine für die Bestellannahme, je mit allen Zuständen in hell und dunkel, beiden Dichten und Pflicht-Attributen. Der Annahme-Screen kann dann nur noch aus Bausteinen zusammengesetzt werden.

## Einordnung

- **Berührt:** [FEST] Regel 5 (Preise und Summen nur vom Server — die Bausteine zeigen, rechnen nie) · ADR 0027 (Design-Framework) · design-system.md (abgenommen) wird **erweitert**, nicht umgebaut · [OFFEN] Q53 (Handgerät des Piloten — beide Dichten bleiben möglich)
- **Fachliche Grundlage:** FA-05 (Annahme von Hand), FA-11 (ändern und stornieren), FA-12 (Speisekarte und Preise), FA-15 (Abholung und Tresen), FA-17 (Lieferzonen), FA-01 (Vorbestellung) — und was der Kern heute wirklich kann: Größen, Extras mit Aufpreis je Größe, Zonen, Mindestbestellwert, Öffnungszeiten, Ablehnungsgründe aus `createOrder`
- **Business Brain:** keine neue Seite; Branding-Auftrag aus AP-028 gilt weiter
- **Nicht Teil dieses Pakets:** der Annahme-Screen selbst (AP-012 über `/design`) · Muster/Stufe C (erst nach echten Screens) · Code (`tokens.css`, Komponenten) · Änderung bestehender Tokens oder der 12 Bausteine (nur, wenn ein neuer Baustein es zwingend braucht — dann einzeln mit Sirat)

## Abnahmekriterien

**Stufe 0 — gegen KI-Einheitslook („AI-Slop")**

- [x] `design-system.md` hat ein Anti-Slop-Kapitel (§ 7b): Verbotsliste, Mindest-Qualitätsgrenze, „Arbeitswerkzeug"-Prinzip, Regeln für Bewegung, Oberflächentexte und Browser-Standardflächen — in eigenen Worten, mit Quellenangabe (Impeccable Apache-2.0, UI UX Pro Max MIT)
- [x] Skill `fluvo-ui-design` verweist darauf und enthält die Kurz-Prüfliste
- [x] `/design` und `ui-designer` haben ein Kritik-Verfahren: zwei unabhängige Prüfungen, Nielsen-Faustregeln 0–4, fluvo-Testpersonen, Befunde P0–P3; `a11y-architect` hat die UX-Prüfliste
- [x] Die 12 bestehenden Bausteine sind von einem Prüfer ohne Vorwissen gegen § 7b geprüft; jeder Befund ist behoben oder von Sirat bewusst behalten
- [x] Marken-Teal `#14B8A6` (= Tailwind-Standard teal-500) ist in der Kritik bewertet; Sirat hat entschieden (Variante A Petrol `#02A7A7`, 2026-10-15)

**Stufe 1 — neue Bausteine für die Annahme**

- [x] Kandidatenliste neuer Bausteine aus den Fällen hergeleitet (je Baustein: welcher Fall, warum kein bestehender reicht) und von Sirat bestätigt (2026-10-15)
- [x] Jeder bestätigte Baustein im Design-System-Artefakt mit Vorschau: alle Zustände (inkl. leer, laden, offline, abgelehnt, Fehler, nicht verfügbar), hell und dunkel, Kompakt und Touch, 360 px
- [x] Jeder Baustein nutzt nur vorhandene Tokens; neue Tokens nur benannt mit Kontrastnachweis
- [x] `docs/konzept/oberflaechen/design-system.md` § 6 um die neuen Bausteine ergänzt (gleiches Tabellenformat), Rückverfolgung § 10 nachgezogen
- [x] `a11y-architect` hat geprüft, Blocker: keine (Stufe 1: 1 Blocker + W1–W5 behoben, Nachprüfung ohne Blocker, 2026-10-15)
- [x] Kreuzverhör und Sirats Ja; höchstens 3 Gesprächsrunden (ADR 0018) — Kreuzverhör durch unabhängige Prüfungen (je zwei Kritiken + `a11y-architect` mit Nachprüfung, Stufe 0 und 1), Sirats Ja 2026-10-15; Sirat hat auf `grilling` verzichtet

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + Skill `fluvo-ui-design` | Kandidaten aus den Fällen mit Sirat schneiden |
| 2 | `ui-designer`, Skill `fluvo-design-system` | Bausteine entwerfen, Artefakt und design-system.md pflegen |
| 3 | `a11y-architect`, Skill `fluvo-accessibility` | Barrierefreiheit prüfen (WCAG 2.2 AA, Touch, Kontrast) |
| 4 | `grilling` mit Sirat | Kreuzverhör vor Abnahme |
| 5 | `doc-updater` | Roadmap, Übersicht, Skill nachziehen |

## Schritte

**Stufe 0** (freigegeben 2026-10-15):
1. `ui-designer` schreibt § 7b, ergänzt Skill, `/design` und Agenten-Anweisungen um Kritik-Verfahren und Prüflisten
2. Jarvis liest gegen; Prüfer ohne Vorwissen kritisiert die 12 Bausteine (Artefakt + § 6) nach § 7b und Nielsen 0–4
3. Befunde mit Sirat klären (eine Runde), `ui-designer` setzt um; Detektor/Hooks → Q56

**Stufe 1** — erste Kandidaten (Jarvis, zur Bestätigung — nicht abschließend):

1. **Artikel-Auswahl mit Größe und Extras** — Blatt/Dialog nach Antippen einer Kachel: Größe wählen, Extras an/aus mit Aufpreis vom Server, „nicht verfügbar", Pflichtwahl fehlt
2. **Positionszeile im Warenkorb** — Artikel, Größe, Extras, Menge, Einzel- und Zeilenbetrag; ändern, entfernen, rückgängig
3. **Mengen-Stepper** — minus/Zahl/plus, Grenzen (Obergrenze je Position), Touch 48 px
4. **Summenblock** — Zwischensumme, Liefergebühr, Gesamt, „Mindestbestellwert fehlt noch x €" als Hinweis, nicht als Sperre; alles vom Server
5. **Kunden-/Adressfeld mit Zonenergebnis** — Nummer vor Name, Adresse, Ergebnis der Zonenprüfung (Zone, Lieferzeit, außerhalb, mehrdeutig) als Zustand
6. **Bestellart-/Zeitwahl** — Lieferung/Abholung/Tresen und „sofort / Vorbestellung um …" (evtl. nur Komposition aus `SegmentedControl` — dann kein neuer Baustein)
7. **Suche in der Speisekarte** — Feld mit Treffern, kein Treffer, Tastatur am Handgerät

## Braucht von Sirat

- 2026-10-15: Freigabe → **erteilt 2026-10-15**, erweitert um Stufe 0 (Anti-Slop, Kritik-Verfahren, Prüfung der 12 Bausteine)
- 2026-10-15 (Kritik Stufe 0, `docs/konzept/oberflaechen/kritik-2026-10-15-bausteine.md`) — **Sirat entschieden:** Marken-Teal leicht Richtung Petrol verschieben, Neutrale weniger tönen · Tenant-Akzent nur Website, Werkzeuge immer fluvo-Farbe · Gedankenstriche aus UI-Texten (auch abgenommene Beispiele) · Motion-Tokens übernehmen · Rolle statt Vorname in Listen (Vorname nur beim Personenwechsel)
- 2026-10-15: Petrol-Variante → **A** (`#02A7A7`, H 196°). Umgesetzt: design-system.md, Skills, Artefakt Version 7 (Tokens, 12 Bausteine, Logos). `a11y-architect`: 1 Blocker (Fokus Gefahr-Knopf) + 3 wichtig behoben, Nachprüfung Blocker: nein
- 2026-10-15: **Stufe 0 von Sirat abgenommen**; Sonne/Mond im Symbolvorrat und `dialog-width` 440 bestätigt
- 2026-10-15 (Runde 1 Stufe 1): **Sirat bestätigt** Artikel-Auswahl mit Größe/Extras · Warenkorb-Zeile + Summe (inkl. Mengen-Stepper) · Adresse mit Zonenergebnis · Suche + Aktionsleiste unten. **Annahme telefoniert mit Handy/Hörer am Ohr** → einhändig, Daumenzone. Später: Snackbar, Umschalter/Checkbox, „veralteter Stand" in der Karte, Fahrer-Bausteine
- 2026-10-15 (Runde 2 Stufe 1, Kritik `docs/konzept/oberflaechen/kritik-2026-10-15-annahme-bausteine.md`) — **Sirat entschieden:** Stammkunde in der Handannahme: Zustand „Kunde erkannt" jetzt entwerfen (Speichern/Fristen bleiben an Q10/FA-02 gekoppelt) · Pilot-Karte **hat Artikelnummern** → Suche mit Zahlenmodus; Kern-Feld → AP-032 · Wünsche wie „ohne Zwiebel" als **Notiz je Position** → Kern → AP-032
- 2026-10-15: Stufe 1 umgesetzt (7 Bausteine `ItemPicker`, `QuantityStepper`, `CartLine`, `OrderTotals`, `AddressField`, `SearchField`, `ActionBar`; `Tile` Radio-Modus + Artikelnummer, `NoticeBand` neutral), drei unabhängige Prüfungen + Nachprüfungen, Artefakt Version 8
- offen: Abnahme Stufe 1; Kleinfragen Form der Artikelnummern, Artikelnamen mit Ziffer am Anfang, Notizlänge 140
- 2026-10-15 (optional, Q53): Modell/Bildschirm des Pilot-Handgeräts — sonst bleibt Touch auf 360 px ausgelegt

## Ergebnis

Stufe 0 und Stufe 1 von Sirat am 2026-10-15 abgenommen (kein Code). Kreuzverhör durch unabhängige Prüfungen statt `grilling`.

**Stufe 0 (gegen KI-Einheitslook):** Anti-Slop-Kapitel § 7b; Kritik-Verfahren in `/design`, `ui-designer` und `a11y-architect`; Petrol-Markenton `#02A7A7` statt Tailwind `teal-500`; Neutrale weniger getönt; Motion-Tokens; Tenant-Akzent nur Website (Werkzeuge immer fluvo-Farbe); keine Gedankenstriche in UI-Texten; Rolle statt Vorname in Listen; zweifarbiger Fokusring; 12 Bausteine gegen § 7b korrigiert; Logos umgefärbt.

**Stufe 1 (neue Annahme-Bausteine):** 7 Bausteine — `ItemPicker`, `QuantityStepper`, `CartLine`, `OrderTotals`, `AddressField` (inkl. Zustand „Kunde erkannt"), `SearchField` (Nummernsuche per Präfix), `ActionBar`; `Tile` um Radio-Modus und Artikelnummer erweitert; `NoticeBand` neutral.

**Artefakt:** Design-System Version 9 (claude.ai, privat).

**Geänderte Dateien:** `docs/konzept/oberflaechen/design-system.md` (§§ 1–7b, 6a, 9, 10), Skills `fluvo-ui-design` und `fluvo-design-system`, `.claude/commands/design.md`, `.claude/agents/ui-designer.md`, `.claude/agents/a11y-architect.md`, Kritikberichte `docs/konzept/oberflaechen/kritik-2026-10-15-bausteine.md` und `docs/konzept/oberflaechen/kritik-2026-10-15-annahme-bausteine.md`.

**Geprüft:** je zwei unabhängige Kritiken (Design-Urteil + mechanisch gegen § 5/6/7/7b) und `a11y-architect` mit Nachprüfung, für Stufe 0 und Stufe 1; Blocker behoben, Nachprüfungen ohne Blocker.

**Offen / Folge:**
- **AP-032** — Artikelnummer als Text + Notiz je Position (140 Zeichen) im Kern.
- **Stammkunde-Speicherung** gekoppelt an Q10 / FA-02; **Rufnummern-Übermittlung** an AP-001.
- **Q53** — Pilot-Handgerät (safe-area, Touch) bestimmt jetzt auch den Fuß von `ActionBar`/`ItemPicker`.
- **Q56** — Impeccable-Detektor im ersten Oberflächen-Code-AP.
- **Verhaltenspunkte für den ersten Oberflächen-Code:** Fokusfalle in Blatt/Dialog, Roving-Tabindex, `aria-disabled` als No-op, `prefers-reduced-motion`, `::selection`/`caret`/Scrollbalken in `tokens.css`.
- **Später:** Checkbox/Switch, Snackbar, „veralteter Stand", Fahrer-Bausteine.

**Auftrag für den Business Brain (führt Sirat im Vault aus):** In `wiki/sources/@Branding fluvo.md` (oder der Branding-Seite laut `index.md`) die Markenfarbe aktualisieren: Markenton ist ab 2026-10-15 **Petrol `#02A7A7`** (vorher Teal `#14B8A6`, identisch mit dem Tailwind-Standard teal-500 — bewusst verlassen, damit fluvo nicht nach generischer KI-Oberfläche aussieht). Arbeitsstufe für Text/Knöpfe **`#006A69`** (6,43:1 auf Weiß), dunkles Thema **`#9BD0CF`**; Grautöne nahezu neutral. Logos (Wortmarke, invers, App-Icon) sind auf den neuen Ton umgefärbt. Schrift unverändert Archivo (UI) bzw. Poppins/Nunito (Logo). Quelle: fluvo-Repo AP-031, `docs/konzept/oberflaechen/design-system.md` § 1, 2026-10-15. Eintrag in `log.md`.
