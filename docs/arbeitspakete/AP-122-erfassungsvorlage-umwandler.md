# AP-122 · Erfassungsvorlage und Umwandler Excel → CSV

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-11 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.284 — Risiko: sechs CSV-Exporte von Hand je Kunde sind fehleranfällig (falsches Blatt, falsche Kodierung)
- **Epic:** AP-118
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich jeden Kunden in derselben Excel-Vorlage erfassen und sie mit einem Schritt in die CSV-Dateien des Imports umwandeln, damit Format und Kodierung immer stimmen.

Die Vorlage hat feste Blätter und Spalten (Stammdaten, Kategorien, Gerichte, Extras, Pflichtauswahl, Lieferzonen, Öffnungszeiten, Offene Fragen), Legende, Farben und erfundene Beispielzeilen. Ein Umwandler schreibt daraus die CSV-Dateien in UTF-8 in den Kunden-Ordner.

**Vorführung:** Sirat füllt eine Kopie der Vorlage mit einem erfundenen Restaurant, wandelt sie um und sieht den Probelauf von `pnpm onboard` ohne Fehler.

## Einordnung

- **Berührt:** `typescript.md` (neue Abhängigkeit nur mit Rückfrage), AP-119/AP-121 (Spalten der CSV-Dateien sind dort festgelegt — die Vorlage folgt ihnen).
- **Business Brain:** keine Annahme berührt.
- **Nicht Teil:** Lesen von `.xlsx` im Produkt (entschieden: CSV).

## Abnahmekriterien

- [ ] Vorlage im Repo, nur erfundene Daten, Spalten exakt wie die Importformate.
- [ ] Umwandler erzeugt alle CSV-Dateien in UTF-8 und prüft vorher die Kopfzeilen.
- [ ] Der Umwandler läuft nur lokal und gehört nicht zur ausgelieferten App.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Werkzeug für den Umwandler (siehe „Braucht von Sirat“) |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `security-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Vorlage aus den Importformaten ableiten.
2. Umwandler mit Kopfzeilen-Prüfung.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage (angefragt 2026-11-11).
- Werkzeug für den Umwandler: ein lokales Hilfsskript mit einer Bibliothek zum Lesen von Excel (neue Abhängigkeit, nur auf dem Rechner, nicht in der App) oder Jarvis wandelt im Rahmen des Skills um (AP-123), ganz ohne neues Werkzeug.

## Ergebnis

—
