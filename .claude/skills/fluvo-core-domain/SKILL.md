---
name: fluvo-core-domain
description: Domänenmodell des fluvo-Kerns — Bestellung als Zustandsmaschine, createOrder, Events und Outbox, Preisberechnung, Entitlements. Laden bei jeder Arbeit in packages/core oder wenn ein Modul mit Bestellungen, Status oder Events umgeht.
---

# fluvo-Kern

Der Kern ist das einzige, was Bestellungen anlegt und ihren Status ändert. Module sind Sichten darauf.

## Zustandsmaschine

Im **Piloten** (ADR 0015, reduzierte Kette): `received` ist der einzige Vor-Endzustand, die Küchen- und Fahrer-Zustände werden nicht von Hand gesetzt.

```
received → delivered      (Lieferung: Annahme drückt „geliefert", keine Zahlart im System — ADR 0008; terminal, KEIN „Abgerechnet" im Piloten)
         → handed_over    (Abholung/Mitnehmen: am Tresen übergeben und bezahlt)
         → ended_unpaid   (nie abgeholt/nie kassiert, Pflichtgrund — entschiedener Endzustand, Runde 53)
         → cancelled      (Storno-Pfad, mit Grund und Akteur)
delivered / handed_over → cancelled   (Storno aus dem Endzustand — nur Inhaber)
```

`ended_unpaid` ist im Piloten ein **entschiedener eigener Endzustand** (ADR 0015 Nachtrag, Runde 53), kein Storno mit Grund — wirtschaftlich verschieden (Schwund vs. Annullierung), eigenes append-only Ereignis `order.ended_unpaid`; die **fiskalische** Behandlung bleibt [OFFEN] → Q3. `delivered` ist im Piloten **terminal** — es folgt **kein „Abgerechnet"**; der Zustand `settled` wird erst mit der Fahrer-App später **zwischen** `received` und die Enden eingeschoben (siehe unten).

Die vollen Zustände `in_kitchen`, `ready`, `out_for_delivery`, `settled` (Briefing §5.3: Eingegangen → In Küche → Fertig → Unterwegs → Geliefert → Abgerechnet) sind **später zwischen `received` und `delivered` einschiebbar**, ohne Daten-Rückbau: Das Event-Log protokolliert Tatsachen, nicht den Graphen ([FEST 7]). Ereignisnamen bleiben bedeutungsstabil.

Umsetzung als einfache Übergangstabelle, keine Bibliothek:

```ts
const transitions = {
  received: ['delivered', 'handed_over', 'ended_unpaid', 'cancelled'],
  delivered: ['cancelled'],
  handed_over: ['cancelled'],
  ended_unpaid: [],
  cancelled: [],
} as const satisfies Record<OrderStatus, readonly OrderStatus[]>;
```

`OrderStatus` ist eine **String-Literal-Union aus dem Zod-Schema** (`packages/schemas`) plus **Textspalte** (ggf. CHECK-Constraint, per neuer Migration erweiterbar) — **kein** Postgres-`ENUM` (schwer erweiter-/umsortierbar; deckt sich mit `typescript.md` „keine enums").

„Offen" und „terminal" werden **nicht an einzelne Statuswerte gebunden** (sonst brechen Monitoring/Listen beim Einschieben neuer Zustände), sondern als abgeleitete Mengen an **einer** Stelle im Kern definiert:

```ts
const TERMINAL_STATES = ['delivered', 'handed_over', 'ended_unpaid', 'cancelled'] as const;
const OPEN_STATES = allStatuses.filter((s) => !TERMINAL_STATES.includes(s));
```

**Tagesabschluss blockiert bei offenen Bestellungen** (ADR 0015 Nachtrag, Runde 55, Q31): Der Tagesabschluss (FA-16) ist gesperrt, solange noch eine Bestellung in einem `OPEN_STATES`-Zustand (`received`) steht; er wird erst möglich, wenn **jede** offene Bestellung bewusst beendet wurde (`delivered` / `handed_over` / `ended_unpaid` / `cancelled`, jeweils mit den bestehenden Rechten und Pflichtgründen). Das System ändert **keinen** Status automatisch (kein stilles Schließen). Die offene Menge immer über `OPEN_STATES` ableiten, nie über `status = 'received'` verdrahten.

Regeln:
- Nur der Server wendet Übergänge an. Clients senden Absichten („geliefert"), keine Zustände. Die KI löst nie einen Statusübergang aus — sie ruft nur `createOrder` nach Bestätigung auf.
- Ungültiger Übergang → abgelehnt mit klarem Fehler. Bereits angewendeter Übergang (gleicher Idempotenz-Schlüssel oder Zielstatus schon erreicht) → wirkungslos, kein Fehler. Das ist die Konfliktregel für die Offline-Warteschlange.
- **Storno-Recht am Merkmal „bezahlt", nicht am Zustand:** Die Annahme storniert frei, solange **keine Zahlung erfasst und kein Endzustand** erreicht ist; sobald eine Zahlung erfasst ist **oder** die Bestellung terminal ist, storniert **nur der Inhaber**. Ein bezahltes Mitnehmen ist schon in `received` bezahlt → Storno nur Inhaber. Grund immer Pflicht. Die fiskalische Zulässigkeit von Storno und `ended_unpaid` ist [OFFEN] → `docs/open-questions.md` (Q3).

## Befehle und Events

Jede Änderung ist ein Befehl im Kern: `createOrder`, `amendOrder`, `completeDeliveryAddress`, `changeOrderNote`, `recordReprintDecision`, `advanceOrder`, `cancelOrder`, `settleShift`, … Ein Befehl
1. validiert (Zod-Schema + Domänenregeln),
2. ändert den Zustand **und** schreibt das Event in `order_events` — in **derselben Transaktion**,
3. gibt das Ergebnis zurück.

Nach dem Commit werden die Events in-process an die Module verteilt (Outbox-Muster: ein Verteiler liest unverarbeitete Events, damit nach einem Absturz nichts verloren geht). Module reagieren auf Events, z. B. `order.created` → `printing` erzeugt den Bon-Auftrag, `kitchen` zeigt an. Ein Modul ruft nie ein anderes Modul auf.

**Outbox getrennt:** Der Dispatch-Zustand (verarbeitet/offen) steht in einer eigenen Tabelle `event_dispatch` (`pending | dispatched`), **nicht** in `order_events` — dort wäre ein `UPDATE` verboten. `order_events` bleibt reines INSERT/SELECT.

Event-Felder: `id`, `tenant_id`, `seq` (Sequenz **je Bestellung** — bestimmt die Reihenfolge deterministisch, nie über `occurred_at` allein), `order_id` (optional — auch Ereignisse ohne Bestellbezug), `type`, `payload` (ohne Personenbezug; jedes Übergangs-Event trägt `from`/`to`), `actor` (`user:<id>`, `device:<id>`, `voice`, `system`), `idempotency_key`, `occurred_at`. Doppelte/Offline-Aktionen werden über `unique (tenant_id, idempotency_key) where idempotency_key is not null` wirkungslos. Nie `UPDATE`/`DELETE`; `fluvo_app` hat nur INSERT/SELECT.

### Event-Writer `appendOrderEvent` (AP-017, `packages/db`)

`appendOrderEvent(tx, input)` ist der **einzige Schreibweg** ins Log — kein roher INSERT von anderswo. Es läuft innerhalb einer `withTenant`-Transaktion (der Tenant steckt im Kontext).

- **Volle Zod-Prüfung an der Grenze:** Die **gesamte** Eingabe wird mit `OrderEventInputSchema.parse` (`.strict()`) geprüft, bevor irgendetwas geschrieben wird — unbekannte Felder, leerer `idempotency_key`, falscher `actor` scheitern mit einem typisierten `ZodError`, und es entsteht **keine** Zeile. Eine Definition je Datenform: die Eingabe **ist** `OrderEventInput` aus `@fluvo/schemas` (kein zweiter Typ). Durchgehend **snake_case** — dieselbe Schreibweise wie Schema-Felder und DB-Spalten, kein camel/snake-Mapping.
- **`seq` je Bestellung lückenlos:** Mit `order_id` wird je `(tenant_id, order_id)` eine Transaktions-**Advisory-Lock** gezogen (`pg_advisory_xact_lock(hashtextextended(tenant || ':' || order_id, 0))`, 64-bit-Schlüssel), dann `seq = coalesce(max(seq),0)+1`. Der Lock serialisiert die Vergabe → auch nebenläufig lückenlos; verschiedene Bestellungen blockieren sich nicht. Abgesichert durch den **partiellen Unique** `order_events_tenant_order_seq_uq`; ein `23505` auf **diesem** Constraint wird per **SAVEPOINT-Retry** (max. ~5) wiederholt. (Reines „max+1 + Retry" ohne Lock konvergierte bei vielen gleichzeitigen Inserts auf dieselbe Bestellung nicht — architect-Alternative C.) **Ohne `order_id`** bleibt `seq = null`, kein Lock, kein seq-Retry.
- **DB-Invariante:** CHECK `order_events_seq_order_ck`: `(order_id is null) = (seq is null)` — `seq` ist genau dann gesetzt, wenn `order_id` gesetzt ist.
- **Idempotenz** (`order_events_tenant_idempotency_uq`, `23505` auf diesem Constraint): Gleicher `idempotency_key` **und** gleicher `type` **und** gleiche `order_id` → das vorhandene Ereignis wird als `already_recorded` zurückgegeben (**wirkungslos**, kein Fehler, keine neue `seq`; K3/FA-06 4c). Weicht bei gleichem Schlüssel `type` oder `order_id` ab, ist der Schlüssel für ein **anderes** Ereignis vergeben → **laut scheitern** (Exception, Programmierfehler, `security.md`); kein typisiertes Ergebnis. Die **Payload wird nicht verglichen** — ihre Form je Ereignistyp kommt erst mit K6.

Ereignisnamen (K3, vorläufig bis K6): `order.created`, `order.acknowledged` (menschliche Quittierung), `order.printed_unacknowledged` (2-Minuten-Notdruck — eigenes Ereignis, nicht `acknowledged`), `order.paid`/`payment.captured` (an einen Zahlungssatz gebunden, entkoppelt von der Erfüllungskante), `order.amended` (AP-023), `order.reprint_decision` (AP-023), `order.delivery_address_completed` (AP-078), `order.note_changed` (AP-071), `order.delivered`, `order.handed_over`, `order.cancelled`, `order.ended_unpaid`, `consent.recorded`, `consent.revoked`. Namen sind bedeutungsstabil (`order.delivered` = „Lieferung abgeschlossen", auch wenn später `out_for_delivery` davorsteht). Die **`OrderEventType`-Union wächst je Scheibe** — in AP-017 nur die entschiedenen Namen (`order.created`, `consent.recorded`). Die Spalte `type` ist **`text` ohne Werte-CHECK** (architect-Entscheidung 3); der Grenzschutz ist die **Zod-Union**, nicht die DB.

### Kern-Befehle: core → db, `tx`/`now`/`newId` hereingereicht (ADR 0020, AP-018)

`core` darf `@fluvo/schemas` **und** `@fluvo/db` importieren (Richtung **core → db**, nie umgekehrt — ADR 0020; drei depcruise-Regeln `core-allowed-deps`/`db-allowed-deps`/`no-circular` sichern das, Gegenprobe-Fixture `db → core`). Muster jedes orchestrierenden Kern-Befehls (`createMenuItem`, `updateMenuItem`, `archiveMenuItem`, `restoreMenuItem`, `setMenuItemAvailability`; später `createOrder`, `advanceOrder`, …):

- **Abhängigkeiten hereingereicht:** Die Transaktion `tx: Tx`, die Uhr `now: () => Date` und (fürs Anlegen) der ID-Erzeuger `newId: () => string` kommen als Parameter — **testbar ohne Zeit/Zufall** (`testing.md`). `withTenant` ruft **der Aufrufer** (`apps/api`, Demo/Seed); der Tenant steckt im Kontext (`current_setting('app.tenant_id')`), der Befehl schreibt über `tx` und `appendOrderEvent(tx, …)`.
- **Zod am Befehlseingang:** Die **gesamte** Eingabe wird am Eingang mit dem Zod-Schema (`.strict()`, bei Bedarf `.refine` für Eingabe-Exklusivität) via `safeParse` geprüft → scheitert sie, `invalid_input`, **nichts** wird geschrieben. Ein leerer Update (kein Feld zu ändern) ist `invalid_input`.
- **Typisierte Ergebnisse, kein Werfen bei erwartbaren Fällen** (`typescript.md`): Erfolg als `{ ok: true, … }` bzw. `{ ok: true, changed: boolean }` (Idempotenz im Zielzustand: doppelte Aktion → `changed:false`, **kein** Ereignis); erwartbare Fehler als `{ ok: false, error }` mit `forbidden` (Rechte-Guard), `not_found` (unbekannte/fremde ID — fremd ist wegen RLS wie unbekannt), `invalid_input`, `price_missing`.
- **Nebenläufigkeit:** Jeder ändernde Befehl sperrt die betroffene(n) Zeile(n) am Anfang mit `select … for update` (Varianten nach `id` geordnet gegen Deadlocks), prüft den Zustand und führt **bedingte** UPDATEs (`where archived_at is null` usw.) aus. Die betroffene Zeilenzahl wird mit `assertAffected(rowCount)` geprüft: 0 Zeilen trotz gehaltener Sperre heißt verletzte Invariante → **laut werfen**. Ein Ereignis entsteht **nur** bei tatsächlicher Änderung.
- **Timeouts:** Die Laufzeit-Verbindung trägt `lock_timeout` 5 s und `statement_timeout` 15 s (`packages/db/src/pool.ts`, über `FLOVU_LOCK_TIMEOUT_MS`/`FLOVU_STATEMENT_TIMEOUT_MS` übersteuerbar; Tests setzen ein kurzes `lock_timeout`) — eine Pflege-/Bestellaktion hängt nie, sondern scheitert nach Sekunden laut (SQLSTATE 55P03).
- **Rolle ≠ Akteur:** Der Rechte-Guard (`assertMenuEditRole(role, action)`, rein, typisiertes `forbidden`) bekommt die **Rolle** (`owner | annahme`, `UserRoleSchema`); der Audit-**Akteur** (`actor`, reine ID) steht getrennt im Ereignis. Beide kommen **nie aus Client-Eingaben** — Herkunft aus der authentifizierten Sitzung ist offen (→ `open-questions.md` Q40, K9/FA-19/FA-20).
- **Allergene als Menge:** Beim Vergleich/Ändern zählt die **Menge**, nicht die Reihenfolge — Umsortieren ist keine Änderung (kein Schein-Ereignis), Dubletten sind am Schema ausgeschlossen.

### Karten-Ereignisse `menu_item.*` (AP-018)

Das Event-Log trägt auch Ereignisse **ohne Bestellbezug**: `menu_item.created` (Payload `item_id`, `variant_ids`, `tax_rate`, `allergens`), `.archived`, `.restored`, `.availability_changed`, `.price_changed` (Payload `variant_id`, `from`/`to`), `.tax_rate_changed`, `.allergens_changed`. Diese tragen **kein `order_id`/`seq`** (CHECK `(order_id is null) = (seq is null)`) und **keinen `idempotency_key`** — das Ergebnis von `appendOrderEvent` ist hier bedeutungslos (kein `already_recorded`, keine `seq`); die Idempotenz steckt in der Zustandsprüfung (`changed`). Nur IDs und betriebliche Werte in den Payloads, **keine Personendaten**. (Der Typname `OrderEventType` ist dadurch zu eng → Umbenennung erwägen, `open-questions.md` Q41.)

Ebenso ohne Bestellbezug die **Zutatenpflege** (AP-094, ADR 0049, Befehle `createMenuItemIngredient`/`updateMenuItemIngredient`/`archiveMenuItemIngredient`, nur Inhaber über `assertMenuEditRole(role, 'edit_ingredients')`): `menu_ingredient.created` (Payload `item_id`, `ingredient_id`, `credit_cents`), `.updated` (`item_id`, `ingredient_id`, `name_changed`, `credit_from`, `credit_to`), `.archived` (`item_id`, `ingredient_id`) — **nie der Name**, damit das Protokoll unveränderlich bleibt und der Name pflegbar.

### AP-022: Zustandsübergänge `advanceOrder`/`cancelOrder` (`packages/core`)

Muster für jeden weiteren Übergangs-Befehl der nächsten Scheiben.

- **Eine Übergangstabelle, eine reine Funktion.** `canTransition(from, to)` liefert ein **Verdikt** `allowed | already_in_target | invalid` (statt eines nackten Boolean) — damit „schon im Ziel" (wirkungslos) sauber von „ungültig" (abgelehnt) getrennt ist. Daneben reine Funktionen `mayCancel({ role, status, payment_recorded })` (Storno-Recht) und `checkEndReason` (Grund-Pflicht/-Gültigkeit). Keine DB, keine Zeit — erschöpfend getestet.
- **Zwei Befehle statt eines generischen `transitionOrder`** (der Client wählt nie einen Zielzustand): `advanceOrder(tx, input, deps)` für die Vorwärts-Enden aus `received` (Eingabe als **diskriminierte Union auf `to`**; `reason` im Schema optional, Pflicht entscheidet der Kern — nur bei `ended_unpaid`); `cancelOrder(tx, input, deps)` als eigener Storno-Pfad (`reason` Pflicht, `payment_recorded: boolean`, `note?` ≤ 200; aus `received` sowie aus `delivered`/`handed_over` nur Inhaber bis Tagesabschluss).
- **Ergebnis-Unionen (typisiert, nicht geworfen):** Erfolg `{ ok: true, status, changed }`; Fehler `not_found` · `invalid_transition { from, to }` · `reason_required` · `invalid_reason` · `invalid_input` (Schemaverstoß, gleicher Schlüssel wie `createOrder`). `cancelOrder` zusätzlich `forbidden` (Rechte-Guard) · `day_closed` (Fälligkeitstag bereits abgeschlossen, aus `business_day_closings` gelesen).
- **Idempotenz trägt der Zustand, `idempotency_key` zusätzlich.** Doppelklick/Wiederholung (Zielzustand schon erreicht) → `{ changed: false }`, **kein** Ereignis, kein Fehler — in **beiden** Befehlen. Der `idempotency_key` am Ereignis fängt zusätzlich Offline-Replay desselben Übergangs ab.
- **Grund als Code, Freitext getrennt.** Grund-Codes sind eine **Literal-Union** (`ended_unpaid`: `nicht_abgeholt | nicht_zustellbar | annahme_verweigert | sonstiges`; `cancelled`: `kunde_abgesagt | fehleingabe | artikel_nicht_lieferbar | restaurant_kann_nicht_liefern | reklamation | sonstiges`); das Grund-Code-Schema kennt zusätzlich `tenant_end_reason:<uuid>` als Vorsorge (Befehle nehmen heute nur Basis-Gründe). Im Ereignis steht **nur der Code**; eigener Text bei `sonstiges` geht getrennt per Upsert in `order_customer_details.end_reason_note` (Klasse a, ≤ 200), **nie** ins Ereignis/Log (Regel 8).
- **Gemeinsamer Schreibweg `writeTransition` (Invariante):** `SELECT … FOR UPDATE` auf die Bestellzeile → Entscheidung unter Sperre → **bedingtes** `UPDATE orders SET status = to WHERE status = from` mit Treffer-Prüfung → genau **ein** Ereignis mit Payload `{ from, to, reason_code? }`, actor in der Spalte (kein Name). Wird der Status geändert, aber `appendOrderEvent` meldet `already_recorded`, ist das eine verletzte Invariante → **laut werfen**.
- **Spaltenbeschränktes UPDATE (ADR 0021):** `orders` ist der veränderliche Kopf; `fluvo_app` darf nur die **freigegebene Spaltenliste** ändern (`GRANT UPDATE (status)`, spätere Scheiben erweitern einzeln), Belegspalten bleiben unveränderlich. **Kein DB-Trigger** als Übergangs-Wächter — die Tabelle lebt nur im Kern (Regel 4/9).

### AP-023: Bestellung ändern — `amendOrder`/`recordReprintDecision`, Fassungen (`packages/core`)

Eine **Änderung ist kein Zustandsübergang:** die Bestellung bleibt `received`, es gibt genau ein `order.amended`, keinen `canTransition`-Aufruf. `amendOrder(tx, input, deps)` tauscht/ergänzt Positionen und/oder wechselt die Bestellart an einer offenen, unbezahlten Bestellung; der Server rechnet Summen/Zone/Gebühr/Mindestbestellwert neu (Regel 5).

- **Recht als reine Funktion:** `mayAmend({ status, payment_recorded })` = `allowed`, solange `status` in `OPEN_STATES` liegt (**abgeleitete Menge**, nicht `status === 'received'` verdrahtet — ein später eingeschobener Zwischenzustand zählt automatisch als offen) **und** keine Zahlung erfasst ist; sonst `not_amendable` (nie stumm). Keine Rollen-Unterscheidung — ist eine Änderung zulässig, darf sie jede berechtigte Rolle; nach Zahlung geht sie für **niemanden** (Korrektur dann nur über Storno + Neuanlage, K3-T25). `role` wird mitgeführt (Protokoll/Upstream, Q40), aber im Kern **nicht** ausgewertet.
- **Jede Änderung = neue Fassung — auch ein reiner Bestellartwechsel ohne Positionsänderung** (ADR 0022 Punkt 8): die neue Positions-Fassung wird in `order_items` **angefügt** (`revision = current_revision + 1`, append-only, nichts überschrieben); bei reinem Bestellartwechsel werden die Positionen der gültigen Fassung **kopiert** (`items` optional im Schema). Zusätzlich entsteht je Fassung **eine** append-only Zeile in `order_revisions` (Kopf-Stand = ein Bon-Stand, Rekonstruktion ohne Event-Replay, ADR 0022 Punkt 7). Der `orders`-Kopf ist die **materialisierte Projektion** der gültigen Fassung — `fluvo_app` darf dafür eine **erweiterte, weiterhin spaltenbeschränkte** Liste ändern (`status, current_revision, order_type, subtotal_cents, total_cents, delivery_fee_cents, delivery_zone_id`, seit AP-077 auch `manual_total_cents`), **nie** pauschal (Belegspalten bleiben unveränderlich, umformulierter Beleg-Test, ADR 0022 Punkt 2).
- **Mindestbestellwert bei Änderung = Warnung, bei Anlage = Ablehnung.** Fällt der Warenwert (ohne Gebühr) durch die Änderung unter den Zonen-Mindestbestellwert, wird die Änderung **mit** Warnung `below_minimum_order` im Ergebnis **gespeichert** (FA-11-T17/T18) — anders als `createOrder`, das mit `below_minimum_order` **ablehnt**. Die Gesamt-Obergrenze bleibt eine **Ablehnung** (`invalid_input`), geprüft **nach** der Liefergebühr und in **beiden** Pfaden (auch der Kopier-Pfad eines Bestellartwechsels zu Lieferung).
- **Adresse/Notiz (Klasse a):** Wechsel zu Lieferung mit Adresse schreibt `order_customer_details.delivery_*` per **Upsert** (die a-Zeile kann fehlen; `GRANT UPDATE`, ADR 0022 Punkt 4) — **nie** im Ereignis ([FEST 8]). Die alte Adresse beim Wechsel zu Abholung wird (noch) nicht geräumt (Datensparsamkeit, Privacy-Scheibe).
- **Ereignis & Idempotenz:** genau ein `order.amended` mit personenfreier Payload `{ from_revision, to_revision, from_total_cents, to_total_cents, manual_total_cleared }` (Summen = zahlbar; `manual_total_cleared` seit AP-077). Idempotenz-Vorabprüfung über `order_events.idempotency_key`, **eingegrenzt** auf diese Bestellung + `order.amended` (Treffer mit abweichender Bestellung/Art → **laut werfen**, wie `appendOrderEvent`); Treffer → `{ changed: false }` ohne zweite Fassung/zweites Ereignis, die `below_minimum_order`-Warnung wird beim Replay aus der gespeicherten `order_revisions`-Fassung **neu abgeleitet** (nicht still `[]`). `SELECT … FOR UPDATE` auf die Bestellzeile serialisiert gleichzeitige Änderungen; das bedingte Kopf-`UPDATE … WHERE status = from AND current_revision = alt` darf nie 0 Zeilen treffen (sonst Invariante → werfen).
- **`recordReprintDecision(tx, input, deps)`** ist ein **eigener**, schlanker Befehl (nicht Teil von `amendOrder`, ADR 0022 Punkt 9): protokolliert die Wahl aus dem nicht wegklickbaren Hinweis nach Betragsänderung eines gedruckten Liefer-Bons — ein Ereignis `order.reprint_decision` (`decision: printed | driver_informed`, `from_total_cents` als Parameter bis zur Druck-Stufe, **`to_total_cents` serverseitig** aus `orders.total_cents`). Kein Statuswechsel, keine Kopfänderung; `idempotency_key` Pflicht. Der Hinweis selbst ist Oberfläche (Druck-/UI-Stufe); der Befehl schreibt nur, wenn aufgerufen.
- **Optimistische Sperre `expected_revision`** (ADR 0022 Nachtrag 2026-11-05): `amendOrder` nimmt optional `expected_revision`. Die `FOR UPDATE`-Zeilensperre verhindert zwar doppelte `revision`-Vergabe, aber die zweite Änderung überschreibt sonst die erste still. Nennt die Eingabe die Fassung, auf der sie beruht, und ist das nicht mehr die gültige, lehnt der Befehl **unter der Sperre** mit `revision_changed` ab (HTTP 409, nichts geschrieben) — geprüft **nach** `not_found`, Wiederholung (`changed:false`) und `not_amendable`. Fehlt das Feld, gewinnt wie bisher die letzte Änderung. Eine Adressänderung an einer bestehenden Lieferung läuft weiter über `amendOrder` (seit AP-071 per Test belegt).

### AP-071: Notiz ändern — `changeOrderNote` ([ADR 0022](../../../docs/decisions/0022-bestellung-aendern-fassungen-spaltengrant.md), Nachtrag 2026-11-05)

Muster wie `completeDeliveryAddress`: Eine Notiz bestimmt keinen Betrag, also **kein** `amendOrder` mit Fassung, sondern ein eigener Befehl.

- **Keine Fassung, kein Kopf, kein Preis:** schreibt nur `order_customer_details.note` (Upsert, weil Mitnehmen keine Kundenzeile hat) und ein leeres Ereignis `order.note_changed`. Ein gesetzter Gesamtpreis bleibt. Der Text steht **nie** im Ereignis ([FEST 8], ADR 0016); `null` räumt die Notiz. Grenzen wie beim Anlegen (`MAX_NOTE_LENGTH`), Nullbyte abgelehnt.
- **Recht** über `mayAmend` (offen via `OPEN_STATES`, keine Zahlung erfasst), sonst `not_amendable`. Rolle/Akteur setzt der Server, nie der Body.
- **Reihenfolge unter der Zeilensperre:** `not_found` → Idempotenz-Replay über `order_events.idempotency_key` (gleicher Text → `changed:false`, anderer Text → `replay_mismatch`, Treffer für andere Bestellung/Art → werfen) → `not_amendable` → gleicher Text wie gespeichert → `changed:false` → sonst schreiben. Der Vergleich läuft gegen die Zeile, weil das Ereignis den Text (auch keinen Hash) nicht trägt.
- Route `POST /orders/:id/note`; `amendOrder` mit `items` ersetzt die Notiz weiter als Teil der Fassung.

### AP-032: Positionsnotiz und Artikelsuche (`packages/core`)

- **Positionsnotiz:** Eine Bestellposition trägt optional `note` (1–140 Zeichen, getrimmt; leer/nur Leerzeichen abgelehnt). Die Notiz liegt in der Klasse-a-Tabelle `order_item_notes` je `(tenant_id, order_id, revision, position_no)` mit FK auf die Position (`fluvo_app` nur SELECT/INSERT, Löschung nur über den Betreiber-Pfad wie `order_customer_details`, ADR 0016) — **nie** im Event-Log; dort steht nur die Zahl `positions_with_note`, nie der Text ([FEST 8]). `amendOrder` mit `items` ersetzt die ganze Positionsliste **inkl. Notizen** (eine Oberfläche muss bestehende Notizen mitschicken, sonst entfallen sie); beim reinen Bestellartwechsel wird die Notiz in die neue Fassung kopiert.
- **Artikelsuche:** `findMenuItemSuggestions` liest die aktiven Artikel der eigenen Karte (über RLS) und filtert im Code — Nummern-Präfix zuerst, dann Namen am Wortanfang, tolerant gegen Groß/klein und ß/ss; schlägt nur vor, wählt nie aus, leere Liste ohne Treffer. Normalisierung über **eine** Funktion `normalizeSearchText` in `@fluvo/schemas` (auch von der Straßensuche genutzt). `menu_items.item_number` ist optional (Text ≤ 16, eindeutig je Tenant ohne Groß/klein; Dublette → `item_number_taken`).

### AP-068: Merkmale statt Zustände — `acknowledgeOrder` (`packages/core`)

Nicht jeder Schritt ist ein Zustand. Was neben dem Status gilt (quittiert, später „unquittiert gedruckt", Zahlung erfasst, Test), ist ein **Merkmal**: eigene Spalte, eigenes Ereignis, **kein** `canTransition`, Status bleibt (ADR 0015 Punkt 2, ADR 0010 Nachtrag 2026-10-21). Beispiel `orders.acknowledged`:

- **Unabhängige Ja/Nein-Merkmale statt einer mehrwertigen Union.** „Unquittiert gedruckt" wird ein eigenes Merkmal mit eigenem Ereignis, kein dritter Wert von `acknowledged` — sonst wäre eine nachträgliche Quittierung nach dem Notdruck nicht mehr darstellbar.
- **Idempotenz-Reihenfolge:** unter `SELECT … FOR UPDATE` zuerst das **Merkmal** prüfen (schon `true` → `{ changed: false }`, kein Ereignis — auch wenn die Bestellung inzwischen beendet ist), **erst danach** die Offen-Prüfung über `OPEN_STATES` (unquittiert + beendet → `not_open`). Umgekehrt würde ein Doppeltipp auf eine inzwischen beendete Bestellung zum Fehler.
- **Schreibweg:** bedingtes `UPDATE orders SET acknowledged = true WHERE acknowledged = false` mit Treffer-Prüfung + genau **ein** `order.acknowledged` (Payload leer, actor = Mitarbeiter-ID) in derselben Transaktion; `already_recorded` trotz Änderung → laut werfen. Spalten-Grant einzeln erweitert (Migration 0016, ADR 0022 Nachtrag). Kein `acknowledged_at` — der Zeitpunkt steht in `order_events.occurred_at`.
- **Kanalblind:** Der Befehl liest `channel` nie. Dass Hand-Bestellungen quittiert sind, entscheidet die **Eingangsschicht**: die manuelle Route übergibt `acknowledged: true` an `createOrder` (das Feld kommt nicht aus dem HTTP-Body und darf später auch nicht aus den Function-Call-Argumenten der KI kommen), `order.created` trägt das Merkmal.
- **Rückwärts-Schutz** (`true → false`) heute nur im Kern, nicht in der DB → Q68.

## Lesewege (AP-065, AP-072 — `order-reads.ts`, `order-list-rows.ts`, `day-orders.ts`, `order-history.ts`)

Lesewege schreiben nie und kippen nie wegen **einer** kaputten Zeile. Muster:

- **Zeile roh bauen, dann als Ganzes per `safeParse` gegen das Lese-Schema prüfen** (`toDayCandidate` → `DayOrderListItemSchema.safeParse`). Scheitert sie, kommt sie personenfrei nach `incomplete` (`problem: 'invalid_list_row'`, im Log nur Feldpfad und Zod-Code) — kein 500 für die ganze Liste. Die Route prüft die fertige Antwort noch einmal und wirft nur, wenn das trotzdem scheitert (echter Programmfehler).
- **Widersprüche vor dem Bauen benennen** (`dayProblem`): offener Zustand mit Endereignis → `open_with_end_event` (nie still überschreiben), Endzustand ohne Endereignis → `end_state_without_event`, Lieferung ohne Adresse, Grund passt nicht zur Art. Der Ersatzeintrag trägt nur ID, Nummer, Geschäftstag, Problemart; hält selbst er seine Form nicht, ist das eine verletzte DB-Invariante → laut werfen (ohne Werte).
- **„Jüngstes Endereignis zählt“** per `lateral … order by seq desc limit 1`, nie über `occurred_at` allein. Tagesmenge der Seite „Heute“ = `business_date = heute` ∪ jüngstes Endereignis im heutigen Geschäftstag; Vorauswahl über `orders_tenant_business_date_idx` und den Teilindex `order_events_tenant_end_occurred_idx`.
- **Obergrenze N+1:** `limit + 1` lesen, `truncated` setzen, die ältesten abschneiden; `id` als letztes Sortierkriterium. Eine Suche durchsucht **genau die Seite**, die die Liste zeigt (Liste **und** `incomplete`), und übernimmt deren `truncated`.
- **Verlauf mit Positivliste** (`OrderHistoryEventTypeSchema` in `history-reads.ts`): nur ausgewählte `order.*`-Arten, alles andere fällt schon in der Abfrage heraus; jede Art steht entweder in der Positivliste oder in `HISTORY_EXCLUDED_EVENT_TYPES` — ein Erschöpfungstest erzwingt die Entscheidung für jede neue Art. Aus dem Payload nur feste Codes (Grund, Fassungsnummer, Kanal), Akteur nur als Art (`actorKindOf`, `voice | staff | device | system`). Einträge, die die Form verletzen, fehlen und werden als `omitted` gezählt (+ personenfreie Logzeile), damit die Oberfläche „unvollständig“ sagen kann; ein bloß unbekannter Kanal lässt den Eintrag stehen und wird als `degraded` gemeldet.
- **Ungültig = unbekannt = fremd** → dasselbe `not_found` (UUID-Prüfung vor der Abfrage, RLS macht fremd zu unbekannt). Die Existenz entscheidet `orders`, damit eine Bestellung ohne Ereignisse einen leeren Verlauf hat statt 404.
- **Die Rufnummer verlässt den Kern auf keinem Listen- oder Suchweg** — nur im Detail; die Suche gibt IDs zurück (ADR 0038).
- Offen: Status × Endzeit × Grund ist in den Listen-Schemas nur per Refinement gebunden, nicht als diskriminierte Union (Rest AP-072 „W1“); die Grund-Regel steht doppelt (`refineEndState` im Schema, `reasonMismatch` im Kern).

## createOrder

Ein Befehl für alle Kanäle. Eingabe enthält `channel` nur als Information fürs Event — die Logik verzweigt nicht danach. Die Logik verzweigt nur an `order_type` und den Tenant-Einstellungen (Regel 3).

Prüft in dieser Reihenfolge: Entitlements des Tenants → Öffnungszeiten → jeder Artikel und jede Option gegen die aktuelle Speisekarte (Existenz, Verfügbarkeit, erlaubte Kombination) → (bei Lieferung, AP-020) Adresse im Liefergebiet → Mindestbestellwert.

Schreibt `orders` und `order_items` mit **eingefrorenen** Werten: Artikeltext, Variante, Einzelpreis, Optionen, Steuersatz, enthaltene USt. Historische Bestellungen hängen nie an der aktuellen Karte.

### AP-019: `pickup`/`takeaway` (`packages/core/src/create-order.ts`)

Signatur `createOrder(tx, input, { now, newId })` — `tx`/Uhr/ID-Erzeuger hereingereicht (ADR 0020, core → db); `withTenant` ruft der Aufrufer, alles in **einer** Transaktion.

- **Zod am Eingang** (`.strict()`): scheitert sie → `invalid_input`, **nichts** geschrieben. Hier sitzen die **Obergrenzen** als **benannte Konstanten** (`@fluvo/schemas`/`order-pricing.ts`): 99 Stück je Position, 50 Positionen, Einzelpreis ≤ 100 000 Cent, Summe ≤ 1 000 000 Cent (schließt Q35/Q36; die reine Rechenfunktion `price.ts` trägt **keine** Grenze).
- **Fehlerset** (typisierte Ergebnisse, nicht geworfen): `invalid_input` (Grenzen/leere Liste/`delivery` in dieser Scheibe) · `not_found` (fremder/unbekannter Artikel, Variante nicht zum Artikel, **archiviert** → wegen RLS wie unbekannt) · `item_unavailable` (`available = false`). **Kein `name_required` mehr** (seit 2026-10-27, Q62/AP-070 F1): ein fehlender Name ist nie ein Ablehnungsgrund — siehe „Name erwartet“ unten.
- **Name erwartet = Hinweis, keine Sperre:** `expectsContactName(order_type, tenants.require_name_takeaway)` (`contact-name-rule.ts`; bei Lieferung/Abholung immer, bei Mitnehmen je Tenant-Einstellung) berechnet nur der Server. Er steht in der Vorschau-Antwort `POST /api/orders/preview` als Pflichtfeld `contact_name_expected` **neben** `quote` und `verdict` — nicht in `quote` (die eine Rechnung, ADR 0040) und nicht in `verdict` (Urteil = „würde `createOrder` ablehnen“). `createOrder` prüft und meldet ihn nicht; Bestellungen ohne Namen sind regulär, Bon und Übersicht müssen ohne Namen auskommen.
- **Preise einfrieren:** jede Position gegen die AP-018-Karte prüfen, dann Variante/Einzelpreis/Steuersatz/USt in `order_items` einfrieren (`freezeOrderLines`/`exceedsOrderLimits`). Zustand `received`, genau ein `order.created` mit `seq` und **personenfreier** Payload.
- **Bestellnummer** fortlaufend je Tenant aus `order_counters` (`UPDATE … RETURNING`, serialisiert je Tenant). Lücken bei Rollback sind hinnehmbar — die lückenlose Reihenfolge trägt `order_events.seq` (fiskaler Vorbehalt S1/Q2).
- **Idempotenz „erster gewinnt":** `orders.idempotency_key` mit `unique (tenant_id, idempotency_key)` + Vorab-Lesung; eine Unique-Kollision wird im **SAVEPOINT** gefangen und die bestehende Bestellung zurückgegeben (gleicher Key, anderer Inhalt → der erste gewinnt). Die Wiederholung liefert die bestehende Bestellung mit ihrem **aktuellen** Status (nicht fest `received`) — auch nach Folgestatus/Storno kein Wurf, keine zweite Bestellung, kein neues Event (AP-030; `CreateOrderResultSchema.status` = `OrderStatusSchema`).
- **Kundendaten-Zeile** (`order_customer_details`, Klasse a) entsteht **nur**, wenn irgendein Klasse-a-Feld gesetzt ist (Mitnehmen ohne Name → keine Zeile).
- **`actor`** kommt **aus dem Input** (reine ID), nie aus `channel` abgeleitet; `channel` ist nur Event-Information.
- `businessDateFor` (rein) setzt den Geschäftstag aus `tenants.timezone` + `business_day_cutoff`. Deren Validierung an der Schreibgrenze fehlt noch (kein Tenant-Schreibbefehl → Q43). FK `order_events → orders` folgt mit AP-022/023 (Q42).

### AP-020: `delivery` (`packages/core/src/create-order.ts`)

Der `delivery`-Zweig verzweigt **nur** an `order_type`, nie an `channel` (Regel 3).

- **`CreateOrderInput` ist eine diskriminierte Union auf `order_type`:** bei `delivery` ist die **strukturierte Lieferadresse** Pflicht (`delivery_street`/`_house_number`/`_postal_code` Pflicht, `_city_district`/`_floor` optional), bei `pickup`/`takeaway` ist sie per `.strict()` **verboten**. Der Name wird bei Lieferung **erwartet** (`expectsContactName`), sperrt aber nicht — nur Hinweis über `contact_name_expected` der Vorschau. (Seit AP-078 dürfen Straße und Hausnummer fehlen, wenn eine Person handelt; die PLZ bleibt Pflicht, `amendOrder` und KI verlangen die volle Adresse. Nachgetragen wird über `completeDeliveryAddress`: [ADR 0040](../../../docs/decisions/0040-quoteorder-eine-rechnung.md) und [ADR 0022](../../../docs/decisions/0022-bestellung-aendern-fassungen-spaltengrant.md), je Nachtrag 2026-11-04.)
- **Reihenfolge der Prüfung:** Adresse → **Zone** (`resolveDeliveryZone`) → `delivery_unavailable` (Zone ohne Gebühr/Mindestbestellwert) bzw. `outside_delivery_area` (keine **oder mehrdeutige** Zone) → **Öffnungszeit** (`isOpenAt`) → `closed` → **Mindestbestellwert** (`meetsMinimumOrder`) → `below_minimum_order` → Inserts inkl. Zone/Gebühr/Adresse. (Seit AP-084 wandert die Öffnungsprüfung aus dem Lieferzweig heraus und läuft **zuerst für alle Bestellarten** — `closed` steht ganz oben; siehe AP-081/AP-084 unten.)
- **Neue typisierte Fehler** (zusätzlich zu AP-019): `outside_delivery_area` | `below_minimum_order` | `closed` | `delivery_unavailable` — alle als Ergebnis, nicht geworfen.
- **Reine Funktionen** (keine DB, Uhr/Daten hereingereicht): `resolveDeliveryZone(address, areas)` → Zone | `none` | `ambiguous` (**„genauere gewinnt"**: Ortsteil-Treffer schlägt PLZ-only, ≥ 2 gleich spezifische → `ambiguous`; Normalisierung PLZ ohne Leerzeichen, Ortsteil `trim`+lower); `isOpenAt(now, timezone, openingHours, closures)` (Fenster `[open, close)`, `close < open` = über Mitternacht am Beginntag; `weekday` 0 = Sonntag … 6 = Samstag); `applyDeliveryFee` (Gebühr der Zone in die berechnete Summe `subtotal_cents + delivery_fee_cents` über `computedTotalOf`; `total_cents` ist seit AP-077 der zahlbare Betrag); `meetsMinimumOrder` — **Mindestbestellwert gegen `subtotal_cents`** (Warenwert **ohne** Gebühr, FA-01 9a).
- **Adresse ist Klasse a:** liegt in `order_customer_details.delivery_*`, **nie** im Ereignis (auch nicht als Teilstring); `order.created` bleibt personenfrei. `orders.delivery_zone_id`/`delivery_fee_cents` sind **nullable** (Q22-Ausnahmepfad, open-questions.md Q48).
- Die Stammdaten-Tabellen (`delivery_zones`/`delivery_zone_areas`/`opening_hours`/`closures`, Migration `0003`, RLS) sind Klasse c, Laufzeitrolle **nur SELECT**; Pflegebefehl folgt (Q47). Gebühr ohne Steueraufteilung (S1, open-questions.md Q2).

### AP-021: Extras/Optionen je Variante (`packages/core/src/create-order.ts`, `order-pricing.ts`)

- Eine `createOrder`-Position trägt optional `option_ids` (UUIDs, **max 10, keine Duplikate** → sonst `invalid_input`). Der Kern löst den **Aufpreis der gewählten Variante** auf (variantenloser Artikel: Standardvariante) aus `menu_option_variant_prices`.
- **Formel:** `line_total_cents = (unit_price_cents + Σ surcharge_cents) × quantity`; `tax_cents` auf den **ganzen** Zeilenbetrag mit dem **Steuersatz des Artikels** — der Aufpreis erbt den Satz der Position (Bauannahme, Steuerberaterin-Frage → S1/Q2). Die **Einzelpreis-Obergrenze** (100 000 Cent) gilt gegen den **effektiven** Einzelpreis **inkl. Extras**.
- **`options_snapshot`** = `[{ name, surcharge_cents }]`, eingefroren, **deterministisch sortiert** (`sort_order`, Name per UTF-16-Code-Unit, `id`); `id`/`sort_order` stehen **nicht** im Snapshot. `order.created` bleibt unverändert und personenfrei.
- **Neuer typisierter Fehler `price_missing`** (Extra gefunden, aber **kein Aufpreissatz** für die gewählte Größe — **kein stilles 0 €**). Unbekannt/fremd/artikelfremd/archiviert → `not_found`; **`not_found` gewinnt vor `price_missing`**.
- Tabellen `menu_options` (Extras ohne Preis) / `menu_option_variant_prices` (Migration `0004`, RLS, Laufzeitrolle **nur SELECT**); die Preiszeile trägt `item_id` und **dreispaltige** FKs (Extra und Variante nur zum **selben Artikel**), `surcharge_cents ≥ 0`, `unique (tenant_id, option_id, variant_id)`; in `0004` auch `unique (tenant_id, item_id, id)` auf `menu_item_variants` nachgezogen. **Nicht in dieser Scheibe:** Pflegebefehl, Mengen je Extra, Pflicht-/Auswahlgruppen, kostenlose Abwahl, eigener Steuersatz je Extra, Extras im Karten-Leseweg (Q37).

### AP-075: „Ohne"-Zutaten mit Ausgleich ([ADR 0049](../../../docs/decisions/0049-ohne-zutaten-ausgleich.md), `order-pricing.ts`/`order-lines.ts`)

Weglassen allein macht nicht billiger; eine weggelassene Zutat gleicht Extras aus, höchstens bis zu deren Wert. Inhaber legt Zutaten und Ausgleich je **Gericht und Zutat** fest (Pflege-Seite AP-094).

- **Stammdaten je Gericht:** `menu_item_ingredients` mit flachem `credit_cents` je (Gericht, Zutat), ≥ 0 (auch 0); „Entfernen" = archivieren; nichts hinterlegt = kein Ausgleich. Keine Kopplung an ein Extra.
- **Eingabe:** eine Position trägt optional `removed_ingredient_ids` (UUIDs, max 20, duplikatfrei → `invalid_input`) — nur die Auswahl, nie den Betrag. Die KI bekommt das Feld erst mit der Voice-Scheibe ([FEST 11]).
- **Rechnung (`creditCentsOf`):** `Ausgleich = min(Σ credit_cents der weggelassenen Zutaten, Σ Aufpreise der Extras der gewählten Größe)`; effektiver Stückpreis `Variantenpreis + Σ Aufpreise − Ausgleich`, nie unter den Variantenpreis. Der flache Ausgleich ist größenunabhängig; größenabhängig wird er nur durch die Kappung gegen die Aufpreise.
- **Eine Rechnung, ein Eingang:** `resolveLineRemovals`/`resolveOrderLines` und `freezeOrderLines` für Vorschau, `createOrder` und `amendOrder` identisch. Fehler wie bei Extras: unbekannte/fremde/artikelfremde/archivierte Zutat → `not_found`.
- **Eingefroren in `order_items`** (append-only): `removals_snapshot` (`{name, credit_cents}`, deterministisch sortiert) und `credit_cents` (gekappt, je Stück), damit `line_total = (unit_price + Σ Aufpreis − credit) × quantity` selbsttragend bleibt. In den Lese-/Beleg-Schemas Pflicht ohne Vorgabewert; die Beleg-Form rechnet `line_total` nach, die Kappung bleibt allein im Kern.

### AP-077: Personen-Ausnahmen an `createOrder` — Gesamtpreis von Hand ([ADR 0048](../../../docs/decisions/0048-preis-ausnahme-merkmal-im-anlege-ereignis.md))

Muster für jede Ausnahme, die nur ein Mensch auslösen darf (Mindestwert-Ausnahme `waive_minimum_order`, gesetzter Gesamtpreis `manual_total_cents`, künftige weitere):

- **Berechtigung am Akteur, nie am Kanal** (Regel 3): Die Verfeinerung an `CreateOrderBaseShape` lässt jede Personen-Ausnahme nur bei `actorKindOf(actor) === 'staff'` (`user:<uuid>`) zu; `voice`, `system`, `device:` → `invalid_input`, nichts geschrieben. Keine Rollenprüfung im Kern (Annahme und Inhaber sind beide `user:`). Künftige Eingangsformen für Voice/Website per `.omit(...).strict()` ohne das Feld — das Function-Call-Schema der KI kennt es nie ([FEST 11]). `amendOrder` lehnt das Feld ab.
- **Merkmal, kein Zustand:** eigene Spalte, Felder im Payload von `order.created` (`ManualTotalSchema`: `{ manual_total: true, computed_total_cents } | { manual_total: false }`, immer ausdrücklich; alter Payload ohne Feld = nicht gesetzt), keine neue Ereignisart, kein Übergang. Person nur als `actor`.
- **Zahlbar vs. berechnet:** `total_cents` (Kopf, Fassung, Ereignis, alle Leseformen) ist der **zahlbare** Betrag; die **berechnete** Summe liest der Kern nur über `computedTotalOf(subtotal, fee)` (paketintern, auch `applyDeliveryFee`/`freezeOrderLines`/Kopierpfad). Kein Leser rechnet `subtotal + fee` selbst. Benennung im Urteil und in der Vorschau `computed_total_cents`, nie `total_cents` für die berechnete Summe (Verwechslungsgefahr).
- **Urteil:** `createOrderVerdict(quote, { waiveMinimumOrder?, manualTotalCents? })` liefert zusätzlich den zahlbaren Betrag als `Payable`-Union und das Merkmal. Mindestwert und Obergrenzen prüfen die **berechnete** Rechnung; der gesetzte Betrag wird zuletzt geprüft: > `MAX_ORDER_TOTAL_CENTS` (1 000 000, in `@fluvo/schemas` wie `MAX_UNIT_PRICE_CENTS`) → eigener Fehlercode `manual_total_exceeds_limit` (HTTP 400); gleich berechnet → **keine** Ausnahme (`NULL`, `manual_total: false`); 0 € und unter der Gebühr erlaubt.
- **DB als Boden:** CHECKs an `orders` **und** `order_revisions` (0017/0018): `>= 0`, `IS NULL OR = total_cents`, `IS NOT NULL OR total_cents = subtotal + coalesce(fee, 0)`, `<> subtotal + coalesce(fee, 0)`. Die Leseform passt dazu (Detail prüft berechnet = Bestandteile).
- **Ändern leert die Ausnahme** (`amendOrder`): `manual_total_cents → NULL`, neue Fassung trägt die berechnete Summe, `order.amended.manual_total_cleared` immer ausdrücklich; Fassung 1 behält den Preis. Nie still behalten oder überschreiben.
- **Replay** wie gehabt „erster gewinnt“ — die Lookups filtern zusätzlich auf `tenant_id`; die Bestätigung liest den Betrag vom Server.
- **Lesewege:** Vorschau `manual_total: { total_cents, computed_total_cents } | null` (`null` bei jeder Ablehnung und bei gleich), Detail `manual_total: { computed_total_cents } | null`, Listen/Heute `manual_total: boolean`, Verlauf `manual_total`/`manual_total_cleared` als Ja/Nein, **nie Beträge** (Positivliste der Verlaufsfelder als Strukturtest; kaputter Payload-Teil → `degraded`, Nicht-Objekt-Payload → `skipped`).
- **Fiskal:** `tax_cents` je Position bleiben berechnet; bei gesetztem Preis nie unkorrigiert ausweisen (Q82).

### AP-081/AP-084: Vorschau-Rechnung — Warenwert ohne Ort, Öffnungszeit für alle Bestellarten ([ADR 0040](../../../docs/decisions/0040-quoteorder-eine-rechnung.md), Nachträge 2026-11-03)

`quoteOrder`/`createOrderVerdict` sind die eine Rechnung für Anlegen und Vorschau (ADR 0040). Zwei Nachträge betreffen Rechnung und Urteil:

- **Summe immer sichtbar (AP-081):** Bei Lieferung **ohne gewählten Ort** darf die Adresse fehlen; der Lieferteil wird **tri-state** (`AwaitingPlace`), die Zone wird nie geraten (keine Gebühr, kein Mindestwert). Die Waren werden trotzdem bepreist — der **Warenwert** steht in `goods`. Das Urteil bekommt neben ok/Fehler den Zustand `incomplete: 'delivery_place_missing'` (**kein** Fehlercode; `createOrder` erreicht ihn nie, seine Eingabe trägt immer eine Adresse). Anzeige-Felder der Rechnung: `piece_total_cents` je Zeile, `item_totals` je Gericht (AP-075, nur Anzeige — nie in `order_items`/Ereignis).
- **Öffnungszeit für alle Bestellarten (AP-084):** Die Öffnungsprüfung wandert aus `resolveDeliveryTerms` in einen eigenen, bestellart- und zonenunabhängigen Schritt `resolveOpeningState`, den `quoteOrder` **zuerst** ausführt — für Abholung, Mitnehmen und Lieferung gleich. `closed` bleibt ein **Fehlercode** (echte Ablehnung, anders als `incomplete`) und steht in der Urteilsreihenfolge **ganz oben**, vor `incomplete` und jeder Zonen-/Positionsablehnung. Die Rechnung trägt oben `open: true | false`; bei `open: false` zusätzlich `reopens_at` (ISO/UTC aus `nextOpeningAt`, `null` wenn im Vorausblick keine Öffnung), und eine Lieferung hat dann keinen Lieferteil. Verhaltensänderung: Abholung und Mitnehmen außerhalb der Öffnungszeit werden jetzt mit `closed` abgelehnt. `amendOrder` nutzt weiter `resolveDeliveryTerms` ohne Öffnungsprüfung — Ändern sperrt die Öffnungszeit nicht. Keine Ausnahme „trotzdem anlegen“ (Q83).

## Geld

- Immer Ganzzahl in Cent. Nie `number` mit Nachkommastellen, nie Gleitkomma-Arithmetik.
- Steuer je Position mit dem Steuersatz des Artikels; Rundungsregel an einer einzigen Stelle im Kern.
- Summen entstehen ausschließlich im Kern. Kein Client, kein LLM, kein Modul rechnet nach.

### Preis-/Steuerrechnung (AP-018, `packages/core/src/price.ts`)

Reine Funktionen, keine DB, keine Seiteneffekte (`priceLine`, `includedTax`, `priceGoods`):

- `priceLine(unitPriceCents, quantity) = unitPriceCents × quantity`, **exakt**. `quantity` ist eine **positive Ganzzahl**; eine ungültige Menge ist ein Programmierfehler an der Grenze → **laut werfen** (`RangeError`), kein typisiertes Ergebnis. **Noch keine Obergrenze** für Menge/Preis (akzeptierte Abweichung, → `open-questions.md` Q35/Q36); die Grenze kommt mit AP-019 an die Bestellgrenze.
- **Steuer brutto + enthaltene USt je Zeile** (Bauannahme bis zur Freigabe S1): Satz in **Basispunkten** (1900/700) an **einer** Stelle (`BASIS_POINTS`). Half-up ohne Gleitkomma: `tax = floor((2·line_total·bp + (10000+bp)) / (2·(10000+bp)))`. Umstellung auf netto bliebe eine neue Migration **ohne** Neuberechnung.
- `priceGoods`: Warenwert = Summe der `line_total`; Gesamtsteuer = Summe der **je Zeile** gerundeten Steuer — **nicht** auf die Gesamtsumme gerundet („je Zeile" ≠ „je Summe", eigener Testfall).

## Entitlements

`tenants.entitlements` (JSON, per Zod-Schema typisiert): aktive Module, KI-Paket, Minutenkontingent, Overflow-Modus. Prüfung an einer Stelle im Kern (`hasEntitlement(tenant, 'kitchen')`). Upsell = Flag umlegen, kein Code-Pfad je Paket.

## Speisekarte

Zweite Kernressource, genau eine Wahrheit. Jeder Verbraucher (KI-Prompt, Website, Bon, Küche, Abrechnung) liest über den Kern. Abgeleitete Kopien (Voice-Prompt, IndexedDB) sind Caches mit Versionsnummer der Karte und werden bei `menu.changed` neu erzeugt.

### Struktur und Regeln (AP-018)

- Tabellen `menus` (genau eine je Tenant, `unique (tenant_id)`), `menu_categories`, `menu_items` (**ohne** Preisfeld), `menu_item_variants` (`price_cents`), `menu_item_ingredients` (Zutaten je Gericht mit `credit_cents` für „Ohne", AP-075). Preis hängt **immer** an der (Standard-)Variante — **jeder Artikel hat mindestens eine Variante** (K5, Runde 55). Ohne jeden Preis entsteht keine Variante → `createMenuItem` legt den Artikel nicht an (`price_missing`).
- **„Entfernen" = archivieren** (`archived_at`): archiviert bleibt alles erhalten, die Karten-Leseabfrage (`listMenuForOrdering`) filtert `archived_at is not null` **heraus**. **Wiederherstellen nur Inhaber.** Endgültig gelöscht wird nichts → `fluvo_app` hat auf den Karten-Tabellen `SELECT`/`INSERT`/`UPDATE`, **kein DELETE**.
- **„Momentan aus"** (`available=false`) bleibt in der Leseabfrage sichtbar (nur markiert), kein automatisches Zurücksetzen.
- **Steuersatz** `tax_rate` ist eine Literal-Union (`standard | reduced`), in der DB `text` mit **CHECK** `tax_rate in ('standard','reduced')`; Grenzschutz bleibt die Zod-Union. **Allergene** sind die feste Liste der **14 LMIV-Allergene** (`packages/schemas/src/allergen`), kein Freitext.
- Karten-Leseabfrage ist bewusst flach (Kategorie-Gruppierung/Varianten im Leseweg → mit der Oberfläche, `open-questions.md` Q37). Deterministische Reihenfolge `sort_order, id`.
