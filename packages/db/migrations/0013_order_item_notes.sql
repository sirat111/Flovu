CREATE TABLE "order_item_notes" (
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"position_no" integer NOT NULL,
	"note" text NOT NULL,
	CONSTRAINT "order_item_notes_pk" PRIMARY KEY("tenant_id","order_id","revision","position_no"),
	CONSTRAINT "order_item_notes_note_length_ck" CHECK (char_length(note) between 1 and 140),
	CONSTRAINT "order_item_notes_revision_ck" CHECK (revision > 0),
	CONSTRAINT "order_item_notes_position_no_ck" CHECK (position_no > 0)
);
--> statement-breakpoint
ALTER TABLE "order_item_notes" ADD CONSTRAINT "order_item_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "order_item_notes" ADD CONSTRAINT "order_item_notes_position_fk" FOREIGN KEY ("tenant_id","order_id","revision","position_no") REFERENCES "public"."order_items"("tenant_id","order_id","revision","position_no") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (AP-032, ADR 0016, [FEST 6/7/8]): Row-Level-Security,
-- Policy und exakte Rechte in DERSELBEN Migration wie die neue Tabelle. FORCE
-- gilt auch fuer den Eigentuemer. Keine DEFAULT PRIVILEGES.
--
--   order_item_notes (Klasse a): Positionsnotiz je Fassung und Position. Nur
--               SELECT/INSERT fuer fluvo_app — eine Aenderung schreibt die
--               Notizen der neuen Fassung, nie wird eine Zeile umgeschrieben.
--               Endgueltiges Loeschen nur ueber den Betreiber-Pfad als ganze
--               Zeile (wie order_customer_details), nicht ueber die Laufzeitrolle.
--
-- Der zusammengesetzte FK zeigt auf die Positions-Eindeutigkeit von order_items
-- (tenant_id, order_id, revision, position_no): keine Notiz ohne Position
-- derselben Fassung, und ueber tenant_id zugleich die Mandanten-Wand.
--
-- WARUM NOT VALID an beiden FKs: tenants und order_items tragen FORCE ROW LEVEL
-- SECURITY; der Validierungs-Scan joint sie ohne app.tenant_id und scheitert
-- mit 42704. NOT VALID ueberspringt nur den Scan der (leeren) neuen Tabelle;
-- der FK wird bei jedem kuenftigen INSERT/UPDATE voll erzwungen (Muster
-- 0002–0009).
-- ============================================================================

ALTER TABLE "order_item_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_item_notes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "order_item_notes"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

GRANT SELECT, INSERT ON "order_item_notes" TO "fluvo_app";
