-- ============================================================================
-- Von Hand ergaenzt: die Entscheidung vor dem Abheben je Anruf an "voice_calls" (K28, V3c).
--
-- Bevor Retell abhebt, fragt es unseren Server (call_inbound). Der Server entscheidet in fester Reihenfolge und haelt
-- seine Entscheidung je Anruf fest, ohne Rufnummer (Regel 8). Nur die vier festen Werte sind erlaubt; eine Rufnummer
-- oder ein anderer Text scheitert am CHECK. Die Spalte ist leer bei Anrufen ohne Webhook (etwa Web-Calls im Test).
--
-- Rechte: "fluvo_app" hat auf "voice_calls" schon SELECT und INSERT ueber die ganze Tabelle (Migration 0050); das deckt
-- die neue Spalte beim Anlegen mit ab. Geaendert wird die Entscheidung nie: Sie steht nicht in der spaltenweisen
-- UPDATE-Erlaubnis, und ein wiederholter Webhook bekommt die erste Entscheidung zurueck, statt sie zu ueberschreiben.
--
-- Jeder Anruf schreibt in diese Tabelle. Darum gilt fuer diesen Umbau die Sperrfrist von 500 ms wie in 0058: Der Umbau gibt
-- zuerst nach (55P03), ist ganz zurueckgerollt, und der Laeufer meldet ihn als wiederholbar. Am Ende gilt wieder die
-- Frist des Laeufers.
-- ============================================================================
SET LOCAL lock_timeout = '500ms';--> statement-breakpoint
ALTER TABLE "voice_calls" ADD COLUMN "webhook_decision" text;--> statement-breakpoint
ALTER TABLE "voice_calls" ADD CONSTRAINT "voice_calls_webhook_decision_ck" CHECK (webhook_decision is null or webhook_decision in ('accept_order', 'accept_fallback', 'reject', 'empty'));--> statement-breakpoint
-- Der Index der offenen Anrufe (Migration 0062) bekommt ein schaerferes Praedikat: Ein vor dem Abheben abgelehnter
-- Anruf ("reject") bekommt nie ein Ende und ist trotzdem kein offener Anruf. Er bleibt aus dem Index und damit aus dem
-- Abgleich der Anrufe ("unendedCallsBetween"), der sonst ein fehlendes Ende meldete. Neu aufgebaut statt ergaenzt, weil
-- ein Teil-Index sein Praedikat nicht aendern laesst.
DROP INDEX "voice_calls_tenant_open_idx";--> statement-breakpoint
CREATE INDEX "voice_calls_tenant_open_idx" ON "voice_calls" USING btree ("tenant_id", coalesce("started_at", "created_at")) WHERE "voice_calls"."ended_at" is null and "voice_calls"."webhook_decision" is distinct from 'reject';--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
