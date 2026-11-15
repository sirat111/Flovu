-- Das Inhaber-Protokoll nennt auch das „Gesehen“ an einer unvollstaendig gespeicherten Bestellung
-- (`order.incomplete_reviewed`, ADR 0041). Der Teilindex aus 0029 muss genau die Bestell-Arten des Protokolls tragen,
-- Wort fuer Wort wie die Abfrage (`LOGGED_ORDER_EVENTS`), sonst nimmt der Planer ihn nicht; eine Teilindex-Bedingung
-- laesst sich nicht aendern, deshalb neu anlegen. Ohne CONCURRENTLY, bewusst wie in 0029: das Event-Log ist im
-- Piloten klein, der kurze Schreib-Lock faellt nicht ins Gewicht.
DROP INDEX "order_events_tenant_owner_log_idx";--> statement-breakpoint
CREATE INDEX "order_events_tenant_owner_log_idx" ON "order_events" USING btree ("tenant_id","occurred_at","id") WHERE order_id is null or type in ('order.cancelled', 'order.amended', 'order.ended_unpaid', 'order.incomplete_reviewed') or (type = 'order.created' and payload @> '{"manual_total": true}'::jsonb);
