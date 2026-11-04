# AP-081 · Summe immer sichtbar

- **Status:** in Arbeit
- **Angelegt:** 2026-11-03 · **Zuletzt geändert:** 2026-11-03
- **Herkunft:** Befund Sirat beim Prototyp-Vergleich (2026-11-03)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-03: Abgleich-Pakete ohne weitere Freigabe bauen, committen, PR
- **Phase:** Planen
- **Rang:** 2.893 — Nutzen: Annahme kann dem Anrufer sofort einen Betrag nennen, auch vor der Ortswahl
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-03 · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich die Summe sehen, sobald ein Artikel gewählt ist, damit ich dem Anrufer jederzeit einen Betrag nennen kann.

Heute fragt die App bei Lieferung ohne Ort den Server nicht und zeigt „Summe nach Ortswahl“; unter dem Mindestwert verschwinden Warenwert, Summe und Zeilenbeträge. Künftig steht der Warenwert vom Server schon vor der Ortswahl da, die Liefergebühr kommt mit dem Ort dazu, und unter dem Mindestwert bleiben die Beträge neben dem Fehlbetrag stehen. Das hebt die frühere Entscheidung T1 = (c) aus AP-070 D1 auf.

**Vorführung:** Lieferung beginnen, Artikel wählen: Warenwert steht da. Ort wählen: Gebühr und Summe kommen dazu. Unter dem Mindestwert bleiben die Beträge stehen.

## Einordnung

- **Berührt:** [FEST] Regel 5 (Beträge nur vom Server) · [STACK] ADR 0040 (eine Rechnung), ADR 0013 (offline kein Betrag) · AP-070 Kriterium 2
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Beträge ohne Verbindung (bleiben weg, ADR 0013); clientseitiges Rechnen

## Abnahmekriterien

- [ ] Vorschau liefert ohne Ort den Warenwert über dieselbe Rechnung wie `createOrder`; Zwei-Tenant-Test.
- [ ] Der Zettel zeigt ihn als Warenwert und nennt, dass die Liefergebühr noch fehlt; keine Zahl wird als Endsumme ausgegeben, die sich noch ändert.
- [ ] Unter dem Mindestwert bleiben Warenwert, Zeilenbeträge und Fehlbetrag sichtbar.
- [ ] Offline und ohne aktuelle Vorschau steht weiterhin kein Betrag da.
- [ ] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect` | Plan, ADR 0040 |
| 2 | Skills `fluvo-core-domain`, `fluvo-design-system` | Rechnung, Oberfläche |
| 3 | `tdd-guide` | Tests zuerst, Umsetzung |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `type-design-analyzer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |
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

Sirat hat „Summe immer“ am 2026-11-03 gefordert und den Bau ohne weitere Freigabe erlaubt.

## Ergebnis

—
