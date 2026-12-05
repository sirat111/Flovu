ALTER TABLE "print_jobs" ADD COLUMN "rendered_revision" integer;--> statement-breakpoint
ALTER TABLE "print_jobs" ADD COLUMN "rendered_event_seq" bigint;--> statement-breakpoint
ALTER TABLE "print_jobs" ADD CONSTRAINT "print_jobs_tenant_order_rendered_revision_fk" FOREIGN KEY ("tenant_id","order_id","rendered_revision") REFERENCES "public"."order_revisions"("tenant_id","order_id","revision") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt: die gedruckte Fassung eines Druckauftrags (ADR 0056 Punkt 6, FA-06 4e).
--
-- `revision` ist die Fassung beim Anlegen; der Bon entsteht aber erst beim Abholen aus dem heutigen Stand.
-- `rendered_revision` haelt fest, welche Fassung wirklich gedruckt wurde, damit ein geaenderter Bon gegen das Papier in
-- der Kueche markiert. Leer, solange nichts abgeholt ist; nur eine Zahl, kein Inhalt (Regel 8). Der zusammengesetzte
-- Fremdschluessel bindet sie an eine bestehende Fassung derselben Bestellung im selben Restaurant; ist sie leer, prueft
-- er nichts (MATCH SIMPLE).
--
-- Der Fremdschluessel steht auf NOT VALID: Das Validieren liest `order_revisions` ohne Restaurant-Kontext, und FORCE RLS
-- bricht diese Abfrage ab. Er prueft trotzdem jede neue und jede geaenderte Zeile; die bestehenden Zeilen tragen beim
-- Anlegen der Spalte keinen Wert, es gibt also nichts nachzupruefen.
--
-- `rendered_event_seq` haelt fest, bis zu welchem Ereignis der Bestellung (`order_events.seq`) der Bon beim Abholen
-- reichte. Ein Pflicht-Hinweis (ADR 0022 Punkt 9) zaehlt nur Aenderungen danach; die Uhrzeit taugt dafuer nicht, weil
-- Ereignisse die Zeit der Datenbank tragen. Leer bei Auftraegen von vor dieser Migration; dann zaehlt die Abholzeit.
--
-- Die Laufzeitrolle darf beide Spalten setzen, wie Zustand und Zeiten spaltenweise (0037).
-- ============================================================================

GRANT UPDATE ("rendered_revision", "rendered_event_seq") ON "print_jobs" TO "fluvo_app";
