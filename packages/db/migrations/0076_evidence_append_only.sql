-- ============================================================================
-- Von Hand sortiert und ergaenzt (Regel 7, ADR 0069 Nachtrag 2026-12-26, ADR 0066 Nachtrag 2026-12-26).
--
-- 1. Nachweise lassen sich nicht aendern, loeschen oder leeren, auch nicht von der Eigentuemerin, mit der Migrationen
--    und Wartungsbefehle laufen. Den Rollen des Betriebs fehlt das Recht schon; hier geht es um einen Fehler in einem
--    Umbau. Je Tabelle ein Trigger je Anweisung: Er greift auch, wenn sie keine Zeile traefe, bei einer Kette ueber
--    einen Fremdschluessel und bei `TRUNCATE ... CASCADE` von einer anderen Tabelle aus. Der Eigentuemerin stattdessen
--    das Recht zu entziehen, ginge hier nicht: PostgreSQL prueft Verweise mit ihren Rechten, jedes Anfuegen in einer
--    Tabelle mit Verweis auf einen Nachweis scheiterte dann (42501). Auf Protokoll und Preisliste des Betreibers
--    verweist keine Tabelle; dort genuegt der Entzug, wie bei den Vertraegen (0073).
--    Anfuegen, Lesen, Sichern und Zurueckspielen beruehrt das nicht. Muss ein Nachweis eines Tages doch weichen (Ende
--    der Aufbewahrung), braucht das eine eigene Migration, die den Schutz ausdruecklich abschaltet. Vor Absicht der
--    Eigentuemerin schuetzt er also nicht, nur vor einem Versehen.
-- 2. Beginn, Ende und Dauer eines beendeten Anrufs stehen fest (wie 0059 fuer die Bestellung am Anruf).
-- 3. Zwei Indizes fuer die Bestellungen eines Gastes. Ohne CONCURRENTLY (Transaktion des Laeufers).
--
-- Rueckroll: Die vorige Fassung der App schreibt unveraendert weiter; keiner ihrer Wege aendert, loescht oder leert
-- eine dieser Tabellen, und nach dem Ende eines Anrufs traegt sie nur Fehlendes nach. Nur ihre offene Liste kann
-- langsamer laden, wenn eine Rufnummer an sehr vielen Bestellungen steht (ADR 0066, Nachtrag 2026-12-26 Punkt 3).
--
-- Reihenfolge der Sperren wie die Schreibwege der App: `voice_calls` (jeder Sprachweg sperrt zuerst seinen Anruf) →
-- Gruppen, Positionen und Fassung der Bestellung → `order_customer_details` → `deletion_log` → Kasse → zuletzt
-- `order_events`. So wartet keine laufende Bestellung auf diesen Umbau, waehrend er auf sie wartet. Laeuft 0075 in
-- derselben Transaktion, gilt das nicht: Sie sperrt `order_events` schon vorher. Sperrfrist 500 ms wie in 0058: Der
-- Umbau gibt dann zuerst nach (55P03), ist ganz zurueckgerollt, und der Laeufer meldet ihn als wiederholbar. Am Ende
-- gilt wieder die Frist des Laeufers.
-- ============================================================================
SET LOCAL lock_timeout = '500ms';--> statement-breakpoint

-- Laeuft mit den Rechten des Aufrufers, liest keine Tabelle und nennt nur Tabelle und Anweisung, nie einen Wert
-- (23001, restrict_violation). Ausfuehren muss sie niemand direkt.
CREATE FUNCTION "public"."evidence_append_only"() RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % refused', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."evidence_append_only"() FROM PUBLIC;--> statement-breakpoint

-- Nur was beim Ende noch fehlte, laesst sich einmal nachtragen: Der Beginn kann nach dem Ende eintreffen. Fuer eine
-- fehlende Dauer gilt dasselbe, auch wenn sie heute niemand nachtraegt. Bestellung und Ergebnis bleiben ausserhalb.
-- Der Trigger laeuft bei jedem UPDATE, ohne Spaltenliste, aus demselben Grund wie in 0059.
CREATE FUNCTION "public"."voice_calls_ended_fixed"() RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF OLD.ended_at IS NOT NULL AND (
    NEW.ended_at IS DISTINCT FROM OLD.ended_at
    OR (OLD.started_at IS NOT NULL AND NEW.started_at IS DISTINCT FROM OLD.started_at)
    OR (OLD.duration_seconds IS NOT NULL AND NEW.duration_seconds IS DISTINCT FROM OLD.duration_seconds)
  ) THEN
    RAISE EXCEPTION 'voice_calls: start, end and duration of an ended call are fixed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."voice_calls_ended_fixed"() FROM PUBLIC;--> statement-breakpoint

-- rueckroll-ausnahme new-trigger: Die vorige Fassung aendert Beginn, Ende und Dauer nach dem Ende nie, sie traegt nur einen fehlenden Beginn nach; das bleibt erlaubt.
CREATE TRIGGER "voice_calls_ended_fixed"
  BEFORE UPDATE ON "voice_calls"
  FOR EACH ROW EXECUTE FUNCTION "public"."voice_calls_ended_fixed"();--> statement-breakpoint

-- rueckroll-ausnahme new-trigger: Die vorige Fassung fuegt hier nur an, ihr fehlt schon das Recht zum Aendern und Loeschen.
CREATE TRIGGER "order_combo_groups_append_only"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "order_combo_groups"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."evidence_append_only"();--> statement-breakpoint
-- rueckroll-ausnahme new-trigger: Die vorige Fassung fuegt hier nur an, ihr fehlt schon das Recht zum Aendern und Loeschen.
CREATE TRIGGER "order_items_append_only"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "order_items"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."evidence_append_only"();--> statement-breakpoint
-- rueckroll-ausnahme new-trigger: Die vorige Fassung fuegt hier nur an, ihr fehlt schon das Recht zum Aendern und Loeschen.
CREATE TRIGGER "order_revisions_append_only"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "order_revisions"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."evidence_append_only"();--> statement-breakpoint

CREATE INDEX "order_customer_details_tenant_customer_idx" ON "order_customer_details" USING btree ("tenant_id","customer_id");--> statement-breakpoint
CREATE INDEX "order_customer_details_tenant_phone_key_idx" ON "order_customer_details" USING btree ("tenant_id","contact_phone_key");--> statement-breakpoint

-- rueckroll-ausnahme new-trigger: Die vorige Fassung fuegt hier nur an, ihr fehlt schon das Recht zum Aendern und Loeschen.
CREATE TRIGGER "deletion_log_append_only"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "deletion_log"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."evidence_append_only"();--> statement-breakpoint
-- rueckroll-ausnahme new-trigger: Die vorige Fassung fuegt hier nur an, ihr fehlt schon das Recht zum Aendern und Loeschen.
CREATE TRIGGER "order_collections_append_only"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "order_collections"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."evidence_append_only"();--> statement-breakpoint
-- rueckroll-ausnahme new-trigger: Die vorige Fassung fuegt hier nur an, ihr fehlt schon das Recht zum Aendern und Loeschen.
CREATE TRIGGER "cash_settlements_append_only"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "cash_settlements"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."evidence_append_only"();--> statement-breakpoint
-- rueckroll-ausnahme new-trigger: Die vorige Fassung fuegt hier nur an, ihr fehlt schon das Recht zum Aendern und Loeschen.
CREATE TRIGGER "cash_settlement_confirmations_append_only"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "cash_settlement_confirmations"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."evidence_append_only"();--> statement-breakpoint
-- rueckroll-ausnahme new-trigger: Die vorige Fassung fuegt hier nur an, ihr fehlt schon das Recht zum Aendern und Loeschen.
CREATE TRIGGER "business_day_closings_append_only"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "business_day_closings"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."evidence_append_only"();--> statement-breakpoint
-- rueckroll-ausnahme new-trigger: Die vorige Fassung fuegt hier nur an, ihr fehlt schon das Recht zum Aendern und Loeschen.
CREATE TRIGGER "order_events_append_only"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "order_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."evidence_append_only"();--> statement-breakpoint

-- rueckroll-ausnahme revoke: Entzogen wird nur der Eigentuemerin, was kein Befehl benutzt; die App liest und fuegt mit eigenen Rechten an.
REVOKE UPDATE, DELETE, TRUNCATE ON "operator_audit_log", "operator_price_list_versions" FROM CURRENT_USER;--> statement-breakpoint

SET LOCAL lock_timeout TO DEFAULT;
