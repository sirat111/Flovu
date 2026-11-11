# AP-104 · Öffnungszeiten und Ausnahmen pflegen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** Sichern
- **Rang:** 2.16 — Notwendigkeit: Öffnungszeiten steuern Annahme, Vorbestellung und später die KI (Q15)
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-09 · **Fertig am:** 2026-11-11

## Ziel

> Als Inhaber will ich meine Wochenzeiten mit mehreren Fenstern und Ausnahmen wie Urlaub oder Feiertag selbst pflegen, damit niemand außerhalb der Öffnungszeit bestellt.

**Vorführung:** Eine Mittagspause, ein Fenster über Mitternacht und einen Feiertag eintragen; bei einer betroffenen Vorbestellung erscheint die Warnung mit Liste, nichts wird storniert.

## Einordnung

- **Berührt:** FA-18 · [OFFEN] Q47, Q43 (Zeitzone) · Kern `opening-hours-rule`, `opening-state` · Prototyp `inhaber-oeffnungszeiten`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Automatisches Stornieren betroffener Vorbestellungen (bewusst nie)

## Abnahmekriterien

- [x] 1 · Pflegebefehle für Wochenregel und Ausnahmen mit den Regeln aus Q47 (Tagesgrenze in keinem Fenster, keine Überschneidung); Rechte per neuer Migration
- [x] 2 · Routen nur für den Inhaber, Zwei-Tenant-Tests, Event je Änderung
- [x] 3 · Warnung mit Liste betroffener Vorbestellungen vor dem Speichern
- [x] 4 · Seite: Woche mit Zeitbalken und „heute“, Ausnahmen
- [x] 5 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; bei der Vorführung 2026-11-11

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Tests |
| 3 | Bau-Agent + Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-design-system`, `fluvo-accessibility` | Bauen |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

1. Schemas: Pflege-Eingaben (Fenster eines Wochentags setzen, Ausnahme eintragen, Ausnahme entfernen) mit bestätigten Vorbestellungen, Route-Bodies, Antworten (`preorders_affected` mit Liste, `invalid_windows` je Fenster, `closure_overlap`), Leseweg `GET /opening-hours`; neue Ereignisarten `opening_hours.changed`, `closure.added`, `closure.removed`
2. Migration 0025: `archived_at` an `opening_hours` und `closures`, `created_by` an `closures` (wer eingetragen hat); Grants nur mit dem Befehl: INSERT + UPDATE nur `archived_at`, kein DELETE
3. Tests zuerst (rot): reine Regel (Tagesgrenze in keinem Fenster, keine Überschneidung auch über Mitternacht und Wochentage, Von ≠ Bis), Kern-Befehle gegen PostgreSQL (Rollen, Ereignis je Änderung, Warnung mit Liste, Bestätigung, nichts storniert, Zwei-Tenant), Grant-Matrix, Routen (nur Inhaber, fremde ID → 404 ohne Wirkung), Seite und API-Client
4. Reine Regel und Kern-Befehle; Ersetzen der Fenster und Entfernen einer Ausnahme heißt archivieren
5. Alle Lesewege (`readOpeningRules` für Öffnungsstand, Vorschau, Zeitwahl, Umplanen) überspringen archivierte Zeilen
6. Routen `apps/api/src/routes/owner-opening-hours.ts` (Inhaber-Gate, Zod, `withTenant`, Drossel der Pflege)
7. Seite `/inhaber/oeffnungszeiten` (Woche mit Zeitbalken und „heute“, Blatt je Tag, Ausnahmen, Warnung mit Liste) und Kachel auf der Übersicht
8. Prüfläufe `typecheck`, `lint`, `check:traces`, `check:docs`, `depcruise`, `format:check`, `test`, Kontrast; DB-Tests laufen in der CI

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor; freigegeben durch Sirats Bau-Kette vom 2026-11-09
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Schemas, reine Regel, API-Client, Seite, Kachel, Adresse 43 rot (Exporte, Module, Ansicht `hours` und Kachel fehlten); Kern-, Grant- und Routen-Tests gegen PostgreSQL geschrieben, laufen nur in der CI (lokal keine `.env`)
- [x] 3 · Bauen — `pnpm test` grün (6735), `typecheck`, `lint`, `check:traces`, `check:docs`, `depcruise`, `format:check`, Kontrast grün; DB-Tests offen bis zur CI
- [x] 4 · Prüfen — `code-reviewer` (inkl. Mandantentrennung), `database-reviewer`, `a11y-architect` (inkl. React-Muster) ohne Vorwissen, Blocker: keine; nachgebessert: Tests zur Zeitumstellung, Fehler auch am Feld „Bis“, `aria-busy`, Abhängigkeit der Tenant-Sperre sichtbar und getestet
- [x] 5 · Verifizieren — Kontrast grün, `pnpm audit --prod` ohne Befund, keine Geheimnisse und keine NUL-Bytes im Diff; CI mit `pnpm test:db` grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-11

## Braucht von Sirat

—

## Ergebnis

Wochenzeiten mit mehreren Fenstern und Ausnahmen pflegbar (Migration 0025); betroffene Vorbestellungen nur gewarnt, nie storniert.
