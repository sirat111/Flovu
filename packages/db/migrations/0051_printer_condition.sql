ALTER TABLE "devices" ADD COLUMN "printer_condition" text;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "printer_condition_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "printer_condition_reported_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "print_jobs_copy_newest_idx" ON "print_jobs" USING btree ("tenant_id","order_id","copy_label","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "print_jobs_failed_recent_idx" ON "print_jobs" USING btree ("tenant_id","created_at") WHERE status = 'failed';--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_printer_condition_ck" CHECK (printer_condition in ('ok', 'paper_out', 'cover_open', 'fault'));--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_printer_condition_kind_ck" CHECK (printer_condition is null or kind = 'printer');--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_printer_condition_at_ck" CHECK ((printer_condition is null) = (printer_condition_at is null));--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_printer_condition_reported_ck" CHECK ((printer_condition is null) = (printer_condition_reported_at is null));--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt: Zustand eines Druckers aus seiner Abfrage (ADR 0058).
--
-- Die Abfrage eines Druckers schreibt Lebenszeichen und gemeldeten Zustand fort. Gespeichert wird nur die
-- fluvo-Zustandsart, nie der Statuscode oder Text des Geraets; die CHECKs halten Wert und Geraeteart fest.
-- `printer_condition_at` sagt, seit wann der Zustand gilt; `printer_condition_reported_at`, wann der Drucker ihn
-- zuletzt gemeldet hat. Nur damit laeuft ein Zustand ab, den der Drucker nicht mehr meldet (z. B. weil sein Body
-- unlesbar wird): Er gilt beim Lesen nur, solange die letzte Meldung juenger als eine Minute ist. Zustand und beide
-- Zeiten gibt es nur zusammen. Die neuen Spalten sind fuer alle bestehenden Zeilen leer, die CHECKs pruefen also
-- nichts Altes; `devices` hat je Restaurant nur wenige Zeilen, die Sperre ist kurz (wie 0037).
--
-- `print_jobs_copy_newest_idx`: Der Druckzustand sucht je Exemplar den neuesten Auftrag (Zustand je Exemplar) und
-- prueft fuer einen fehlgeschlagenen Bon, ob es einen neueren gibt.
--
-- `print_jobs_failed_recent_idx`: Der Druckzustand nennt die fehlgeschlagenen Bons der letzten zwoelf Stunden. Ohne
-- diesen Teil-Index laese er dafuer jeden Auftrag des Restaurants (die Tabelle waechst mit jeder Bestellung um ein bis
-- zwei Zeilen); die offenen Bons findet er ueber den Teil-Index `print_jobs_open_copy_uq` (0037).
--
-- Rechte der Laufzeitrolle: nur diese drei Spalten zusaetzlich fortschreiben, neben `revoked_at` und
-- `last_seen_at` (0008). Die Tenant-Isolation der Tabelle gilt unveraendert.
-- ============================================================================
GRANT UPDATE ("printer_condition", "printer_condition_at", "printer_condition_reported_at") ON "devices" TO "fluvo_app";
