# AP-100 · Inhaber: Tagesabschluss

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** Sichern
- **Rang:** 2.12 — Notwendigkeit: der Tag muss abgeschlossen werden können (FA-16); zweiter Wunsch (Sirat)
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-09 · **Fertig am:** 2026-11-11

## Ziel

> Als Inhaber will ich den Tag abschließen und vorher sehen, was noch offen ist, damit am nächsten Morgen nichts Altes herumliegt.

**Vorführung:** Einen Tag mit offenen Bestellungen öffnen, eine davon dort beenden, Zahlen und Storno je Person sehen, den Tag abschließen.

## Einordnung

- **Berührt:** FA-16 · ADR 0033 (Tor ohne Geld) · Prototyp `inhaber-tagesabschluss` · Kern `closeBusinessDay`, `listUnclosedBusinessDays`; `countEndReasonsByActor` entfällt (Zählung je Person nur noch über die Tagesmenge in `readBusinessDayClosing`)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Geld, Kassensturz, Abschluss je Mitarbeiter (ruht, ADR 0033)

## Abnahmekriterien

- [x] 1 · Lese-Route je Geschäftstag: offene Bestellungen, Zahlen, Storno und Nicht abgeholt je Person; Zwei-Tenant-Test
- [x] 2 · Seite zeigt „noch offen“ oder „abgeschlossen“ als eine Sache groß; offene Bestellungen lassen sich dort über die bestehenden Wege beenden
- [x] 3 · Abschließen mit Rückfrage; Ablehnungen des Kerns (noch offen, schon abgeschlossen) als klare Meldung
- [x] 4 · Nicht abgeschlossene Vortage sind erreichbar
- [x] 5 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; bei der Vorführung 2026-11-11

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | Bau-Agent + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility`, `fluvo-multi-tenant` | Bauen |
| 4 | `code-reviewer`, `react-reviewer`, `tenant-isolation-guard`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

1. Schema `BusinessDayClosingResponse` in `packages/schemas` (Geschäftstag, heute oder Vortag, abgeschlossen von wem und wann, offene Bestellungen nur mit Nummer, Art, Eingang und Name wie in der Liste, Tageszahlen wie die Übersicht, Storno und Nicht abgeholt je Person, nicht abgeschlossene Vortage); `DaySummaryResponse` bekommt die nicht abgeschlossenen Vortage für den Hinweis auf der Übersicht
2. Kern: Grenzen eines beliebigen Geschäftstags (`businessDayBoundsForDate`, Einheitstest), `readBusinessDayClosing` über dieselbe Tagesmenge wie Übersicht und „Heute“, Zählung je Person über das jüngste Endereignis der Tagesmenge; DB-Tests mit Zwei-Tenant-Fall, ein künftiger Tag wird abgelehnt
3. Route `GET /api/business-days/closing?date=…` nur für `owner` über `withTenant`, Antwort gegen das Schema geprüft; Routentest (401, 403, 400, 404 für einen künftigen Tag, kein Betrag, Zwei-Tenant)
4. App-Schnittstelle: Lesen und `POST /api/business-days/close` in `api/owner-day.ts`, Ablehnungen typisiert (noch offen, nicht erlaubt, unklar)
5. Adressen `/inhaber/tagesabschluss` (heute) und `/inhaber/tagesabschluss/<Datum>` (Vortag), Zurück-Taste wie bei den übrigen Seiten
6. Seite Tagesabschluss: Stand als eine große Sache, offene Bestellungen mit „Beenden“ über die bestehenden Wege (Rückfrage „als … beenden?“, Grund-Blatt für Storno und Nicht abgeholt), Zahlen, Tabelle je Person; Abschließen mit Rückfrage, Ablehnungen als klare Meldung; offline gesperrt mit Grund
7. Übersicht und Leiste: Kachel und Knopf führen zum Tagesabschluss; Hinweis „Vortag noch nicht abgeschlossen“ mit Weg dorthin, auf Übersicht und Tagesabschluss
8. Komponententests zuerst (rot), dann bauen bis grün, `pnpm check` ohne DB-Lauf
9. Prüfen ohne Vorwissen, `/verify`, PR gegen `main` (Jarvis)

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor; freigegeben durch Sirats Bau-Kette vom 2026-11-09
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 19 Fälle und 2 Dateien (fehlende Module `OwnerClosing`, `api/owner-closing`; `businessDayBoundsForDate`, `pathForOwnerClosing` keine Funktion; Leiste, Kachel und Hinweis noch gesperrt bzw. fehlend); Kern- und Routentest gegen `readBusinessDayClosing` und `GET /api/business-days/closing` vor dem Bau geschrieben, ohne DB-Lauf
- [x] 3 · Bauen — `pnpm test` grün (6434 Tests), Typprüfung, Lint, Spuren, Doku, Modulgrenze, Format grün; `pnpm test:db` lokal nicht möglich (Umgebungsdatei fehlt in der Kopie), läuft in der CI
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `a11y-architect`, `compliance-guard` (ohne Vorwissen); Blocker des `compliance-guard` (Namen je Person gegen FA-16) durch Sirats Entscheidung „Mit Namen“ aufgelöst, ADR 0052; nachgebessert: Tipp-Schutz, Fokus der Rückfrage, innere Offline-Sperre, eine Zählung je Person, schärferer Zwei-Tenant-Test
- [x] 5 · Verifizieren — `pnpm audit --prod` ohne Befund, keine Geheimnisse und keine NUL-Bytes im Diff; CI mit `pnpm test:db` grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-11

## Braucht von Sirat

—

## Ergebnis

Tagesabschluss für heute und offene Vortage, mit Namen je Person (ADR 0052).
