-- ============================================================================
-- Von Hand geschrieben (ADR 0059 Fragen 9 und 10, ADR 0064): Der Server prueft beim Start, ob alle
-- Migrationen angewandt sind, und liest dafuer das Ledger `drizzle.__drizzle_migrations` mit der
-- Laufzeitrolle. Sie bekommt genau das Leserecht: `USAGE` auf das Schema (kein `CREATE`) und `SELECT` auf
-- die Tabelle — kein Schreiben, Aendern, Loeschen, kein Recht auf die Sequenz. Sonst koennte das Programm
-- den Stand der Datenbank verfaelschen, den Sicherung und Umbau-Laeufer lesen. Das Ledger traegt keine
-- Mandantendaten, deshalb ohne RLS.
--
-- Schema und Tabelle legt der Migrator vor der ersten Migration an; sie gehoeren `fluvo_migrator`.
-- ============================================================================
GRANT USAGE ON SCHEMA "drizzle" TO "fluvo_app";--> statement-breakpoint
GRANT SELECT ON TABLE "drizzle"."__drizzle_migrations" TO "fluvo_app";
