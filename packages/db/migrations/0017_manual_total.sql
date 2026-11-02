-- Die CHECKs pruefen bestehende Zeilen sofort (ohne NOT VALID), bewusst: die Bestelltabellen sind im
-- Piloten klein. Bei echter Historie kuenftig NOT VALID und VALIDATE in einer eigenen Folgemigration.
ALTER TABLE "order_revisions" ADD COLUMN "manual_total_cents" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "manual_total_cents" integer;--> statement-breakpoint
ALTER TABLE "order_revisions" ADD CONSTRAINT "order_revisions_manual_total_cents_ck" CHECK (manual_total_cents >= 0);--> statement-breakpoint
ALTER TABLE "order_revisions" ADD CONSTRAINT "order_revisions_manual_total_payable_ck" CHECK (manual_total_cents is null or manual_total_cents = total_cents);--> statement-breakpoint
ALTER TABLE "order_revisions" ADD CONSTRAINT "order_revisions_total_cents_computed_ck" CHECK (manual_total_cents is not null or total_cents = subtotal_cents + coalesce(delivery_fee_cents, 0));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_manual_total_cents_ck" CHECK (manual_total_cents >= 0);--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_manual_total_payable_ck" CHECK (manual_total_cents is null or manual_total_cents = total_cents);--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_total_cents_computed_ck" CHECK (manual_total_cents is not null or total_cents = subtotal_cents + coalesce(delivery_fee_cents, 0));--> statement-breakpoint
-- Gesamtpreis von Hand (ADR 0046, ADR 0048): amendOrder leert ihn am Kopf; order_revisions bleibt nur anzufuegen.
GRANT UPDATE ("manual_total_cents") ON "orders" TO "fluvo_app";
