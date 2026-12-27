# Arbeitspakete

Gepflegt von **Jarvis**. Ein Arbeitspaket (AP) ist eine abgegrenzte Aufgabe mit klarem Ergebnis, die in ein bis wenigen Sitzungen fertig wird. Vorlage: [_vorlage.md](_vorlage.md).

Ablauf: `vorgeschlagen` → Sirat gibt frei → `freigegeben` → `in Arbeit` → `fertig (geprüft)` (oder `blockiert` / `verworfen`). Code entsteht nur, wenn Sirat es für das jeweilige Paket ausdrücklich ansagt. Seine Freigabe deckt auch das Einchecken und das Hochladen als Entwurf, nicht das Mergen ([ADR 0028](../decisions/0028-qualitaetswerkzeuge-lint-check-ci.md), Nachtrag 2026-12-27 Nr. 6).

## Übersicht

Die Übersicht ist das **Backlog** (ADR 0018), sortiert nach **Rang** (Nutzen · Risiko · Notwendigkeit). Sie entsteht bei jedem Aufruf aus den Kopfzeilen der AP-Dateien und liegt nicht als Tabelle im Repo: Sonst ändern zwei Zweige mit je einem neuen Paket immer dieselbe Datei.

- **Ansehen:** `pnpm backlog` (offene Pakete), `pnpm backlog --alle` (alle), als Board `node tools/cockpit/server.mjs` → http://localhost:4777
- **Neues Paket:** `pnpm number ap` nennt die nächste freie Nummer und hält sie frei. Dann die Datei nach der Vorlage anlegen; mehr ist nicht einzutragen.
- **Ändern:** nur in der AP-Datei. Status, Rang mit Begründung, Roadmap-Schritt, Code-Ansage und Datum stehen in ihren Kopfzeilen; die Rang-Begründung ist ein Satz ohne Verlauf und beim Abschluss noch aktuell; `pnpm check:docs` meldet fehlende Angaben und doppelte Nummern.

Gearbeitet wird von oben. **Höchstens 2 APs `in Arbeit`** — ein Bau-Platz (Code), ein Klär-Platz (Konzept, Risikotest, Entscheidung). Große Vorhaben sind **Epics** und werden in kleine, vorführbare Scheiben zerlegt (Rang 4.1, 4.2 … gehören zum Epic mit Rang 4).

**Pausieren:** Soll ein drittes AP starten, geht eines der beiden mit einem Vermerk zurück auf `freigegeben`. Ein Epic (z. B. AP-015) belegt keinen Platz.

Archivierte APs (Design bis 2026-10-16, ADR [0031](../decisions/0031-design-archiviert-neuanfang.md)): [docs/archiv/](../archiv/README.md).

## Nachschlagen: typische Besetzungen

Wann welcher Agent und Skill passt, steht in seiner Beschreibung. Welche Prüfer eine Änderung braucht, sagt `node tools/review-proof/cli.mjs plan`.

| Art des Arbeitspakets | Team |
|---|---|
| Konzept-Artefakt | Jarvis im Gespräch (`/konzept`) → `requirements-engineer` → Gegenlesen durch den passenden Wächter → `grilling` → Sirats Abnahme |
| Offene Entscheidung | `/council` → Sirat entscheidet → `architect` (ADR) → `doc-updater` |
| Recherche, Entscheidungsvorlage | Jarvis und Business Brain, ggf. `architect`; Ergebnis als ADR-Entwurf oder Abschnitt in `docs/open-questions.md` |
| Kern-Funktion | `planner` → `tdd-guide` → Umsetzung → `/review` → `doc-updater` |
| Neues Modul | `architect` (kurz) → Skill `new-module` → wie Kern-Funktion |
| Voice | `voice-integrator` und `tdd-guide` → `/review` |
| Oberfläche entwerfen | Skill `fluvo-design-system`; Seite im Prototyp `docs/konzept/oberflaechen/prototyp/` (Vorlage `annahme-uebersicht/`), Inhalt aus echten Schemas, Zustände festgelegt → `kontrast.mjs` und Browser-Prüfung hell/dunkel → `a11y-architect` → Sirat sieht es. Fehlt ein Baustein: zuerst im Claude-Design-System „flovu Fokus“ ergänzen |
| Oberfläche bauen | Entwurf → Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility` → Arbeitszyklus → `/review` → `e2e-runner` |
| Kasse, TSE, Löschung | Skill `fluvo-fiscal` bzw. `fluvo-compliance` → `/review` |
| Etwas ist rot | `build-error-resolver`, danach die ursprünglichen Prüfer erneut |

## Nachschlagen: wo im Business Brain was steht

Ordner: siehe `CLAUDE.md`, nur lesen, Einstieg über `index.md`. Volltextsuche (im Vault-Ordner): `python tools/search.py "begriff"`.

| Frage | Seite |
|---|---|
| Was ist entschieden, was nur vermutet? | `wiki/syntheses/Assumptions Log.md` (Annahmen mit Status) |
| Preise, Pakete, Margen | `wiki/syntheses/Preismodell fluvo.md` |
| Warum flovu, Wettbewerb | `wiki/syntheses/Positionierung & Moat.md`, `wiki/entities/` |
| Recht und Compliance | `wiki/syntheses/DSGVO & Regulierung Deutschland — Tiefenrecherche.md`, `outputs/fluvo/recht/` |
| Architektur-Herkunft | `wiki/sources/@Technische Architektur.md`, `@KI-Agent Architektur & Kosten.md`, `wiki/concepts/` |
| Pilot | die Piloten-Seite unter `wiki/entities/`, `outputs/fluvo/experiment/` |
| Offene Geschäftsfragen | `meta/open-questions.md` |
| Was zuletzt passiert ist | `log.md` |
| Weitere Ideen | `wiki/topics/Businesses.md` |
