# Arbeitspakete

Gepflegt von **Jarvis**. Ein Arbeitspaket (AP) ist eine abgegrenzte Aufgabe mit klarem Ergebnis, die in ein bis wenigen Sitzungen fertig wird. Vorlage: [_vorlage.md](_vorlage.md).

Ablauf: `vorgeschlagen` → Sirat gibt frei → `freigegeben` → `in Arbeit` → `fertig (geprüft)` (oder `blockiert` / `verworfen`). Code entsteht nur, wenn Sirat es für das jeweilige Paket ausdrücklich ansagt.

## Übersicht

Die Übersicht ist das **Backlog** (ADR 0018), sortiert nach **Rang** (Nutzen · Risiko · Notwendigkeit). Sie entsteht bei jedem Aufruf aus den Kopfzeilen der AP-Dateien und liegt nicht als Tabelle im Repo: Sonst ändern zwei Zweige mit je einem neuen Paket immer dieselbe Datei.

- **Ansehen:** `pnpm backlog` (offene Pakete), `pnpm backlog --alle` (alle), als Board `node tools/cockpit/server.mjs` → http://localhost:4777
- **Neues Paket:** `pnpm number ap` nennt die nächste freie Nummer und hält sie frei. Dann die Datei nach der Vorlage anlegen; mehr ist nicht einzutragen.
- **Ändern:** nur in der AP-Datei. Status, Rang mit Begründung, Roadmap-Schritt, Code-Ansage und Datum stehen in ihren Kopfzeilen; `pnpm check:docs` meldet fehlende Angaben und doppelte Nummern.

Gearbeitet wird von oben. **Höchstens 2 APs `in Arbeit`** — ein Bau-Platz (Code), ein Klär-Platz (Konzept, Risikotest, Entscheidung). Große Vorhaben sind **Epics** und werden in kleine, vorführbare Scheiben zerlegt (Rang 4.1, 4.2 … gehören zum Epic mit Rang 4).

Archivierte APs (Design bis 2026-10-16, ADR [0031](../decisions/0031-design-archiviert-neuanfang.md)): [docs/archiv/](../archiv/README.md).
