# AP-068 · Quittieren: Merkmal, Spalte und Jetzt-Leiste

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-21 · **Zuletzt geändert:** 2026-10-21
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Epic AP-060 (Ansage 2026-10-19), Bau nach Planfreigabe
- **Phase:** —
- **Rang:** 2.8 — Notwendigkeit: ohne Quittieren fehlen der Übersicht die Spalte „Quittieren“ und die Jetzt-Leiste; vorgezogen vor AP-067 auf Sirats Ansage 2026-10-21
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Aushilfe an der Annahme will ich eine neue KI-Bestellung mit einem Tipp quittieren, damit sie aus der Spalte „Quittieren“ verschwindet und alle wissen, dass sie gesehen wurde.

Quittieren ist ein Merkmal (`orders.acknowledged`), kein Zustand (ADR 0010, K3). Server: Kern-Befehl, Ereignis `order.acknowledged`, `POST /orders/:id/acknowledge`, UPDATE-Grant auf die Spalte. App: Spalte „Quittieren“, Jetzt-Leiste mit „Neue KI-Bestellung“ und Quittieren-Knopf, Wellen-Status im Blatt. Bon-Druck beim Quittieren bleibt bei AP-002.

**Vorführung:** Eine KI-Bestellung aus den Testdaten steht oben in der Jetzt-Leiste und in der Spalte „Quittieren“; ein Tipp quittiert sie — sie wandert in ihre Art-Spalte, die Jetzt-Leiste zeigt „Alles im Fluss“.

## Einordnung

- **Berührt:** [FEST] Regel 4 (Merkmal statt Zustand), 6, 7, 8 · ADR 0010 · K3 · Lücke L40 aus AP-060
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Zwangsdruck nach 2 Minuten und Restzeit-Balken (Druck, AP-002), Live-Meldung (AP-067), zugesagte Uhrzeit (L37)

## Abnahmekriterien

- [ ] Kern-Befehl quittiert nur `received`-Bestellungen des eigenen Tenants, idempotent, mit Ereignis; Zwei-Tenant-Test.
- [ ] Route mit Zod-Prüfung, 404 für fremd und unbekannt.
- [ ] App: Spalte „Quittieren“, Jetzt-Leiste mit Eingangszeit groß und Quittieren-Knopf, Blatt-Wellen zeigen „quittiert“.
- [ ] `pnpm check`, E2E mit axe grün; Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan; Ereignis-Vertrag |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `tenant-isolation-guard`, `database-reviewer`, `react-reviewer`, `a11y-architect` | Wächter |
| 4 | `code-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Plan, Freigabe. 2. Tests zuerst, bauen. 3. `/review`, `/verify`, Vorführung, `/handoff`.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Freigabe des Plans.

## Ergebnis

Wird beim Abschluss ausgefüllt.
