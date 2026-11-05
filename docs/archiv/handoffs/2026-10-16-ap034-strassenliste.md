# Übergabe 2026-10-16 · AP-034 Straßenliste fertig, dazu AP-031 und AP-033 aus dem 15.10.

Sitzung: Jarvis mit Sirat (15.–16.10.) · Zweig vor dem Commit: `main` mit ungespeicherten Änderungen, Stand `e15579e` (Merge von PR #2, AP-030) · Vorgänger: [2026-10-15-ap029-aufraeumen.md](2026-10-15-ap029-aufraeumen.md)

## Erledigt

**Geprüft (Jarvis selbst: Befehle ausgeführt, Dateien gelesen)**

- **AP-034 fertig (geprüft)** — Straßenliste: Tabelle `streets` (Migration 0011, Ausnahme ohne `tenant_id` nach ADR 0029), Import aus CSV (`@fluvo/db/maintenance`), Suche `findStreetSuggestions` nur in PLZ der eigenen Lieferzonen, Werkzeug `tools/osm-streets` (OpenStreetMap über Overpass → CSV). Vorführung `pnpm demo` Abschnitt 17 von Sirat bestätigt am 16.10.
- **SOLLTE-Punkt des `security-reviewer` behoben** (Sirats Wahl): Das Werkzeug liest eine Overpass-Antwort höchstens bis 64 MiB (`read-limited-json.ts`). Test zuerst rot (Modul fehlte), dann grün; Review `code-reviewer` ohne Vorwissen: Blocker keine, SOLLTE keine.
- **Phase 5:** `pnpm check` grün (unit 600, db 850), `pnpm audit --prod` 0 Lücken, `pnpm demo` Exit 0.
- **Doku:** AP-034 (Ergebnis, Kriterien, Zyklus), Übersicht `docs/arbeitspakete/README.md` (WIP 0 von 2), Roadmap (AP-030 auf `main` korrigiert, AP-033/034 eingetragen), Q6 ergänzt — Diff-Statistik und Stichproben angesehen.
- **AP-031** (Annahme-Bausteine, ADR 0027 Nachtrag) und **AP-033** (OSM-Machbarkeitstest) stehen laut AP-Dateien auf `fertig (geprüft)` vom 15.10. — sie hatten noch keine eigene Übergabe; sie gehen mit diesem Commit auf GitHub.

**Ungeprüft**

- `docs/code-uebersicht.md` von `code-erklaerer` nachgezogen (Straßenliste, Glossar, Testzahlen) — Bericht gelesen, Inhalt nicht Zeile für Zeile.
- CI auf GitHub für den neuen PR steht noch aus.

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| Gemeinsame Straßentabelle ohne `tenant_id`, `fluvo_app` nur lesend | Sirat 15.10. | **0029** |
| Import über CSV + eigenes Werkzeug, Ortsteil vorerst nur aus OSM, keine HTTP-Route in AP-034 | Sirat 15.10. (E2, E3, E5) | AP-034 |
| ODbL: „nur interner Gebrauch" trägt nicht sicher → offene Frage, kein Bau-Blocker | 15.10. | Q57 |
| SOLLTE beheben statt akzeptieren: Antwortgröße ≤ 64 MiB, darüber Abbruch ohne Wiederholung | Sirat 16.10. | — (Detail, im AP) |

## Geänderte Dateien (die wichtigsten)

- `packages/db/migrations/0011_streets.sql`, `packages/db/src/schema/streets.ts`, `packages/db/src/maintenance/`
- `packages/schemas/src/street.ts`, `street-csv.ts` · `packages/core/src/street-suggestions.ts`
- `tools/osm-streets/` (inkl. neu `src/read-limited-json.ts` + Test)
- Tests: `packages/db/test/streets-*.db.test.ts`, `import-streets-rollback.test.ts`, `no-maintenance-in-runtime.test.ts`, RLS-Katalog, Grants-Matrix
- `apps/api/demo/demo.ts` (Abschnitt 17)
- `docs/decisions/0029-strassenliste-ohne-tenant-id.md`, `docs/arbeitspakete/AP-031…035`, `docs/konzept/oberflaechen/` (Design-System, Kritiken), `docs/roadmap.md`, `docs/open-questions.md`, `docs/code-uebersicht.md`

## Offen / blockiert

- **Q57 (ODbL):** Weitergabepflicht und Pflicht-Hinweis — Anwalt, **vor** der Website-Scheibe.
- **AP-035** Quartals-Aktualisierung (veraltete Straßen entfernen, Streaming) — vorgeschlagen, Code-Ansage fehlt.
- **AP-032** Artikelnummer und Notiz je Position — vorgeschlagen, Code-Ansage fehlt.
- **AP-001** Rufumleitung und **AP-002** Drucker — warten auf Termine am Gerät/beim Piloten.
- **Pilot-Feedback (ADR 0018):** seit dem letzten Zeigen sind AP-027, AP-030, AP-034 fertig — Zeitpunkt für einen Stand beim Piloten.

## Nächster Schritt

1. PR dieser Sitzung (Zweig `feat/ap-034-strassenliste`) — CI abwarten, Sirat merged, danach `main` nachziehen und Zweig löschen.
2. Sirat wählt die nächste Bau-Scheibe aus `docs/arbeitspakete/README.md` (oben nach Rang): Kandidaten AP-032 oder das Adressfeld in der Annahme-Oberfläche (nutzt `findStreetSuggestions`, braucht ein neues AP mit Entwurf aus AP-031 und Quellenhinweis „© OpenStreetMap-Mitwirkende"). Für die gewählte Scheibe: AP anlegen bzw. freigeben lassen, dann `/plan`.

## Retrospektive

- **Gut:** Der Prüfzyklus hat gegriffen — zwei echte Blocker (Overpass-Abbruch als „0 Straßen") in Phase 4 gefunden, nicht im Betrieb.
- **Gebremst:** `pnpm check` scheiterte zuerst an der nicht laufenden Datenbank (Docker Desktop aus); außerdem fehlte für AP-031/033 eine eigene Übergabe am 15.10.
- **Ändern:** Docker-Status prüft der Sitzungs-Hook künftig gleich zu Beginn mit (Vorschlag, klein — kein ADR nötig). WIP-Limit eingehalten (max. 1 in Arbeit); keine Konzept-Zeitbox überschritten.
