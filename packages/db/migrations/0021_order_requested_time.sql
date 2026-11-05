-- Wunschzeit einer Vorbestellung (FA-05 1c). Bestehende Zeilen tragen is_preorder = false und erfuellen die CHECKs.
ALTER TABLE "orders" ADD COLUMN "requested_time" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_preorder_requested_ck" CHECK (is_preorder = (requested_time is not null));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_time_exclusive_ck" CHECK (confirmed_minutes is null or requested_time is null);
