ALTER TABLE "tenants" ADD COLUMN "area_code" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_area_code_ck" CHECK (area_code is null or area_code ~ '^[2-9][0-9]{1,4}$');--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (E16, ADR 0066 Nachtrag 2026-12-11): Ortsvorwahl des Restaurants im Suchschluessel der Rufnummer.
--
-- Die Spalte bleibt beim Ausrollen leer: Welche Vorwahl ein Restaurant hat, weiss nur der Betreiber, und sie gehoert
-- nicht in eine Migration. Die alten Schluessel stellt deshalb erst `setTenantAreaCode` um, in derselben Transaktion
-- wie das Setzen und mit derselben Regel wie `phoneKeyOf`, also ohne zweite Regel in SQL. Dafuer schreibt die
-- Laufzeitrolle spaltenweise: die Vorwahl des eigenen Restaurants, den Schluessel der Kundeneintraege, Schluessel und
-- Verweis auf den Eintrag in den Kundendaten der Bestellungen (Zusammenfuehren zweier Eintraege derselben Nummer). Die
-- bestehenden Policies halten jede Aenderung beim eigenen Restaurant; der zusammengesetzte Verweis
-- `order_customer_details_tenant_customer_fk` laesst keinen Verweis ueber Restaurantgrenzen zu.
-- ============================================================================
GRANT UPDATE ("area_code") ON "tenants" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("phone_key") ON "customers" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("contact_phone_key", "customer_id") ON "order_customer_details" TO "fluvo_app";
