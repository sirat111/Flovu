# AP-030 · createOrder: verspätete Wiederholung liefert die bestehende Bestellung

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-14 · **Zuletzt geändert:** 2026-10-14
- **Herkunft:** Vorschlag Jarvis — Fund beim Aufräumen in AP-029 (Schritt 7)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 4.12 — Risiko: Telefon-KI und Website wiederholen Aufrufe nach Störungen; eine Wiederholung darf nie mit einem Serverfehler enden
- **Epic:** AP-015
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Telefon-KI will ich eine Bestellung mit demselben Schlüssel gefahrlos erneut senden können, damit eine Störung im Gespräch nie zu einem Fehler oder einer doppelten Bestellung führt.

Heute gibt `createOrder` bei einer Wiederholung die bestehende Bestellung nur zurück, solange sie noch „eingegangen" ist. Ist sie schon weiter (in Zubereitung, unterwegs, geliefert, storniert), wirft der Kern einen Fehler → HTTP 500. Danach: Die Wiederholung liefert immer die bestehende Bestellung mit ihrem **aktuellen** Status, nie eine zweite.

**Vorführung:** Test bzw. kurzer Ablauf — Bestellung anlegen, weiterschalten, mit demselben Schlüssel erneut senden → dieselbe Bestellnummer, aktueller Status, keine zweite Bestellung, kein Fehler.

## Einordnung

- **Berührt:** [FEST] Regel 3 (ein Eingang `createOrder`), Idempotenz (Pflicht-Testbereich) · Ergebnis-Vertrag von `createOrder` (`status` bisher fest `received`) und damit die Antwort von `POST /orders`
- **Business Brain:** keine Seite berührt
- **Nicht Teil dieses Pakets:** Idempotenz anderer Befehle (dort bereits über `changed:false` gelöst)
- **Fundstelle:** `packages/core/src/create-order.ts`, Funktion `findByIdempotencyKey`

## Abnahmekriterien

- [ ] Test zuerst: Wiederholung nach jedem Folgestatus (inkl. Storno) liefert dieselbe `order_id`/`order_number` und den aktuellen Status; Anzahl Bestellungen bleibt 1
- [ ] Ergebnis-Schema erlaubt den aktuellen Status (Literal-Union aus dem Status-Schema), Typ per `z.infer`
- [ ] `POST /orders` gibt bei Wiederholung denselben Code wie heute für eine erkannte Wiederholung
- [ ] Zwei-Tenant-Test: gleicher Schlüssel in Tenant B ist eine eigene Bestellung

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide`, Skill `fluvo-core-domain` | Tests zuerst |
| 2 | Umsetzung | kleinste Änderung |
| 3 | `code-reviewer`, `type-design-analyzer` | Prüfen |

## Braucht von Sirat

- 2026-10-14: Freigabe und Code-Ansage

## Ergebnis

—
