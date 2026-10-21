# 0021 · Veränderlicher Bestellkopf mit spaltenbeschränktem UPDATE-Grant

- **Status:** entschieden (Sirat, 2026-10-08)
- **Datum:** 2026-10-08
- **Stufe:** [STACK]
- **Entschieden von:** Sirat

## Anlass

AP-022 (Scheibe 6: Zustandsmaschine und Endzustände) braucht einen schreibenden Statusübergang auf der Bestellung. Migration 0002 (AP-019) gab der Laufzeitrolle `fluvo_app` auf `orders` jedoch nur `SELECT`/`INSERT` — unter der Überschrift „Belegdaten append-only": kein `UPDATE`, kein `DELETE`. Ein Übergang (`received` → `delivered` | `handed_over` | `ended_unpaid` | `cancelled`, K3/ADR 0015) muss aber `orders.status` ändern. Das wirft zwei Fragen auf: Darf die Laufzeitrolle `orders` überhaupt verändern, ohne Regel 7 („Event-Log unveränderlich", gilt für `order_events` und Kassendaten) zu brechen? Und wo prüft der Vorwärts-Wächter die erlaubten Übergänge — in der DB (Trigger) oder im Kern? K5 (`docs/konzept/modelle/er-durchstich.md`) beschreibt `orders` bereits als **veränderlichen Ist-Zustand-Kopf** und `order_events` als **unveränderlichen Trail**; die Migration war strenger als K5.

## Entscheidung

`orders` ist der **veränderliche Bestellkopf**; die Wahrheit über das Geschehen liegt im unveränderlichen `order_events`-Trail (jeder Übergang ein Ereignis mit `from`/`to`). Im Einzelnen:

1. **`orders.status` bleibt materialisierte Spalte** — indizierbar über `orders_tenant_status_idx`, weiterhin durch den bestehenden `CHECK` auf die Wertemenge als Domänen-Boden abgesichert. Sie ist eine Projektion des Ist-Zustands, keine zweite Wahrheit: maßgeblich bleibt `order_events`.
2. **Schreibrecht spaltenbeschränkt:** `GRANT UPDATE (status) ON orders TO fluvo_app`. Spätere Scheiben erweitern die Spaltenliste einzeln je Bedarf (z. B. `acknowledged`, `collected_*`), **nie** pauschal `GRANT UPDATE ON orders`. Belegspalten (`order_number`, Summen, `business_date`, `order_type`, eingefrorene Positionen …) bleiben für die Laufzeitrolle unveränderlich; ein Beleg-Test weist das nach.
3. **Kein DB-Trigger als Übergangs-Wächter.** Die Übergangstabelle lebt an **einer** Stelle im Kern (Regel 4 „Server entscheidet jeden Übergang", Regel 9 „keine zweite Kopie der Wahrheit"). Ein Trigger müsste beim Einschieben der noch fehlenden FEST-Zustände (ADR 0015, Punkt 4) im Gleichschritt mitmigriert werden — ein zweiter, driftgefährdeter Ort für dieselbe Logik.
4. **Keine reine Ableitung des Status aus `order_events`.** Eine Projektion wäre nicht indizierbar (Küchenliste, Fahrer-Ansicht filtern über `status`); K5 legt die Spalte ausdrücklich fest.
5. **Analog für Klasse-a-Daten (ADR 0016):** `order_customer_details` erhält die Spalte `end_reason_note` (Grund-Freitext bei „Sonstiges", ≤ 200 Zeichen) mit spaltenbeschränktem `GRANT UPDATE (end_reason_note)`, geschrieben per Upsert (die a-Zeile kann fehlen). Klasse a ist DSGVO-löschbar und **nicht** Teil des GoBD-Trails — ein `UPDATE` darauf verletzt Regel 7 nicht. Im Ereignis (`order_events`) steht nur der Grund-**Code**, nie der Freitext (Regel 8: keine Personendaten/Freitext im Log).
6. **Nebenläufigkeit:** Lesen–Entscheiden–Schreiben auf der Bestellzeile wird mit `SELECT … FOR UPDATE` innerhalb `withTenant` serialisiert; danach folgt ein bedingtes `UPDATE … WHERE status = <erwartet>`, sodass ein parallel durchgerutschter Übergang nicht übergeschrieben wird.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Veränderlicher Kopf, spaltenbeschränktes `GRANT UPDATE (status)`, Wächter im Kern (gewählt)** | deckt sich mit K5 (`orders` = veränderlicher Ist-Zustand); Belegspalten bleiben schreibgeschützt; Übergangslogik an einer Stelle (Regel 4/9); Trail bleibt unveränderlich (Regel 7) | braucht eine weitere Migration und einen Beleg-Test, der die Spaltenschranke absichert |
| (a) DB-Trigger als Vorwärts-Wächter | Übergangsregel DB-nah erzwungen | zweite Kopie der Übergangstabelle (Regel 9), die bei den FEST-Zuständen (ADR 0015) im Gleichschritt mitmigriert werden müsste — driftgefährdet, Logik gehört in den Kern (Regel 4) |
| (b) Status als Projektion aus `order_events` | eine einzige Wahrheit, kein redundantes Feld | nicht indizierbar (Küchen-/Fahrerlisten filtern über `status`); K5 legt die Spalte fest |
| (c) pauschales `GRANT UPDATE ON orders` | eine Zeile Migration, keine Pflege der Spaltenliste | öffnet auch Belegspalten (Summen, `order_number`, `business_date`) für `UPDATE` — Belegintegrität nicht mehr durch das Grant geschützt |
| (d) Freitext in eigener INSERT-only-Tabelle **oder** erst später | append-only vermeidet das `UPDATE` | eigene Tabelle weicht von K5 ab (dort liegt der Grund bei `order_customer_details`); „erst später" erfüllt das Abnahmekriterium von AP-022 nicht — und ein `UPDATE` auf Klasse a ist nach ADR 0016 ohnehin zulässig |

## Folgen

- **Migration 0005 (AP-022):** `GRANT UPDATE (status) ON orders TO fluvo_app`; neue Spalte `order_customer_details.end_reason_note` (≤ 200 Zeichen) mit `GRANT UPDATE (end_reason_note)`.
- **Beleg-Tests:** „andere Spalten auf `orders` nicht änderbar" und „`DELETE` auf `orders` nicht möglich" für die Laufzeitrolle `fluvo_app` (Zwei-Tenant-Muster, echtes PostgreSQL, Rolle `fluvo_app` — `testing.md`).
- **Kommentar anpassen** in `packages/db/src/schema/orders.ts`: dort steht heute „Belegdaten append-only … kein UPDATE/DELETE" — der Kopf ist veränderlich (nur `status` via Grant), die Belegspalten bleiben unveränderlich.
- **K5-Nachtrag (AP-022)** hält fest, dass `orders` veränderlich ist (nur über die freigegebene Spaltenliste) und `end_reason_note` als Klasse-a-Feld geführt wird — **wird nicht hier geschrieben**, sondern von `doc-updater` in Phase 6 nachgezogen.
- **Grenzen bleiben:** `order_events` und Kassendaten nur anfügen (Regel 7); kein Freitext/Personendaten im Log (Regel 8); DB-Zugriff nur über `withTenant` (Regel 6); Übergangslogik nur im Kern (Regel 4).

## Nachtrag 2026-10-21 (AP-068)

`orders.acknowledged` ist wie `status` eine Projektionsspalte des veränderlichen Kopfs — maßgeblich ist das Ereignis `order.acknowledged` bzw. das Merkmal in `order.created` (Grant per Migration 0016, siehe Nachtrag zu ADR [0022](0022-bestellung-aendern-fassungen-spaltengrant.md)). Wie bei `status` schützt heute nur der Kern vor Rückwärts-Änderungen; ob die DB das zusätzlich erzwingen soll, ist offen (Q68 in `docs/open-questions.md`). Entscheidung im Übrigen unberührt.

## Wann neu bewerten

Wenn die FEST-Zustände (ADR 0015, Punkt 4) eingeschoben werden und sich die Übergangs- oder Spaltenmenge ändert · wenn die Spaltenliste der `GRANT UPDATE`-Rechte so wächst, dass sie unübersichtlich wird (Zeichen für eine gröbere Schnittform) · wenn `SELECT … FOR UPDATE` unter Last zum Engpass wird und eine andere Serialisierung nötig ist.
