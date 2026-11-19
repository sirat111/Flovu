-- Erfundene Testdaten für `pnpm check:restore`: zwei Restaurants mit je drei Einträgen im Protokoll.
-- Läuft als Superuser im Wegwerf-Datenbank-Container (die Zeilen-Sicherheit greift für ihn nicht).
-- Namen und Inhalte sind erkennbar unecht; das Werkzeug prüft, dass keiner davon in seiner Ausgabe steht.
begin;

insert into tenants (id, name, timezone) values
  ('7e570000-0000-4000-8000-00000000a001', 'Rueckspiel-Testlokal Ost (erfunden)', 'Europe/Berlin'),
  ('7e570000-0000-4000-8000-00000000b001', 'Rueckspiel-Testlokal West (erfunden)', 'Europe/Vienna');

insert into order_events (tenant_id, type, payload, actor, occurred_at) values
  ('7e570000-0000-4000-8000-00000000a001', 'restore_check.seeded', '{"marker": "rueckspiel-ost-1"}', 'restore-check', '2026-01-05T10:00:00Z'),
  ('7e570000-0000-4000-8000-00000000a001', 'restore_check.seeded', '{"marker": "rueckspiel-ost-2"}', 'restore-check', '2026-01-05T10:01:00Z'),
  ('7e570000-0000-4000-8000-00000000a001', 'restore_check.seeded', '{"marker": "rueckspiel-ost-3"}', 'restore-check', '2026-01-05T10:02:00Z'),
  ('7e570000-0000-4000-8000-00000000b001', 'restore_check.seeded', '{"marker": "rueckspiel-west-1"}', 'restore-check', '2026-01-05T11:00:00Z'),
  ('7e570000-0000-4000-8000-00000000b001', 'restore_check.seeded', '{"marker": "rueckspiel-west-2"}', 'restore-check', '2026-01-05T11:01:00Z'),
  ('7e570000-0000-4000-8000-00000000b001', 'restore_check.seeded', '{"marker": "rueckspiel-west-3"}', 'restore-check', '2026-01-05T11:02:00Z');

commit;
