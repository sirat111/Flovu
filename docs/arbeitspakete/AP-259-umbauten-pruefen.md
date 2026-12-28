# AP-259 · Prüfregel: Umbauten der Datenbank nur hinzufügend

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Auftrag Sirat (Audit Dezember, Welle 1)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm des Audits)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.954165 — Risiko: ein Umbau, der etwas entfernt oder verengt, macht den Rückroll unbrauchbar, und nichts prüfte das (ADR 0018)
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-28

## Ziel

> Als Sirat will ich, dass die Prüfkette rot wird, sobald ein Umbau der Datenbank die vorige Programmfassung brechen kann, damit ein Rückroll nach jeder Auslieferung wirklich funktioniert.

Eine Auslieferung tauscht erst die Datenbank, dann das Programm; ein Rückroll tauscht nur das Programm. Die Regel „nur hinzufügen“ stand in ADR 0064 und ADR 0059, aber nichts prüfte sie.

**Vorführung:** Sirat sieht `pnpm check:migrations` grün, dann mit einer Wegwerf-Migration (Pflichtspalte ohne Vorgabewert, entfernte Spalte) rot mit Datei, Zeile, Gefahr und sicherem Weg, dann wieder grün.

## Einordnung

- **Berührt:** [STACK] ADR 0064 §2 und ADR 0059 §10 (werden geprüft, nicht geändert) · kein [FEST], kein [OFFEN]
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets:** Tests der vorigen Fassung gegen die neue Datenbank, das Ausliefer-Skript, `.github/**`, Hooks; keine Migration geschrieben oder geändert

## Abnahmekriterien

- [x] `pnpm check:migrations` ist ein Glied von `pnpm check` und läuft damit in der CI
- [x] Meldet: Entfernen und Umbenennen (Tabelle, Spalte, Typ, Funktion, Sicht, Index, Auslöser), geänderten Spaltentyp, neue Pflichtspalte ohne Vorgabewert, `SET NOT NULL`, `DROP DEFAULT`, neue oder ersetzte CHECK-, UNIQUE- und Fremdschlüssel-Regeln und Auslöser auf bestehenden Tabellen, entzogene Rechte, entfernte, geänderte oder restriktive Zeilen-Regeln, ersetzte Funktionen und Sichten, zusammengesetztes `EXECUTE`, unbekannte Anweisungen
- [x] Erlaubt: neue Tabellen samt eigenen Regeln, optionale Spalten und Spalten mit festem Vorgabewert, Regeln, die nur über eine neue leere Spalte greifen, eine Werteliste, die nur länger wird, entfernte CHECKs und Fremdschlüssel, neu gebaute Indizes ohne UNIQUE
- [x] Ausnahme nur mit Begründung direkt über der Anweisung (`-- rueckroll-ausnahme <regel>: …`, mindestens 20 Zeichen in Worten); alte Fälle bis 0073 in einer abgeschlossenen Liste mit Grund je Eintrag
- [x] Meldung auf Deutsch mit Datei, Zeile, Gefahr und dem Weg in zwei Auslieferungen
- [x] Kommentare, Zeichenketten, Dollar-Zeichenketten, `DO`-Blöcke, Funktionsrümpfe, Groß- und Kleinschreibung, mehrere Anweisungen je Datei gelesen; keine neue Abhängigkeit
- [x] Beleg an einer Wegwerf-Migration: Prüfung rot (Ende 1), nach dem Entfernen grün
- [x] `pnpm check:throwaway` grün am 2026-12-24 (21.955 Unit- und 8.538 DB-Tests)
- [x] CI grün — [Flovu#389](https://github.com/sirat111/Flovu/pull/389)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-multi-tenant`, `fluvo-testlauf` | Regeln für Tabellen, Rechte, RLS; Testläufe |
| 2 | `code-reviewer` | Umgehungsversuche am Zerleger, Code, Tests |
| 3 | `database-reviewer` | Umgehungsversuche mit PostgreSQL-Wissen, Altliste |

## Schritte

1. Tests je verbotener und erlaubter Form, Ausnahmen, Text in Kommentar und Zeichenkette
2. Zerleger und Regeln in `tools/migration-safety/`, Glied in `pnpm check`
3. Altliste mit Grund je Eintrag
4. Doku: `docs/entwicklung.md`, Skill `fluvo-multi-tenant`, Auftrag `database-reviewer`

## Arbeitszyklus

- [x] 1 · Planen — Auftrag liegt vor, **Sirat hat freigegeben** am 2026-12-23 (Verbesserungsprogramm des Audits)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 88 von 123 vor dem Bau, dazu 14, 4, 5, 2 und 6 in den Nachträgen
- [x] 3 · Bauen — 175 Tests grün, `tools/legacy-env/legacy-env.test.mjs` um den neuen Einstieg ergänzt, alle 74 Migrationen grün mit 66 alten Ausnahmen
- [x] 4 · Prüfen — `code-reviewer`, dann `database-reviewer` (ohne Vorwissen), Blocker: einer, behoben
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün im dritten Lauf: erst fehlte der Eintrag der neuen Prüfung im Wächter der Startskripte (nachgetragen), dann lief ein fremder Test zweimal in seine Zeitgrenze (allein grün)
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-28 bestätigt; nichts vorzuführen, Beleg sind die grünen Prüfungen bei GitHub

## Braucht von Sirat

- Nichts mehr. Die Sammelbegründung „vor dem Produktionsstart“ der Altliste stützt sich auf die Journal-Daten und das Produktionsdatum der Roadmap, nicht auf ein Protokoll des Servers.

## Ergebnis

**Entstanden:** `tools/migration-safety/` (`migration-safety.mjs`, `cli.mjs`, `legacy-exceptions.mjs`, Tests), Skript `check:migrations` als Glied von `pnpm check`, Absatz „Umbauten nur hinzufügend“ in `docs/entwicklung.md`, je ein Satz im Skill `fluvo-multi-tenant` und im Auftrag von `database-reviewer`.

**Alte Treffer (66):**

- 44 in den Migrationen 0004 bis 0049: vor dem Produktionsstart entstanden, es gab keine vorige Fassung auf einem Server. Wären sie später gekommen, wären die neuen UNIQUE-Regeln, die entfernten UNIQUE-Regeln (0024, 0034), die geänderten Zeilen-Regeln (0010, 0035, 0049) und die entzogenen Rechte (0028, 0031) echte Rückroll-Fallen gewesen.
- 0057 (11): der einzige echte Verstoß nach dem Produktionsstart. Fünf Pflichtspalten ohne Vorgabewert und sechs Regeln an zwei Betreiber-Tabellen, die einen Tag alt und laut Migration auf dem Server leer waren. Soweit am Repo erkennbar nie ein Problem.
- 0053 (1): höchstens ein aktiver Agent je Restaurant und Rolle. Echte Verengung, ohne Folge, weil das KI-Telefon noch nicht in Betrieb war.
- 0051, 0054, 0059, 0060, 0062, 0064, 0065, 0067 (10): am Text nicht als harmlos erkennbar, fachlich harmlos; Grund je Eintrag in der Liste.

**Was die Prüfung nicht erkennt:** geänderte Daten (`UPDATE`, `DELETE`, `TRUNCATE`); was eine Funktion oder Sicht fachlich tut; Aufrufe schon vorhandener Funktionen; einen geänderten Vorgabewert; SQL außerhalb von `packages/db/migrations/` (Rollen-Skripte); ob eine Begründung stimmt; ob die vorige Fassung wirklich läuft.

**Bewusst streng, also Fehlalarm möglich:** CHECK auf einer neuen Spalte mit Vorgabewert, wenn er keine reine Werteliste ist; Regel vor der Spalte im selben `ALTER TABLE`; `DROP DEFAULT` oder Typwechsel an einer Spalte derselben Migration.

**Prüfer:** `code-reviewer` fand `NOT NULL DEFAULT NULL` (behoben). `database-reviewer` fand `UNIQUE NULLS NOT DISTINCT` direkt an einer neuen Spalte (Blocker, behoben), Vorgabewerte, die leer ausfallen können (behoben: nur feste Werte zählen), eine schwache Begründung zu 0067 (am Repo nachgesehen, Begründung berichtigt) und den häufigsten Fehlalarm, die Werteliste über einer neuen Spalte mit passendem Vorgabewert (jetzt erlaubt).

**Offen:** `apps/api/test/destructive-scripts-pilot-guard.test.ts` lief im zweiten Lauf der Kette zweimal in seine Zeitgrenze von 60 Sekunden und war allein und im dritten Lauf grün; nicht Teil dieses Pakets. Offene Pull Requests mit einer Migration ab 0074 werden nach dem Merge an dieser Regel gemessen.
