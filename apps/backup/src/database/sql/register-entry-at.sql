-- Der Eintrag mit genau dieser Nummer, für die Prüfung, ob der gemerkte Stand des Schiebers noch zur Datenbank passt
-- (nach einem Rückspielen beginnt die Nummer wieder früher). Spalten wie register-after.sql.
select seq::text as seq,
       tenant_id::text as tenant_id,
       target_kind,
       target_id::text as target_id,
       to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as occurred_at
  from deletion_log
 where deletion_log.seq = $1::bigint
