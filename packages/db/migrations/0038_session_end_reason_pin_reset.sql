-- ============================================================================
-- Von Hand geschrieben (ADR 0025, ADR 0026): Ein neu gesetzter PIN beendet die offenen Sitzungen der Person.
-- Dafuer bekommt `auth_sessions.end_reason` den vierten Wert `pin_reset`. Die drei bisherigen Gruende passen
-- nicht: `replaced` heisst Personenwechsel am Geraet, `signed_out` eine Abmeldung durch die Person selbst,
-- `expired` den Ablauf. Der neue Grund haelt fest, dass die Sitzung von aussen entzogen wurde.
--
-- Der CHECK wird in derselben Transaktion ersetzt; die neue Liste ist eine Obermenge der alten, bestehende
-- Zeilen erfuellen sie also. Geprueft wird sofort (ohne NOT VALID), bewusst wie in 0018: Sitzungen sind
-- wenige, kurzlebige Zeilen.
--
-- RLS und Rechte bleiben unveraendert (Migration 0008): Policy `tenant_isolation` mit FORCE, und
-- `fluvo_app` darf auf `auth_sessions` genau `ended_at` und `end_reason` aendern — mehr braucht das Beenden
-- nicht. Kein DELETE.
-- ============================================================================

ALTER TABLE "auth_sessions" DROP CONSTRAINT "auth_sessions_end_reason_ck";--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_end_reason_ck" CHECK (end_reason in ('replaced', 'signed_out', 'expired', 'pin_reset'));
