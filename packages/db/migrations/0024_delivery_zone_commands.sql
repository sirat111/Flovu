DROP INDEX "delivery_zone_areas_tenant_postal_district_uq";--> statement-breakpoint
ALTER TABLE "delivery_zone_areas" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "delivery_zones" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_zone_areas_tenant_postal_district_uq" ON "delivery_zone_areas" USING btree ("tenant_id",replace("postal_code", ' ', ''),lower(trim(coalesce("district", '')))) WHERE "delivery_zone_areas"."archived_at" is null;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (Q47): Die Pflege-Seite des Inhabers schreibt als fluvo_app, und die Grants kommen erst mit
-- dem Befehl. fluvo_app loescht keine Zeile eines Tenants: Entfernen heisst archivieren (`archived_at`), bei
-- Zonen (Bestellungen zeigen per FK auf sie) wie bei Orten. Der Unique-Index „ein Ort hoechstens einer Zone" gilt
-- deshalb nur fuer nicht archivierte Orte; ein entfernter Ort laesst sich wieder anlegen. Zonen werden nur
-- spaltenweise geaendert, Orte nur archiviert (PLZ, Ortsteil und Zone bleiben). Das Protokoll haelt jede Aenderung
-- fest (`order_events`). Die Abholzeit des Restaurants stellt der Inhaber auf derselben Seite um; nur diese
-- Spalte von `tenants`.
-- ============================================================================

GRANT INSERT ON "delivery_zones" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("name", "delivery_time_minutes", "delivery_fee_cents", "min_order_cents", "archived_at") ON "delivery_zones" TO "fluvo_app";--> statement-breakpoint
GRANT INSERT ON "delivery_zone_areas" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("archived_at") ON "delivery_zone_areas" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("pickup_time_minutes") ON "tenants" TO "fluvo_app";
