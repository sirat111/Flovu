# AP-099 · Inhaber: Leiste, Profil und Übersicht

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** Sichern
- **Rang:** 2.11 — Notwendigkeit: Rahmen für alle weiteren Inhaber-Seiten; zuerst gewünscht (Sirat)
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-09 · **Fertig am:** 2026-11-11

## Ziel

> Als Inhaber will ich nach der Anmeldung auf einen Blick sehen, wie der Tag läuft, und von dort jede Einstellung erreichen, damit ich nicht suchen muss.

**Vorführung:** Am Handy anmelden, Übersicht mit Stand und Tageszahlen sehen, über Leiste und Kacheln zwischen den Seiten wechseln, im Profil abmelden.

## Einordnung

- **Berührt:** FA-16 (Tageszahlen ohne Geld, ADR 0033) · ADR 0050 · Prototyp `inhaber-uebersicht`, `inhaber-profil`, `shared/inhaber.*`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Abschnitt „Was die Annahme geändert hat“ (kommt mit AP-105); Stand von KI und Annahmestopp (Backend fehlt, siehe AP-098)

## Abnahmekriterien

- [x] 1 · Leiste unten mit den vier Ansichten plus Person wie im Prototyp; Seitenwechsel per Adresse, die Zurück-Taste funktioniert
- [x] 2 · Lese-Route für die Tageszahlen (Bestellungen, offen, Storno, nicht abgeholt) nur für den Inhaber, mit Zwei-Tenant-Test
- [x] 3 · Übersicht zeigt den Stand des Betriebs (geöffnet oder geschlossen aus den Öffnungszeiten), die Tageszahlen und alle Bereiche als Kacheln; noch nicht gebaute Bereiche sind als solche erkennbar
- [x] 4 · Profil-Seite: wer angemeldet ist, Thema, Abmelden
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

1. Schema `DaySummaryResponse` in `packages/schemas` (Tageszahlen ohne Geld, Öffnungsstand „geöffnet bis …“ / „geschlossen, öffnet …“), dazu die Themenwahl des Geräts
2. Kern `readDaySummary`: zählt über dieselbe Tagesmenge wie die Seite „Heute“ (Bestellungen, offen, storniert, nicht abgeholt) und liest den Öffnungsstand aus der vorhandenen Regel; DB-Test mit Zwei-Tenant-Fall
3. Route `GET /api/business-days/today` nur für `owner` über `withTenant`, Antwort gegen das Schema geprüft; Routentest (401, 403, Zwei-Tenant)
4. Adressen der Inhaber-Seiten (`/inhaber`, `/inhaber/speisekarte`, `/inhaber/profil`): Seitenwechsel per `pushState`, Zurück wechselt zwischen den Seiten, erst hinter der ersten Seite meldet Zurück ab
5. Leiste unten (vier Ansichten plus Person); noch nicht gebaute Ansichten sichtbar gesperrt mit Grund
6. Übersicht: Stand des Betriebs als eine große Sache, Tageszahlen, alle Bereiche als Kacheln (Speisekarte als Link, der Rest „noch nicht da“)
7. Profil: angemeldete Person, Thema Auto/Hell/Dunkel (nur dieses Gerät), Abmelden über den bestehenden Weg
8. Komponententests zuerst (rot), dann bauen bis grün, `pnpm check`
9. Prüfen ohne Vorwissen, `/verify`, PR gegen `main` (Jarvis)

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor; freigegeben durch Sirats Bau-Kette vom 2026-11-09
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Oberfläche und Adressen (fehlende Module `OwnerPages`, `OwnerNavBar`, `OwnerOverview`, `OwnerProfile`, `theme`, `api/owner-day`; `pathForOwnerView`/`ownerViewFromPath` keine Funktion); Kern- und Routentest gegen `readDaySummary` und `GET /api/business-days/today` vor dem Bau geschrieben, aber ohne DB-Lauf (siehe unten)
- [x] 3 · Bauen — `pnpm test` grün (6374 Tests), Typprüfung, Lint, Spuren, Modulgrenze, Format grün; `pnpm test:db` lokal nicht möglich (Umgebungsdatei fehlt in der Kopie), läuft in der CI
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `a11y-architect` (ohne Vorwissen), Blocker: keine; Nachbesserung: Doppel-Tipp beim Abmelden gesperrt, Schema unabhängig von der Union-Reihenfolge, Tenant nur einmal gelesen
- [x] 5 · Verifizieren — Kontrast hell und dunkel ok, `pnpm audit --prod` ohne Befund, keine Geheimnisse im Diff; CI mit `pnpm test:db` grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-11

## Braucht von Sirat

—

## Ergebnis

Leiste, Seitenwechsel, Profil und Übersicht mit Tageszahlen (`GET /api/business-days/today`).
