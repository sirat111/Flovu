CREATE TABLE "operator_billing_details" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"company_name" text NOT NULL,
	"street" text,
	"postal_code" text,
	"city" text,
	"country" text,
	"tax_number" text,
	"vat_id" text,
	"contact_name" text,
	"contact_email" text,
	"contact_phone" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operator_billing_details_company_name_ck" CHECK (company_name ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and company_name !~ '[\u0001-\u001f\u007f-\u009f]' and length(company_name) <= 200),
	CONSTRAINT "operator_billing_details_street_ck" CHECK (street ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and street !~ '[\u0001-\u001f\u007f-\u009f]' and length(street) <= 200),
	CONSTRAINT "operator_billing_details_postal_code_ck" CHECK (postal_code ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and postal_code !~ '[\u0001-\u001f\u007f-\u009f]' and length(postal_code) <= 20),
	CONSTRAINT "operator_billing_details_city_ck" CHECK (city ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and city !~ '[\u0001-\u001f\u007f-\u009f]' and length(city) <= 100),
	CONSTRAINT "operator_billing_details_country_ck" CHECK (country ~ '^[A-Z]{2}$'),
	CONSTRAINT "operator_billing_details_tax_number_ck" CHECK (tax_number ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and tax_number !~ '[\u0001-\u001f\u007f-\u009f]' and length(tax_number) <= 50),
	CONSTRAINT "operator_billing_details_vat_id_ck" CHECK (vat_id ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and vat_id !~ '[\u0001-\u001f\u007f-\u009f]' and length(vat_id) <= 50),
	CONSTRAINT "operator_billing_details_contact_name_ck" CHECK (contact_name ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and contact_name !~ '[\u0001-\u001f\u007f-\u009f]' and length(contact_name) <= 100),
	CONSTRAINT "operator_billing_details_contact_email_ck" CHECK (contact_email ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and contact_email !~ '[\u0001-\u001f\u007f-\u009f]' and length(contact_email) <= 254),
	CONSTRAINT "operator_billing_details_contact_phone_ck" CHECK (contact_phone ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and contact_phone !~ '[\u0001-\u001f\u007f-\u009f]' and length(contact_phone) <= 50),
	CONSTRAINT "operator_billing_details_version_ck" CHECK (version >= 1)
);
--> statement-breakpoint
ALTER TABLE "operator_audit_log" ADD COLUMN "changed_fields" text[];--> statement-breakpoint
ALTER TABLE "operator_billing_details" ADD CONSTRAINT "operator_billing_details_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant_directory"("tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operator_audit_log" ADD CONSTRAINT "operator_audit_log_changed_fields_ck" CHECK ((action = 'operator.billing_details_changed') = (changed_fields is not null));--> statement-breakpoint
ALTER TABLE "operator_audit_log" ADD CONSTRAINT "operator_audit_log_changed_fields_names_ck" CHECK (changed_fields is null or (array_ndims(changed_fields) is not distinct from 1 and array_lower(changed_fields, 1) = 1 and cardinality(changed_fields) <= 10 and changed_fields <@ array['company_name', 'street', 'postal_code', 'city', 'country', 'tax_number', 'vat_id', 'contact_name', 'contact_email', 'contact_phone']));--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0069, Nachtrag 2026-12-16): Rechte und Policies der Rechnungsdaten.
--
-- Die erste Tabelle mit Restaurant-Kennung, in die `fluvo_operator` selbst schreibt. Die Rolle liest alle Zeilen; anlegen
-- und aendern kann sie nur die Zeile des Kunden, den ihre Transaktion in `app.operator_customer_id` nennt. Ohne diese
-- Einstellung scheitert jedes Schreiben (bewusst ohne `missing_ok`). `app.tenant_id` spielt hier keine Rolle, und auf
-- Restaurant-Tabellen bleibt `fluvo_operator` ohne jedes Recht.
--
-- Spaltenrechte statt Tabellenrechten: Kennung und Anlagezeit sind nie aenderbar, ersten Stand und Anlagezeit setzt die
-- Datenbank. Kein Loeschen und kein Leeren, fuer keine Rolle. Die Eigentuemerin hat keine Policy und gibt das Aendern an
-- der eigenen Tabelle ab; `fluvo_app` und PUBLIC haben kein Recht.
-- ============================================================================
REVOKE ALL ON "operator_billing_details" FROM PUBLIC, "fluvo_app";--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "operator_billing_details" FROM CURRENT_USER;--> statement-breakpoint
ALTER TABLE "operator_billing_details" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "operator_billing_details" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "operator_read" ON "operator_billing_details"
	FOR SELECT
	TO "fluvo_operator"
	USING (true);--> statement-breakpoint
CREATE POLICY "operator_create" ON "operator_billing_details"
	FOR INSERT
	TO "fluvo_operator"
	WITH CHECK (tenant_id = current_setting('app.operator_customer_id')::uuid);--> statement-breakpoint
CREATE POLICY "operator_change" ON "operator_billing_details"
	FOR UPDATE
	TO "fluvo_operator"
	USING (tenant_id = current_setting('app.operator_customer_id')::uuid)
	WITH CHECK (tenant_id = current_setting('app.operator_customer_id')::uuid);--> statement-breakpoint
GRANT SELECT ON "operator_billing_details" TO "fluvo_operator";--> statement-breakpoint
GRANT INSERT ("tenant_id", "company_name", "street", "postal_code", "city", "country", "tax_number", "vat_id", "contact_name", "contact_email", "contact_phone") ON "operator_billing_details" TO "fluvo_operator";--> statement-breakpoint
GRANT UPDATE ("company_name", "street", "postal_code", "city", "country", "tax_number", "vat_id", "contact_name", "contact_email", "contact_phone", "version") ON "operator_billing_details" TO "fluvo_operator";--> statement-breakpoint

-- Protokoll: `fluvo_operator` fuegt zusaetzlich die Namen der geaenderten Felder ein (ADR 0071, Nachtrag 2026-12-16).
GRANT INSERT ("changed_fields") ON "operator_audit_log" TO "fluvo_operator";
