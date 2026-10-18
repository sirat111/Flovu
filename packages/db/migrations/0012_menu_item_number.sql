ALTER TABLE "menu_items" ADD COLUMN "item_number" text;--> statement-breakpoint
CREATE UNIQUE INDEX "menu_items_tenant_item_number_uq" ON "menu_items" USING btree ("tenant_id",lower("item_number")) WHERE "menu_items"."item_number" is not null;

-- ============================================================================
-- Von Hand ergaenzt (AP-032, E1): Artikelnummer optional (NULL = keine Nummer),
-- eindeutig je Tenant OHNE Gross/klein ("23A" = "23a") ueber den partiellen
-- Index auf lower(item_number). `createMenuItem` erkennt die Verletzung genau
-- dieses Index-Namens und meldet `item_number_taken`. Rechte unveraendert:
-- die neue Spalte erbt die Tabellenrechte von menu_items (Migration 0001).
-- ============================================================================
