CREATE UNIQUE INDEX "menu_item_ingredients_tenant_item_name_uq" ON "menu_item_ingredients" USING btree ("tenant_id","item_id",lower("name")) WHERE "menu_item_ingredients"."archived_at" is null;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0049 Punkt 8): Die Pflege-Seite des Inhabers schreibt als fluvo_app. Kein DELETE:
-- Entfernen heisst archivieren. Der partielle Index gibt den Namen einer entfernten Zutat wieder frei.
-- ============================================================================

GRANT INSERT, UPDATE ON "menu_item_ingredients" TO "fluvo_app";
