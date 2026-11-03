# AP-085 · Anmelden und Kleinkram nach Prototyp

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-03 · **Zuletzt geändert:** 2026-11-03
- **Herkunft:** Systematischer Abgleich mit dem Prototyp (2026-11-03), Vorschlag Jarvis
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Ansage steht aus (Epic AP-060, Bau nach Planfreigabe)
- **Phase:** —
- **Rang:** 2.98 — Nutzen: kleinere Abweichungen, stören den Piloten wenig
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich, dass die Anmeldung so klar ist wie im Prototyp, damit ich sofort sehe, wenn ich gesperrt bin.

Kleinere Punkte aus dem Abgleich: Sperre sieht gesperrt aus und warnt vorher; Kopf mit Restaurant und Uhrzeit; Bestätigung „… abgemeldet“; Uhrzeit im Kopf springt in 5-Minuten-Schritten.

**Vorführung:** PIN mehrfach falsch eingeben: Warnung, dann gesperrt. Abmelden: Bestätigung.

## Einordnung

- **Berührt:** [STACK] ADR 0025, ADR 0044 · Skill `fluvo-multi-tenant` nur, falls der Kopf neue Daten vor der Anmeldung braucht
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Inhaber-Anmeldung (AP-079), Marke „Vorbestellung“, Hinweis „Tag noch nicht abgeschlossen“ (beide erst mit ihren Funktionen sinnvoll)

## Abnahmekriterien

- [ ] Nach einem Fehlversuch steht die Warnung; gesperrt sind Ziffern und „Anmelden“ erkennbar gesperrt.
- [ ] Geklärt und umgesetzt, wie die Sperre endet.
- [ ] Kopf und Uhrzeit nach Prototyp, soweit der Server die Daten vor der Anmeldung liefern darf.
- [ ] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan |
| 2 | Skills `fluvo-design-system`, `fluvo-accessibility` | Bausteine, Barrierefreiheit |
| 3 | `tdd-guide` | Tests zuerst, Umsetzung |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `security-reviewer` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Folgt in Phase 1 (`planner`).

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Angefragt 2026-11-03: Ansage. Im Prototyp endet die Sperre nie von selbst; das ist vor dem Bau zu entscheiden.

## Ergebnis

—
