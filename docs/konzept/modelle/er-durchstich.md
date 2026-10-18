# K5 · Datenmodell (ER) für den Piloten-Durchstich

- **Status:** **abgenommen (2026-10-06, Kreuzverhör Runde 57, Sirat)** — mit **vier ausdrücklichen Vorbehalten**, die AP-017 **nicht** blockieren: S1 (brutto + `tax_cents`, Steuerberaterin), Q2 (`collected_*` statt `payments`/TSE, Steuerberaterin), A1–A6 (Löschfristen/Einwilligung, Anwalt), A4 (Gesundheitsdaten im Notizfeld, Anwalt). **Nachtrag AP-019 (2026-10-06, Code-Realisierung):** Bestellnummern-Zähler als eigene Tabelle `order_counters (tenant_id PK, next_order_number)` (fortlaufend je Tenant, DB 1.2); `orders.idempotency_key` mit `unique (tenant_id, idempotency_key)` (Idempotenz „erster gewinnt", Unique + SAVEPOINT); neu an `tenants`: `require_name_takeaway` und `business_day_cutoff`; `orders.acknowledged` vorerst als **Ja/Nein** umgesetzt — der 3-Wert-Befund aus Runde 58 bleibt offen (→ K5/K6). **Nachtrag AP-020 (2026-10-06, Code-Realisierung):** `opening_hours.weekday` **0 = Sonntag … 6 = Samstag** (JS-Konvention; im Konzept war nur „0–6" festgelegt); Zonen-Matchregel **„genauere gewinnt"** (Ortsteil-Treffer schlägt PLZ-only; ≥ 2 Zonen gleicher Spezifität → mehrdeutig → Übergabe), Unique-Index auf **normalisierter** Form `(tenant_id, replace(postal_code,' ',''), lower(trim(coalesce(district,''))))`; Öffnungsfenster `[open, close)`, `close < open` = über Mitternacht am **Beginntag**; `closures` als Union — Ganztags-Arten (`ruhetag`/`urlaub`/`feiertag`) ohne Zeiten, `sonderzeit` mit Pflichtzeiten (DB-CHECK); `orders.delivery_zone_id`/`delivery_fee_cents` **nullable** (Q22-Pfad); Lieferadresse in `order_customer_details.delivery_street`/`_house_number`/`_postal_code`/`_city_district`/`_floor` (Klasse a); PLZ-Format **nicht fest verdrahtet** (Sirat: zunächst Deutschland). **Nachtrag AP-021 (2026-10-07, Code-Realisierung, Migration `0004`):** `menu_options` (Extras ohne Preis: `id`, `tenant_id`, `item_id`, `name`, `sort_order` NOT NULL DEFAULT 0, `archived_at`) und `menu_option_variant_prices` führen **zusätzlich `item_id`** mit und haben **dreispaltige** FKs `(tenant_id, item_id, option_id)` bzw. `(tenant_id, item_id, variant_id)` auf `menu_options`/`menu_item_variants` — so können Extra und Variante nur zum **selben Artikel** gehören; `surcharge_cents` ≥ 0 (CHECK), `unique (tenant_id, option_id, variant_id)`, RLS ENABLE+FORCE+Policy, `fluvo_app` nur SELECT; dafür in `0004` **unique `(tenant_id, item_id, id)` auf `menu_item_variants`** nachgezogen (Lücke aus AP-018). `order_items.options_snapshot` trägt nur `{ name, surcharge_cents }` (ohne `id`/`sort_order`), **deterministisch sortiert** nach `sort_order`, Name (UTF-16-Code-Unit), `id`. Neue typisierte Ablehnung **`price_missing`** (Extra gefunden, aber kein Aufpreissatz für die gewählte Größe — kein stilles 0 €); `not_found` (unbekannt/fremd/artikelfremd/archiviert) **gewinnt vor** `price_missing`. Aufpreis erbt den Steuersatz des Artikels (Bauannahme, Steuerberaterin-Frage → S1/Q2). Pflegebefehl für Extras, Mengen je Extra, Pflicht-/Auswahlgruppen und Optionen im Karten-Leseweg (Q37) nicht in dieser Scheibe. **Nachtrag AP-022 (2026-10-08, Code-Realisierung, Migration `0005`, ADR [0021](../../decisions/0021-veraenderlicher-bestellkopf-spaltengrant.md)):** `orders` ist der **veränderliche Ist-Zustand-Kopf** — die Laufzeitrolle `fluvo_app` darf ihn nur über die **freigegebene Spaltenliste** ändern (zunächst `GRANT UPDATE (status)`; spätere Scheiben erweitern einzeln, nie pauschal), Belegspalten (`order_number`, Summen, `business_date`, eingefrorene Positionen …) bleiben für die Laufzeitrolle unveränderlich (Beleg-Test); der Statusübergang läuft **nicht** über einen DB-Trigger, sondern über die Übergangstabelle im Kern (K3). `order_customer_details.end_reason_note` (Klasse a, ≤ 200, `GRANT UPDATE (end_reason_note)`, Upsert) ist **realisiert** — eigener Grund-Freitext bei `sonstiges`, nie im Ereignis. Tabelle **`business_day_closings`** ist **realisiert** (RLS ENABLE+FORCE+Policy, `fluvo_app` nur SELECT; AP-022 **liest** sie nur für die Storno-Grenze, Schreiben kommt mit AP-024). FK `order_events (tenant_id, order_id) → orders (tenant_id, id)` angelegt (Q42), **NOT VALID**, weil `FORCE ROW LEVEL SECURITY` den Validierungs-Scan über den Bestand blockiert (neue Zeilen voll geprüft). `tenant_end_reasons` (K3-T20/T21) ist **noch nicht gebaut** — Vorsorge im Schema: der Grund-Code kennt zusätzlich `tenant_end_reason:<uuid>`, die Befehle nehmen heute nur die Basis-Gründe. „Zahlung erfasst" ist **nicht persistiert** (nur Funktionsparameter `payment_recorded`; kein `paid_at`, kein `order.paid` — Q2/Q3 unberührt). **Nachtrag AP-023 (2026-10-08, Code-Realisierung, Migration `0006_lucky_spiral`, ADR [0022](../../decisions/0022-bestellung-aendern-fassungen-spaltengrant.md)):** Neue **append-only** Tabelle **`order_revisions`** (Kopf-Stand je Fassung = ein Bon-Stand, `tenant_id`, `order_id`, `revision`, `order_type`, `subtotal_cents`, `delivery_fee_cents` nullable, `total_cents`, `delivery_zone_id` nullable, `created_by` reine Actor-/Rollen-ID, `created_at`; RLS ENABLE+FORCE+Policy, zusammengesetzter FK `(tenant_id, order_id) → orders`, Laufzeitrolle nur `SELECT, INSERT`; personenfrei — Klasse c, da bloße Projektion je Fassung, der eigentliche Beleg bleibt `order_items` + `order_events`, ADR 0022 Punkt 1). **`orders`-Kopf = materialisierte Projektion der gültigen Fassung** mit **erweiterter** spaltenbeschränkter `GRANT UPDATE`-Liste (`status, current_revision, order_type, subtotal_cents, total_cents, delivery_fee_cents, delivery_zone_id`; nie pauschal, echte Belegspalten bleiben unveränderlich — ADR 0022 Punkt 2). `order_customer_details`: `note` und die `delivery_*`-Felder sind jetzt **per Laufzeitrolle änderbar** (`GRANT UPDATE`, Klasse a, DSGVO-löschbar, kein Beleg — ADR 0022 Punkt 4), neben `end_reason_note` (0005). `order_items` bleibt `SELECT, INSERT` (jede Änderung **fügt** eine Fassung an). Payload `order.amended` = `from_revision`/`to_revision`/`from_total_cents`/`to_total_cents`; Payload `order.reprint_decision` = `decision` (`printed | driver_informed`)/`from_total_cents`/`to_total_cents` — beide personenfrei, nie Adresse/Notiz. **Nachträge Runde 62/63 (2026-10-06, Kreuzverhöre FA-15/FA-16) eingearbeitet:** neue Tabelle **`business_day_closings`** (Tagesabschluss durch den Inhaber, Klasse b, append-only, `unique (tenant_id, business_date)`); `orders.collected_late` (Markierung „nachgetragen nach Ausfall", Ereignis-Payload mit tatsächlicher/erfasster Zeit); **Gutschein-Zeile je Mitarbeiter** `cash_settlements.expected_voucher_cents`/`voucher_count` (Mitarbeiter-ID an der Einlösung bleibt `orders.collected_by`). **Nachträge Runde 59–61 (2026-10-06, Kreuzverhöre FA-12/FA-17/FA-18) eingearbeitet:** `menu_items.archived_at`/`menu_options.archived_at` (Entfernen = Archivieren, Runde 59); `delivery_zone_areas` (PLZ/Ortsteil-Liste, deterministische Zone-Zuordnung) und `zone_time_overrides` (Tagesüberschreibung der Zeitwerte ohne Rücksetz-Job, Runde 60); `opening_hours` über Mitternacht + Tagesgrenzen-Validierung (Runde 61). **Nachtrag Runde 58 (2026-10-06, Kreuzverhör FA-05) eingearbeitet** (KI-genannte/bestätigte Zeit an `orders`; Zeitraster-, Vorbestellungs-Hervorhebungs- und Tresen-Zahlart-Einstellungen je Restaurant; `order.acknowledged` trägt die gewählte Zeit; **Befund** zum Ja/Nein `acknowledged` vs. 3-Wert-Merkmal). Historie: Gegenlesen DB + Compliance 2026-09-23 eingearbeitet; Datenklassen entschieden (ADR 0016); Runde 54 (Options-/Varianten-Modell, keine geplanten Preise); Runde 55 (variantenlose Artikel → jeder Artikel mind. eine Variante/Standardvariante, `base_price_cents` entfällt); Durchgang mit Sirat (Runden 54–55); **Kreuzverhör Runde 57 (2026-10-06) eingearbeitet (Fassungen/`revision`, Geschäftstag + Tagesgrenze, `tenant_end_reasons`, Grund-Freitext, Name bei Mitnehmen nullable; Leitlinie „anpassbar je Restaurant", ADR [0019](../../decisions/0019-anpassbar-je-restaurant.md))** · **Paket:** AP-007 · **Skill:** `konzept-diagramme`
- **Zweck:** Zeigt die Tabellen, die der Durchstich **Anruf → Bestellung → Bon (+ Kassieren am Tresen)** braucht, mit ihren Beziehungen. Nur Schlüssel und tragende Felder stehen im Bild; jedes Feld mit Typ, Pflicht und Datenklasse steht im **Datenwörterbuch** ([../vertraege/datenwoerterbuch.md](../vertraege/datenwoerterbuch.md)).
- **Maßgeblich ist die Wort-Tabelle** unter dem Bild. Laufen Bild und Tabelle auseinander, ist das ein Befund.

> **Grenzen dieses Artefakts.** Konzipiert wird nur der Piloten-Durchstich. **Nicht Teil dieses Artefakts** (kommen später, unten als Liste): `drivers`, `driver_shifts`, `payments` (Teilzahlungen je Zahlart), `fiscal_transactions` (TSE), `domains`/Website. `orders.status` ist **kein Platzhalter mehr**: Die Bestellzustände sind in **K3** abgenommen ([zustand-bestellung.md](zustand-bestellung.md)) — `orders.status` trägt die **String-Literal-Union** `received \| delivered \| handed_over \| ended_unpaid \| cancelled` (aus dem Zod-Schema; **kein** DB-`ENUM`, Textspalte ggf. mit CHECK, per Migration erweiterbar — die FEST-Zustände werden später eingeschoben). `tenants.status` (Restaurant-Lebenszyklus) bleibt **Platzhalter → K9/FA-20**.
>
> **Leitlinie „anpassbar je Restaurant" ([ENTSCHIEDEN Sirat 2026-10-06], Runde 57, ADR [0019](../../decisions/0019-anpassbar-je-restaurant.md)):** fluvo ist eine anpassbare SaaS-Plattform. Was sich je Restaurant unterscheidet, ist eine **Einstellung je Restaurant mit Standardwert** (an `tenants` bzw. eigener Tabelle), nicht auf den Piloten fest verdrahtet. In diesem Kreuzverhör so umgesetzt: `tenants.business_day_cutoff` (Standard 04:00), `tenants.require_name_takeaway` (Standard aus) und die restaurant-eigenen Gründe in `tenant_end_reasons`. **Nachtrag Runde 58:** ebenso das **Zeitraster** (Schrittweite + Obergrenze getrennt für Lieferung/Abholung: `delivery_time_step_minutes`/`delivery_time_max_minutes` Standard 15/120, `pickup_time_step_minutes`/`pickup_time_max_minutes` Standard 10/60), die **Vorbestellungs-Hervorhebung** `preorder_highlight_minutes` (Standard 30) und die **Tresen-Zahlarten** `counter_payment_methods` (Standard nur `bar`). Alle **nur vom Inhaber** änderbar (ADR 0019; Rechte K9/FA-20).
>
> **Regeln, die im ganzen Modell gelten** ([FEST], Briefing §5.2, CLAUDE.md 6/7/8):
> - **Jede Tabelle trägt `tenant_id`** und hat Row-Level-Security (im Bild nur einmal erwähnt, sonst unlesbar). Bei der Übersetzung ist `tenant_id not null references tenants(id)` **und** die RLS-Policy je Tabelle in **derselben** Migration zu setzen — auch für alle Speisekarten-Tabellen (`menu_categories/items/options/variants/option_variant_prices`), wo `tenant_id` sonst nur per Konvention getragen wäre (DB 1.6).
> - **Zusammengesetzte Fremdschlüssel `(tenant_id, id)`** als Konvention: Jeder Verweis innerhalb eines Tenants (`menu_id`, `category_id`, `item_id`, `order_id`, `customer_id`, `delivery_zone_id`, `shift_id`, `collected_by`, `known_place_id`, `device_id` …) referenziert zusammengesetzt `(tenant_id, id)` auf ein zusammengesetztes Unique/PK der Elterntabelle, damit keine FK-Kette auf einen fremden Tenant zeigt und RLS nicht umgangen wird (Skill `fluvo-multi-tenant`, DB 1.1). Im Bild sind FKs der Lesbarkeit halber einspaltig gezeichnet; maßgeblich ist die zusammengesetzte Form.
> - **Je-Tenant-Eindeutigkeit statt globaler Serials:** `unique (tenant_id, order_number)` mit **je-Tenant-Zähler** (nie globaler Serial — verrät Fremdvolumen; DB 1.2) · `unique (tenant_id)` auf `menus` (DB 1.3) · `unique (tenant_id, idempotency_key)` auf `order_events` (partiell, wo gesetzt) und `voice_calls` (DB 2.2/3.1). **Ausnahme — tenant-agnostische Nachschlagschlüssel**, global eindeutig, weil sie *vor* gesetztem Tenant gelesen werden: `devices.token_hash`, `voice_calls.provider_call_id` und die Zuordnung `phone_numbers`/`voice_agents` (Anbieter-ID → Tenant). Diese Lookups leiten den Tenant ab und betreten dann `withTenant` — **kein `BYPASSRLS`** (DB 1.4/1.5).
> - **Geld immer als Ganzzahl in Cent** (Typname `Cents`). Rundung an **einer** Stelle im Kern, Währung EUR als Annahme (Single-Currency; DB 4.3).
> - **Zeitpunkte in UTC**, Anzeige in der Zeitzone des Restaurants. Diese Zeitzone steht als `tenants.timezone` (IANA, z. B. Europe/Berlin) und trägt jede Tagesgrenze, Öffnungsprüfung, Vorbestellung und den Tagesabschluss (DB 6.1).
> - **`order_events` und Kassendaten sind append-only** — nie `UPDATE`/`DELETE` (GoBD-Audit-Trail). Der Verarbeitungs-/Dispatch-Zustand des In-Process-Verteilers liegt deshalb in einer **eigenen** Tabelle `event_dispatch` (Outbox-Cursor); `order_events` bleibt reines INSERT/SELECT (DB 2.3). `order_events` trägt eine **Sequenz** `seq` je Bestellung, damit die Reihenfolge nie allein an `occurred_at` hängt (DB 2.1).
> - **Kein Audio, kein dauerhaftes Volltranskript**, keine Personendaten in Event-Nutzlasten. Freitextfelder (`note`, `order_customer_details.end_reason_note`, `driver_hint`, `cash_settlements.comment`/`discrepancy_reason`, `closures.note`) gelangen **nie** in `order_events`, Logs, Sentry, Fehlermeldungen, URLs oder an den Voice-Anbieter (DB C B4/B10, Runde 57). Der Beende-Grund steht im Ereignis nur als **Code** (Grund-Code oder `tenant_end_reason:<id>`).
> - **Drei Datenklassen** (ADR 0016, entschieden 2026-09-23): die zwei aus Briefing §5.2, um eine dritte (rein betriebliche) ergänzt, damit Stammdaten nicht fälschlich als Buchungsdaten gelten:
>   - **(a) DSGVO-löschbar** — Kundenstamm, Rufnummer, Adresse, Freitext.
>   - **(b) GoBD-pflichtig, 10 Jahre** — Bestellung, Positionen, Events, Kassenabschluss. **Enthält keinen Personenbezug, nur Verweise.**
>   - **(c) betrieblich** — Speisekarte, Zonen, Öffnungszeiten, Geräte. Kein Personenbezug eines Kunden, keine Buchung.
>   - **Löschung = ganze personenbezogene Zeile entfernen, der Beleg bleibt** (Briefing §5.2). Deshalb liegen die personenbezogenen Felder einer Bestellung in einer **eigenen** Tabelle (`order_customer_details`, Klasse a), getrennt von der Bestellung selbst (`orders`, Klasse b). Der Löschweg ist **Zeile löschen** (nicht in-place pseudonymisieren), damit NOT-NULL-Felder konsistent bleiben; `orders.customer_id`-Bezug entfällt mit `ON DELETE SET NULL` (DB 5.2, C-Antwort 2).
>
> **Entschieden (C B1, ADR 0016, 2026-09-23):** Die dritte Datenklasse **(c) betrieblich** ist **freigegeben** (Sirat, Runde 52) — dokumentierte Abweichung/Ergänzung zu Briefing §5.2 (zwei Klassen), siehe [ADR 0016](../../decisions/0016-drei-datenklassen.md). K5-Lesart (c) = Speisekarte/Zonen/Geräte/Tenant-Einstellungen, **ohne** Kundenbezug oder Buchung — nicht zu vermischen mit dem ADR-0007-Vorschlag „Kundenstamm/Lieferdaten/Fiskaldaten". Beschäftigtendaten (`users`, `staff_shifts`, `cash_settlements` je Mitarbeiter) sind **nicht** (c) und nicht der Kundenlöschung unterworfen. Die konkreten **Fristen** bleiben offen (Anwalt A1–A6).

## Diagramm 1 — Stammdaten (Restaurant, Speisekarte, Zonen, Kunden)

```mermaid
erDiagram
  TENANTS ||--o{ USERS : "hat Personal"
  TENANTS ||--o{ DEVICES : "hat Geraete"
  USERS ||--o{ AUTH_SESSIONS : "meldet sich an (AP-026)"
  DEVICES ||--o{ AUTH_SESSIONS : "Sitzung am Geraet"
  DEVICES ||--o{ AUTH_ATTEMPTS : "Fehlversuche/Sperre"
  TENANTS ||--o{ VOICE_AGENTS : "hat Anbieter-Zuordnung"
  TENANTS ||--|| MENUS : "hat eine Karte"
  MENUS ||--o{ MENU_CATEGORIES : "gliedert in"
  MENU_CATEGORIES ||--o{ MENU_ITEMS : "enthaelt"
  MENU_ITEMS ||--o{ MENU_OPTIONS : "hat Extras"
  MENU_ITEMS ||--|{ MENU_ITEM_VARIANTS : "hat mind. 1 Variante (ohne Groesse: Standardvariante)"
  MENU_OPTIONS ||--o{ MENU_OPTION_VARIANT_PRICES : "Aufpreis je Variante"
  MENU_ITEM_VARIANTS ||--o{ MENU_OPTION_VARIANT_PRICES : "Aufpreis je Extra"
  TENANTS ||--o{ DELIVERY_ZONES : "hat Zonen"
  DELIVERY_ZONES ||--o{ DELIVERY_ZONE_AREAS : "umfasst PLZ/Ortsteile"
  TENANTS ||--o{ ZONE_TIME_OVERRIDES : "Tagesueberschreibung Zeit"
  DELIVERY_ZONES |o--o{ ZONE_TIME_OVERRIDES : "ueberschreibt Zone (null=Abholwert)"
  TENANTS ||--o{ KNOWN_DELIVERY_PLACES : "kennt Orte"
  DELIVERY_ZONES ||--o{ KNOWN_DELIVERY_PLACES : "liegt in Zone"
  TENANTS ||--o{ OPENING_HOURS : "hat Zeitfenster"
  TENANTS ||--o{ CLOSURES : "hat Ruhetage"
  TENANTS ||--o{ ACCEPTANCE_STOPS : "hat Annahmestopps"
  TENANTS ||--o{ TENANT_END_REASONS : "hat eigene Gruende"
  TENANTS ||--o{ CUSTOMERS : "hat Stammkunden"
  CUSTOMERS ||--o{ CUSTOMER_ADDRESSES : "hat Adressen"
  KNOWN_DELIVERY_PLACES |o--o{ CUSTOMER_ADDRESSES : "statt Adresse"

  TENANTS {
    uuid id PK
    text name
    text timezone "IANA, z.B. Europe/Berlin"
    jsonb entitlements "Module, KI-Paket, Minuten, Overflow"
    text status "PLATZHALTER K9/FA-20 (Restaurant-Lebenszyklus)"
    text payment_options "nur_bar | bar_und_karte"
    int large_order_threshold "Artikelanzahl"
    int pickup_time_minutes "Abhol-Zeitwert (ca.-Zeit der KI)"
    time business_day_cutoff "Tagesgrenze, Standard 04:00"
    bool require_name_takeaway "Name bei Mitnehmen Pflicht, Standard false"
    int delivery_time_step_minutes "Raster-Schritt Lieferung, Std 15"
    int delivery_time_max_minutes "Raster-Obergrenze Lieferung, Std 120"
    int pickup_time_step_minutes "Raster-Schritt Abholung, Std 10"
    int pickup_time_max_minutes "Raster-Obergrenze Abholung, Std 60"
    int preorder_highlight_minutes "Vorbestellung hervorheben, Std 30"
    text counter_payment_methods "Tresen-Zahlarten, Std nur bar"
  }
  TENANT_END_REASONS {
    uuid id PK
    uuid tenant_id FK
    text applies_to "cancelled | ended_unpaid"
    text label "Anzeigetext"
    text base_code "null bei eigenem Grund"
    bool is_active "ausgeblendet = false"
  }
  USERS {
    uuid id PK
    uuid tenant_id FK
    text role "owner | annahme (K9)"
    text name
    text email "Inhaber, E-Mail-Link"
    text pin_hash "Annahme"
  }
  DEVICES {
    uuid id PK
    uuid tenant_id FK
    text kind "annahme_tablet | printer | owner_phone"
    text token_hash "SHA-256, GLOBAL-UNIQUE, nie geloggt"
    text label "Anzeigename"
    timestamptz last_seen_at "fuer Offline-Erkennung"
    timestamptz revoked_at "Geraet gesperrt, null=aktiv"
  }
  AUTH_SESSIONS {
    uuid id PK
    uuid tenant_id FK
    uuid user_id FK
    uuid device_id FK
    text token_hash "GLOBAL-UNIQUE, nie geloggt (Cookie)"
    timestamptz expires_at "+24h Deckel"
    timestamptz ended_at "null=aktiv"
    text end_reason "replaced | signed_out | expired"
  }
  AUTH_ATTEMPTS {
    uuid id PK
    uuid tenant_id FK
    uuid device_id FK
    uuid user_id FK "null=geraeteweiter Zaehler"
    int failed_count
    timestamptz locked_until "Sperre bis, null=frei"
  }
  VOICE_AGENTS {
    uuid id PK
    uuid tenant_id FK
    text provider_agent_id "GLOBAL-UNIQUE Lookup"
    text phone_number "E.164, GLOBAL-UNIQUE Lookup"
  }
  MENUS {
    uuid id PK
    uuid tenant_id FK
    int version "Cache-Invalidierung"
  }
  MENU_CATEGORIES {
    uuid id PK
    uuid tenant_id FK
    uuid menu_id FK
    text name
  }
  MENU_ITEMS {
    uuid id PK
    uuid tenant_id FK
    uuid category_id FK
    text name
    text tax_rate
    text allergens "LMIV"
    bool available "momentan aus"
    timestamptz archived_at "entfernt=archiviert, null=aktiv"
  }
  MENU_OPTIONS {
    uuid id PK
    uuid tenant_id FK
    uuid item_id FK
    text name "z.B. extra Zwiebeln"
    timestamptz archived_at "entfernt=archiviert, null=aktiv"
  }
  MENU_ITEM_VARIANTS {
    uuid id PK
    uuid tenant_id FK
    uuid item_id FK
    text name "klein | gross"
    int price_cents "Preis in dieser Groesse"
  }
  MENU_OPTION_VARIANT_PRICES {
    uuid id PK
    uuid tenant_id FK
    uuid option_id FK
    uuid variant_id FK
    int surcharge_cents "Aufpreis je Extra je Variante"
  }
  DELIVERY_ZONES {
    uuid id PK
    uuid tenant_id FK
    text name "Ortsteil"
    int delivery_time_minutes "Dauerwert, Raster"
    int delivery_fee_cents
    int min_order_cents "Warenwert"
  }
  DELIVERY_ZONE_AREAS {
    uuid id PK
    uuid tenant_id FK
    uuid zone_id FK
    text postal_code "PLZ"
    text district "Ortsteil, nullable"
  }
  ZONE_TIME_OVERRIDES {
    uuid id PK
    uuid tenant_id FK
    uuid zone_id FK "null = Abhol-Zeitwert"
    date business_date "gilt nur fuer diesen Geschaeftstag"
    int override_minutes "Zeitwert fuer heute"
    uuid set_by FK
    timestamptz set_at
  }
  KNOWN_DELIVERY_PLACES {
    uuid id PK
    uuid tenant_id FK
    uuid zone_id FK
    text name "Firma Soundso"
    text driver_hint "Tor 2, beim Pfoertner"
  }
  OPENING_HOURS {
    uuid id PK
    uuid tenant_id FK
    int weekday "Beginntag"
    time open_time
    time close_time "< open_time = ueber Mitternacht"
  }
  CLOSURES {
    uuid id PK
    uuid tenant_id FK
    date date_from
    date date_to
    text kind "ruhetag | urlaub | feiertag | sonderzeit"
  }
  ACCEPTANCE_STOPS {
    uuid id PK
    uuid tenant_id FK
    text scope "no_delivery | everything"
    timestamptz set_at
    timestamptz ended_at
  }
  CUSTOMERS {
    uuid id PK
    uuid tenant_id FK
    text phone "Schluessel je Tenant"
    text name
    bool consent "Adresse merken"
    timestamptz last_order_at "fuer Loeschfrist"
  }
  CUSTOMER_ADDRESSES {
    uuid id PK
    uuid tenant_id FK
    uuid customer_id FK
    text street
    text house_number
    text postal_code
    text city_district "Ortsteil"
    text floor "Stockwerk, optional"
    uuid known_place_id FK "Ort statt Adresse"
  }
```

## Diagramm 2 — Bestellung, Bon, Anruf, Tresen-Abschluss

```mermaid
erDiagram
  TENANTS ||--o{ ORDERS : "hat Bestellungen"
  ORDERS ||--o| ORDER_CUSTOMER_DETAILS : "hat Kundendaten (0..1: Mitnehmen ohne Name/Daten = keine Zeile)"
  ORDERS ||--o{ ORDER_ITEMS : "hat Positionen (je Fassung)"
  ORDERS ||--o{ ORDER_REVISIONS : "hat Kopf-Stand je Fassung (AP-023)"
  ORDERS ||--o{ ORDER_EVENTS : "erzeugt Ereignisse"
  ORDER_EVENTS ||--|| EVENT_DISPATCH : "Verteil-Zustand (getrennt)"
  ORDERS ||--o{ PRINT_JOBS : "loest Bon aus"
  DEVICES ||--o{ PRINT_JOBS : "druckt auf Ziel-Drucker"
  ORDERS |o--o| VOICE_CALLS : "aus Anruf"
  DELIVERY_ZONES |o--o{ ORDERS : "Zone der Lieferung"
  USERS |o--o{ ORDERS : "kassiert von"
  STAFF_SHIFTS ||--o{ ORDERS : "kassiert in Schicht"
  STAFF_SHIFTS ||--o| CASH_SETTLEMENTS : "wird abgeschlossen"
  USERS ||--o{ STAFF_SHIFTS : "meldet sich an"
  TENANTS ||--o{ BUSINESS_DAY_CLOSINGS : "schliesst Geschaeftstag (Inhaber)"
  USERS ||--o{ BUSINESS_DAY_CLOSINGS : "schliesst (closed_by)"
  TENANTS ||--|| TENANT_HEALTH : "hat Gesundheits-Ampel"

  ORDERS {
    uuid id PK
    uuid tenant_id FK
    text order_number
    text order_type "delivery | pickup | takeaway"
    text status "K3: received | delivered | handed_over | ended_unpaid | cancelled"
    int current_revision "gueltige Positions-Fassung, ab 1"
    date business_date "Geschaeftstag, fix bei Anlage aus Faelligkeit"
    bool is_preorder
    timestamptz requested_time "Wunschzeit"
    bool is_test
    text channel "voice | manual"
    bool acknowledged "quittiert (Befund: 3-Wert? s.u.)"
    int quoted_minutes "von der KI genannte Zeit"
    int confirmed_minutes "bestaetigte/gewaehlte Zeit"
    uuid delivery_zone_id FK
    int subtotal_cents "Warenwert"
    int delivery_fee_cents
    int total_cents
    text payment_method "leer im Piloten (ADR 0008)"
    uuid driver_id "leer im Piloten (ADR 0008)"
    uuid collected_by FK "kassierende Person (Tresen)"
    uuid shift_id FK "Schicht des Kassierens (Abschluss)"
    timestamptz collected_at "Zeitpunkt des Kassierens (erfasst)"
    int collected_cash_cents
    int collected_voucher_cents
    bool collected_late "nachgetragen nach Ausfall"
  }
  ORDER_CUSTOMER_DETAILS {
    uuid order_id PK
    uuid tenant_id FK
    uuid customer_id FK "optional"
    text contact_name "nullable: Mitnehmen freiwillig"
    text contact_phone
    text note "Freitext, Kueche/Fahrer"
    text end_reason_note "eigener Grund-Freitext, <=200, redact"
    text delivery_street
    text delivery_house_number
    text delivery_postal_code
    text delivery_city_district
    text delivery_floor
    uuid known_place_id FK
  }
  ORDER_ITEMS {
    uuid id PK
    uuid tenant_id FK
    uuid order_id FK
    int revision "Fassung, ab 1; append-only"
    int position_no "Positionsnummer in der Fassung"
    text item_name_snapshot "eingefroren"
    text variant_name_snapshot "gewaehlte Groesse, eingefroren"
    int quantity
    int unit_price_cents "eingefroren, BRUTTO [VORSCHLAG]"
    text tax_rate "eingefroren"
    int tax_cents "enthaltene USt je Position [VORSCHLAG]"
    jsonb options_snapshot "Extras: name + surcharge_cents (je Variante aufgeloest), eingefroren"
    int line_total_cents
  }
  ORDER_REVISIONS {
    uuid id PK
    uuid tenant_id FK
    uuid order_id FK
    int revision "Fassung, ab 1; append-only"
    text order_type "Stand dieser Fassung"
    int subtotal_cents "Warenwert dieser Fassung"
    int delivery_fee_cents "null bei Abholung/Mitnehmen"
    int total_cents
    uuid delivery_zone_id "null ausser Lieferung"
    text created_by "reine Actor-/Rollen-ID, personenfrei"
    timestamptz created_at
  }
  ORDER_EVENTS {
    uuid id PK
    uuid tenant_id FK
    bigint seq "Sequenz je Bestellung (Ordnung)"
    uuid order_id FK "optional"
    text type "inkl. consent.recorded / consent.revoked"
    jsonb payload "OHNE Personendaten"
    text actor "reine ID: user:id | device:id | voice | system"
    text idempotency_key "unique je Tenant, wo gesetzt"
    timestamptz occurred_at
  }
  EVENT_DISPATCH {
    uuid event_id PK
    uuid tenant_id FK
    text status "pending | dispatched"
    timestamptz dispatched_at
  }
  VOICE_CALLS {
    uuid id PK
    uuid tenant_id FK
    text provider_call_id "GLOBAL-UNIQUE Lookup"
    int duration_seconds "Metering"
    text outcome "order_created | escalated | no_order"
    text idempotency_key "unique, je Anruf (13a)"
    uuid order_id FK "optional"
  }
  PRINT_JOBS {
    uuid id PK
    uuid tenant_id FK
    uuid order_id FK
    uuid device_id FK "Ziel-Drucker (CloudPRNT)"
    text bon_type "initial | changed | reprint"
    text copy_label "station | fahrer_kunde | single"
    text status "pending | printed | failed | unacked_print"
    text triggered_by "ack | timeout | manual"
  }
  TENANT_HEALTH {
    uuid tenant_id PK
    text status "Ampel: ok | degraded | down"
    timestamptz updated_at
  }
  STAFF_SHIFTS {
    uuid id PK
    uuid tenant_id FK
    uuid user_id FK
    uuid device_id FK
    timestamptz started_at
    timestamptz ended_at
    text status "open | closed"
  }
  CASH_SETTLEMENTS {
    uuid id PK
    uuid tenant_id FK
    uuid shift_id FK
    uuid user_id FK
    int expected_cash_cents "Soll Bargeld, Server-Summe"
    int expected_voucher_cents "Soll Gutschein-Summe (getrennt)"
    int voucher_count "Anzahl eingeloester Gutscheine"
    int reported_cash_cents "gemeldet, optional"
    text comment "Pflicht bei Abweichung"
    bool owner_confirmed
    bool closed_with_discrepancy
    text discrepancy_reason
  }
  BUSINESS_DAY_CLOSINGS {
    uuid id PK
    uuid tenant_id FK
    date business_date "Geschaeftstag, unique je Tenant"
    uuid closed_by FK "Inhaber"
    timestamptz closed_at "append-only"
  }
```

## Die Tabellen in Worten (maßgeblich)

Kurz und in Alltagssprache. `K` = Datenklasse (a/b/c, siehe oben). Details je Feld im Datenwörterbuch.

| Tabelle | Was sie in Alltagssprache ist | K | Herkunft (FA) |
|---|---|---|---|
| `tenants` | Ein Restaurant (Mandant). Trägt Name, gebuchte Module/Minuten (Entitlements), und die Betriebs-Stammdaten/Einstellungen, die es nur einmal gibt: Zahlungsmöglichkeiten bei Lieferung, Großbestellungs-Schwelle (Artikelanzahl), Abhol-Dauer, die **Tagesgrenze** `business_day_cutoff` (Standard **04:00**; alles davor zählt zum Vortag) und `require_name_takeaway` (Name bei Mitnehmen Pflicht ja/nein, Standard **aus**). **Runde 58** dazu: das **Zeitraster** getrennt für Lieferung/Abholung (`delivery_time_step_minutes`/`_max_minutes` Standard 15/120, `pickup_time_step_minutes`/`_max_minutes` Standard 10/60), die **Vorbestellungs-Hervorhebung** `preorder_highlight_minutes` (Standard 30) und die **Tresen-Zahlarten** `counter_payment_methods` (Standard nur `bar`; „Karte" erst nach Q2). Alle Einstellungen folgen der Leitlinie „anpassbar je Restaurant mit Standardwert" (Runde 57/58, ADR 0019) und werden **nur vom Inhaber** geändert (Rechte → K9/FA-20). | c | FA-20/21/22, FA-01, FA-05, FA-16, FA-17 |
| `tenant_end_reasons` | Die **restaurant-eigenen** Beende-Gründe eines Restaurants (`applies_to` = `cancelled` \| `ended_unpaid`): Jedes Restaurant kann **eigene Gründe ergänzen** und **Grundgründe ausblenden** (`is_active=false`), aber nie löschen. Die feste **Grundliste** (K3, Runde 56) ist im Schema eine Literal-Union und gilt für jedes Restaurant; `base_code` ist bei eigenen Gründen null, bei einem ausgeblendeten Grundgrund trägt die Zeile dessen `base_code`. Im Ereignis steht nur ein **Code** (Grund-Code oder Verweis `tenant_end_reason:<id>`), nie Freitext; übergreifende Auswertung zählt eigene Gründe als „sonstiges (restaurant-eigen)". Alte Ereignisse bleiben lesbar, auch wenn ein Grund später ausgeblendet wird. | c | FA-11, FA-15/16, K3 (Runde 57) |
| `users` | Die Menschen, die im Restaurant arbeiten: Inhaber (meldet sich per E-Mail-Link an) und Annahme-Personal (meldet sich per PIN am registrierten Gerät an). **Beschäftigtendaten** — wird **deaktiviert** (`active=false`), nicht kundengelöscht; ein Klasse-(a)-Löschjob darf `users` nicht erfassen, er läuft tabellen-/regelscharf (C B2). Eigene arbeitsrechtliche Frist → Anwalt A5. | a | FA-19, FA-20, K9 |
| `devices` | Die angemeldeten Geräte des Restaurants: Annahme-Tablet, Drucker, registriertes Inhaber-Handy. `last_seen_at` erlaubt dem Server zu merken, wenn das Annahme-Gerät offline ist (dann pausiert die KI, ADR 0013). | c | FA-14, FA-16, FA-19, FA-20 |
| `menus` | Die eine Speisekarte des Restaurants (genau eine Wahrheit). Trägt eine Versionsnummer, damit KI-Prompt und Offline-Cache wissen, ob sie neu laden müssen. | c | FA-12, [FEST 3/9] |
| `menu_categories` | Die Rubriken der Karte (z. B. „Pizza", „Getränke"). | c | FA-12 |
| `menu_items` | Ein Gericht auf der Karte: Name, Steuersatz, Allergene, ob es gerade verfügbar ist („momentan aus"). **Trägt selbst keinen Preis mehr** — der Preis hängt **immer** an einer Variante (`menu_item_variants.price_cents`); `base_price_cents` ist **entfernt**, weil es sonst eine zweite Preis-Wahrheit neben der Variante wäre ([FEST 9] „eine Speisekarte"; [ENTSCHIEDEN Sirat 2026-09-23], Runde 55). Ohne Preis wird nichts angelegt — der Preis kommt jetzt von der (Standard-)Variante. **Kein „gültig ab"-Feld** — Preisänderungen gelten ab dem Speichern (Runde 54). **Runde 59:** `archived_at` — „Entfernen" heißt **archivieren** (null = aktiv): Größen/Preise/Aufpreise bleiben, aber Karten-Abfragen für KI/Website/Annahme filtern `archived_at is not null` heraus; **Wiederherstellen** (null setzen) nur durch den Inhaber; endgültig gelöscht wird nichts. Archivieren/Wiederherstellen als Ereignis. | c | FA-12 |
| `menu_options` | Extras zu einem Gericht („extra Zwiebeln"). **Trägt selbst keinen Preis** — der Aufpreis hängt von der Größe/Variante ab und steht je Paar (Extra × Variante) in `menu_option_variant_prices` ([ENTSCHIEDEN Sirat 2026-09-23], Runde 54/55). **Runde 59:** `archived_at` wie bei `menu_items` (entfernen = archivieren, Wiederherstellen nur Inhaber). | c | FA-12, FA-01 (Runde 51) |
| `menu_item_variants` | Größen/Varianten eines Gerichts (z. B. „klein"/„groß") mit **eigenem Preis je Größe** (`price_cents`). **Jeder Artikel hat mindestens eine Variante**; ein Artikel **ohne Größe** (z. B. Getränk, Salat) bekommt **genau eine Standardvariante** — eine einheitliche Regel ohne Sonderfall ([ENTSCHIEDEN Sirat 2026-09-23], Runde 55). Der Artikelpreis kommt **immer** aus der gewählten (bzw. der Standard-)Variante. **Invariante:** mind. eine Variante je aktivem Artikel, im Kern beim Speichern durchgesetzt (`createMenuItem`/Update legt bei fehlender Größe automatisch die Standardvariante an; siehe DB-Invariante unten). | c | FA-12 (Runde 54/55) |
| `menu_option_variant_prices` | Der **Aufpreis eines Extras je Variante** (Beispiel: extra Zwiebel kostet auf der kleinen Pizza anders als auf der großen). Ein Satz je Paar (`option_id`, `variant_id`) mit `surcharge_cents` (Ganzzahl). **Kein Faktor, keine Staffel** — ein direkter Wert je Paar ([ENTSCHIEDEN Sirat 2026-09-23], Runde 54). Weil jeder Artikel mindestens eine Variante hat, hängt der Extra-Aufpreis **immer** an einer Variante — auch bei variantenlosen Artikeln (dort an der Standardvariante), ohne Sonderfall. Der **Server** rechnet damit; `createOrder` friert den zutreffenden Aufpreis in `order_items.options_snapshot` ein. | c | FA-12 (Runde 54/55), FA-01 |
| `delivery_zones` | Die Lieferzonen (als Ortsteile beschrieben). Jede Zone trägt drei **Dauerwerte**: Lieferzeit, Liefergebühr, Mindestbestellwert (auf den Warenwert). Das Modell nutzt **bewusst kein** PostGIS-Polygon: Zuordnung Adresse→Zone **deterministisch** über die PLZ-/Ortsteil-Liste `delivery_zone_areas` (Runde 60), Geocoder (Q6) nur Existenzprüfung/Ortsteil-Ergänzung — begründete Abweichung von der generischen „ST_Contains/GiST"-Regel, konsistent mit FA-17 B18 (Sirats Entscheidung „nicht als gezeichnete Fläche"), kein Versäumnis (DB 8.1). | c | FA-17 |
| `delivery_zone_areas` | **Neu (Runde 60).** Die **PLZ und/oder Ortsteil-Namen**, aus denen eine Zone besteht — ein Satz je PLZ/Ortsteil. Der Server bestimmt damit **deterministisch** die Zone einer strukturierten Adresse (PLZ + Ortsteil). `district` ist nullable (Zone nur über PLZ definierbar). **Eindeutigkeit so, dass eine PLZ/Ortsteil-Kombination nicht zwei Zonen desselben Tenants gehört** (`unique (tenant_id, postal_code, district)`, NULL-sichere Behandlung); ein echter Mehrfachtreffer wird explizit als „mehrdeutig" behandelt → KI übergibt, Annahme wählt (FA-03/FA-05). | c | FA-17 |
| `zone_time_overrides` | **Neu (Runde 60).** Eine **Tagesüberschreibung** der Zeitwerte, **getrennt vom Dauerwert**: ein Satz je (`zone_id`, `business_date`) überschreibt die **Zonen-Lieferzeit** nur für diesen Geschäftstag; `zone_id = null` überschreibt den **Abhol-Zeitwert** des Restaurants. Gesetzt von der **Annahme** (nur heute). Beim Lesen wird auf `business_date` gefiltert — gibt es keinen Satz für den heutigen Geschäftstag, gilt der Dauerwert. **Kein Rücksetz-Job nötig:** die Überschreibung gilt nur für ihren Geschäftstag, der automatische „Rücksprung" zur Tagesgrenze ist bloß das Fehlen eines Satzes für den neuen `business_date`. Die **Inhaber**-Änderung ändert dagegen den Dauerwert in `delivery_zones`/`tenants.pickup_time_minutes`. | c | FA-17 |
| `known_delivery_places` | Orte, die Anrufer nennen statt einer Straße („Firma Soundso", „am See wie immer"). Trägt Name, Zone und einen Fahrer-Hinweis. **Kann Personenbezug tragen** (Firmenname, Fahrer-Hinweis) — hat aber **keinen** Rufnummern-Bezug, deshalb müssen Auskunft/Löschung diese Tabelle über Namens-/Freitextsuche ausdrücklich erfassen (C B8). `driver_hint` gelangt nie in Events/Logs/URLs/an den Voice-Anbieter (C B10). Löschfrist/-schlüssel offen → Frage A3 (C B9). | a | FA-24 |
| `opening_hours` | Die Öffnungszeiten je Wochentag — mit **mehreren Zeitfenstern** je Tag (Mittagspause). **Runde 61:** ein Fenster darf **über Mitternacht** gehen (`close_time < open_time`, oder Merkmal `ends_next_day`) und gehört zum **Beginntag** (`weekday`); Ruhetag/Urlaub/Feiertag wirken auf den Beginntag. **Validierung:** die Tagesgrenze `tenants.business_day_cutoff` darf **nicht in ein Fenster** fallen. Die feste Wochenregel ändert nur der Inhaber; datierte Ausnahmen stehen in `closures` (auch durch die Annahme). | c | FA-18 |
| `closures` | Ruhetage, Urlaub, Feiertage und abweichende Einzeltage. | c | FA-18 |
| `acceptance_stops` | Ein von Hand gesetzter Annahmestopp: „keine Lieferung mehr" oder „gar nichts mehr". Endet von Hand, spätestens am Ladenschluss. | c | FA-23 |
| `customers` | Ein Stammkunde eines Restaurants — nur wenn er zugestimmt hat, dass die Adresse gemerkt wird. Schlüssel ist die **E.164-normalisierte** Rufnummer je Restaurant (sonst matchen „030…"/„+49 30…" nicht; C B7, Briefing §6). `last_order_at` steuert die Löschfrist. Der Einwilligungs-Nachweis (auch „Nein" und Widerruf) liegt append-only in `order_events` (siehe unten), nicht nur als Ist-Zustand `consent`. | a | FA-01 (Weg B), FA-02 |
| `customer_addresses` | Die gemerkte(n) Adresse(n) eines Stammkunden, strukturiert (Straße, Hausnummer, PLZ, Ortsteil, Stockwerk) — oder statt einer Adresse ein bekannter Lieferort. | a | FA-01, FA-24 |
| `orders` | Eine Bestellung — **ohne** die personenbezogenen Felder. Trägt Bestellart, Zustand (K3-Literal-Union, **kein** Platzhalter mehr), Vorbestellung ja/nein, Zone, die vom Server gerechneten Summen und die Tresen-Barerfassung. **`current_revision`** zeigt auf die gültige Positions-Fassung (ab 1); **`business_date`** ist der Geschäftstag, bei Anlage fest aus der Fälligkeit gesetzt (Sofort: Anlagezeitpunkt; Vorbestellung: Wunschzeit) in `tenants.timezone` mit der Tagesgrenze `tenants.business_day_cutoff`. Kopfdaten (Bestellart, Summen, Liefergebühr, Status) sind **änderbar**; jede Änderung steht als Ereignis mit alter/neuer Summe (von/nach) im Protokoll. `shift_id` und `collected_at` binden das Kassieren an die Schicht, damit der Abschluss je Mitarbeiter ohne Zeitfenster-Join sauber summiert (DB 7.2). Bestellnummer ist je Restaurant eindeutig und wird per Je-Tenant-Zähler vergeben (DB 1.2). Felder für Fahrer und Zahlart sind da, bleiben im Piloten leer (ADR 0008). **Runde 58:** `quoted_minutes` (die **von der KI genannte** ca.-Zeit, FA-01) und `confirmed_minutes` (die **bestätigte/gewählte** Zeit bei der Quittierung bzw. beim Anlegen von Hand, FA-05/FA-06) als eigene Felder; bei Vorbestellungen trägt `requested_time` den konkreten Zeitpunkt, `confirmed_minutes` bleibt dann leer. **Runde 62:** `collected_late` (Ja/Nein) markiert eine Tresen-Bestellung, die während eines Internetausfalls übergeben und erst **nach** dem Ausfall **bewusst nachgetragen** wurde (FA-15 4d); die **tatsächliche** und die **erfasste** Zeit stehen im `order.handed_over`-Payload — ob zusätzlich eine eigene Spalte (z. B. `collected_effective_at`) nötig ist, klärt K6. | b | FA-01, FA-05, FA-06, FA-11, FA-15, FA-16 |
| `order_customer_details` | Die personenbezogenen Felder **einer** Bestellung: Name, Rufnummer, Lieferadresse, Notiz und der **eigene Grund-Freitext** (`end_reason_note`). **Getrennt von `orders`**, damit die Löschung (ganze Zeile) genau hier greift und der Beleg bleibt. Die Beziehung ist **1:0..1**: Bei **Mitnehmen ohne Name und ohne andere Angaben** entsteht **keine** Zeile (Runde 57). `contact_name` ist deshalb **nullable** (Pflicht bei Telefon/KI, Lieferung, Abholung; bei Mitnehmen freiwillig, Einstellung `tenants.require_name_takeaway`). `contact_phone` kann **ohne** `customers`-Zeile existieren (Kunde sagte „Nein") — Auskunft/Löschung per Rufnummer müssen diese Tabelle direkt erfassen (C B8). `note` und `end_reason_note` gelangen nie in Events/Logs/Sentry/URLs/an den Voice-Anbieter, nur auf Bon bzw. ins Inhaber-Log-Detail; die KI erfragt keine Gesundheitsdaten (C B10, → K4). | a | FA-01, FA-05 (Runde 51), FA-11/15 (Runde 57) |
| `order_items` | Die Positionen einer Bestellung **je Fassung** (`revision`, ab 1; `position_no` in der Fassung), mit **eingefrorenem** Artikeltext, **gewählter Größe/Variante** (`variant_name_snapshot`), Einzelpreis, Steuersatz und gewählten Extras. **Append-only (Runde 57):** eine Änderung (`order.amended`) legt eine **neue Fassung** an — bestehende Zeilen werden **nie** überschrieben/gelöscht; Bon, Summe und Abschluss nutzen `orders.current_revision`. Eindeutigkeit `unique (tenant_id, order_id, revision, position_no)`. Die Änderungsfunktion baut AP-023; das Modell sieht sie jetzt vor. Der Einzelpreis ist **immer** der Preis der gewählten Variante (bei variantenlosen Artikeln der Standardvariante — kein `base_price_cents` mehr). Preis ist **brutto** (Gastro-üblich) und je Position wird der enthaltene Steuerbetrag (`tax_cents`) mitgeführt, damit die USt-Aufteilung je Satz für Beleg/GoBD/DSFinV-K nachrechenbar ist — als **[VORSCHLAG]**, Brutto/Netto-Festlegung ist eine Steuerberaterin-Frage (DB 4.1, S1). `options_snapshot` folgt einem festen Schema (`name`, `surcharge_cents` — der je gewählter Variante aufgelöste Aufpreis aus `menu_option_variant_prices`), damit `line_total = (unit_price + Σ surcharge) × quantity` prüfbar bleibt (DB 4.2). Hängen nie an der aktuellen Karte. | b | FA-01, §5.2 |
| `order_revisions` | **Neu (AP-023, ADR 0022 Punkt 7).** Der **Kopf-Stand je Fassung** einer Bestellung — eine append-only Zeile je Fassung (= ein Bon-Stand): Bestellart, Warenwert, Liefergebühr, Gesamtsumme, Zone und wer sie anlegte (`created_by`, reine ID). Erlaubt die Rekonstruktion der gültigen Fassung **ohne** Ereignis-Replay; der eigentliche Beleg bleibt `order_items` + `order_events` (Punkt 1), deshalb hier **Projektion je Fassung**, personenfrei (keine Adresse/Notiz). Append-only: `fluvo_app` nur `SELECT, INSERT`; zusammengesetzter FK `(tenant_id, order_id) → orders`, `unique (tenant_id, order_id, revision)`. | c | FA-11, K3 (Runde 57) |
| `order_events` | Das unveränderliche Ereignisprotokoll: angelegt, quittiert, geändert, storniert (mit Grund), kassiert, abgeschlossen sowie der **Einwilligungs-Nachweis** (`consent.recorded`/`consent.revoked`, siehe unten). Trägt eine Sequenz `seq` je Bestellung (deterministische Ordnung), einen je Tenant eindeutigen `idempotency_key` (wo gesetzt) und `actor` als reine ID. **Append-only, ohne Personendaten** — der GoBD-Audit-Trail und das Inhaber-Log. Der Verteil-/Dispatch-Zustand liegt getrennt in `event_dispatch`. | b | alle FA, [FEST 7] |
| `event_dispatch` | Der Verarbeitungs-Zustand des In-Process-Verteilers je Event (pending/dispatched). **Getrennt** von `order_events`, weil `fluvo_app` dort nur INSERT/SELECT darf und die Outbox einen Cursor braucht (DB 2.3). | c | K6, [FEST 7] |
| `voice_agents` | Zuordnung Voice-Anbieter-ID / Rufnummer → Restaurant. Der eingehende Voice-Webhook löst darüber den Tenant auf, **bevor** ein `voice_calls`-Satz existiert. Lookup-Schlüssel sind **global eindeutig** und werden tenant-agnostisch gelesen (kein `BYPASSRLS`, DB 1.5). | c | FA-01, `fluvo-multi-tenant` |
| `tenant_health` | Ein Aggregat je Restaurant für die Betreiber-Übersicht (Ampel/Metrik), **ohne** Bestellungen, Kundendaten oder Bestellnummern. Skizze — die Betreiber-Rolle sieht nur diese Projektion, keine Rows aus `orders`/`order_customer_details`/`order_items`/`voice_calls` (C B11, → K9/Q16). | c | FA-22, Briefing §6/§8 |
| `voice_calls` | Was von einem KI-Anruf bleibt: Dauer in Sekunden (fürs Minuten-Metering), Ausgang, ein **eindeutiger** Schlüssel je Anruf (Idempotenz, 13a), die **global eindeutige** `provider_call_id` (Webhook-Zuordnung vor gesetztem Tenant; nie in URLs/Logs). **Kein Audio, kein Transkript, keine Rufnummer.** Aufbewahrungsfrist der Metadaten offen → Frage A6 (C B12). | b | FA-01 (13a), §5.4 |
| `print_jobs` | Ein Bon-Druckauftrag: welche Art (Erst-/geänderter/Nachdruck), welches Exemplar (Station / Fahrer-Kunde / einzeln), Status, wodurch ausgelöst (Quittierung / 2-Minuten-Notdruck / Nachdruck von Hand). Trägt den **Ziel-Drucker** `device_id`, damit das CloudPRNT-Polling je Drucker seine offenen Aufträge filtern kann (DB 7.1); Doppel-Aufträge (Quittierung + Timeout, doppelte Quittierung) sind über Eindeutigkeit/Idempotenz ausgeschlossen (DB 3.3). Ein Nachdruck eines Liefer-Bons nach der Löschung zeigt **ohne** Name/Adresse/Telefon (DB 5.3). | c | FA-06 |
| `staff_shifts` | Die Tresen-Schicht einer Person: Anmeldung am Gerät, offen/geschlossen. Grundlage dafür, dass jedes Kassieren einer Person zugeordnet ist. **Kein Wechselgeld-Start** (ADR 0012). Trägt über `user_id` **Beschäftigtendaten** (Arbeitszeit) — eigene Aufbewahrung, nicht der Kundenlöschung unterworfen (C B3, Frist → Anwalt A5). | c | FA-19 |
| `cash_settlements` | Der Abschluss **je Mitarbeiter** am Tresen (FA-16 Schritt a): der vom Server gerechnete **Bargeld-Soll** (`expected_cash_cents`, Summe des bar Kassierten), daneben die **Gutschein-Zeile** `expected_voucher_cents`/`voucher_count` (Summe und Anzahl eingelöster Papier-Gutscheine dieser Person, **getrennt** vom Bargeld — Runde 62), der gemeldete Betrag mit Pflicht-Kommentar bei Abweichung, die Bestätigung des Inhabers. **Kein Wechselgeld** (ADR 0012). Append-only. `comment`/`discrepancy_reason` sind Belegfreitexte und dürfen **keinen Personenbezug** aufnehmen (C B4); über `user_id` Beschäftigtenbezug (C B3). | b | FA-16 |
| `business_day_closings` | **Neu (Runde 63).** Der **Tagesabschluss** (FA-16 Schritt b): ein Satz je Geschäftstag, geschrieben vom **Inhaber**, wenn keine an diesem `business_date` fällige Bestellung mehr in `received` steht **und** alle Mitarbeiter-Abschlüsse des Tages bestätigt sind. Trägt `business_date`, `closed_by` (Inhaber), `closed_at`. **`unique (tenant_id, business_date)`**, **append-only** (Klasse b) — danach ist der Tag zu (kein Storno aus Endzustand mehr, K3). Ein **vergessener** Tagesabschluss sperrt den Betrieb **nicht** (kein Satz = Tag offen, Hinweis an Annahme/Inhaber). *Lücke benannt:* Wie „alle Mitarbeiter-Abschlüsse **dieses Tages**" ermittelt werden (über `orders.business_date` der in der Schicht kassierten Bestellungen vs. Schicht-Zeitfenster), ist ein **Modelldetail → K6** (eine Schicht kann die Tagesgrenze überspannen). | b | FA-16 (Runde 63) |

## Verknüpfungen (Rückverfolgung)

- **`orders` ↔ K3 (abgenommen):** `orders.status` trägt die K3-Literal-Union `received \| delivered \| handed_over \| ended_unpaid \| cancelled` (kein DB-`ENUM`; „offen/terminal" als abgeleitete Mengen im Kern, nicht an Einzelwerte gebunden). Übergänge, benannte Enden und das Merkmal „quittiert" sind in K3 geklärt.
- **Kassieren ruht im Piloten ↔ ADR [0033](../../decisions/0033-fluvo-kassiert-vorerst-nicht.md) ([ENTSCHIEDEN Sirat 2026-10-18]):** fluvo kassiert vorerst **nirgends**. `handed_over` heißt jetzt **„übergeben/abgeholt"** (ohne Geld); die Kassen-/Schicht-/Abschluss-Beziehungen unten (`orders.collected_*`, `staff_shifts`, `cash_settlements`) werden im Piloten **nicht beschrieben** — Felder, Tabellen und Migrationen bleiben aber bestehen (append-only, [FEST 7]). `business_day_closings` bleibt aktiv, aber nur mit dem Tor „keine fällige Bestellung offen" (ohne die Bedingung „alle Mitarbeiter-Abschlüsse bestätigt"). Stilllegung der Routen: AP-040.
- **Zeiten ↔ FA-01/FA-05/FA-06/K3 (Runde 58):** `orders.quoted_minutes` = die **von der KI genannte** ca.-Zeit (Zone bzw. Abholdauer `tenants.pickup_time_minutes`); `orders.confirmed_minutes` = die **bestätigte/gewählte** Zeit (KI-Bestellung: beim Quittieren per Zeitknopf; Handannahme: beim Anlegen). Das Ereignis **`order.acknowledged` trägt die gewählte Zeit**; der **2-Minuten-Notdruck** (`order.printed_unacknowledged`) trägt die KI-Zeit. **Keine Personendaten** in diesen Feldern (Klasse b). Das **Zeitraster** (Auswahlwerte) kommt aus den `tenants`-Einstellungen; die konkrete Lieferzeit je Zone bleibt `delivery_zones.delivery_time_minutes`.
- **Befund „quittiert" 3-Wert vs. `orders.acknowledged` (Runde 58, nicht still gelöst):** K3 modelliert das Merkmal „quittiert" als **3-Wert** (unquittiert / quittiert / **unquittiert gedruckt**). `orders.acknowledged` ist hier aber ein **Ja/Nein** und bildet den dritten Wert nicht ab — dieser steckt bisher nur in `print_jobs` (`status=unacked_print`, `triggered_by=timeout`). **Vorschlag zur Klärung in K5/K6:** `acknowledged` (bool) durch eine Status-Literal-Union ersetzen (z. B. `ack_status: pending | acknowledged | printed_unacknowledged`), sonst bleibt der Order-Kopf gegenüber K3 unterbestimmt. Hier **benannt, nicht entschieden** — Entscheidung K5/K6 mit `architect`.
- **Fassungen ↔ FA-11/K3 (Runde 57; realisiert AP-023 2026-10-08):** `order.amended` schreibt eine **neue** `order_items`-Fassung (`revision+1`) **und** eine neue `order_revisions`-Zeile (Kopf-Stand je Fassung, ADR 0022 Punkt 7) und erhöht `orders.current_revision`; `order_items`/`order_revisions` sind **append-only** (GoBD-Lesart: keine Änderung/Löschung). Kopfänderungen (Bestellart, Summen) tragen von/nach im Event-Payload (`from_revision`/`to_revision`/`from_total_cents`/`to_total_cents`, personenfrei). **Gebaut in AP-023** als `amendOrder`; `createOrder` schreibt Fassung 1. Der `orders`-Kopf ist die materialisierte Projektion der gültigen Fassung (erweiterter spaltenbeschränkter `GRANT UPDATE`, ADR 0022 Punkt 2).
- **Geschäftstag ↔ FA-16/K3 (Runde 57):** `orders.business_date` wird bei der Anlage aus der Fälligkeit fest gesetzt und steuert Tagesabschluss, Sperre (nur fällige `received`), Auswertung. Tagesgrenze `tenants.business_day_cutoff` (Standard 04:00, Einstellung je Restaurant); Validierung: Grenze darf nicht in ein Öffnungsfenster (`opening_hours`) fallen. Spätere Änderung der Grenze verschiebt bestehende Bestellungen nicht. Ändert sich die Wunschzeit einer **offenen** Vorbestellung (`order.amended`), wird `business_date` per Änderungsereignis neu gesetzt — nur solange offen.
- **Gründe ↔ K3/`tenant_end_reasons` (Runde 57):** Die feste Grundliste (K3, Runde 56) ist eine Literal-Union und gilt für jedes Restaurant; eigene Gründe und ausgeblendete Grundgründe stehen in `tenant_end_reasons` (Klasse c). Das Ereignis trägt nur einen **Code** (Grund-Code oder `tenant_end_reason:<id>`), nie Freitext; der eigene Freitext steht getrennt in `order_customer_details.end_reason_note` (Klasse a, ≤ 200 Zeichen).
- **`order_events` ↔ K6:** Der Ereignis-Katalog (Namen, Nutzlasten) entsteht in K6. Vorläufige Namen aus den FA: `order.created`, `order.acknowledged`, `order.changed`, `order.cancelled`, `menu.updated`, `counter.shift_settled`, `delivery_place.upserted`, **`consent.recorded`, `consent.revoked`** (Einwilligungs-Nachweis, siehe unten).
- **Einwilligungs-Nachweis ↔ ADR 0007 §K5 / FA-01 T5 (C B5/B6):** Auch ein „Nein" und ein Widerruf werden festgehalten — **append-only** als `order_events`-Ereignis `consent.recorded` (mit **Fragetext-Version**, Antwort **Ja/Nein**, Bezug order/call, `occurred_at`, `actor` — **ohne Name/Rufnummer/Audio**) bzw. `consent.revoked`; Folge des Widerrufs: der Kundeneintrag wird gelöscht. `customers.consent` bleibt nur der Ist-Zustand.
- **`orders`/`order_customer_details` ↔ FA-01/FA-05:** `createOrder` schreibt beide in einer Transaktion und friert `order_items` ein.
- **`voice_calls.idempotency_key` ↔ FA-01 (13a):** ein **eindeutiger** Schlüssel je Anruf; ein Wiederholungsversuch erzeugt keine zweite Bestellung (K6).
- **`cash_settlements` ↔ FA-16/FA-19:** hängt an `staff_shifts`; **Bargeld-Soll** = Summe der `orders.collected_cash_cents` dieser Person in der Schicht — sauber über `orders.shift_id` (nicht per Zeitfenster-Join; DB 7.2). **Gutschein-Zeile (Runde 62):** `expected_voucher_cents` = Summe der `orders.collected_voucher_cents`, `voucher_count` = Anzahl der Bestellungen mit Gutschein-Anteil dieser Person/Schicht — **getrennt** vom Bargeld, nicht abgezogen. Die Mitarbeiter-ID an der Einlösung ist `orders.collected_by` (kein neues Feld).
- **`business_day_closings` ↔ FA-16/K3 (Runde 63):** Ein Satz je `(tenant_id, business_date)`, geschrieben vom Inhaber (Schritt b). Vorbedingung: keine an diesem `business_date` fällige Bestellung mehr in `received` **und** alle Mitarbeiter-Abschlüsse des Tages bestätigt. Ereignis `business_day.closed` (K6). Nach dem Satz lehnt der Kern Storno aus einem Endzustand für diesen Tag ab (K3). Kein Satz = Tag offen → Betrieb läuft weiter, nur Hinweis. **Lücke → K6:** Zuordnung „Mitarbeiter-Abschlüsse dieses Tages" (business_date der kassierten Bestellungen vs. Schicht-Zeitfenster) bei schichtübergreifender Tagesgrenze.
- **`orders.collected_late` ↔ FA-15/FA-14 (Runde 62):** markiert den **bewussten Nachtrag** einer Systembestellung nach einem Internetausfall; neu auf Papier angenommene Bestellungen werden **nicht** nachgetragen (FA-14) und erhalten keinen Satz. Das `order.handed_over`-Ereignis trägt tatsächliche + erfasste Zeit (personenfrei).
- **`event_dispatch` ↔ K6:** Der Verteil-/Verarbeitet-Zustand liegt außerhalb von `order_events`; der Verteiler markiert dort, `order_events` bleibt INSERT/SELECT (DB 2.3).
- **Hintergrund-Jobs ↔ K6 (DB 7.4):** Vorbestellungs-Fälligkeit und Löschfristen laufen als pg-boss-Jobs **ohne Session-Tenant** — der Job iteriert Tenant für Tenant mit `withTenant` (bzw. setzt `tenantId` aus dem Payload), **nie `BYPASSRLS`**. Als Regel in K6 verankern.
- **Archivieren ↔ FA-12 (Runde 59):** „Entfernen" setzt `menu_items.archived_at`/`menu_options.archived_at` (statt zu löschen). Alle Karten-Abfragen für KI-Prompt, Website und Annahme filtern `archived_at is null`; **Wiederherstellen** (null setzen) nur durch den Inhaber. Eingefrorene `order_items`-Texte bleiben unberührt. Ereignis `menu_item.archived`/`.restored` (K6).
- **Zone-Zuordnung ↔ FA-17 (Runde 60):** Die Zone einer strukturierten Adresse bestimmt der Kern **deterministisch** über `delivery_zone_areas` (PLZ + Ortsteil) — kein PostGIS, kein Geocoder für die Entscheidung. Eindeutigkeit verhindert Doppelzuordnung; echter Mehrfachtreffer/keine Zone → „mehrdeutig"/„außerhalb" → Übergabe (FA-03), Annahme wählt (FA-05). Geocoder (Q6) nur Existenzprüfung/Ortsteil-Ergänzung.
- **Tages- vs. Dauerwert der Zeit ↔ FA-17/FA-16 (Runde 60):** Der heute geltende Zeitwert = `zone_time_overrides.override_minutes` **where `business_date` = heutiger Geschäftstag**, sonst `delivery_zones.delivery_time_minutes` bzw. `tenants.pickup_time_minutes`. Annahme schreibt die Überschreibung, Inhaber ändert den Dauerwert. **Kein Rücksetz-Job** — der Rücksprung zur Tagesgrenze (`tenants.business_day_cutoff`) ist das Fehlen eines Satzes für den neuen Geschäftstag.
- **Fenster über Mitternacht ↔ FA-18 (Runde 61):** `opening_hours.close_time < open_time` bedeutet „über Mitternacht"; das Fenster gehört zum Beginntag `weekday`. Die Betriebs-/Vorbestellungsprüfung (FA-01/FA-05) und die Validierung „Tagesgrenze nicht in einem Fenster" (FA-20) müssen das berücksichtigen.
- **Mandantentrennung ↔ `fluvo-multi-tenant`:** `tenant_id` auf jeder Tabelle, RLS-Policy je Tabelle in derselben Migration, zusammengesetzte Fremdschlüssel `(tenant_id, …)`, Zwei-Tenant-Test je Route/Abfrage.
- **Betreiber-Sicht ↔ FA-22/K9 (C B11):** Das Aggregat `tenant_health` ist die einzige Betreiber-Quelle; die Betreiber-Rolle hat **keinen** Row-Zugriff auf `orders`/`order_customer_details`/`order_items`/`voice_calls` (→ K9, Q16).

## Nicht Teil dieses Artefakts (kommt später)

Als Verweise mitgedacht, aber **nicht** für den ersten Piloten modelliert:

- `drivers`, `driver_shifts` — Fahrer-Teil als eigene App nach dem Piloten (ADR 0008). Felder `orders.driver_id` und `orders.payment_method` sind schon da, bleiben leer.
- `payments` — allgemeine Teilzahlungen je Zahlart (Karte, online, Fahrer-Bargeld). Im Piloten wird die Tresen-Barzahlung als Felder an `orders` erfasst (`collected_*`); die generische Tabelle kommt mit Karte/Online/Fahrer (Q2, K6).
- `fiscal_transactions` — TSE-Signaturen, DSFinV-K (Q2/Q5/Q11, Steuerberaterin).
- `domains`/Website — Restaurant-Website als eigener Kanal (Briefing §3, später).

## Offene Fragen

> **Entschieden (Options-/Varianten-Modell, Sirat Runde 54, 2026-09-23):** Größen/Varianten je Artikel liegen in `menu_item_variants` (mit eigenem `price_cents`), und der Aufpreis je Extra je Variante liegt als **direkter Wert** in `menu_option_variant_prices` (`option_id`, `variant_id`, `surcharge_cents`) — **kein Faktor, keine Staffel** (Beispiel: extra Zwiebel auf der kleinen Pizza kostet anders als auf der großen). `menu_options` trägt keinen `surcharge_cents` mehr. `createOrder` friert die gewählte Variante und die je Variante aufgelösten Aufpreise in `order_items` ein. Damit ist die frühere offene Frage aus FA-12 Runde 51 geschlossen.
>
> **Entschieden (variantenlose Artikel, Sirat Runde 55, 2026-09-23):** Es gibt **beides** — Artikel mit Größen und Artikel mit nur einem Preis (z. B. Getränke, Salat), die trotzdem Extras mit Aufpreis haben können. Umsetzung ohne Sonderfall: **Jeder Artikel hat mindestens eine Variante**; ein Artikel **ohne Größe** bekommt **genau eine Standardvariante**. Der Extra-Aufpreis hängt damit **immer** an einer Variante (`menu_option_variant_prices`) — auch bei variantenlosen Artikeln (an der Standardvariante). Daraus folgt: **`menu_items.base_price_cents` entfällt** — der Preis kommt immer von der Variante, ein Grundpreis am Artikel wäre eine zweite Wahrheit (Regel 9 „eine Speisekarte"). **DB-Invariante:** mind. eine Variante je aktivem Artikel, **im Kern beim Speichern durchgesetzt** (`createMenuItem`/Update legt bei fehlender Größe automatisch die Standardvariante an; zusätzlich als CHECK/Trigger absicherbar). Die frühere Restfrage ist damit geschlossen. *Nicht Teil dieser Aufgabe:* die Anzeige der Standardvariante in der Oberfläche (ohne Größennamen) — Hinweis für K10.

> **Frage an den Anwalt (Q10 / A3, C B9): Löschfrist und Datenklasse `known_delivery_places` (FA-24).** Ein bekannter Lieferort kann Personenbezug tragen (Firmenname, Kundenbezeichnung, Fahrer-Hinweis mit Namen) und hat **keinen** Rufnummern-Bezug, an dem ein Löschjob ansetzen könnte. Hier vorläufig **(a)** eingeordnet. Welche Datenklasse und Löschfrist gelten — Stammdaten mit dokumentierter Aufbewahrung oder Nutzungszeitpunkt (`last_used_at`) ergänzen? (In Runde 51 nicht entschieden.)

> **Frage an den Anwalt (Q10 / A4, C B10): Aufbewahrung/Behandlung des Notizfeldes (`order_customer_details.note`).** Freitext an Küche/Fahrer, hier als Personendaten **(a)** an der Bestellung geführt; kann Namen Dritter oder Gesundheitsdaten (Art. 9) enthalten. Wird die Notiz mit dem übrigen Personenbezug nach Frist gelöscht — und genügt bei genannten Gesundheitsdaten die reine Weitergabe an die Küche, während die KI angewiesen ist, solche Angaben **nicht** aktiv zu erfragen (K4)?

> **Frage an den Anwalt (Q10 / A6, C B12): Aufbewahrung `voice_calls`-Metadaten.** Dauer, Ausgang und Schlüssel je Anruf sind für Metering/Abrechnung (b). Wie lange bleiben die personenfreien Anruf-Metadaten? Kein Audio, keine Rufnummer — aber die Frist ist nicht festgelegt (open-questions.md Q10 nennt `voice_calls` ausdrücklich).

> **Frage an den Anwalt (A5, C B3): Aufbewahrung von Beschäftigtendaten** (`users`, `staff_shifts`, `cash_settlements` je Mitarbeiter) — abgegrenzt von der Kundenlöschung (§ 26 BDSG).

> **Entschieden (geplante Preisänderung, Sirat Runde 54, 2026-09-23):** Im Piloten gibt es **keine** in der Zukunft geplanten Preise. Eine Preisänderung gilt **ab dem Speichern**; bereits aufgenommene Bestellungen frieren ihren Preis ohnehin ein. `menu_items.price_valid_from` **entfällt** (nicht mehr im Modell) — es trüge nur einen Stichtag, der ohne Zukunftspreise keine Wirkung hätte. Eine Preis-Historie/`menu_item_scheduled_prices` ist als **späterer Ausbau** vermerkt (nicht im Durchstich).

> **Frage an die Steuerberaterin (DB 4.1 / S1, ergänzend):** Ist der eingefrorene Positionspreis **brutto** (im Modell als [VORSCHLAG] so gesetzt) und genügt es, den enthaltenen Steuerbetrag je Position (`tax_cents`) zu speichern — oder verlangt DSFinV-K die Netto-Führung bzw. eine andere Aufteilung? **Bis zur Antwort wird mit brutto + `tax_cents` gebaut; vor dem ersten echten Einsatz muss die Antwort vorliegen, danach sind die Positionen unveränderlich.**

> **Frage an die Steuerberaterin (C B13 / S2):** Darf eine als Test markierte Bestellung (`orders.is_test`) an die TSE, oder muss sie fiskalisch außen vor bleiben? → Q2.

> **Entschieden (C B1):** Freigabe der dritten Datenklasse (c) — [ADR 0016](../../decisions/0016-drei-datenklassen.md), siehe Regelblock oben. Nur noch die konkreten Fristen (Anwalt A1–A6) sind offen.

> **Modellentscheidung (technisch, [STACK], nicht Produktwahrheit):** Tresen-Barzahlung im Piloten als Felder an `orders` (`collected_by`, `collected_cash_cents`, `collected_voucher_cents`) statt als generische `payments`-Tabelle. Grund: Teilzahlungen je Zahlart, Karte, online und Fahrer kommen erst später (ADR 0008). Ob das so bleibt oder früh auf eine `payments`-Tabelle umgestellt wird, klärt K6 zusammen mit Q2 (Steuerberaterin, DSFinV-K).
>
> **Stand 2026-10-12 (ADR [0023](../../decisions/0023-tresen-zahlung-und-tagesabschluss-append-only.md), AP-024):** Die Kassierung ist **umgesetzt als append-only Tabelle `order_collections`** (ein Fakt je Kassiervorgang: `method` bar/Gutschein, `cash_cents`/`voucher_cents`, `shift_id`, `collected_late`) **statt als `collected_*`-Spalten an `orders`** — Kassendaten brauchen einen append-only Ursprung ([FEST 7]), ein blankes `UPDATE collected_cash_cents` wäre mutable Kassendaten gewesen. Die `collected_*`-Felder im Diagramm oben bleiben als mögliche Kopf-Projektion mitgedacht, sind aber **nicht die Wahrheit**. Ebenso realisiert: `cash_settlements` (Abschluss je Schicht, Soll serverseitig) + getrennter `cash_settlement_confirmations`-Fakt (Zwei-Fakten-Variante), `staff_shifts`, `business_day_closings` (Schreiben). Kein Umbau dieses Artefakts — nur Nachtrag.
>
> **Stand AP-026 (ADR [0025](../../decisions/0025-http-grenze-sitzung-geraet-pin.md), 2026-10-13, Migration `0008_broad_weapon_omega`):** Die HTTP-Grenze mit Anmeldung ist gebaut. `users` ist realisiert **wie im Bild** (Klasse a/§ 26 BDSG: `display_name`, `role owner|annahme`, scrypt-`pin_hash`, `email` nullable für den späteren Inhaber-Link, `active`); `devices` **wie im Bild** (Klasse c: `kind annahme_tablet|owner_phone|printer`, `token_hash` SHA-256 global unique, `label`, `revoked_at`, `last_seen_at`). **Neu** sind zwei schmale Tabellen: **`auth_sessions`** (die aktive Anmeldung am Gerät — `token_hash` des HttpOnly-Cookies global unique, `expires_at` = +24 h absoluter Deckel, `ended_at`/`end_reason` `replaced|signed_out|expired`, höchstens **eine aktive Sitzung je Gerät** als partieller Unique; Klasse a/Beschäftigtenbezug über `user_id`, kurze Frist → Q10) und **`auth_attempts`** (Fehlversuch-/Sperrzähler je (Tenant, Gerät) **und** je (Tenant, Person), `locked_until`; Zweck: Sperre 5 Versuche/5 min). Alle drei neuen/berührten Tabellen RLS ENABLE+FORCE, spaltenbeschränkte Grants, **kein DELETE**. **Lookup-Modus** (ein Satz): die Policies von `devices`/`auth_sessions` erlauben über eine transaktionslokale Variable `app.auth_token_hash` genau die **eine** Zeile mit diesem Hash lesbar zu machen (tenant-agnostischer Nachschlag vor gesetztem Tenant, Schreiben weiterhin nur mit Tenant, **kein `BYPASSRLS`**). **Rolle `role` kommt per JOIN aus `users`**, nicht als Spalte in `auth_sessions` (eine Quelle). **FK `staff_shifts (tenant_id, user_id/device_id) → users`/`devices`** ist in AP-026 **noch offen** → neue Migration `0009` (Migration nie nachträglich ändern). Kein Umbau dieses Artefakts — nur Nachtrag.
