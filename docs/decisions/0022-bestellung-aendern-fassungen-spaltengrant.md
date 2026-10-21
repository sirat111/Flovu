# 0022 · Bestellung ändern: Fassungen, veränderlicher Kopf, erweiterter Spaltengrant

- **Status:** angenommen (Sirat, 2026-10-08)
- **Datum:** 2026-10-08
- **Stufe:** [STACK] (erweitert ADR [0021](0021-veraenderlicher-bestellkopf-spaltengrant.md))
- **Entschieden von:** Sirat

## Anlass

AP-023 (Scheibe 7: Bestellung ändern) braucht einen Änderungsbefehl, der Positionen tauscht/ergänzt und die Bestellart wechselt (FA-11, K3 Runde 56/64, K5 Runde 57). Das Fassungsmodell steht im Datenmodell: `order_items` ist append-only mit `revision` ab 1, `orders.current_revision` zeigt auf die gültige Fassung; eine Änderung legt eine neue Fassung an, nichts wird überschrieben. Der Server rechnet Summen, Liefergebühr, Zone und Mindestbestellwert neu und schreibt ein Ereignis `order.amended` mit alter/neuer Summe.

Das stößt an ADR 0021. Dort wurde entschieden: Die Laufzeitrolle `fluvo_app` darf auf `orders` **nur** die Spalte `status` ändern (`GRANT UPDATE (status)`), und die **Belegspalten** — ausdrücklich genannt: `order_number`, **Summen**, `business_date`, **`order_type`**, eingefrorene Positionen — bleiben **unveränderlich**, abgesichert durch einen Beleg-Test. AP-023 muss aber genau `current_revision`, `order_type`, `subtotal_cents`, `total_cents`, `delivery_fee_cents` und `delivery_zone_id` am Kopf ändern. Zusätzlich kann eine Änderung die **Lieferadresse** und die **Notiz** betreffen (FA-11 3d) — beide liegen in `order_customer_details` (Klasse a), die heute nur `end_reason_note` als per-Laufzeitrolle setzbare Spalte freigegeben hat (ADR 0021). Beides verlangt eine bewusste Erweiterung und die Neufassung der ADR-0021-Lesart „Summen/`order_type` sind unveränderliche Belegspalten". Offene Frage dazu: Q3 (Änderung nach Zahlung, Steuerberaterin) — unberührt, weil Änderung nur `received` + unbezahlt zulässig ist.

## Entscheidung

Analog zu ADR 0021 (Status ist eine veränderliche Projektion, die Wahrheit liegt im append-only Trail) gilt für die Änderung:

1. **Die Fassungen sind der Beleg, nicht der Kopf.** Die beweissichere, unveränderliche Tatsachenlage je Fassung bilden (a) die append-only Zeilen in `order_items` (jede Fassung bleibt erhalten, nie `UPDATE`/`DELETE`) und (b) der append-only Trail `order_events` (`order.created` mit Ursprungssummen, `order.amended` mit `from`/`to`). `order_items` behält damit das bestehende `GRANT SELECT, INSERT` — eine Änderung **fügt** eine neue Fassung an, ändert keine Zeile.
2. **Der Kopf ist materialisierte Projektion der gültigen Fassung.** `orders.current_revision`, `order_type`, `subtotal_cents`, `total_cents`, `delivery_fee_cents`, `delivery_zone_id` sind indizierbare/lesbare Projektionen des aktuellen Stands — keine zweite Wahrheit. Die Laufzeitrolle darf sie über eine **erweiterte, weiterhin spaltenbeschränkte** Rechteliste ändern: `GRANT UPDATE (status, current_revision, order_type, subtotal_cents, total_cents, delivery_fee_cents, delivery_zone_id) ON orders TO fluvo_app`. **Nie pauschal `GRANT UPDATE ON orders`.**
3. **Echte Belegspalten bleiben unveränderlich:** `id`, `tenant_id`, `order_number`, `business_date`, `channel`, `created_at`, `is_test`, `idempotency_key` — die Laufzeitrolle hat darauf kein `UPDATE`. Der Beleg-Test aus ADR 0021 wird **umformuliert** (nicht gestrichen): statt „nur `status` änderbar" weist er nach, dass genau diese Belegspalten für `fluvo_app` nicht änderbar sind und `DELETE` auf `orders`/`order_items` verboten bleibt.
4. **Klasse-a-Felder der Änderung:** Lieferadresse (`delivery_*`) und `note` in `order_customer_details` sind **Klasse a** (DSGVO-löschbar, kein Beleg) — ein `UPDATE` darauf verletzt Regel 7 nicht (ADR 0016). Die Spaltenliste des Grants wird entsprechend erweitert (`GRANT UPDATE (end_reason_note, note, delivery_street, delivery_house_number, delivery_postal_code, delivery_city_district, delivery_floor)`), oder — falls die a-Zeile fehlt — per Upsert angelegt. Die alte Adresse geht dabei verloren (gewollt: Klasse a, kein Beleg). Das Ereignis `order.amended` trägt **nie** Adresse/Notiz, nur betriebliche Werte (`from`/`to`-Summen, `order_type`, Zone/Gebühr-Deltas, `revision`).
5. **Kein Statuswechsel, Wächter im Kern.** `order.amended` bewegt die Bestellung nicht vorwärts; sie bleibt im bisherigen Zustand (`received`). Der Änderungsbefehl ist zulässig **nur**, solange die Bestellung in `received` ist (abgeleitete Menge, nicht `status = 'received'` verdrahtet) **und** keine Zahlung erfasst ist; sonst typisiertes Ergebnis „nicht änderbar". Die Prüfung lebt an **einer** Stelle im Kern, kein DB-Trigger (Regel 4/9). `order.amended` und `order.reprint_decision` werden der `OrderEventTypeSchema`-Union hinzugefügt.
6. **Nebenläufigkeit** wie ADR 0021 Punkt 6: `SELECT … FOR UPDATE` auf die Bestellzeile in `withTenant`, danach bedingtes `UPDATE … WHERE status = 'received'` und Fassungsvergabe unter der Sperre, damit zwei gleichzeitige Änderungen nicht dieselbe `revision` vergeben und keine durchgerutschte Statuskante übergangen wird.

7. **Kopf-Stand je Fassung in `order_revisions` (Sirat, 2026-10-08).** Zusätzlich zu `order_items` entsteht die append-only Tabelle `order_revisions` (`tenant_id`, `order_id`, `revision`, `order_type`, `subtotal_cents`, `delivery_fee_cents`, `total_cents`, `delivery_zone_id`, `created_at`, `created_by`-Rollen-/Actor-ID, personenfrei; RLS ENABLE+FORCE+Policy, zusammengesetzter FK auf `orders`, Laufzeitrolle `SELECT, INSERT`). Jede Fassung = eine unveränderliche Zeile = ein Bon-Stand; die Rekonstruktion braucht keinen Ereignis-Replay. Der Kopf behält die Projektionsspalten aus Punkt 2 für einfache Abfragen; die Grant-Liste aus Punkt 2 bleibt.
8. **Jede Änderung ist eine neue Fassung** — auch ein reiner Bestellartwechsel ohne Positionsänderung (Positionen werden in Fassung n+1 kopiert). Eine Fassung = ein `order.amended`-Ereignis.
9. **`order.reprint_decision`** ist ein eigener, schlanker Kern-Befehl (`recordReprintDecision`), nicht Teil des Änderungsbefehls; der Druckzustand wird als Parameter hereingereicht, bis die Druck-Stufe ihn liefert.
10. **Umfang AP-023:** Abholung → Lieferung **mit** Adresse (Grant aus Punkt 4). Reine Adressänderung, Wunschzeit-Änderung, manuelle Übersteuerung außerhalb des Liefergebiets (FA-11-T20) und Änderung nach Zahlung (Q3) sind nicht Teil der Scheibe.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Erweiterter spaltenbeschränkter Grant, Kopf als Projektion der append-only Fassungen (gewählt)** | deckt sich mit ADR 0021 (Status-Projektion) und K5 (`orders` = veränderlicher Ist-Zustand); Beleg bleibt append-only (`order_items`/`order_events`); Belegspalten bleiben geschützt; Übergangs-/Änderungslogik im Kern | ADR 0021 muss nachgezogen und der Beleg-Test umformuliert werden; Grant-Liste wächst |
| Pauschales `GRANT UPDATE ON orders` | eine Zeile Migration | öffnet `order_number`/`business_date`/`created_at` — Belegintegrität nicht mehr durch das Grant geschützt (ADR 0021 Alt. c) |
| Alte Fassung durch `UPDATE`/`DELETE` auf `order_items` ersetzen | kein wachsender Datenbestand | verletzt Regel 7 und K5 (Fassungen statt Überschreiben); kein Nachweis der alten Fassung |
| Adresse/Notiz als append-only Fassungs-Zeilen statt `UPDATE` | streng append-only auch für Klasse a | Klasse a ist DSGVO-löschbar und soll als ganze Zeile verschwinden (ADR 0016); Fassungshistorie der Adresse widerspräche der Löschbarkeit |

## Folgen

- **Neue Migration (AP-023):** erweitert die spaltenbeschränkten `GRANT UPDATE`-Listen auf `orders` und `order_customer_details` wie oben; `order_items` bleibt `SELECT, INSERT`. Keine Zeilenmutation an `order_events`.
- **Beleg-Test umformulieren** (ADR 0021 Folgen): Nachweis „`order_number`, `business_date`, `created_at`, `channel`, `id`, `tenant_id`, `idempotency_key`, `is_test` für `fluvo_app` nicht änderbar; `DELETE` auf `orders`/`order_items` verboten; `order_items`-Zeilen nicht änderbar".
- **Schemas:** `order.amended` und `order.reprint_decision` in `OrderEventTypeSchema` aufnehmen (personenfreie Payload-Form je Ereignis).
- **Kern:** Änderungsbefehl, der die Preis-/Zonen-/Varianten-Logik aus AP-019/020/021 wiederverwendet (Regel 5); `FOR UPDATE`-Serialisierung; Idempotenz je Änderungsvorgang über `order_events.idempotency_key`.
- **K5-Nachtrag** (doc-updater, Phase 6): `orders`-Kopf trägt die erweiterte änderbare Spaltenliste; Adresse/Notiz als per-Laufzeitrolle setzbare Klasse-a-Felder.
- **Grenzen bleiben:** `order_events`/Kassendaten nur anfügen (Regel 7); keine Personendaten in Payload/Logs (Regel 8); Zugriff nur über `withTenant` (Regel 6); Änderung nach Zahlung bleibt abgelehnt → Q3.

## Nachtrag 2026-10-21 (AP-068)

Die spaltenbeschränkte Grant-Liste auf `orders` aus Punkt 2 ist um **`UPDATE (acknowledged)`** erweitert (Migration `0016_order_acknowledged_grant.sql`, [AP-068](../arbeitspakete/AP-068-quittieren.md)). Grund: Quittieren setzt das Merkmal `orders.acknowledged` (ADR [0010](0010-bon-nach-quittierung-hier-essen-raus-nie-abgeholt.md), Nachtrag 2026-10-21). Keine neue Spalte, kein pauschales `GRANT UPDATE ON orders`. Der Grant-Matrix-Test (`packages/db/test/grants-matrix.db.test.ts`) ist erweitert: `fluvo_app` darf `acknowledged` schreiben, die Belegspalten aus Punkt 3 und `order_events` bleiben gesperrt. Ein DB-seitiger Schutz gegen `true → false` fehlt bewusst noch (Q68 in `docs/open-questions.md`). Entscheidung im Übrigen unberührt.

## Wann neu bewerten

wenn die Grant-Liste auf `orders` so wächst, dass sie unübersichtlich wird (Zeichen für eine gröbere Schnittform) · wenn die Steuerberaterin zu Q3 eine Vorgabe macht, die Änderung/Teilstorno nach Zahlung betrifft.
