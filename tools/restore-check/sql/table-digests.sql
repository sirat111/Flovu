-- Prüfsumme über den Inhalt je Tabelle außerhalb von Systemkatalog und Erweiterungen, eine Zeile je
-- Tabelle: schema.tabelle|md5. Die Zeilen gehen als Text sortiert ein (Sortierung "C", unabhängig von der
-- Sprache); das ordnet auch Tabellen ohne Primärschlüssel eindeutig. md5 dient nur dem Vergleich vorher
-- und nachher, nicht dem Schutz. Läuft als Superuser, für den die Zeilen-Sicherheit nicht greift. Die
-- Einstellungen legen die Textform von Zeit, Zahlen und Bytes fest, damit beide Seiten gleich schreiben.
set timezone to 'UTC';
set datestyle to 'ISO, YMD';
set intervalstyle to 'postgres';
set extra_float_digits to 1;
set bytea_output to 'hex';

select n.nspname || '.' || c.relname || '|'
       || (xpath('/row/d/text()',
                 query_to_xml(
                   format('select md5(coalesce(string_agg(t::text, E''\n'' order by t::text collate "C"), '''')) as d from %I.%I t',
                          n.nspname, c.relname),
                   false, true, '')))[1]::text as line
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p')
  and n.nspname not in ('pg_catalog', 'information_schema')
  and n.nspname not like 'pg\_toast%'
  and not exists (
    select 1 from pg_depend d
    where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e'
  )
order by line;
