# AP-030 · createOrder: verspätete Wiederholung liefert die bestehende Bestellung

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-14 · **Zuletzt geändert:** 2026-10-15
- **Herkunft:** Vorschlag Jarvis — Fund beim Aufräumen in AP-029 (Schritt 7)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-15
- **Phase:** 6 · Vorführen und Sichern
- **Rang:** 4.12 — Risiko: Telefon-KI und Website wiederholen Aufrufe nach Störungen; eine Wiederholung darf nie mit einem Serverfehler enden
- **Epic:** AP-015
- **In Arbeit seit:** 2026-10-15 · **Fertig am:** 2026-10-15

## Ziel

> Als Telefon-KI will ich eine Bestellung mit demselben Schlüssel gefahrlos erneut senden können, damit eine Störung im Gespräch nie zu einem Fehler oder einer doppelten Bestellung führt.

Heute gibt `createOrder` bei einer Wiederholung die bestehende Bestellung nur zurück, solange sie noch „eingegangen" ist. Ist sie schon weiter (geliefert, übergeben, unbezahlt beendet, storniert), wirft der Kern einen Fehler → HTTP 500. Danach: Die Wiederholung liefert immer die bestehende Bestellung mit ihrem **aktuellen** Status, nie eine zweite.

**Vorführung:** Test bzw. kurzer Ablauf — Bestellung anlegen, weiterschalten, mit demselben Schlüssel erneut senden → dieselbe Bestellnummer, aktueller Status, keine zweite Bestellung, kein Fehler.

## Einordnung

- **Berührt:** [FEST] Regel 3 (ein Eingang `createOrder`), Idempotenz (Pflicht-Testbereich) · Ergebnis-Vertrag von `createOrder` (`status` bisher fest `received`) und damit die Antwort von `POST /orders`
- **Business Brain:** keine Seite berührt
- **Nicht Teil dieses Pakets:** Idempotenz anderer Befehle (dort bereits über `changed:false` gelöst) · Wiederholung mit abweichendem Inhalt (bleibt „erster gewinnt", Sirat 2026-10-06; bereits getestet)
- **Fundstelle:** `packages/core/src/create-order.ts`, Funktion `findByIdempotencyKey`; `packages/schemas/src/create-order.ts` (Ergebnis-Schema, `status: z.literal('received')`)

## Abnahmekriterien

- [x] Test zuerst: Wiederholung nach jedem Folgestatus (inkl. Storno) liefert dieselbe `order_id`/`order_number` und den aktuellen Status; Anzahl Bestellungen bleibt 1
- [x] Wiederholung schreibt kein neues Event in `order_events`
- [x] Ergebnis-Schema erlaubt den aktuellen Status (Literal-Union aus dem Status-Schema), Typ per `z.infer`
- [x] `POST /orders` gibt bei Wiederholung denselben Code wie heute für eine erkannte Wiederholung (201)
- [x] Zwei-Tenant-Test: gleicher Schlüssel in Tenant B ist eine eigene Bestellung (besteht bereits: `create-order-tenant-isolation.db.test.ts`)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan (erledigt 2026-10-15) |
| 2 | `tdd-guide`, Skill `fluvo-core-domain` | Tests zuerst |
| 3 | Umsetzung | kleinste Änderung |
| 4 | `code-reviewer`, `type-design-analyzer` | Prüfen — Schema-Verbreiterung |
| 4 | `tenant-isolation-guard` | Lookup per Schlüssel stützt sich auf RLS — bestätigen |
| 4 | `silent-failure-hunter` | ein `throw` fällt weg — kein echter Fehlerfall darf verstummen |

## Schritte

Plan vom `planner` (2026-10-15), Befunde von Jarvis per Stichprobe bestätigt.

**Befunde**
- Heute antwortet `POST /orders` bei erkannter Wiederholung mit **201** (`apps/api/src/routes/orders.ts`, `sendOutcome(…, 201)`); es gibt kein Feld, das eine Wiederholung kennzeichnet.
- Kein Konsument liest `status` aus dem Ergebnis (API reicht durch, Demo liest den Status aus der DB) — die Verbreiterung bricht nichts.
- Abweichender Inhalt bei gleichem Schlüssel und der Zwei-Tenant-Fall sind schon getestet.

**Tests (Phase 2, müssen zuerst rot sein)**
1. Wiederholung nach `delivered`, `handed_over`, `ended_unpaid`, `cancelled` — Zielzustand über echte Kern-Befehle, nicht per DB-Update → gleiche `order_id`/`order_number`, aktueller Status, eine Bestellung. Heute rot: der Kern wirft.
2. Keine neuen Events durch die Wiederholung. Heute rot: unerreichbar wegen Wurf.
3. Schema: Ok-Ergebnis mit `status: 'delivered'`/`'cancelled'` ist gültig, unbekannter Status nicht. Heute rot: Literal `'received'`.

**Bauen**
1. Ergebnis-Schema: `status: z.literal('received')` → `OrderStatusSchema` (ca. 2 Zeilen).
2. `findByIdempotencyKey`: Wurf entfernen, aktuellen Status zurückgeben; Kommentar anpassen. Wirkt auf beide Aufrufstellen (Vorab-Prüfung und Kollisionspfad).

API und Demo brauchen keine Änderung — außer Sirat entscheidet bei der Frage unten für eine Kennzeichnung.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (2026-10-15), **Sirat hat freigegeben** am 2026-10-15
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot (2026-10-15): DB-Test `create-order-replay-after-advance.db.test.ts` 4/4 rot am Wurf in `findByIdempotencyKey`; Schema-Test 2/4 rot am Literal `received` (nach Export von `CreateOrderResultSchema`, der vorher fehlte)
- [x] 3 · Bauen — Tests grün (2026-10-15): Schema `status` → `OrderStatusSchema`, `CreateOrderResultSchema` exportiert, Wurf in `findByIdempotencyKey` entfernt; `pnpm typecheck` grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `type-design-analyzer`, `tenant-isolation-guard`, `silent-failure-hunter` (ohne Vorwissen, 2026-10-15), Blocker: keine; Kommentar mit Entstehungsgeschichte im Test entfernt
- [x] 5 · Verifizieren — 2026-10-15: `pnpm check` grün (unit 558, db 827), `pnpm audit --prod` 0, keine Geheimnisse/Personendaten/Logs im Diff; Abdeckung `create-order.ts` 92 % Zeilen (ungedeckt nur drei vorbestehende Schutz-Würfe für Unerwartetes)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-10-15 (DB-Test, 4 Fälle grün); `/handoff`, Doku nachgezogen

## Braucht von Sirat

- 2026-10-14: Freigabe und Code-Ansage → erteilt 2026-10-15
- 2026-10-15: Kennzeichnung einer Wiederholung? → **Sirat 2026-10-15: nein — 201, kein `replayed`-Feld.**

## Ergebnis

**Geändert:**
- `packages/schemas/src/create-order.ts` — Ergebnis-`status` von `z.literal('received')` auf `OrderStatusSchema` verbreitert; `CreateOrderResultSchema` exportiert (fehlte vorher).
- `packages/schemas/src/index.ts` — Export nachgezogen.
- `packages/core/src/create-order.ts` — `findByIdempotencyKey` wirft nicht mehr bei fortgeschrittener Bestellung, sondern gibt die bestehende Bestellung mit ihrem aktuellen Status zurück.

**Tests:**
- `packages/core/test/create-order-replay-after-advance.db.test.ts` — neu, 4 Fälle (Wiederholung nach `delivered`, `handed_over`, `ended_unpaid`, `cancelled`): gleiche `order_id`/`order_number`, aktueller Status, eine Bestellung, kein neues Event.
- `packages/schemas/test/create-order.test.ts` — 4 neue Fälle für die Status-Verbreiterung.

**Geprüft:** 4 Reviewer (`code-reviewer`, `type-design-analyzer`, `tenant-isolation-guard`, `silent-failure-hunter`) ohne Blocker; `pnpm check` grün (unit 558, db 827); `pnpm audit --prod` 0.

**Nicht eigens getestet:** HTTP 201 bei Wiederholung auf API-Ebene (Route `POST /orders` unverändert, reicht das Ergebnis nur durch).

**Offene Reste:** Sichtbarkeit von Wiederholungen und Eindeutigkeit des Idempotenz-Schlüssels vor der Voice-Scheibe — als Nachtrag in Q52 (`docs/open-questions.md`) festgehalten.

Keine ADR nötig.
