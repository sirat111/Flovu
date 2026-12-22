-- ============================================================================
-- Von Hand ergaenzt: der Notfall-Agent als zweite Rolle in "voice_agents".
--
-- Bisher kennt "voice_agents_role_ck" nur die Rolle "order" (Migration 0053). Der Notfall-Agent (V3c) haengt fest an
-- jeder Nummer und stellt bei "KI aus", "geschlossen", stummem Tablet oder Ueberlast zur zweiten Nummer durch; der
-- Server ordnet ueber ihn das Restaurant zu, und seine Minuten gehen nicht verloren ([FEST 21]). Die neue Rolle
-- "fallback" kommt in den CHECK.
--
-- Je Restaurant und Rolle bleibt hoechstens einer aktiv: Das besorgt der schon bestehende partielle Unique-Index
-- "voice_agents_tenant_role_active_uq" ueber ("tenant_id", "role") WHERE revoked_at is null (Migration 0053), der nun
-- auch den Notfall-Agenten mit abdeckt. Kein neuer Index noetig.
--
-- Die Tabelle liest jeder Anruf. Darum gilt fuer diesen Umbau die Sperrfrist von 500 ms wie in 0058: Der Umbau gibt
-- zuerst nach (55P03), ist ganz zurueckgerollt, und der Laeufer meldet ihn als wiederholbar. Am Ende gilt wieder die
-- Frist des Laeufers.
-- ============================================================================
SET LOCAL lock_timeout = '500ms';--> statement-breakpoint
ALTER TABLE "voice_agents" DROP CONSTRAINT "voice_agents_role_ck";--> statement-breakpoint
ALTER TABLE "voice_agents" ADD CONSTRAINT "voice_agents_role_ck" CHECK (role in ('order', 'fallback'));--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
