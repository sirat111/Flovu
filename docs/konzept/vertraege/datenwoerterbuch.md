# K5 · Datenwörterbuch für den Piloten-Durchstich

- **Status:** abgenommen (2026-10-06, Sirat) — mit **vier Vorbehalten**, die den Durchstich nicht blockieren: S1 (Positionspreis brutto + `tax_cents`), Q2 (`order_collections` statt `payments`/TSE), A1–A6 (Löschfristen/Einwilligung), A4 (Gesundheitsdaten im Notizfeld). · **Paket:** AP-007 · **Skill:** `konzept-vertraege`
- **Zweck:** Je Tabelle die **Datenklasse**, die Personendaten-Felder, die Lösch-/Aufbewahrungsregel und offene Vorbehalte. Beziehungen und Kardinalitäten stehen im ER-Diagramm ([../modelle/er-durchstich.md](../modelle/er-durchstich.md)).
- **Maßgeblich, sobald Code existiert, ist das Schema — nie beides pflegen.** Für **gebaute** Tabellen (angelegt in `packages/db/migrations`) steht hier nur ein **Kurz-Eintrag** mit Verweis auf das Drizzle-Schema (`packages/db/src/schema/…`) bzw. Zod-Schema (`packages/schemas/src/…`) plus das, was **nur hier** gilt: Datenklasse, Personendaten-Felder, Lösch-/Aufbewahrungsregel, offene Vorbehalte. Für **nicht gebaute** Tabellen bleibt die vollständige Feldbeschreibung.

## Konventionen

- **Typen (fachlich):** `Kennung` (UUID) · `Text` · `Cents` (Ganzzahl in Cent, [FEST]) · `Zahl` · `Ja/Nein` · `Zeitpunkt` (UTC, [STACK]) · `Datum` · `Uhrzeit` · `Dauer` · `Status-Liste` (String-Literal-Union aus dem Schema, keine freien Strings) · `JSON`.
- **Datenklasse (ADR [0016](../../decisions/0016-drei-datenklassen.md), entschieden — dokumentierte Ergänzung zu Briefing §5.2, zwei Klassen):** **(a)** DSGVO-löschbar · **(b)** GoBD-pflichtig, 10 Jahre, ohne Personenbezug · **(c)** betrieblich. **Löschung = ganze personenbezogene Zeile löschen** (nicht in-place pseudonymisieren), der Beleg (b) bleibt (Briefing §5.2, DB 5.2/C-Antwort 2). Nur die konkreten **Fristen** bleiben offen (Anwalt A1–A6). Beschäftigtendaten (`users`, `staff_shifts`, `cash_settlements` je Mitarbeiter, `auth_*`) sind **nicht (c)** und **nicht** der Kundenlöschung unterworfen (eigene Frist § 26 BDSG → A5).
- **`tenant_id`** (Kennung, Pflicht) trägt **jede** Tabelle mit Verweis auf `tenants(id)` (Ausnahmen `streets` und öffentliche Referenzdaten). Bei der Übersetzung wird `tenant_id not null` **und** die RLS-Policy je Tabelle in **derselben** Migration gesetzt (DB 1.6).
- **Fremdschlüssel:** Jede `Kennung`, die auf eine andere Tabelle desselben Tenants verweist, referenziert **zusammengesetzt `(tenant_id, id)`** (Skill `fluvo-multi-tenant`, DB 1.1). Ausnahme: die tenant-agnostischen Lookup-Schlüssel (`devices.token_hash`, `voice_calls.provider_call_id`, `voice_agents`, `auth_sessions.token_hash`, `invitations.token_hash`), die **global** eindeutig sind und den Tenant *vor* dem Setzen ableiten (kein `BYPASSRLS`, DB 1.4/1.5).
- **Geld:** `Cents` (Ganzzahl). Rundung an **einer** Stelle im Kern; Währung EUR als Annahme (Single-Currency, DB 4.3).
- **Bestellzustände:** `orders.status` trägt die in **K3** abgenommene String-Literal-Union `received \| delivered \| handed_over \| ended_unpaid \| cancelled` (aus dem Zod-Schema; **kein** DB-`ENUM`; „offen/terminal" als abgeleitete Mengen im Kern). Nur `tenants.status` bleibt Platzhalter → **K9/FA-20** ([../modelle/zustand-bestellung.md](../modelle/zustand-bestellung.md)).
- **Leitlinie „anpassbar je Restaurant" (ADR [0019](../../decisions/0019-anpassbar-je-restaurant.md)):** Was sich je Restaurant unterscheidet, ist eine **Einstellung je Restaurant mit Standardwert**, nur vom Inhaber änderbar (Rechte K9/FA-20): `tenants.business_day_cutoff` (Std 04:00), `require_name_takeaway` (Std false), `delivery_time_step/_max_minutes` (Std 15/120), `pickup_time_step/_max_minutes` (Std 10/60), `preorder_highlight_minutes` (Std 30), `counter_payment_methods` (Std nur `bar`), dazu die eigenen Gründe in `tenant_end_reasons`.
- **Konkrete Löschfristen:** [OFFEN] Q10 (Anwalt). Vorläufig genannte Werte (z. B. 12 Monate) stehen unter Vorbehalt.
- **Kassieren ruht im Piloten ([ENTSCHIEDEN Sirat 2026-10-18], ADR [0033](../../decisions/0033-fluvo-kassiert-vorerst-nicht.md)):** fluvo kassiert vorerst **nirgends**. Die Kassen-/Schicht-/Abschluss-Tabellen (`order_collections`, `orders.payment_method`, `staff_shifts`, `cash_settlements`, `cash_settlement_confirmations`, `counter_payment_methods`) **bleiben im Modell, werden im Piloten aber nicht beschrieben** — es wird keine Zahlung erfasst. `handed_over` bedeutet **„übergeben/abgeholt"** (ohne Geld). `business_day_closings` bleibt aktiv (Tor „keine fällige Bestellung offen", ohne „alle Mitarbeiter-Abschlüsse bestätigt"). Append-only ([FEST 7]) gilt unverändert, falls das Kassieren zurückkommt.

---

## Gebaute Tabellen (Schema maßgeblich)

Feld-Ebene (Typ, Pflicht, CHECKs, Unique, Grants, RLS) steht im Schema; hier nur Datenklasse und das, was **nur hier** gilt. Schema = `packages/db/src/schema/<name>.ts` (+ Zod in `packages/schemas/src/<name>.ts`, wo vorhanden).

| Tabelle | Klasse | Nur hier (Personendaten · Löschung/Aufbewahrung · Vorbehalt) |
|---|---|---|
| `tenants` | c | Keine Kunden-Personendaten (der Restaurant-Name gilt bis Q98 vorsichtshalber als Personendatum, siehe `tenant_directory`). Trägt die Einstellungen „anpassbar je Restaurant" (oben). `status` = Platzhalter → K9/FA-20. Kein Wechselgeld-Start (ADR 0012); TSE-Einrichtung Betreiber-Sache (Q2/Q5). |
| `order_counters` | c | Je-Tenant-Zähler für `orders.order_number` — **nie globaler Serial** (verrät Fremdvolumen, DB 1.2). Keine Personendaten. |
| `users` | **a (Beschäftigtendaten)** | Personenbezug: `name`, `email` (Inhaber-Link), `pin_hash` (nur Hash, nie geloggt). **Deaktivieren statt löschen** (`active=false`); ein Klasse-(a)-Löschjob darf `users` **nicht** kundenlöschen (tabellen-/regelscharf, C B2). Eigene Frist § 26 BDSG → **A5**. |
| `devices` | c | `token_hash` (≥128 Bit, global eindeutig, an Tenant/Zweck gebunden, ablaufend, **nie geloggt**); Lookup Token→Gerät→Tenant vor gesetztem Tenant (kein `BYPASSRLS`, DB 1.4). Keine Kunden-Personendaten. |
| `auth_sessions` | a (Beschäftigtenbezug via `user_id`) | Aktive Anmeldung am Gerät: Cookie-`token_hash` global eindeutig, **nie geloggt**; `expires_at` +24 h Deckel; höchstens eine aktive Sitzung je Gerät. Kurze Frist → Q10. Rolle kommt per JOIN aus `users` (eine Quelle). Migration 0008. |
| `auth_attempts` | a (Beschäftigtenbezug) | Fehlversuch-/Sperrzähler je (Tenant, Gerät) **und** je (Tenant, Person), `locked_until` (5 Versuche/5 min). Migration 0008. |
| `invitations` | a (Beschäftigtenbezug via `user_id`) | Einmalige, ablaufende Inhaber-Einladung (ADR 0026): `token_hash` nur als Hash, global eindeutig (Lookup vor Tenant); `purpose` `owner_setup \| owner_reset`; `used_at` einmalig. Nie geloggt. |
| `menu_item_ingredients` | c | Keine Personendaten. Zutaten je Gericht für „Ohne“ (ADR 0049): `credit_cents` = **flacher Ausgleich je (Gericht, Zutat)**, ≥ 0 (CHECK), auch 0; keine Kopplung an ein Extra. **„Entfernen“ = archivieren** (`archived_at`, wie `menu_options`); nichts hinterlegt = kein Ausgleich. Partieller **Unique-Index auf den Namen je Gericht ohne Groß/klein** (`lower(name)`, nur `archived_at is null`) — Archivieren gibt den Namen wieder frei. Dreispaltige FK an `menu_items` (nur Zutat zum eigenen Gericht). Der tatsächlich abgezogene Betrag rechnet der Server. Pflege nur Inhaber (AP-094): `fluvo_app` hat `SELECT, INSERT, UPDATE`, **kein DELETE** (Entfernen = archivieren). Migration 0019 (Tabelle). |
| `menus` · `menu_categories` · `menu_items` · `menu_options` · `menu_item_variants` · `menu_option_variant_prices` | c | Keine Personendaten. **Eine Karte je Tenant** (`unique (tenant_id)` auf `menus`, [FEST 3/9]). `menu_items`: `tax_rate` CHECK `('standard','reduced')`; `allergens` = feste Literal-Liste der **14 LMIV-Allergene** (kein Freitext); **kein `base_price_cents`** (Preis immer an der Variante), **kein `price_valid_from`**; `item_number` **optional**, je Tenant eindeutig ohne Groß/klein (Migration 0012, Verletzung → `item_number_taken`). **„Entfernen" = archivieren** (`archived_at`): Karten-Abfragen filtern Archiviertes heraus, Wiederherstellen nur Inhaber, nichts wird gelöscht. Jeder Artikel hat **mind. eine Variante** (ohne Größe = Standardvariante), im Kern erzwungen. Aufpreis je (`option`,`variant`) **direkt** (kein Faktor/Staffel). |
| `delivery_zones` · `delivery_zone_areas` | c | Keine Personendaten. **Kein PostGIS** — Zone deterministisch über PLZ/Ortsteil-Liste (`unique (tenant_id, postal_code, district)`, NULL-sicher); echter Mehrfachtreffer → „mehrdeutig" (Übergabe FA-03/FA-05). Geocoder (Q6) nur Existenzprüfung. Fehlende Dauerwerte: kein Standard, KI übergibt. |
| `opening_hours` · `closures` | c | Keine Personendaten. Fenster über Mitternacht (`close_time < open_time`), gehört zum Beginntag; `tenants.business_day_cutoff` darf **nicht in ein Fenster** fallen. `closures.note` = betrieblicher Freitext, **keine Personendaten** (redact, C B4). |
| `orders` | b | **Ohne Personenbezug** (Personendaten in `order_customer_details`). `status` K3-Union; `business_date` fix aus der Fälligkeit (Sofort: Anlage, Vorbestellung: Wunschzeit, in `tenants.timezone` + `business_day_cutoff`). Nur `status, current_revision, order_type, subtotal/total/delivery_fee_cents, delivery_zone_id` sind für `fluvo_app` änderbar (ADR 0021/0022), Belegspalten nicht, kein DELETE. **Kassierung nicht hier, sondern `order_collections`.** `is_test` → S2. **AP-073 (Migrationen 0020–0022):** `confirmed_minutes` (Dauer in Minuten, Rasterwert) und `requested_time` (Wunschzeit einer Vorbestellung) sind gebaut — Klasse b, **ohne Personenbezug**, für `fluvo_app` änderbar (`GRANT UPDATE`, 0022; Zeit umstellen ist ein Merkmal, keine Fassung, Ereignis `order.time_changed`); CHECKs halten `is_preorder`/`requested_time` und das Raster je Restaurant (`tenants`, 0020) konsistent. `quoted_minutes`, `payment_method`, `driver_id` bleiben Modell, **noch nicht gebaut** (ADR 0008). **AP-068:** `acknowledged` (Ja/Nein, Merkmal „quittiert", betrieblich, ohne Personenbezug) ist zusätzlich für `fluvo_app` änderbar (`GRANT UPDATE (acknowledged)`, Migration 0016, Nachtrag ADR 0022); Projektion wie `status` — maßgeblich sind `order.created` (Merkmal beim Anlegen, Hand-Bestellung `true`) und `order.acknowledged`. Kein `acknowledged_at` (Zeitpunkt steht in `order_events.occurred_at`). Schutz gegen `true → false` heute nur im Kern → Q68. **AP-077 ([ADR 0048](../../decisions/0048-preis-ausnahme-merkmal-im-anlege-ereignis.md), Migration 0017/0018): `total_cents` bedeutet jetzt den zahlbaren Betrag** (von Hand gesetzt, sonst berechnet); die berechnete Summe ist `subtotal_cents + coalesce(delivery_fee_cents, 0)` (Kern: nur `computedTotalOf`). Neu `manual_total_cents` (Cents, nullable, Klasse b, ohne Personenbezug), für `fluvo_app` änderbar, weil `amendOrder` sie leert. CHECKs: `>= 0`; `IS NULL OR = total_cents`; `IS NOT NULL OR total_cents = subtotal + coalesce(fee, 0)`; `<> subtotal + coalesce(fee, 0)` (0018). Steuerliche Behandlung → Q82. |
| `order_items` | b | Eingefrorene Positionen **je Fassung** (`revision`, `position_no`), **append-only** (`SELECT, INSERT`). Einzelpreis = Preis der gewählten (bzw. Standard-)Variante, **[VORSCHLAG] brutto** + `tax_cents` je Position → **S1** (bis zur Antwort so gebaut, danach unveränderlich). `options_snapshot` festes Schema (`name`, `surcharge_cents`), deterministisch sortiert. Einzelpreis-Obergrenze 1 000 € gegen den effektiven Preis inkl. Extras. Keine Personendaten. **AP-065:** zusätzlich `item_number_snapshot` (Artikelnummer beim Anlegen/Ändern **eingefroren**, nullable, alte Bestellungen ohne; Migration 0014). **AP-075 (ADR 0049):** additiv `removals_snapshot jsonb` (`{name, credit_cents}` je weggelassene Zutat, deterministisch sortiert) und `credit_cents` (CHECK ≥ 0; der gekappte, tatsächlich abgezogene Ausgleich je Stück); `line_total = (unit_price + Σ Aufpreis − credit) × quantity` bleibt selbsttragend nachrechenbar. Beide mit Default, in den Lese-/Beleg-Schemas Pflicht ohne Vorgabewert. Migration 0019. |
| `order_revisions` | c | Kopf-Stand je Fassung (= Bon-Stand), **append-only** (`SELECT, INSERT`), **personenfrei** (keine Adresse/Notiz; `created_by` = reine Actor-ID). Erlaubt Rekonstruktion ohne Ereignis-Replay; Beleg bleibt `order_items` + `order_events`. Migration 0006. **AP-077:** `total_cents` = zahlbar, `manual_total_cents` nullable mit denselben vier CHECKs wie `orders` (Migration 0017/0018); bleibt `SELECT, INSERT` — eine Änderung schreibt die neue Fassung ohne gesetzten Preis, Fassung 1 behält ihn. |
| `order_events` | b | **Append-only, ohne Personendaten** — GoBD-Audit-Trail und Inhaber-Log (`SELECT, INSERT`, nie `UPDATE`/`DELETE`). `payload` nur IDs/Codes/Beträge/Zeiten; **Storno-/`ended_unpaid`-Grund ist ein Code** (Literal-Union oder `tenant_end_reason:<id>`), **nie Freitext**. `consent.recorded`/`consent.revoked` als Einwilligungs-Nachweis (Fragetext-Version, Antwort Ja/Nein, Bezug, `actor` — **ohne Name/Rufnummer/Audio**, C B5/B6, ADR 0007). `seq` je Bestellung (CHECK `(order_id is null)=(seq is null)`); `actor` reine ID. Payload-Prüfung je Typ (diskriminierte Union) offen → K6/Q39. Migration 0000, Zod `order-event.ts`. **AP-065:** Teilindex `order_events_tenant_end_occurred_idx` auf `(tenant_id, occurred_at)` für Endereignisse (Liste „Erledigt heute"); Migration 0015. **AP-068:** Ereignis `order.acknowledged` (Payload leer, `actor` = Mitarbeiter-ID, kein Statuswechsel; `confirmed_minutes` kommt später als optionales Feld, L37); `order.created` trägt zusätzlich das Merkmal `acknowledged`. **AP-077 (ADR 0048):** `order.created` trägt `ManualTotalSchema` — `{ manual_total: true, computed_total_cents }` oder `{ manual_total: false }` (alter Payload ohne Feld = nicht gesetzt); `total_cents` im Payload ist der zahlbare Betrag; die Person nur als `actor`. `order.amended` trägt `manual_total_cleared` (Ja/Nein, immer ausdrücklich). Keine neue Ereignisart. **AP-078 (ADR 0022, Nachtrag 2026-11-04):** Ereignis `order.delivery_address_completed` (Payload leer, `actor` = Mitarbeiter-ID, kein Statuswechsel, keine Fassung); die Adresse steht nie darin, auch nicht der alte Wert. **AP-071 (ADR 0022, Nachtrag 2026-11-05):** Ereignis `order.note_changed` (Payload leer, `actor` = Mitarbeiter-ID, kein Statuswechsel, keine Fassung); der Notiztext steht nie darin. **AP-073:** Ereignis `order.time_changed` (Payload nur `from_minutes`/`to_minutes` bzw. `from_requested_time`/`to_requested_time`, `actor` = Mitarbeiter-ID, kein Statuswechsel, keine Fassung); keine Person, kein Betrag. **AP-094 (ADR 0049):** drei Zutatenpflege-Ereignisse ohne Bestellbezug (`order_id`/`seq` null), `actor` = Inhaber-ID: `menu_ingredient.created` (Payload `item_id`, `ingredient_id`, `credit_cents`), `.updated` (`item_id`, `ingredient_id`, `name_changed`, `credit_from`, `credit_to`), `.archived` (`item_id`, `ingredient_id`) — nur IDs/Cent/Ja-Nein, **nie der Name** (Protokoll bleibt pflegbar). |
| `event_dispatch` | c | Outbox-Cursor (`pending \| dispatched`), getrennt von `order_events`, damit dieses append-only bleibt (hier ist `UPDATE` erlaubt). Keine Personendaten. |
| `order_customer_details` | **a** | **Die Personendaten einer Bestellung:** `contact_name` (nullable — erwartet bei Telefon/KI, Lieferung, Abholung; bei Mitnehmen nur wenn `require_name_takeaway`; seit 2026-10-27 nur **Hinweis, keine Sperre** — `createOrder` lehnt ohne Namen nicht ab, die Vorschau meldet `contact_name_expected`, Sirat AP-070 F1), `contact_phone` (Rufnummer wie eingegeben), `contact_phone_key` (bereinigter Ziffern-Suchschlüssel `phoneKeyOf`, Klasse a, **ohne Index**; Auskunft/Löschung greifen hier, auch **ohne** `customers`-Zeile, C B8; ADR 0066/Q70 gelöst, Migration 0047), `customer_id` (Verweis auf `customers`, nur bei „Ja"; FK `ON DELETE SET NULL (customer_id)`; Migration 0047/0048), `note` (Küche/Fahrer-Freitext, kann Gesundheitsdaten Art. 9 → **A4**; redact, **nie** in Events/Logs/URLs/Voice), `end_reason_note` (≤ 200, nur bei `sonstiges`, redact), `delivery_*` (Stand beim Anlegen; ändern dürfen nur `amendOrder` und der Nachtrag `completeDeliveryAddress`, Letzterer nur Straße, Hausnummer und Stockwerk, nie PLZ oder Ort, ADR 0022). **Beziehung 1:0..1** — bei Mitnehmen ohne Angaben **keine Zeile**. **Löschung = ganze Zeile** nach Frist (Q10/A2), `orders`/`order_items`/`order_events` bleiben; `customer_id` `ON DELETE SET NULL`. `note`/`delivery_*` per Laufzeitrolle änderbar (Klasse a, kein Beleg), `contact_name`/`contact_phone` nicht. Die `note` ändern `amendOrder` (als Teil der Fassung) und der eigene Befehl `changeOrderNote` (ohne Fassung, ADR 0022 Nachtrag 2026-11-05). Bon-Nachdruck nach Löschung ohne Name/Adresse/Telefon (DB 5.3). **Papier-Stationsbon liegt außerhalb der Löschung → Q20.** |
| `order_item_notes` | **a** | Positionsnotiz je Fassung/Position (≤ 140 Zeichen), **append-only** (`SELECT, INSERT`) — eine Änderung schreibt die Notizen der neuen Fassung. Endgültiges Löschen nur über den Betreiber-Pfad als **ganze Zeile** (wie `order_customer_details`), nicht über die Laufzeitrolle. Migration 0013. |
| `customers` | **a** | **Stammkunde je Restaurant (ADR 0066):** `phone_display`, `phone_key` (Ziffern-Suchschlüssel `phoneKeyOf`, `unique (tenant_id, phone_key)`, CHECK `^[0-9]{1,20}$`), `name`, **eine** Adresse als Spalten (`street`/`house_number`/`postal_code`/`city_district`/`floor` — **keine** Tabelle `customer_addresses`, F6), `consent_logged_at`, `created_at`, `last_order_at`, `last_taken_over_at`. Der Eintrag existiert nur bei „Ja"; der Einwilligungs-Nachweis liegt personenfrei in `order_events` (`consent.recorded`/`consent.revoked`), **nie hier**. **Löschung = ganze Zeile** über `eraseCustomerData` bzw. Frist (ab letzter Bestellung mit „Ja", 1–24 Monate, Vorgabe 24 → Q10/Q96). Nie in Ereignissen/Logs/URLs. Migration 0047. |
| `deletion_log` | c | **Löschregister (ADR 0066 Abschnitt 7), personenfrei, append-only** (`SELECT, INSERT`, nie `UPDATE`/`DELETE`): `seq` (DB-vergeben, Auslieferungsreihenfolge), `tenant_id`, `target_kind` (`customer`/`order_details`/`order_notes`), `target_id` (UUID), `occurred_at`. **Nur interne UUIDs, nie Rufnummer oder deren Hash.** Entsteht im selben Schritt wie die Löschung; der Sicherungs-Container schiebt jeden Eintrag verschlüsselt zum zweiten Ort, nach einem Rückspielen wendet `register-apply` ihn an. Migration 0048. |
| `order_quotes` | **a** | **Angebot mit Nummer ([ADR 0070](../../decisions/0070-angebot-mit-nummer.md)), kurzlebige Kopie.** Klasse je Feld: `draft` **a** (Entwurf in der Form der `createOrder`-Eingabe ohne `actor`/`channel`/`idempotency_key`, Zod `SavedQuoteDraftSchema` in `saved-quote.ts`: Name, Rufnummer, Lieferadresse, Bestellnotiz, Positionsnotizen, Antwort auf „Adresse merken?“, auch von Anrufern ohne Bestellung); `id` (= `quote_id`, zufällige UUID), `conversation_ref` (interne zufällige Kennung des Gesprächs, nie die Rufnummer), `total_cents` (zahlbare Summe beim Ablegen), `created_at`/`expires_at`/`superseded_at` **c** (personenfrei, kein Beleg). Je Gespräch höchstens ein gültiges Angebot; ungültig gemacht bleibt ungültig (`fluvo_app` ändert nur `superseded_at`, die Policy verbietet das Zurücksetzen). **Frist:** bis Gesprächsende, höchstens 10 min (CHECK). **Löschweg a:** ganze Zeile per `DELETE` am Gesprächsende (`discardConversationQuotes`) oder vom Aufräum-Takt (beim Start, dann jede Minute); **nicht** in `eraseCustomerData`, `deletion_log`, Auskunft oder Export (ADR 0066 Abschnitt 8, Nachtrag 2026-12-08; Rechtsfragen Q118). Nie in `order_events`, Logs, Fehlermeldungen, URLs. Migration 0055. |
| `order_collections` | b | **Tresen-Kassierung, append-only** (`SELECT, INSERT`): `cash_cents`/`voucher_cents`, `shift_id`, `collected_by`, `collected_at` (erfasst)/`occurred_at` (tatsächlich), `collected_late` (Nachtrag nach Ausfall). Ein Satz je Bestellung. Ersetzt die früher an `orders` gedachten `collected_*`-Spalten ([FEST 7]). **Ruht im Piloten** (ADR 0033). Migration 0007. |
| `staff_shifts` | **a (Beschäftigtendaten)** | Tresen-Schicht (offen/geschlossen), **kein Wechselgeld-Start** (ADR 0012). Über `user_id` + Zeiten Arbeitszeitdaten — eigene Aufbewahrung § 26 BDSG, **nicht** Kundenlöschung (C B3, Frist → **A5**). `SELECT, INSERT` + `UPDATE (status, ended_at)`. **Ruht im Piloten.** Migration 0007. |
| `cash_settlements` | b | Abschluss je Mitarbeiter: `expected_cash_cents` (Soll = Summe `order_collections.cash_cents` der Schicht), Gutschein-Zeile `expected_voucher_cents`/`voucher_count` (getrennt), `reported_cash_cents`/`reported_by`, `comment` (Pflicht bei Abweichung, **keine Personendaten**, C B4, → S3). **Append-only**. Beschäftigtenbezug via `user_id` (A5). Bestätigung ausgelagert in `cash_settlement_confirmations`. **Ruht im Piloten.** **Bewusste Abweichung von Briefing §5.2** („je Fahrer"/Wechselgeld): im Piloten Tresen-Abschluss je Mitarbeiter, nur bar/Gutschein, ohne Wechselgeld (ADR 0012), ohne Fahrer (Fahrer-Kassensturz später mit `driver_shifts`, ADR 0008) — **nicht still an §5.2 angleichen**. Migration 0007. |
| `cash_settlement_confirmations` | b | Inhaber-Bestätigung eines Abschlusses, **append-only**, `unique (tenant_id, settlement_id)`: `confirmed_by`, `self_confirmed`, `closed_with_discrepancy` + `discrepancy_reason` (Pflicht bei Abweichung, keine Personendaten, C B4 → S3). **Ruht im Piloten.** Migration 0007. |
| `business_day_closings` | b | Tagesabschluss (FA-16 Schritt b), **append-only**, `unique (tenant_id, business_date)`: `closed_by` (Inhaber), `closed_at`. Nach dem Satz kein Storno aus Endzustand mehr (K3); vergessener Abschluss sperrt den Betrieb nicht. Keine Personendaten. Migration 0005 (SELECT)/0007 (INSERT). |
| `voice_agents` | c | Zuordnung Retell-Agent → Restaurant (Migration 0050). Keine Personendaten. `provider_agent_id` global eindeutig (Lookup vor gesetztem Tenant, kein `BYPASSRLS`, DB 1.5). Widerruf über `revoked_at` ist endgültig, kein DELETE. `role` (Migration 0053, heute nur `order`): höchstens ein nicht widerrufener Agent je Restaurant und Rolle; die Laufzeitrolle setzt sie beim Anlegen und ändert sie nie. |
| `voice_agent_syncs` | c | Abgleich-Stand eines Agenten mit Retell, eine Zeile je Agent (ADR 0068, Migrationen 0053/0054). **Keine Personendaten;** Fehler nur als bekannter Code, nie Text des Anbieters. `provider_flow_id` ist **global eindeutig** — bewusste Ausnahme von der Eindeutigkeit je Tenant, weil ein Ablauf bei Retell genau einem Stand gehört. Kein DELETE; `retired` ist endgültig. Rundblick-Policy `voice_sync_scan`: nur SELECT, nur ohne gesetzten Tenant, nie `retired`. |
| `streets` | c | Gemeinsame **Straßenliste aus OpenStreetMap** (ADR 0029/AP-034) — **keine `tenant_id`**, öffentliche Daten ohne Personenbezug, für alle Tenants identisch (zweite dokumentierte Ausnahme von Regel 6 nach `tenants`). Trennung beim Lesen über Join gegen `delivery_zone_areas` in `withTenant`; `fluvo_app` nur lesen, Schreiben nur per Import. Migration 0011. |
| `tenant_directory` | Betreiber-Abrechnung | **Verzeichnis der Restaurants für den Betreiber-Bereich** ([ADR 0069](../../decisions/0069-betreiber-bereich-abrechnung-und-provision.md) Nachtrag 2026-12-10, [Konzept](../betreiber-bereich.md) §3): `tenant_id`, Anzeigename `name`, `created_at`; **kein Fremdschlüssel** auf `tenants`. Entsteht in `createTenant` durch die Wartungsrolle; `fluvo_operator` liest über alle Restaurants, `fluvo_app` hat kein Recht; einzige Änderung: die Wartungsrolle kann `name` leeren, sonst kein Ändern, kein Löschen. **Personendaten:** `name` gilt bis zur Klärung von Q98 vorsichtshalber als Personendatum (nie in Logs, Fehlermeldungen, URLs). **Frist:** offen (Q112); die Zeile überlebt die Löschung des Restaurants. **Löschweg:** offen; ein Löschweg für Restaurants lässt die Zeile stehen und leert nur den Namen. Migration 0058. |
| `operator_audit_log.customer_tenant_id` | Betreiber-Abrechnung | Kennung des Kunden-Restaurants im Betreiber-Protokoll ([ADR 0071](../../decisions/0071-betreiber-zugang.md) Nachtrag 2026-12-10): Pflicht genau bei `operator.contract_versioned` und `operator.billing_details_changed`, sonst verboten (CHECK `operator_audit_log_customer_ck`); **kein Fremdschlüssel**, nie ein Name. Pseudonym: über `tenant_directory` auf den Namen rückführbar (Q98). **Frist:** offen (Q112). **Löschweg:** offen. Migration 0058. |

### Lesewege der Annahme (HTTP) — was sie herausgeben

Feld-Ebene steht im Zod-Schema (`packages/schemas/src/http/…`, alle `.strict()`); hier nur, welche Klasse die Antwort trägt und was bewusst fehlt. Alle Wege laufen in `withTenant` mit Sitzung; fremd = unbekannt = 404. Übersicht (`view=open|done`, `GET /api/orders/:id`) siehe AP-065.

| Leseweg | Antwort (Schema) | Klasse · Personendaten | Bewusst nicht enthalten |
|---|---|---|---|
| `GET /api/orders?view=day` (Seite „Heute“, AP-072) | `DayOrdersResponseSchema` (`day-reads.ts`): `orders[]` (Listenzeile wie Übersicht + `status`, `ended_at`, `reason_code`; seit AP-077 wie die Übersicht mit Merkmal `manual_total` Ja/Nein, `total_cents` = zahlbar), `incomplete[]`, `truncated`, `business_date` | b (Kopf) + **a**: `contact_name`, Listen-Adresse (Straße, Hausnummer, Ortsteil) aus `order_customer_details` | `contact_phone`, `note`, `end_reason_note`, PLZ/Etage; Tagesmenge = `business_date` heute ∪ jüngstes Endereignis heute, höchstens 500, neueste zuerst; unstimmige Zeilen nur personenfrei in `incomplete` (`problem` u. a. `open_with_end_event`, `invalid_list_row`) |
| `POST /api/orders/search` (Rufnummern-Ende, AP-072) | Body `PhoneSuffixSearchBodySchema` (`route-bodies.ts`: `phone_suffix`, nur Ziffern, 3–15); Antwort `PhoneSuffixSearchResponseSchema`: `order_ids[]`, `truncated` | Eingabe **a** (Teil der Rufnummer, nur im Body); Antwort nur IDs | jede Rufnummer, jede Listenzeile; durchsucht nur die Tagesseite (Liste + `incomplete`); gedrosselt; Regeln in [ADR 0038](../../decisions/0038-suche-mit-personendaten-nur-post-body.md) (vorgeschlagen) |
| `GET /api/orders/:id/history` (Verlauf, AP-072) | `OrderHistoryResponseSchema` (`history-reads.ts`): `entries[]` (diskriminierte Union: `type`, `occurred_at`, `actor_kind` `voice\|staff\|device\|system`, `reason_code` nur bei `cancelled`/`ended_unpaid`, `revision` bei `amended`, `channel` bei `created`; seit AP-077 `manual_total` bei `created` und `manual_total_cleared` bei `amended`, beide Ja/Nein, **nie Beträge** — Positivliste der Felder als Strukturtest; kaputter Payload-Teil → `degraded`), `omitted` | b, ohne Personendaten; Akteur nur als **Art** (Beschäftigtenbezug bleibt praktisch möglich → Q10) | Akteur-ID, Payload, Beträge, `end_reason_note`; Positivliste `order.created`, `.acknowledged`, `.amended`, `.delivered`, `.handed_over`, `.ended_unpaid`, `.cancelled` — `order.reprint_decision` ausgeschlossen, jede neue `order.*`-Art muss per Test einer der beiden Listen zugeordnet werden; Einträge, die die Form verletzen (auch `tenant_end_reason:<uuid>`), fehlen und zählen in `omitted` |
| `POST /api/orders/preview` (Vorschau vor dem Anlegen, [ADR 0040](../../decisions/0040-quoteorder-eine-rechnung.md); nur lesend, gedrosselt) | `OrderPreviewResponseSchema` (`http/order-preview.ts`): `quote` (`OrderQuote`), `verdict`, `contact_name_expected`, `manual_total`. Die Rechnung trägt oben `open`/`reopens_at` (geschlossen → wann wieder offen, UTC; AP-084), je Zeile `piece_total_cents` und je Gericht `item_totals` (nur Anzeige, AP-075); das Urteil kennt neben ok/Fehler den Zustand `incomplete` (Lieferung ohne gewählten Ort; dann steht der Warenwert in `goods`, AP-081). **Feld-Ebene maßgeblich im Schema** `packages/schemas/src/http/order-preview.ts` | c · **ohne Personendaten** — Eingabe nur PLZ und Ortsteil (ohne Ort gar nichts) | jede Rufnummer/jeder Name/jede Straße; Namenspflicht als Sperre (nur Hinweis `contact_name_expected`, Q62); Idempotenz; gedrosselt je Gerät/Mandant/global (ADR 0036) |
| `GET /api/orders/outage-snapshot` (Lese-Stand für den Ausfall, ADR 0051; gedrosselt) | `OutageOrdersResponseSchema` (`http/outage-snapshot.ts`): `tenant_id`, `business_date`, `business_day_ends_at`, `orders[]` (Nummer, Art, quittiert, Eingang, `total_cents`/`manual_total` vom Server, Lieferadresse Straße/Hausnummer/Ortsteil, Bestell-/Positionsnotizen, Positionen mit Extras/„ohne" als Namen), `incomplete[]`, `truncated` | b (Kopf) + **a**: Listen-Adresse und Notizen (Freitext, Personenbezug möglich) | `contact_name`, `contact_phone`, PLZ/Etage, Beträge der Extras |

Geräte-Ablage: Die Antwort von `GET /api/orders/outage-snapshot` liegt zusätzlich als **ein** Datensatz in IndexedDB (`fluvo-outage`) auf dem Tablet, damit die Küche sie ohne Netz lesen kann; Löschung über Geräte-Code, Alter 16 h, Geschäftstag-Ende und Sitzung (24 h). Siehe ADR 0051, Skill `fluvo-offline-pwa`; Rechtsfragen bei Q10.

---

## Nicht gebaute Tabellen (Feldbeschreibung)

Diese Tabellen sind **noch nicht** in einer Migration angelegt; hier gilt die Feldbeschreibung.

### `zone_time_overrides` — Tagesüberschreibung der Zeitwerte · Klasse c

> Die **Annahme** darf die **Zonen-Lieferzeit** oder den **Abhol-Zeitwert** **nur für den laufenden Geschäftstag** ändern; der **Inhaber** ändert den Dauerwert (in `delivery_zones` bzw. `tenants.pickup_time_minutes`). Beim Lesen auf `business_date` gefiltert; **kein Rücksetz-Job** — der „Rücksprung" ist das Fehlen eines Satzes für den neuen Geschäftstag.

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `zone_id` | Kennung | nein | c | FA-17 | Zone, deren Lieferzeit heute überschrieben wird. **`null` = Abhol-Zeitwert**. |
| `business_date` | Datum | ja | c | FA-17 | Geschäftstag der Überschreibung. `unique (tenant_id, zone_id, business_date)` (NULL-sicher für Abholwert). |
| `override_minutes` | Zahl | ja | c | FA-17 | Der heute geltende Zeitwert (aus dem Raster). |
| `set_by` | Kennung | ja | c | FA-17 | Annahme-Person (Verweis `users`). |
| `set_at` | Zeitpunkt | ja | c | FA-17 | Für Hinweis/Protokoll. |

### `tenant_end_reasons` — restaurant-eigene Beende-Gründe · Klasse c

> Die **feste Grundliste** (K3) gilt für jedes Restaurant und ist im Schema eine **Literal-Union** (nicht hier doppelt gehalten). Diese Tabelle trägt nur die **restaurant-eigenen** Abweichungen: eigene Gründe ergänzen, Grundgründe ausblenden (nicht löschen). Im Ereignis steht nur ein **Code** (Literal-Union **oder** `tenant_end_reason:<id>`), nie Freitext. Übergreifende Auswertung zählt eigene Gründe als „sonstiges (restaurant-eigen)". Der eigene getippte Text liegt getrennt (Klasse a) in `order_customer_details.end_reason_note`.

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `applies_to` | Status-Liste | ja | c | K3 | `cancelled` \| `ended_unpaid`. |
| `label` | Text | ja | c | K3 | Anzeigetext (eigener/abweichender Grund). **Keine Personendaten** (redact). |
| `base_code` | Text | nein | c | K3 | **null** bei eigenem Grund; bei ausgeblendetem Grundgrund dessen Grund-Code. `unique (tenant_id, base_code) where base_code is not null`. |
| `is_active` | Ja/Nein | ja | c | K3 | `false` blendet aus (nicht mehr wählbar); nie gelöscht, damit alte Ereignisse lesbar bleiben. |

### `known_delivery_places` — bekannte Lieferorte · Klasse a

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | a | — | — |
| `zone_id` | Kennung | ja | a | FA-24 | Ort trägt seine Zone; KI übernimmt sie bei Treffer. |
| `name` | Text | ja | a | FA-24 | z. B. „Firma Soundso". **Kann Personenbezug tragen.** |
| `driver_hint` | Text | nein | a | FA-24, C B10 | Fahrer-Hinweis, steht auf dem Bon, kann Namen enthalten. **Nie** in Events/Logs/Sentry/URLs/Voice (redact). |
| `street` … `city_district` | Text | nein | a | FA-24 | Optionale Adresse. |
| `last_used_at` | Zeitpunkt | nein | a | C B9 | **Vorschlag:** Ansatz für eine Löschfrist (kein Rufnummern-Bezug). → A3. |
| `created_by` | Kennung | ja | a | FA-24 | Inhaber/Annahme. Wer ändern/entfernen darf → K9. |

> **Löschfrist/Datenklasse offen** (C B9, Q10) → **A3**. Hier vorläufig (a). **Betroffenenrechte (C B8):** kein Rufnummern-Bezug — Auskunft/Löschung müssen diese Tabelle über Namens-/Freitextsuche erfassen (Suche als POST, nie in URLs/Logs).

### `acceptance_stops` — Annahmestopp · Klasse c

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `scope` | Status-Liste | ja | c | FA-23 | `no_delivery` (Abholung geht) \| `everything`. |
| `set_by` | Kennung | ja | c | FA-23 | Annahme oder Inhaber (Verweis `users`). |
| `set_at` | Zeitpunkt | ja | c | FA-23 | Für Monitoring FA-22. |
| `auto_end_at` | Zeitpunkt | ja | c | FA-23 | Automatisches Ende beim Ladenschluss. |
| `ended_at` / `ended_by` | Zeitpunkt / Kennung | nein | c | FA-23 | Manuelles Ende. |

> `customers` ist **gebaut** (Migration 0047, ADR 0066) — Eintrag oben in „Gebaute Tabellen". Eine Adresse liegt als Spalten in `customers`; die Tabelle `customer_addresses` wird **nicht** gebaut (F6), `known_place_id` (FA-24) kommt später.

### `voice_calls` — KI-Anruf (kein Audio) · Klasse b

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | b | — | — |
| `provider_call_id` | Text | ja | b | §5.4, DB 1.4 | Anbieter-ID (Webhook-Zuordnung). **Global eindeutig**, Auflösung vor gesetztem Tenant. **Nie in URLs/Logs.** |
| `duration_seconds` | Dauer | ja | b | §5.4 | Sekundengenaues Metering → Stripe Meter. |
| `started_at` / `ended_at` | Zeitpunkt | ja | b | §5.4 | — |
| `outcome` | Status-Liste | ja | b | FA-01 | `order_created` \| `escalated` \| `no_order`. |
| `idempotency_key` | Text | ja | b | FA-01 13a, DB 3.1 | **Eindeutiger Schlüssel je Anruf** — Wiederholung erzeugt keine zweite Bestellung (K6). |
| `order_id` | Kennung | nein | b | FA-01 | Falls eine Bestellung entstand. Nach Löschung der Personendaten bricht die Re-Identifizierungs-Kette; aufbewahrungspflichtig ist der personenfreie Metering-Fakt (C B12). |

> **Kein Audio, kein Volltranskript, keine Rufnummer** ([FEST 13], §5.4). Aufbewahrungsfrist der Metadaten → **A6** (C B12 / Q10).

### `print_jobs` — Bon-Druckauftrag · Klasse c

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `order_id` | Kennung | ja | c | FA-06 | — |
| `device_id` | Kennung | ja | c | FA-06, DB 7.1 | **Ziel-Drucker** — CloudPRNT-Polling filtert je Drucker offene Aufträge. Index `(tenant_id, device_id, status) where status='pending'`. |
| `bon_type` | Status-Liste | ja | c | FA-06 | `initial` \| `changed` (deutlich „GEÄNDERT") \| `reprint`. |
| `copy_label` | Status-Liste | ja | c | FA-06 (ADR 0008) | `station` \| `fahrer_kunde` (Lieferung zwei) \| `single`. |
| `status` | Status-Liste | ja | c | FA-06 | `pending` \| `printed` \| `failed` \| `unacked_print` (nach 2-Min-Notdruck). |
| `triggered_by` | Status-Liste | ja | c | FA-06 | `ack` \| `timeout` (2 Min) \| `manual`. |
| `created_at` / `printed_at` | Zeitpunkt | ja/nein | c | FA-06 | — |

> **Idempotenz/Dedupe (DB 3.3):** Race „Quittierung + Timeout"/doppelte Quittierung erzeugt **keine** zwei Aufträge (`unique (tenant_id, order_id, copy_label, bon_type)` bzw. Idempotenz über den Event-Key). Enthält **keine** Personendaten; Nachdruck nach Löschung zeigt ohne Name/Adresse/Telefon (DB 5.3). Kein Fahrer-QR im Piloten (ADR 0008).

### `tenant_health` — Betreiber-Aggregat · Klasse c

> **Skizze (C B11).** Der Betreiber sieht **keine** Bestellungen, Kundendaten oder Bestellnummern. Diese Projektion je Tenant ist die einzige Betreiber-Quelle; die Betreiber-Rolle hat **keinen** Row-Zugriff auf `orders`/`order_customer_details`/`order_items`/`voice_calls` (→ K9, `tenant-isolation-guard`, Q16). Ausgestaltung in K7/K9.

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `tenant_id` | Kennung | ja | c | C B11 | Ein Satz je Restaurant. |
| `status` | Status-Liste | ja | c | FA-22 | Ampel/Metrik, z. B. `ok` \| `degraded` \| `down` — **ohne** Bestell-/Kundenbezug. |
| `updated_at` | Zeitpunkt | ja | c | FA-22 | Stand der Projektion. |

---

## Nicht Teil dieses Datenwörterbuchs (kommt später)

`drivers`, `driver_shifts` (ADR 0008) · `payments` (Teilzahlungen je Zahlart — im Piloten als `order_collections`) · `fiscal_transactions` (TSE/DSFinV-K, Q2/Q5) · `domains`/Website. Felder `orders.driver_id`/`payment_method` sind vorgesehen, aber **noch nicht gebaut**.

## Offene Fragen

> **Entschieden (2026-09-23):** Dritte Datenklasse (c) freigegeben (C B1, [ADR 0016](../../decisions/0016-drei-datenklassen.md)) — nur die Fristen A1–A6 offen. Options-/Varianten-Modell: direkter Aufpreis je (`option_id`, `variant_id`) in `menu_option_variant_prices`, kein Faktor/Staffel (Q26 geschlossen). Variantenlose Artikel → Standardvariante, **`menu_items.base_price_cents` entfällt**. **Keine geplanten Preise** — `menu_items.price_valid_from` entfällt; Preis-Historie/`menu_item_scheduled_prices` ist späterer Ausbau.

> **Modellentscheidung ([STACK]):** Tresen-Barzahlung im Piloten als append-only `order_collections` (bar/Gutschein, `shift_id`, `collected_late`) statt generischer `payments`-Tabelle; letztere kommt mit Karte/Online/Fahrer (K6, Q2).

> **Offene Anwalt-Fragen (Q10):** A3 (`known_delivery_places`, C B9), A4 (Notizfeld/Gesundheitsdaten, C B10), A5 (Beschäftigtendaten, C B3), A6 (`voice_calls`-Metadaten, C B12); dazu A1/A2 (Einwilligung/Frist). **Offene Steuerberaterin-Fragen (Q2):** S1 (brutto + `tax_cents`, DB 4.1), S2 (`orders.is_test` an die TSE, C B13), S3 (Freitextfelder Tresen-Abschluss, C B4). Wortlaut unten.

## Fragen zur Weiterleitung (Anwalt / Steuerberaterin)

Aus dem Compliance-Bericht, fertig formuliert. Verknüpft mit den Befunden oben.

**An den Anwalt (Q10):**

- **A1** (C B5/B6): Trägt die telefonische Einwilligung „Adresse merken?" als Rechtsgrundlage für einen dauerhaften Kundeneintrag (Rufnummer, Name, Adresse), und genügt ein **append-only Protokolleintrag** (Zeitpunkt, Fragetext-Version, Antwort Ja/Nein, ohne Audio) als Nachweis nach Art. 7 Abs. 1 DSGVO?
- **A2** (`customers.last_order_at`): Ist eine Löschfrist von **12 Monaten** nach der letzten Bestellung für den Kundenstamm angemessen?
- **A3** (C B9): Welche **Datenklasse und Löschfrist** gelten für die Liste bekannter Lieferorte, die Personenbezug tragen kann und keiner Rufnummer zugeordnet ist?
- **A4** (C B10): Wie ist das freie **Notizfeld** zu behandeln, wenn ein Anrufer von sich aus Gesundheitsdaten (Allergien, Art. 9) nennt — reicht Speicherung als reine Weitergabe an die Küche, und muss die KI angewiesen sein, solche Angaben nicht aktiv zu erfragen?
- **A5** (C B3): Welche **Aufbewahrung** gilt für Beschäftigtendaten (Personal, Schichten, Abschlüsse je Mitarbeiter) — abgegrenzt von der Kundenlöschung?
- **A6** (C B12): Wie lange dürfen/müssen **personenfreie Anruf-Metadaten** (Dauer, Zeitpunkt, Ausgang) aufbewahrt werden?

**An die Steuerberaterin (Q2):**

- **S1** (DB 4.1): Muss der GoBD-Beleg nach Löschung der Personendaten **Summe, Positionen, Zeitpunkt, Zahlart und Bestellnummer** zwingend behalten (so modelliert), oder werden weitere Angaben verlangt — und ist die Brutto-Führung mit `tax_cents` je Position ausreichend?
- **S2** (C B13): Darf eine als **Test** markierte Bestellung (`orders.is_test`) an die TSE, oder muss sie fiskalisch außen vor bleiben?
- **S3** (C B4): Sind die **Freitextfelder des Tresen-Abschlusses** (`comment`, `discrepancy_reason`) fiskalisch aufbewahrungspflichtig — und dürfen/sollen sie personenbezugsfrei gehalten werden?
