ALTER TABLE "tenants" ADD COLUMN "large_order_threshold_items" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "large_order_lead_hours" integer DEFAULT 24 NOT NULL;--> statement-breakpoint
-- rueckroll-ausnahme new-constraint: Die Spalte ist neu und startet im erlaubten Bereich; die vorige Fassung kennt sie nicht und schreibt sie nie.
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_large_order_threshold_ck" CHECK (large_order_threshold_items between 1 and 200);--> statement-breakpoint
-- rueckroll-ausnahme new-constraint: Die Spalte ist neu und startet im erlaubten Bereich; die vorige Fassung kennt sie nicht und schreibt sie nie.
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_large_order_lead_ck" CHECK (large_order_lead_hours between 1 and 168);--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (FA-01 9b): Grossbestellung am Telefon.
--
-- Bestehende Restaurants bekommen die Startwerte 30 Artikel und 24 Stunden. Die Laufzeitrolle schreibt nur diese zwei
-- Spalten dazu; die bestehenden Policies von `tenants` halten jede Aenderung beim eigenen Restaurant, dass nur der
-- Inhaber sie aendert, prueft der Kern. Jede Aenderung steht als `tenant.large_order_changed` im Protokoll.
-- ============================================================================
GRANT UPDATE ("large_order_threshold_items", "large_order_lead_hours") ON "tenants" TO "fluvo_app";
