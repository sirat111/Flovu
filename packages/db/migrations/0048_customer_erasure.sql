CREATE TABLE "deletion_log" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "deletion_log_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"tenant_id" uuid NOT NULL,
	"target_kind" text NOT NULL,
	"target_id" uuid NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "deletion_log_target_kind_ck" CHECK (target_kind in ('customer', 'order_details', 'order_notes'))
);
--> statement-breakpoint
ALTER TABLE "deletion_log" ADD CONSTRAINT "deletion_log_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "order_customer_details" DROP CONSTRAINT "order_customer_details_tenant_customer_fk";--> statement-breakpoint
ALTER TABLE "order_customer_details" ADD CONSTRAINT "order_customer_details_tenant_customer_fk" FOREIGN KEY ("tenant_id","customer_id") REFERENCES "public"."customers"("tenant_id","id") ON DELETE SET NULL ("customer_id") ON UPDATE no action NOT VALID;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0066 Abschnitte 4 und 7): Loeschweg und Loeschregister.
--
-- `deletion_log` haelt je geloeschtem Ziel einen Eintrag, geschrieben im selben Schritt wie die Loeschung: nur interne
-- Kennungen, kein Personendatum und kein Rufnummern-Hash. `seq` vergibt die Datenbank (GENERATED ALWAYS, die
-- Laufzeitrolle kann sie nicht setzen); in dieser Reihenfolge schiebt der Sicherungs-Container die Eintraege spaeter zum
-- zweiten Ort. Mandantentrennung wie bei jeder Tenant-Tabelle: RLS mit FORCE, Policy auf `app.tenant_id`. Die
-- Laufzeitrolle darf nur anfuegen (INSERT ohne RETURNING), nie lesen, aendern oder loeschen: Der Kern liest das Register
-- nicht, und die Nummer laeuft ueber alle Restaurants, ein Restaurant soll an ihr nichts ueber die anderen ablesen. Die
-- Sicherungsrolle liest ueber `pg_read_all_data` und braucht kein eigenes Recht.
--
-- Der Verweis der Bestellung auf den Kundeneintrag wird neu angelegt, damit „nur den Kundeneintrag loeschen" geht: Beim
-- Loeschen des Eintrags leert er nur `customer_id` (SET NULL mit Spaltenliste, PostgreSQL 15+), nie `tenant_id`; die
-- Bestellung behaelt ihre Daten bis zur Frist. NOT VALID wie in 0047: Die Pruefung bestehender Zeilen liefe ohne Tenant
-- an der Policy der Zieltabelle auf; fuer jede neue oder geaenderte Zeile gilt der Verweis voll.
--
-- Loeschen darf die Laufzeitrolle genau die Personendaten der Klasse a (ADR 0016 Punkt 3): Kundeneintrag, Kundendaten
-- der Bestellung und Positionsnotizen, jeweils als ganze Zeile und nur ueber die eine Kern-Funktion `eraseCustomerData`.
-- Belege, Protokolle und Kassendaten bleiben ohne DELETE (Test: rls-catalogue.db.test.ts).
-- ============================================================================
ALTER TABLE "deletion_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "deletion_log" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "deletion_log"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT INSERT ON "deletion_log" TO "fluvo_app";--> statement-breakpoint
GRANT DELETE ON "customers" TO "fluvo_app";--> statement-breakpoint
GRANT DELETE ON "order_customer_details" TO "fluvo_app";--> statement-breakpoint
GRANT DELETE ON "order_item_notes" TO "fluvo_app";
