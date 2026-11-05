-- Zeitraster und Hervorhebung je Restaurant (ADR 0019) und die zugesagte Dauer einer Bestellung (FA-05). Die
-- Rechte auf `tenants` bleiben unveraendert: fluvo_app liest die Einstellungen nur, die Oberflaeche des Inhabers
-- kommt spaeter. Die CHECKs pruefen bestehende Zeilen sofort; die Spalten sind neu und tragen ihre Standardwerte.
ALTER TABLE "orders" ADD COLUMN "confirmed_minutes" integer;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "delivery_time_step_minutes" integer DEFAULT 15 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "delivery_time_max_minutes" integer DEFAULT 120 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "pickup_time_step_minutes" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "pickup_time_max_minutes" integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "pickup_time_minutes" integer DEFAULT 20 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "preorder_highlight_minutes" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_confirmed_minutes_ck" CHECK (confirmed_minutes > 0);--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_delivery_time_raster_ck" CHECK (delivery_time_step_minutes > 0 and delivery_time_max_minutes >= delivery_time_step_minutes);--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_pickup_time_raster_ck" CHECK (pickup_time_step_minutes > 0 and pickup_time_max_minutes >= pickup_time_step_minutes);--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_pickup_time_minutes_ck" CHECK (pickup_time_minutes > 0);--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_preorder_highlight_ck" CHECK (preorder_highlight_minutes >= 0);
