-- Rueckruf-Zettel (ADR 0074), dazu die neue Zielart im Loeschregister (ADR 0066).
--
-- Reihenfolge der Sperren: `orders` -> `deletion_log` -> `tenants`, jede wegen eines Fremdschluessels oder
-- der neuen Bedingung. Eine Verklemmung mit laufenden Bestellungen loeste PostgreSQL erst nach `deadlock_timeout` (1 s)
-- auf; darum gilt fuer diesen Umbau eine Sperrfrist von 500 ms wie in 0058: Der Umbau gibt zuerst nach (55P03), ist
-- ganz zurueckgerollt, und der Laeufer meldet ihn als wiederholbar. Am Ende dieser Datei gilt wieder die Frist des
-- Laeufers. Laeuft im selben Umbau eine Migration davor, die `tenants` schon haelt, gilt die Reihenfolge nicht; auch dann
-- gibt der Umbau nach 500 ms nach.
SET LOCAL lock_timeout = '500ms';--> statement-breakpoint
CREATE TABLE "callback_tickets" (
	"tenant_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"conversation_ref" uuid NOT NULL,
	"reason" text NOT NULL,
	"callback_phone" text,
	"callback_phone_key" text,
	"draft" jsonb,
	"incomplete" boolean NOT NULL,
	"order_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "callback_tickets_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "callback_tickets_tenant_conversation_uq" UNIQUE("tenant_id","conversation_ref"),
	CONSTRAINT "callback_tickets_reason_ck" CHECK (reason in ('asked_for_human', 'discount', 'change_or_cancel', 'complaint', 'order_status', 'allergy', 'area_exception', 'minimum_exception', 'not_understood', 'language', 'large_order', 'technical', 'preorder_too_far', 'other')),
	CONSTRAINT "callback_tickets_phone_key_ck" CHECK ((callback_phone is null) = (callback_phone_key is null) and (callback_phone_key is null or callback_phone_key ~ '^[0-9]{1,20}$')),
	CONSTRAINT "callback_tickets_draft_ck" CHECK (draft is null or (order_id is null and jsonb_typeof(draft) = 'object' and not (draft ?| array['note', 'contact_phone']) and not jsonb_path_exists(draft, '$.items[*].note'))),
	CONSTRAINT "callback_tickets_resolved_ck" CHECK (resolved_at is null or resolved_at >= created_at)
);--> statement-breakpoint
ALTER TABLE "callback_tickets" ADD CONSTRAINT "callback_tickets_tenant_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."orders"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE INDEX "callback_tickets_tenant_phone_key_idx" ON "callback_tickets" USING btree ("tenant_id","callback_phone_key") WHERE callback_phone_key is not null;--> statement-breakpoint
CREATE INDEX "callback_tickets_tenant_order_idx" ON "callback_tickets" USING btree ("tenant_id","order_id") WHERE order_id is not null;--> statement-breakpoint
ALTER TABLE "deletion_log" DROP CONSTRAINT "deletion_log_target_kind_ck";--> statement-breakpoint
ALTER TABLE "deletion_log" ADD CONSTRAINT "deletion_log_target_kind_ck" CHECK (target_kind in ('customer', 'order_details', 'order_notes', 'callback_ticket'));--> statement-breakpoint
-- ============================================================================
-- Von Hand ergaenzt (ADR 0074).
--
-- Beide Fremdschluessel sind NOT VALID wie in 0047 und 0056: Ihre Ziele tragen FORCE RLS, die Pruefung bestehender Zeilen
-- liefe ohne Tenant an der Policy auf. Die Tabelle ist neu und leer; fuer jede neue Zeile gelten sie voll.
--
-- "callback_tickets" traegt Rufnummer, Name und Adresse (Klasse a, ADR 0016). Je Gespraech gibt es hoechstens einen
-- Zettel. Mandantentrennung wie bei jeder Tenant-Tabelle: RLS mit FORCE, Policies je Befehl auf `app.tenant_id`; ohne
-- Tenant scheitert die Abfrage laut (42704). Die Laufzeitrolle
-- aendert nur die Bestellung, den Entwurf (er wird geleert, sobald die Bestellung besteht), den Zeitpunkt „erledigt“ und
-- den Suchschluessel (mit einer neuen Ortsvorwahl, Migration 0061); Grund, Rufnummer und Gespraech bleiben, wie sie
-- entstanden. DELETE braucht sie fuer den Loeschweg, immer die ganze Zeile.
--
-- Erledigt bleibt erledigt, und die Bestellung wird einmal gesetzt: Das haelt ein Trigger nach dem Muster von 0059, keine
-- Policy. Eine Policy sieht beim UPDATE die alte Zeile nicht neben der neuen, und sie sperrte auch den Suchschluessel
-- erledigter Zettel, ueber den Auskunft und Loeschung sie finden.
--
-- `deletion_log` nimmt die Zielart `callback_ticket` an: je geloeschtem Zettel ein Eintrag mit seiner Kennung.
-- ============================================================================
ALTER TABLE "callback_tickets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "callback_tickets" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation_select" ON "callback_tickets" FOR SELECT
	USING (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation_insert" ON "callback_tickets" FOR INSERT
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation_update" ON "callback_tickets" FOR UPDATE
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation_delete" ON "callback_tickets" FOR DELETE
	USING (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "callback_tickets" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("order_id", "draft", "resolved_at", "callback_phone_key") ON "callback_tickets" TO "fluvo_app";--> statement-breakpoint
CREATE FUNCTION "public"."callback_tickets_fixed"() RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF OLD.order_id IS NOT NULL AND NEW.order_id IS DISTINCT FROM OLD.order_id THEN
    RAISE EXCEPTION 'callback_tickets.order_id is set once and never changed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.resolved_at IS NOT NULL AND (
    NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
    OR NEW.order_id IS DISTINCT FROM OLD.order_id
    OR NEW.draft IS DISTINCT FROM OLD.draft
  ) THEN
    RAISE EXCEPTION 'a resolved callback ticket is never changed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."callback_tickets_fixed"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "callback_tickets_fixed"
  BEFORE UPDATE ON "callback_tickets"
  FOR EACH ROW EXECUTE FUNCTION "public"."callback_tickets_fixed"();--> statement-breakpoint
ALTER TABLE "callback_tickets" ADD CONSTRAINT "callback_tickets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
