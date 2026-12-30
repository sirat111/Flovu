# AP-119 · Speisekarte importieren (Kern)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-11 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-11 (als AP-118)
- **Phase:** Sichern
- **Rang:** 2.281 — Notwendigkeit: Kern der Onboarding-Strecke; mit ihm wird die Pilot-Karte eingerichtet
- **Epic:** AP-118
- **In Arbeit seit:** 2026-11-11 · **Fertig am:** 2026-12-08

## Ziel

> Als Betreiber will ich die Speisekarte eines Restaurants aus vier CSV-Dateien prüfen und in seine leere Karte schreiben, damit kein Gericht, Preis oder Extra von Hand eingetippt werden muss.

Eine Kern-Funktion liest `kategorien.csv`, `gerichte.csv`, `extras.csv` und `pflichtauswahl.csv`, prüft jede Zelle mit denselben Regeln wie der Inhaber-Bereich und schreibt alles oder nichts über dieselben Kern-Befehle. Aufgerufen wird sie in dieser Scheibe aus Tests; den Befehl für Sirat bringt AP-120.

**Vorführung:** Ein Test-Lauf mit der erfundenen Vorlage zeigt die Fehlerliste einer absichtlich fehlerhaften Datei (Blatt, Zeile, Spalte, Grund), danach den erfolgreichen Import in ein leeres Test-Restaurant und den Sammel-Eintrag im Inhaber-Protokoll.

## Einordnung

- **Berührt:** Regel 9 (nur Kern-Befehle, kein eigenes SQL), Regel 6 (`withTenant` als `fluvo_app`, Zwei-Tenant-Test), Regel 7 (Ereignisse wie bei der Pflege von Hand; Rollback hinterlässt nichts), [OFFEN] Q17 (Akteur „fluvo“ + `menu.imported`). Neuer ADR für den Import-Eingang.
- **Business Brain:** keine Annahme berührt.
- **Nicht Teil:** Befehl und Restaurant-Anlage (AP-120), Lieferzonen/Öffnungszeiten (AP-121), Beschreibung der Gerichte, Bestätigung durch den Inhaber.

## Abnahmekriterien

- [x] Der CSV-Leser nimmt UTF-8 mit und ohne BOM, `;` und `,`, Felder in Anführungszeichen auch mit Zeilenumbruch, und lehnt anderes (z. B. Windows-1252) mit klarer Meldung ab; Zeilennummern entsprechen Excel. — `import-csv.test.ts`
- [x] Probelauf: Alle Fehler kommen auf einmal als `{Blatt, Zeile, Spalte, Grund}` mit Gründen aus einer festen Liste; kein Zelleninhalt in Meldungen oder Logs. — `plan-menu-import.test.ts`, `menu-import-cells.test.ts`
- [x] Beträge werden über den Text in Cent umgerechnet (keine Kommazahlen); 7 %/19 % → `reduced`/`standard`; deutsche Allergen-Namen aus einer einzigen Liste (zieht aus `apps/web-staff` nach `schemas`). — `menu-import-cells.test.ts`; Liste in `packages/schemas/src/allergen.ts`
- [x] Schreiben in einem `withTenant`: Karte sperren, nur wenn leer (auch keine entfernten Kategorien oder Gerichte), dann die Kern-Befehle; jedes erwartbare Scheitern rollt alles zurück. Der Probelauf rollt am Ende immer zurück. — `import-menu.db.test.ts`, `import-menu-abort.db.test.ts`
- [x] Extras mit Aufpreis je Größe und Wahlgruppen werden je Gericht aus den Gruppen der Tabelle angelegt. — `import-menu.db.test.ts`
- [x] Akteur „fluvo“ (System); ein Sammel-Eintrag `menu.imported` (nur Anzahlen) erscheint im Inhaber-Protokoll. — `import-menu.db.test.ts`; dazu trägt der Eintrag die Prüfsumme der Datei
- [x] Zwei-Tenant-Test: Ein Import in A lässt B unverändert. — `import-menu.db.test.ts`
- [x] Vorlage mit erfundenen Zeilen liegt im Repo und dient als Testdaten. — `docs/vorlagen/speisekarte-import/`, `plan-menu-import-template.test.ts`
- [x] `pnpm check` grün. — siehe Phase 5

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | ADR „Speisekarte-Import“ (Eingang, Akteur, Einmal-Quelle) |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst je Schritt |
| 3 | `code-reviewer`, `type-design-analyzer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard` | Prüfung ohne Vorwissen |
| 4 | `doc-updater`, `code-erklaerer` | Doku, Code-Übersicht |

## Schritte

Aus dem Plan von `planner` und `architect` (2026-11-11):

1. CSV-Leser (`schemas`).
2. Zellregeln: Cent, Steuersatz, Allergen-Namen, Fehlerliste (`schemas`).
3. Plan ohne Datenbank: Kategorien, Größen, Gerichte, Preise, Zutaten (`core`).
4. Schreiben in einer Transaktion mit Probelauf (`core`).
5. Extras je Größe und Wahlgruppen (`core`).
6. Sammel-Eintrag `menu.imported` und Anzeige im Inhaber-Protokoll.
7. Vorlage mit erfundenen Zeilen, ADR.

## Arbeitszyklus

- [x] 1 · Planen — Plan von `planner` und `architect`, **Sirat hat freigegeben** am 2026-11-11 (CSV×4, Akteur „fluvo“ + `menu.imported`, Beschreibung nicht importiert)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Leser, Zellregeln, Plan, Import, `menu.imported` fehlten (`… is not a function`, Protokoll-Text `undefined`); Gegenprobe mit eingebauten Fehlern fängt Rundung, Folgefehler, Varianten-Zuordnung, Probelauf und leere Karte
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen: `pnpm check` grün am 2026-11-12
- [x] 4 · Prüfen — `code-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard`, danach Nachprüfung ohne Vorwissen; Blocker (Komma-Zelle als „keine Allergene“, Parameter-Property bricht Node-Loader) behoben; offen keine
- [x] 5 · Verifizieren — nach Merge von `main` am 2026-11-12 `pnpm check` grün (Unit 7857, DB 3169), `pnpm audit --prod` ohne Befund; Abdeckung nur Unit-Projekt (Q34) — vorher: `pnpm check` grün (Unit 7469, DB 3040), `pnpm audit --prod` ohne Befund, `pnpm demo` und Laden über den Node-Loader belegt; neu `erasableSyntaxOnly` in `tsconfig.base.json`; Abbruch-Test ersetzt einen Kern-Befehl durch einen ablehnenden Ersatz (DB echt)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-21, Abschluss bestätigt am 2026-12-08

## Braucht von Sirat

- ~~Freigabe des Plans~~ — erteilt 2026-11-11.

## Ergebnis

Fertig, von Sirat bestätigt am 2026-12-08. CSV-Leser, Prüfregeln, Plan und Schreibweg für Karte, Extras und Wahlgruppen; Sammel-Eintrag `menu.imported`; Vorlage mit erfundenen Zeilen in `docs/vorlagen/speisekarte-import/`. Aufgerufen wird der Import über `pnpm onboard` (AP-120).
