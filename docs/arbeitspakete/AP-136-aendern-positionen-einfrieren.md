# AP-136 · Bestellung ändern: unveränderte Positionen bleiben eingefroren

- **Status:** in Arbeit
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Auftrag Sirat (Entscheidung 2026-11-13 zum Qualitätsaudit AP-130, Workstream WS-03, Befund E1-01)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-12 (Wellen des Verbesserungsplans), Entscheidung am 2026-11-13
- **Phase:** Planen
- **Rang:** 3.66 — Risiko: ein „aus“ geschaltetes Gericht blockiert heute jede Änderung, und unveränderte Positionen bekommen neue Preise
- **Epic:** —
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich eine offene Bestellung ändern können, ohne dass unveränderte Positionen neu bepreist oder wegen „momentan aus“ abgelehnt werden, damit der dem Kunden genannte Betrag stimmt und ich am Telefon nicht festhänge.

**Vorführung:** Bestellung anlegen, ein Gericht auf „momentan aus“ setzen und einen Preis ändern, dann eine Position ergänzen: Die alten Positionen behalten Preis und Stand, die Änderung geht durch.

## Einordnung

- **Berührt:** [FEST] Regel 4 und 5 (Server rechnet), Regel 7 (Ereignis-Log nur anfügen) · ADR 0022 (Bestellung ändern, Fassungen), Nachtrag nötig · FA-11, FA-12 (Einfrier-Zusage T4, T16)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Geschwindigkeit des Bestellwegs (WS-14), Zerlegen von `AmendPage.tsx` (AP-138)

## Abnahmekriterien

- [ ] Eine offene Bestellung mit einem inzwischen „aus“ geschalteten Gericht lässt sich um eine Position ergänzen
- [ ] Eine unveränderte Position behält nach einer Preisänderung ihren Preis und ihren eingefrorenen Stand
- [ ] Neue und geänderte Positionen werden weiter gegen die aktuelle Karte aufgelöst
- [ ] Nachtrag in ADR 0022 hält die Regel fest
- [ ] Zwei-Tenant-Test, `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Regel „unverändert“ festlegen, Nachtrag ADR 0022 |
| 2 | Umsetzer-Agent im TDD-Ablauf, Skill `fluvo-core-domain` | Tests zuerst, dann Code |
| 3 | `code-reviewer`, `type-design-analyzer`, `react-reviewer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |

## Schritte

1. Entwurf: Woran erkennt der Server eine unveränderte Position?
2. Tests zuerst (Gericht nachträglich „aus“, Preis nachträglich geändert).
3. Bauen, prüfen, verifizieren.

## Arbeitszyklus

- [x] 1 · Planen — Entscheidung Sirat 2026-11-13; Wellen ohne Einzelfreigabe angesagt am 2026-11-12
- [ ] 2 · Testen zuerst —
- [ ] 3 · Bauen —
- [ ] 4 · Prüfen —
- [ ] 5 · Verifizieren —
- [ ] 6 · Vorführen und Sichern —

## Braucht von Sirat

- Vorführung bestätigen.

## Ergebnis

—
