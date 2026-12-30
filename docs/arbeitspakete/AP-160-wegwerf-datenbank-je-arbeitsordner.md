# AP-160 · Prüfkette in jedem Arbeitsordner: Wegwerf-Datenbank je Worktree

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-15 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Vorschlag Jarvis (aus AP-153), Auftrag Sirat 2026-11-15 („parallel bauen“)
- **Roadmap-Schritt:** — (Werkzeug)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-15
- **Phase:** —
- **Rang:** 2.9385 — Notwendigkeit: ohne eigene Test-Datenbank je Arbeitsordner können parallele Pakete ihre Prüfkette nicht vollständig lokal fahren
- **Epic:** —
- **In Arbeit seit:** 2026-11-15 · **Fertig am:** 2026-11-15

## Ziel

> Als Betreiber will ich, dass jedes Paket in seinem eigenen Arbeitsordner die ganze Prüfkette samt Datenbank-Tests fahren kann, damit mehrere Pakete gleichzeitig gebaut werden, ohne sich eine Datenbank zu teilen.

Heute teilen sich alle Arbeitsordner eine Datenbank, und die Datenbank-Tests bauen sie bei jedem Lauf neu auf. Zwei Agenten gleichzeitig stören sich. In einem Arbeitsordner ohne Umgebungsdatei laufen die Datenbank-Tests gar nicht; Agenten legen keine Umgebungsdatei an. Ein Befehl startet deshalb je Arbeitsordner eine Wegwerf-Datenbank mit frisch erzeugten Zugangsdaten, fährt die Prüfkette dagegen und räumt wieder auf.

**Vorführung:** Sirat sieht zwei Läufe der vollständigen Prüfkette gleichzeitig in zwei Arbeitsordnern, beide grün, und danach keinen übrig gebliebenen Container und kein Volume.

## Einordnung

- **Berührt:** [ADR 0028](../decisions/0028-qualitaetswerkzeuge-lint-check-ci.md) (eine Prüfkette `pnpm check`) · Regel 6 (Datenbank-Tests mit der Laufzeitrolle, RLS greift) · `rules/testing.md` (echtes PostgreSQL, nie Mocks) · `rules/security.md` (keine Geheimnisse im Repo, keine Werte in Ausgaben) · [OFFEN] Q33 (eigene Test-Datenbank statt der Entwicklungs-Datenbank)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Änderungen an der CI; Sirats eigene Umgebungsdatei und Entwicklungs-Datenbank; die Pilot-Kopie

## Abnahmekriterien

- [x] Ein Befehl fährt in einem Arbeitsordner ohne Umgebungsdatei die vollständige Prüfkette samt Datenbank-Tests gegen eine eigene Wegwerf-Datenbank — `pnpm check:throwaway`, Lauf siehe Phase 5
- [x] Zwei Läufe in zwei Arbeitsordnern gleichzeitig stören sich nicht (eigener Container, eigener Port oder eigenes Netz, eigene Zugangsdaten je Lauf) — vorgeführt 2026-11-15
- [x] Sirats Entwicklungs-Datenbank und die Pilot-Kopie werden nie berührt; der Lösch-Schutz der Datenbank-Tests bleibt wirksam — `tools/throwaway-db/workflow.test.mjs`, `assert-local-db.test.ts`
- [x] Zugangsdaten werden je Lauf erzeugt, stehen in keiner Datei im Repo und in keiner Ausgabe — `throwaway-db.test.mjs`, `workflow.test.mjs`
- [x] Nach dem Lauf, auch nach Abbruch, bleiben kein Container, kein Netz und kein Volume zurück — `tools/throwaway-db/workflow.test.mjs`; Docker-Bestand vorher und nachher gleich; nach einem harten Abbruch räumt der nächste Lauf auf
- [ ] Der heutige Weg mit Umgebungsdatei im Hauptordner funktioniert unverändert; die CI bleibt unverändert grün — geprüft: CI grün (#176), Auswahl der Quelle (`test-env-source.test.ts`); nicht festgehalten: ein Lauf von `pnpm check` im Hauptordner mit Umgebungsdatei; braucht Sirat
- [x] Die Anleitung in `docs/entwicklung.md` beschreibt den Befehl kurz — steht dort in der Befehlsübersicht

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | Umsetzung | Werkzeug |
| 4 | `code-reviewer`, `database-reviewer`, `security-reviewer`, `silent-failure-hunter` | Prüfen |

## Schritte

Plan des `planner` vom 2026-11-15, von Sirat freigegeben am 2026-11-15. Ein Pull Request.

1. **Datenbank-Tests ohne Umgebungsdatei:** `packages/db/test/load-env.ts` nimmt eine vollständig gesetzte Umgebung an, wenn die Datei fehlt (sieben Pflichtwerte); sonst bricht der Lauf wie heute laut ab und nennt nur Feldnamen. Standardwerte werden nie still benutzt.
2. **Befehl `pnpm check:throwaway`** (`tools/throwaway-db`): startet einen eigenen PostGIS-Container ohne Volume (gleiches gepinntes Image wie Compose, Datenverzeichnis im Arbeitsspeicher, freier Port nur auf diesem Rechner, Rollen über das vorhandene Init-Skript), erzeugt Zugangsdaten nur im Arbeitsspeicher, fährt `pnpm check` dagegen und entfernt den Container immer wieder, auch nach Abbruch. `pnpm check` selbst und die CI bleiben unverändert. Wiederverwendet werden die Docker-Helfer aus `tools/image-check`.
3. **Anleitung und Regel:** kurzer Absatz in `docs/entwicklung.md`; eine Zeile in `.claude/rules/testing.md`, wenn Sirat zustimmt.

Gemeinsam mit parallelen Paketen berührt: `package.json` und `vitest.config.ts` (je eine Zeile). Nicht Teil: E2E, Testdaten und Vorführung im Arbeitsordner.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-15 (samt Regel für Agenten und Befehlsname)
- [x] 2 · Testen zuerst — 58 Tests in drei Dateien, rot weil die Module fehlen; übrige Tests grün
- [x] 3 · Bauen — Tests grün; echter Lauf `pnpm check:throwaway` ohne Umgebungsdatei grün (Unit 9023, DB 3548 bestanden), rund 4 Minuten; keine Hook-Blockade
- [x] 4 · Prüfen — `code-reviewer`, `security-reviewer`, `silent-failure-hunter` (ohne Vorwissen), danach Abschlussprüfung; Blocker: keine. Funde: Datenbank-Tests liefen ohne Datei auch ohne Kennzeichen los; unvollständige Umgebungsdatei führte still zu Standardwerten; Fehlstart der Einrichtung verschluckte die Ursache
- [x] 5 · Verifizieren — `pnpm check:throwaway` im Arbeitsordner grün (Unit 9048, DB 3548 bestanden; 269 s), Docker-Bestand vorher und nachher gleich, `pnpm audit --prod` ohne Befund; offen: CI im Pull Request und `pnpm check` im Hauptordner mit Sirats Umgebungsdatei
- [x] 6 · Vorführen und Sichern — Vorführung von Sirat bestätigt am 2026-11-15 (zwei Arbeitsordner parallel grün); gemergt #176

## Braucht von Sirat

- Freigabe des Plans.
- Entscheidung, ob Agenten in einem Arbeitsordner eine Wegwerf-Umgebung für den Lauf erzeugen dürfen (ohne Sirats Umgebungsdatei zu lesen oder zu ändern).

## Ergebnis

—
