-- Besitzer und Rechte aller Objekte in public, eine Zeile je Objekt: name|art|besitzer|rechte.
-- Quelle und zurückgespielte Kopie müssen hier genau übereinstimmen.
-- Rechte werden auf die Standardrechte normalisiert: pg_dump lässt Rechte weg, die dem Standard
-- entsprechen, die Kopie hat dann keinen Eintrag statt eines ausdrücklichen. Spaltenrechte
-- (z. B. UPDATE auf eine einzelne Spalte) stehen als eigene Zeilen `tabelle.spalte|column|…`.
select c.relname || '|' || c.relkind::text || '|' || pg_get_userbyid(c.relowner) || '|'
       || coalesce(c.relacl, acldefault((case when c.relkind = 'S' then 's' else 'r' end)::"char", c.relowner))::text as line
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
union all
select c.relname || '.' || a.attname || '|column|' || pg_get_userbyid(c.relowner) || '|' || a.attacl::text
from pg_attribute a
join pg_class c on c.oid = a.attrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r', 'p', 'v', 'm', 'f')
  and a.attnum > 0
  and not a.attisdropped
  and a.attacl is not null
  and cardinality(a.attacl) > 0
union all
-- Zahl der Policies je Tabelle: eine beim Zurückspielen verlorene Policy muss auffallen.
select c.relname || '|policies|' || (select count(*) from pg_policy p where p.polrelid = c.oid)::text
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r', 'p')
order by line;
