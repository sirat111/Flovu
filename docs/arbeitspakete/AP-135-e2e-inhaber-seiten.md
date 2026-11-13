# AP-135 · Ende-zu-Ende-Tests für fünf Inhaber-Seiten

- **Status:** in Arbeit
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Vorschlag Jarvis (Qualitätsaudit AP-130, Workstream WS-16, Befund E2-04)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja, nur Tests — von Sirat angesagt am 2026-11-12 (Wellen des Verbesserungsplans ohne Einzelfreigabe)
- **Phase:** Testen zuerst
- **Rang:** 3.65 — Risiko: fünf Inhaber-Seiten sind im echten Browser und am Handy-Format nie auf Barrierefreiheit und Überlauf geprüft
- **Epic:** —
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** —

## Ziel

> Als Inhaber will ich, dass auch Mitarbeiter und Geräte, Lieferzonen, Öffnungszeiten, Protokoll und Profil im echten Browser auf Barrierefreiheit und Handy-Format geprüft sind, damit ich diese Seiten am Handy verlässlich bedienen kann.

Nur neue Testdateien unter `e2e/`. Findet ein Test einen echten Mangel der Oberfläche, wird der Mangel berichtet und nicht der Test weich gemacht; die Behebung ist ein eigenes Paket.

**Vorführung:** `pnpm test:e2e` für die neuen Dateien; Liste der gefundenen Mängel.

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln unberührt) · Skill `fluvo-accessibility`, Design-System „Fokus“ (ADR 0032)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Behebung gefundener Mängel, Ende-zu-Ende-Tests in der CI (braucht Sirats Entscheidung zum Actions-Budget)

## Abnahmekriterien

- [ ] Je ein Spec für Mitarbeiter und Geräte, Lieferzonen, Öffnungszeiten, Protokoll und Profil
- [ ] Jeder Spec prüft axe (WCAG 2.2 AA) in hell und dunkel und keinen waagerechten Überlauf bei 360 px
- [ ] Jeder Spec geht den wichtigsten Handgriff der Seite einmal durch
- [ ] Gefundene Mängel stehen einzeln im Ergebnis; kein Test wurde dafür abgeschwächt
- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm format:check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `e2e-runner`, Skill `fluvo-accessibility` | Specs schreiben und laufen lassen |
| 2 | `a11y-architect` | Gegenlesen der Specs und der Mängel |
| 3 | Jarvis | Prüfbefehle, Pull Request |

## Schritte

1. Specs nach dem Muster `e2e/inhaber-unvollstaendig.spec.ts`.
2. Laufen lassen, Mängel sammeln.
3. Gegenlesen, Pull Request.

## Arbeitszyklus

- [x] 1 · Planen — Plan aus dem Audit (WS-16, E2-04); Sirat hat die Wellen am 2026-11-12 ohne Einzelfreigabe angesagt
- [ ] 2 · Testen zuerst —
- [ ] 3 · Bauen — entfällt (nur Tests)
- [ ] 4 · Prüfen —
- [ ] 5 · Verifizieren —
- [ ] 6 · Vorführen und Sichern —

## Braucht von Sirat

- PR mergen; über gefundene Mängel entscheiden.

## Ergebnis

—
