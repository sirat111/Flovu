# AP-103 · Lieferzonen pflegen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** Sichern
- **Rang:** 2.15 — Risiko: heute zeigt sich Fehlpflege erst als Ablehnung beim Kunden (Q47)
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-09 · **Fertig am:** 2026-11-11

## Ziel

> Als Inhaber will ich je Zone Lieferzeit, Gebühr, Mindestwert und Orte selbst pflegen, damit Annahme und KI richtig zusagen.

**Vorführung:** Eine Zone anlegen, Werte ändern, einen Ort hinzufügen (doppelter Ort abgelehnt), Abholzeit ändern; die Annahme rechnet sofort mit den neuen Werten.

## Einordnung

- **Berührt:** FA-17 · [OFFEN] Q47 (Pflegebefehl, wird hier gebaut), Q74 · ADR 0041 · Prototyp `inhaber-lieferzonen`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Tagesänderung der Lieferzeit durch die Annahme (eigenes AP danach), bekannte Lieferorte (FA-24)

## Abnahmekriterien

- [x] 1 · Pflegebefehle im Kern mit den Regeln aus Q47 (keine Zone ohne Gebühr und Mindestwert, kein doppelter Ort); Rechte per neuer Migration
- [x] 2 · Routen nur für den Inhaber, Zwei-Tenant-Tests, Event je Änderung
- [x] 3 · Seite: Zonen als Karten mit drei großen Werten, Orte, Abholzeit; Pflege-Hinweise aus ADR 0041 sichtbar
- [x] 4 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; bei der Vorführung 2026-11-11

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Tests |
| 3 | Bau-Agent + Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-design-system`, `fluvo-accessibility` | Bauen |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

1. Schemas: Pflege-Eingaben (Zone anlegen/ändern/entfernen, Ort hinzufügen/entfernen, Abholzeit), Route-Bodies, Antworten und Leseweg `GET /delivery-zones` mit `incomplete` (ADR 0041); neue Ereignisarten `delivery_zone.*` und `pickup_time.changed`
2. Migration 0024: `archived_at` an Zonen und Orten, Unique-Index der Orte nur für nicht archivierte; Grants nur mit dem Befehl (Q47): Zonen INSERT + spaltenweises UPDATE, Orte INSERT + UPDATE nur `archived_at` (kein DELETE), `tenants.pickup_time_minutes` UPDATE
3. Tests zuerst (rot): Kern-Befehle gegen PostgreSQL (Regeln Q47: Gebühr und Mindestwert Pflicht, kein doppelter Ort, Lieferzeit und Abholzeit auf dem Raster, Ereignis je Änderung, Zwei-Tenant), Grants-Matrix, Routen (nur Inhaber, fremde ID → 404 ohne Wirkung), Seite und API-Client
4. Kern-Befehle in `packages/core/src/delivery-zone-commands.ts`; Entfernen einer Zone = archivieren + ihre Orte archivieren (Bestellungen behalten ihre Zone, Protokoll bleibt)
5. Routen `apps/api/src/routes/owner-delivery-zones.ts` (Inhaber-Gate, Zod, `withTenant`, Drossel der Pflege)
6. Seite `/inhaber/lieferzonen` (Karten mit drei Werten, Orte, Blatt Zone, doppelter Ort, Abholung, Pflege-Hinweise) und Kachel auf der Übersicht
7. Annahme liest dieselben Tabellen (keine Kopie): Test, dass Vorschau und Orte sofort die neuen Werte zeigen
8. Prüfläufe `typecheck`, `lint`, `check:traces`, `check:docs`, `depcruise`, `format:check`, `test`; DB-Tests laufen in der CI

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor; freigegeben durch Sirats Bau-Kette vom 2026-11-09
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Schemas, API-Client, Seite, Kachel, Adresse 48 rot (Exporte, Module, Ansicht `zones` und Kachel fehlten); Kern-, Grant- und Routen-Tests gegen PostgreSQL geschrieben, laufen nur in der CI (lokal keine `.env`)
- [x] 3 · Bauen — `pnpm test` grün (6457), `typecheck`, `lint`, `check:traces`, `check:docs`, `depcruise`, `format:check` grün; DB-Tests offen bis zur CI
- [x] 4 · Prüfen — `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect` (ohne Vorwissen), Blocker: keine; nachgebessert: Transport-Signal, Ort im Ereignis (PLZ, Ortsteil), neue Zone mit mindestens einem Ort, Feldfehler am PLZ-Feld, Fokus der Rückfrage, Kontrastpaar, Ansagen
- [x] 5 · Verifizieren — Kontrast grün, `pnpm audit --prod` ohne Befund, keine Geheimnisse und keine NUL-Bytes im Diff; CI mit `pnpm test:db` grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-11

## Braucht von Sirat

—

## Ergebnis

Zonen und Abholzeit pflegbar (Migration 0024); die Orte je Zone hat AP-109 durch eine PLZ je Zone ersetzt.
