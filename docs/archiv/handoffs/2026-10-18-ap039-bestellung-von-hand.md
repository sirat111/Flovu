# Übergabe 2026-10-18 · AP-039 Prototyp „Bestellung von Hand“, fluvo kassiert nicht, Bausteine ins Design-System

Sitzung: Jarvis mit Sirat (18.10.) · Zweig `docs/design-archiv` · **nichts committet** · Vorgänger: [2026-10-18-design-system-fokus.md](2026-10-18-design-system-fokus.md)

## Erledigt

**Geprüft (im Browser bei 1280 / 800 / 390 px, hell und dunkel: Kontrast, Tippziele ≥ 44 px, Text ≥ 15 px, kein waagerechtes Scrollen, keine Konsolenfehler)**

- **Prototyp `prototyp/annahme-bestellung/`** (AP-039), Seite für Seite mit Sirat:
  - Schritt 1 Artikel: Suche, Kategorien, Zettel, Entwürfe, Eingangs-Leiste KI, Geräte-Vorschau, simulierte Tastatur und Kompaktansicht.
  - Positionsblatt: jedes Stück einzeln, Extras/„Ohne“ als Auswahlliste, Notiz; „halb und halb“ steht nur als Notiz.
  - Gesamtpreis von Hand mit Grund (Tipp auf die Summe).
  - Lieferung: Kunde und Adresse mit Ort-Auswahl, Liefergebiet und Lieferzeit.
  - Abholung und Mitnehmen: gleiche Seite, Mitnehmen mit freiwilligem Namen.
  - Rufnummer oben im Zettel, ohne Vorwahl, mit gemerkten Kunden.
  - Zustände: geschlossen, Annahmestopp, Großbestellung, offline, außerhalb, Mindestwert, abgelehnt, angelegt.
- **Übersicht** (AP-038):
  - Jetzt-Leiste zeigt groß die zugesagte Uhrzeit mit Zeitwahl (Zeit-Knöpfe statt Auswahlliste); daneben nur Zustand, Nummer, Art und Adresse.
  - Zeilen mit voller Adresse.
  - „Abgeholt“/„Übergeben“ statt „Kassieren“.
- **Barrierefreiheit** (`a11y-architect`): Blocker und Muss-Befunde behoben:
  - Seitenblatt der Übersicht als Dialog mit `inert` und Fokusführung;
  - „Schließen“ ohne `aria-pressed`;
  - Entwürfe als Umschalter statt Reiter;
  - Straßenhinweis per `aria-describedby`;
  - keine doppelte Zonenansage.
- **Design-System:**
  - `kandidaten.css` ist aufgelöst in `design-system/bausteine.css`.
  - `kontrast.mjs` hat 6 neue Paare und ist grün (Exit 0).
  - Artifact „fluvo Fokus“ steht auf Version 3: 7 neue Bausteine mit README und Vorschau; NowBar, OrderRow, Lane, Sheet, Button, Segmented, Markenbuch und Referenz-Screen angepasst. `bundle.css` ist deckungsgleich mit dem Repo (bis auf die Kopfzeile).

**Ungeprüft**

- Die Vorschauen der neuen Bausteine habe ich nur lokal mit Repo-CSS angesehen, nicht im Artifact selbst. Der Artifact-Bereich ist mit dem Browser-Werkzeug nicht erreichbar.
- Ein Durchgang von Hand mit Screenreader und 200 % Zoom steht aus. Der `a11y-architect` hat nur statisch geprüft, ich selbst mit Skripten.

## Entscheidungen

| Entscheidung | Quelle |
|---|---|
| fluvo kassiert vorerst nirgends; Übergabe als Statuswechsel `handed_over` ohne Geld; Tresen-Kassierung, Schicht, Abschluss je Mitarbeiter ruhen; Tagesabschluss ohne Geld; kein Gutschein | **ADR 0033** (Sirat, Option 3 des `architect`) |
| Keine harten Pflichtfelder; Rufnummer oben ohne Vorwahl; gemerkte Kunden; Ort statt PLZ; kein „Kunde merken?“ bei Abholung; Mitnehmen wie Abholung | Sirat, AP-039 Ergebnis, FA-05 Nachtrag |
| Extras und „Ohne“ als Auswahlliste mit Preisausgleich; Stücke einzeln; halb und halb als Notiz; nur Gesamtpreis von Hand (mit Grund), kein Preis je Position | Sirat, AP-039 Ergebnis |
| Geschlossen sperrt; Annahmestopp warnt (übersteuerbar); Großbestellung nur Hinweis | FA-05/18/23, AP-039 |
| Jetzt-Leiste: zugesagte Uhrzeit groß + Zeitwahl; kein Preis, kein Name, kein Satz; Adresse vollständig | Sirat, AP-038 |
| Dunkles Thema „Graphit“ statt Teal-Schwarz (aus drei Vorschlägen) | Sirat, ADR 0032 Nachtrag, Artifact v4 |
| Markenbuch: Themen-Umschalter in die Einstellungen; Tablet quer Haupthandlung im Zettel 52 px | Sirat, Artifact v3 (Nachtrag ADR 0032 durch `doc-updater`) |

## Geänderte Dateien (die wichtigsten)

- `docs/konzept/oberflaechen/prototyp/annahme-bestellung/` (neu: `index.html`, `render.js`, `screen.css`), `shared/menu.js` (neu), `shared/app.js`, `shared/data.js`, `shared/switcher.js`, `annahme-uebersicht/render.js`, `annahme-uebersicht/screen.css`, `prototyp/index.html`
- `docs/konzept/oberflaechen/design-system/bausteine.css`, `pruefung/kontrast.mjs`, `README.md`; `.claude/skills/fluvo-design-system/SKILL.md`
- `docs/decisions/0033-fluvo-kassiert-vorerst-nicht.md` (neu), Nachträge in 0010, 0015, 0023 (und 0032)
- `docs/konzept/anwendungsfaelle/FA-05`, `FA-11`, `FA-15`, `FA-16`, `FA-19`; `modelle/zustand-bestellung.md`, `modelle/er-durchstich.md`, `vertraege/datenwoerterbuch.md`, `konzept/README.md`
- `docs/arbeitspakete/AP-039-…md`, `AP-038-…md`, `AP-040-kassieren-stilllegen.md` (neu), `README.md`; `docs/roadmap.md`, `docs/open-questions.md` (Q2, Q3, Q14, **Q62** neu)

## Offen / blockiert

- ~~AP-039 Schlussabnahme~~ — **abgenommen 2026-10-18**, Status `fertig (geprüft)`; vorher auf Sirats Wunsch: dunkles Thema „Graphit“ (ADR 0032 Nachtrag) und UX-Analyse mit Punkten 1–4 umgesetzt ([ux-analyse-2026-10-18.md](../../konzept/oberflaechen/ux-analyse-2026-10-18.md)); Punkte 5–8 offen für AP-038.
- **Q62** (Sirat + `architect`, vor dem Code-AP):
  - Preisregel „Ohne“;
  - Rechte, Obergrenze und Gründe beim Gesamtpreis;
  - Übersteuern bei „keine Lieferung mehr“;
  - Name-Pflicht gegen weiche Felder;
  - „Adresse merken?“ = Ja nach der Übernahme eines gemerkten Kunden.
- **Q2 an die Steuerberaterin:** TSE- und GoBD-Pflichten, wenn fluvo nicht kassiert.
- **AP-040** (Kassieren im Code stilllegen) ist vorgeschlagen und braucht Sirats Code-Ansage.
- **Backend-Lücken aus dem Prototyp** (Liste in AP-039):
  - `confirmed_minutes` / zugesagte Zeit;
  - Kundeneintrag und Suche nach Rufnummer;
  - Ortsvorwahl je Restaurant;
  - Annahmestopp;
  - `large_order_threshold`;
  - Öffnungszeit bei Abholung und Mitnehmen;
  - Preis-Ausnahme auf Bestellebene;
  - Zutatenliste mit „Ohne“-Regel;
  - weiche Name- und Adressfelder;
  - Vorab-Prüfung von Liefergebiet und Summe;
  - HTTP-Suche für Artikel und Straßen.
- Manuelle Barrierefreiheits-Probe (Screenreader, Zoom) bleibt offen.

## Nächster Schritt

Sirat führt AP-039 im Browser vor:
- Startbefehl „prototyp“ → `annahme-uebersicht/index.html?device=quer`;
- von dort „+ Lieferung“, „+ Abholung“ oder „+ Mitnehmen“;
- die Zustände über die Leiste oben.

Bei Ja: AP-039 auf `fertig (geprüft)` setzen (Datei und `arbeitspakete/README.md`), dann Commit auf Ansage. Danach mit Sirat entweder die nächste Oberfläche aus AP-038 wählen (z. B. „Bestellung ändern oder stornieren“, FA-11) oder Q62 klären und das Code-AP für die Handannahme planen (`/plan`).

## Retrospektive (ADR 0018)

- **Gut:** Seite für Seite mit sofortigem Urteil von Sirat; jede Änderung im Browser in zwei Breiten und beiden Themen gemessen. Parallele Agenten (architect, doc-updater, a11y) haben die Wartezeit gefüllt.
- **Gebremst:** Tests im selben Tab wie Sirats Ansicht (`chrome=0` blendete seine Leiste aus). Zwei Funktionen (halb und halb, Preis je Position) waren gebaut, bevor klar war, dass Sirat sie nicht will.
- **Ändern:** Tests nur noch in einem eigenen Hintergrund-Tab (seit heute so). Bei neuen Funktionen erst ein Satz Rückfrage zu Umfang und Häufigkeit, dann bauen. WIP: 1 von 2 belegt (AP-039, Klär-Platz); keine Zeitbox überschritten (Prototyp, kein Konzeptstück).
