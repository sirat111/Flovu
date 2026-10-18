---
name: fluvo-ui-design
description: Design-Richtung für fluvo-Oberflächen vor dem ersten Screen festlegen — Zweck, Zielgruppe, Ton, ein prägendes Detail, Constraints, Impeccable-Modus (Operate/Persuade); Vorgaben je Oberfläche (Annahme-Tablet quer im Stress, Inhaber-Bereich am Handy, Betreiber-Zentrale, Restaurant-Website); Drei-Stimmungen-Ablauf auf Basis von System B (ADR 0030); Tokens statt Einzelfarben; Checkliste. Laden bei jeder Arbeit an Oberflächen in apps/web-staff, apps/site oder an K10.
---

# Design-Richtung für fluvo-Oberflächen

> Abgeleitet aus affaan-m/ECC (MIT), `skills/frontend-design-direction/SKILL.md`, angepasst für fluvo 2026-09-23; seit 2026-10-16 auf Design-System B nach Impeccable umgestellt (ADR 0030, Herkunft: `docs/konzept/oberflaechen/varianten/b-impeccable/HERKUNFT.md`).

fluvo-Oberflächen sind **Werkzeuge**, keine Schaufenster. Wer sie bedient, tut das mehrmals pro Minute, oft unter Zeitdruck, ohne Schulung, mit wechselndem Personal (Briefing §1, §9.9). Bevor ein Screen entsteht, wird die Richtung festgelegt — sonst entsteht das, was Generatoren immer bauen: Karten in Karten, Verläufe, Hero-Texte.

**Basis ist System B** (`docs/konzept/oberflaechen/varianten/b-impeccable/`): `DESIGN.md` + `design.json` für Werte, `PRODUCT.md` für Produktwahrheit, `bausteine.md`, Surface Brief je Seite, `pruefverfahren.md` für die Prüfung. System A (`design-system.md`) ist Archiv.

## Vor dem Bauen: Sirats Prompt und fünf Fragen

Sirat gibt je Seite einen ausdrücklichen Prompt, wie er sie sich vorstellt. Daraus:

1. **Zweck** — Welche eine Aufgabe erledigt dieser Screen? („Bestellung in unter 60 Sekunden anlegen", nicht „Bestellungen verwalten".)
2. **Zielgruppe** — Wer wiederholt diesen Ablauf, und was muss er **zuerst** sehen? Annahme-Person, Inhaber, Betreiber, Endkunde — jede Gruppe hat einen anderen Blick.
3. **Ton** — ausdrücklich benennen: dicht, ruhig, scannbar für Werkzeuge; freundlich, klar, provisionsfrei für die Website. Kein „modern" ohne Inhalt.
4. **Ein prägendes Detail** — genau eine Signatur-Geste, die den Screen wiedererkennbar macht (in B bisher: „Nummer tippen, Marke füllt sich"). Nicht mehr als eine.
5. **Constraints** — React + Vite PWA (`apps/web-staff`) oder Astro (`apps/site`); Offline-Zustände (Skill `fluvo-offline-pwa`); WCAG 2.2 AA (Skill `fluvo-accessibility`); Tokens von System B (Skill `fluvo-design-system`); Gerät und Ausrichtung.

Dazu die **Richtungsfrage nach Impeccable — welcher Modus?**

- **Operate** (Annahme, Küche, Fahrer, Inhaber, Zentrale): Die Person erledigt eine Aufgabe. Die Stimmung steuert nur **Schrift, Palette, Dichte und eine Signatur** bei; Layout, Navigation und Bedienelemente bleiben Web-/Android-Standard. Kein Werkzeug-Kostüm. Code-geführt, kein Bild-Comp.
- **Persuade** (Restaurant-Website): Die Seite soll überzeugen; sie trägt die Welt des jeweiligen Restaurants. Ob jedes Restaurant eine eigene Herleitung bekommt, ist offen (`HERKUNFT.md`) — nicht raten.

Die Antworten stehen in zwei bis fünf Sätzen im AP, im Surface Brief oder im K10-Artefakt, bevor die erste Komponente entsteht.

## Drei Stimmungen je Seite (ADR 0030)

Allen Systemen fehlte im Vergleich „Vibe, Geschmack, Modernität". Darum entsteht jede Seite in **drei klar verschiedenen Stimmungen**: gleicher Ablauf, gleiche Regeln, verschiedener Look. Eine Stimmung unterscheidet sich in genau vier Dingen:

| Achse | Spielraum in System B |
|---|---|
| **Palette-Ausprägung** | Rollen, Zustandsfamilie und die Named Rules bleiben; Tönung, Grundhelligkeit, Gewicht des Committed-Felds wählbar. Petrol `#02A7A7` bleibt Markenton, nur als Füllung. |
| **Schrift** | eine Familie, frei lizenziert, selbst gehostet, nicht überbenutzt; Ziffern als Daten. Neue Schrift = Frage an Sirat. |
| **Dichte** | innerhalb ≥ 48 px Tippziel, nichts unter 14 px. |
| **Signatur-Geste** | genau eine. |

„Klar verschieden" heißt: Sirat erkennt die drei auf einen Blick auseinander, nicht nur an einer Akzentfarbe. Sirat wählt eine; die gewählte Stimmung wird als Regel in System B zurückgeschrieben (`DESIGN.md`, `design.json`), die nächste Seite baut darauf auf. Ablauf: `/design`.

## Vorgaben je Oberfläche

### Annahme-Tablet (`apps/web-staff`, FA-05, FA-19, FA-14)

**Gerät: Android-Tablet ~11 Zoll quer, ≈ 1280 × 800 CSS-px** (ADR 0030; Modell beim Piloten offen, Q53). Das Handgerät ist nicht mehr Standard für die Annahme. Layout nach B ab 840 px zweispaltig: links Suche und Treffer, rechts der Bestellzettel mit Aktionsleiste. Die Annahme-Person hält das Telefon am Ohr, ein Gast steht am Tresen, die Küche ruft. Der Screen muss das aushalten.

- **Dicht, ruhig, scannbar.** Alles Wesentliche ohne Scrollen sichtbar; eine klare Leserichtung; keine Dekoration, kein Weißraum um seiner selbst willen.
- **Große Tippflächen:** mindestens 48 px, Hauptknopf 56 px, ≥ 8 px Abstand zwischen Zielen.
- **Ein Fingertipp je Aktion.** Bestellart wählen, Artikel antippen, Rasterzeit wählen (Raster als Wahl-Chips, kein Freitext — FA-05), anlegen. Keine versteckten Gesten, kein langes Drücken, keine Menüs zweiter Ebene für Kernaktionen.
- **Ein Hauptknopf je Ansicht**, unten in der Aktionsleiste, stabil an derselben Stelle; er nennt den nächsten fehlenden Schritt und wird nie stumm deaktiviert.
- **Offline-Zustand sichtbar**, dauerhaft, nicht als Toast: „Offline · 3 Aktionen warten" (invertiertes Band). Wartende Aktionen sind als „wartet" erkennbar; nicht bestätigte Beträge tragen „ca." (FA-14).
- **Signal „neue Bestellung" ist nicht übersehbar:** eine KI-Bestellung, die quittiert werden muss (FA-01), kündigt sich mit Ton **und** deutlicher, bleibender optischer Markierung an — nicht nur mit Farbe. Von Hand angelegte Bestellungen erzeugen kein Signal (FA-05).
- **Hinweise, keine Sperren:** Mindestbestellwert, Liefergebiet, Annahmestopp erscheinen als klarer Hinweis mit „trotzdem anlegen" (FA-05). Abgelehnte Aktionen des Servers verschwinden nie lautlos.
- **Aktive Person immer sichtbar** (FA-19: ein Tablet, Wechsel per PIN), der Wechsel ist ein Tipp.
- **Beträge vom Server**, formatiert anzeigen, nie im Client rechnen (Regel 5; `.claude/rules/security.md`).

### Inhaber-Bereich am Handy (ADR 0011)

Der Inhaber bestätigt Abschlüsse auch vom eigenen Handy, oft unterwegs. Hochformat, eine Hand, kleine Fläche; Thema folgt der Systemeinstellung.

- Soll-Betrag, gemeldeter Betrag, Kommentar und Bestätigung in **einer Spalte**, groß, ohne Scrollen zwischen Zahl und Knopf (ADR 0007/0011: Abschluss in zwei Schritten).
- Bestätigen ist eine bewusste Handlung: deutlicher Knopf, klare Beschriftung, kein Wischen.
- Log und Tagesübersicht als Listen, chronologisch, mit Person und Uhrzeit — keine „große Zahl"-Kacheln.

### Betreiber-Zentrale (FA-22)

- **Ampel je Restaurant** (Rot / Gelb / Information) mit Grund im Klartext („Drucker offline"), Werte darunter, Minutentakt. Farbe nie allein — immer Text und Symbol dazu.
- **Keine Bestellinhalte, keine Kundendaten** — die Zentrale zeigt Zustand, nicht Inhalt. Wer hier ein „Bestellungen öffnen" entwirft, verstößt gegen FA-22.
- Störungs-Push ist Pflichtanzeige: sichtbar, bis bestätigt.

### Restaurant-Website (`apps/site`, Astro, Modus Persuade)

- Provisionsfrei bestellen in wenigen Schritten: Karte → Warenkorb → Angaben → „zahlungspflichtig bestellen" (Button-Lösung, Skill `fluvo-compliance`).
- Erste Ansicht ist die **Speisekarte**, nicht ein Hero-Bild. Allergene je Artikel vor dem Kauf sichtbar (LMIV).
- Ein Template für alle Tenants; Restaurant-Identität über Tokens (Farbe, Logo, Schrift) — nicht über eigene Layouts je Restaurant. **Der Tenant-Akzent gilt nur hier auf der Website** (AP-031); die Werkzeuge nutzen immer die fluvo-Farbe.
- Keine extern geladenen Schriften, keine Tracker, nur technisch notwendige Cookies.

## Umsetzungsregeln

- **Tokens statt Einzelfarben:** jede Farbe, jeder Abstand, jede Schriftgröße kommt aus System B (Skill `fluvo-design-system`). Kein Hex-Wert in einer Komponente.
- **Bestehende Bausteine zuerst** (`bausteine.md`). Ein neues Muster erst, wenn das vorhandene nachweislich nicht trägt.
- **Stabile Maße:** Listen, Zähler, Werkzeugleisten springen nicht, wenn Texte länger werden oder Zustände wechseln. Deutsch braucht 30–40 % mehr Platz; lange Artikelnamen umbrechen sauber.
- **Bewegung nur als Signal** (DESIGN.md „Bewegung"): 150–250 ms, Austritt schneller als Eintritt, ein gestalteter Moment, kein Federn; unter `prefers-reduced-motion` nur bedeutungstragende Farb-/Deckkraftwechsel.
- **Keine neue Abhängigkeit** für eine Gestaltungsidee ohne Rückfrage (`.claude/rules/typescript.md`).

## Gegen den KI-Einheitslook („AI-Slop")

Maßgeblich sind Qualitätsboden und Verbotskatalog in `b-impeccable/pruefverfahren.md` § 2–3 (inkl. fluvo-Prüfpunkte F1–F13). Kurz-Prüfliste je Screen:

- [ ] Kein Verlauf, Glow, Glas, Versatzschatten; flach in Ruhe, Schatten nur für Blatt und Dialog.
- [ ] Farbe macht echte Arbeit; getönte Neutrale, nie `#000`/`#FFF`; keiner der vier Kalibrierungs-Looks (§ 3.1 Nr. 16).
- [ ] Keine Karten in Karten, keine farbigen Seitenränder über 1 px.
- [ ] Überschrift direkt — kein Kicker, keine Versalien-Labels, keine Abschnittsnummern als Dekor.
- [ ] Höchstens **eine** Signatur-Geste.
- [ ] Mono bzw. Tabellenziffern nur für Nummern, Beträge, Uhrzeiten.
- [ ] Kein Werkzeug-Kostüm (Durchschlag, Thermobon, Kassen-Tastenfeld).
- [ ] Knopf nennt Verb + Objekt; kein „OK", „Ja", „Absenden"; Fehler = was, warum, wie weiter; keine Werbewörter.
- [ ] Browser-Flächen gestaltet: Fokusring, Markierung, Schreibmarke.
- [ ] Alle Zustände echt gefüllt, Beispieldaten erkennbar erfunden.
- [ ] Selbsttest: Wirkt der Screen ohne Logo wie ein glaubwürdiges Produkt seiner Art — für fluvo gemacht, nicht austauschbar?

## Checkliste „vor dem ersten Screen"

- [ ] Sirats Prompt liegt vor; die fünf Fragen und der Modus (Operate/Persuade) sind beantwortet und notiert.
- [ ] Drei Stimmungen sind benannt und unterscheiden sich in Palette, Schrift, Dichte, Signatur.
- [ ] Der Screen besteht die Kurz-Prüfliste und den Boden aus `pruefverfahren.md`.
- [ ] Der erste Blick zeigt die Aufgabe (Bestellliste, Speisekarte, Ampel) — nicht eine Begrüßung.
- [ ] Die Hauptaktion ist mit einem Fingertipp erreichbar und steht stabil an einer Stelle.
- [ ] Offline-, Lade-, Abgelehnt- und Fehlerzustand sind entworfen, nicht nur der Schönwetterfall.
- [ ] Jeder Zustand hat Farbe, Text und Symbol.
- [ ] Alle Werte kommen aus Tokens; hell und dunkel sind beide vollständig, Kontrast gerechnet.
- [ ] Die Annahme ist für 1280 × 800 quer entworfen und bei Sonnenlicht, mit fettigen Fingern und mit einem Anrufer am Ohr durchgespielt.
- [ ] Keine Personendaten an Stellen, die geloggt oder in URLs landen könnten (`.claude/rules/security.md`).

## Abgrenzung zu K10

Dieser Skill legt die **Richtung** fest. Was konkret **wo** auf dem Screen steht — Wireframes für Annahme, Inhaber, Zentrale, Bon-Layout — gehört nach **K10** (`docs/konzept/oberflaechen/`, AP-012) und wird mit Sirat erarbeitet (`/design`). Nichts erfinden, was nur der Pilot weiß (Tresen-Situation, Lichtverhältnisse, Gerätemodell): fragen.

## Verwandt

- `fluvo-design-system` — Tokens von System B, Prüfliste für Styling-PRs
- `fluvo-accessibility` — Barrierefreiheit als Bauvorgabe
- `fluvo-offline-pwa` — Offline-Zustände, Warteschlange, Bedienbarkeit
- Agenten `ui-designer`, `a11y-architect`, `react-reviewer`
