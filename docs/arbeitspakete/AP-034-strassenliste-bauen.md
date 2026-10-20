# AP-034 · Straßenliste: Tabelle, Import aus OpenStreetMap, Suchabfrage

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-15 · **Zuletzt geändert:** 2026-10-16
- **Herkunft:** Auftrag Sirat (2026-10-15: „leg los mit dem Bauen der Straßenliste"), Grundlage AP-033
- **Roadmap-Schritt:** 2 (Vorbereitung manuelle Annahme) · berührt Q6
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-15
- **Phase:** fertig
- **Rang:** 4.15 — Nutzen: Straßenvorschläge im Adressfeld ohne Aufwand je Restaurant und ohne Kundendaten nach außen (AP-033)
- **Epic:** —
- **In Arbeit seit:** 2026-10-15 · **Fertig am:** 2026-10-16

## Ziel

> Als Mitarbeiter an der Annahme will ich beim Tippen einer Straße nur Straßen aus dem Liefergebiet meines Restaurants vorgeschlagen bekommen, damit ich mich im Stress nicht vertippe und keine Adresse außerhalb der Zonen aufnehme.

Danach gibt es im Server eine gemeinsame Straßenliste (Straße, Ort, Ortsteil, PLZ) aus OpenStreetMap, einen wiederholbaren Import und eine Suchabfrage „Straßen im Liefergebiet dieses Restaurants, die mit … anfangen". Die Oberfläche (Adressfeld) ist nicht Teil dieses Pakets.

**Vorführung:** wird in Phase 1 festgelegt (Entwurf: `pnpm demo` zeigt für ein Test-Restaurant mit Beispiel-PLZ die Vorschläge zu „Haupt…").

## Einordnung

- **Berührt:** [FEST] Regel 6 (Tabelle ohne `tenant_id` — **Ausnahme braucht ADR und Sirats Ja vor dem Bau**) · Regel 10 (Datenquelle austauschbar) · FA-17 (Liste schlägt nur vor, nie Zonen-Autorität) · [OFFEN] Q6 · ODbL-Lizenz (Weitergabepflicht ungeklärt)
- **Business Brain:** keine Seite betroffen
- **Nicht Teil dieses Pakets:** Adressfeld in der Oberfläche · Hausnummern · KI am Telefon · Änderung der Zonenlogik `resolveDeliveryZone`

## Abnahmekriterien

Festgezogen in Phase 1 (2026-10-15). Geprüft über `pnpm check` (DB-Tests) und `pnpm demo` Abschnitt 17.

- [x] ADR zur `tenant_id`-Ausnahme liegt vor und ist von Sirat entschieden (ADR 0029, angenommen 2026-10-15).
- [x] Die Straßentabelle steht als dokumentierte Ausnahme im RLS-Katalog-Test; `fluvo_app` kann nur lesen.
- [x] Ein wiederholbarer Import füllt die Tabelle (Weg A ∪ B aus AP-033) — erneuter Lauf erzeugt keine Dubletten.
- [x] Die Suchabfrage liefert nur Straßen aus den PLZ der Zonen des anfragenden Restaurants (Zwei-Tenant-Test).
- [x] Tippvarianten werden gefunden („str" ↔ „straße", „ss" ↔ „ß", Groß/klein).
- [x] Gleichnamige Straßen erscheinen getrennt mit Ort/Ortsteil und PLZ.
- [x] Keine Personendaten in Tabelle, Logs oder Fehlermeldungen; `pnpm check` grün.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan in PR-großen Schritten |
| 2 | `architect` | ADR-Entwurf `tenant_id`-Ausnahme, Datenquelle und Import-Weg |
| 3 | `tdd-guide` | Tests zuerst (Suche, Zwei-Tenant, Import-Idempotenz) |
| 4 | `code-reviewer` + `database-reviewer` + `tenant-isolation-guard` | Prüfen ohne Vorwissen — neue Tabelle, Abfrage über Tenant-Grenze |
| 5 | `doc-updater` + `code-erklaerer` | Sichern |

## Schritte

Plan von `planner` (2026-10-15), von Jarvis geprüft und um Schritt 2b ergänzt. Jeder Schritt: Tests zuerst, dann Bau, dann Prüfen ohne Vorwissen.

0. **ADR 0029** (`tenant_id`-Ausnahme) — **Sirats Ja ist Tor für alles Weitere**.
1. **Tabelle `streets` + Migration 0011** — ohne `tenant_id`; RLS ENABLE+FORCE, Policy `USING (true)`, `fluvo_app` nur SELECT; vorberechnete Suchspalten (Normalisierung in TS, SQL kann kein NFC); Präfix-Index je PLZ; Unique-Index (Straße + Ort + Ortsteil + PLZ) als Dubletten-Anker. Tests zuerst: RLS-Katalog (`streets` in EXCEPTIONS mit Begründung), Grants-Matrix, Struktur.
2. **Import CSV → Tabelle** — Zeilen mit Zod geprüft, gemeinsame Normalisierung für Import und Suche (str/straße, ß/ss, groß/klein, NFC), idempotent (`ON CONFLICT DO NOTHING`), als Migrator-Rolle, loggt nur Zähler. Tests zuerst: Normalisierung, Doppel-Import ohne Dubletten, gleichnamige Straßen getrennt, kaputte Zeile abgewiesen.
   - **2b (Jarvis). Aufbereitungswerkzeug OSM → CSV** unter `tools/`, getrennt vom Server: Straßen (Weg A ∪ B wie AP-033) über Overpass, Node-`fetch` ohne neue Abhängigkeit, Wiederholung bei Serverfehlern. Erzeugte CSV **nicht** ins Repo (Größe, ODbL). Deutschland komplett über Geofabrik-Datei = späteres Folge-AP (Parser/`osmium`).
3. **Suche `findStreetSuggestions`** — innerhalb `withTenant`, Join auf `delivery_zone_areas` (dessen RLS gibt nur PLZ des eigenen Liefergebiets); Ergebnis immer Straße + Ort/Ortsteil + PLZ. Tests zuerst: Zwei-Tenant, Tippvarianten, gleichnamige Straßen, Grenzstraße je PLZ, zu kurzer Präfix, Restaurant ohne Zonen → leer.
4. **Vorführung in `pnpm demo`** — Test-Restaurant mit Beispiel-PLZ, Mini-Import, Vorschläge zu „Haupt…".
5. *(nicht hier, Empfehlung)* HTTP-Route erst mit dem Adressfeld · Ortsteil räumlich über PostGIS erst, wenn ein Restaurant eine PLZ nach Ortsteilen teilt.

**Entscheidungen Sirat (freigegeben 2026-10-15):** E1 ADR 0029 annehmen · E2 Import über CSV + eigenes Aufbereitungswerkzeug · E3 Ortsteil vorerst nur aus OSM-Angabe, räumlich später · E4 ODbL „nur interner Gebrauch", juristische Klärung offen, kein Bau-Blocker · E5 keine HTTP-Route in diesem AP.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, geprüft von Jarvis, ergänzt um 2b), **Sirat hat freigegeben** am 2026-10-15 — mit E1–E5 (siehe Schritte)
- [x] 2 · Testen zuerst — 5 neue Testdateien + Ergänzungen in RLS-Katalog und Grants-Matrix; 4 Unit- und 10 DB-Fälle rot wegen fehlender Tabelle/Funktion/Modul
- [x] 3 · Bauen — Tabelle `streets` (Migration 0011), Import, Suche `findStreetSuggestions`, Werkzeug `tools/osm-streets`, Vorführung Abschnitt 17 in `pnpm demo`. Abweichung: `osm-streets.test.ts` von `packages/core` nach `tools/osm-streets` verschoben (Jarvis: Kern kennt keine Datenquellen), Inhalt unverändert
- [x] 4 · Prüfen — Runde 1 (`code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter`, `type-design-analyzer`): **2 Blocker** (Overpass-Zeitüberschreitung „remark" als 0 Straßen verschluckt; PLZ mit 0 Straßen fällt nicht auf) → behoben samt SOLLTE (Rollback überdeckt Fehler, CSV-Anführungszeichen/Steuerzeichen, Ortsnamen-Normalisierung ß/ss, Sperrregel `@fluvo/db/maintenance`, verworfene Zeilen laut). Runde 2 (`silent-failure-hunter`, `code-reviewer`, frisch): **Blocker: keine**. Mandantentrennung: kein Leck. Bewusst **nicht** hier: Lebenszyklus der Quartals-Aktualisierung → Folge-AP; „Bistr"-Randfall als bekannte Grenze
- [x] 5 · Verifizieren — typecheck/lint/Prettier/depcruise grün, `pnpm audit --prod` 0, Abdeckung neue Teile 88–97 %; `security-reviewer` 1 SOLLTE (Antwortgröße unbegrenzt) 2026-10-16 behoben (`readJsonWithLimit`, 64-MiB-Grenze), Review ohne Vorwissen 0/0. Abschlusslauf: **`pnpm check` grün (unit 600, db 850)**
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung (`pnpm demo` Abschnitt 17) bestätigt am 2026-10-16; `/handoff`, Doku und Code-Übersicht nachgezogen

## Braucht von Sirat

- `tenant_id`-Ausnahme und Plan: angenommen/erteilt 2026-10-15.
- **E4 neu bewerten (Q57):** Die Annahme „nur interner Gebrauch" trägt laut Lizenz-Recherche **nicht sicher** — Restaurant-Personal sind Dritte. Für dieses AP kein Blocker (keine Oberfläche); Folgen: Tabelle bleibt rein OSM + Quelle/Stand, Quellenhinweis gehört ins spätere Adressfeld, Anwaltsfragen aus Q57 vor der Website-Scheibe klären.

## Ergebnis

- Tabelle `streets` (Migration 0011) als dokumentierte Ausnahme ohne `tenant_id` (ADR 0029); `fluvo_app` nur lesend, im RLS-Katalog- und Grants-Test erfasst.
- Import aus CSV (`@fluvo/db/maintenance`), wiederholbar ohne Dubletten; Aufbereitungswerkzeug `tools/osm-streets` (Overpass, Wiederholung mit Serverwechsel, `remark`-Erkennung, Antwortgröße ≤ 64 MiB).
- Suche `findStreetSuggestions` im Kern: nur PLZ der eigenen Zonen (Zwei-Tenant-Test), Tippvarianten, gleichnamige Straßen getrennt mit Ort und PLZ.
- Stand 2026-10-16: `pnpm check` grün (unit 600, db 850), `pnpm audit --prod` 0, Vorführung bestätigt.
- **Offene Reste:** Lebenszyklus der Aktualisierung (veraltete Straßen, Streaming) → AP-035; ODbL-Weitergabepflicht → Q57 (vor der Website-Scheibe klären); Quellenhinweis gehört ins spätere Adressfeld; „Bistr"-Randfall als bekannte Grenze (README).
