# AP-122 · Erfassungsvorlage und Umwandler Excel → CSV

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-11 · **Zuletzt geändert:** 2026-12-08
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-08 (mit AP-118, ohne Freigaben je Phase)
- **Phase:** —
- **Rang:** 2.284 — Risiko: sechs CSV-Exporte von Hand je Kunde sind fehleranfällig (falsches Blatt, falsche Kodierung)
- **Epic:** AP-118
- **In Arbeit seit:** 2026-12-08 · **Fertig am:** 2026-12-08

## Ziel

> Als Betreiber will ich jeden Kunden in derselben Excel-Vorlage erfassen und sie mit einem Schritt in die CSV-Dateien des Imports umwandeln, damit Format und Kodierung immer stimmen.

Die Vorlage hat feste Blätter und Spalten (Stammdaten, Kategorien, Gerichte, Extras, Pflichtauswahl, Lieferzonen, Öffnungszeiten, Offene Fragen), Legende, Farben und erfundene Beispielzeilen. Ein Umwandler schreibt daraus die CSV-Dateien in UTF-8 in den Kunden-Ordner.

**Vorführung:** Sirat füllt eine Kopie der Vorlage mit einem erfundenen Restaurant, wandelt sie um und sieht den Probelauf von `pnpm onboard` ohne Fehler.

## Einordnung

- **Berührt:** `typescript.md` (neue Abhängigkeit nur mit Rückfrage), AP-119/AP-121 (Spalten der CSV-Dateien sind dort festgelegt — die Vorlage folgt ihnen).
- **Business Brain:** keine Annahme berührt.
- **Nicht Teil:** Lesen von `.xlsx` im Produkt (entschieden: CSV).

## Abnahmekriterien

- [x] Vorlage im Repo, nur erfundene Daten, Spalten exakt wie die Importformate (geprüft: Test „uses exactly the columns the import knows“, Vorlage byte-gleich).
- [x] Umwandler erzeugt alle CSV-Dateien in UTF-8 und prüft vorher die Kopfzeilen (geprüft: Tests und Probe mit erfundenem Imbiss).
- [x] Der Umwandler läuft nur lokal und gehört nicht zur ausgelieferten App (geprüft: Regel `no-tools-in-runtime` in dependency-cruiser, nicht im Docker-Build).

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

- [x] 1 · Planen — Abkürzung: Sirat hat am 2026-12-08 angesagt, AP-118 „ohne meine Freigaben“ fertigzustellen: kein Plan zur Freigabe vorgelegt, Phasen 2–5 laufen trotzdem vollständig. Werkzeug von Sirat entschieden 2026-12-08: ohne neue Bibliothek (eigener ZIP- und XML-Leser auf `node:zlib`)
- [x] 2 · Testen zuerst — Tests je Baustein (ZIP, XML, Lesen, Vorlage, Umwandeln, Ablauf, Füllen) vor dem Code, rot wegen fehlender Module; der Rundweg-Test Vorlage → CSV → Prüfregeln des Imports entstand erst nach dem Code
- [x] 3 · Bauen — `tools/onboard-sheet` mit `onboard:template`, `onboard:fill`, `onboard:convert`; Vorlage `docs/vorlagen/erfassung/erfassungsvorlage.xlsx`; Vorführung `pnpm demo:onboarding:throwaway`; Tests grün, keine Hook-Blockade
- [x] 4 · Prüfen — vier Prüfer ohne Vorwissen, danach Nachprüfung durch `code-reviewer`; behoben: Schreiben in den Ordner jetzt alles oder nichts, Beispielzeilen auch ohne Markierung erkannt, Text, der als Formel liefe, abgelehnt, Grenzen gegen präparierte Dateien (Textlänge, Knoten, Blätter), ausgeblendete Blätter, Zeilen und Spalten sowie verbundene Zellen abgelehnt, Pfade in jedem Git-Repo abgelehnt; Blocker: keine offen
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (2026-12-08); `pnpm audit --prod`: drei bekannte Meldungen in `@fastify/static` → `glob` der API, nicht aus diesem Paket (es bringt keine fremde Abhängigkeit mit); Abdeckung: Tests für Lesen, Schreiben, Umwandeln, Füllen, Ablauf, Repo-Pfade und den Rundweg bis zu den Prüfregeln des Imports
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-08 (`pnpm demo:onboarding:throwaway` und eigene Vorlage in Excel); Code-Übersicht nachgezogen

## Braucht von Sirat

- ~~Code-Ansage~~ — erteilt 2026-12-08.
- ~~Werkzeug für den Umwandler~~ — entschieden 2026-12-08: ohne neue Bibliothek.
- ~~Vorführung~~ — bestätigt 2026-12-08.

## Ergebnis

Werkzeug `tools/onboard-sheet` mit `onboard:template`, `onboard:fill`, `onboard:convert`, ohne fremde Bibliothek; Vorlage unter `docs/vorlagen/erfassung/`. Der Umwandler schreibt alles oder nichts und lehnt Beispielzeilen, formelartigen Text, ausgeblendete oder verbundene Zellen, offene Fragen und Pfade in einem Repo ab. Offen: nichts in diesem Paket.
