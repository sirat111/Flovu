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
8. **Jede Änderung ist eine neue Fassung** — auch ein reiner Bestellartwechsel ohne Positionsänderung (Positionen werden in Fassung n+1 kopiert). Eine Fassung = ein `order.amended`-Ereignis. **Abgrenzung 2026-11-04:** Das Nachtragen fehlender Straße und Hausnummer ist keine Änderung in diesem Sinn, siehe Nachtrag 2026-11-04.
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

## Nachtrag 2026-11-04 (AP-078, Lieferadresse nachtragen)

**Vermerk:** Status dieses Nachtrags: **angenommen (Sirat, 2026-11-04)**. Die Produktregel hat Sirat am 2026-11-01 entschieden (F12): Straße und Hausnummer sind beim Anlegen weich, das Detailblatt bekommt einen Weg zum Nachtragen. Die technische Form stammt von `architect`; Sirat hat sie mit der Vorführung am 2026-11-04 bestätigt. Die weiche Eingabe und das Merkmal stehen im Nachtrag 2026-11-04 von [ADR 0040](0040-quoteorder-eine-rechnung.md).

**Stand 2026-11-04, Sirat:** Zwei der drei Annahmen sind einzeln bestätigt: Straße und Hausnummer werden nur zusammen nachgetragen, und die Lücke sperrt nichts, auch nicht das Beenden. Zusätzlich entschieden: Die Etage ist beim Nachtrag optional, die Eingabe trägt also neben `street` und `house_number` ein optionales `floor`; fehlt es, bleibt eine vorhandene Etage stehen. Die dritte Annahme, Nachtragen nur an offenen Bestellungen, hat er nicht einzeln entschieden; sie gehört zur technischen Form, die er mit der Vorführung bestätigt hat.

**Anlass.** Eine Lieferung kann künftig ohne Straße oder Hausnummer entstehen. `amendOrder` taugt nicht zum Nachtragen: Der Befehl leert einen gesetzten Gesamtpreis (Punkt 6 von [ADR 0048](0048-preis-ausnahme-merkmal-im-anlege-ereignis.md)), bestimmt Zone und Gebühr aus der Adresse neu und könnte so den Betrag ändern, sperrt nach einer erfassten Zahlung und schreibt eine Fassung mit unveränderten Positionen samt Verlauf „Geändert (Fassung n)“. Wer nur die Hausnummer nennt, hat nichts an der Bestellung geändert.

**Entscheidung.**

- **Eigener Kern-Befehl `completeDeliveryAddress`, keine Fassung.** Eine Fassung hält den Stand von Positionen, Bestellart und Beträgen fest (Punkte 7 und 8; `order_revisions` hat keine Adressspalten). Straße und Hausnummer bestimmen nichts davon, denn die Zone kommt nur aus PLZ und Ortsteil ([ADR 0029](0029-strassenliste-ohne-tenant-id.md)). Der Befehl schreibt deshalb nur Straße, Hausnummer und, falls angegeben, das Stockwerk in `order_customer_details` und ein Ereignis. Kein `order_items`, kein `order_revisions`, keine Kopfänderung; ein gesetzter Gesamtpreis bleibt. Punkt 8 gilt unverändert für alles, was Positionen, Bestellart oder Betrag berührt.
- **Eingang:** `CompleteDeliveryAddressInputSchema` mit `order_id`, `role`, `actor`, `idempotency_key` (Pflicht) und `street`, `house_number`, `floor` aus `DeliveryAddressSchema.pick(...)`, `.strict()`. Straße und Hausnummer sind Pflicht, das Stockwerk ist optional; fehlt es, bleibt ein vorhandenes stehen (beides Sirat, 2026-11-04). PLZ und Ort kommen in der Eingabe gar nicht vor: Der Befehl kann sie nicht ändern, und das hängt an der Form, nicht an einer Prüfung. Rolle und Akteur setzt der Server wie bei `acknowledgeOrder`, die Adresse steht nur im POST-Body, nie in der URL (Regel 8).
- **Ablauf:** Schemaprüfung (`invalid_input`) → `SELECT … FOR UPDATE` auf die Bestellung (`not_found`) → Idempotenz-Replay über `order_events.idempotency_key` (`changed: false`, bei abweichenden Werten `replay_mismatch`) → Bestellung offen über `OPEN_STATES` (`not_open`) → Lücke vorhanden (`not_pending`) → bedingtes `UPDATE` → Ereignis.
- **Abweichung vom Muster `acknowledgeOrder`:** Der Replay läuft wie in `amendOrder` über den Schlüssel und vor dem Schreiben. `acknowledgeOrder` erkennt die Wiederholung am gesetzten Merkmal. Das reicht hier nicht, weil eine zweite Anfrage andere Werte tragen kann und die erste sie sonst still überschriebe. Eine andere Anfrage auf eine inzwischen vollständige Adresse bekommt `not_pending`: Der erste Nachtrag gewinnt, die Oberfläche lädt neu.
- **Wiederholung mit anderen Werten ist kein Erfolg (`replay_mismatch`, 409).** Fall: Die Hausnummer 5 kommt an, das Netz bricht ab, die Person korrigiert auf 15 und sendet mit demselben Schlüssel. `changed: false` schlösse das Blatt, und der Fahrer führe zur 5. Der Befehl vergleicht deshalb die geprüften Werte mit der Zeile, das Stockwerk nur, wenn es angegeben ist. Das Ereignis trägt die Werte nicht, auch keinen Hash, weil sich eine Adresse daraus durchprobieren ließe. Hat `amendOrder` die Adresse inzwischen geändert, antwortet auch die echte Wiederholung so: Ihre Werte gelten nicht mehr, und die Oberfläche zeigt den geltenden Stand.
- **`not_pending`** heißt: nichts nachzutragen. Das gilt für Abholung und Mitnehmen, für eine vollständige Adresse und für einen kaputten Beleg ohne PLZ oder Kundenzeile. Der Befehl legt keine Zeile an (kein Upsert) und repariert keinen Beleg.
- **Ereignis `order.delivery_address_completed`:** neue Art in `OrderEventTypeSchema`, Inhalt leer. Akteur und Zeit stehen in der Ereigniszeile, die Adresse nie (Regel 8, [ADR 0016](0016-drei-datenklassen.md)). Der Verlauf zeigt „Adresse nachgetragen“ ohne Wert; `http/history-reads.ts` nimmt die Art in die Positivliste auf. Die alte halbe Angabe geht wie in Punkt 4 verloren.
- **Keine Migration.** Das Recht auf `delivery_street` und `delivery_house_number` besteht seit Migration 0006 (Punkt 4), die Spalten dürfen `NULL` sein. Auf `orders` wird nichts geschrieben, die Grant-Liste bleibt.
- **Die Lücke sperrt nichts (Sirat, 2026-11-04).** Sie ist kein Zustand und keine Kante der Zustandsmaschine (Regel 4); `advanceOrder` und `cancelOrder` prüfen sie nicht. Auch das Beenden bleibt möglich.
- **Punkt 10 bleibt.** Wer eine vollständige Adresse korrigiert oder PLZ/Ort wechselt, ändert die Adresse im Sinn von FA-11 3d. Das bleibt `amendOrder` mit Neuberechnung und neuer Fassung. Stellt sich beim Nachtragen heraus, dass die Straße nicht zur erfassten PLZ gehört, ist das dieser Weg, kein Nachtrag. Der Server gleicht Straße und PLZ nicht ab (ADR 0029: Die Straßenliste schlägt nur vor).
- **Pflicht-Hinweis bei gedrucktem Liefer-Bon.** FA-11 verlangt bei einer Adressänderung an einem schon gedruckten Liefer-Bon den nicht wegklickbaren Hinweis samt `order.reprint_decision`. Der Fahrer braucht die Adresse, das gilt beim Nachtrag erst recht. Der Hinweis folgt nach dem Speichern, er sperrt weder Nachtrag noch Beenden. Das Modul printing ist noch nicht gebaut; `recordReprintDecision` besteht bereits. In AP-078 entsteht dafür kein Code, die Anforderung gehört mit „ADRESSE NACHTRAGEN“ nach FA-06.

**Prüfung gegen die Regeln.** Regel 1: nichts Neues außer Befehl, Route und Ereignisart. Regel 3: nicht berührt, angelegt wird weiter nur über `createOrder`. Regel 4: kein Übergang. Regel 5: kein Betrag berührt. Regel 6: läuft in `withTenant`, keine neue Tabelle, Zwei-Tenant-Test nötig. Regel 7: das Ereignis wird angefügt; das `UPDATE` trifft nur Klasse a. Regel 8: siehe oben.

**Alternativen.**

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Eigener Befehl mit leerem Ereignis (gewählt)** | kein Betrag kann sich ändern, Preis von Hand bleibt, Verlauf ehrlich, keine Migration | eine neue Ereignisart mehr in Positivliste und Verlauf |
| `amendOrder` wie heute | kein neuer Befehl | leert den gesetzten Preis, rechnet Gebühr neu, leere Fassung, falscher Verlauf, sperrt nach Zahlung |
| `amendOrder` mit Sonderzweig „nur Adresse, keine Fassung“ | eine Route | bricht „eine Fassung = ein `order.amended`“ (Punkt 8), Sonderfälle im Befehl, der genau davon lebt, dass er immer neu rechnet |
| Nachtrag als Ereignis mit Adresse im Inhalt | Verlauf zeigt den Wert | verstößt gegen Regel 7 und 8: Klasse a im unveränderlichen Log wäre nicht löschbar |

**Wenn Sirat es später anders entscheidet.** Alle drei Punkte hängen an je einer Stelle: Straße oder Hausnummer einzeln nachtragen ändert das Eingabeschema und die Lücken-Prüfung. Nachtrag auch an beendeten Bestellungen entfernt `not_open` und ändert die Merkmal-Funktion. Eine Sperre beim Beenden käme als Prüfung in `advanceOrder` dazu.

**Neu bewerten,** falls die Zone je von der Straße abhängen soll. Dann ändert ein Nachtrag den Betrag und braucht eine Fassung.

## Nachtrag 2026-11-05 (Notiz ändern, erwartete Fassung)

Entschieden in Sirats Bau-Kette vom 2026-11-05.

- **Eigener Befehl `changeOrderNote`, keine Fassung.** Wie `completeDeliveryAddress` (Nachtrag 2026-11-04): Eine Notiz bestimmt weder Positionen noch Bestellart noch Betrag, also keine Fassung (`order_revisions` hat keine Notizspalte), kein Kopf, kein neu gerechneter Preis — ein gesetzter Gesamtpreis bleibt. Der Befehl schreibt nur die Klasse-a-Spalte `order_customer_details.note` (Upsert, Mitnehmen hat keine Kundenzeile) und ein leeres Ereignis `order.note_changed`; der Text steht nie im Ereignis (Regel 8, [ADR 0016](0016-drei-datenklassen.md)). `amendOrder` mit `items` ersetzt die Notiz weiter als Teil der Fassung (ADR 0022 Punkt 8 unberührt). Recht wie beim Ändern (`mayAmend`: offen über `OPEN_STATES`, keine Zahlung erfasst). Replay wie `completeDeliveryAddress` über `idempotency_key`: gleicher Text → `changed: false`, anderer Text → `replay_mismatch`.
- **`amendOrder` nimmt optional `expected_revision`.** Punkt 6 sicherte Nebenläufigkeit bisher nur über die Zeilensperre (`FOR UPDATE`) — zwei Geräte vergaben nie dieselbe `revision`, aber die zweite Änderung überschrieb die erste still. Nennt die Eingabe die Fassung, auf der sie beruht, und ist das nicht mehr die gültige, lehnt der Befehl mit `revision_changed` ab (HTTP 409, nichts geschrieben), statt die fremde Änderung zurückzunehmen. Geprüft unter der Sperre, nach Wiederholung (`changed: false`) und `not_amendable`. Fehlt das Feld, gewinnt wie bisher die letzte Änderung.

## Nachtrag 2026-11-05 (Zeit umstellen)

Entschieden in Sirats Bau-Kette vom 2026-11-05 (AP-073).

- **Eigener Befehl `rescheduleOrder`, keine Fassung.** Muster `changeOrderNote`: Die Zeit bestimmt weder Positionen noch Bestellart noch Betrag. Kein Statuswechsel, kein Bezug zu `expected_revision`, ein gesetzter Gesamtpreis bleibt stehen. Nur offen, nur am heutigen Geschäftstag, nie in die Vergangenheit; anders als die Notiz hängt das Recht nicht an einer erfassten Zahlung.
- **Spalten-Grant `UPDATE (confirmed_minutes, requested_time)`, Migration 0022.** `is_preorder` und `business_date` bleiben fest: Eine Vorbestellung bekommt nur eine neue Uhrzeit innerhalb ihres Geschäftstags, eine sofortige Bestellung nur eine neue Dauer aus dem Raster ihrer Bestellart.
- **Ereignis `order.time_changed`, personenfrei:** `from_minutes`/`to_minutes` oder `from_requested_time`/`to_requested_time`. Im Verlauf steht nur die Art, kein Wert.

## Nachtrag 2026-11-13 (AP-136): unveränderte Positionen bleiben eingefroren

Entschieden von Sirat am 2026-11-13.

- Beim Ändern einer offenen Bestellung werden unveränderte Positionen aus der gültigen Fassung wortgleich übernommen. Nur neue und geänderte Positionen werden gegen die aktuelle Karte aufgelöst und frisch bepreist.
- Das Tablet kennzeichnet eine unveränderte Position durch einen Verweis `{ from_position_no, quantity, note? }` auf ihre `position_no` in `expected_revision`. Der Verweis trägt keinen Inhalt; der Server kopiert die eingefrorene Zeile und kann so keinen alten Preis für anderen Inhalt übernehmen (Regel 5 bleibt gewahrt). Jede Position lässt sich höchstens einmal übernehmen.
- Eine so übernommene Position geht auch dann durch, wenn ihr Gericht inzwischen „momentan aus“ ist oder einen anderen Preis hat. Die Vorschau nimmt denselben Weg, damit Vorschau und Speichern gleich rechnen.
- **Menge:** Verringern und unverändert übernehmen gehen immer. Erhöhen geht mit dem eingefrorenen Stückpreis, solange das Gericht zu haben ist; sonst wird abgelehnt. Diese Regel steht an einer Stelle (`packages/core/src/carried-quantity-rule.ts`) und ist vorläufig; ob das Erhöhen bei „aus“ erlaubt sein soll, entscheidet Sirat noch.
- Punkt 8 (jede Änderung ist eine neue Fassung mit einem `order.amended`) und die Punkte 2 und 7 (Kopf als Projektion, Fassungen nur anfügen) bleiben unberührt. Keine Migration, kein neues Grant.
- **Offen:** Positionen, deren Gericht gar nicht mehr auf der Karte steht, sperren am Tablet weiter das Speichern. Der Server kann sie übernehmen; es fehlt der Weg, sie in der Vorschau mitzurechnen (eigenes Paket).

## Wann neu bewerten

wenn die Grant-Liste auf `orders` so wächst, dass sie unübersichtlich wird (Zeichen für eine gröbere Schnittform) · wenn die Steuerberaterin zu Q3 eine Vorgabe macht, die Änderung/Teilstorno nach Zahlung betrifft.
