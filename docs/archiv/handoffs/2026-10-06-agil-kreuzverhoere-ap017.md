# Übergabe 2026-10-06 · Agil (ADR 0018), Kreuzverhöre K3/K5 + acht Fälle, AP-017 fertig

Sitzung: Jarvis mit Sirat · Zweig `main` (AP-017 und Doku-Nachzüge **uncommittet**) · Vorgänger: [2026-09-23-ap014-geruest-k3-k5-durchgang.md](2026-09-23-ap014-geruest-k3-k5-durchgang.md)

## Erledigt

**Geprüft (von Jarvis selbst nachgeprüft: Befehle ausgeführt oder gelesen)**
- **Agiles Arbeiten (ADR 0018)** nach Abgleich mit Sirats SE2-Notizen: Kanban mit höchstens 2 APs in Arbeit, Rang je AP, Story-Satz, Epics in Scheiben, Vorführung in Phase 6, Zeitbox 3 Runden je Konzeptstück, Mini-Retro in `/handoff`. `jarvis.md`, CLAUDE.md, Vorlage, Übersicht, `/handoff` angepasst; committet (`2f28fa5`).
- **Agent `code-erklaerer`** + [docs/code-uebersicht.md](../../code-uebersicht.md) (Code in Alltagssprache; nach AP-017 aktualisiert, Unit-Tests vom Agenten selbst gelaufen).
- **Kreuzverhöre, alle mit Sirats Abnahme:** K3 (Runde 56), K5 (57, Leitlinie **ADR 0019** „anpassbar je Restaurant"), FA-05 (58), FA-12 (59), FA-17 (60), FA-18 (61), FA-15 (62), FA-16 (63), FA-11 (64). Damit sind **alle Durchstich-Fälle für AP-017…AP-023 abgenommen**; AP-003/005/007 fertig. K3/K5 + ADR 0019 committet (`a085401`, `0633ca0`).
- **Pilot-Termin 25.09. nachgetragen** (Testprotokoll AP-001, Runde 65): Plan B, Anrufernummer kommt an (nur mit Handy geprüft), ca. 5 s bis Umleitung, keine Karte beim Fahrer, nur DE/EN, keine eigene Steuerberatung, Drucker = Android-Handgerät mit eingebautem 58-mm-Drucker. Klingeldauer/KI-Modus als Einstellung mit Code-Hilfe (FA-13).
- **AP-015 als Epic** in Scheiben AP-017…AP-022 geschnitten (`planner`), dazu AP-023 (Bestellung ändern) und AP-024 (Abschluss je Mitarbeiter/Tagesabschluss); AP-002 umgebaut zu „Druck auf dem Annahme-Gerät"; AP-016 (Cockpit-Durchlaufzeit) vorgeschlagen.
- **AP-017 fertig (geprüft)** — alle sechs Phasen: Plan (`planner` + `architect`), Tests zuerst (rot nachgeprüft), Bau, **vier Prüfrunden** (12 Prüfläufe, am Ende 0 Blocker / 0 Sollte; echte Funde: doppelte Datenform, fehlende Lösch-Schutzprüfung, Idempotenz-Fehldeutung, stiller Test-DB-Rückfall), Phase 5 (92/92 Tests, 91 % Zeilen über alle Tests, `security-reviewer` 0 Blocker), **Vorführung von Sirat bestätigt**. Doku/Skills (`doc-updater`) und Code-Übersicht (`code-erklaerer`) nachgezogen.
- `apps/api` aus Git wiederhergestellt; versehentlicher Ordner `fluvo/` in `.gitignore` (nicht gelöscht).

**Ungeprüft**
- Die Einarbeitungen der Runden 56–65 in FA/K3/K5 sind über Agentenberichte und Stichproben kontrolliert, nicht Zeile für Zeile gelesen.
- Doku-Nachzüge des `doc-updater` (Roadmap, entwicklung.md, Skills, K5, Q32–Q34) nur per Bericht.
- `.env.example`-Inhalt (Agenten dürfen ihn nicht lesen) — Sirat prüft vor dem Push.

## Entscheidungen

| Entscheidung | Runde / Quelle | ADR |
|---|---|---|
| Kanban + Review + kleine Scheiben + Retro | 2026-10-06 | **0018** |
| Anpassbar je Restaurant: Einstellung mit Standard, geändert nur vom Inhaber | 57/58 | **0019** |
| K3: Sperre nur durch fällige Bestellungen, „nicht zustellbar" = ohne Bezahlung beendet, Gründe als Kategorie + getrennter Freitext, Bestellart wechselbar, Storno nur bis Tagesabschluss | 56 | 0015-Nachtrag |
| K5: Fassungen bei Änderung, Geschäftstag mit Tagesgrenze, Gründe je Restaurant, Name bei Mitnehmen freiwillig | 57 | — |
| FA-05/06: Quittieren = Zeitknopf; KI nennt ca.-Zeit; Vorbestellungs-Liste; Zeitraster vom Inhaber | 58 | — |
| FA-12: Entfernen = archivieren; KI nennt Allergene nur aus der Karte | 59 | — |
| FA-17/18: Tagesänderung nur heute; Zone über PLZ/Ortsteil-Liste; Fenster über Mitternacht; Wochenregel nur Inhaber | 60/61 | — |
| FA-15/16: Nachtragen nach Ausfall; Gutschein-Zeile je Mitarbeiter; zwei Schritte (Mitarbeiter-Abschluss nie gesperrt / Tagesabschluss Inhaber) | 62/63 | — |
| FA-11: Pflicht-Hinweis bei Betragsänderung am gedruckten Liefer-Bon | 64 | — |
| AP-017 technisch: seq per Advisory-Lock, `tenants` nur SELECT, Einstellungen als Spalten, Idempotenz wirkungslos / Missbrauch laut | architect / Jarvis | — |
| AP-017 Abweichungen akzeptiert: kein Lint, keine TLS (vor Betrieb Pflicht), Lösch-Schutz erlaubt lokale `fluvo`, Coverage-Skript nur Unit, `.env.example` prüft Sirat | Phase 5 | — (Q32–Q34) |

## Geänderte Dateien (die wichtigsten, uncommittet)

- **Code:** `packages/schemas/src/*`, `packages/db/src/**`, `packages/db/migrations/0000_narrow_wolfsbane.sql`, `packages/db/demo/*`, `packages/db/test/**`, `apps/__fixtures__/*`, `.dependency-cruiser.cjs`, `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `vitest.config.ts`, `.prettierignore`, `.gitignore`
- **Doku:** `docs/arbeitspakete/*` (AP-002/003/017/022/023/024, Übersicht), Testprotokoll AP-001, `docs/konzept/**` (FA-01/03/05/06/11/12/13/14/15/16/17/18/20/23, K3, K5, Mitschrift, README), `docs/open-questions.md`, `docs/roadmap.md`, `docs/entwicklung.md`, `docs/code-uebersicht.md`, Skills `fluvo-multi-tenant`, `fluvo-core-domain`

## Offen / blockiert

- **Sirat:** eigene **Steuerberaterin** beauftragen (S1 vor erstem Einsatz Pflicht; Q2, Q3); **Gerätemodell** des Android-Druckers für AP-002; **Telefonanbieter** des Piloten; AP-001 **Stufe 2** zu Hause (`from_number` bei Retell); Entscheidung **KI-Modus** (Annahme schaltet im Alltag um, Inhaber legt Standard fest — Vorschlag Jarvis, noch nicht beantwortet); `.env.example` prüfen; Ordner `fluvo/` ggf. selbst löschen.
- **Commit/Push** von AP-017 und den Doku-Nachzügen wartet auf Sirats Ansage.
- Folgen aus AP-017: FK `order_id → orders` und `acknowledged`-Union in AP-019; TLS (Q32); `fluvo_test` (Q33); Coverage-Skript (Q34).

## Nächster Schritt

1. Sirat fragen: Commit/Push auf Zweig `feat/ap-017-tenant-walls-event-log` (Nachrichten Englisch, z. B. `feat(db): add tenant walls, append-only event log and withTenant (AP-017)` + `docs(konzept): record cross-examinations rounds 58-65`), dann in `main` übernehmen. Vorher Grep auf Pilotname und Geheimnisse.
2. **AP-018 (Speisekarte und Preisrechnung)** in den Bau-Platz: Code-Ansage holen, dann `/plan` → `planner`. Grundlage FA-12 (abgenommen, inkl. Archivieren), K5 (Varianten, Einstellungen als Spalten), Skills `fluvo-core-domain`, `fluvo-multi-tenant`. Muster aus AP-017 übernehmen (Tests zuerst, `withTenant`, Zwei-Tenant-Tests lesen + schreiben).
3. **AP-002** in den Klär-Platz, sobald das Gerätemodell da ist (`architect` + `/council`).

## Retrospektive

- **Lief gut:** Kreuzverhöre in kurzen Runden (meist 2 Fragen je Fall) statt langer Konzeptschleifen; Prüfer ohne Vorwissen haben echte Fehler gefunden, die Tests allein nicht zeigten (Idempotenz-Fehldeutung, Lösch-Gefahr).
- **Hat gebremst:** Vier Prüfrunden für AP-017 — jede Nachbesserung zog eine neue Runde nach sich; zudem wurden viele Agenten parallel gestartet, die dieselben Doku-Dateien berühren (musste serialisiert werden).
- **Ändern wir:** Für AP-018 die häufigen Prüf-Befunde (eine Datenform, volle Zod-Prüfung, Lösch-Schutz, Schreib-Zwei-Tenant-Test, Idempotenz-Semantik) **schon in Phase 1 als Checkliste** in den Plan nehmen; Doku-Einarbeitungen je Runde bündeln statt je Fall. WIP-Limit eingehalten (max. 2 in Arbeit); keine Zeitbox überschritten.
