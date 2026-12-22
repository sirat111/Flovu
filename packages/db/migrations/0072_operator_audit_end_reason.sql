ALTER TABLE "operator_audit_log" ADD COLUMN "end_reason" text;--> statement-breakpoint
ALTER TABLE "operator_audit_log" ADD CONSTRAINT "operator_audit_log_end_reason_ck" CHECK (end_reason is null or action = 'operator.customer_access_ended');--> statement-breakpoint
ALTER TABLE "operator_audit_log" ADD CONSTRAINT "operator_audit_log_end_reason_values_ck" CHECK (end_reason is null or end_reason in ('left', 'displaced', 'expired', 'operator_session_ended', 'account_invalid', 'shutdown', 'start_not_recorded'));--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0075 Punkt 4): Grund des Endes eines Zugriffs im Betreiber-Protokoll.
--
-- Leer erlaubt, auch beim Ende: Zeilen von vorher haben keinen Grund, und nachtragen geht nicht (das Protokoll ist nur
-- anfuegbar). Ein neues Ende nennt ihn immer; das verlangt das Schema in `@fluvo/schemas`. `fluvo_operator` fuegt die
-- Spalte zusaetzlich ein; aendern und loeschen bleiben verboten.
-- ============================================================================
GRANT INSERT ("end_reason") ON "operator_audit_log" TO "fluvo_operator";
