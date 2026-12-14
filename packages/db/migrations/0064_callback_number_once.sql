-- ============================================================================
-- Von Hand (ADR 0074 B6): Einem offenen Rueckruf-Zettel ohne Rufnummer darf sie einmal nachgetragen werden, weil der
-- Anrufer sie erst spaeter nennt.
--
-- Die Laufzeitrolle bekommt dafuer das Spaltenrecht auf `callback_phone`; den Suchschluessel darf sie schon aendern, und
-- beide Spalten stehen nur gemeinsam (`callback_tickets_phone_key_ck`). Was das Recht zu weit oeffnet, haelt der Trigger
-- aus 0063: Eine Nummer, die da steht, wird nie geaendert oder geleert, und ein erledigter Zettel bekommt keine mehr,
-- auch nicht in derselben Anweisung, die ihn erledigt. Der Suchschluessel allein bleibt immer aenderbar (neue Ortsvorwahl).
--
-- Die Funktion wird ersetzt, nicht neu angelegt: Trigger, Eigentuemer und der Entzug von EXECUTE bleiben. Gesperrt wird
-- nur `callback_tickets`, kurz.
-- ============================================================================
GRANT UPDATE ("callback_phone") ON "callback_tickets" TO "fluvo_app";--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."callback_tickets_fixed"() RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF OLD.order_id IS NOT NULL AND NEW.order_id IS DISTINCT FROM OLD.order_id THEN
    RAISE EXCEPTION 'callback_tickets.order_id is set once and never changed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.callback_phone IS DISTINCT FROM OLD.callback_phone
    AND (OLD.callback_phone IS NOT NULL OR NEW.resolved_at IS NOT NULL) THEN
    RAISE EXCEPTION 'callback_tickets.callback_phone is added once, while the ticket is open'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.resolved_at IS NOT NULL AND (
    NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
    OR NEW.order_id IS DISTINCT FROM OLD.order_id
    OR NEW.draft IS DISTINCT FROM OLD.draft
  ) THEN
    RAISE EXCEPTION 'a resolved callback ticket is never changed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
