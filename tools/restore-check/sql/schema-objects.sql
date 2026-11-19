-- Sequenzen, Funktionen und Trigger außerhalb von Systemkatalog und Erweiterungen (PostGIS legt seine
-- Funktionen in public an), eine Zeile je Objekt:
--   sequence|schema.name|last_value|is_called
--   function|schema.name(argumente)|besitzer|rechte|md5 des Quelltexts
--   trigger|schema.tabelle|name|schema.funktion(argumente)|aktiv (O, D, R, A)
-- Rechte werden wie in ownership.sql auf die Standardrechte normalisiert: pg_dump lässt sie weg, wenn sie
-- dem Standard entsprechen. Der Name kommt per format(%I) auf dem Server in die Abfrage des Stands.
with user_namespaces as (
  select n.oid, n.nspname
  from pg_namespace n
  where n.nspname not in ('pg_catalog', 'information_schema')
    and n.nspname not like 'pg\_toast%'
    and n.nspname not like 'pg\_temp\_%'
),
own_relations as (
  select c.oid, c.relname, c.relkind, n.nspname
  from pg_class c
  join user_namespaces n on n.oid = c.relnamespace
  where not exists (
    select 1 from pg_depend d
    where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e'
  )
),
own_functions as (
  select p.oid, p.proname, p.proowner, p.proacl, p.prosrc, n.nspname
  from pg_proc p
  join user_namespaces n on n.oid = p.pronamespace
  where not exists (
    select 1 from pg_depend d
    where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e'
  )
)
select 'sequence|' || r.nspname || '.' || r.relname || '|'
       || (xpath('/row/s/text()',
                 query_to_xml(
                   format('select last_value::text || ''|'' || case when is_called then ''t'' else ''f'' end as s from %I.%I',
                          r.nspname, r.relname),
                   false, true, '')))[1]::text as line
from own_relations r
where r.relkind = 'S'
union all
select 'function|' || f.nspname || '.' || f.proname || '(' || pg_get_function_identity_arguments(f.oid) || ')|'
       || pg_get_userbyid(f.proowner) || '|'
       || coalesce(f.proacl, acldefault('f', f.proowner))::text || '|'
       || md5(coalesce(f.prosrc, '')) as line
from own_functions f
union all
select 'trigger|' || r.nspname || '.' || r.relname || '|' || t.tgname || '|'
       || pn.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')|'
       || t.tgenabled::text as line
from pg_trigger t
join own_relations r on r.oid = t.tgrelid
join pg_proc p on p.oid = t.tgfoid
join pg_namespace pn on pn.oid = p.pronamespace
where not t.tgisinternal
order by line;
