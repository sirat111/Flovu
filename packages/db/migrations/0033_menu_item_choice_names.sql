-- ============================================================================
-- Pflicht-Auswahl pflegen (ADR 0055): Der Inhaber benennt Wahlgruppen und ihre Optionen um. Migration 0032 erlaubte
-- der Laufzeitrolle nur Archiv und Aufpreis; dazu kommt jetzt der Name. Die Reihenfolge (`sort_order`) bleibt
-- unveraenderlich, geloescht wird weiter nie. Ein doppelter Name scheitert wie bisher am partiellen Unique-Index
-- (ohne Gross/klein, nur aktive).
-- ============================================================================
GRANT UPDATE ("name") ON "menu_item_choice_groups" TO "fluvo_app";--> statement-breakpoint
GRANT UPDATE ("name") ON "menu_item_choices" TO "fluvo_app";
