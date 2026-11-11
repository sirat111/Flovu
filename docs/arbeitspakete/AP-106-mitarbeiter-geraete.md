# AP-106 · Inhaber: Mitarbeiter und Geräte

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat (2026-11-09, Bau-Kette Inhaber)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette)
- **Phase:** Sichern
- **Rang:** 2.18 — Notwendigkeit: Personen und Geräte ohne Entwickler verwalten; Schreib-Routen stehen schon
- **Epic:** AP-098
- **In Arbeit seit:** 2026-11-09 · **Fertig am:** 2026-11-11

## Ziel

> Als Inhaber will ich Personen anlegen, ihre PIN setzen, sie deaktivieren und Geräte sperren, damit nur Berechtigte an die Annahme kommen.

**Vorführung:** Eine Person anlegen, PIN setzen, deaktivieren; ein Gerät sperren; der Inhaber selbst lässt sich nicht deaktivieren.

## Einordnung

- **Berührt:** ADR 0025 · Routen `/users`, `/devices` (vorhanden) · Prototyp `inhaber-mitarbeiter`
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** „Wieder aktivieren“ einer Person (Backend fehlt); neuer Weg, wie ein Geräte-Token aufs Gerät kommt, falls es keinen gibt

## Abnahmekriterien

- [x] 1 · Lese-Routen für Personen und Geräte, nur Inhaber, Zwei-Tenant-Test
- [x] 2 · Seite: Person anlegen, PIN setzen (4 bis 6 Ziffern), deaktivieren; Gerät sperren; der Inhaber bleibt aktiv
- [x] 3 · Ganzer Bildschirm gegen den Prototyp abgeglichen, hell und dunkel, 360 bis 1280 px ohne Überlauf; bei der Vorführung 2026-11-11

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | Bau-Agent + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility`, `fluvo-multi-tenant` | Bauen |
| 4 | `code-reviewer`, `react-reviewer`, `tenant-isolation-guard`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `/verify`, `code-erklaerer` | Verifizieren, Sichern |

## Schritte

1. Lese-Schemas `StaffPeopleResponse` und `StaffDevicesResponse` in `packages/schemas` (Name, Rolle, aktiv, ob PIN gesetzt; Gerät mit Art, Name, eingerichtet am, gesperrt am) — nie PIN, Hash oder Token.
2. Lesefunktionen `listStaffPeople`, `listStaffDevices` im Kern (unter `withTenant`, Zeitstempel über `toIso`), mit Zwei-Tenant-Test auf Abfrageebene.
3. Routen `GET /users` und `GET /devices` in `staff-admin.ts`, nur Inhaber, Antwort vor dem Senden geprüft; Tests zuerst: Rollen-Gate, ohne Sitzung 401, Zwei-Tenant, keine Geheimnisse in der Antwort.
4. API-Client `owner-staff.ts` in der App (wie `owner-day`/`owner-menu`, mit Transport-Signal), Tests zuerst.
5. Seite `/inhaber/mitarbeiter` (`OwnerStaff.tsx`) nach Prototyp: Personen, Geräte, Blätter „Person anlegen“, „PIN setzen“, „Deaktivieren?“, „Gerät einrichten“ (Geräte-Code einmalig zeigen, ADR 0037 D2), „Gerät sperren?“; offline/gestört gesperrt mit Grund. Tests zuerst.
6. Adresse und Ansicht `staff` in `view-url.ts`, Kachel auf der Übersicht, Verdrahtung `OwnerPages`/`OwnerArea`/`App.tsx`.
7. Prüfläufe `pnpm typecheck`, `lint`, `check:traces`, `check:docs`, `depcruise`, `format:check`, `test`; Abgleich gegen den Prototyp hell/dunkel 360–1280 px.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (Schritte 1–7); freigegeben durch Sirats Bau-Kette vom 2026-11-09
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Modul `OwnerStaff`/`owner-staff` fehlte, `view-url` ohne `staff` (TypeError), Kachel fehlte; DB-Tests `staff-reads` (Kern, Route) laufen nur in der CI
- [x] 3 · Bauen — Tests grün (6410), typecheck, lint, traces, docs, depcruise, format grün; Browser-Abgleich mit dem Prototyp steht aus
- [x] 4 · Prüfen — `code-reviewer`, `security-reviewer`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect`, `compliance-guard` (ohne Vorwissen); zwei Blocker behoben (Idempotenz beim Anlegen von Person und Gerät, Geräte-Code vorlesbar); dazu Drossel, Server lehnt Sperren des eigenen Geräts ab, Folgen der Rückfragen verknüpft
- [x] 5 · Verifizieren — `pnpm audit --prod` ohne Befund, keine Geheimnisse und keine NUL-Bytes im Diff; CI mit `pnpm test:db` grün
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-11

## Braucht von Sirat

Geklärt 2026-11-09: Geräte-Code ohne QR per Kopieren; der Server lehnt das Sperren des eigenen Sitzungsgeräts ab (`own_device`); „Wieder aktivieren“ kommt als eigenes Paket.

## Ergebnis

Personen und Geräte lesen, anlegen, PIN setzen, deaktivieren, sperren; offen: „Wieder aktivieren“ (noch ohne AP).
