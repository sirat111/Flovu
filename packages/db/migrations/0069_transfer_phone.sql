ALTER TABLE "tenants" ADD COLUMN "transfer_phone" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_transfer_phone_ck" CHECK (transfer_phone is null or (transfer_phone ~ '[^\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and length(transfer_phone) <= 50));--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_transfer_phone_e164_ck" CHECK (transfer_phone is null or transfer_phone ~ '^\+49[1-9][0-9]{4,13}$');--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (Nachtrag ADR 0013): zweite Nummer zum Durchstellen.
--
-- Die Spalte bleibt bei bestehenden Restaurants leer; welche Nummer gilt, weiss nur der Inhaber, und sie gehoert nicht
-- in eine Migration. Zweites Netz: nur deutsches E.164 (`+49`, keine 0 danach); welche Bloecke erlaubt sind, prueft
-- allein der Kern. Die
-- Laufzeitrolle schreibt nur diese Spalte, wie `phone` und `area_code`; die bestehenden Policies halten jede Aenderung
-- beim eigenen Restaurant, dass nur der Inhaber sie aendert, prueft der Kern.
-- ============================================================================
GRANT UPDATE ("transfer_phone") ON "tenants" TO "fluvo_app";
