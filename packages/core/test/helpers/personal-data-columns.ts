// Die Einordnung jeder Spalte jeder Restaurant-Tabelle: Trägt sie Personendaten, von wem, und auf welchem Weg kommt sie
// in Auskunft und Löschung vor? Eine neue Spalte ohne Eintrag macht `personal-data-columns.db.test.ts` rot. Wer hier
// einträgt, entscheidet zuerst, wessen Daten es sind (Skill `fluvo-compliance`, ADR 0016 und 0066).
export interface TableColumns {
  // Keine Personendaten: Kennungen, Zeitpunkte, Zustände, Beträge, Karte.
  readonly none?: readonly string[];
  // Keine Personendaten, obwohl der Name danach klingt oder die Spalte JSON trägt: Spalte → Grund.
  readonly noneDespiteName?: Readonly<Record<string, string>>;
  // Daten eines Gastes. Die Auskunft zeigt sie an diesem Pfad des Berichts (`readCustomerData`), der Löschweg entfernt
  // die ganze Zeile (`eraseCustomerData`).
  readonly guest?: Readonly<Record<string, string>>;
  // Gehört zur Zeile eines Gastes, und der Löschweg entfernt sie mit; die Auskunft zeigt sie nicht eigens: Spalte → Grund.
  readonly guestRowOnly?: Readonly<Record<string, string>>;
  // Kurzlebige Kopie mit eigenem Aufräumen statt Auskunft und Löschweg (ADR 0070): Spalte → Grund.
  readonly guestShortLived?: Readonly<Record<string, string>>;
  // Bezug zu einem Gast, dessen Weg noch offen ist: Spalte → offene Frage.
  readonly guestUndecided?: Readonly<Record<string, `Q${number}`>>;
  // Beschäftigte: eigene Aufbewahrung, nie die Kundenlöschung (ADR 0016).
  readonly staff?: readonly string[];
  // Angaben über das Restaurant selbst, nicht über seine Gäste. Der Name kann den Inhaber nennen (Q98).
  readonly restaurant?: readonly string[];
  // Rechnungsdaten und Verträge des Kunden beim Betreiber; Auskunft und Löschung sind offen (Q112, Q114).
  readonly billing?: readonly string[];
}

export type Classification = Readonly<Record<string, TableColumns>>;

const SEARCH_KEY = 'Suchschlüssel aus der gezeigten Rufnummer';
const CONVERSATION = 'Kennung des Gesprächs, die nur das System kennt';
const NOT_IN_REPORT = 'Zeitpunkt, den die Auskunft nach ADR 0066 nicht aufführt';
const ON_MENU = 'Name auf der Karte';
const CHOSEN = 'gewählte Extras und Zutaten mit Namen und Preis von der Karte, ohne Freitext';
const DELIVERY_AREA = 'Liefergebiet des Restaurants, keine Anschrift';

export const PERSONAL_DATA_COLUMNS: Classification = {
  // --- Gäste ------------------------------------------------------------------------------------------------------
  customers: {
    none: ['id', 'tenant_id'],
    guest: {
      phone_display: 'customer.phone_display',
      name: 'customer.name',
      street: 'customer.street',
      house_number: 'customer.house_number',
      postal_code: 'customer.postal_code',
      city_district: 'customer.city_district',
      floor: 'customer.floor',
      created_at: 'customer.created_at',
      last_order_at: 'customer.last_order_at',
    },
    guestRowOnly: {
      phone_key: SEARCH_KEY,
      consent_logged_at: NOT_IN_REPORT,
      last_taken_over_at: NOT_IN_REPORT,
    },
  },
  order_customer_details: {
    none: ['tenant_id'],
    guest: {
      order_id: 'orders[].order_id',
      contact_name: 'orders[].contact_name',
      contact_phone: 'orders[].contact_phone',
      note: 'orders[].note',
      delivery_street: 'orders[].delivery_street',
      delivery_house_number: 'orders[].delivery_house_number',
      delivery_postal_code: 'orders[].delivery_postal_code',
      delivery_city_district: 'orders[].delivery_city_district',
      delivery_floor: 'orders[].delivery_floor',
      end_reason_note: 'orders[].end_reason_note',
    },
    guestRowOnly: {
      contact_phone_key: SEARCH_KEY,
      customer_id: 'Verweis auf den gezeigten Kundeneintrag',
    },
  },
  order_item_notes: {
    none: ['tenant_id', 'revision', 'position_no'],
    guest: { order_id: 'orders[].order_id', note: 'orders[].position_notes[]' },
  },
  callback_tickets: {
    none: ['tenant_id', 'incomplete'],
    guest: {
      id: 'callback_tickets[].ticket_id',
      reason: 'callback_tickets[].reason',
      callback_phone: 'callback_tickets[].callback_phone',
      created_at: 'callback_tickets[].created_at',
      resolved_at: 'callback_tickets[].resolved_at',
      // Eine JSON-Spalte: Ihre Felder ordnet `CALLBACK_DRAFT_FIELDS` einzeln ein.
      draft: 'callback_tickets[]',
    },
    guestRowOnly: {
      callback_phone_key: SEARCH_KEY,
      conversation_ref: CONVERSATION,
      order_id: 'Verweis auf eine gezeigte Bestellung',
    },
  },
  order_quotes: {
    none: [
      'tenant_id',
      'id',
      'total_cents',
      'created_at',
      'expires_at',
      'superseded_at',
      'promised_minutes',
    ],
    guestShortLived: {
      draft: 'Entwurf eines Anrufs; der Aufräum-Takt löscht die Zeile nach Ablauf',
      conversation_ref: CONVERSATION,
    },
  },
  voice_calls: {
    none: [
      'id',
      'tenant_id',
      'provider',
      'started_at',
      'ended_at',
      'duration_seconds',
      'outcome',
      'webhook_decision',
      'order_id',
      'created_at',
    ],
    // Dazu Q119 „Anruf-ID von Retell im Serverprotokoll?“.
    guestUndecided: { provider_call_id: 'Q10' },
  },

  // --- Beschäftigte -------------------------------------------------------------------------------------------------
  users: {
    none: ['tenant_id', 'active', 'created_at'],
    staff: ['id', 'role', 'display_name', 'pin_hash', 'email'],
  },
  staff_shifts: {
    none: ['id', 'tenant_id', 'device_id', 'status', 'business_date'],
    staff: ['user_id', 'started_at', 'ended_at'],
  },
  auth_sessions: {
    none: ['id', 'tenant_id', 'device_id', 'expires_at'],
    staff: ['created_at', 'ended_at', 'end_reason', 'user_id', 'token_hash'],
  },
  auth_attempts: {
    none: ['tenant_id', 'subject_kind', 'updated_at'],
    staff: ['failed_count', 'locked_until', 'subject_id'],
  },
  invitations: {
    none: ['id', 'tenant_id', 'purpose', 'expires_at', 'used_at', 'created_at'],
    staff: ['user_id', 'token_hash', 'created_by'],
  },
  cash_settlements: {
    none: [
      'id',
      'tenant_id',
      'shift_id',
      'expected_cash_cents',
      'expected_voucher_cents',
      'voucher_count',
      'reported_cash_cents',
      'settled_at',
    ],
    staff: ['user_id', 'comment', 'reported_by'],
  },
  cash_settlement_confirmations: {
    none: [
      'id',
      'tenant_id',
      'settlement_id',
      'self_confirmed',
      'closed_with_discrepancy',
      'confirmed_at',
    ],
    staff: ['confirmed_by', 'discrepancy_reason'],
  },

  // --- Belege und Protokolle: bleiben, nur Beschäftigte sind genannt -------------------------------------------------
  orders: {
    none: [
      'id',
      'tenant_id',
      'order_number',
      'order_type',
      'status',
      'current_revision',
      'business_date',
      'is_preorder',
      'is_test',
      'channel',
      'acknowledged',
      'subtotal_cents',
      'total_cents',
      'manual_total_cents',
      'idempotency_key',
      'created_at',
      'delivery_fee_cents',
      'confirmed_minutes',
      'requested_time',
      'quoted_minutes',
    ],
    guestUndecided: { delivery_zone_id: 'Q46' },
  },
  order_revisions: {
    none: [
      'id',
      'tenant_id',
      'order_id',
      'revision',
      'order_type',
      'subtotal_cents',
      'delivery_fee_cents',
      'total_cents',
      'manual_total_cents',
      'created_at',
    ],
    staff: ['created_by'],
    guestUndecided: { delivery_zone_id: 'Q46' },
  },
  order_items: {
    none: [
      'id',
      'tenant_id',
      'order_id',
      'revision',
      'position_no',
      'item_name_snapshot',
      'item_number_snapshot',
      'variant_name_snapshot',
      'quantity',
      'unit_price_cents',
      'tax_rate',
      'tax_cents',
      'credit_cents',
      'line_total_cents',
      'offer_id',
      'offer_kind',
      'offer_name_snapshot',
      'list_price_cents',
      'combo_group_no',
    ],
    noneDespiteName: {
      options_snapshot: CHOSEN,
      choices_snapshot: CHOSEN,
      removals_snapshot: CHOSEN,
    },
  },
  order_combo_groups: {
    none: [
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
  order_events: {
    none: ['id', 'tenant_id', 'seq', 'order_id', 'type', 'idempotency_key', 'occurred_at'],
    staff: ['actor'],
    noneDespiteName: {
      payload: 'frei von Personendaten; das hält order-events-personal-data-gate.db.test.ts',
    },
  },
  order_collections: {
    none: [
      'id',
      'tenant_id',
      'order_id',
      'shift_id',
      'cash_cents',
      'voucher_cents',
      'collected_at',
      'occurred_at',
      'collected_late',
    ],
    staff: ['collected_by'],
  },
  business_day_closings: {
    none: ['id', 'tenant_id', 'business_date', 'closing_no', 'closed_at'],
    staff: ['closed_by'],
  },
  // Der Grund ist ein Code aus fester Liste, kein Freitext (ADR 0082 Punkt 4), sagt aber etwas ueber das Handeln der
  // Person.
  business_day_reopenings: {
    none: ['id', 'tenant_id', 'closing_id', 'reopened_at'],
    staff: ['reopened_by', 'reason_code'],
  },
  deletion_log: { none: ['seq', 'tenant_id', 'target_kind', 'target_id', 'occurred_at'] },
  event_dispatch: {
    none: [
      'tenant_id',
      'event_id',
      'status',
      'dispatched_at',
      'attempts',
      'last_error_code',
      'next_attempt_at',
    ],
  },
  order_counters: { none: ['tenant_id', 'next_order_number'] },
  print_jobs: {
    none: [
      'id',
      'tenant_id',
      'order_id',
      'device_id',
      'device_kind',
      'bon_type',
      'revision',
      'rendered_revision',
      'rendered_event_seq',
      'idempotency_key',
      'status',
      'created_at',
      'fetched_at',
      'confirmed_at',
    ],
    noneDespiteName: {
      copy_label: 'Exemplar des Bons aus fester Liste',
      triggered_by: 'Anlass des Drucks aus fester Liste, keine Person',
    },
  },

  // --- Restaurant und Betreiber ---------------------------------------------------------------------------------------
  tenants: {
    none: [
      'id',
      'timezone',
      'created_at',
      'require_name_takeaway',
      'business_day_cutoff',
      'delivery_time_step_minutes',
      'delivery_time_max_minutes',
      'pickup_time_step_minutes',
      'pickup_time_max_minutes',
      'pickup_time_minutes',
      'preorder_highlight_minutes',
      'customer_entry_retention_months',
      'order_customer_data_retention_months',
      'large_order_threshold_items',
      'large_order_lead_hours',
      'website_max_total_cents',
      'website_max_open_per_guest',
      'website_max_waiting',
      'is_test',
    ],
    restaurant: ['name', 'street_line', 'postal_code', 'city', 'phone', 'area_code'],
    // Oft ein privates Handy.
    staff: ['transfer_phone'],
  },
  tenant_directory: { none: ['tenant_id', 'created_at'], restaurant: ['name'] },
  // Öffentlicher Rechnername des Auftritts; er kann wie der Name den Inhaber nennen.
  site_hosts: { none: ['id', 'tenant_id', 'created_at'], restaurant: ['host'] },
  operator_billing_details: {
    none: ['tenant_id', 'version', 'created_at'],
    billing: [
      'company_name',
      'street',
      'postal_code',
      'city',
      'country',
      'tax_number',
      'vat_id',
      'contact_name',
      'contact_email',
      'contact_phone',
    ],
  },
  operator_contract_versions: {
    none: ['tenant_id', 'version_no', 'created_at'],
    billing: [
      'status',
      'commission_rate_bp',
      'setup_fee_cents',
      'minimum_cents',
      'base_price_cents',
      'kitchen_price_cents',
      'kitchen_station_price_cents',
      'kitchen_station_count',
      'driver_price_cents',
      'website_price_cents',
      'whatsapp_price_cents',
      'valid_from',
      'phone_ai_price_cents',
    ],
  },

  // --- Geräte und Telefon-KI ------------------------------------------------------------------------------------------
  devices: {
    none: [
      'id',
      'tenant_id',
      'kind',
      'revoked_at',
      'last_seen_at',
      'printer_condition',
      'printer_condition_at',
      'printer_condition_reported_at',
      'created_at',
    ],
    noneDespiteName: { token_hash: 'Schlüssel eines Geräts, keiner Person' },
    // Freitext des Inhabers, etwa der Standort des Tablets.
    restaurant: ['label'],
  },
  voice_agents: {
    none: ['id', 'tenant_id', 'provider', 'provider_agent_id', 'role', 'created_at', 'revoked_at'],
  },
  voice_agent_publications: {
    none: [
      'id',
      'tenant_id',
      'voice_agent_sync_id',
      'version',
      'fingerprint',
      'template_version',
      'frame_fingerprint',
      'published_at',
      'withdrawn_at',
      'created_at',
    ],
  },
  voice_agent_syncs: {
    none: [
      'id',
      'tenant_id',
      'voice_agent_id',
      'provider_flow_id',
      'template_version',
      'published_version',
      'published_template_version',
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
      'reported_at',
      'hold_count',
      'live_checked_at',
      'live_retry_at',
      'live_pending_since',
      'created_at',
      'updated_at',
    ],
    noneDespiteName: {
      draft_version: 'Fassung der Agenten-Vorlage',
      lease_token: 'Sperre des Abgleichs, gehört einem Lauf',
    },
    // Beim Notfall-Agenten fließt `tenants.transfer_phone` ein.
    staff: [
      'desired_fingerprint',
      'synced_fingerprint',
      'published_fingerprint',
      'published_frame_fingerprint',
    ],
  },
  voice_call_audits: { none: ['tenant_id', 'checked_until', 'due_at', 'created_at', 'updated_at'] },
  voice_intake_settings: { none: ['tenant_id', 'enabled', 'updated_at'] },

  // --- Karte, Angebote, Zeiten, Liefergebiet ----------------------------------------------------------------------------
  menus: { none: ['id', 'tenant_id', 'version', 'updated_at'] },
  menu_categories: {
    none: ['id', 'tenant_id', 'menu_id', 'sort_order', 'archived_at'],
    noneDespiteName: { name: ON_MENU },
  },
  menu_category_sizes: {
    none: ['id', 'tenant_id', 'category_id', 'sort_order', 'archived_at'],
    noneDespiteName: { name: ON_MENU },
  },
  menu_items: {
    none: [
      'id',
      'tenant_id',
      'category_id',
      'description',
      'tax_rate',
      'available',
      'archived_at',
      'sort_order',
      'item_number',
    ],
    noneDespiteName: { name: ON_MENU, allergens: 'Allergene des Gerichts, nicht eines Gastes' },
  },
  menu_item_variants: {
    none: ['id', 'tenant_id', 'item_id', 'size_id', 'price_cents', 'sort_order', 'archived_at'],
    noneDespiteName: { name: ON_MENU },
  },
  menu_item_choice_groups: {
    none: ['id', 'tenant_id', 'item_id', 'sort_order', 'archived_at'],
    noneDespiteName: { name: ON_MENU },
  },
  menu_item_choices: {
    none: [
      'id',
      'tenant_id',
      'item_id',
      'group_id',
      'surcharge_cents',
      'sort_order',
      'archived_at',
    ],
    noneDespiteName: { name: ON_MENU },
  },
  menu_item_ingredients: {
    none: ['id', 'tenant_id', 'item_id', 'credit_cents', 'sort_order', 'archived_at'],
    noneDespiteName: { name: ON_MENU },
  },
  menu_options: {
    none: ['id', 'tenant_id', 'item_id', 'sort_order', 'archived_at'],
    noneDespiteName: { name: ON_MENU },
  },
  menu_option_variant_prices: {
    none: ['id', 'tenant_id', 'item_id', 'option_id', 'variant_id', 'surcharge_cents'],
  },
  offers: {
    none: [
      'id',
      'tenant_id',
      'kind',
      'price_cents',
      'weekdays',
      'holidays',
      'order_types',
      'active',
      'category_id',
      'size_id',
      'archived_at',
      'created_at',
    ],
    noneDespiteName: { name: ON_MENU },
  },
  offer_items: {
    none: ['id', 'tenant_id', 'offer_id', 'item_id', 'size_id', 'role', 'archived_at'],
  },
  offer_combo_components: {
    none: [
      'id',
      'tenant_id',
      'offer_id',
      'offer_kind',
      'sort_order',
      'quantity',
      'included_topping_count',
      'category_id',
      'size_id',
      'archived_at',
    ],
  },
  offer_combo_component_items: {
    none: ['id', 'tenant_id', 'component_id', 'item_id', 'size_id', 'role', 'archived_at'],
  },
  offer_combo_included_toppings: {
    none: ['id', 'tenant_id', 'component_id', 'archived_at'],
    noneDespiteName: { name: ON_MENU },
  },
  offer_holidays: {
    none: ['id', 'tenant_id', 'holiday_date', 'created_at', 'archived_at'],
    staff: ['created_by'],
    noneDespiteName: { label: 'Name des Feiertags' },
  },
  opening_hours: { none: ['id', 'tenant_id', 'weekday', 'open_time', 'close_time', 'archived_at'] },
  closures: {
    none: [
      'id',
      'tenant_id',
      'kind',
      'date_from',
      'date_to',
      'special_open',
      'special_close',
      'archived_at',
    ],
    staff: ['created_by'],
  },
  delivery_zones: {
    none: [
      'id',
      'tenant_id',
      'delivery_time_minutes',
      'delivery_fee_cents',
      'min_order_cents',
      'archived_at',
    ],
    noneDespiteName: { name: DELIVERY_AREA, postal_code: DELIVERY_AREA },
  },
  delivery_zone_areas: {
    none: ['id', 'tenant_id', 'zone_id', 'archived_at'],
    noneDespiteName: { postal_code: DELIVERY_AREA, district: DELIVERY_AREA },
  },
};

// Die Felder des Entwurfs auf einem Rückruf-Zettel (`CallbackDraftSchema`), auch die in Anschrift und Positionen → Pfad im
// Bericht, oder der Grund, warum die Auskunft sie nicht einzeln zeigt.
type DraftField = { readonly shownAt: string } | { readonly notShown: string };
const DISH = { notShown: 'das Gericht zeigt die Auskunft nur als Zahl der Positionen (Q10)' };
export const CALLBACK_DRAFT_FIELDS: Readonly<Record<string, DraftField>> = {
  order_type: { notShown: 'Bestellart, keine Angabe zur Person' },
  items: { shownAt: 'callback_tickets[].item_count' },
  'items.item_id': DISH,
  'items.variant_id': DISH,
  'items.quantity': DISH,
  'items.option_ids': DISH,
  'items.choice_ids': DISH,
  'items.removed_ingredient_ids': DISH,
  contact_name: { shownAt: 'callback_tickets[].contact_name' },
  delivery_address: { notShown: 'steht Feld für Feld darunter' },
  'delivery_address.street': { shownAt: 'callback_tickets[].street' },
  'delivery_address.house_number': { shownAt: 'callback_tickets[].house_number' },
  'delivery_address.postal_code': { shownAt: 'callback_tickets[].postal_code' },
  'delivery_address.city_district': { shownAt: 'callback_tickets[].city_district' },
  'delivery_address.floor': { shownAt: 'callback_tickets[].floor' },
  delivery_address_remembered: { notShown: 'Merker, woher die gezeigte Anschrift stammt' },
};

export function columnsOf(table: TableColumns): readonly string[] {
  return [
    ...(table.none ?? []),
    ...Object.keys(table.noneDespiteName ?? {}),
    ...Object.keys(table.guest ?? {}),
    ...Object.keys(table.guestRowOnly ?? {}),
    ...Object.keys(table.guestShortLived ?? {}),
    ...Object.keys(table.guestUndecided ?? {}),
    ...(table.staff ?? []),
    ...(table.restaurant ?? []),
    ...(table.billing ?? []),
  ];
}

// Namen, die nach einer Person, einem Freitext oder einem Zugang klingen. Unter `none` fallen sie auf, damit niemand
// eine Rufnummer aus Gewohnheit als „keine Personendaten“ einträgt; ebenso JSON, dessen Felder die Spalte nicht verrät.
const SOUNDS_PERSONAL =
  /(?:^|_)(?:name|nickname|label|ip|text|city)$|_by$|phone|mobile|caller|contact|customer_id|conversation|email|street|house_number|postal_code|district|address|floor|latitude|longitude|birth|note|comment|reason|message|draft|payload|transcript|summary|user_agent|token|pin_|password/;

// Tabelle → Spalte → Typ, wie PostgreSQL ihn nennt.
export type Catalogue = Readonly<Record<string, Readonly<Record<string, string>>>>;

// Was zwischen Datenbank und Einordnung nicht stimmt, je Befund eine Zeile; leer heißt vollständig.
export function classificationProblems(catalogue: Catalogue, known: Classification): string[] {
  const problems: string[] = [];
  for (const [table, columns] of Object.entries(catalogue)) {
    const classified = columnsOf(known[table] ?? {});
    for (const column of Object.keys(columns)) {
      const times = classified.filter((name) => name === column).length;
      if (times === 0) problems.push(`${table}.${column}: ohne Einordnung`);
      if (times > 1) problems.push(`${table}.${column}: mehrfach eingeordnet`);
    }
  }
  for (const [table, entry] of Object.entries(known)) {
    const columns = catalogue[table] ?? {};
    for (const column of columnsOf(entry)) {
      if (columns[column] === undefined) problems.push(`${table}.${column}: gibt es nicht`);
    }
    for (const column of entry.none ?? []) {
      if (SOUNDS_PERSONAL.test(column)) {
        problems.push(`${table}.${column}: klingt nach Personendaten, steht aber unter none`);
      }
      if (/^jsonb?$/.test(columns[column] ?? '')) {
        problems.push(`${table}.${column}: trägt JSON, steht aber ohne Grund unter none`);
      }
    }
  }
  return problems;
}

// Tabellen, deren Zeilen der Löschweg zu einer Rufnummer entfernt.
export function erasedTables(known: Classification): string[] {
  return Object.entries(known)
    .filter(([, entry]) => entry.guest !== undefined || entry.guestRowOnly !== undefined)
    .map(([table]) => table);
}

// Alle Tabellen mit Zeilen eines Gastes: Nur sie darf die Laufzeitrolle löschen.
export function guestTables(known: Classification): string[] {
  const shortLived = Object.entries(known)
    .filter(([, entry]) => entry.guestShortLived !== undefined)
    .map(([table]) => table);
  return [...erasedTables(known), ...shortLived];
}

// Alle Werte an einem Pfad wie `orders[].note` oder `orders[].position_notes[]`.
export function valuesAt(report: unknown, path: string): readonly unknown[] {
  let found: readonly unknown[] = [report];
  for (const step of path.split('.')) {
    const isList = step.endsWith('[]');
    const key = isList ? step.slice(0, -2) : step;
    found = found.flatMap((node) => {
      const value: unknown =
        typeof node === 'object' && node !== null ? Reflect.get(node, key) : undefined;
      if (value === undefined) return [];
      return isList && Array.isArray(value) ? value : [value];
    });
  }
  return found;
}
