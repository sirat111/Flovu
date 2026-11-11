-- Migrationsstand als eine Zeile: Anzahl angewendeter Migrationen | Zeitstempel der letzten.
-- Nur bei gleichem Stand sind Quelle und zurückgespielte Kopie vergleichbar.
select count(*)::text || '|' || coalesce(max(created_at)::text, '') as state
from drizzle.__drizzle_migrations;
