# 0032 · Design-System „Fokus“ als Anker für alle Oberflächen

- **Status:** angenommen (Sirat, 2026-10-18)
- **Datum:** 2026-10-18
- **Stufe:** [STACK]
- **Entschieden von:** Sirat

## Anlass

Nach der Archivierung des bisherigen Designs (ADR 0031) sollten die Oberflächen von null neu entstehen. Zwischen dem 16. und 18.10. wurden acht Designrichtungen für einen Screen (Annahme, Default View) gebaut und geprüft: fünf grundverschiedene Richtungen, dann „Ruhe“ im fluvo-Branding und zwei verbesserte Fassungen davon. Geprüft wurde gegen ui-ux-pro-max, impeccable und taste-skill, WCAG AA und Bedienbarkeit in fünf Zuständen und vier Breiten. Sirat hat Variante 8 „Fokus“ als Anker gewählt.

## Entscheidung

*(Ursprüngliche Fassung; es gilt mit dem Nachtrag darunter.)* Das Design-System „Fokus“ in `docs/konzept/oberflaechen/design-system/` ist die verbindliche Grundlage aller fluvo-Oberflächen. `tokens.css` ist die einzige Quelle für Werte (hell und dunkel), `bausteine.css`/`bausteine.md` die Bausteine, `README.md` die Regeln. Agenten laden dafür den Skill `fluvo-design-system`.

**Nachtrag 2026-10-18 (Sirat):** Das Design-System liegt als Claude-Design-System „fluvo Fokus“ (https://claude.ai/artifact/1xDfTzK2AfAH4zvLPDxBCa, privat): Markenbuch, Bausteine mit Live-Vorschau, Referenz-Screen, Logos, `tokens.json`. Im Repo bleiben nur `tokens.css` (Quelle für den Code) und `pruefung/kontrast.mjs`; ein Wert ändert sich immer an beiden Stellen. Der lokale Stand davor liegt in `docs/archiv/design-system-fokus-lokal/`. Ausnahme zur Regel „nichts aus dem Business Brain in Artifacts“: Markenfarben, Logo und Tagline dürfen ins private Artifact (Sirat, 2026-10-18); Vertrauliches (Zahlen, Pilot, Recht) nicht.

**Nachtrag 2026-10-18 (Sirat, zur Eingabe von Hand — [AP-039](../arbeitspakete/AP-039-prototyp-bestellung-von-hand.md)):** Beim Bauen der Prototyp-Seite „Bestellung von Hand“ sind drei bewusste Abweichungen vom Markenbuch entschieden und ins Artifact übernommen: (1) Der Themen-Umschalter (Auto · Hell · Dunkel) steht in den **Einstellungen**, nicht im Kopf jeder Oberfläche. (2) Die **48-px-Zahl der Jetzt-Leiste** zeigt die **zugesagte Uhrzeit** statt der Restzeit bis zum Selbstdruck (die Restzeit steht klein darüber und im Balken). (3) Auf **Tablet quer** hat die eine Haupthandlung im Bestellzettel **52 px** statt 64 px, damit die Positionen sichtbar bleiben (Tablet hoch und Handy weiter 64 px). Außerdem sind die neuen Eingabe-Bausteine (u. a. TimePick, ItemSearch, Ticket, Field, PositionSheet, IncomingBar, Confirmation; angepasst NowBar, OrderRow, Lane, Sheet, Button, Segmented) in `bausteine.css` **und** ins Artifact „fluvo Fokus“ (Version 3) übernommen; `pruefung/kontrast.mjs` ist um 6 Farbpaare erweitert (grün in hell und dunkel). Ein Wert ändert sich weiter an beiden Stellen. Die Markenwerte bleiben unverändert — die Entscheidung dieses ADR gilt fort.

**Nachtrag 2026-10-21 (AP-066):** In der gebauten Übersicht (`apps/web-staff`) zeigt die 48-px-Zahl der Jetzt-Leiste die **Eingangszeit** statt der zugesagten Uhrzeit — die zugesagte Zeit (`confirmed_minutes`, L37) ist nicht Teil des Epics AP-060; kein Restzeit-Balken (Druck fehlt), „Quittieren" erst mit AP-068. Der Themen-Umschalter bleibt in den **Einstellungen** und nicht im Kopf (Punkt 1 oben); ein für den Prototyp-Vergleich gebauter Kopf-Umschalter wurde vor „fertig" entfernt.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **8 Fokus** (gewählt) | eine Sache groß (Jetzt-Leiste), ruhige Zeilen, Stoßzeit beherrschbar, hell **und** dunkel, Marke als Funktion (Wellen-Status); Bewertung 29/30 | mehr Bauteile als eine Tabelle (Seitenblatt, zwei Themen); Positionen erst im Seitenblatt |
| 7 Fluss | Dringendes in jeder Spalte groß, alles auf der Karte; 28/30 | kein dunkles Thema; Spalten werden bei vielen Quittungen hoch |
| 6 Ruhe im fluvo-Branding | Marke, einfache Struktur; 27/30 | Restzeit klein, lange Spalten in der Stoßzeit |
| 1 Werkbank (Tabelle) | billigste Umsetzung, sehr dicht | kaum eigener Charakter, Schrift klein für den Abstand |
| 2 Abfahrtstafel / 5 Signalblock | stark lesbar, eigenständig | nur dunkel bzw. sehr laut; tragen schlecht in Inhaber-Bereich und Website |

## Folgen

- Neuer Skill `fluvo-design-system` (ersetzt den archivierten gleichen Namens); Jarvis, `a11y-architect`, `react-reviewer`, `code-reviewer` sowie die Skills `fluvo-offline-pwa` und `fluvo-accessibility` verweisen darauf (Tippziele einheitlich 52/44/64 px).
- K10 ist nicht mehr leer: Design-System und Referenz-Screen Annahme liegen vor. Weitere Screens entstehen aus den Bausteinen.
- Schrift Nunito muss im Produkt selbst gehostet werden (DSGVO).
- Marke laut Branding noch nicht geprüft (Domain, DPMA, EUIPO). Ändert sie sich, ändern sich nur die `--brand-*`-Tokens und die abgeleiteten Rollen.
- Die Explorations-Ordner `design-exploration/` und `design-exploration-2/` wurden nach der Wahl auf Sirats Wunsch gelöscht (2026-10-18); die gewählte Variante lebt im Artifact und im Archiv `docs/archiv/design-system-fokus-lokal/` weiter.

## Wann neu bewerten

- Nach dem ersten Test mit einer echten Aushilfe beim Piloten (Lesbarkeit, Klickwege, Stoßzeit).
- Wenn Küchen- oder Fahrerzustände dazukommen (Spalten und Wellen-Status erweitern).
- Wenn sich die Marke ändert.

**Nachtrag 2026-10-18 (Sirat) — dunkles Thema „Graphit“:** Das dunkle Thema ist nicht mehr Teal-Schwarz, sondern **Graphit** (neutrales Dunkelgrau ohne Farbstich), gewählt aus drei Vorschlägen (Graphit, Nachtblau, Espresso) im Vergleich auf allen Prototyp-Seiten. Es ändern sich nur Flächen und Schrift des dunklen Themas (15 Rollen); Markenrollen (Teal, Orange, Rot, Sky) und das helle Thema bleiben. `tokens.css` und `tokens.json` des Artifacts geändert, `kontrast.mjs` grün (Schrift ≥ 10:1 auf allen dunklen Flächen). Siehe AP-038.

**Nachtrag 2026-11-16 (Sirat, [ADR 0063](0063-produktname-flovu.md)) — Marke „flovu“:** Das Produkt heißt „flovu“, die Wortmarke wird klein geschrieben. Farben und Bildzeichen (Welle) bleiben. Anders als oben angenommen, ändern sich nicht nur die `--brand-*`-Tokens. Es ändern sich auch die Wortmarke (App, Prototyp), das Bon-Logo als Bild, Name und Logos des Claude-Design-Systems und der Skill-Name `flovu-design-system`. Umgesetzt wird das in AP-167, AP-171 und AP-168.
