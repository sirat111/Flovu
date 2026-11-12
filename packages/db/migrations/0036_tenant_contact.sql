ALTER TABLE "tenants" ADD COLUMN "street_line" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "postal_code" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_street_line_ck" CHECK (street_line is null or (street_line ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and length(street_line) <= 200));--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_postal_code_ck" CHECK (postal_code is null or (postal_code ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and length(postal_code) <= 20));--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_city_ck" CHECK (city is null or (city ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and length(city) <= 100));--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_phone_ck" CHECK (phone is null or (phone ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and length(phone) <= 50));--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt: Adresse und Telefon des Restaurants (Bon-Fuss) pflegt der Inhaber im Profil und schreibt dabei
-- als fluvo_app. Nur diese vier Spalten von `tenants`; die RLS-Policy der Tabelle haelt die Aenderung beim eigenen
-- Restaurant. Jede Aenderung steht als `tenant.contact_changed` im Protokoll, ohne die Werte.
-- ============================================================================

GRANT UPDATE ("street_line", "postal_code", "city", "phone") ON "tenants" TO "fluvo_app";
