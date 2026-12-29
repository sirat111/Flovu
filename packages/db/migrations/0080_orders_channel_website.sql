-- ============================================================================
-- Von Hand ergaenzt (ADR 0081): die Website als dritter Bestellkanal.
--
-- "orders_channel_ck" kannte bisher Telefon-KI und Annahme von Hand. Die neue Liste ist eine Obermenge der alten,
-- bestehende Zeilen erfuellen sie also. Rechte, Policies und Trigger von "orders" bleiben unveraendert.
--
-- Rueckroll: Die vorige Fassung schreibt weiter nur "voice" und "manual". Lesen kann sie "website" nicht, ihre Schemas
-- lehnen den Wert ab, und mit ihm die ganze Liste. Diese Fassung liest ihn; einen Weg, der ihn schreibt, gibt es mit ihr
-- noch nicht. Sobald es Website-Bestellungen gibt, darf bis zu ihr zurueckgerollt werden, aber nicht weiter.
--
-- Jede Bestellung schreibt in diese Tabelle. Sperrfrist 500 ms wie in 0058 und 0070: Der Umbau gibt zuerst nach (55P03),
-- ist ganz zurueckgerollt, und der Laeufer meldet ihn als wiederholbar. Die Frist begrenzt nur das Warten auf die Sperre;
-- danach liest die neue Regel einmal alle Bestellungen, bei den heutigen Mengen kurz. Am Ende gilt wieder die
-- Frist des Laeufers.
-- ============================================================================
SET LOCAL lock_timeout = '500ms';--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_channel_ck";--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_channel_ck" CHECK (channel in ('voice', 'manual', 'website'));--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
