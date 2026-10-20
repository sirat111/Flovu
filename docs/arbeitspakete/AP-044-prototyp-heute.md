# AP-044 · Prototyp: Annahme · Heute (alle Bestellungen des Tages)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-19 · **Zuletzt geändert:** 2026-10-19
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** K10
- **Entsteht Code?** nein (Prototyp)
- **Phase:** —
- **Rang:** 4.24 — Nutzen: die Annahme findet jede Bestellung des Tages, auch erledigte (Rückfrage „Wo bleibt meine Bestellung?“)
- **Epic:** AP-038
- **In Arbeit seit:** 2026-10-19 · **Fertig am:** 2026-10-19

## Ziel

> Als Annahme will ich alle Bestellungen des heutigen Geschäftstags sehen und durchsuchen, auch gelieferte, stornierte und nie abgeholte, damit ich jede Rückfrage beantworten kann.

Zweiter Reiter „Heute“ in der Navigationsleiste: Anzahlen als Filter, Suche (Nummer, Name, Straße, Ende der Rufnummer), Art-Filter, Liste (neueste zuerst; Tablet quer als Tabelle), Detailblatt mit Verlauf. Offene Bestellungen werden in der Übersicht bearbeitet, „Heute“ zeigt nur.

## Einordnung

- **Berührt:** FA-06 (Übersicht), FA-16 (Geschäftstag, Tagesabschluss), K3 (Zustände), K5 `order_events` (Verlauf), ADR 0033 (keine Summen zum Kassieren) · Backend: keine Lese-Route für Bestellungen des Geschäftstags, kein Verlauf mit Namen
- **Business Brain:** —
- **Entscheidungen Sirat 2026-10-19:** Reiter wie vorgeschlagen; keine Tagessumme für die Annahme (nur Anzahlen; Summen gehören in den Tagesabschluss des Inhabers). „Bon nachdrucken“ vorerst nicht (Druckweg offen, AP-002).
- **Nicht Teil dieses Pakets:** Tagesabschluss (Scheibe 8), Inhaber-Protokoll, Nachdruck, Produktionscode

## Abnahmekriterien

- [x] Reiter „Heute“ in der Leiste; Liste aller Bestellungen des Geschäftstags, neueste zuerst; Stand immer als Wort
- [x] Anzahlen als Filter (alle, offen, erledigt, storniert, nicht abgeholt/zugestellt), Art-Filter, Suche
- [x] Detailblatt mit Verlauf; offene Bestellungen führen in die Übersicht
- [x] Zustände: normal, Suche mit und ohne Treffer, leer, offline, Detail
- [x] Übersicht: „Erledigt heute“ unten wird zum Verweis auf „Heute“
- [x] Prüfungen wie in AP-038 (Kontrast, Überlauf, Tippziele bei 1280/800/390/360, hell und dunkel; `a11y-architect`)
- [x] Sirat hat die Seite gesehen und bestätigt (2026-10-19)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + Skill `fluvo-design-system` | Seite aus Bausteinen entwerfen |
| 2 | `a11y-architect` | Barrierefreiheit |
| 3 | Sirat | Durchsicht und Bestätigung |

## Braucht von Sirat

- Durchsicht (2026-10-19).

## Ergebnis

Abgenommen von Sirat am 2026-10-19 („Passt beides.“).

- **Bausteine übernommen (Sirat 2026-10-19):** „Meldung mit Rückgängig“ (`toast--undo`, Toast-README und Vorschau) und die zweite Ansicht „Heute“ in der Navigationsleiste (NavBar-README und Vorschau) — im Repo `design-system/bausteine.css` und im Artifact „fluvo Fokus“ Version 8, Referenz-Screen auf den Stand der Übersicht gebracht; Repo ↔ Artifact maschinell gleich, `kontrast.mjs` grün.

- **Seite** `prototyp/annahme-heute/`, zweites Symbol (Kalenderblatt) in der Navigationsleiste. Kopf mit Geschäftstag („Geschäftstag seit 17:00“), Überschrift „Bestellungen heute“, Anzahlen als Filter (Alle · Offen · Erledigt · Storniert · Nicht abgeholt oder zugestellt), Suche (Nummer, Name, Straße, Ende der Rufnummer ab 3 Ziffern; Feld bleibt beim Tippen stehen), Bestellart. Liste als Tabelle, neueste zuerst: Nr. · Eingang · Art (mit „KI“) · Kunde und Adresse · Stand als Wort mit Zeit oder Grund · Summe. Schmal (< 760 px) wandern Eingang und Art in die Kundenspalte; Handy: feste Spaltenanteile, Arten-Umschalter zweizeilig.
- **Detailblatt** mit Stand, **Verlauf** (eingegangen über die KI oder von Hand angelegt, quittiert/Bon gedruckt, geändert, geliefert/übergeben/storniert mit Grund — jeweils Uhrzeit und Person), Positionen, Summe, Kunde. Offene Bestellungen: „In der Übersicht bearbeiten“ (öffnet dort das Detailblatt über `?open=`); erledigte: Hinweis, dass Ändern nur offen geht und Storno aus dem Endzustand nur der Inhaber kann.
- **Übersicht:** Der eingeklappte Fuß „Erledigt heute“ ist jetzt ein Verweis „Erledigt heute: 11 · alle 18 von heute ansehen“. Beendetes und Quittiertes merkt sich die Sitzung (Prototyp), damit „Heute“ es zeigt.
- **Daten:** erledigte Bestellungen haben jetzt Kunde, Positionen, Eingang und Ende (vorher nur Nummer, Summe, Zeit); eine davon „geändert“, eine „nicht abgeholt“, eine storniert.
- **Lücken im Backend** (markiert): Lese-Route „Bestellungen des Geschäftstags“ mit Suche und Filter; Verlauf aus `order_events` mit Namen statt IDs.
- **Geprüft:** maschinell 2 Themen × 4 Breiten × 6 Zustände (48 Ansichten, 3508 Texte): Tabelle und Werkzeuge waren auf dem Handy zu breit (Raster ohne `minmax(0, 1fr)`, lange Filter, „Mitnehmen“ abgeschnitten) — behoben; sonst Tippziele ≥ 44 px, Schrift ≥ 15 px, Kontrast ≥ 4,5:1.
- **`a11y-architect`:** kein Blocker; umgesetzt: Nummer als Zeilenkopf (`th scope="row"`), Ansagen einheitlich mit Einzahl („1 Bestellung“, „Keine Bestellung“), Filter-Knöpfe mit Namen samt Anzahl. Tabellen-Semantik, ausgeblendete Spalten, Dialog-Fokus und Suchfeld waren bereits in Ordnung.
- **Für die Durchsicht:** Auf dem Handy nehmen Filter und Suche fast den ersten Bildschirm ein; denkbar wären einklappbare Filter.
