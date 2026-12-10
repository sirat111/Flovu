-- ============================================================================
-- Von Hand (ADR 0069 Messvorgabe, ADR 0070): Die Bestellung eines Anrufs steht fest, sobald sie eingetragen ist.
--
-- `voice_calls.order_id` wird einmal gesetzt, in der Transaktion, die die Bestellung aus dem Angebot anlegt, und danach
-- nie geaendert: weder geleert noch auf eine andere Bestellung umgehaengt. Die Wiederholung von `create_order` findet
-- die Bestellung ueber diese Spalte; eine umgehaengte oder geleerte liesse einen zweiten Anruf oder eine zweite
-- Bestellung zu. Das Spaltenrecht aus 0058 erlaubt `fluvo_app` das Fortschreiben, die Datenbank haelt die Regel
-- deshalb selbst, nicht nur der Code. Derselbe Wert noch einmal und jede Aenderung an anderen Spalten (etwa das Ende
-- des Anrufs) bleiben erlaubt. Der Trigger laeuft bei jedem UPDATE, ohne Spaltenliste: `BEFORE UPDATE OF order_id`
-- feuerte nur, wenn die Anweisung `order_id` nennt, und uebersaehe eine Aenderung durch einen anderen Trigger, der
-- vorher laeuft.
--
-- Die Funktion laeuft mit den Rechten des Aufrufers (SECURITY INVOKER, kein DEFINER): Sie liest keine Tabelle, sie
-- vergleicht nur alte und neue Zeile. Der `search_path` ist fest, damit kein Objekt eines anderen Schemas ihre
-- Operatoren ersetzt. Ausfuehren muss sie niemand direkt; ein Trigger braucht dafuer kein EXECUTE-Recht des
-- Aufrufers, darum wird es PUBLIC entzogen. Die Fehlermeldung nennt keinen Wert, nur die Regel (23001,
-- restrict_violation).
-- ============================================================================
CREATE FUNCTION "public"."voice_calls_order_id_fixed"() RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF OLD.order_id IS NOT NULL AND NEW.order_id IS DISTINCT FROM OLD.order_id THEN
    RAISE EXCEPTION 'voice_calls.order_id is set once and never changed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."voice_calls_order_id_fixed"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "voice_calls_order_id_fixed"
  BEFORE UPDATE ON "voice_calls"
  FOR EACH ROW EXECUTE FUNCTION "public"."voice_calls_order_id_fixed"();
