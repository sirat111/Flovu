-- Teilindex fuer das Inhaber-Protokoll mit Bestell-Ereignissen (Storno, Aenderung, Ende ohne Uebergabe, Anlage mit
-- Gesamtpreis von Hand). Ohne CONCURRENTLY, bewusst: das Event-Log ist im Piloten klein, der kurze Schreib-Lock beim
-- Anlegen faellt nicht ins Gewicht (wie die CHECKs in 0017). Bei echter Historie kuenftig CONCURRENTLY in einer
-- eigenen Migration ohne Transaktion.
CREATE INDEX "order_events_tenant_owner_log_idx" ON "order_events" USING btree ("tenant_id","occurred_at","id") WHERE order_id is null or type in ('order.cancelled', 'order.amended', 'order.ended_unpaid') or (type = 'order.created' and payload @> '{"manual_total": true}'::jsonb);