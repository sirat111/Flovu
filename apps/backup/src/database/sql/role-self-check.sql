-- Selbstprüfung der Sicherungsrolle (ADR 0062 D3), eine Zeile für die Rolle mit dem Namen $1.
-- Läuft unter jeder Rolle gleich: Rechte werden über has_*_privilege für die genannte Rolle gefragt.
-- Erwartet für fluvo_backup: role_exists, bypasses_rls, inherits, read_only, reads_all_data wahr;
-- alles andere falsch bzw. 0.
with target as (
  select r.oid, r.rolname, r.rolsuper, r.rolbypassrls, r.rolcreatedb, r.rolcreaterole,
         r.rolreplication, r.rolinherit
  from pg_roles r
  where r.rolname = $1::name
),
-- Rollen-Einstellung default_transaction_read_only, gültig für alle Datenbanken oder für diese.
settings as (
  select unnest(s.setconfig) as setting
  from pg_db_role_setting s
  join target t on t.oid = s.setrole
  where s.setdatabase in (0, (select oid from pg_database where datname = current_database()))
),
memberships as (
  select g.rolname
  from pg_auth_members m
  join target t on t.oid = m.member
  join pg_roles g on g.oid = m.roleid
),
-- Rollen, die Mitglied der Rolle sind: Sie erbten deren Leserecht über alle Restaurants.
members as (
  select m.member
  from pg_auth_members m
  join target t on t.oid = m.roleid
),
-- Besitz in allen Datenbanken der Instanz (pg_shdepend führt Besitz instanzweit) und Datenbanken.
owned as (
  select d.objid
  from pg_shdepend d
  join target t on t.oid = d.refobjid
  where d.refclassid = 'pg_authid'::regclass and d.deptype = 'o'
  union all
  select db.oid from pg_database db join target t on t.oid = db.datdba
),
-- Schreibrechte außerhalb des Systemkatalogs: auf Tabellen, auf einzelne Spalten und auf Sequenzen
-- (USAGE erlaubt nextval, UPDATE setval — beides schreibt).
writable as (
  select c.oid
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join target t
  where c.relkind in ('r', 'p', 'v', 'm', 'f')
    and n.nspname not in ('pg_catalog', 'information_schema')
    and n.nspname not like 'pg\_toast%'
    and (
      has_table_privilege(t.oid, c.oid, 'INSERT')
      or has_table_privilege(t.oid, c.oid, 'UPDATE')
      or has_table_privilege(t.oid, c.oid, 'DELETE')
      or has_table_privilege(t.oid, c.oid, 'TRUNCATE')
      or has_any_column_privilege(t.oid, c.oid, 'INSERT')
      or has_any_column_privilege(t.oid, c.oid, 'UPDATE')
    )
  union all
  select c.oid
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join target t
  where c.relkind = 'S'
    and n.nspname not in ('pg_catalog', 'information_schema')
    and (
      has_sequence_privilege(t.oid, c.oid, 'USAGE')
      or has_sequence_privilege(t.oid, c.oid, 'UPDATE')
    )
)
select
  exists (select 1 from target) as role_exists,
  coalesce((select rolsuper from target), false) as is_superuser,
  coalesce((select rolbypassrls from target), false) as bypasses_rls,
  coalesce((select rolcreatedb from target), false) as can_create_db,
  coalesce((select rolcreaterole from target), false) as can_create_role,
  coalesce((select rolreplication from target), false) as can_replicate,
  coalesce((select rolinherit from target), false) as inherits,
  exists (select 1 from settings where setting = 'default_transaction_read_only=on') as read_only,
  exists (select 1 from memberships where rolname = 'pg_read_all_data') as reads_all_data,
  (select count(*) from memberships where rolname <> 'pg_read_all_data')::int as extra_memberships,
  (select count(*) from members)::int as members,
  (select count(*) from owned)::int as owned_objects,
  (select count(*) from writable)::int as writable_tables;
