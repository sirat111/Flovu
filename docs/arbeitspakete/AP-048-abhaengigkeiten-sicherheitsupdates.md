# AP-048 · Abhängigkeiten: Sicherheits-Updates für zod, fast-uri, fastify

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-26 · **Zuletzt geändert:** 2026-10-26
- **Herkunft:** Vorschlag Jarvis (Befund `pnpm audit --prod` in Phase 5 von AP-069 Teil C; Auftrag Sirat, als eigenes AP zu führen)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — Ansage steht aus (Abhängigkeiten ändern nur auf Ansage)
- **Phase:** —
- **Rang:** 2.87 — Risiko: eine hohe Schwachstelle in `zod` (Speicher bei übergroßen Listen) betrifft jede Eingabeprüfung; vor der Vorschau-Route (AP-069 Teil D) und vor jedem Betrieb im Internet schließen
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber von fluvo will ich, dass die verwendeten Fremdpakete keine bekannten Schwachstellen mehr haben, damit eine präparierte Anfrage den Server nicht lahmlegen oder Prüfungen umgehen kann.

`pnpm audit --prod` meldet am 2026-10-26 zehn Funde: 1 hoch (`zod`, behoben ab 4.6.6: Speicher läuft voll beim Prüfen übergroßer, begrenzter Listen), 4 mittel und 4 niedrig in `fast-uri` (behoben ab 3.1.9 bzw. 4.2.3; kommt über `fastify`/`ajv`), 1 niedrig in `fastify` (behoben ab 5.12.6: Header-Prüfung über Groß-/Kleinschreibung umgehbar). Keiner stammt aus einer Änderung von AP-069; die Abhängigkeiten sind gegenüber `main` unverändert. Das `fastify`-Update stand bereits seit AP-072 aus.

**Vorführung:** `pnpm audit --prod` ohne hohe und mittlere Funde; `pnpm check` und Ende-zu-Ende-Tests grün.

## Einordnung

- **Berührt:** [STACK] Fastify, Zod (nur Versionen, keine Wechsel) · `.claude/rules/typescript.md` (neue Abhängigkeit nur mit Rückfrage — hier Update bestehender)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** neue Pakete, Wechsel von Bibliotheken, Umbau von Schemas

## Abnahmekriterien

- [ ] `zod` ≥ 4.6.6, `fastify` ≥ 5.12.6, `fast-uri` in allen Pfaden ≥ 3.1.9 bzw. ≥ 4.2.3 (ggf. über `pnpm.overrides`, begründet)
- [ ] `pnpm audit --prod` ohne hohe und mittlere Funde; verbleibende niedrige einzeln benannt
- [ ] `pnpm check` grün, Ende-zu-Ende-Tests grün
- [ ] Änderungen an Verhalten aus den Release-Notes (zod, fastify) geprüft und im Ergebnis vermerkt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `build-error-resolver` | Updates einspielen, Typ-/Lint-Folgen mit kleinstmöglichen Änderungen beheben |
| 2 | `security-reviewer` | Audit erneut, Header- und Eingabeprüfung nach dem Update |
| 3 | `code-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Sirats Ansage für das Update einholen.
2. Updates auf eigenem Zweig `chore/…`, `pnpm check`, E2E, Audit.
3. Review, Commit und PR auf Ansage.

## Braucht von Sirat

- Ansage, dass die Abhängigkeiten aktualisiert werden dürfen (angefragt 2026-10-26).

## Ergebnis

—
