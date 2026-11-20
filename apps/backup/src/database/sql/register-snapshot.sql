-- Transaktions-Schnappschuss für den Schieber des Löschregisters (ADR 0066 Abschnitt 7): ältester noch laufender und
-- nächster zu vergebender Stand. Jede Rolle darf ihn lesen; er sagt, ob eine Transaktion von damals noch laufen kann.
select pg_snapshot_xmin(pg_current_snapshot())::text as xmin,
       pg_snapshot_xmax(pg_current_snapshot())::text as xmax
