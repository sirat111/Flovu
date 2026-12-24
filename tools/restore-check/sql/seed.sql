-- Erfundene Testdaten für `pnpm check:restore`: zwei Restaurants mit je drei Einträgen im Protokoll, das erste auch im
-- Verzeichnis des Betreibers, mit Rechnungsdaten, mit einer Vertrags-Fassung und mit zwei Kundeneinträgen (einen davon
-- löscht das nachgeholte Löschregister, der andere muss bleiben).
-- Läuft als Superuser im Wegwerf-Datenbank-Container (die Zeilen-Sicherheit greift für ihn nicht).
-- Namen und Inhalte sind erkennbar unecht; das Werkzeug prüft, dass keiner davon in seiner Ausgabe steht.
begin;

insert into tenants (id, name, timezone) values
  ('7e570000-0000-4000-8000-00000000a001', 'Rueckspiel-Testlokal Ost (erfunden)', 'Europe/Berlin'),
  ('7e570000-0000-4000-8000-00000000b001', 'Rueckspiel-Testlokal West (erfunden)', 'Europe/Vienna');

insert into tenant_directory (tenant_id, name, created_at) values
  ('7e570000-0000-4000-8000-00000000a001', 'Rueckspiel-Testlokal Ost (erfunden)', '2026-01-05T09:00:00Z');

insert into operator_billing_details
  (tenant_id, company_name, street, postal_code, city, country, tax_number, vat_id, contact_name, contact_email,
   contact_phone, version) values
  ('7e570000-0000-4000-8000-00000000a001', 'Rueckspiel-Firma Ost (erfunden)', 'Rueckspiel-Weg 1', '00000',
   'Musterstadt (erfunden)', 'DE', '00/000/00000', null, 'Erika Beispiel (erfunden)', 'rueckspiel@example.invalid',
   '+49 30 23125 001', 3);

-- Siebenstellige Beträge als Suchmarken, wie in den Tests des Vertrags.
insert into operator_contract_versions
  (tenant_id, version_no, valid_from, status, commission_rate_bp, setup_fee_cents, minimum_cents, base_price_cents,
   kitchen_price_cents, kitchen_station_price_cents, kitchen_station_count, driver_price_cents, website_price_cents,
   phone_ai_price_cents, whatsapp_price_cents, created_at) values
  ('7e570000-0000-4000-8000-00000000a001', 1, '2026-01-05', 'active', 123, 9876501, 7654301, 8765401, 0, null, null,
   null, null, 0, null, '2026-01-05T09:30:00Z');

insert into customers (id, tenant_id, phone_display, phone_key, name, consent_logged_at) values
  ('7e570000-0000-4000-8000-00000000c001', '7e570000-0000-4000-8000-00000000a001', '+49 30 23125 002', '03023125002',
   'Rueckspiel-Kundin (erfunden)', '2026-01-05T09:40:00Z'),
  ('7e570000-0000-4000-8000-00000000c002', '7e570000-0000-4000-8000-00000000a001', '+49 30 23125 003', '03023125003',
   'Rueckspiel-Kunde (erfunden)', '2026-01-05T09:41:00Z');

insert into order_events (tenant_id, type, payload, actor, occurred_at) values
  ('7e570000-0000-4000-8000-00000000a001', 'restore_check.seeded', '{"marker": "rueckspiel-ost-1"}', 'restore-check', '2026-01-05T10:00:00Z'),
  ('7e570000-0000-4000-8000-00000000a001', 'restore_check.seeded', '{"marker": "rueckspiel-ost-2"}', 'restore-check', '2026-01-05T10:01:00Z'),
  ('7e570000-0000-4000-8000-00000000a001', 'restore_check.seeded', '{"marker": "rueckspiel-ost-3"}', 'restore-check', '2026-01-05T10:02:00Z'),
  ('7e570000-0000-4000-8000-00000000b001', 'restore_check.seeded', '{"marker": "rueckspiel-west-1"}', 'restore-check', '2026-01-05T11:00:00Z'),
  ('7e570000-0000-4000-8000-00000000b001', 'restore_check.seeded', '{"marker": "rueckspiel-west-2"}', 'restore-check', '2026-01-05T11:01:00Z'),
  ('7e570000-0000-4000-8000-00000000b001', 'restore_check.seeded', '{"marker": "rueckspiel-west-3"}', 'restore-check', '2026-01-05T11:02:00Z');

commit;
