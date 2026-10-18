# K5 · Datenwörterbuch für den Piloten-Durchstich

- **Status:** **abgenommen (2026-10-06, Kreuzverhör Runde 57, Sirat)** — mit **vier ausdrücklichen Vorbehalten**, die AP-017 **nicht** blockieren: S1 (brutto + `tax_cents`), Q2 (`collected_*` statt `payments`/TSE), A1–A6 (Löschfristen/Einwilligung), A4 (Gesundheitsdaten im Notizfeld). **Nachtrag AP-019 (2026-10-06, Code-Realisierung):** Bestellnummern-Zähler als eigene Tabelle `order_counters (tenant_id PK, next_order_number)` (fortlaufend je Tenant, DB 1.2); `orders.idempotency_key` mit `unique (tenant_id, idempotency_key)` (Idempotenz „erster gewinnt", Unique + SAVEPOINT); neu an `tenants`: `require_name_takeaway` und `business_day_cutoff`; `orders.acknowledged` vorerst als **Ja/Nein** umgesetzt — der 3-Wert-Befund aus Runde 58 bleibt offen (→ K5/K6). **Nachtrag AP-020 (2026-10-06, Code-Realisierung):** `opening_hours.weekday` **0 = Sonntag … 6 = Samstag** (JS-Konvention; im Konzept war nur „0–6" festgelegt); Zonen-Matchregel **„genauere gewinnt"** (Ortsteil-Treffer schlägt PLZ-only; ≥ 2 Zonen gleicher Spezifität → mehrdeutig → Übergabe), Unique-Index auf **normalisierter** Form `(tenant_id, replace(postal_code,' ',''), lower(trim(coalesce(district,''))))`; Öffnungsfenster `[open, close)`, `close < open` = über Mitternacht am **Beginntag**; `closures` als Union — Ganztags-Arten (`ruhetag`/`urlaub`/`feiertag`) ohne Zeiten, `sonderzeit` mit Pflichtzeiten (DB-CHECK); `orders.delivery_zone_id`/`delivery_fee_cents` **nullable** (Q22-Pfad); Lieferadresse in `order_customer_details.delivery_street`/`_house_number`/`_postal_code`/`_city_district`/`_floor` (Klasse a); PLZ-Format **nicht fest verdrahtet** (Sirat: zunächst Deutschland). **Nachtrag AP-022 (2026-10-08, Code-Realisierung, Migration `0005`, ADR [0021](../../decisions/0021-veraenderlicher-bestellkopf-spaltengrant.md)):** `orders.status` über spaltenbeschränktes `GRANT UPDATE (status)` änderbar (Belegspalten bleiben für `fluvo_app` unveränderlich, Wächter im Kern statt DB-Trigger); `order_customer_details.end_reason_note` (Klasse a, ≤ 200, `GRANT UPDATE (end_reason_note)`, Upsert) **realisiert**; Tabelle `business_day_closings` **realisiert** (RLS, `fluvo_app` nur SELECT — AP-022 liest nur, Schreiben mit AP-024); FK `order_events (tenant_id, order_id) → orders (tenant_id, id)` angelegt, **NOT VALID** (Q42, FORCE RLS blockiert den Validierungs-Scan); `tenant_end_reasons` noch **nicht** gebaut (Vorsorge: Grund-Code kennt zusätzlich `tenant_end_reason:<uuid>`). **Nachträge Runde 62/63 (2026-10-06, FA-15/FA-16) eingearbeitet:** neue Tabelle **`business_day_closings`** (Tagesabschluss durch den Inhaber); `orders.collected_late` (Nachtrag nach Ausfall); `cash_settlements.expected_voucher_cents`/`voucher_count` (Gutschein-Zeile je Mitarbeiter). **Nachträge Runde 59–61 (2026-10-06) eingearbeitet:** `menu_items.archived_at`/`menu_options.archived_at` (Runde 59); `delivery_zone_areas` + `zone_time_overrides` (Runde 60); `opening_hours` über Mitternacht (Runde 61). **Nachtrag Runde 58 (2026-10-06, Kreuzverhör FA-05) eingearbeitet** (Felder `orders.quoted_minutes`/`confirmed_minutes`; Tenant-Einstellungen Zeitraster/Vorbestellungs-Hervorhebung/Tresen-Zahlarten; `order.acknowledged` trägt die gewählte Zeit; **Befund** `acknowledged` Ja/Nein vs. 3-Wert-Merkmal). Historie: Gegenlesen DB + Compliance 2026-09-23; Datenklassen entschieden (ADR 0016); Runde 54 (Options-/Varianten-Modell, keine geplanten Preise); Runde 55 (variantenlose Artikel, `base_price_cents` entfällt); Durchgang mit Sirat (Runden 54–55); **Kreuzverhör Runde 57 (2026-10-06) eingearbeitet (Fassungen/`revision`, Geschäftstag + Tagesgrenze, `tenant_end_reasons`, Grund-Freitext, Name bei Mitnehmen nullable; Leitlinie „anpassbar je Restaurant", ADR [0019](../../decisions/0019-anpassbar-je-restaurant.md))** · **Paket:** AP-007 · **Skill:** `konzept-vertraege`
- **Zweck:** Je Tabelle jedes Feld mit Typ, Pflicht, **Datenklasse** und Herkunft. Gehört zum ER-Diagramm ([../modelle/er-durchstich.md](../modelle/er-durchstich.md)); dort stehen Beziehungen und Kardinalitäten.
- **Maßgeblich in der Konzeptphase ist diese Datei.** Sobald Code entsteht, wird daraus ein Zod-Schema in `packages/schemas`; ab dann ist das Schema maßgeblich und diese Datei verweist nur darauf. Nie beides pflegen.

## Konventionen

- **Typen (fachlich):** `Kennung` (ID, technisch UUID) · `Text` · `Cents` (Ganzzahl in Cent, [FEST]) · `Zahl` · `Ja/Nein` · `Zeitpunkt` (UTC, [STACK]) · `Datum` · `Uhrzeit` · `Dauer` (Sekunden/Minuten) · `Status-Liste` (String-Literal-Union aus dem Schema, keine freien Strings) · `JSON`.
- **Datenklasse:** **(a)** DSGVO-löschbar · **(b)** GoBD-pflichtig, 10 Jahre, ohne Personenbezug · **(c)** betrieblich. Löschung = **ganze personenbezogene Zeile löschen** (nicht in-place pseudonymisieren), der Beleg (b) bleibt (Briefing §5.2, DB 5.2/C-Antwort 2). **Die dritte Klasse (c) ist entschieden ([ADR 0016](../../decisions/0016-drei-datenklassen.md), 2026-09-23 — dokumentierte Abweichung/Ergänzung zu Briefing §5.2);** nur die konkreten Fristen bleiben offen (Anwalt A1–A6).
- **`tenant_id`** (Kennung, Pflicht) trägt **jede** Tabelle mit Verweis auf `tenants(id)`; unten nur dort einzeln genannt, wo es der Klarheit dient. Klasse folgt der Tabelle. Bei der Übersetzung wird `tenant_id not null` **und** die RLS-Policy je Tabelle in **derselben** Migration gesetzt — ausdrücklich auch in `menu_categories/items/options/variants/option_variant_prices` (DB 1.6).
- **Fremdschlüssel:** Jede `Kennung`, die auf eine andere Tabelle desselben Tenants verweist (`menu_id`, `category_id`, `item_id`, `order_id`, `customer_id`, `zone_id`, `shift_id`, `device_id`, `collected_by`, `known_place_id` …), referenziert **zusammengesetzt `(tenant_id, id)`** auf ein zusammengesetztes Unique/PK der Elterntabelle (Skill `fluvo-multi-tenant`, DB 1.1). Ausnahme: die tenant-agnostischen Lookup-Schlüssel (`devices.token_hash`, `voice_calls.provider_call_id`, `voice_agents`), die **global** eindeutig sind (DB 1.4/1.5).
- **Geld:** `Cents` (Ganzzahl). Rundung an **einer** Stelle im Kern; Währung EUR als Annahme (Single-Currency, DB 4.3).
- **Bestellzustände:** `orders.status` ist **kein Platzhalter mehr** — es trägt die in **K3** abgenommene String-Literal-Union `received \| delivered \| handed_over \| ended_unpaid \| cancelled` (aus dem Zod-Schema; **kein** DB-`ENUM`, Textspalte ggf. mit CHECK, per Migration erweiterbar; „offen/terminal" als abgeleitete Mengen im Kern). Nur `tenants.status` (Restaurant-Lebenszyklus) bleibt Platzhalter → **K9/FA-20**. ([../modelle/zustand-bestellung.md](../modelle/zustand-bestellung.md)).
- **Leitlinie „anpassbar je Restaurant" ([ENTSCHIEDEN Sirat 2026-10-06], Runde 57/58, ADR 0019):** Was sich je Restaurant unterscheidet, ist eine **Einstellung je Restaurant mit Standardwert**, nicht fest verdrahtet, und wird **nur vom Inhaber** geändert (Rechte K9/FA-20). Hier: `tenants.business_day_cutoff` (Standard 04:00), `tenants.require_name_takeaway` (Standard false), `tenant_end_reasons` (eigene Gründe); **Runde 58:** `tenants.delivery_time_step_minutes`/`_max_minutes` (Standard 15/120), `tenants.pickup_time_step_minutes`/`_max_minutes` (Standard 10/60), `tenants.preorder_highlight_minutes` (Standard 30), `tenants.counter_payment_methods` (Standard nur `bar`).
- **Konkrete Löschfristen:** [OFFEN] Q10 (Anwalt). Vorläufig genannte Werte (z. B. 12 Monate) stehen unter Vorbehalt.
- **Kassieren ruht im Piloten ([ENTSCHIEDEN Sirat 2026-10-18], ADR [0033](../../decisions/0033-fluvo-kassiert-vorerst-nicht.md)):** fluvo kassiert vorerst **nirgends**. Die Kassen-Felder und -Tabellen (`orders.collected_*`, `orders.payment_method`, `orders.shift_id`, `staff_shifts`, `cash_settlements`, `cash_settlement_confirmations` sowie `counter_payment_methods`) **bleiben im Modell, werden im Piloten aber nicht beschrieben** — es wird keine Zahlung erfasst. `handed_over` bedeutet jetzt **„übergeben/abgeholt"** (ohne Geld). **`business_day_closings`** bleibt aktiv: Tagesabschluss als Tor „keine fällige Bestellung offen", ohne Geld und ohne die Bedingung „alle Mitarbeiter-Abschlüsse bestätigt". Append-only ([FEST 7]) gilt für alle diese Tabellen unverändert, falls das Kassieren zurückkommt.

---

## Stammdaten

### `tenants` — Restaurant (Mandant) · Klasse c

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | Primärschlüssel. |
| `name` | Text | ja | c | FA-20 | Name des Restaurants. |
| `timezone` | Text | ja | c | DB 6.1 | **IANA-Zeitzone** (z. B. `Europe/Berlin`). Trägt jede Tagesgrenze, Öffnungsprüfung (`opening_hours`), Vorbestellung (`requested_time`), Annahmestopp-Ende und Tagesabschluss. Ohne sie sind diese Zeiten nicht korrekt interpretierbar. |
| `entitlements` | JSON | ja | c | [FEST 5], FA-21 | Aktive Module, KI-Paket, Minutenkontingent, Overflow-Modus. Per Zod typisiert; Upsell = Flag umlegen. |
| `status` | Status-Liste | ja | c | FA-20/21, Q13(f) | **Platzhalter → K9/FA-20** (Lebenszyklus des Restaurants: in Einrichtung / startklar / gesperrt). Hier nicht festgelegt. |
| `payment_options` | Status-Liste | ja | c | FA-01 (Runde 51) | Zahlungsmöglichkeit bei Lieferung als Stammdatum: `nur_bar` \| `bar_und_karte`. Die KI sagt es in der Zusammenfassung an. *Ob der Fahrer des Piloten Karte kann → Fakt, vor Pilotstart erfragen (FA-01).* |
| `large_order_threshold` | Zahl | nein | c | FA-01 9b (Runde 51) | Schwelle „Großbestellung" als **Artikelanzahl**, je Restaurant, im Onboarding gesetzt, änderbar. |
| `pickup_time_minutes` | Zahl | nein | c | FA-17, FA-01 | Abhol-Zeitwert („Abholung in ca. X Minuten"); die KI nennt ihn als ca.-Zeit (FA-01, Runde 58). |
| `delivery_time_step_minutes` | Zahl | ja | c | FA-05 (Runde 58) | **Schrittweite** des Liefer-Zeitrasters, **Standard 15**. Einstellung je Restaurant, nur Inhaber (ADR 0019). |
| `delivery_time_max_minutes` | Zahl | ja | c | FA-05 (Runde 58) | **Obergrenze** des Liefer-Zeitrasters, **Standard 120** (2 Std). Nur Inhaber. |
| `pickup_time_step_minutes` | Zahl | ja | c | FA-05 (Runde 58) | **Schrittweite** des Abhol-Zeitrasters, **Standard 10**. Nur Inhaber. |
| `pickup_time_max_minutes` | Zahl | ja | c | FA-05 (Runde 58) | **Obergrenze** des Abhol-Zeitrasters, **Standard 60**. Nur Inhaber. |
| `preorder_highlight_minutes` | Zahl | ja | c | FA-05 (Runde 58) | Wie viele Minuten **vor der Wunschzeit** eine heute fällige Vorbestellung am Annahme-Bildschirm **hervorgehoben** wird, **Standard 30**. Nur Inhaber. |
| `counter_payment_methods` | Status-Liste | ja | c | FA-05/FA-15 (Runde 58) | Welche **Zahlarten am Tresen** angeboten werden (Abholung/Mitnehmen). **Standard `["bar"]`** („nur bar"); `karte` erst nach Klärung **Q2** (Steuerberaterin). Nur Inhaber. |
| `business_day_cutoff` | Uhrzeit | ja | c | FA-16 (Runde 57) | **Tagesgrenze** des Geschäftstags, **Standard 04:00** in `timezone`: alles davor zählt zum **Vortag**. Einstellung je Restaurant (Leitlinie, ADR 0019). **Validierung:** darf **nicht in ein Öffnungsfenster** (`opening_hours`) fallen. Eine spätere Änderung verschiebt **bestehende** Bestellungen nicht (`orders.business_date` ist fix gesetzt). |
| `require_name_takeaway` | Ja/Nein | ja | c | FA-05/FA-15 (Runde 57) | Ob bei **Mitnehmen** am Tresen ein Name Pflicht ist. **Standard `false`** (freiwillig, Aufruf über Bestellnummer). Bei Telefon/KI, Lieferung und Abholung ist der Name ohnehin Pflicht (unabhängig von dieser Einstellung). Einstellung je Restaurant (Leitlinie, ADR 0019). |
| `created_at` | Zeitpunkt | ja | c | — | Anlage. |

> **Kein Feld** für Wechselgeld-Start / Anfangsbestand — Wechselgeld liegt außerhalb des Systems (ADR 0012). Steuerdaten/TSE-Einrichtung: Betreiber-Sache, im Piloten-Durchstich nicht modelliert (Q2, Q5).

### `users` — Personal · Klasse a (Beschäftigtendaten)

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | a | — | Wird von `order_events.actor`, `orders.collected_by`, `staff_shifts.user_id` als **Verweis** genutzt (der Verweis bleibt in Klasse-b-Tabellen, der Name ist a). |
| `tenant_id` | Kennung | ja | a | [FEST 4] | — |
| `role` | Status-Liste | ja | a | FA-11, K9 | `owner` \| `annahme`. Feinere Rechte (Betriebs- vs. Geldrechte) klärt K9. |
| `name` | Text | ja | a | FA-19 | Personenbezug. |
| `email` | Text | nein | a | Briefing §4 | Inhaber-Anmeldung per E-Mail-Link. |
| `pin_hash` | Text | nein | a | FA-19, Q11 | PIN nur als Hash, nie geloggt; nur mit registriertem Gerät, Rate-Limit/Sperre (Q11). |
| `active` | Ja/Nein | ja | a | FA-20, C B2 | **Deaktivieren statt löschen** (`active=false`). Ein Klasse-(a)-Löschjob darf `users` **nicht** kundenlöschen — der Löschjob läuft tabellen-/regelscharf, nie „alle (a)" (C B2). |

> **Frist offen:** Beschäftigtendaten unterliegen einer eigenen Aufbewahrung (Arbeitsrecht, § 26 BDSG), nicht der Kundenlöschung. Nicht in Runde 51 behandelt → **Frage A5 (Anwalt)**, C B3.

### `devices` — angemeldete Geräte · Klasse c

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `kind` | Status-Liste | ja | c | FA-14/16/20 | `annahme_tablet` \| `printer` \| `owner_phone`. |
| `name` | Text | nein | c | FA-20 | Anzeigename. |
| `token_hash` | Text | ja | c | Security-Regel, Q11, DB 1.4 | Geräte-Token nur als Hash, ≥128 Bit, an Tenant/Zweck gebunden, ablaufend, **nie geloggt**. **Global eindeutig** — CloudPRNT löst darüber Token→Gerät→Tenant auf, **bevor** ein Tenant gesetzt ist; dieser Lese-Pfad ist eine benannte, tenant-agnostische Funktion, die den Tenant ableitet und dann `withTenant` betritt (kein `BYPASSRLS`). |
| `last_seen_at` | Zeitpunkt | nein | c | FA-14 (ADR 0013) | Grundlage der Offline-Erkennung: ist das Annahme-Gerät zu lange weg, pausiert der Server die KI. Schwelle → K8. |
| `registered_at` | Zeitpunkt | ja | c | FA-20 | Registrierung (auch Inhaber-Handy, Q11). |

### `voice_agents` — Zuordnung Voice-Anbieter → Restaurant · Klasse c

> **Neu (DB 1.5).** Der eingehende Voice-Webhook muss den Tenant auflösen, **bevor** ein `voice_calls`-Satz existiert. Ohne diese Zuordnungstabelle kann der Webhook den Tenant nicht bestimmen (Skill `fluvo-multi-tenant` nennt „eigene Zuordnungstabelle"). (Auch als `phone_numbers` denkbar, falls die Rufnummer der Schlüssel ist.)

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `provider_agent_id` | Text | ja | c | DB 1.5 | Anbieter-Agent-/Nummern-ID. **Global eindeutig** (tenant-agnostischer Lookup, kein `BYPASSRLS`). |
| `phone_number` | Text | nein | c | DB 1.5, Briefing §6 | Einlaufende Rufnummer, **E.164-normalisiert**, falls sie der Schlüssel ist. **Global eindeutig.** |

---

## Speisekarte

> **Implementiert in AP-018 (2026-10-06, Phase „Sichern" offen bis zu Sirats Vorführungs-Bestätigung).** Für `menus`, `menu_categories`, `menu_items` und `menu_item_variants` sind ab jetzt die **Zod-Schemas in `packages/schemas`** und die **Migration `0001`** maßgeblich (wie im Kopf dieser Datei beschrieben); die Spalten unten verweisen nur noch darauf. Umgesetzt wie hier entworfen, mit diesen harten Festlegungen aus dem Code: `menus.unique (tenant_id)`; `menu_items.tax_rate` als `text` mit **CHECK** `tax_rate in ('standard','reduced')`; **Allergene** als feste **Literal-Liste der 14 LMIV-Allergene** (kein Freitext), in `menu_items.allergens` als `jsonb` (Standard `[]`); Indizes `(tenant_id, menu_id)` / `(tenant_id, category_id)` / `(tenant_id, item_id)`; zusammengesetzte FKs `(tenant_id, parent_id)`, der direkte `tenant_id → tenants`-FK als `NOT VALID` (Begründung siehe Skill `fluvo-multi-tenant`); RLS/Grants (`SELECT`/`INSERT`/`UPDATE`, **kein DELETE** — „Entfernen" = archivieren) in derselben Migration. **`menu_options` und `menu_option_variant_prices` (Extras/Aufpreise) sind in AP-018 NICHT enthalten** — kommen mit AP-021; die Einträge unten bleiben Entwurf.

### `menus` — die eine Karte · Klasse c

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | Genau eine je Tenant ([FEST 3]) — als `unique (tenant_id)` erzwungen, nicht nur als Prosa (DB 1.3). |
| `version` | Zahl | ja | c | FA-12, [FEST 9] | Erhöht sich bei Änderung; Voice-Prompt und Offline-Cache sind Caches mit dieser Version. |
| `updated_at` | Zeitpunkt | ja | c | FA-12 | — |

### `menu_categories` — Rubriken · Klasse c

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `menu_id` | Kennung | ja | c | FA-12 | Verweis auf `menus`. |
| `name` | Text | ja | c | FA-12 | z. B. „Pizza". |
| `sort_order` | Zahl | nein | c | FA-12 | Reihenfolge. |

### `menu_items` — Gerichte · Klasse c

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `category_id` | Kennung | ja | c | FA-12 | — |
| `name` | Text | ja | c | FA-12 | Wird bei Bestellung in `order_items` **eingefroren**. |
| `description` | Text | nein | c | FA-12 | — |
| `tax_rate` | Status-Liste | ja | c | Briefing §5.2, FA-12 | Steuersatz je Artikel (LMIV/Steuer). Nur Inhaber ändert, mit Warnung + Protokoll. Wertliste offen (Steuersätze DE). |
| `allergens` | JSON | nein | c | Briefing §5.2, FA-12 | Allergen-Kennzeichnung (LMIV). Änderung nur Inhaber, mit Warnung + Protokoll. |
| `available` | Ja/Nein | ja | c | FA-12 (B12) | „momentan aus" = `false`. Kein automatisches Zurücksetzen; von Hand wieder einschalten. |
| `archived_at` | Zeitpunkt | nein | c | FA-12 (Runde 59) | **„Entfernen" = archivieren** (Runde 59). `null` = aktiv; gesetzt = archiviert: Größen/Preise/Aufpreise **bleiben**, aber Karten-Abfragen für KI/Website/Annahme filtern `archived_at is not null` **heraus**. **Wiederherstellen** (auf `null` setzen) darf **nur der Inhaber**; endgültig gelöscht wird nichts. Archivieren durch die Annahme steht im Inhaber-Protokoll. Archivieren/Wiederherstellen als `order_events`-/Protokoll-Ereignis. |
| `sort_order` | Zahl | nein | c | FA-12 | — |

> **Kein `base_price_cents` mehr (Runde 55).** `menu_items` trägt **keinen** Preis: Weil **jeder Artikel mindestens eine Variante** hat (ein Artikel ohne Größe genau eine **Standardvariante**, Runde 55), kommt der Preis **immer** aus `menu_item_variants.price_cents`. Ein Grundpreis am Artikel wäre eine **zweite Preis-Wahrheit** neben der Variante (Regel 9 „eine Speisekarte") und ist deshalb entfernt ([ENTSCHIEDEN Sirat 2026-09-23]). „Ohne Preis wird nichts angelegt" bleibt — der Preis liegt jetzt an der (Standard-)Variante.
> **Kein `price_valid_from` mehr (Runde 54).** Im Piloten gibt es keine in der Zukunft geplanten Preise: Eine Preisänderung gilt **ab dem Speichern**, Bestellungen frieren ihren Preis ohnehin ein ([ENTSCHIEDEN Sirat 2026-09-23]). Ein Stichtags-Feld hätte keine Wirkung und entfällt. Eine Preis-Historie/`menu_item_scheduled_prices` ist **späterer Ausbau** (siehe Fragen).

### `menu_options` — Extras · Klasse c

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `item_id` | Kennung | ja | c | FA-12 | Extra zu einem Gericht (z. B. „extra Zwiebeln"). |
| `name` | Text | ja | c | FA-01/FA-12 (Runde 51) | — |
| `archived_at` | Zeitpunkt | nein | c | FA-12 (Runde 59) | Wie `menu_items.archived_at`: „Entfernen" = archivieren (Aufpreise bleiben), aus KI/Website/Annahme ausgefiltert, Wiederherstellen nur durch den Inhaber. |
| `sort_order` | Zahl | nein | c | FA-12 | Reihenfolge. |

> **Kein `surcharge_cents` mehr an `menu_options` (Runde 54).** Der Aufpreis eines Extras ist **größenabhängig** und liegt je Paar (Extra × Variante) in `menu_option_variant_prices` ([ENTSCHIEDEN Sirat 2026-09-23]).

### `menu_item_variants` — Größen/Varianten · Klasse c

> Größen/Varianten je Artikel (z. B. „klein"/„groß"), **entschieden** (Sirat, Runde 54, 2026-09-23). **Jeder Artikel hat mindestens eine Variante** (Runde 55): ein Artikel **ohne Größe** (Getränk, Salat) bekommt **genau eine Standardvariante** — einheitliche Regel ohne Sonderfall. Der Artikelpreis kommt **immer** aus der gewählten (bzw. der Standard-)Variante `price_cents`; es gibt **keinen** `menu_items.base_price_cents` mehr. **Invariante:** mind. eine Variante je aktivem Artikel, **im Kern beim Speichern durchgesetzt** — `createMenuItem`/Update legt bei fehlender Größe automatisch die Standardvariante an (zusätzlich per CHECK/Trigger absicherbar). Zwei-Tenant-Test je Route/Abfrage.

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `item_id` | Kennung | ja | c | FA-12 (Runde 54) | Verweis auf `menu_items` (zusammengesetzt `(tenant_id, id)`). |
| `name` | Text | ja | c | FA-12 (Runde 54) | z. B. „klein" \| „groß". |
| `price_cents` | Cents | ja | c | FA-12 (Runde 54) | Preis des Artikels **in dieser Größe** (Ganzzahl). |
| `sort_order` | Zahl | nein | c | FA-12 | Reihenfolge. |

### `menu_option_variant_prices` — Aufpreis je Extra je Variante · Klasse c

> **Neu (Runde 54).** Ein Satz je Paar (`option_id`, `variant_id`) trägt den **direkten** Aufpreis dieses Extras in dieser Größe — **kein Faktor, keine Staffel** ([ENTSCHIEDEN Sirat 2026-09-23]). Beispiel: extra Zwiebel = 50 Cent auf der kleinen Pizza, anderer Wert auf der großen. Der **Server** rechnet damit; `createOrder` friert den zutreffenden Aufpreis in `order_items.options_snapshot` ein. Eindeutigkeit: `unique (tenant_id, option_id, variant_id)`; beide FK zusammengesetzt `(tenant_id, id)`.

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `item_id` | Kennung | ja | c | FA-12 (Runde 54), AP-021 | Verweis auf `menu_items`. **In AP-021 mitgeführt**, damit Extra und Variante über **dreispaltige** FKs `(tenant_id, item_id, option_id)` / `(tenant_id, item_id, variant_id)` nur zum **selben Artikel** gehören können. |
| `option_id` | Kennung | ja | c | FA-12 (Runde 54) | Verweis auf `menu_options`. |
| `variant_id` | Kennung | ja | c | FA-12 (Runde 54) | Verweis auf `menu_item_variants`. Beide auf **denselben** `item_id` — in AP-021 über die dreispaltigen FKs **erzwungen** (nicht nur per Validierung). |
| `surcharge_cents` | Cents | ja | c | FA-12 (Runde 54) | Aufpreis dieses Extras in dieser Größe (Ganzzahl in Cent). **In AP-021 `≥ 0` (CHECK).** |

> **Entschieden (variantenlose Artikel, Sirat Runde 55, 2026-09-23):** Es gibt Artikel mit Größen **und** Artikel mit nur einem Preis (Getränke, Salat), die dennoch Extras mit Aufpreis haben können. Da **jeder Artikel mindestens eine Variante** hat (ohne Größe genau eine **Standardvariante**), hängt der Extra-Aufpreis **immer** an einer Variante über `menu_option_variant_prices` — bei variantenlosen Artikeln an der Standardvariante, **ohne Sonderfall** und ohne Aufpreis am Artikel. Frage geschlossen.

> **Umgesetzt in AP-021 (Migration `0004`):** `menu_options` (Extras ohne Preis: `id`, `tenant_id`, `item_id`, `name`, `sort_order` NOT NULL DEFAULT 0, `archived_at`) und `menu_option_variant_prices` mit `tenant_id`, RLS (ENABLE+FORCE+Policy), `fluvo_app` nur SELECT. `menu_option_variant_prices` trägt `item_id` und **dreispaltige** FKs (Extra und Variante nur zum selben Artikel), `surcharge_cents ≥ 0` (CHECK), `unique (tenant_id, option_id, variant_id)`; in derselben Migration `unique (tenant_id, item_id, id)` auf `menu_item_variants` nachgezogen (Lücke aus AP-018). `createOrder`-Positionen tragen optionale `option_ids` (max 10, keine Duplikate → `invalid_input`); der Server löst den Aufpreis der gewählten Variante auf (variantenloser Artikel: Standardvariante). Fehlt der Aufpreissatz für die gewählte Größe → typisierte Ablehnung **`price_missing`** (kein stilles 0 €); `not_found` (unbekannt/fremd/artikelfremd/archiviert) **gewinnt vor** `price_missing`. Der Aufpreis erbt den Steuersatz des Artikels (Bauannahme, Steuerberaterin-Frage → S1/Q2). Nur Seed, **kein** Pflegebefehl für Extras in dieser Scheibe.

---

## Liefergebiet und bekannte Orte

### `delivery_zones` — Lieferzonen · Klasse c

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `name` | Text | ja | c | FA-17 (B18) | Zone als **Ortsteil/Stadtteil**, nicht als gezeichnete Fläche. Zuordnung Adresse→Zone **deterministisch** über `delivery_zone_areas` (Runde 60), nicht per Geocoder. |
| `delivery_time_minutes` | Zahl | nein | c | FA-17 | **Dauerwert** der Lieferzeit, Raster (Standard 15…120, je Restaurant einstellbar, Runde 58/60). Eine **Tagesüberschreibung** der Annahme liegt getrennt in `zone_time_overrides` (Runde 60). Fehlt der Wert: KI nennt „ca. eine Stunde" + Hinweis an die Annahme (nie still). |
| `delivery_fee_cents` | Cents | nein | c | FA-17 | Liefergebühr. Fehlt sie: kein Standard, KI übergibt an Mensch (FA-03). |
| `min_order_cents` | Cents | nein | c | FA-17 (B17) | Mindestbestellwert auf den **Warenwert** (ohne Liefergebühr). Fehlt er: kein Standard, KI übergibt. |

> Geometrie/PostGIS-Grenzen der Zone: **bewusst nicht** modelliert (Runde 60) — die Zone wird über die PLZ-/Ortsteil-Liste `delivery_zone_areas` bestimmt; der Geocoder (Q6) dient nur Existenzprüfung/Ortsteil-Ergänzung.

### `delivery_zone_areas` — PLZ/Ortsteile einer Zone · Klasse c

> **Neu (Runde 60, [ENTSCHIEDEN Sirat 2026-10-06]).** Jede Zone besteht aus einer **Liste von PLZ und/oder Ortsteil-Namen**; der Server bestimmt damit **deterministisch** die Zone einer strukturierten Adresse (PLZ + Ortsteil). **Keine PLZ/Ortsteil-Kombination darf zwei Zonen desselben Tenants gehören** — sonst wird der Treffer explizit als „mehrdeutig" behandelt (KI übergibt FA-03, Annahme wählt FA-05). Radius/gezeichnete Fläche als weitere Beschreibungsart: später (ADR 0019).

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `zone_id` | Kennung | ja | c | FA-17 (Runde 60) | Verweis auf `delivery_zones` (zusammengesetzt `(tenant_id, id)`). |
| `postal_code` | Text | ja | c | FA-17 (Runde 60) | PLZ. |
| `district` | Text | nein | c | FA-17 (Runde 60) | Ortsteil-Name, **nullable** (Zone nur über PLZ definierbar). |

> **Eindeutigkeit:** `unique (tenant_id, postal_code, district)` (NULL-sicher, z. B. per Ausdruck/`coalesce` oder partiellem Index), damit dieselbe PLZ/Ortsteil-Kombination höchstens einer Zone je Tenant gehört. Echter Mehrfachtreffer → „mehrdeutig", nichts raten.

### `zone_time_overrides` — Tagesüberschreibung der Zeitwerte · Klasse c

> **Neu (Runde 60, [ENTSCHIEDEN Sirat 2026-10-06]).** Die **Annahme** darf die **Zonen-Lieferzeit** oder den **Abhol-Zeitwert** **nur für den laufenden Geschäftstag** ändern; der **Inhaber** ändert dagegen den **Dauerwert** (in `delivery_zones` bzw. `tenants.pickup_time_minutes`). Diese Tabelle hält die Tagesüberschreibung **getrennt vom Dauerwert**. Beim Lesen wird auf `business_date` gefiltert; **kein Rücksetz-Job nötig** — der „Rücksprung" zur Tagesgrenze ist bloß das Fehlen eines Satzes für den neuen Geschäftstag.

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `zone_id` | Kennung | nein | c | FA-17 (Runde 60) | Zone, deren Lieferzeit heute überschrieben wird. **`null` = Abhol-Zeitwert** des Restaurants. |
| `business_date` | Datum | ja | c | FA-17 (Runde 60) | Geschäftstag, für den die Überschreibung gilt (Tagesgrenze `tenants.business_day_cutoff`). `unique (tenant_id, zone_id, business_date)` (NULL-sicher für den Abholwert). |
| `override_minutes` | Zahl | ja | c | FA-17 (Runde 60) | Der heute geltende Zeitwert (aus dem Raster). |
| `set_by` | Kennung | ja | c | FA-17 (Runde 60) | Annahme-Person (Verweis `users`). |
| `set_at` | Zeitpunkt | ja | c | FA-17 (Runde 60) | Für Hinweis/Protokoll. |

### `known_delivery_places` — bekannte Lieferorte · Klasse a

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | a | — | — |
| `zone_id` | Kennung | ja | a | FA-24 | Ort trägt seine Zone; KI übernimmt sie bei einem Treffer. |
| `name` | Text | ja | a | FA-24 | z. B. „Firma Soundso". **Kann Personenbezug tragen.** |
| `driver_hint` | Text | nein | a | FA-24, C B10 | Fahrer-Hinweis („Tor 2, beim Pförtner"), steht auf dem Bon. Kann Namen enthalten. Gelangt **nie** in `order_events`, Logs, Sentry, URLs oder an den Voice-Anbieter (in `redact`-Liste). |
| `street` … `city_district` | Text | nein | a | FA-24 | Optionale Adresse. |
| `last_used_at` | Zeitpunkt | nein | a | C B9 | **Vorschlag:** Nutzungszeitpunkt als Ansatz für eine Löschfrist — sonst hat der Löschjob (kein Rufnummern-Bezug) nichts, woran er greift. Ob Stammdatum mit manueller Pflege oder Frist über `last_used_at` → Frage A3. |
| `created_by` | Kennung | ja | a | FA-24 | Inhaber oder Annahme (Anlegen). Wer ändern/entfernen darf → K9, offen (FA-24). |

> **Löschfrist/Datenklasse offen** (C B9, Q10) → **Frage A3 (Anwalt)**. Hier vorläufig (a). Nur beim eigenen Restaurant sichtbar ([FEST 4]).
> **Betroffenenrechte (C B8):** `known_delivery_places` hat **keinen** Rufnummern-Bezug — Auskunft/Löschung müssen diese Tabelle über Namens-/Freitextsuche ausdrücklich erfassen (Suche als POST, nie in URLs/Logs).

---

## Öffnungszeiten und Annahmestopp

### `opening_hours` — Zeitfenster · Klasse c

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `weekday` | Zahl | ja | c | FA-18 | 0–6, der **Beginntag** des Fensters. **Mehrere Zeilen je Tag** (Mittagspause). Die feste Wochenregel ändert **nur der Inhaber** (Runde 61); datierte Ausnahmen (auch durch die Annahme) in `closures`. |
| `open_time` | Uhrzeit | ja | c | FA-18 | — |
| `close_time` | Uhrzeit | ja | c | FA-18, FA-23 | Ladenschluss = auch Ende eines Annahmestopps und Bestellschluss (kein eigenes Bestellschluss-Feld, Runde 29). **Runde 61:** ist `close_time < open_time`, geht das Fenster **über Mitternacht** (gleichwertig ein Merkmal `ends_next_day`) und gehört zum **Beginntag** `weekday`; Ruhetag/Urlaub/Feiertag des Beginntags wirken auf die ganze Spanne. **Validierung:** `tenants.business_day_cutoff` darf **in kein** Fenster fallen. |

### `closures` — Ruhetage / Urlaub / Feiertage · Klasse c

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `date_from` / `date_to` | Datum | ja | c | FA-18 (Runde 29) | Auch einzelne Tage. |
| `kind` | Status-Liste | ja | c | FA-18 | `ruhetag` \| `urlaub` \| `feiertag` \| `sonderzeit`. |
| `special_open` / `special_close` | Uhrzeit | nein | c | FA-18 | Bei abweichenden Zeiten statt vollständiger Schließung. |
| `note` | Text | nein | c | FA-18, C B4 | **Keine Personendaten** — betrieblicher Freitext, per Bedienführung/Validierung abgesichert und in der `redact`-Liste (C B4). |

### `acceptance_stops` — Annahmestopp · Klasse c

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `scope` | Status-Liste | ja | c | FA-23 (Runde 30) | `no_delivery` („keine Lieferung mehr", Abholung geht) \| `everything` („gar nichts mehr"). |
| `set_by` | Kennung | ja | c | FA-23 | Annahme oder Inhaber (Betriebsrecht). Verweis auf `users`. |
| `set_at` | Zeitpunkt | ja | c | FA-23 | Für Monitoring FA-22 („aktiv seit …"). |
| `auto_end_at` | Zeitpunkt | ja | c | FA-23 (Runde 42) | Automatisches Ende beim Ladenschluss des Tages. |
| `ended_at` / `ended_by` | Zeitpunkt / Kennung | nein | c | FA-23 | Manuelles Ende. |

### `tenant_end_reasons` — restaurant-eigene Beende-Gründe · Klasse c

> **Neu (Runde 57, [ENTSCHIEDEN Sirat 2026-10-06]).** Die **feste Grundliste** der Gründe (K3, Runde 56) gilt für **jedes** Restaurant und ist im Schema eine **Literal-Union** (nicht in dieser Tabelle doppelt gehalten — keine zweite Wahrheit). Diese Tabelle trägt nur die **restaurant-eigenen** Abweichungen: eigene Gründe **ergänzen** und Grundgründe **ausblenden** (nicht löschen). Im Ereignis (`order_events`) steht nur ein **Code** — ein Grund-Code aus der Literal-Union **oder** ein Verweis auf den eigenen Grund (`tenant_end_reason:<id>`), **nie Freitext**. Übergreifende (tenantübergreifende) Auswertung zählt eigene Gründe als „sonstiges (restaurant-eigen)". Alte Ereignisse bleiben lesbar, auch wenn ein Grund später ausgeblendet wird. Der **eigene getippte Text** bleibt getrennt (Klasse a) in `order_customer_details.end_reason_note`.

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `applies_to` | Status-Liste | ja | c | K3 (Runde 57) | `cancelled` \| `ended_unpaid` — für welchen Endübergang der Grund gilt. |
| `label` | Text | ja | c | K3 (Runde 57) | Anzeigetext (eigener Grund) bzw. abweichender Anzeigetext. **Betrieblich, keine Personendaten** (Bedienführung/`redact`). |
| `base_code` | Text | nein | c | K3 (Runde 57) | **null** bei einem eigenen Grund; bei einem **ausgeblendeten Grundgrund** trägt die Zeile dessen Grund-Code aus der Literal-Union. `unique (tenant_id, base_code) where base_code is not null` (ein Grundgrund wird je Restaurant höchstens einmal übersteuert). |
| `is_active` | Ja/Nein | ja | c | K3 (Runde 57) | `false` blendet den Grund aus (nicht mehr wählbar). Grundgründe werden nur **ausgeblendet, nie gelöscht**; eigene Gründe werden ebenfalls deaktiviert statt gelöscht, damit alte Ereignisse lesbar bleiben. |

---

## Kunden (Stammdaten, nur mit Einwilligung)

### `customers` — Stammkunde · Klasse a

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | a | — | — |
| `phone` | Text | ja | a | FA-01, [FEST 15], C B7 | **Schlüssel je Tenant** (`unique (tenant_id, phone)`). **E.164-normalisiert** (Zod), sonst matchen „030…"/„+49 30…" nicht und Betroffenenrechte greifen nicht (C B7, Briefing §6). |
| `name` | Text | nein | a | FA-01 | — |
| `consent` | Ja/Nein | ja | a | FA-01 (Weg B, ADR 0007) | **Nur der Ist-Zustand** der Einwilligung „Adresse merken". Nur bei `true` existiert dieser Eintrag überhaupt. Der **Nachweis** (auch „Nein" und Widerruf) liegt append-only in `order_events` (`consent.recorded`/`consent.revoked`), nicht hier (C B5/B6). |
| `consent_logged_at` | Zeitpunkt | ja | a | FA-01 | Zeitpunkt der Einwilligung; der prüffähige Nachweis steht append-only in `order_events`, **kein Audio** ([FEST 13]). |
| `last_order_at` | Zeitpunkt | nein | a | FA-01, Q10 | Steuert die Löschfrist (**vorläufig 12 Monate** nach letzter Bestellung, Anwalt-Vorbehalt A2). |

> **Löschung:** ganzer Eintrag samt Adressen entfällt nach Frist. Auskunft/Export/Löschung per **E.164-Rufnummer** (Briefing §6); die Suche läuft als POST, nie in URLs/Logs.
> **Einwilligungs-Nachweis (append-only, C B5/B6):** Sowohl „Ja" als auch „Nein" und ein späterer Widerruf werden als `order_events`-Ereignis festgehalten — `consent.recorded` mit **Fragetext-Version**, Antwort **Ja/Nein**, Bezug (order/call), `occurred_at`, `actor`, **ohne Name/Rufnummer/Audio**; `consent.revoked` beim Widerruf mit Folge „Kundeneintrag löschen" (ADR 0007 §K5, FA-01 T5, Art. 7 Abs. 3 DSGVO).

### `customer_addresses` — gemerkte Adresse(n) · Klasse a

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | a | — | — |
| `customer_id` | Kennung | ja | a | FA-01 | — |
| `street` / `house_number` / `postal_code` | Text | ja | a | FA-01 (Runde 51) | Strukturiert. |
| `city_district` | Text | nein | a | FA-01 (Runde 51) | Ort/Ortsteil als **eigenes Feld** (nicht Notiz). |
| `floor` | Text | nein | a | FA-01 (Runde 51) | Stockwerk, optional, **eigenes Feld**. |
| `known_place_id` | Kennung | nein | a | FA-24 | Statt Adresse ein bekannter Lieferort (Stammkunde kann Ort hinterlegt haben). |

---

## Bestellung

### `orders` — Bestellung (ohne Personenbezug) · Klasse b

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | b | — | — |
| `order_number` | Text | ja | b | FA-06, DB 1.2 | Bestellnummer, auf dem Bon. **`unique (tenant_id, order_number)`**, Vergabe per **je-Tenant-Zähler** — nie globaler Serial (verrät Fremdvolumen). |
| `order_type` | Status-Liste | ja | b | FA-01/05 (ADR 0010) | `delivery` \| `pickup` \| `takeaway`. „Hier essen" ist im Piloten gestrichen (läuft über die bestehende Kasse). |
| `status` | Status-Liste | ja | b | [FEST 4], K3 | **K3-Literal-Union** `received \| delivered \| handed_over \| ended_unpaid \| cancelled` (aus dem Zod-Schema; **kein** DB-`ENUM`, Textspalte ggf. mit CHECK, per Migration erweiterbar). „offen/terminal" als abgeleitete Mengen `OPEN_STATES`/`TERMINAL_STATES` an **einer** Stelle im Kern, nicht an Einzelwerte gebunden. Merkmal „quittiert" ist **kein** Status (K3). |
| `current_revision` | Zahl | ja | b | FA-11 (Runde 57) | Zeigt auf die **gültige Positions-Fassung** in `order_items` (ab **1**). Jede Änderung (`order.amended`) erhöht sie; Bon, Summe und Abschluss nutzen diese Fassung. `order_items` wird **nie** überschrieben (Fassungen, siehe dort). |
| `business_date` | Datum | ja | b | FA-16 (Runde 57) | **Geschäftstag**, bei der Anlage **fest** aus der Fälligkeit gesetzt: **Sofort** = Anlagezeitpunkt, **Vorbestellung** = Wunschzeit — in `tenants.timezone` mit der Tagesgrenze `tenants.business_day_cutoff` (Standard 04:00; alles davor zählt zum Vortag). Tagesabschluss, Sperre (nur fällige `received`, K3) und Auswertung (FA-16) arbeiten **nur** mit `business_date`. Eine spätere Änderung der Tagesgrenze verschiebt bestehende Werte **nicht**. Ändert sich die Wunschzeit einer **offenen** Vorbestellung (`order.amended`), wird `business_date` per Änderungsereignis neu gesetzt — nur solange offen. |
| `is_preorder` | Ja/Nein | ja | b | FA-01 3b | Vorbestellung, auch auf dem Bon gekennzeichnet. |
| `requested_time` | Zeitpunkt | nein | b | FA-01/05 | Wunschzeit bei Vorbestellung; nur gegen Öffnungsfenster geprüft. Bestimmt bei Vorbestellungen das `business_date`. |
| `is_test` | Ja/Nein | ja | b | FA-20 (B20) | Testbestellung — aus Zählung/Kasse ausgeblendet. Ob eine Testbestellung an die TSE darf → **Frage S2 (Steuerberaterin)**, C B13 / Q2. |
| `channel` | Text | ja | b | createOrder | `voice` \| `manual` — nur Information fürs Event, Logik verzweigt nicht danach ([FEST 3]). |
| `acknowledged` | Ja/Nein | ja | b | FA-06 (Runde 34/35) | Quittiert? KI-Bestellung druckt erst nach Quittierung (2-Min-Notdruck); Handannahme gilt als direkt quittiert. **Befund (Runde 58, nicht still gelöst):** K3 führt „quittiert" als **3-Wert** (unquittiert / quittiert / **unquittiert gedruckt**); ein Ja/Nein bildet den dritten Wert **nicht** ab (er steckt heute nur in `print_jobs.status=unacked_print`/`triggered_by=timeout`). **Vorschlag:** durch Status-Literal-Union ersetzen (`pending \| acknowledged \| printed_unacknowledged`). Entscheidung K5/K6 mit `architect`. |
| `quoted_minutes` | Zahl | nein | b | FA-01/FA-06 (Runde 58) | **Von der KI genannte** ca.-Zeit (Minuten) — aus der Zonen-Lieferzeit bzw. `pickup_time_minutes`. Am Annahme-Bildschirm vorausgewählt/markiert; der **2-Minuten-Notdruck** druckt diese Zeit. Leer bei Handannahme (keine KI-Ansage) und bei Vorbestellung (Zeit = `requested_time`). |
| `confirmed_minutes` | Zahl | nein | b | FA-05/FA-06 (Runde 58) | **Bestätigte/gewählte** Zeit (Minuten): bei KI-Bestellungen die beim Quittieren per Zeitknopf gewählte, bei Handannahme die beim Anlegen gewählte. Steht auf dem Bon. Leer bei Vorbestellung (Zeit = `requested_time`). Wert aus dem Raster (`tenants.*_time_step/_max_minutes`); **kein Freitext**. |
| `delivery_zone_id` | Kennung | nein | b | FA-17 | Zone der Lieferung (bei `delivery`). |
| `subtotal_cents` | Cents | ja | b | FA-01/17 | **Warenwert** (Artikel ohne Gebühr) — Basis der Mindestbestellwert-Prüfung. Server rechnet ([FEST 8]). |
| `delivery_fee_cents` | Cents | nein | b | FA-17 | Liefergebühr (bei Lieferung). Außerhalb aller Zonen von Hand (FA-05). |
| `total_cents` | Cents | ja | b | FA-01 | Gesamtsumme. Server rechnet. |
| `payment_method` | Status-Liste | nein | b | ADR 0008, FA-15 | **Im Piloten für Lieferungen leer** (kein Bar-Eingang, ADR 0008); am Tresen `bar` \| `gutschein` \| `teilzahlung`. Feld von Anfang an vorhanden. |
| `driver_id` | Kennung | nein | b | ADR 0008 | **Im Piloten leer** — Fahrer-Zuordnung kommt mit der Fahrer-App. Feld von Anfang an vorhanden. |
| `collected_by` | Kennung | nein | b | FA-15/16 | Kassierende Person am Tresen (Verweis `users`). Grundlage des Abschlusses je Mitarbeiter. |
| `shift_id` | Kennung | nein | b | FA-16, DB 7.2 | Schicht, in der kassiert wurde (Verweis `staff_shifts`). Macht den Abschluss je Mitarbeiter zu `sum … where shift_id = X` — **kein Zeitfenster-Join**, sauber indizierbar. |
| `collected_at` | Zeitpunkt | nein | b | FA-16, DB 7.2 | Zeitpunkt des Kassierens am Tresen (Fallback/Prüfung, wenn `shift_id` fehlt). |
| `collected_cash_cents` | Cents | nein | b | FA-15/16 | Bar kassierter Anteil am Tresen. Summe je Person/Schicht = Soll im Abschluss. |
| `collected_voucher_cents` | Cents | nein | b | FA-15 (Runde 29/31) | Per Papier-Gutschein beglichener Anteil — zählt **nicht** ins zurückzugebende Bargeld. Keine Gutschein-Verwaltung. Fließt in die **Gutschein-Zeile** des Abschlusses je Mitarbeiter (`cash_settlements.expected_voucher_cents`/`voucher_count`, Runde 62); die Mitarbeiter-ID der Einlösung ist `collected_by`. |
| `collected_late` | Ja/Nein | nein | b | FA-15 4d (Runde 62) | **Nachgetragen nach Ausfall.** `true`, wenn die Bestellung während eines Internetausfalls am Tresen übergeben/bezahlt und erst **nach** dem Ausfall **bewusst** abgeschlossen wurde (kein stilles Puffern, FA-15 4d). Im Abschluss (FA-16) als „nachgetragen nach Ausfall" sichtbar. Die **tatsächliche** und die **erfasste** Zeit stehen im `order.handed_over`-Payload (personenfrei); ob zusätzlich eine eigene Spalte `collected_effective_at` nötig ist → K6. Neu auf Papier angenommene Bestellungen werden **nicht** nachgetragen (FA-14). |
| `created_at` | Zeitpunkt | ja | b | createOrder | — |

> **Kein Personenbezug in `orders`** (Klasse b). Name, Rufnummer, Adresse und Notiz stehen in `order_customer_details` (a), damit die Löschung dort greift und der Beleg bleibt.
> **Modellhinweis ([STACK]):** Die `collected_*`-Felder ersetzen im Piloten eine generische `payments`-Tabelle (Teilzahlungen je Zahlart, Karte, online, Fahrer) — die kommt später (K6, Q2).
> **Realisiert AP-023 (2026-10-08, ADR 0022 Punkt 2):** `orders` ist die **materialisierte Projektion der gültigen Fassung**, keine zweite Wahrheit. `fluvo_app` darf dafür eine **erweiterte, weiterhin spaltenbeschränkte** Liste ändern: `GRANT UPDATE (status, current_revision, order_type, subtotal_cents, total_cents, delivery_fee_cents, delivery_zone_id)` — **nie** pauschal `GRANT UPDATE ON orders`. Die echten Belegspalten (`id`, `tenant_id`, `order_number`, `business_date`, `channel`, `created_at`, `is_test`, `idempotency_key`) bleiben für die Laufzeitrolle **unveränderlich**, `DELETE` verboten (umformulierter Beleg-Test aus ADR 0021).

### `order_customer_details` — Personendaten einer Bestellung · Klasse a

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `order_id` | Kennung | ja | a | — | **1:0..1** zu `orders` (Primär- und Fremdschlüssel). **Keine Zeile** bei Mitnehmen **ohne Name und ohne andere Angaben** (Runde 57) — dann hat die Bestellung keine personenbezogenen Felder. |
| `customer_id` | Kennung | nein | a | FA-01, DB 5.2 | Verweis auf Stammkunde, falls vorhanden. **`ON DELETE SET NULL`**, wenn der Stammkunde nach Frist entfällt. |
| `contact_name` | Text | **nein** | a | FA-01 (Runde 15), FA-05/15 (Runde 57) | **Nullable (Runde 57):** Pflicht bei **Telefon/KI**, **Lieferung** und **Abholung** (KI/Annahme fragen immer nach dem Namen); bei **Mitnehmen** am Tresen **freiwillig** (Aufruf über Bestellnummer), Pflicht nur wenn `tenants.require_name_takeaway = true`. Die Pflicht ist eine **Validierung im Kern** je Bestellart/Einstellung, nicht als NOT-NULL in der Spalte. |
| `contact_phone` | Text | nein | a | FA-01 (Runde 15), C B8 | Steht auf dem Bon (Fahrer braucht sie), **E.164-normalisiert**. Fehlt sie beim Anruf, fragt die KI nach. Kann **ohne** `customers`-Zeile existieren (Kunde sagte „Nein") — Auskunft/Löschung per Rufnummer müssen daher direkt über dieses Feld greifen, nicht nur über `customers` (C B8). |
| `note` | Text | nein | a | FA-01 (Runde 51), C B10 | **Freies Notizfeld je Bestellung** — Anweisung an Küche/Fahrer, steht auf dem Bon. Reine Weitergabe, **keine** kostenpflichtigen Wünsche. Kann Namen Dritter oder Gesundheitsdaten (Art. 9) enthalten: **nie** in `order_events`, Logs, Sentry, URLs oder an den Voice-Anbieter (in `redact`-Liste); nur Bon + Küche/Fahrer. Die KI **erfragt keine Gesundheitsdaten** aktiv (K4). Länge → K8. LLM-Ausgabe ist Daten, keine Anweisung. Behandlung genannter Gesundheitsdaten → **Frage A4 (Anwalt)**. |
| `end_reason_note` | Text | nein | a | K3/FA-11/15 (Runde 57) | **Eigener Grund-Freitext** bei Storno/`ended_unpaid`, wenn der Mensch Kategorie `sonstiges`/einen eigenen Grund wählt. **Höchstens 200 Zeichen**, Hinweis an der Eingabe „Bitte keine Namen, Telefonnummern oder Adressen". **Nie** in `order_events`, Logs, Sentry, URLs oder an den Voice-Anbieter (in `redact`-Liste). Im Ereignis steht nur der **Code** (`sonstiges` bzw. `tenant_end_reason:<id>`). Wird mit der Zeile gelöscht (Löschfrist wie die übrigen a-Felder). **Realisiert AP-022 (2026-10-08):** Spalte + `GRANT UPDATE (end_reason_note)`, per Upsert geschrieben (die a-Zeile kann fehlen), **nur bei Grund `sonstiges`** (ADR 0021). |
| `delivery_street` / `_house_number` / `_postal_code` | Text | nein | a | FA-01 (Runde 51) | Strukturierte, **eingefrorene** Lieferadresse (nur `delivery`). |
| `delivery_city_district` | Text | nein | a | FA-01 (Runde 51) | Ort/Ortsteil, eigenes Feld. |
| `delivery_floor` | Text | nein | a | FA-01 (Runde 51) | Stockwerk, eigenes Feld. |
| `known_place_id` | Kennung | nein | a | FA-24 | Statt Adresse ein bekannter Lieferort. |

> **Löschung (DB 5.2, C-Antwort 2):** Diese Zeile wird nach Frist (Q10) **ganz gelöscht** (nicht in-place pseudonymisiert); `orders`, `order_items`, `order_events` bleiben als Beleg (Briefing §5.2). **Beziehung 1:0..1 (Runde 57):** Bei **Mitnehmen ohne Name und ohne andere Angaben** existiert diese Zeile von vornherein **nicht** — dann gibt es nichts zu löschen, und der Bon-(Nach)druck zeigt ohnehin nur Bestellung/Positionen/Summen. Ein **Bon-Nachdruck nach der Löschung** (bzw. ohne Zeile) zeigt Bestellung, Positionen und Summen, **ohne** Name/Adresse/Telefon (Belegfunktion, DB 5.3).
> **Achtung Papier:** Das gedruckte Stations-Exemplar des Liefer-Bons trägt dieselben Personendaten und liegt **außerhalb** dieser Löschung → Q20 (Aufbewahrung/Vernichtung, Einweisung FA-20).
> **Realisiert AP-023 (2026-10-08, ADR 0022 Punkt 4):** `note` und die `delivery_*`-Felder sind jetzt **per Laufzeitrolle änderbar** (`GRANT UPDATE (note, delivery_street, delivery_house_number, delivery_postal_code, delivery_city_district, delivery_floor)`, neben `end_reason_note` aus 0005) — eine Änderung schreibt die Adresse beim Wechsel zu Lieferung **per Upsert** (die a-Zeile kann fehlen). Zulässig, weil Klasse a (DSGVO-löschbar, **kein** Beleg) — verletzt Regel 7 nicht. `contact_name`/`contact_phone` bleiben für die Laufzeitrolle unveränderlich. Die **alte** Adresse beim Wechsel **zu Abholung** wird in AP-023 noch nicht geräumt (vorgemerkt, Datensparsamkeit; Privacy-Scheibe Q45/Q10). Adresse/Notiz stehen **nie** im `order.amended`-Ereignis ([FEST 8]).

### `order_items` — Positionen (eingefroren) · Klasse b

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | b | — | — |
| `order_id` | Kennung | ja | b | FA-01 | — |
| `revision` | Zahl | ja | b | FA-11 (Runde 57) | **Fassung** der Positionen, ab **1**. Jede Änderung (`order.amended`) legt eine **neue** Fassung an; die gültige ist `orders.current_revision`. **Append-only:** bestehende Zeilen werden **nie** überschrieben/gelöscht (GoBD-Lesart). |
| `position_no` | Zahl | ja | b | FA-11 (Runde 57) | Positionsnummer **innerhalb** der Fassung. Eindeutigkeit: `unique (tenant_id, order_id, revision, position_no)`. |
| `item_name_snapshot` | Text | ja | b | §5.2 | **Eingefrorener** Artikeltext — hängt nie an der aktuellen Karte. |
| `variant_name_snapshot` | Text | nein | b | FA-12 (Runde 54/55) | **Eingefrorene** gewählte Größe/Variante (z. B. „klein"). Bleibt bei einem variantenlosen Artikel (Standardvariante) leer — die Position bezieht ihren Preis trotzdem aus der Variante. Der Preis steht in `unit_price_cents`. |
| `quantity` | Zahl | ja | b | FA-01 | — |
| `unit_price_cents` | Cents | ja | b | §5.2, DB 4.1 | **Eingefrorener** Einzelpreis = Preis der gewählten Variante (bei variantenlosen Artikeln der **Standardvariante** — kein `base_price_cents` mehr, Runde 55). **[VORSCHLAG] brutto** (Gastro-üblich). Brutto/Netto-Festlegung ist eine Steuerberaterin-Frage → **S1**. |
| `tax_rate` | Status-Liste | ja | b | §5.2 | **Eingefrorener** Steuersatz. |
| `tax_cents` | Cents | nein | b | DB 4.1 | **[VORSCHLAG]** Enthaltener USt-Betrag je Position, damit die Steuer-Aufteilung je Satz für Beleg/GoBD/DSFinV-K nachrechenbar ist — oder deterministisch aus `unit_price_cents` + `tax_rate` + Rundungsregel reproduzierbar. **Bis zur Antwort der Steuerberaterin wird mit brutto + `tax_cents` gebaut; vor dem ersten echten Einsatz muss die Antwort vorliegen, danach sind die Zeilen unveränderlich.** → **S1**. |
| `options_snapshot` | JSON | nein | b | FA-01/12 (Runde 51/54), DB 4.2 | Gewählte Extras mit **eingefrorenem** Aufpreis (vom Server je gewählter Variante aus `menu_option_variant_prices` aufgelöst). **Festes Zod-Schema:** je Eintrag `name` (Text) + `surcharge_cents` (Cents), sodass `line_total = (unit_price + Σ surcharge) × quantity` prüfbar bleibt (DB 4.2). **In AP-021 realisiert:** je Eintrag nur `name`/`surcharge_cents` (ohne `id`/`sort_order`), **deterministisch sortiert** nach `sort_order`, Name (UTF-16-Code-Unit), `id`. Die Einzelpreis-Obergrenze (1 000 €) gilt gegen den **effektiven** Einzelpreis inkl. Extras. |
| `line_total_cents` | Cents | ja | b | FA-01 | Positionssumme. |

> **Fassungen statt Überschreiben (Runde 57, [ENTSCHIEDEN Sirat 2026-10-06]):** `order_items` ist **append-only**. Eine Bestelländerung überschreibt/löscht **keine** Position, sondern legt eine **neue Fassung** an (`revision = current_revision + 1`, Positionen neu durchnummeriert); `orders.current_revision` wird erhöht. **Bon, Summe und Abschluss** lesen immer `where revision = orders.current_revision`. Die Kopfänderung selbst (z. B. Bestellartwechsel, Liefergebühr) trägt alte/neue Summe (von/nach) im `order.amended`-Payload (ohne Personendaten). **GoBD-Lesart:** jede Fassung bleibt als Beleg erhalten. Die Änderungsfunktion ist in **AP-023** gebaut (`amendOrder`; `createOrder` schreibt Fassung 1). *Hinweis Laufzeitrolle:* Auf `order_items` sind nur `INSERT`/`SELECT` nötig — wie bei `order_events` ist `UPDATE`/`DELETE` für `fluvo_app` entzogen (Durchsetzung der Append-only-Regel; Beleg-Test).
> **Realisiert AP-023 (2026-10-08):** `order_items` bleibt `GRANT SELECT, INSERT` — eine Änderung **fügt** die Fassung `current_revision + 1` an; der Kopf-Stand je Fassung steht zusätzlich in `order_revisions` (siehe unten, ADR 0022 Punkt 7).

### `order_revisions` — Kopf-Stand je Fassung (append-only) · Klasse c

> **Neu (AP-023, ADR 0022 Punkt 7, Migration `0006_lucky_spiral`).** Eine **append-only** Zeile je Fassung einer Bestellung = ein **Bon-Stand**: erlaubt die Rekonstruktion der gültigen Fassung **ohne** Ereignis-Replay. Der eigentliche Beleg bleibt `order_items` + `order_events` (ADR 0022 Punkt 1) — diese Tabelle ist eine **personenfreie Projektion je Fassung** (keine Adresse/Notiz; `created_by` ist eine reine Actor-/Rollen-ID). RLS ENABLE+FORCE+Policy; `fluvo_app` nur `SELECT, INSERT` (nie `UPDATE`/`DELETE`).

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `tenant_id` | Kennung | ja | c | DB 1.1 | Teil des zusammengesetzten FK `(tenant_id, order_id) → orders (tenant_id, id)` — eine Fassung kann nie auf die Bestellung eines fremden Tenants zeigen. |
| `order_id` | Kennung | ja | c | FA-11 (Runde 57) | Bestellung, zu der die Fassung gehört. |
| `revision` | Zahl | ja | c | FA-11 (Runde 57) | **Fassung**, ab **1** (CHECK `> 0`). `unique (tenant_id, order_id, revision)` — genau eine Zeile je Fassung. |
| `order_type` | Status-Liste | ja | c | FA-11 | `delivery` \| `pickup` \| `takeaway` — Bestellart **dieser** Fassung (CHECK). |
| `subtotal_cents` | Cents | ja | c | FA-11 | Warenwert dieser Fassung (CHECK `>= 0`). |
| `delivery_fee_cents` | Cents | nein | c | FA-11 | Liefergebühr dieser Fassung; **null** bei Abholung/Mitnehmen (CHECK `>= 0`, wenn gesetzt). |
| `total_cents` | Cents | ja | c | FA-11 | Gesamtsumme dieser Fassung (CHECK `>= 0`). |
| `delivery_zone_id` | Kennung | nein | c | FA-17 | Zone dieser Fassung; **null** außer bei Lieferung. |
| `created_by` | Text | ja | c | fluvo-core-domain | Reine Actor-/Rollen-ID (`user:<id>` …), **kein Name**. |
| `created_at` | Zeitpunkt | ja | c | — | `DEFAULT now()`. |

### `order_events` — Ereignisprotokoll (append-only) · Klasse b

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | b | — | — |
| `seq` | Zahl | nur mit `order_id` | b | DB 2.1 | **Sequenz je Bestellung** (`bigint`, vom Event-Writer vergeben — **kein** `BIGSERIAL`, verrät kein Fremdvolumen). Bestimmt die Reihenfolge deterministisch — **nie** über `occurred_at` allein (zwei Events mit gleichem Zeitstempel). **Gebaute Realität (AP-017):** `seq` ist **genau dann gesetzt, wenn `order_id` gesetzt ist**, und sonst `null` — erzwungen per CHECK `order_events_seq_order_ck`: `(order_id is null) = (seq is null)`. Lückenlos je `(tenant_id, order_id)` über Advisory-Lock + partiellen Unique (siehe Zod-Schema/Migration). |
| `order_id` | Kennung | nein | b | [FEST 7] | Optional — auch Ereignisse ohne Bestellbezug (z. B. Kassenabschluss, Menü-Änderung, Einwilligung ohne Order). |
| `type` | Status-Liste | ja | b | K6 | Ereignisart; Katalog in **K6**. Vorläufig: `order.created`, `order.acknowledged`, `order.changed`, `order.cancelled`, `counter.shift_settled`, **`business_day.closed`** (Tagesabschluss, Runde 63), **`order.reprint_decision`** (Runde 64 — Wahl beim Pflicht-Hinweis nach Betragsänderung eines bereits gedruckten **Liefer**-Bons; **keine neue Tabelle**, nur dieses Ereignis), **`consent.recorded`, `consent.revoked`** … |
| `payload` | JSON | nein | b | Skill `konzept-vertraege` | **Ohne Personendaten** — nur IDs und betriebliche Werte. **Storno/`ended_unpaid`-Grund ist ein Code** (Grund-Code aus der Literal-Union **oder** `tenant_end_reason:<id>`), **nie** der eigene Freitext (der steht in `order_customer_details.end_reason_note`, Klasse a). Bei `order.amended`: Fassungsnummer sowie alte/neue Summe (**von/nach**), kein Personenbezug. Bei **`order.acknowledged`** (Runde 58): die **gewählte Zeit** (`confirmed_minutes`); bei **`order.printed_unacknowledged`** (Notdruck): die **von der KI genannte Zeit** (`quoted_minutes`) — beide personenfrei. Bei **`order.reprint_decision`** (Runde 64): die Wahl **`printed`** \| **`driver_informed`** samt **alter/neuer Summe (von/nach)** und Bon-Bezug — **personenfrei**, actor = Mitarbeiter-/Inhaber-ID; **keine neue Tabelle** (nur dieses Ereignis im append-only-Log). Beim Einwilligungs-Nachweis: **Fragetext-Version**, Antwort **Ja/Nein** — **ohne Name/Rufnummer/Audio**. |
| `actor` | Text | ja | b | fluvo-core-domain, DB 2.4 | Reine ID: `user:<id>` \| `device:<id>` \| `voice` \| `system`. Für das Inhaber-Log (wer, was, wann). **Kein FK** (Referenzintegrität bewusst nicht erzwungen — für Klasse b als reine ID akzeptabel). |
| `idempotency_key` | Text | nein | b | fluvo-core-domain, DB 2.2 | Doppelte/Offline-Aktionen (FA-01 13a, doppelte Quittierung FA-06 4c) werden wirkungslos. **Partieller Unique:** `unique (tenant_id, idempotency_key) where idempotency_key is not null`. |
| `occurred_at` | Zeitpunkt | ja | b | — | — |

> **Gebaut in AP-017 (2026-10-06).** Für `tenants`, `order_events` und `event_dispatch` sind ab jetzt die **Zod-Schemas in `packages/schemas`** (`tenant.ts`, `order-event.ts`, `event-dispatch.ts`, `actor.ts`) **und die Migration** (`packages/db/migrations/0000_narrow_wolfsbane.sql`) **maßgeblich** — nicht mehr diese Tabelle (K5-Leitlinie oben, „sobald Code entsteht"). Diese Einträge bleiben als fachliche Übersicht stehen, werden aber nicht doppelt gepflegt.
> **Nie `UPDATE`/`DELETE`.** Laufzeitrolle `fluvo_app` hat auf dieser Tabelle nur `INSERT`/`SELECT`.
> **Outbox getrennt (DB 2.3):** Der In-Process-Verteiler markiert verarbeitete Events **nicht** hier (das wäre ein verbotenes `UPDATE`), sondern in `event_dispatch` (siehe unten). `order_events` bleibt reines INSERT/SELECT.
> **Realisiert AP-023 (2026-10-08) — Payload-Formen (personenfrei):** `order.amended` = `{ from_revision, to_revision, from_total_cents, to_total_cents }` (Fassungen und von/nach-Summe; nie Adresse/Notiz). `order.reprint_decision` = `{ decision: 'printed' | 'driver_informed', from_total_cents, to_total_cents }` (Wahl beim Pflicht-Hinweis nach Betragsänderung eines gedruckten Liefer-Bons; `to_total_cents` **serverseitig** aus `orders.total_cents`). Beide über `appendOrderEvent`; `OrderEventTypeSchema` kennt jetzt `order.amended`/`order.reprint_decision`. Die **feine** Payload-Prüfung je Typ (diskriminierte Union) bleibt K6/Q39.

### `event_dispatch` — Verteil-/Verarbeitet-Zustand · Klasse c

> **Neu (DB 2.3).** Hält je Event den Dispatch-Zustand des In-Process-Verteilers (Outbox-Cursor), damit `order_events` append-only bleibt.

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `event_id` | Kennung | ja | c | DB 2.3 | Verweis auf `order_events(id)` (zusammengesetzt `(tenant_id, id)`). |
| `status` | Status-Liste | ja | c | DB 2.3 | `pending` \| `dispatched`. Hier ist `UPDATE` erlaubt (nicht die append-only-Tabelle). |
| `dispatched_at` | Zeitpunkt | nein | c | DB 2.3 | — |

---

## Anruf, Bon, Schicht, Abschluss

### `voice_calls` — KI-Anruf (kein Audio) · Klasse b

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | b | — | — |
| `provider_call_id` | Text | ja | b | §5.4, DB 1.4 | ID des Voice-Anbieters (Zuordnung, Webhook). **Global eindeutig** — Webhook-Auflösung vor gesetztem Tenant (tenant-agnostischer Lookup, kein `BYPASSRLS`). **Nie in URLs/Logs.** |
| `duration_seconds` | Dauer | ja | b | §5.4, §2.21 | Sekundengenaues Metering → Stripe Meter. |
| `started_at` / `ended_at` | Zeitpunkt | ja | b | §5.4 | — |
| `outcome` | Status-Liste | ja | b | FA-01 | `order_created` \| `escalated` \| `no_order`. |
| `idempotency_key` | Text | ja | b | FA-01 13a (Runde 51), DB 3.1 | **Eindeutiger Schlüssel je Anruf** (`unique`) — Wiederholung erzeugt keine zweite Bestellung (K6). |
| `order_id` | Kennung | nein | b | FA-01 | Falls eine Bestellung entstand. Während der Frist ist ein Anruf mittelbar re-identifizierbar (über `order_customer_details`); nach Löschung bricht die Kette — der aufbewahrungspflichtige Teil ist der personenfreie Metering-Fakt (C B12). |

> **Kein Audio, kein Volltranskript, keine Rufnummer hier** ([FEST 13], §5.4). Aufbewahrungsfrist der personenfreien Metadaten → **Frage A6 (Anwalt)**, C B12 / Q10.

### `print_jobs` — Bon-Druckauftrag · Klasse c

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `order_id` | Kennung | ja | c | FA-06 | — |
| `device_id` | Kennung | ja | c | FA-06, DB 7.1 | **Ziel-Drucker.** Ohne ihn kann das CloudPRNT-Polling (alle paar Sekunden je Drucker) seine offenen Aufträge nicht filtern; bei mehreren Druckern (Station/Tresen) nicht zustellbar. Index `(tenant_id, device_id, status) where status='pending'`. |
| `bon_type` | Status-Liste | ja | c | FA-06 | `initial` \| `changed` (deutlich „GEÄNDERT") \| `reprint` (Nachdruck von Hand). |
| `copy_label` | Status-Liste | ja | c | FA-06 (ADR 0008) | `station` \| `fahrer_kunde` (bei Lieferung zwei) \| `single` (Abholung/Mitnehmen). |
| `status` | Status-Liste | ja | c | FA-06 | `pending` \| `printed` \| `failed` \| `unacked_print` (nach 2-Min-Notdruck). |
| `triggered_by` | Status-Liste | ja | c | FA-06 (Runde 34/35) | `ack` (Quittierung) \| `timeout` (2 Min) \| `manual` (Nachdruck). |
| `created_at` / `printed_at` | Zeitpunkt | ja/nein | c | FA-06 | — |

> **Idempotenz/Dedupe (DB 3.3):** Race „Quittierung + 2-Min-Timeout" oder doppelte Quittierung (FA-06 4c: keine Zusatz-Exemplare) darf **keine** zwei Aufträge erzeugen — Eindeutigkeit z. B. `unique (tenant_id, order_id, copy_label, bon_type)` bzw. Idempotenz über den auslösenden Event-Key.
> Enthält **keine** Personendaten (nur Verweis auf `order_id`); der gedruckte Inhalt ist flüchtig. Ein **Nachdruck nach der Löschung** der Personendaten zeigt Bestellung + Positionen + Summen **ohne** Name/Adresse/Telefon (DB 5.3). Kein Fahrer-QR im Piloten (ADR 0008).

### `staff_shifts` — Tresen-Schicht · Klasse c

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | c | — | — |
| `user_id` | Kennung | ja | c | FA-19 | Angemeldete Person. |
| `device_id` | Kennung | nein | c | FA-19 (Runde 43) | Ein Tablet, Personenwechsel per PIN — genau eine aktive Person je Gerät. |
| `started_at` | Zeitpunkt | ja | c | FA-19 | **Kein Wechselgeld-Start** (ADR 0012). |
| `ended_at` | Zeitpunkt | nein | c | FA-19 | Keine Auto-Abmeldung; liegengebliebene Schicht beendet jede Annahme-Person/der Inhaber (Auslöser wird protokolliert). |
| `status` | Status-Liste | ja | c | FA-19 | `open` \| `closed`. (Betrieblicher Schichtstatus, nicht der Bestellzustand.) |

> **Beschäftigtendaten (C B3):** Über `user_id` + Zeiten sind das Arbeitszeitdaten eines benannten Beschäftigten — eigene Aufbewahrung (§ 26 BDSG), **nicht** der Kundenlöschung unterworfen. Frist → **Frage A5 (Anwalt)**.

### `cash_settlements` — Abschluss je Mitarbeiter (Tresen) · Klasse b

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | b | — | — |
| `shift_id` | Kennung | ja | b | FA-16/19 | — |
| `user_id` | Kennung | ja | b | FA-16, C B3 | Der Abschluss bleibt der Person zugeordnet, die die Schicht hatte — **Beschäftigtenbezug** (eigene Aufbewahrung, nicht Kundenlöschung; Frist → A5). |
| `expected_cash_cents` | Cents | ja | b | FA-16 (ADR 0012) | **Bargeld-Soll = Summe der bar kassierten Beträge** dieser Person (`collected_cash_cents`). **Kein Wechselgeld-Start.** Server rechnet, wird nie überschrieben ([FEST 8]). |
| `expected_voucher_cents` | Cents | nein | b | FA-16 (Runde 62) | **Gutschein-Zeile (Summe).** Vom Server gerechnete Summe der per Papier-Gutschein beglichenen Anteile dieser Person/Schicht (`collected_voucher_cents`). **Getrennt** vom Bargeld — wird **nicht** abgezogen und **nicht** ins zurückzugebende Bargeld gezogen; die Gutscheine gibt der Mitarbeiter mit ab, der Inhaber gleicht mit den Papier-Gutscheinen ab. |
| `voucher_count` | Zahl | nein | b | FA-16 (Runde 62) | **Gutschein-Zeile (Anzahl).** Anzahl der Einlösungen dieser Person/Schicht. **Keine Vorab-Freigabe** (Runde 62). |
| `reported_cash_cents` | Cents | nein | b | FA-16 (ADR 0007) | Vom Mitarbeiter gemeldeter Betrag, falls abweichend. Steht **zusätzlich** neben dem Soll. |
| `comment` | Text | nein | b | FA-16 (Runde 19), C B4 | **Pflicht bei Abweichung** (weniger oder mehr); ohne Kommentar nicht absendbar. **Keine Personendaten** — landet dauerhaft in Belegdaten (append-only/GoBD); per Bedienführung/Validierung absichern, in der `redact`-Liste (C B4). Fiskalische Aufbewahrungspflicht → **Frage S3 (Steuerberaterin)**. |
| `owner_confirmed` | Ja/Nein | ja | b | FA-16 | Inhaber-Bestätigung schließt den Abschluss (auch vom registrierten Handy). |
| `owner_confirmed_by` | Kennung | nein | b | FA-16 | Inhaber; bei Selbstbestätigung = kassierende Person (protokolliert). |
| `self_confirmed` | Ja/Nein | ja | b | FA-16 (B2) | Inhaber kassiert selbst → Selbstbestätigung. |
| `closed_with_discrepancy` | Ja/Nein | ja | b | FA-16 (Runde 10) | Abschluss mit Abweichung — nur Inhaber, nur mit Begründung. |
| `discrepancy_reason` | Text | nein | b | FA-16, C B4 | Begründung bei Abweichungs-Abschluss (Pflicht, wenn `closed_with_discrepancy`). **Keine Personendaten** (append-only/GoBD, `redact`-Liste, C B4). Fiskalische Aufbewahrung → **S3**. |
| `settled_at` | Zeitpunkt | ja | b | FA-16 | Append-only, unveränderlich. |

> **Widerspruch zum Briefing §5.2 (bewusst so, nicht geglättet):** Dort ist `cash_settlements` als „Bar/Karte/Storno **je Fahrer** und Schicht" mit implizitem Wechselgeld beschrieben. Im Piloten ist es der **Tresen-Abschluss je Mitarbeiter, nur bar/Gutschein, ohne Wechselgeld** (ADR 0012) und **ohne Fahrer** (Fahrer-Teil zurückgestellt, ADR 0008). Der Fahrer-Kassensturz kommt mit `driver_shifts` später (gleiches Muster: nur kassierte Beträge).

### `business_day_closings` — Tagesabschluss (Schritt b) · Klasse b

> **Neu (Runde 63, [ENTSCHIEDEN Sirat 2026-10-06]).** Der **Tagesabschluss** ist der **zweite** Schritt von FA-16 (getrennt vom Abschluss je Mitarbeiter): Er schließt einen **Geschäftstag** und ist dem **Inhaber** vorbehalten (auch vom registrierten Handy). Ein Satz entsteht nur, wenn (1) keine an diesem `business_date` **fällige** Bestellung mehr in `received` steht und (2) **alle** Mitarbeiter-Abschlüsse dieses Tages bestätigt sind. Nach dem Satz ist der Tag **zu** — der Kern lehnt Storno aus einem Endzustand für diesen Tag ab (K3). Ein **vergessener** Tagesabschluss sperrt den Betrieb **nicht**: fehlt der Satz, ist der Tag offen (Hinweis an Annahme/Inhaber), Storno aus Endzustand bleibt möglich. **Append-only** (kein `UPDATE`/`DELETE` für `fluvo_app`). Ereignis `business_day.closed` (K6). **Realisiert AP-022 (2026-10-08):** Tabelle mit `id, tenant_id, business_date, closed_by, closed_at`, `unique (tenant_id, business_date)` und `(tenant_id, id)`, RLS ENABLE+FORCE+Policy; die Laufzeitrolle `fluvo_app` hat **nur SELECT** — AP-022 **liest** die Tabelle für die Storno-Grenze (Storno aus Endzustand nach Tagesabschluss abgelehnt), **Schreiben** kommt mit der Tagesabschluss-Scheibe AP-024.

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `id` | Kennung | ja | b | — | — |
| `business_date` | Datum | ja | b | FA-16 (Runde 63) | Der geschlossene Geschäftstag (Tagesgrenze `tenants.business_day_cutoff`). **`unique (tenant_id, business_date)`** — ein Tag wird höchstens einmal geschlossen. |
| `closed_by` | Kennung | ja | b | FA-16 (Runde 63) | **Inhaber**, der schließt (Verweis `users`). Nur Inhaber-Rolle (K9). |
| `closed_at` | Zeitpunkt | ja | b | FA-16 (Runde 63) | Zeitpunkt des Abschlusses, append-only. |

> **Lücke benannt (→ K6):** Wie „alle Mitarbeiter-Abschlüsse **dieses Tages**" ermittelt werden, ist noch offen — über die `orders.business_date` der in der Schicht kassierten Bestellungen oder über das Schicht-Zeitfenster. Eine Schicht kann die Tagesgrenze überspannen; die Zuordnung wird in K6 festgelegt, nicht hier geraten.

### `tenant_health` — Betreiber-Aggregat (Gesundheit) · Klasse c

> **Skizze (C B11).** FA-22 verlangt, dass der Betreiber **keine** Bestellungen, Kundendaten oder Bestellnummern sieht. Diese Projektion je Tenant ist die einzige Betreiber-Quelle; die **Betreiber-Rolle** hat **keinen** Row-Zugriff auf `orders`/`order_customer_details`/`order_items`/`voice_calls` (→ K9, `tenant-isolation-guard`, Q16). Ausgestaltung (Felder, Aktualisierung) in K7/K9.

| Feld | Typ | Pflicht | Klasse | Herkunft | Bemerkung |
|---|---|---|---|---|---|
| `tenant_id` | Kennung | ja | c | C B11 | Ein Satz je Restaurant. |
| `status` | Status-Liste | ja | c | FA-22 | Ampel/Metrik, z. B. `ok` \| `degraded` \| `down` — **ohne** Bestell-/Kundenbezug. |
| `updated_at` | Zeitpunkt | ja | c | FA-22 | Stand der Projektion. |

---

## Nicht Teil dieses Datenwörterbuchs (kommt später)

`drivers`, `driver_shifts` (ADR 0008) · `payments` (Teilzahlungen je Zahlart — im Piloten als `orders.collected_*`) · `fiscal_transactions` (TSE/DSFinV-K, Q2/Q5) · `domains`/Website. Felder `orders.driver_id` und `orders.payment_method` sind vorbereitet und bleiben im Piloten (für Lieferungen) leer.

## Offene Fragen

Diese Punkte brauchen eine **neue Entscheidung** (Sirat, architect, Anwalt oder Steuerberaterin) und werden hier **nicht** entschieden. Verweise auf die Befund-Nummern der Gegenlese-Berichte (DB … / C …).

> **Entschieden (C B1, ADR 0016):** Die **dritte Datenklasse (c) betrieblich** ist freigegeben ([ADR 0016](../../decisions/0016-drei-datenklassen.md), 2026-09-23) — dokumentierte Abweichung/Ergänzung zu Briefing §5.2. K5-Lesart (c) = Speisekarte/Zonen/Geräte/Tenant-Einstellungen, ohne Kundenbezug/Buchung. Nur die konkreten Fristen (Anwalt A1–A6) bleiben offen.

> **Entschieden (Options-/Varianten-Modell, Q26, Sirat Runde 54, 2026-09-23):** Der **größen-/variantenabhängige Aufpreis** liegt als **direkter Wert** je Paar (`option_id`, `variant_id`) in `menu_option_variant_prices` — **kein Faktor, keine Staffel**. Größen stehen in `menu_item_variants` (mit eigenem `price_cents`), `menu_options` trägt keinen Aufpreis mehr. `order_items` friert Variante (`variant_name_snapshot`), Einzelpreis und die je Variante aufgelösten Extra-Aufpreise (`options_snapshot`) ein. **Q26 geschlossen.**

> **Entschieden (variantenlose Artikel, Sirat Runde 55, 2026-09-23):** Es gibt Artikel mit Größen **und** Artikel mit nur einem Preis (Getränke, Salat) mit möglichen Extras. **Jeder Artikel hat mindestens eine Variante**; ein Artikel ohne Größe bekommt **genau eine Standardvariante** (einheitliche Regel, kein Sonderfall). Der Preis kommt **immer** aus der Variante — **`menu_items.base_price_cents` entfällt** (sonst zweite Preis-Wahrheit, Regel 9). Der Extra-Aufpreis hängt immer an einer Variante (`menu_option_variant_prices`). **DB-Invariante:** mind. eine Variante je aktivem Artikel, **im Kern beim Speichern durchgesetzt** (Standardvariante wird bei fehlender Größe automatisch angelegt; per CHECK/Trigger absicherbar). Die frühere „klein offen"-Restfrage ist geschlossen. *Nicht Teil dieser Aufgabe:* Oberflächen-Anzeige der Standardvariante ohne Größennamen → Hinweis K10.

> **Frage an den Anwalt (C B9 / A3):** Löschfrist und endgültige Datenklasse für **`known_delivery_places`** (kann Personenbezug tragen, kein Rufnummern-Bezug).

> **Frage an den Anwalt (C B10 / A4):** Behandlung des **Notizfeldes** `order_customer_details.note`, wenn ein Anrufer von sich aus Gesundheitsdaten (Art. 9) nennt.

> **Frage an den Anwalt (C B12 / A6):** **Aufbewahrungsfrist der personenfreien `voice_calls`-Metadaten** (open-questions.md Q10 nennt sie ausdrücklich).

> **Frage an den Anwalt (C B3 / A5):** Aufbewahrung der **Beschäftigtendaten** (`users`, `staff_shifts`, `cash_settlements` je Mitarbeiter), abgegrenzt von der Kundenlöschung.

> **Frage an die Steuerberaterin (DB 4.1 / S1):** Ist der eingefrorene Positionspreis **brutto** (im Modell [VORSCHLAG]) und genügt der gespeicherte `tax_cents` je Position, oder verlangt DSFinV-K eine andere Netto-/Steuer-Führung? **Bis zur Antwort wird mit brutto + `tax_cents` gebaut; vor dem ersten echten Einsatz muss die Antwort vorliegen, danach sind die `order_items`-Zeilen unveränderlich.**

> **Frage an die Steuerberaterin (C B13 / S2):** Darf eine als Test markierte Bestellung (`orders.is_test`) an die TSE, oder muss sie fiskalisch außen vor bleiben? (Q2)

> **Frage an die Steuerberaterin (C B4 / S3):** Sind die Freitextfelder des Tresen-Abschlusses (`comment`, `discrepancy_reason`) fiskalisch aufbewahrungspflichtig — und dürfen/sollen sie personenbezugsfrei gehalten werden?

> **Entschieden (geplante Preise, Sirat Runde 54, 2026-09-23):** Im Piloten **keine** in der Zukunft geplanten Preise — eine Preisänderung gilt ab dem Speichern, Bestellungen frieren ihren Preis ohnehin ein. `menu_items.price_valid_from` **entfällt**. Preis-Historie/`menu_item_scheduled_prices` ist als **späterer Ausbau** vermerkt (nicht im Durchstich).

> **Frage an die Steuerberaterin (Q2):** Darf `cash_settlements`/`orders.collected_*` Barzahlungen aufzeichnen, während beim Piloten daneben eine TSE-Kasse läuft — und braucht die Tresen-Erfassung selbst eine TSE (dann `fiscal_transactions` früher)? Ohne Antwort bleibt der Weg über `payments`/`fiscal_transactions` offen.

## Fragen zur Weiterleitung (Anwalt / Steuerberaterin)

Aus dem Compliance-Bericht (2026-09-23), fertig formuliert. Verknüpft mit den Befunden oben.

**An den Anwalt (Q10):**

- **A1** (C B5/B6): Trägt die telefonische Einwilligung „Adresse merken?" als Rechtsgrundlage für einen dauerhaften Kundeneintrag (Rufnummer, Name, Adresse), und genügt ein **append-only Protokolleintrag** (Zeitpunkt, Fragetext-Version, Antwort Ja/Nein, ohne Audio) als Nachweis nach Art. 7 Abs. 1 DSGVO?
- **A2** (`customers.last_order_at`): Ist eine Löschfrist von **12 Monaten** nach der letzten Bestellung für den Kundenstamm angemessen?
- **A3** (C B9): Welche **Datenklasse und Löschfrist** gelten für die Liste bekannter Lieferorte, die Personenbezug tragen kann und keiner Rufnummer zugeordnet ist?
- **A4** (C B10): Wie ist das freie **Notizfeld** zu behandeln, wenn ein Anrufer von sich aus Gesundheitsdaten (Allergien, Art. 9) nennt — reicht Speicherung als reine Weitergabe an die Küche, und muss die KI angewiesen sein, solche Angaben nicht aktiv zu erfragen?
- **A5** (C B3): Welche **Aufbewahrung** gilt für Beschäftigtendaten (Personal, Schichten, Abschlüsse je Mitarbeiter) — abgegrenzt von der Kundenlöschung?
- **A6** (C B12): Wie lange dürfen/müssen **personenfreie Anruf-Metadaten** (Dauer, Zeitpunkt, Ausgang) aufbewahrt werden?

**An die Steuerberaterin (Q2), ergänzend:**

- **S1** (DB 4.1): Muss der GoBD-Beleg nach Löschung der Personendaten **Summe, Positionen, Zeitpunkt, Zahlart und Bestellnummer** zwingend behalten (so modelliert), oder werden weitere Angaben verlangt — und ist die Brutto-Führung mit `tax_cents` je Position ausreichend?
- **S2** (C B13): Darf eine als **Test** markierte Bestellung an die TSE, oder muss sie fiskalisch außen vor bleiben?
- **S3** (C B4): Sind die **Freitextfelder des Tresen-Abschlusses** (`comment`, `discrepancy_reason`) fiskalisch aufbewahrungspflichtig — und dürfen/sollen sie personenbezugsfrei gehalten werden?
