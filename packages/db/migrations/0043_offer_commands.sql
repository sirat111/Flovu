-- ============================================================================
-- Von Hand geschrieben (ADR 0065 Punkt 2): Der Inhaber pflegt Angebote; die Befehle schreiben als fluvo_app. Bisher
-- las die Laufzeitrolle Angebote nur (Migration 0041). Jetzt darf sie sie anlegen und spaltenweise aendern, nie
-- loeschen: Entfernen heisst archivieren (`archived_at`), denn eingefrorene Bestellzeilen nennen das Angebot per ID.
--
-- Aenderbar am Angebot sind nur Name, Preis, Geltung (Wochentage, Bestellarten), aktiv/aus und Archiv. Fest bleiben
-- `kind` und die Auswahl (`category_id`, `size_id`): Sie bestimmen, welche Zeilen in `offer_items` passen (Ausnahmen
-- nur bei einer Kategorie, Liste nur ohne); wer die Auswahl wechselt, legt ein neues Angebot an. Fest bleiben ausserdem
-- `id`, `tenant_id` und `created_at`. Ein Eintrag wird nur archiviert: Angebot, Gericht, Groesse und Rolle bleiben, wie
-- sie angelegt wurden; ein geaenderter Eintrag ist ein neuer.
--
-- Die IDs sind UUID-Defaults (`gen_random_uuid()`), es gibt keine Sequenz; INSERT braucht kein weiteres Recht. Die
-- Policy aus Migration 0041 prueft beim Einfuegen `tenant_id` (WITH CHECK), die CHECKs gelten fuer jede Rolle.
-- ============================================================================
GRANT INSERT ON "offers" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("name", "price_cents", "weekdays", "order_types", "active", "archived_at") ON "offers" TO "fluvo_app";--> statement-breakpoint
GRANT INSERT ON "offer_items" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("archived_at") ON "offer_items" TO "fluvo_app";
