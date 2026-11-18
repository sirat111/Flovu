-- Die CHECKs pruefen bestehende Zeilen sofort (ohne NOT VALID), bewusst: Alle Bestandszeilen tragen in den neuen
-- Spalten NULL und bestehen sicher, und die Bestelltabellen sind im Piloten klein. Bei gewachsener Tabelle kuenftig
-- NOT VALID und VALIDATE in einer eigenen Folgemigration.
ALTER TABLE "order_items" ADD COLUMN "offer_id" uuid;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "offer_name_snapshot" text;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "list_price_cents" integer;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_tenant_offer_fk" FOREIGN KEY ("tenant_id","offer_id") REFERENCES "public"."offers"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_offer_snapshot_ck" CHECK ((offer_id is null) = (offer_name_snapshot is null)
        and (offer_id is null) = (list_price_cents is null));--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_offer_price_ck" CHECK (list_price_cents is null or unit_price_cents < list_price_cents);--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_offer_name_ck" CHECK (offer_name_snapshot is null or btrim(offer_name_snapshot) <> '');--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0065 Punkt 4): Angebotsstand einer Position, eingefroren wie Name und Einzelpreis.
--
-- Die drei Spalten sind ohne Angebot NULL; bestehende Positionen bleiben unveraendert, und die CHECKs halten fuer
-- sie. Der Fremdschluessel ist NOT VALID wie in 0013 und 0041: `order_items` und `offers` tragen FORCE RLS, die
-- Pruefung der bestehenden Zeilen liefe ohne Tenant an der Policy auf. Bestehende Zeilen haben keine Angebots-ID; fuer
-- jede neue Zeile gilt der Fremdschluessel voll.
--
-- Rechte: keine Aenderung. `fluvo_app` hat auf `order_items` nur SELECT und INSERT auf Tabellenebene (0002), also
-- duerfen die neuen Spalten beim Anlegen einer Fassung geschrieben, aber nie geaendert werden (ADR 0022 Punkt 1).
-- ============================================================================
