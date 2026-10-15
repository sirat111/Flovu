-- Lookup per Token-Hash nur OHNE Tenant-Kontext. Vorher schaltete ein gesetztes
-- `app.auth_token_hash` die Tenant-Bedingung auch innerhalb von `withTenant` ab: Wer im
-- Tenant A zusaetzlich den Hash setzte, sah die passende Zeile eines fremden Tenants.
-- Jetzt gilt: Tenant gesetzt → immer `tenant_id = …`. Ohne Tenant und ohne Hash scheitert
-- die Policy weiterhin laut (42704). WITH CHECK bleibt unveraendert.
ALTER POLICY "tenant_isolation" ON "devices"
	USING (
		CASE
			WHEN nullif(current_setting('app.tenant_id', true), '') IS NULL
				AND nullif(current_setting('app.auth_token_hash', true), '') IS NOT NULL
				THEN token_hash = current_setting('app.auth_token_hash', true)
			ELSE tenant_id = current_setting('app.tenant_id')::uuid
		END
	);--> statement-breakpoint

ALTER POLICY "tenant_isolation" ON "auth_sessions"
	USING (
		CASE
			WHEN nullif(current_setting('app.tenant_id', true), '') IS NULL
				AND nullif(current_setting('app.auth_token_hash', true), '') IS NOT NULL
				THEN token_hash = current_setting('app.auth_token_hash', true)
			ELSE tenant_id = current_setting('app.tenant_id')::uuid
		END
	);--> statement-breakpoint

ALTER POLICY "tenant_isolation" ON "invitations"
	USING (
		CASE
			WHEN nullif(current_setting('app.tenant_id', true), '') IS NULL
				AND nullif(current_setting('app.auth_token_hash', true), '') IS NOT NULL
				THEN token_hash = current_setting('app.auth_token_hash', true)
			ELSE tenant_id = current_setting('app.tenant_id')::uuid
		END
	);
