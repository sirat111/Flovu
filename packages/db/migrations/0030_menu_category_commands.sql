ALTER TABLE "menu_categories" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "menu_categories_tenant_name_uq" ON "menu_categories" USING btree ("tenant_id",lower("name")) WHERE "menu_categories"."archived_at" is null;

-- ============================================================================
-- Von Hand ergaenzt: Kategorien pflegt der Inhaber als fluvo_app. Die Rechte liegen seit Migration 0001 (SELECT,
-- INSERT, UPDATE; kein DELETE). Entfernen heisst archivieren (`archived_at`), so wie bei Gerichten, Extras und Zonen:
-- Das Protokoll nennt eine entfernte Kategorie weiter beim Namen. Der Kern entfernt nur eine Kategorie ohne Gerichte,
-- auch ohne von der Karte genommene, damit ein wiederhergestelltes Gericht seine Kategorie wiederfindet. Der partielle
-- Index oben gibt den Namen einer entfernten Kategorie wieder frei.
-- ============================================================================
