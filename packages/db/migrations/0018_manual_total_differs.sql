-- Die CHECKs pruefen bestehende Zeilen sofort (ohne NOT VALID), bewusst: die Bestelltabellen sind im
-- Piloten klein. Bei echter Historie kuenftig NOT VALID und VALIDATE in einer eigenen Folgemigration.
ALTER TABLE "order_revisions" ADD CONSTRAINT "order_revisions_manual_total_differs_ck" CHECK (manual_total_cents is null or manual_total_cents <> subtotal_cents + coalesce(delivery_fee_cents, 0));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_manual_total_differs_ck" CHECK (manual_total_cents is null or manual_total_cents <> subtotal_cents + coalesce(delivery_fee_cents, 0));
