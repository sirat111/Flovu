# AP-084 · Öffnungszeit gilt auch für Abholung und Mitnehmen

- **Status:** in Arbeit
- **Angelegt:** 2026-11-03 · **Zuletzt geändert:** 2026-11-03
- **Herkunft:** Entscheidung Sirat 2026-10-27 (AP-070 F2), bisher ohne eigenes AP; im Abgleich 2026-11-03 wiedergefunden
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-03: Abgleich-Pakete ohne weitere Freigabe bauen, committen, PR
- **Phase:** Planen
- **Rang:** 2.92 — Risiko: Abholung lässt sich auch außerhalb der Öffnungszeit anlegen
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-03 · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich außerhalb der Öffnungszeit deutlich sehen, dass geschlossen ist und wann wieder geöffnet wird, damit ich keine Bestellung annehme, die niemand zubereitet.

Der Kern prüft die Öffnungszeit laut Quelltext heute nur bei Lieferung. Der Prototyp zeigt oben „Geschlossen, öffnet um …“ und sperrt das Anlegen. Die Uhrzeit „öffnet um“ liefert der Server noch nicht.

**Vorführung:** Öffnungszeit in den Testdaten schließen: Hinweis oben, Anlegen gesperrt, für alle drei Bestellarten.

## Einordnung

- **Berührt:** [FEST] Regel 3 (ein Eingang), Regel 5 · Kern `order-quote.ts`, FA-05 · Abgleich mit Großbestellung und Vorbestellung beim Plan
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Annahmestopp (FA-23), Ausnahme „trotzdem anlegen“, falls nicht entschieden

## Abnahmekriterien

- [ ] `createOrder` und Vorschau lehnen außerhalb der Öffnungszeit für alle Bestellarten über dieselbe Prüfung ab; Tests zuerst, Zwei-Tenant-Test.
- [ ] Die Vorschau nennt, wann wieder geöffnet wird.
- [ ] Die Seite zeigt den Hinweis oben und sperrt „Bestellung anlegen“ mit Grund.
- [ ] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan |
| 2 | Skills `fluvo-core-domain`, `fluvo-design-system` | Kern, Oberfläche |
| 3 | `tdd-guide` | Tests zuerst, Umsetzung |
| 4 | `code-reviewer`, `tenant-isolation-guard`, `type-design-analyzer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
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

Angefragt 2026-11-03: Ansage. Beim Plan zu klären: Darf die Annahme außerhalb der Öffnungszeit ausnahmsweise trotzdem anlegen (Vorbestellung)?

## Ergebnis

—
