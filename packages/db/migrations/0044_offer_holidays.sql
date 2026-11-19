CREATE TABLE "offer_holidays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"holiday_date" date NOT NULL,
	"label" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "offer_holidays_label_ck" CHECK (label is null or (btrim(label) <> '' and char_length(label) <= 60))
);
--> statement-breakpoint
ALTER TABLE "offers" DROP CONSTRAINT "offers_weekdays_ck";--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "holidays" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "offer_holidays" ADD CONSTRAINT "offer_holidays_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "offer_holidays" ADD CONSTRAINT "offer_holidays_tenant_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE UNIQUE INDEX "offer_holidays_tenant_date_uq" ON "offer_holidays" USING btree ("tenant_id","holiday_date") WHERE "offer_holidays"."archived_at" is null;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_days_ck" CHECK (cardinality(weekdays) >= 1 or holidays);--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_weekdays_ck" CHECK (cardinality(weekdays) = 0
        or (array_ndims(weekdays) = 1
        and cardinality(weekdays) between 1 and 7
        and weekdays <@ array[0, 1, 2, 3, 4, 5, 6]
        and array_position(weekdays, null) is null
        and cardinality(array_positions(weekdays, 0)) <= 1
        and cardinality(array_positions(weekdays, 1)) <= 1
        and cardinality(array_positions(weekdays, 2)) <= 1
        and cardinality(array_positions(weekdays, 3)) <= 1
        and cardinality(array_positions(weekdays, 4)) <= 1
        and cardinality(array_positions(weekdays, 5)) <= 1
        and cardinality(array_positions(weekdays, 6)) <= 1));--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0065, Variante B): Ein Angebot gilt an seinen Wochentagen oder, wenn `holidays` gesetzt ist,
-- zusaetzlich an den Feiertagen, die der Inhaber je Restaurant als Datum eintraegt. Ein Angebot nur fuer Feiertage hat
-- keinen Wochentag; `offers_weekdays_ck` laesst deshalb die leere Menge zu (ihr `array_ndims` ist NULL und muss
-- ausdruecklich erlaubt werden), `offers_days_ck` verlangt einen Wochentag oder die Feiertage. Bestehende Angebote
-- bekommen `holidays = false` und haben mindestens einen Wochentag, die neuen CHECKs halten also fuer sie. Deshalb
-- stehen sie ohne NOT VALID und pruefen die bestehenden Zeilen sofort: `offers` ist klein (wenige Angebote je
-- Restaurant), und anders als ein Fremdschluessel liest ein CHECK keine andere Tabelle, laeuft also nicht an RLS auf.
--
-- `offer_holidays` ist eine eigene Tatsache neben `closures`: Ein Schliesstag schliesst den Tag, ein Feiertag hier sagt
-- nur, dass der Feiertagspreis gilt. Mandantentrennung wie bei den Angeboten (Migration 0041): RLS mit FORCE, Policy
-- auf `app.tenant_id`. Die Fremdschluessel sind NOT VALID wie in 0041: Ihre Zieltabellen tragen FORCE RLS, die Pruefung
-- bestehender Zeilen liefe ohne Tenant an der Policy auf. Die Tabelle ist neu und leer; fuer jede neue Zeile gelten
-- sie voll.
--
-- Rechte: Die Laufzeitrolle traegt Feiertage ein, liest sie und archiviert sie (`archived_at`); Datum, Bezeichnung und
-- Person bleiben, wie sie eingetragen wurden, geloescht wird nie. Am Angebot darf sie `holidays` aendern; das Anlegen
-- deckt das Tabellenrecht INSERT aus Migration 0043. Die Sicherungsrolle liest ueber `pg_read_all_data` und braucht
-- kein eigenes Recht.
-- ============================================================================
ALTER TABLE "offer_holidays" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "offer_holidays" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "offer_holidays"
	USING (tenant_id = current_setting('app.tenant_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON "offer_holidays" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("archived_at") ON "offer_holidays" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("holidays") ON "offers" TO "fluvo_app";
