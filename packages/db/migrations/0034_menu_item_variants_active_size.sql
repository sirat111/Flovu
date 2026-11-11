-- ============================================================================
-- Von Hand geordnet und ergaenzt (ADR 0054 Nachtrag): Eindeutig ist nur noch der aktive Preis je Gericht und Groesse.
-- Archivierte Zeilen derselben Groesse duerfen daneben stehen (nach Umwandeln eines Einheitspreises oder Umhaengen hin
-- und zurueck). Erst entsteht der Teil-Index, dann faellt der Constraint: Dazwischen ist die Eindeutigkeit nie offen.
-- Der Einheitspreis bleibt hoechstens eine Zeile je Gericht (`menu_item_variants_tenant_item_single_uq`, unveraendert).
-- Ohne CONCURRENTLY, bewusst (wie 0029): Die Preise sind im Piloten wenige Zeilen, der kurze Schreib-Lock beim Anlegen
-- faellt nicht ins Gewicht, und so bleiben Index und Drop in einer Transaktion.
-- ============================================================================

CREATE UNIQUE INDEX "menu_item_variants_tenant_item_size_active_uq" ON "menu_item_variants" USING btree ("tenant_id","item_id","size_id") WHERE "menu_item_variants"."archived_at" is null;--> statement-breakpoint
ALTER TABLE "menu_item_variants" DROP CONSTRAINT "menu_item_variants_tenant_item_size_uq";--> statement-breakpoint

-- Rechte: Umwandeln setzt die Groesse und leert den Namen (Groesse und Name schliessen sich aus), Umhaengen setzt die
-- Groesse der neuen Kategorie. Zusaetzlich zu Preis und Archiv aus 0031; Gericht, Tenant und ID bleiben fest.
GRANT UPDATE ("size_id", "name") ON "menu_item_variants" TO "fluvo_app";
