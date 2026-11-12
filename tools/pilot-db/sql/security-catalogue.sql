-- Eine Zeile für die Laufzeitrolle fluvo_app (beim Namen, wie in den Migrationen; so ist das Ergebnis
-- gleich, gleich unter welcher Rolle die Abfrage läuft):
--   unsealed | total | privileged | superuser_owned | app_owned | order_events_privileges
--   | order_events_column_privileges | tenants_privileges | tenants_column_privileges | unsealed_names
-- fluvo-Tabellen sind alle Tabellen in public, die nicht zu einer Extension gehören (spatial_ref_sys).
-- Besitz wird über Tabellen, Schemas und Funktionen außerhalb des Systemkatalogs gezählt, ebenfalls
-- ohne Extension-Objekte: Einem Superuser gehört davon nichts, der Laufzeitrolle gar nichts.
with fluvo_tables as (
  select c.relname, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r', 'p')
    and not exists (
      select 1 from pg_depend d
      where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e'
    )
),
user_namespaces as (
  select n.oid, n.nspname, n.nspowner
  from pg_namespace n
  where n.nspname not in ('pg_catalog', 'information_schema')
    and n.nspname not like 'pg\_toast%'
    and n.nspname not like 'pg\_temp\_%'
),
owners as (
  -- Nur eigenständige Relationen: Indizes und TOAST folgen ihrer Tabelle, zusammengesetzte Typen wie
  -- PostGIS' geometry_dump hängen über pg_type an der Extension, nicht über pg_class.
  select c.relowner as owner
  from pg_class c
  join user_namespaces n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
    and not exists (
    select 1 from pg_depend d
    where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e'
  )
  union all
  select n.nspowner
  from user_namespaces n
  where not exists (
    select 1 from pg_depend d
    where d.classid = 'pg_namespace'::regclass and d.objid = n.oid and d.deptype = 'e'
  )
  union all
  select p.proowner
  from pg_proc p
  join user_namespaces n on n.oid = p.pronamespace
  where not exists (
    select 1 from pg_depend d
    where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e'
  )
)
select
  (select count(*) from fluvo_tables where not (relrowsecurity and relforcerowsecurity)) as unsealed,
  (select count(*) from fluvo_tables) as total,
  (select rolsuper or rolbypassrls from pg_roles where rolname = 'fluvo_app') as privileged,
  (select count(*) from owners o join pg_roles r on r.oid = o.owner where r.rolsuper) as superuser_owned,
  (select count(*) from owners o join pg_roles r on r.oid = o.owner where r.rolname = 'fluvo_app') as app_owned,
  (select coalesce(string_agg(p, ',' order by p), '')
     from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as p
     where has_table_privilege('fluvo_app', 'public.order_events', p)) as order_events_privileges,
  -- Rechte auf einzelne Spalten zeigt has_table_privilege nicht; erlaubt ist hier keins.
  (select coalesce(string_agg(p, ',' order by p), '')
     from unnest(array['UPDATE', 'REFERENCES']) as p
     where has_any_column_privilege('fluvo_app', 'public.order_events', p)) as order_events_column_privileges,
  (select coalesce(string_agg(p, ',' order by p), '')
     from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as p
     where has_table_privilege('fluvo_app', 'public.tenants', p)) as tenants_privileges,
  -- Spaltenrechte auf tenants als spalte:recht; SELECT steckt schon im Tabellenrecht.
  (select coalesce(string_agg(a.attname || ':' || p, ',' order by a.attname, p), '')
     from pg_attribute a
     cross join unnest(array['INSERT', 'UPDATE', 'REFERENCES']) as p
     where a.attrelid = 'public.tenants'::regclass
       and a.attnum > 0
       and not a.attisdropped
       and has_column_privilege('fluvo_app', 'public.tenants', a.attname, p)) as tenants_column_privileges,
  (select coalesce(string_agg(relname, ',' order by relname), '')
     from fluvo_tables where not (relrowsecurity and relforcerowsecurity)) as unsealed_names;
