-- Zeilen je Tabelle außerhalb von Systemkatalog und Erweiterungen (spatial_ref_sys), eine Zeile je
-- Tabelle: schema.tabelle|zahl. Läuft als Superuser, für den die Zeilen-Sicherheit nicht greift; gezählt
-- wird also alles. Der Tabellenname kommt per format(%I) auf dem Server in die Zählung, nie vom Client.
select n.nspname || '.' || c.relname || '|'
       || (xpath('/row/c/text()',
                 query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname),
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
