-- Von Hand sortiert und ergaenzt (ADR 0075 Punkt 4, Nachtrag 2026-12-25).
--
-- 1. Betreiber-Protokoll: Schon die Anfrage nach einem Zugriff ist eine Handlung und nennt wie Beginn und Ende immer das
--    Restaurant. Beide Regeln sind unter ihrem Namen neu angelegt und nur um diese eine Handlung erweitert. Rechte
--    aendern sich nicht: `fluvo_operator` fuegt weiter nur die bisherigen Spalten ein, `fluvo_app` hat auf dieses
--    Protokoll kein Recht.
ALTER TABLE "operator_audit_log" DROP CONSTRAINT "operator_audit_log_action_ck";--> statement-breakpoint
ALTER TABLE "operator_audit_log" DROP CONSTRAINT "operator_audit_log_customer_ck";--> statement-breakpoint
ALTER TABLE "operator_audit_log" ADD CONSTRAINT "operator_audit_log_action_ck" CHECK (action in ('operator.account_created', 'operator.password_reset', 'operator.totp_reset', 'operator.account_unlocked', 'operator.account_disabled', 'operator.signed_in', 'operator.signed_out', 'operator.locked', 'operator.sign_in_unknown_login', 'operator.sign_in_wrong_password', 'operator.sign_in_wrong_code', 'operator.sign_in_paused', 'operator.sign_in_locked', 'operator.sign_in_disabled', 'operator.sign_in_key_mismatch', 'operator.price_list_versioned', 'operator.contract_versioned', 'operator.billing_details_changed', 'operator.customer_access_requested', 'operator.customer_access_started', 'operator.customer_access_ended'));--> statement-breakpoint
-- rueckroll-ausnahme new-constraint: Wie in 0060 und 0065, um eine Handlung erweitert, die erst diese Migration erlaubt; fuer alle bisherigen Handlungen aendert sich nichts, die vorige Fassung schreibt weiter.
ALTER TABLE "operator_audit_log" ADD CONSTRAINT "operator_audit_log_customer_ck" CHECK ((action in ('operator.contract_versioned', 'operator.billing_details_changed', 'operator.customer_access_requested', 'operator.customer_access_started', 'operator.customer_access_ended')) = (customer_tenant_id is not null));--> statement-breakpoint

-- 2. Inhaber-Protokoll: Vom Betreiber steht jedes Ereignis darin, auch jeder Schritt an einer Bestellung. Der Teilindex
--    traegt genau seine Ereignisse nach Zeit rueckwaerts; die Bedingung steht Wort fuer Wort so in der Abfrage
--    (`readOwnerLog`), sonst nimmt der Planer ihn nicht. Ohne CONCURRENTLY, bewusst wie in 0029 und 0039: Das
--    Event-Log ist im Piloten klein, der kurze Schreib-Lock faellt nicht ins Gewicht.
CREATE INDEX "order_events_tenant_operator_idx" ON "order_events" USING btree ("tenant_id","occurred_at","id") WHERE actor like 'operator:%';
