-- Reihenfolge der Sperren: `voice_calls` → `order_quotes` → `orders` → `tenants`. Die Sprachwege nehmen ihre Tabellen
-- in anderer Reihenfolge (`create_order` liest `orders` vor `order_quotes`), aber jeder sperrt zuerst die Zeile seines
-- Anrufs in `voice_calls`: Sie wirkt als Tor. Haelt der Umbau `voice_calls`, kommt kein Sprachweg an eine weitere
-- Tabelle; haelt ein Sprachweg seine Anruf-Zeile, wartet der Umbau schon am ersten Schritt, bevor er etwas anderes
-- haelt. Der Fremdschluessel von `voice_calls` auf `orders` sperrt beide Tabellen und steht deshalb erst nach den
-- Schritten an `orders`.
--
-- Die Lesewege der Mitarbeiter-App haben kein solches Tor und lesen `tenants` vor `orders`, umgekehrt wie der Umbau.
-- Treffen sie sich, loest PostgreSQL die Verklemmung nach `deadlock_timeout` (1 s) auf, indem es eine Seite abbricht;
-- traefe es die Anfrage der App, bekaeme sie einen 500. Darum gilt fuer diesen Umbau eine Sperrfrist von 500 ms, deutlich
-- darunter: Der Umbau gibt zuerst nach (55P03), ist ganz zurueckgerollt, und der Laeufer meldet ihn als wiederholbar.
-- Loest PostgreSQL doch eine Verklemmung mit dem Umbau auf (40P01), gilt dasselbe.
--
-- `SET LOCAL` wirkt, weil der Laeufer (Migrator von drizzle-orm, auch fuer `pnpm db:migrate` und das Test-Setup) alle
-- offenen Migrationen in einer Transaktion anwendet. Aus demselben Grund gaelte die Frist auch fuer die folgenden
-- Migrationen desselben Laufs; am Ende dieser Datei setzt `SET LOCAL lock_timeout TO DEFAULT` sie deshalb auf den Wert
-- zurueck, mit dem der Laeufer die Verbindung geoeffnet hat (`FLOVU_MIGRATE_LOCK_TIMEOUT_MS`, ADR 0064). Beides belegt
-- packages/db/test/migrate-database.db.test.ts.
--
-- Die CHECKs pruefen bestehende Zeilen sofort (ohne NOT VALID), bewusst: Alle Bestandszeilen tragen in den neuen
-- Spalten NULL und bestehen sicher, und die Tabellen sind im Piloten klein. Bei gewachsener Tabelle kuenftig
-- NOT VALID und VALIDATE in einer eigenen Folgemigration.
SET LOCAL lock_timeout = '500ms';--> statement-breakpoint
ALTER TABLE "voice_calls" ADD COLUMN "order_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "voice_calls_tenant_order_uq" ON "voice_calls" USING btree ("tenant_id","order_id") WHERE order_id is not null;--> statement-breakpoint
ALTER TABLE "voice_calls" ADD CONSTRAINT "voice_calls_order_outcome_ck" CHECK (order_id is null or (outcome is not null and outcome = 'ordered'));--> statement-breakpoint
ALTER TABLE "order_quotes" ADD COLUMN "promised_minutes" integer;--> statement-breakpoint
ALTER TABLE "order_quotes" ADD CONSTRAINT "order_quotes_promised_minutes_ck" CHECK (promised_minutes > 0);--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "quoted_minutes" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_quoted_minutes_ck" CHECK (quoted_minutes > 0);--> statement-breakpoint
ALTER TABLE "voice_calls" ADD CONSTRAINT "voice_calls_tenant_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."orders"("tenant_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "is_test" boolean DEFAULT false NOT NULL;--> statement-breakpoint

-- ============================================================================
-- Von Hand ergaenzt (ADR 0069 Messvorgabe, ADR 0070): Bestellung aus dem Angebot.
--
-- Die vorgelesene Zeit: `order_quotes.promised_minutes` haelt, was das Angebot zusagt, `orders.quoted_minutes`, was
-- davon bei der Bestellung vorgelesen wurde. Beide sind leer ohne Zusage und sonst positiv. Die Laufzeitrolle schreibt
-- sie nur beim Anlegen (INSERT auf Tabellenebene aus 0002 bzw. 0056) und aendert sie nie: Eine Zeit umstellen geht
-- ueber `confirmed_minutes`, das Angebot bleibt, wie es gerechnet wurde. Darum kein neues Spaltenrecht.
--
-- `voice_calls.order_id`: die Bestellung, die der Anruf angelegt hat. Der zusammengesetzte Fremdschluessel auf den
-- eindeutigen Index (`tenant_id`, `id`) der Bestellungen bindet sie an dasselbe Restaurant; eine Bestellung eines
-- anderen Restaurants laesst sich nicht eintragen. Er ist NOT VALID wie in 0042 und 0052, ohne dass etwas ungeprueft
-- bleibt: Alle Bestandszeilen tragen `order_id = NULL` (die Spalte entsteht hier), jede neue und jede geaenderte Zeile
-- prueft er voll. Ohne NOT VALID bricht das Anlegen ab: Die Pruefung laeuft als Eigentuemer ohne `app.tenant_id` durch
-- die Policy von `voice_calls` (FORCE RLS) und scheitert mit 42704, auch wenn keine Zeile eine Bestellung traegt.
-- Der eindeutige Teilindex laesst je Bestellung hoechstens einen Anruf zu, Anrufe ohne Bestellung beliebig viele.
-- Eine Bestellung steht nur an einem Anruf mit dem Ergebnis `ordered`, nie an einem ohne Ergebnis. Die Laufzeitrolle
-- darf die Spalte fortschreiben, zusammen mit dem Ergebnis.
--
-- `tenants.is_test`: die Testmarke. Ein neues Restaurant ist nie eines. Die Laufzeitrolle liest sie (SELECT auf
-- Tabellenebene aus 0000) und bekommt bewusst kein Recht, sie zu aendern: Sonst koennte sich ein Restaurant selbst aus
-- Provision und Kennzahlen nehmen. Gesetzt wird sie nur ausserhalb der Laufzeit.
-- ============================================================================
GRANT UPDATE ("order_id") ON "voice_calls" TO "fluvo_app";--> statement-breakpoint
-- Die Sperrfrist dieses Umbaus endet hier; die folgenden Migrationen desselben Laufs warten wieder so lange wie der
-- Laeufer (siehe Kopf).
SET LOCAL lock_timeout TO DEFAULT;
