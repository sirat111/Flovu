# AP-134 · Doku nach dem Audit nachziehen: Roadmap, Code-Übersicht, README

- **Status:** in Arbeit
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Vorschlag Jarvis (Qualitätsaudit AP-130, Workstream WS-15, erster Teil)
- **Roadmap-Schritt:** —
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 3.64 — Notwendigkeit: Roadmap und Code-Übersicht beschreiben einen Stand vor Ereignis-Weg, Druck-Modul, Kartenimport und Pilot-Datenbank
- **Epic:** —
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** —

## Ziel

> Als Gründer will ich, dass Roadmap, Code-Übersicht und README den Stand von `main` beschreiben, damit ich und jede neue Sitzung mit dem richtigen Bild starten.

## Einordnung

- **Berührt:** nichts
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** `docs/entwicklung.md` (wird in AP-131 geändert, danach), `.claude/agents/jarvis.md` (falscher Ordnerpfad — ändert Sirat selbst), Status der fünf „vorgeschlagenen“ ADRs (Entscheidung Sirat), Routen-Übersicht (I4-05, eigenes Paket)

## Abnahmekriterien

- [ ] `docs/roadmap.md` nennt den Druck als begonnen und widerspricht dem Code nicht mehr
- [ ] `docs/code-uebersicht.md` beschreibt Ereignis-Weg, Druck-Modul, Kartenimport und Pilot-Werkzeuge in Alltagssprache
- [ ] `README.md`: Schnellstart mit `.env`-Schritt, richtiger CI-Auslöser, vollständige Prüfkette
- [ ] `pnpm check:docs` und `pnpm format:check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `doc-updater` | Roadmap, README |
| 2 | `code-erklaerer` | Code-Übersicht |
| 3 | Jarvis | Gegenlesen gegen den Code |

## Schritte

1. Roadmap und README berichtigen.
2. Code-Übersicht ergänzen, Wortgrenze einhalten.
3. Gegenlesen, Prüfungen, Pull Request.

## Braucht von Sirat

- PR mergen.

## Ergebnis

—
