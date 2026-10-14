CREATE TABLE "invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invitations_tenant_id_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "invitations_token_hash_uq" UNIQUE("token_hash"),
	CONSTRAINT "invitations_purpose_ck" CHECK (purpose in ('owner_setup', 'owner_reset'))
);
--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_tenant_id_user_id_users_tenant_id_id_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE UNIQUE INDEX "users_tenant_single_owner_uq" ON "users" USING btree ("tenant_id") WHERE role = 'owner' and active;--> statement-breakpoint

-- ============================================================================
-- Ergaenzt im Review AP-027 (Sirat, 2026-10-13: „Es gibt genau einen Inhaber je
-- Restaurant"). Der partielle Unique-Index oben ist die DB-Garantie dazu: hoechstens
-- EIN aktiver `owner` je `tenant_id`; deaktivierte Inhaber-Saetze (Historie) und
-- `annahme`-Personen zaehlen nicht. Der Kern meldet den Fall vorher typisiert
-- (`createInvitation` → `owner_exists`); der Index faengt das Rennen zweier
-- gleichzeitiger Erst-Einladungen (23505). Index steht in DIESER Migration, weil
-- 0009 noch nicht eingecheckt war — keine Migration wird nachtraeglich geaendert,
-- sobald sie im Repo liegt (git.md).
-- ============================================================================

-- ============================================================================
-- Von Hand ergaenzt (AP-027, Plan B1; ADR 0026 Teilentscheidung 3, [FEST 6/7/8]):
-- Row-Level-Security, Policy und exakte Rechte in DERSELBEN Migration wie die
-- neue Tabelle. FORCE gilt auch fuer den Eigentuemer. Keine DEFAULT PRIVILEGES.
--
--   invitations (Klasse a, kurze Frist): SELECT/INSERT + UPDATE nur (used_at) —
--               eine Einladung wird genau einmal eingeloest, nie umgeschrieben,
--               nie geloescht. `token_hash`/`purpose`/`user_id`/`expires_at`
--               sind unveraenderlich; eine neue Einladung entwertet die alte
--               ueber die Regel "nur die juengste offene gilt" im Kern.
--
-- WARUM NOT VALID an beiden Fremdschluesseln oben: tenants und users tragen
-- FORCE ROW LEVEL SECURITY; ein normaler ADD CONSTRAINT loest einen
-- Validierungs-Scan aus, der die referenzierte Tabelle ohne gesetztes
-- app.tenant_id joint und mit 42704 scheitert. NOT VALID ueberspringt nur den
-- Scan der (leeren) neuen Tabelle; der FK wird bei jedem kuenftigen
-- INSERT/UPDATE voll erzwungen (Muster 0002–0008).
--
-- LOOKUP-MODUS der Policy (Muster devices/auth_sessions, Migration 0008):
-- Das Einlösen kennt den Tenant noch nicht — der Resolver
-- (`resolveInvitationByToken`) setzt transaktionslokal `app.auth_token_hash`
-- und sieht GENAU die eine Zeile mit diesem Hash, nur lesend. WITH CHECK
-- (INSERT/UPDATE) verlangt weiterhin den Tenant; ohne ihn scheitert jedes
-- Schreiben laut mit 42704. CASE statt zweier Policies, weil PostgreSQL
-- permissive Policies mit OR verknuepft und keine Auswertungsreihenfolge
-- garantiert. `nullif(…, '')`: auf einer wiederverwendeten Pool-Verbindung ist
-- der transaktionslokale Wert nach dem Commit ein leerer String, nicht NULL.
-- ============================================================================

ALTER TABLE "invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invitations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "invitations"
	USING (
		CASE
			WHEN nullif(current_setting('app.auth_token_hash', true), '') IS NOT NULL
				THEN token_hash = current_setting('app.auth_token_hash', true)
			ELSE tenant_id = current_setting('app.tenant_id')::uuid
		END
	)
	WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);--> statement-breakpoint

GRANT SELECT, INSERT ON "invitations" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("used_at") ON "invitations" TO "fluvo_app";
