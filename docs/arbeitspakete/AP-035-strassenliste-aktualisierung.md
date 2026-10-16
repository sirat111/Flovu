# AP-035 · Straßenliste aktuell halten: Quartals-Aktualisierung aus OpenStreetMap

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-15 · **Zuletzt geändert:** 2026-10-15
- **Herkunft:** Vorschlag Jarvis — Befunde der Prüfrunde 1 von AP-034 (`database-reviewer`, `silent-failure-hunter`), dort bewusst ausgeklammert; Auftrag Sirat 2026-10-15 („Folge-AP planen")
- **Roadmap-Schritt:** 2 (Vorbereitung manuelle Annahme) · berührt Q6, Q57
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 4.16 — Notwendigkeit: Ohne Aktualisierung veraltet die Liste (neue Straßen fehlen, entfallene bleiben stehen); dringend erst, wenn mehr als ein Liefergebiet eingelesen ist oder der erste Quartalslauf ansteht
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber von fluvo will ich die Straßenliste vierteljährlich mit einem Lauf auf den neuen Stand von OpenStreetMap bringen, damit Straßenvorschläge an der Annahme vollständig bleiben und keine Straßen vorschlagen, die es nicht mehr gibt.

Danach ersetzt ein Aktualisierungslauf den Stand einer oder mehrerer PLZ vollständig und nachvollziehbar: neue Straßen kommen dazu, entfallene verschwinden, jede Zeile trägt Quelle und Datenstand. Große Dateien (bis ganz Deutschland) lassen sich einlesen, ohne alles im Speicher zu halten.

**Vorführung** (nur bei Code): `pnpm demo` zeigt für ein Beispiel-Liefergebiet einen zweiten, geänderten Stand — eine Straße kommt dazu, eine verschwindet, Datenstand je Straße aktualisiert — und dass die Vorschläge während des Laufs nie leer oder halb sind.

## Einordnung

- **Berührt:** [FEST] Regel 6 über ADR 0029 (Ausnahme bleibt eng: nur der Importer schreibt; eine **Lösch- oder Ersetzungs-Policy** für die Importer-Rolle ist eine Erweiterung dieser Ausnahme → kurz mit `architect`, ggf. Nachtrag zu ADR 0029) · Regel 10 (Quelle austauschbar, CSV-Zwischenformat bleibt) · Migration 0011 ist dann eingecheckt → Änderungen nur per **neuer** Migration · [OFFEN] Q6 · Q57 (ODbL: Quelle/Stand je Zeile als Herkunftsnachweis; Lizenz-Klärung vor Website)
- **Business Brain:** keine Seite betroffen
- **Nicht Teil dieses Pakets:** automatischer Zeitplan (Cron/Job) — der Lauf bleibt manuell · Ortsteil räumlich über PostGIS · Hausnummern · Adressfeld/Oberfläche · HTTP-Route · der „Bistr"-Präfix-Fall (bekannte Grenze aus AP-034)

## Ausgangslage (aus AP-034, `tools/osm-streets/README.md` „Bekannte Grenzen")

1. **Erneutes Einlesen fügt nur hinzu.** Entfallene Straßen bleiben für immer. Zudem gibt es wegen FORCE RLS **keine** UPDATE-/DELETE-Policy — selbst der Importer kann heute nichts entfernen; nur `TRUNCATE` durch den Eigentümer ginge, und das ist nirgends vorgesehen.
2. **`imported_at` heißt „erstmals gesehen".** Taugt weder als Datenstand noch zur Erkennung veralteter Zeilen.
3. **`source` ist fest `openstreetmap`.** Die CSV hat keine Quellen-/Stand-Spalte; die Zusage aus ADR 0029 („Quelle und Stand je Zeile") ist nicht verdrahtet.
4. **Alles im Speicher, eine Transaktion.** Für einzelne Liefergebiete unkritisch; für ganz Deutschland (geschätzt 1–1,5 Mio. Zeilen) speicher- und WAL-lastig und blockiert Autovacuum über die ganze Laufzeit.
5. **Ganz Deutschland** geht mit dem Overpass-Werkzeug nicht sinnvoll (öffentliche Server, je PLZ 20–60 s). Dafür bräuchte es den Geofabrik-Auszug und einen Parser bzw. `osmium` → **neue Abhängigkeit oder externes Werkzeug, Rückfrage nötig**.

## Entscheidungen für Sirat (in Phase 1 vorbereiten, nicht hier entscheiden)

- **E1 · Ersetzen je PLZ oder „zuletzt gesehen"?** (a) Je eingelesener PLZ den Bestand in einer Transaktion ersetzen (Löschen + Einfügen, Leser sehen alt oder neu, nie halb) · (b) `last_seen_at` pflegen und Zeilen entfernen, die im neuen Lauf fehlen. Beide brauchen eine Erweiterung der Schreibrechte des Importers.
- **E2 · Schutz vor Leerlauf:** Darf ein Lauf, der für eine PLZ deutlich weniger Straßen liefert als vorher (z. B. Server-Abbruch, fehlende PLZ-Grenze), den Bestand ersetzen — oder bricht er oberhalb einer Schwelle ab?
- **E3 · Ganz Deutschland jetzt oder je Liefergebiet?** Je Liefergebiet reicht das vorhandene Werkzeug; Deutschland komplett braucht `osmium`/Parser (neue Abhängigkeit).
- **E4 · Datenstand:** Stand der OSM-Daten (Zeitstempel der Quelle) oder Zeitpunkt des Imports je Zeile?

## Abnahmekriterien

Entwurf — wird in Phase 1 mit dem Plan festgezogen.

- [ ] Ein Aktualisierungslauf für eine PLZ fügt neue Straßen hinzu und entfernt entfallene; ein zweiter Lauf mit derselben Datei ändert nichts.
- [ ] Während des Laufs liefert die Suche für diese PLZ entweder den alten oder den neuen Stand — nie eine leere oder halbe Liste (Test).
- [ ] Ein Lauf, der für eine PLZ auffällig weniger Straßen liefert, bricht laut ab und lässt den Bestand unverändert (nach Entscheidung E2).
- [ ] Jede Zeile trägt Quelle und Datenstand aus der Eingabedatei; das CSV-Zwischenformat ist entsprechend erweitert und bleibt quellenneutral (Regel 10).
- [ ] Großes Einlesen hält nicht die ganze Datei im Speicher (Test mit erzeugter großer Datei oder Messung).
- [ ] Rechte bleiben eng: `fluvo_app` weiterhin nur SELECT; nur die Importer-Rolle darf ersetzen/löschen; RLS-Katalog und Grants-Matrix angepasst; Änderungen per **neuer** Migration.
- [ ] Laufbericht nennt je PLZ: neu, entfernt, unverändert — nur Zählungen, keine Werte.
- [ ] `pnpm check` grün; `tools/osm-streets/README.md` „Bekannte Grenzen" nachgezogen.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan in PR-großen Schritten, E1–E4 als Entscheidungspunkte |
| 2 | `architect` | Erweiterung der Schreibrechte des Importers gegen ADR 0029 prüfen; Nachtrag oder neuer ADR; E3 (neue Abhängigkeit) |
| 3 | `tdd-guide` | Tests zuerst: Ersetzen ohne halben Stand, Leerlauf-Schutz, Idempotenz, Rechte |
| 4 | `database-reviewer` + `tenant-isolation-guard` + `silent-failure-hunter` + `code-reviewer` | Prüfen ohne Vorwissen — Migration, Policies, Transaktionen, Fehlerfälle im Lauf |
| 5 | `doc-updater` + `code-erklaerer` | Sichern |

## Schritte

Kommen vom `planner` (Phase 1).

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage für dieses AP (angefragt 2026-10-15).
- Entscheidungen E1–E4 nach dem Plan.
- Voraussetzung: AP-034 ist fertig (geprüft) und eingecheckt.

## Ergebnis

—
