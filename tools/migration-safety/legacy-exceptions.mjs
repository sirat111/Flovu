// Alte Stellen, die die Prüfung „Umbauten nur hinzufügend“ meldet. Eingecheckte Migrationen werden nie geändert
// (.claude/rules/git.md); ihre Ausnahmen stehen deshalb hier, je mit Grund. Die Liste ist abgeschlossen: Sie gilt nur
// bis zur Migration LAST_LEGACY_MIGRATION, und ein Eintrag, der auf keine Stelle mehr passt, ist ein Fehler. Eine
// neue Migration begründet ihre Ausnahme in der Migration selbst.

// Journal-Datum dieser Migrationen: bis 2026-11-19; die Produktion läuft seit 2026-11-21 (docs/roadmap.md).
const BEFORE_PRODUCTION =
  'Entstand vor dem Produktionsstart: Es gab keinen Server mit einer vorigen Fassung, auf die ein Rückroll hätte zurückgehen können.';

/** @type {import('./migration-safety.mjs').LegacyException[]} */
export const LEGACY_EXCEPTIONS = [
  {
    file: '0004_worried_the_call.sql',
    rule: 'new-constraint',
    target: 'menu_item_variants.menu_item_variants_tenant_item_id_uq',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0005_spotty_virginia_dare.sql',
    rule: 'new-constraint',
    target: 'order_events.order_events_tenant_id_order_id_orders_tenant_id_id_fk',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0009_tiresome_wildside.sql',
    rule: 'new-constraint',
    target: 'users.users_tenant_single_owner_uq',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0010_harden_token_lookup.sql',
    rule: 'rls-stricter',
    target: 'devices.tenant_isolation',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0010_harden_token_lookup.sql',
    rule: 'rls-stricter',
    target: 'auth_sessions.tenant_isolation',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0010_harden_token_lookup.sql',
    rule: 'rls-stricter',
    target: 'invitations.tenant_isolation',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0012_menu_item_number.sql',
    rule: 'new-constraint',
    target: 'menu_items.menu_items_tenant_item_number_uq',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0017_manual_total.sql',
    rule: 'new-constraint',
    target: 'order_revisions.order_revisions_total_cents_computed_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0017_manual_total.sql',
    rule: 'new-constraint',
    target: 'orders.orders_total_cents_computed_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0018_manual_total_differs.sql',
    rule: 'new-constraint',
    target: 'order_revisions.order_revisions_manual_total_differs_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0018_manual_total_differs.sql',
    rule: 'new-constraint',
    target: 'orders.orders_manual_total_differs_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0019_menu_item_ingredients.sql',
    rule: 'new-constraint',
    target: 'order_items.order_items_credit_cents_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0020_order_time_raster.sql',
    rule: 'new-constraint',
    target: 'tenants.tenants_delivery_time_raster_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0020_order_time_raster.sql',
    rule: 'new-constraint',
    target: 'tenants.tenants_pickup_time_raster_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0020_order_time_raster.sql',
    rule: 'new-constraint',
    target: 'tenants.tenants_pickup_time_minutes_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0020_order_time_raster.sql',
    rule: 'new-constraint',
    target: 'tenants.tenants_preorder_highlight_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0021_order_requested_time.sql',
    rule: 'new-constraint',
    target: 'orders.orders_preorder_requested_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0023_menu_ingredient_commands.sql',
    rule: 'new-constraint',
    target: 'menu_item_ingredients.menu_item_ingredients_tenant_item_name_uq',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0024_delivery_zone_commands.sql',
    rule: 'drop-object',
    target: 'delivery_zone_areas_tenant_postal_district_uq',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0024_delivery_zone_commands.sql',
    rule: 'new-constraint',
    target: 'delivery_zone_areas.delivery_zone_areas_tenant_postal_district_uq',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0027_menu_option_commands.sql',
    rule: 'new-constraint',
    target: 'menu_options.menu_options_tenant_item_name_uq',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0028_delivery_zone_postal_code.sql',
    rule: 'new-constraint',
    target: 'delivery_zones.delivery_zones_tenant_name_uq',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0028_delivery_zone_postal_code.sql',
    rule: 'revoke',
    target: 'delivery_zone_areas',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0030_menu_category_commands.sql',
    rule: 'new-constraint',
    target: 'menu_categories.menu_categories_tenant_name_uq',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0031_menu_category_sizes.sql',
    rule: 'new-constraint',
    target: 'menu_item_variants.menu_item_variants_tenant_item_single_uq',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0031_menu_category_sizes.sql',
    rule: 'new-constraint',
    target: 'menu_item_variants.menu_item_variants_size_or_name_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0031_menu_category_sizes.sql',
    rule: 'revoke',
    target: 'menu_item_variants',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0034_menu_item_variants_active_size.sql',
    rule: 'new-constraint',
    target: 'menu_item_variants.menu_item_variants_tenant_item_size_active_uq',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0034_menu_item_variants_active_size.sql',
    rule: 'drop-constraint',
    target: 'menu_item_variants.menu_item_variants_tenant_item_size_uq',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0035_event_dispatch_scan.sql',
    rule: 'new-constraint',
    target: 'event_dispatch.event_dispatch_status_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0035_event_dispatch_scan.sql',
    rule: 'rls-stricter',
    target: 'event_dispatch.tenant_isolation',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0037_print_jobs.sql',
    rule: 'new-constraint',
    target: 'devices.devices_tenant_id_id_kind_uq',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0042_order_item_offer_snapshot.sql',
    rule: 'new-constraint',
    target: 'order_items.order_items_offer_snapshot_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0044_offer_holidays.sql',
    rule: 'new-constraint',
    target: 'offers.offers_days_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0044_offer_holidays.sql',
    rule: 'new-constraint',
    target: 'offers.offers_weekdays_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0045_offer_combos.sql',
    rule: 'new-constraint',
    target: 'offers.offers_tenant_id_id_kind_uq',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0045_offer_combos.sql',
    rule: 'new-constraint',
    target: 'offers.offers_combo_selection_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0046_order_combo_groups.sql',
    rule: 'new-constraint',
    target: 'order_items.order_items_tenant_offer_fk',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0046_order_combo_groups.sql',
    rule: 'new-constraint',
    target: 'order_items.order_items_offer_snapshot_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0046_order_combo_groups.sql',
    rule: 'new-constraint',
    target: 'order_items.order_items_offer_price_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0048_customer_erasure.sql',
    rule: 'new-constraint',
    target: 'order_customer_details.order_customer_details_tenant_customer_fk',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0049_retention_settings.sql',
    rule: 'new-constraint',
    target: 'tenants.tenants_customer_entry_retention_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0049_retention_settings.sql',
    rule: 'new-constraint',
    target: 'tenants.tenants_order_customer_data_retention_ck',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0049_retention_settings.sql',
    rule: 'rls-stricter',
    target: 'tenants.tenant_isolation',
    reason: BEFORE_PRODUCTION,
  },
  {
    file: '0051_printer_condition.sql',
    rule: 'new-constraint',
    target: 'devices.devices_printer_condition_at_ck',
    reason:
      'Vergleicht nur, ob Spalten gemeinsam leer sind, die diese Migration alle neu und leer anlegt; die vorige Fassung lässt sie leer und besteht.',
  },
  {
    file: '0051_printer_condition.sql',
    rule: 'new-constraint',
    target: 'devices.devices_printer_condition_reported_ck',
    reason:
      'Vergleicht nur, ob Spalten gemeinsam leer sind, die diese Migration alle neu und leer anlegt; die vorige Fassung lässt sie leer und besteht.',
  },
  {
    file: '0053_voice_agent_syncs.sql',
    rule: 'new-constraint',
    target: 'voice_agents.voice_agents_tenant_role_active_uq',
    reason:
      'Echte Verengung: höchstens ein aktiver Agent je Restaurant und Rolle. Die vorige Fassung hätte danach keinen zweiten aktiven Agenten anlegen können; das KI-Telefon war noch nicht in Betrieb.',
  },
  {
    file: '0054_voice_sync_scan.sql',
    rule: 'new-constraint',
    target: 'voice_agent_syncs.voice_agent_syncs_counts_ck',
    reason:
      'Gegenüber der ersetzten Regel kommt nur hold_count >= 0 dazu; die Spalte ist neu mit Vorgabewert 0, die vorige Fassung schreibt sie nicht.',
  },
  {
    file: '0054_voice_sync_scan.sql',
    rule: 'rls-stricter',
    target: 'voice_agent_syncs.tenant_isolation_select',
    reason:
      'Die Regel bekommt nur einen Zweig für einen neuen Schalter, den die vorige Fassung nie setzt; ohne ihn gilt sie unverändert.',
  },
  {
    file: '0057_operator_sign_in.sql',
    rule: 'required-column',
    target: 'operator_accounts.login_name',
    reason:
      'Echter Verstoß: Pflichtspalte ohne Vorgabewert. Eine Fassung vor dieser Migration hätte nach einem Rückroll nicht mehr in die Tabelle schreiben können. Die Tabelle war einen Tag alt (0055) und laut Migration auf dem Server leer; der Betreiber-Bereich hatte davor keine Anmeldung.',
  },
  {
    file: '0057_operator_sign_in.sql',
    rule: 'required-column',
    target: 'operator_accounts.password_hash',
    reason:
      'Echter Verstoß: Pflichtspalte ohne Vorgabewert. Eine Fassung vor dieser Migration hätte nach einem Rückroll nicht mehr in die Tabelle schreiben können. Die Tabelle war einen Tag alt (0055) und laut Migration auf dem Server leer; der Betreiber-Bereich hatte davor keine Anmeldung.',
  },
  {
    file: '0057_operator_sign_in.sql',
    rule: 'required-column',
    target: 'operator_accounts.totp_secret_enc',
    reason:
      'Echter Verstoß: Pflichtspalte ohne Vorgabewert. Eine Fassung vor dieser Migration hätte nach einem Rückroll nicht mehr in die Tabelle schreiben können. Die Tabelle war einen Tag alt (0055) und laut Migration auf dem Server leer; der Betreiber-Bereich hatte davor keine Anmeldung.',
  },
  {
    file: '0057_operator_sign_in.sql',
    rule: 'required-column',
    target: 'operator_accounts.credentials_changed_at',
    reason:
      'Echter Verstoß: Pflichtspalte ohne Vorgabewert. Eine Fassung vor dieser Migration hätte nach einem Rückroll nicht mehr in die Tabelle schreiben können. Die Tabelle war einen Tag alt (0055) und laut Migration auf dem Server leer; der Betreiber-Bereich hatte davor keine Anmeldung.',
  },
  {
    file: '0057_operator_sign_in.sql',
    rule: 'new-constraint',
    target: 'operator_accounts.operator_accounts_login_name_key',
    reason:
      'Gehört zu den Pflichtspalten derselben Migration und engt die Betreiber-Tabellen aus 0055 ein, die einen Tag alt und laut Migration auf dem Server leer waren; der Betreiber-Bereich hatte davor keine Anmeldung.',
  },
  {
    file: '0057_operator_sign_in.sql',
    rule: 'new-constraint',
    target: 'operator_accounts.operator_accounts_login_name_ck',
    reason:
      'Gehört zu den Pflichtspalten derselben Migration und engt die Betreiber-Tabellen aus 0055 ein, die einen Tag alt und laut Migration auf dem Server leer waren; der Betreiber-Bereich hatte davor keine Anmeldung.',
  },
  {
    file: '0057_operator_sign_in.sql',
    rule: 'new-constraint',
    target: 'operator_accounts.operator_accounts_totp_failures_ck',
    reason:
      'Gehört zu den Pflichtspalten derselben Migration und engt die Betreiber-Tabellen aus 0055 ein, die einen Tag alt und laut Migration auf dem Server leer waren; der Betreiber-Bereich hatte davor keine Anmeldung.',
  },
  {
    file: '0057_operator_sign_in.sql',
    rule: 'required-column',
    target: 'operator_audit_log.via',
    reason:
      'Echter Verstoß: Pflichtspalte ohne Vorgabewert. Eine Fassung vor dieser Migration hätte nach einem Rückroll nicht mehr in die Tabelle schreiben können. Die Tabelle war einen Tag alt (0055) und laut Migration auf dem Server leer; der Betreiber-Bereich hatte davor keine Anmeldung.',
  },
  {
    file: '0057_operator_sign_in.sql',
    rule: 'new-constraint',
    target: 'operator_audit_log.operator_audit_log_action_ck',
    reason:
      'Gehört zu den Pflichtspalten derselben Migration und engt die Betreiber-Tabellen aus 0055 ein, die einen Tag alt und laut Migration auf dem Server leer waren; der Betreiber-Bereich hatte davor keine Anmeldung.',
  },
  {
    file: '0057_operator_sign_in.sql',
    rule: 'new-constraint',
    target: 'operator_audit_log.operator_audit_log_account_ck',
    reason:
      'Gehört zu den Pflichtspalten derselben Migration und engt die Betreiber-Tabellen aus 0055 ein, die einen Tag alt und laut Migration auf dem Server leer waren; der Betreiber-Bereich hatte davor keine Anmeldung.',
  },
  {
    file: '0057_operator_sign_in.sql',
    rule: 'new-constraint',
    target: 'operator_audit_log.operator_audit_log_via_ck',
    reason:
      'Gehört zu den Pflichtspalten derselben Migration und engt die Betreiber-Tabellen aus 0055 ein, die einen Tag alt und laut Migration auf dem Server leer waren; der Betreiber-Bereich hatte davor keine Anmeldung.',
  },
  {
    file: '0059_voice_call_order_fixed.sql',
    rule: 'new-trigger',
    target: 'voice_calls.voice_calls_order_id_fixed',
    reason:
      'Der Auslöser weist nur das Ändern einer schon gesetzten order_id ab; die Spalte kam am selben Tag mit 0058, eine Fassung davor kennt sie nicht.',
  },
  {
    file: '0060_tenant_directory.sql',
    rule: 'new-constraint',
    target: 'operator_audit_log.operator_audit_log_customer_ck',
    reason:
      'Verlangt die neue Spalte nur für Handlungen, die erst diese Migration erlaubt; für alle bisherigen muss sie leer sein, und die vorige Fassung lässt sie leer.',
  },
  {
    file: '0062_voice_call_audit.sql',
    rule: 'rls-stricter',
    target: 'voice_agents.tenant_isolation_select',
    reason:
      'Die Regel bekommt nur einen Zweig für einen neuen Schalter, den die vorige Fassung nie setzt; ohne ihn gilt sie unverändert.',
  },
  {
    file: '0064_callback_number_once.sql',
    rule: 'replace',
    target: 'callback_tickets_fixed',
    reason:
      'Die ersetzte Funktion sperrt zusätzlich nur Änderungen an callback_phone; das Recht, diese Spalte zu ändern, vergibt erst diese Migration, die vorige Fassung konnte sie nie ändern.',
  },
  {
    file: '0065_operator_customer_access.sql',
    rule: 'new-constraint',
    target: 'operator_audit_log.operator_audit_log_customer_ck',
    reason:
      'Wie in 0060, um zwei Handlungen erweitert, die erst diese Migration erlaubt; für alle bisherigen ändert sich nichts.',
  },
  {
    file: '0067_operator_billing_details.sql',
    rule: 'new-constraint',
    target: 'operator_audit_log.operator_audit_log_changed_fields_ck',
    reason:
      'Verlangt die neue Spalte nur für die Handlung operator.billing_details_changed. Der Name stand seit 0060 in der festen Liste, aber im Stand vor dieser Migration schrieb kein Code diese Handlung (am Repo nachgesehen); die Tabelle operator_billing_details ist hier neu.',
  },
];
