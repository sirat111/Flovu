import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasTablePrivilege, hasColumnUpdatePrivilege } from './helpers/grants.js';
import { connectMigrator, closeQuietly } from './helpers/db-clients.js';

// Eine tabellengetriebene Matrix der reinen Rechte- und Flag-Pruefungen (Regel 6/7, keine DEFAULT
// PRIVILEGES — jede Migration vergibt exakt). Zusammengefuehrt aus den frueheren
// `*-rls-grants.db.test.ts` sowie den Grant-/Flag-Teilen von cash-data-append-only,
// order-revisions-append-only, end-reason-note-grants und order-status-update-grants.
//
// Hier stehen NUR Katalog-Abfragen: Tabellen-Rechte (SELECT/INSERT/UPDATE/DELETE), spaltenweise
// UPDATE-Rechte und RLS ENABLE+FORCE. Das tatsaechliche Laufzeit-Verhalten (INSERT/UPDATE/DELETE als
// `fluvo_app`, Trigger, zusammengesetzte FKs, Unique-Verletzungen) bleibt in den jeweiligen
// Verhaltenstests. Fehlt ein Recht/Flag, schlaegt der passende Matrix-Fall fehl.

type Priv = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE';

// Nur die Rechte, die vorher irgendwo geprueft wurden, stehen hier (fehlender Eintrag = damals nicht
// auf Tabellenebene geprueft, weil spaltenbeschraenkt — siehe COLUMN_UPDATE unten).
const TABLE_GRANTS: Record<string, Partial<Record<Priv, boolean>>> = {
  // Kern-Tabellen (frueher rls-grants.db.test.ts)
  tenants: { SELECT: true, INSERT: false, UPDATE: false, DELETE: false },
  // Gemeinsame Strassenliste (ADR 0029): nur lesen fuer fluvo_app; Pflege nur ueber den
  // Import als Migrator-/Importer-Rolle. RLS ENABLE+FORCE (ueber RLS_TABLES mitgeprueft).
  streets: { SELECT: true, INSERT: false, UPDATE: false, DELETE: false },
  order_events: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  event_dispatch: { SELECT: true, INSERT: true, UPDATE: true, DELETE: false },
  // Karte (menu-rls-grants.db.test.ts)
  menus: { SELECT: true, INSERT: true, UPDATE: true, DELETE: false },
  menu_categories: { SELECT: true, INSERT: true, UPDATE: true, DELETE: false },
  menu_items: { SELECT: true, INSERT: true, UPDATE: true, DELETE: false },
  // Preis je Groesse (Migration 0031, ADR 0054): geaendert werden nur Preis und Archiv (siehe COLUMN_UPDATE).
  menu_item_variants: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Groessen einer Kategorie (Migration 0031): Entfernen heisst archivieren, nie DELETE.
  menu_category_sizes: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Pflicht-Auswahl am Gericht (Migration 0032, ADR 0055): Entfernen heisst archivieren, nie DELETE.
  menu_item_choice_groups: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  menu_item_choices: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Angebote (ADR 0065, Migration 0043): der Inhaber legt sie an und aendert sie spaltenweise (siehe COLUMN_UPDATE);
  // Entfernen heisst archivieren, nie DELETE.
  offers: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  offer_items: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Feiertage der Angebote (ADR 0065, Variante B): eingetragen und archiviert, nie geaendert oder geloescht.
  offer_holidays: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Kombi-Angebote (ADR 0065, Nachtrag 2026-11-19): Bestandteile, ihre Gerichte und inklusiven Belaege werden angelegt
  // und nur archiviert (siehe COLUMN_UPDATE), nie geloescht.
  offer_combo_components: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  offer_combo_component_items: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  offer_combo_included_toppings: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Lieferzonen pflegt der Inhaber (Migration 0024, Q47): Zonen werden archiviert, nie geloescht, und nur
  // spaltenweise geaendert (siehe COLUMN_UPDATE). Die fruehere Ortsliste ist stillgelegt (Migration 0028, ADR 0053):
  // kein Recht fuer fluvo_app, weder lesen noch schreiben.
  delivery_zones: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  delivery_zone_areas: { SELECT: false, INSERT: false, UPDATE: false, DELETE: false },
  // Oeffnungszeiten und Ausnahmen pflegt der Inhaber (Migration 0025, Q47): Ersetzen und Entfernen archiviert,
  // nie DELETE; geaendert wird nur `archived_at` (siehe COLUMN_UPDATE).
  opening_hours: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  closures: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Extras pflegt der Inhaber (Migration 0027): Entfernen heisst archivieren, nie DELETE; geaendert wird nur
  // spaltenweise (siehe COLUMN_UPDATE).
  menu_options: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  menu_option_variant_prices: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Zutaten je Gericht (ADR 0049): Entfernen heisst archivieren, deshalb nie DELETE.
  menu_item_ingredients: { SELECT: true, INSERT: true, UPDATE: true, DELETE: false },
  // Bestellungen (order-rls-grants.db.test.ts): orders/order_items/order_customer_details haben KEIN
  // Tabellen-UPDATE (nur spaltenbeschraenkt, siehe COLUMN_UPDATE), order_counters braucht UPDATE.
  orders: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  order_items: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Kombi-Gruppe je Fassung (ADR 0065, Nachtrag 2026-11-19): Beleg wie die Positionen, nur lesen und anfuegen.
  order_combo_groups: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Kundendaten der Bestellung (Klasse a, ADR 0016): der Loeschweg entfernt die ganze Zeile (ADR 0066 Abschnitt 4).
  order_customer_details: { SELECT: true, INSERT: true, UPDATE: false, DELETE: true },
  order_counters: { SELECT: true, INSERT: true, UPDATE: true, DELETE: false },
  // Positionsnotiz (Migration 0013): loeschbare Klasse-a-Notiz je Position. fluvo_app darf sie lesen, anfuegen und
  // ueber den Loeschweg als ganze Zeile entfernen (ADR 0066 Abschnitt 4), aber nie aendern.
  order_item_notes: { SELECT: true, INSERT: true, UPDATE: false, DELETE: true },
  // Kundeneintrag (ADR 0066, Klasse a): angelegt und spaltenweise aufgefrischt (siehe COLUMN_UPDATE), entfernt nur ueber
  // den Loeschweg (Migration 0048).
  customers: { SELECT: true, INSERT: true, UPDATE: false, DELETE: true },
  // Angebot mit Nummer (ADR 0070, Klasse a): angelegt, ungueltig gemacht (siehe COLUMN_UPDATE) und geloescht, am Ende
  // des Gespraechs oder vom Aufraeum-Takt nach Ablauf.
  order_quotes: { SELECT: true, INSERT: true, UPDATE: false, DELETE: true },
  // Rueckruf-Zettel (ADR 0074, Klasse a): angelegt, spaltenweise fortgeschrieben (siehe COLUMN_UPDATE), entfernt nur
  // ueber den Loeschweg.
  callback_tickets: { SELECT: true, INSERT: true, UPDATE: false, DELETE: true },
  // Loeschregister (ADR 0066 Abschnitt 7): nur anfuegen. Gelesen wird es nur von der Sicherung (pg_read_all_data), so
  // sieht kein Restaurant die ueber alle Restaurants laufende Nummer.
  deletion_log: { SELECT: false, INSERT: true, UPDATE: false, DELETE: false },
  // Auth-Tabellen (auth-tables-rls-grants.db.test.ts): UPDATE nur spaltenbeschraenkt → hier nicht auf
  // Tabellenebene geprueft (war es vorher auch nicht).
  users: { SELECT: true, INSERT: true, DELETE: false },
  devices: { SELECT: true, INSERT: true, DELETE: false },
  auth_sessions: { SELECT: true, INSERT: true, DELETE: false },
  auth_attempts: { SELECT: true, INSERT: true, DELETE: false },
  // Einladungen (invitations-rls-grants.db.test.ts): UPDATE nur spaltenbeschraenkt (used_at).
  invitations: { SELECT: true, INSERT: true, DELETE: false },
  // Tagesabschluss (business-day-closings-rls-grants.db.test.ts + cash-data-append-only.db.test.ts)
  business_day_closings: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Wieder geoeffneter Abschluss (ADR 0082, business-day-reopenings.db.test.ts): nur anfuegen.
  business_day_reopenings: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Fassungs-Kopf (order-revisions-append-only.db.test.ts)
  order_revisions: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Kassendaten (cash-data-append-only.db.test.ts): append-only; staff_shifts UPDATE nur spaltenweise.
  staff_shifts: { SELECT: true, INSERT: true, DELETE: false },
  order_collections: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  cash_settlements: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  cash_settlement_confirmations: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Druckauftraege (ADR 0056 Punkt 6): angelegt und gelesen werden sie, geaendert nur ihr Zustand (siehe COLUMN_UPDATE),
  // nie geloescht — ein Auftrag bleibt als Spur, auch wenn er zurueckgezogen wurde.
  print_jobs: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Telefon-KI (Migration 0050): Agenten werden angelegt und nur widerrufen, Anrufe angelegt und nur in Zeit und
  // Ergebnis fortgeschrieben (siehe COLUMN_UPDATE); geloescht wird keines von beiden.
  voice_agents: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  voice_calls: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Abgleich-Stand (Migration 0053): angelegt, gelesen und nur in seinen veraenderlichen Spalten fortgeschrieben (siehe
  // COLUMN_UPDATE); geloescht wird nie, ein widerrufener Agent bleibt als `retired` stehen.
  voice_agent_syncs: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Veroeffentlichte Fassungen eines Agenten: angelegt, gelesen und nur als zurueckgenommen markiert (siehe
  // COLUMN_UPDATE); geloescht wird nie.
  voice_agent_publications: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Stand des Abgleichs der Anrufe je Restaurant: angelegt, gelesen und nur in seinen Zeiten fortgeschrieben (siehe
  // COLUMN_UPDATE); geloescht wird nie.
  voice_call_audits: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Schalter der KI-Annahme je Restaurant (FA-13): angelegt, gelesen und nur im Schalter und seiner Zeit fortgeschrieben
  // (siehe COLUMN_UPDATE); geloescht wird nie, ohne Zeile gilt „aus".
  voice_intake_settings: { SELECT: true, INSERT: true, UPDATE: false, DELETE: false },
  // Rechnername eines Auftritts (ADR 0078 Punkt 2, Migration 0077): fluvo_app liest nur; eingetragen wird ueber
  // Migration und Seed als Eigentuemerin, damit kein Restaurant die Besucher eines fremden Auftritts abfangen kann.
  site_hosts: { SELECT: true, INSERT: false, UPDATE: false, DELETE: false },
  // Verzeichnis der Restaurants im Betreiber-Teil (ADR 0069, Nachtrag 2026-12-10): kein Recht fuer fluvo_app; es
  // liest nur `fluvo_operator`, und nur die Wartungsrolle schreibt es beim Anlegen eines Restaurants.
  tenant_directory: { SELECT: false, INSERT: false, UPDATE: false, DELETE: false },
  // Preisliste des Betreiber-Bereichs (ADR 0069): gehoert keinem Restaurant, kein Recht fuer fluvo_app.
  operator_price_list_versions: { SELECT: false, INSERT: false, UPDATE: false, DELETE: false },
  // Rechnungsdaten der Kunden (ADR 0069, Nachtrag 2026-12-16): nur `fluvo_operator` liest und schreibt sie.
  operator_billing_details: { SELECT: false, INSERT: false, UPDATE: false, DELETE: false },
  // Vertrag je Kunde (ADR 0069, Nachtrag 2026-12-22): nur `fluvo_operator` liest und fuegt an.
  operator_contract_versions: { SELECT: false, INSERT: false, UPDATE: false, DELETE: false },
};

// Spaltenweise UPDATE-Rechte (spaltenbeschraenktes GRANT UPDATE (...)). `updatable` MUSS true sein,
// `notUpdatable` MUSS false sein.
const COLUMN_UPDATE: Record<
  string,
  { updatable: readonly string[]; notUpdatable: readonly string[] }
> = {
  // Karte (Migration 0031, ADR 0054): Name, Reihenfolge und Archiv einer Groesse; Preis und Archiv einer Variante,
  // dazu Groesse und Name fuers Umwandeln und Umhaengen (ADR 0054 Nachtrag). Kategorie, Gericht und Tenant bleiben,
  // wie sie angelegt wurden.
  menu_category_sizes: {
    updatable: ['name', 'sort_order', 'archived_at'],
    notUpdatable: ['id', 'tenant_id', 'category_id'],
  },
  menu_item_variants: {
    updatable: ['price_cents', 'archived_at', 'size_id', 'name'],
    notUpdatable: ['id', 'tenant_id', 'item_id', 'sort_order'],
  },
  // auth-tables-rls-grants.db.test.ts
  users: {
    updatable: ['pin_hash', 'active'],
    notUpdatable: ['role', 'display_name', 'email', 'id', 'tenant_id', 'created_at'],
  },
  // Ein Drucker schreibt bei der Abfrage Lebenszeichen und gemeldeten Zustand fort (Migration 0051).
  devices: {
    updatable: [
      'revoked_at',
      'last_seen_at',
      'printer_condition',
      'printer_condition_at',
      'printer_condition_reported_at',
    ],
    notUpdatable: ['kind', 'token_hash', 'id', 'tenant_id', 'created_at'],
  },
  auth_sessions: {
    updatable: ['ended_at', 'end_reason'],
    notUpdatable: [
      'user_id',
      'device_id',
      'token_hash',
      'created_at',
      'expires_at',
      'id',
      'tenant_id',
    ],
  },
  auth_attempts: {
    updatable: ['failed_count', 'locked_until', 'updated_at'],
    notUpdatable: ['subject_kind', 'subject_id', 'tenant_id'],
  },
  // invitations-rls-grants.db.test.ts
  invitations: {
    updatable: ['used_at'],
    notUpdatable: [
      'id',
      'tenant_id',
      'purpose',
      'user_id',
      'token_hash',
      'expires_at',
      'created_by',
      'created_at',
    ],
  },
  // order-status-update-grants.db.test.ts + end-reason-note-grants.db.test.ts
  orders: {
    updatable: [
      'status',
      'current_revision',
      'order_type',
      'subtotal_cents',
      'total_cents',
      'delivery_fee_cents',
      'delivery_zone_id',
      // Merkmal Quittieren (ADR 0010): ein Ja/Nein am Kopf, kein Zustand und kein Beleg.
      'acknowledged',
      // Gesamtpreis von Hand (ADR 0046): beim Aendern einer Bestellung entfaellt er wieder.
      'manual_total_cents',
      // Zeit umstellen (FA-05): ein Merkmal am Kopf, keine Fassung und kein Beleg.
      'confirmed_minutes',
      'requested_time',
    ],
    notUpdatable: [
      'order_number',
      'business_date',
      'created_at',
      'channel',
      'idempotency_key',
      'is_test',
      // Vorbestellung bleibt Vorbestellung; umgestellt wird nur ihre Uhrzeit.
      'is_preorder',
      // Die vorgelesene Zeit bleibt, wie sie vorgelesen wurde (ADR 0070); umgestellt wird `confirmed_minutes`.
      'quoted_minutes',
      'id',
      'tenant_id',
    ],
  },
  // Raster und Hervorhebung stellt nur der Inhaber um; die Laufzeitrolle liest sie heute nur (ADR 0019). Die
  // Abholzeit pflegt der Inhaber auf der Seite der Lieferzonen (Migration 0024), Adresse und Telefon fuer den Bon-Fuss
  // im Profil, die beiden Loeschfristen in Monaten (Migration 0049).
  tenants: {
    updatable: [
      'pickup_time_minutes',
      'street_line',
      'postal_code',
      'city',
      'phone',
      'customer_entry_retention_months',
      'order_customer_data_retention_months',
      // Ortsvorwahl (E16, Migration 0061): gesetzt nur mit dem Umstellen der Schluessel in `setTenantAreaCode`.
      'area_code',
      // Zweite Nummer zum Durchstellen (Nachtrag ADR 0013): aendert nur der Inhaber ueber den Kern; beim Einrichten
      // setzt sie das Betreiber-Skript als Wartungsrolle.
      'transfer_phone',
      // Grossbestellung am Telefon (FA-01 9b, Migration 0078): Grenze und Vorlauf, nur der Inhaber ueber den Kern.
      'large_order_threshold_items',
      'large_order_lead_hours',
      // Grenzen fuer Website-Bestellungen (ADR 0081, Migration 0081): nur der Inhaber ueber den Kern.
      'website_max_total_cents',
      'website_max_open_per_guest',
      'website_max_waiting',
    ],
    notUpdatable: [
      'id',
      'name',
      'timezone',
      'business_day_cutoff',
      'delivery_time_step_minutes',
      'delivery_time_max_minutes',
      'pickup_time_step_minutes',
      'pickup_time_max_minutes',
      'preorder_highlight_minutes',
      // Testmarke (ADR 0069): Ein Restaurant nimmt sich nie selbst aus Provision und Kennzahlen.
      'is_test',
    ],
  },
  delivery_zones: {
    updatable: [
      'name',
      // Die PLZ einer Zone darf geaendert werden, mit Ereignis (ADR 0053).
      'postal_code',
      'delivery_time_minutes',
      'delivery_fee_cents',
      'min_order_cents',
      'archived_at',
    ],
    notUpdatable: ['id', 'tenant_id'],
  },
  // Ein Extra aendert nie Name, Gericht oder Reihenfolge; Entfernen und Wiederherstellen setzen nur `archived_at`.
  menu_options: {
    updatable: ['archived_at'],
    notUpdatable: ['id', 'tenant_id', 'item_id', 'name', 'sort_order'],
  },
  // Wahlgruppe und Option (ADR 0055): Gericht, Gruppe und Reihenfolge bleiben; geaendert werden Name, Archiv und (bei
  // der Option) der Aufpreis (Migration 0033).
  menu_item_choice_groups: {
    updatable: ['name', 'archived_at'],
    notUpdatable: ['id', 'tenant_id', 'item_id', 'sort_order'],
  },
  menu_item_choices: {
    updatable: ['name', 'archived_at', 'surcharge_cents'],
    notUpdatable: ['id', 'tenant_id', 'item_id', 'group_id', 'sort_order'],
  },
  // Angebote (ADR 0065, Migration 0043): Name, Preis, Geltung, aktiv/aus und Archiv; Art und Auswahl bleiben, wie sie
  // angelegt wurden. Ein Eintrag wird nur archiviert.
  offers: {
    updatable: [
      'name',
      'price_cents',
      'weekdays',
      'order_types',
      'active',
      'archived_at',
      // Geltung an eingetragenen Feiertagen (ADR 0065, Variante B).
      'holidays',
    ],
    notUpdatable: ['id', 'tenant_id', 'kind', 'category_id', 'size_id', 'created_at'],
  },
  offer_items: {
    updatable: ['archived_at'],
    notUpdatable: ['id', 'tenant_id', 'offer_id', 'item_id', 'size_id', 'role'],
  },
  // Ein Feiertag aendert nie Datum, Bezeichnung oder Person; Entfernen setzt nur `archived_at`.
  offer_holidays: {
    updatable: ['archived_at'],
    notUpdatable: ['id', 'tenant_id', 'holiday_date', 'label', 'created_by', 'created_at'],
  },
  // Ein Bestandteil, ein Gericht seiner Auswahl und ein inklusiver Belag aendern sich nie; wer etwas aendert, archiviert
  // und legt neu an (wie `offer_items`).
  offer_combo_components: {
    updatable: ['archived_at'],
    notUpdatable: [
      'id',
      'tenant_id',
      'offer_id',
      'offer_kind',
      'sort_order',
      'quantity',
      'included_topping_count',
      'category_id',
      'size_id',
    ],
  },
  offer_combo_component_items: {
    updatable: ['archived_at'],
    notUpdatable: ['id', 'tenant_id', 'component_id', 'item_id', 'size_id', 'role'],
  },
  offer_combo_included_toppings: {
    updatable: ['archived_at'],
    notUpdatable: ['id', 'tenant_id', 'component_id', 'name'],
  },
  // Ein Aufpreis aendert nur seinen Betrag, nie Extra, Groesse oder Gericht.
  menu_option_variant_prices: {
    updatable: ['surcharge_cents'],
    notUpdatable: ['id', 'tenant_id', 'item_id', 'option_id', 'variant_id'],
  },
  // Stillgelegt (ADR 0053): auch `archived_at` nicht mehr.
  delivery_zone_areas: {
    updatable: [],
    notUpdatable: ['id', 'tenant_id', 'zone_id', 'postal_code', 'district', 'archived_at'],
  },
  // Ein Fenster oder eine Ausnahme aendert nie Tag, Zeiten, Daten oder Person; Ersetzen und Entfernen setzen nur
  // `archived_at`.
  opening_hours: {
    updatable: ['archived_at'],
    notUpdatable: ['id', 'tenant_id', 'weekday', 'open_time', 'close_time'],
  },
  closures: {
    updatable: ['archived_at'],
    notUpdatable: [
      'id',
      'tenant_id',
      'kind',
      'date_from',
      'date_to',
      'special_open',
      'special_close',
      'created_by',
    ],
  },
  order_customer_details: {
    updatable: [
      'end_reason_note',
      'note',
      'delivery_street',
      'delivery_house_number',
      'delivery_postal_code',
      'delivery_city_district',
      'delivery_floor',
      // Schluessel und Verweis stellt nur das Setzen der Ortsvorwahl um, samt Zusammenfuehren zweier Eintraege derselben
      // Nummer (E16, Migration 0061); Name und Rufnummer bleiben, wie sie angelegt wurden.
      'contact_phone_key',
      'customer_id',
    ],
    notUpdatable: ['contact_name', 'contact_phone'],
  },
  // Auffrischen bei „Adresse merken? = Ja" (ADR 0066): Anzeige-Rufnummer, Name, Adresse und die Zeitpunkte; Schluessel,
  // Tenant und Anlage bleiben, wie sie angelegt wurden. Die Uebernahme-Zeit setzt erst die Uebernahme.
  customers: {
    updatable: [
      'phone_display',
      'name',
      'street',
      'house_number',
      'postal_code',
      'city_district',
      'floor',
      'consent_logged_at',
      'last_order_at',
      // Nur beim Setzen der Ortsvorwahl umgestellt (E16, Migration 0061).
      'phone_key',
    ],
    notUpdatable: ['id', 'tenant_id', 'created_at', 'last_taken_over_at'],
  },
  // Ein Angebot wird nur ungueltig gemacht; Entwurf, Summe, Gespraech und Fristen bleiben, wie es gerechnet wurde.
  order_quotes: {
    updatable: ['superseded_at'],
    notUpdatable: [
      'id',
      'tenant_id',
      'conversation_ref',
      'draft',
      'total_cents',
      'created_at',
      'expires_at',
      'promised_minutes',
    ],
  },
  // Ein Zettel bekommt hoechstens seine Bestellung (dann ohne Entwurf), den Zeitpunkt „erledigt", einmal eine fehlende
  // Rueckrufnummer (Migration 0064) und mit einer neuen Ortsvorwahl einen neuen Suchschluessel.
  callback_tickets: {
    updatable: ['order_id', 'draft', 'resolved_at', 'callback_phone', 'callback_phone_key'],
    notUpdatable: ['id', 'tenant_id', 'conversation_ref', 'reason', 'incomplete', 'created_at'],
  },
  order_items: {
    updatable: [],
    notUpdatable: [
      'quantity',
      'unit_price_cents',
      'line_total_cents',
      'revision',
      'item_name_snapshot',
      // Eingefrorene Artikelnummer: wie die uebrigen Positionsspalten nur SELECT/INSERT, nie UPDATE.
      'item_number_snapshot',
      // Weglassungen und der abgezogene Ausgleich sind eingefroren wie die Extras (ADR 0049).
      'removals_snapshot',
      'credit_cents',
      // Der Angebotsstand ist eingefroren wie Einzelpreis und Name (ADR 0065 Punkt 4).
      'offer_id',
      'offer_name_snapshot',
      'list_price_cents',
      // Die Zugehoerigkeit zu einer Kombi-Gruppe ist eingefroren wie der Angebotsstand; die Art des Angebots einer
      // Zeile ist immer Tagespreis.
      'combo_group_no',
      'offer_kind',
    ],
  },
  // Eine Kombi-Gruppe ist Beleg: keine Spalte aenderbar (Regel 7).
  order_combo_groups: {
    updatable: [],
    notUpdatable: [
      'id',
      'tenant_id',
      'order_id',
      'revision',
      'group_no',
      'offer_id',
      'offer_kind',
      'offer_name_snapshot',
      'combo_price_cents',
      'list_price_sum_cents',
    ],
  },
  // Fassungen sind nur anzufuegen; auch der gesetzte Gesamtpreis einer Fassung bleibt unveraenderlich.
  order_revisions: {
    updatable: [],
    notUpdatable: ['total_cents', 'manual_total_cents'],
  },
  // cash-data-append-only.db.test.ts
  staff_shifts: {
    updatable: ['status', 'ended_at'],
    notUpdatable: ['started_at', 'user_id'],
  },
  // Ein Druckauftrag ändert nur Zustand, Abhol- und Bestätigungszeit und die beim Abholen gedruckte Fassung (Migration
  // 0052); Ziel, Exemplar, Bon-Art, Fassung beim Anlegen, Schlüssel und Auslöser bleiben, wie er angelegt wurde.
  print_jobs: {
    updatable: ['status', 'fetched_at', 'confirmed_at', 'rendered_revision', 'rendered_event_seq'],
    notUpdatable: [
      'id',
      'tenant_id',
      'order_id',
      'device_id',
      'copy_label',
      'bon_type',
      'revision',
      'idempotency_key',
      'triggered_by',
      'created_at',
    ],
  },
  // Ein Agent wird nur widerrufen; Restaurant, Anbieter und Agent-ID bleiben, wie er angelegt wurde.
  voice_agents: {
    updatable: ['revoked_at'],
    notUpdatable: ['id', 'tenant_id', 'provider', 'provider_agent_id', 'role', 'created_at'],
  },
  // Der Abgleich schreibt Soll, Ist, Versionen, Status, Versuche und Sperre fort; Restaurant, Agent und Ablauf beim
  // Anbieter bleiben, wie sie angelegt wurden.
  voice_agent_syncs: {
    updatable: [
      'draft_version',
      'template_version',
      'desired_fingerprint',
      'synced_fingerprint',
      'published_version',
      'published_fingerprint',
      'published_template_version',
      'published_frame_fingerprint',
      'published_at',
      'status',
      'change_seq',
      'changed_at',
      'pending_since',
      'checked_at',
      'synced_at',
      'attempts',
      'last_error_code',
      'next_attempt_at',
      'lease_until',
      'lease_token',
      'updated_at',
      // Wann ein aufgegebener Abgleich zuletzt gemeldet wurde und wie oft ein Lauf ohne Buchung ihn zuletzt
      // zurueckhielt (Migration 0054).
      'reported_at',
      'hold_count',
      // Zeiten des taeglichen Drift-Abgleichs: zuletzt geprueft, nach einem Fehler wieder dran, unveroeffentlicht seit.
      'live_checked_at',
      'live_retry_at',
      'live_pending_since',
    ],
    notUpdatable: ['id', 'tenant_id', 'voice_agent_id', 'provider_flow_id', 'created_at'],
  },
  // An einer veroeffentlichten Fassung aendert sich nur, ob sie zurueckgenommen ist.
  voice_agent_publications: {
    updatable: ['withdrawn_at'],
    notUpdatable: [
      'id',
      'tenant_id',
      'voice_agent_sync_id',
      'version',
      'fingerprint',
      'template_version',
      'frame_fingerprint',
      'published_at',
      'created_at',
    ],
  },
  // Ein Anruf schreibt nur Zeiten, Dauer, Ergebnis und die angelegte Bestellung fort (Messvorgabe ADR 0069);
  // Restaurant, Anbieter und Anruf-ID bleiben.
  voice_calls: {
    updatable: ['started_at', 'ended_at', 'duration_seconds', 'outcome', 'order_id'],
    notUpdatable: ['id', 'tenant_id', 'provider', 'provider_call_id', 'created_at'],
  },
  // Der Abgleich der Anrufe schreibt nur fort, bis wann geprueft ist und wann er wieder faellig ist; das Restaurant bleibt.
  voice_call_audits: {
    updatable: ['checked_until', 'due_at', 'updated_at'],
    notUpdatable: ['tenant_id', 'created_at'],
  },
  // Der Schalter der KI-Annahme schreibt nur sich selbst und seine Zeit fort; das Restaurant bleibt.
  voice_intake_settings: {
    updatable: ['enabled', 'updated_at'],
    notUpdatable: ['tenant_id'],
  },
};

// Flache (Tabelle, Recht)-Paare fuer it.each.
const GRANT_CASES: ReadonlyArray<[string, Priv, boolean]> = Object.entries(TABLE_GRANTS).flatMap(
  ([table, grants]) =>
    (Object.entries(grants) as Array<[Priv, boolean]>).map(
      ([priv, expected]) => [table, priv, expected] as [string, Priv, boolean],
    ),
);

const COLUMN_CASES: ReadonlyArray<[string, string, boolean]> = Object.entries(
  COLUMN_UPDATE,
).flatMap(([table, { updatable, notUpdatable }]) => [
  ...updatable.map((c) => [table, c, true] as [string, string, boolean]),
  ...notUpdatable.map((c) => [table, c, false] as [string, string, boolean]),
]);

const RLS_TABLES = Object.keys(TABLE_GRANTS);

describe('grants and RLS matrix (fluvo_app)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it.each(RLS_TABLES)('table %s has RLS enabled AND forced', async (table) => {
    const res = await migrator.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `select relrowsecurity, relforcerowsecurity from pg_class
        where relname = $1 and relnamespace = 'public'::regnamespace`,
      [table],
    );
    const row = res.rows[0];
    expect(row).toBeDefined();
    expect(row?.relrowsecurity).toBe(true);
    expect(row?.relforcerowsecurity).toBe(true);
  });

  it.each(GRANT_CASES)(
    'fluvo_app %s privilege on %s is as expected',
    async (table, priv, expected) => {
      expect(await hasTablePrivilege(migrator, table, priv)).toBe(expected);
    },
  );

  it.each(COLUMN_CASES)(
    'fluvo_app column-UPDATE on %s.%s is as expected',
    async (table, column, expected) => {
      expect(await hasColumnUpdatePrivilege(migrator, table, column)).toBe(expected);
    },
  );
});
