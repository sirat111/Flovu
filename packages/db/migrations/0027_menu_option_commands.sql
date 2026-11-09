CREATE UNIQUE INDEX "menu_options_tenant_item_name_uq" ON "menu_options" USING btree ("tenant_id","item_id",lower("name")) WHERE "menu_options"."archived_at" is null;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt: Die Pflege-Seite des Inhabers schreibt Extras als fluvo_app; die Grants kommen erst mit dem
-- Befehl (Migration 0004 gab nur SELECT). fluvo_app loescht keine Zeile eines Tenants: Ein Extra entfernen heisst
-- archivieren (`archived_at`), wiederherstellen setzt es zurueck. Name, Gericht und Reihenfolge eines Extras aendern
-- sich nie. Ein Aufpreis aendert nur seinen Betrag; Extra, Groesse und Gericht bleiben. Der partielle Index oben gibt
-- den Namen eines entfernten Extras wieder frei. Das Protokoll haelt jede Aenderung fest (`order_events`).
-- ============================================================================

GRANT INSERT ON "menu_options" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("archived_at") ON "menu_options" TO "fluvo_app";--> statement-breakpoint
GRANT INSERT ON "menu_option_variant_prices" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("surcharge_cents") ON "menu_option_variant_prices" TO "fluvo_app";
