ALTER TABLE "tenants" ADD COLUMN "website_max_total_cents" integer DEFAULT 10000 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "website_max_open_per_guest" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "website_max_waiting" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
-- rueckroll-ausnahme new-constraint: Die Spalte ist neu und startet im erlaubten Bereich; die vorige Fassung kennt sie nicht und schreibt sie nie.
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_website_max_total_ck" CHECK (website_max_total_cents between 1 and 1000000);--> statement-breakpoint
-- rueckroll-ausnahme new-constraint: Die Spalte ist neu und startet im erlaubten Bereich; die vorige Fassung kennt sie nicht und schreibt sie nie.
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_website_open_per_guest_ck" CHECK (website_max_open_per_guest between 1 and 100);--> statement-breakpoint
-- rueckroll-ausnahme new-constraint: Die Spalte ist neu und startet im erlaubten Bereich; die vorige Fassung kennt sie nicht und schreibt sie nie.
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_website_max_waiting_ck" CHECK (website_max_waiting between 1 and 100);--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0081 Punkt 6): Grenzen fuer unbezahlte Website-Bestellungen.
--
-- Bestehende Restaurants bekommen die Startwerte 100 Euro, 3 je Rufnummer und 10 wartende. Die Laufzeitrolle schreibt
-- nur diese drei Spalten dazu; die bestehenden Policies von `tenants` halten jede Aenderung beim eigenen Restaurant,
-- dass nur der Inhaber sie aendert, prueft der Kern. Jede Aenderung steht als `tenant.website_limits_changed` im
-- Protokoll.
-- ============================================================================
GRANT UPDATE ("website_max_total_cents", "website_max_open_per_guest", "website_max_waiting") ON "tenants" TO "fluvo_app";
