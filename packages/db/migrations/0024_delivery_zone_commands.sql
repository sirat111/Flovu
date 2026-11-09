ALTER TABLE "delivery_zones" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (Q47): Die Pflege-Seite des Inhabers schreibt als fluvo_app, und die Grants kommen erst mit
-- dem Befehl. Zonen werden angelegt und nur spaltenweise geaendert; Entfernen heisst archivieren (`archived_at`),
-- weil Bestellungen per FK auf ihre Zone zeigen, deshalb kein DELETE. Ein Ort ist eine ganze Zeile ohne
-- Verweise: hinzufuegen oder loeschen, nie aendern. Das Protokoll haelt beides fest (`order_events`). Die
-- Abholzeit des Restaurants stellt der Inhaber auf derselben Seite um; nur diese Spalte von `tenants`.
-- ============================================================================

GRANT INSERT ON "delivery_zones" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("name", "delivery_time_minutes", "delivery_fee_cents", "min_order_cents", "archived_at") ON "delivery_zones" TO "fluvo_app";--> statement-breakpoint
GRANT INSERT, DELETE ON "delivery_zone_areas" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("pickup_time_minutes") ON "tenants" TO "fluvo_app";
