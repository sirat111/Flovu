-- Löschregister (ADR 0066 Abschnitt 7): die Einträge nach einer Nummer, in Nummernfolge, höchstens $2 Stück. Gelesen
-- als fluvo_backup über pg_read_all_data mit BYPASSRLS, also über alle Restaurants. Alles als Text, damit die Zeile
-- unverändert in das Register-Objekt geht: `seq` ist bigint, die Zeit in UTC auf Millisekunden.
select seq::text as seq,
       tenant_id::text as tenant_id,
       target_kind,
       target_id::text as target_id,
       to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as occurred_at
  from deletion_log
 where deletion_log.seq > $1::bigint
 -- Ausdrücklich die Zahl der Tabelle: `order by seq` sortierte nach der gleichnamigen Textspalte oben ('19' vor '2').
 order by deletion_log.seq
 limit $2::int
