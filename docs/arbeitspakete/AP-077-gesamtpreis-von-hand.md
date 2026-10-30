# AP-077 · Gesamtpreis einer Bestellung von Hand ändern

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-30 · **Zuletzt geändert:** 2026-10-30
- **Herkunft:** Auftrag Sirat (am Gerät, 2026-10-30)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Ansage steht aus (Epic AP-060)
- **Phase:** —
- **Rang:** 2.97 — Nutzen: Annahme kann am Telefon einen anderen Preis nennen und festhalten (Kulanz, Stammkunde, Korrektur), ohne Umweg über Storno
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich die Gesamtsumme einer Bestellung von Hand ändern, damit ich am Telefon einen abweichenden Preis nennen und genau so anlegen kann.

Die Summe bleibt Server-Wahrheit: Das Tablet schickt den gewünschten Gesamtpreis als ausdrückliche Preis-Ausnahme mit, der Server prüft und rechnet, das Event-Log hält Person, Zeit, berechnete und gesetzte Summe fest.

**Vorführung:** Bestellung aufnehmen, Summe antippen, neuen Betrag eingeben, anlegen; die Bestätigung zeigt den gesetzten Preis vom Server, das Protokoll den Eintrag.

## Einordnung

- **Berührt:** [FEST] Regel 5 (Beträge rechnet der Server, nicht das Tablet), Regel 7 (Event-Log unveränderlich), [FEST 11] (die KI sagt nichts zu, was Geld kostet — der Voice-Weg darf die Preis-Ausnahme nie setzen) · [OFFEN] Q62 (Gesamtpreis — entschieden 2026-10-30), Q3 (Storno/Teilstorno nach Signatur) und Kasse/TSE (Beleg mit geänderter Summe) nur mittelbar
- **Sirats Entscheidungen (2026-10-30):** jede angemeldete Annahme-Kraft und der Inhaber · keine Obergrenze · kein Grund nötig · billiger und teurer
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Auswertung „Preisänderungen je Person“ für den Inhaber (vormerken); Preisänderung an Positionen (AP-075); nachträgliche Änderung einer schon angelegten Bestellung (FA-11).

## Abnahmekriterien

- [ ] `createOrder` nimmt eine optionale Preis-Ausnahme (gesetzter Gesamtpreis in Cent) nur von angemeldeter Annahme/Inhaber an; aus dem Voice- und Website-Weg nicht erreichbar (Schema + Test).
- [ ] Der Server speichert berechnete und gesetzte Summe; `order.created` bzw. ein eigenes Ereignis enthält Person, Zeit, beide Beträge (Event-Log, nur anfügen).
- [ ] Tablet: Summe antippbar, Betrag eingeben, Vorschau zeigt „von Hand gesetzt“ mit beiden Beträgen vom Server; offline nicht möglich.
- [ ] Mindestbestellwert gilt gegen die berechnete Summe (Sirat 2026-10-30); Liefergebühr mit gesetztem Preis wie von Sirat entschieden.
- [ ] Zwei-Tenant-Test, Tests zuerst, `pnpm check` grün, Vorführung.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + Skill `fluvo-core-domain` | Preis-Ausnahme im Kern, Ereignis, Schema |
| 2 | `architect` | Regel 5 / [FEST 11] / Kassenbeleg berührt |
| 3 | `tdd-guide` | Tests zuerst (Preis, Event-Log, Rollen, Voice ausgeschlossen) |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `type-design-analyzer`, `react-reviewer`, `a11y-architect` | Prüfen |

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Ansage, dass Code entstehen darf.
- ~~Mindestbestellwert gegen berechnete oder gesetzte Summe?~~ **Sirat 2026-10-30:** gegen die **bestellte (berechnete) Summe**, wie bisher — eine von Hand gesetzte Summe ändert nichts am Mindestwert-Urteil.
- Offen: Ist die Liefergebühr im gesetzten Gesamtpreis enthalten oder kommt sie oben drauf?

## Ergebnis

—
