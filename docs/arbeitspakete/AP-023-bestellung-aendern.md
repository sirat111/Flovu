# AP-023 · Scheibe 7: Bestellung ändern — Positionen, Bestellart, Fassungen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-06 · **Zuletzt geändert:** 2026-10-06
- **Herkunft:** Vorschlag Jarvis (Lücke aus Kreuzverhör K3 Runde 56 und K5 Runde 57)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 4.7 — Notwendigkeit: Änderungen sind Alltag (FA-11); Modell steht seit Runde 57, Bau nach den Scheiben 1–6
- **Epic:** AP-015
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich eine offene Bestellung ändern — Position tauschen, ergänzen, Bestellart wechseln —, wobei der Server neu rechnet und die alte Fassung nachweisbar bleibt, damit Korrekturen schnell gehen und der Beleg trotzdem stimmt.

Größe: 3–4 Tage. Abhängig von: AP-019, AP-020, AP-021 (nutzt deren Preis-, Zonen- und Variantenlogik).

**Vorführung:** Ein Demo-Skript ändert eine Lieferung in eine Abholung und tauscht eine Position. Die Ausgabe zeigt Fassung 1 und Fassung 2 der Positionen nebeneinander, die neu gerechnete Summe ohne Liefergebühr und ein Ereignis `order.amended` mit alter und neuer Summe. Eine Änderung nach erfasster Zahlung wird abgelehnt.

## Einordnung

- **Berührt:** [FEST] Regel 4 (kein Statuswechsel durch Änderung), Regel 5 (Server rechnet), Regel 7 (Event-Log) · K3 Runde 56 (Bestellartwechsel), K5 Runde 57 (Fassungen) · [OFFEN] Q3 (Änderung nach Zahlung, Steuerberaterin)
- **Business Brain:** —
- **Grundlage:** K3, K5, FA-11
- **Nicht Teil dieses Pakets:** Änderung nach erfasster Zahlung (Q3), geänderter Bon (kommt mit der Druck-Stufe), Oberfläche

## Abnahmekriterien

- [ ] `order_items` werden nie überschrieben oder gelöscht; eine Änderung legt eine neue Fassung an, `orders.current_revision` zeigt auf die gültige
- [ ] Änderung nur, solange die Bestellung offen ist und keine Zahlung erfasst ist; sonst typisiertes Ergebnis „nicht änderbar"
- [ ] Bestellartwechsel: Lieferung → Abholung entfernt die Liefergebühr; Abholung → Lieferung prüft Zone und Mindestbestellwert neu, Ablehnung als typisiertes Ergebnis
- [ ] Jede Änderung schreibt `order.amended` mit alter und neuer Summe; kein Statuswechsel; Endübergänge nutzen die aktuelle Bestellart
- [ ] Zwei-Tenant-Test für die neuen Abfragen; Idempotenz bei doppelter Änderung
- [ ] Ändert sich der Betrag einer Lieferung mit bereits gedrucktem Bon: nicht wegklickbarer Hinweis; Wahl `printed | driver_informed` als Ereignis `order.reprint_decision` (actor-ID, von/nach-Summe, personenfrei) — FA-11 Runde 64 (Tests FA-11-T29, FA-06-T19)
- [ ] Ohne Betragsänderung bzw. bei Abholung/Mitnehmen kein Pflicht-Hinweis, geänderter Bon nur auf Anforderung (FA-11-T30)
- [ ] Storno bis zum Tagesabschluss (`business_day_closings`) des Fälligkeitstags, danach abgelehnt; nach Zahlung nur Inhaber (FA-11-T32)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schritte innerhalb der Scheibe |
| 2 | `tdd-guide` + `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst aus FA-11 und den K3-/K5-Testszenarien von Runde 56/57 |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `type-design-analyzer` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage (angefragt 2026-10-06)

## Ergebnis

—
