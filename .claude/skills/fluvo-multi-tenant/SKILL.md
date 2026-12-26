---
name: fluvo-multi-tenant
description: Mandantentrennung in fluvo — tenant_id, Fastify-Middleware, PostgreSQL Row-Level-Security mit SET LOCAL, Drizzle-Muster, DB-Rollen, Zwei-Tenant-Test. Laden bei neuen Tabellen, Routen, Takten, Webhooks oder Änderungen an der Live-Meldung.
---

# Mandantentrennung

Doppelter Boden: Die Middleware setzt den Tenant, die Datenbank erzwingt ihn. Fällt eine Schicht aus, hält die andere.

## Die Falle: Verbindungs-Pool

Ein Pool gibt Verbindungen an den nächsten Request weiter. Ein `SET app.tenant_id = …` bleibt an der Verbindung hängen → der nächste Request eines anderen Restaurants läuft mit fremdem Tenant.

**Regel:** Tenant immer mit `SET LOCAL` (bzw. `set_config(..., true)`) **innerhalb einer Transaktion**. Am Transaktionsende verfällt der Wert automatisch.

```ts
// packages/db/src/with-tenant.ts — der einzige erlaubte Weg zur Datenbank (AP-017)
const TenantIdSchema = z.uuid(); // Grenzschutz, BEVOR die ID in set_config/Policy geht
export async function withTenant<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const id = TenantIdSchema.parse(tenantId);
  return runInTransaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${id}, true)`);
    return fn(tx);
  });
}
```

Die `tenantId` wird mit `z.uuid()` geprüft, bevor sie gesetzt wird — eine ungültige ID scheitert an der Grenze, statt als Text in die Policy zu gelangen. `runInTransaction` holt die Verbindung selbst und verwirft sie bei jedem Fehler. Der Pool und das drizzle-Handle (`pool.ts`) sind modulintern und werden aus `@fluvo/db` **nicht** exportiert; nach außen gibt es nur `withTenant` und den Event-Writer `appendOrderEvent`.

Kein Code außerhalb von `packages/db` greift direkt auf `db` zu. Alles läuft über `withTenant`. **Ausnahmen ohne Tenant-Kontext** sind nur klar benannte Funktionen in `packages/db`, die keine Mandantendaten lesen oder schreiben: die Auth-Resolver im Lookup-Modus (`auth-resolvers.ts`, siehe unten — leiten den Tenant erst ab) `pingDatabase` (`ping.ts`, `select 1` ohne Tabelle für `GET /api/health`, ADR 0045) und `createTenantSignals` (`tenant-signals.ts`, ADR 0076: lauscht auf `NOTIFY`, liest keine Tabelle). `NOTIFY` umgeht RLS: Die Nutzlast trägt nur die Kennung des Restaurants, verteilt wird streng danach, der Zwei-Tenant-Test am Kanal ist Pflicht. Wer Daten ohne Ereignis ändert, die das Tablet zeigt, ruft `notifyTenantChanged(tx)` selbst. Eine neue Ausnahme braucht dieselbe Begründung im Kommentar und eine Prüfung durch `tenant-isolation-guard`. Tenant-übergreifende Wartung (Löschfristen-Job) bekommt eine eigene, klar benannte Funktion, die Tenant für Tenant durchläuft — keine Rolle mit `BYPASSRLS` in der Anwendung. Die Abrechnung läuft nicht so (ADR 0069): Das Modul `billing` schreibt Abrechnungszeilen je Restaurant mit `fluvo_app`; über alle Restaurants liest nur der Betreiber-Bereich, und zwar über `withOperator` (siehe „Betreiber-Rolle“).

## Policy je Tabelle

In derselben Migration wie die Tabelle:

```sql
alter table orders enable row level security;
alter table orders force row level security;
create policy tenant_isolation on orders
  using (tenant_id = current_setting('app.tenant_id')::uuid)
  with check (tenant_id = current_setting('app.tenant_id')::uuid);
```

`current_setting` **ohne** `missing_ok`: fehlt der Tenant, schlägt die Abfrage fehl, statt alles oder nichts zu liefern. `FORCE` gilt auch für den Tabelleneigentümer.

### Sonderfall `tenants` selbst (AP-017)

`tenants` trägt keine `tenant_id` — die Policy geht über die **eigene `id`**:

```sql
create policy tenant_isolation on tenants
  using (id = current_setting('app.tenant_id')::uuid)
  with check (id = current_setting('app.tenant_id')::uuid);
```

- `fluvo_app` bekommt auf `tenants` **nur `SELECT`** — Restaurants legt nach FA-20 der Betreiber an, nicht die Laufzeitrolle (UPDATE erst mit Inhaber-Einstellungen ab AP-018+, dann mit Protokollereignis).
- Der **Anlage-Pfad** (Seed als `fluvo_migrator`, später Betreiber-Pfad) setzt `app.tenant_id` auf die **neue** id, bevor er die Zeile schreibt — so erfüllt der `with check` der Policy sich selbst. **Nie `BYPASSRLS`**, auch nicht beim Anlegen.

## Rollen

- `fluvo_migrator`: Eigentümer der Tabellen, nur für Migrationen.
- `fluvo_app`: Laufzeitrolle. Kein `BYPASSRLS`, nicht Eigentümer, auf `order_events` nur `INSERT` und `SELECT`.
- `fluvo_operator`: Betreiber-Bereich, keine Restaurant-Tabellen (siehe „Betreiber-Rolle“).

### Rollen-Setup, wie es AP-014 anlegt (`docker/postgres/init/20-fluvo-roles.sh`)

- `fluvo_migrator`: `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`. Eigentümer von DB und Schema `public`.
- `fluvo_app`: `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT`. Nur `CONNECT` auf die DB und `USAGE` auf das Schema — **kein** `CREATE`, Eigentümer von nichts. `NOINHERIT`, damit die Rolle keine Rechte über etwaige Gruppenmitgliedschaften stillschweigend erbt.
- PUBLIC-Rechte auf DB und Schema `public` sind entzogen (`REVOKE ALL … FROM PUBLIC`). Ausnahme: die PostGIS-Referenztabellen (`spatial_ref_sys`, `geometry_columns`, `geography_columns`) behalten bewusst ihr PUBLIC-`SELECT` — reine Nachschlagetabellen ohne Tenant und ohne Personenbezug.
- **Bewusst keine `DEFAULT PRIVILEGES`.** Jede Migration vergibt die Tabellenrechte für `fluvo_app` selbst und exakt. So bekommt `order_events` nur `SELECT`/`INSERT` (append-only Event-Log, kein `UPDATE`/`DELETE`), statt dass eine Default-Regel pauschal Schreibrechte auf jede neue Tabelle streut.
- `FORCE ROW LEVEL SECURITY` ist Pflicht, weil `fluvo_migrator` als Eigentümer sonst die Policy umginge (RLS gilt für den Eigentümer ohne `FORCE` nicht).
- `NO FORCE`/`FORCE` in einer Migration (etwa für eine Datenübernahme über alle Tenants) ist nur innerhalb der Migrator-Transaktion erlaubt und nur mit einem Test, dass `FORCE` danach wieder gilt (Muster: `packages/db/test/delivery-zone-migration.db.test.ts`).

### Betreiber-Rolle (ADR 0069 A)

- **Wann `withOperator`:** nur im Betreiber-Code (`apps/api/src/operator/`, `apps/api/ops/operator-*`, `packages/core/src/operator-auth/`, `packages/modules/billing/src/operator/`). Er importiert `withOperator` aus `@fluvo/db/operator` und nie den Restaurant-Weg (`withTenant`, `@fluvo/db`); umgekehrt darf nur er `@fluvo/db/operator` importieren. Das prüfen die `operator-*`-Regeln in `.dependency-cruiser.cjs`, je mit Gegenbeispiel, auch über Zwischenmodule. `operator-code-reaches-only-allowed-db` lässt in `packages/db/` nur die Positivliste `OPERATOR_DB_REACHABLE` zu: `src/operator/`, `src/pool-core.ts` (gemeinsamer Pool-Kern ohne Laufzeit-Pool), `src/database-tls.ts`, `src/schema/`. Ein neuer Eintrag braucht eine Begründung dort.
- **Betreiber-Protokoll schreiben:** nur mit `appendOperatorAudit(tx, entry)` aus `@fluvo/db/operator` (`entry`: `action`, `accountId`, `via`, bei Kunden-Handlungen `customerTenantId`, bei Rechnungsdaten `changedFields`). `action` ist ein `OperatorAuditAction` (`packages/schemas/src/operator-audit-action.ts`) aus einer festen Liste, kein Freitext; die Datenbank prüft dieselbe Liste per CHECK, eine neue Handlung braucht eine neue Migration. `accountId` ist genau bei `operator.sign_in_unknown_login` leer; `customerTenantId` ist genau bei `OPERATOR_CUSTOMER_AUDIT_ACTIONS` Pflicht, sonst verboten (CHECK `operator_audit_log_customer_ck`). `changedFields` (Spalte `changed_fields`) ist genau bei `operator.billing_details_changed` Pflicht, sonst verboten: mindestens ein Name aus `OPERATOR_BILLING_DETAIL_FIELDS`, keiner doppelt, **nie ein Wert**; ein neues Feld braucht eine Migration (CHECK). Ein Insert über den Drizzle-Query-Builder scheitert, weil `fluvo_operator` nur die Spalten `action`, `account_id`, `via`, `customer_tenant_id` und `changed_fields` einfügen darf.
- **Was `fluvo_operator` nicht darf:** kein Recht auf Restaurant-Tabellen, kein `BYPASSRLS`, erbt nichts, Mitglied von nichts, Eigentümer von nichts, höchstens 3 Verbindungen. `withOperator` setzt nie `app.tenant_id`. Tabellenrechte vergeben nur Migrationen; Policies gelten genau `TO fluvo_operator`, je Befehl eine.
- **Betreiber-Tabellen ohne `tenant_id`** (Sorte `operator_only`, heute `operator_accounts`, `operator_audit_log`, `operator_price_list_versions`) sind eine Ausnahme von Regel 6 und nur mit Sirats ausdrücklicher Zustimmung erlaubt. `fluvo_app` bekommt darauf keinerlei Recht; Protokolle nur lesen und anfügen. Eine neue gehört mit genau ihren Rechten in `OPERATOR_TABLE_GRANTS` (`packages/db/src/maintenance/migrate.ts`, über `@fluvo/db/maintenance`), die einzige Quelle für Umbau-Läufer und `operator-isolation.db.test.ts`; sonst bricht jedes spätere Einspielen vor der ersten Migration ab.
- **Automatisch erfasst:** `rls-catalogue.db.test.ts` (jede Tabelle ohne `tenant_id` muss in `EXCEPTIONS` stehen) und `operator-isolation.db.test.ts`: `fluvo_operator` hat in keinem Schema ein Recht außer auf diese Tabellen und (nur lesend) die PostGIS-Nachschlage-Objekte; alle geben `fluvo_app` nichts und haben RLS mit `FORCE`, die Sorte `operator_only` trägt keine `tenant_id`.

#### Betreiber-Tabellen: zwei Sorten (ADR 0069, Nachträge 2026-12-10 und 2026-12-16)

`operator_only` gehört keinem Restaurant (siehe oben). `per_tenant` gehört je einem Restaurant und wird von `fluvo_operator` über alle gelesen (heute `tenant_directory`, `operator_billing_details`, `operator_contract_versions`; später Posten). Für eine neue `per_tenant`-Tabelle:

- In derselben Migration: `tenant_id` mit RLS und `FORCE`; Lese-Policy `FOR SELECT TO fluvo_operator USING (true)`; `fluvo_app` und `PUBLIC` bekommen nichts. Ändern, Löschen, Leeren nur, wenn eigens entschieden. Soll `tenant_id` das Löschen des Restaurants überleben, verweist sie nie auf `tenants`: entweder kein Fremdschlüssel (`tenant_directory`) oder einer auf `tenant_directory` (`operator_billing_details`, `operator_contract_versions`).
- **Zwei Arten von Schreib-Policies**, je genau für eine Rolle: die Eigentümerin (Wartungsrolle, `TO CURRENT_USER`), gebunden an `app.tenant_id`; oder `fluvo_operator`, nur `INSERT` und `UPDATE`, gebunden an `app.operator_customer_id` (bei `UPDATE` in `USING` und `WITH CHECK`), nur für gelistete Tabellen, heute `operator_billing_details` und, nur mit `INSERT`, `operator_contract_versions`. Eine weitere Tabelle mit Betreiber-Schreiben braucht zuerst einen eigenen Nachtrag zu ADR 0069 und Sirats Ja.
- **Betreiber schreibt** nur über `withOperatorCustomer(tenantId, fn)` (`packages/db/src/operator/with-operator-customer.ts`): eigene Transaktion, setzt den Kunden nur für sie. Die Funktion bleibt intern; aus `@fluvo/db/operator` gehen nur benannte Funktionen (Muster: `saveBillingDetails` zum Überschreiben, `appendContractVersion` für nur angefügte Fassungen), die den Kunden einmal entgegennehmen und für Zeile und Protokoll benutzen. `operator-setting-rule.test.ts` verbietet `set_config`, `SET`, `ALTER ROLE` und `sql.raw` im übrigen Betreiber-Code. Setzt der Code den falschen Kunden, merkt es die Datenbank nicht: Zwei-Kunden-Test je Weg.
- Einzutragen: `OPERATOR_TABLE_GRANTS` (`kind: 'per_tenant'`, genau ihre Rechte; `INSERT` und `UPDATE` nur spaltenweise, `tenant_id` und `created_at` nie änderbar) und `PER_TENANT_TABLE_RULES` in `packages/db/test/helpers/per-tenant-policies.ts` (Schreib-Policies nach Rolle, Befehl und Ausdruck; ohne Eintrag ein Befund). Der Wächter dort läuft in `operator-isolation.db.test.ts` und `rls-catalogue.db.test.ts`.
- Feste Erwartungen nachziehen: `grants-matrix.db.test.ts` und `migrate-database.db.test.ts`; schreibt der Betreiber, auch die Listen der beschreibbaren Tabellen in `operator-isolation.db.test.ts` und `operator-write-guard.db.test.ts`.
- Der Name eines Restaurants gilt bis zur Klärung von Q98 als Personendatum: nie in Logs, Fehlermeldungen, URLs.
- Wege dazu: als Bereich in `OPERATOR_AREAS` in `apps/api/src/operator/routes.ts` einhängen, in eigener Datei. Sie liegen damit im geschützten Unter-Bereich und bekommen Rechnername-, Herkunfts- und Sitzungsprüfung (`session-guard.ts`) automatisch; das Konto der Anfrage liefert `operatorSessionOf`.
- GET-Wege eines Bereichs lesen nur. Die Herkunftsprüfung gilt nicht für GET, und Restaurant- und Betreiber-Name sind für den Browser dieselbe Site — ein GET mit Nebenwirkung wäre von einer fremden Seite auslösbar. Jede Änderung läuft über POST, PUT oder DELETE.

### DB-Tests

DB-Tests laufen **nur** über `pnpm test:db` gegen echtes PostgreSQL in Docker, verbunden als `fluvo_app` (nie Mock, nie Eigentümer-Rolle — sonst greift RLS nicht). Ohne erreichbare DB schlägt der Lauf **laut** fehl (kein stilles Überspringen). Tests, die sich als `fluvo_operator` anmelden, gehören ins Projekt `db-operator` (Liste `OPERATOR_ROLE_DB_TESTS` in `vitest.config.ts`) und laufen dort nacheinander: Die Rolle hat höchstens 3 Verbindungen. Start/Stopp/Reset der lokalen DB und die `.env`-Variablen: siehe `docs/entwicklung.md`.

## Woher kommt der Tenant?

| Eingang | Quelle |
|---|---|
| Staff-PWA | Sitzung (Cookie) → Nutzer/Gerät → Tenant |
| Restaurant-Website | Host-Header → Domain-Tabelle → Tenant |
| Voice-Webhook | Signatur prüfen → Agent-/Nummern-ID des Anbieters → eigene Zuordnungstabelle |
| Zahlungs-Webhook | Signatur prüfen → Zahlungs-ID → eigene Tabelle |
| CloudPRNT | Geräte-Token → `devices` → Tenant |
| Takt im Server | `listTenants` nennt nur Kennungen, `runTenant` arbeitet je Restaurant über `scope.transaction` |
| Live-Leitung (ADR 0076) | Sitzung beim Verbinden; `createTenantSignals` verteilt streng je Tenant |

Nie aus einem ungeprüften Feld im Request-Body.

**Tenant-agnostischer Lookup vor gesetztem Tenant:** Manche Schlüssel müssen den Tenant erst *ableiten* — `token_hash` von `devices`/`auth_sessions`/`invitations` und die Agent-ID in `voice_agents` (Voice-Webhook). Diese Schlüssel sind **global eindeutig** (Ausnahme zur „Eindeutigkeit je Tenant"-Regel, ebenso `voice_calls.provider_call_id`), und der Lese-Pfad ist eine **klar benannte, tenant-agnostische Funktion** in `packages/db` (`resolveDeviceByToken`, `resolveVoiceAgent`), die Token/Anbieter-ID → Tenant auflöst und dann `withTenant` betritt — **kein `BYPASSRLS`**.

### Gebautes Muster: Lookup-Modus in der Policy

Eine **transaktionslokale Variable** macht genau die **eine** Zeile mit diesem Schlüssel lesbar, und nur, solange **kein** Tenant gesetzt ist. Ist ein Tenant gesetzt, gilt immer `tenant_id = …`; ohne beides scheitert die Policy laut (42704). `nullif(…, '')`, weil der Wert auf einer wiederverwendeten Pool-Verbindung ein leerer String ist.

**Nie zwei permissive Policies für denselben Befehl** (etwa eine für SELECT neben einer für alle Befehle): PostgreSQL verknüpft sie mit OR ohne feste Reihenfolge, der Tenant-Zweig wirft dann ohne Tenant 42704, obwohl der Lookup träfe. Die Reihenfolge erzwingt ein `CASE`.

**Variante A — eine Policy für alle Befehle** (`devices`, `auth_sessions`, `invitations`; Migration 0008, gehärtet in 0010): Lookup-Zweig im `USING`, `WITH CHECK` nur über den Tenant.

```sql
create policy tenant_isolation on devices
  using (case
    when nullif(current_setting('app.tenant_id', true), '') is null
     and nullif(current_setting('app.auth_token_hash', true), '') is not null
      then token_hash = current_setting('app.auth_token_hash', true)
    else tenant_id = current_setting('app.tenant_id')::uuid end)
  with check (tenant_id = current_setting('app.tenant_id')::uuid);
```

**Variante B — je Befehl eine Policy** (`voice_agents`, Migration 0050): `FOR SELECT` mit demselben `CASE` über `app.voice_agent_lookup`; `FOR INSERT` nur über den Tenant; `FOR UPDATE` nur über den Tenant, `USING` sieht nur nicht widerrufene Zeilen, `WITH CHECK` verlangt `revoked_at is not null` (Widerruf endgültig, Zurücksetzen scheitert mit 42501). Keine Policy und kein Recht für DELETE. Nimm B, wenn ein Befehl eigene Bedingungen braucht.

Regeln beider Varianten:
- **Nur SELECT** im Lookup-Modus; Schreiben verlangt den Tenant; ein DB-Test belegt, dass der Lookup-Modus nicht schreiben kann.
- Lookup zuerst in eigener Transaktion, dann in einer **neuen** Transaktion `withTenant`.
- **Kein `BYPASSRLS`**, keine Eigentümer-Rolle, keine `SECURITY DEFINER`-Funktion (träfe unter `FORCE` dieselbe Policy).

### Gebautes Muster: HTTP-Grenze setzt tenant/role/actor (AP-026, `apps/api`)

- Der Tenant der Staff-PWA kommt **ausschließlich** aus der Cookie-Sitzung: `preHandler`-Hook liest `__Host-fluvo_session` (HttpOnly/Secure/SameSite=Strict), löst Sitzung + Gerät auf und setzt `request.auth = { tenantId, userId, role, deviceId }`. Jede Route ruft `withTenant(request.auth.tenantId, …)` — nie ein Feld aus dem Body.
- **Route-Body-Schemas tragen `tenant_id`/`role`/`actor`/`*_by`/`channel` NICHT.** Sie sind `.omit().strict()`-Projektionen der Kern-Schemas (`packages/schemas/src/http/route-bodies.ts`); die Route ergänzt `role`/`actor`/`tenant` aus `request.auth` und setzt `channel` serverseitig. Ein mitgeschicktes Fremdfeld → **400** (`.strict()`, strenger als ignorieren).
- **Fremd-Tenant → 404** (fremd = unbekannt, keine Existenz-Auskunft), Sperre → 423, Auth-Fehler → 401 generisch. Zwei-Tenant-Test **und** Q40-Test (Body-`role: owner` wirkungslos) je Route sind Pflicht.

### Gebautes Muster: Lesewege und Drossel (AP-072)

- **Joins zusätzlich an `tenant_id` binden** — Gürtel zu den Hosenträgern der RLS: `join orders o on o.id = c.order_id and o.tenant_id = ${TENANT}`, `left join order_customer_details d on d.order_id = o.id and d.tenant_id = o.tenant_id`, ebenso im `lateral`-Unterselect auf `order_events`. Fällt RLS durch einen Fehler an einer Policy aus, bleibt die Abfrage trotzdem im Tenant; der Planer nutzt die Indizes, die mit `tenant_id` beginnen. `TENANT` ist `current_setting('app.tenant_id')::uuid` (`packages/core/src/sql-helpers.ts`), kein Parameter aus dem Request.
- **Jede Lesestelle im Kern trägt den Tenant der Sitzung** (Regel 6): `x.tenant_id = ${TENANT}` direkt oder über `tenant_id` einer selbst gebundenen Tabelle; eine Join-Kette ohne Anker, `tenant_id = $1` und Bausteine, die erst an einen Alias der umgebenden Abfrage gebunden sind, zählen nicht. Bausteine (`sql`-Fragmente) vergleichen deshalb selbst mit `${TENANT}`. Prüft `packages/core/test/core-queries-tenant-bound.db.test.ts` über jede `sql`-Vorlage in `packages/core/src` (Helfer `sqlTemplatesOf`, `tenantBindingOf` aus `@fluvo/db/testing`), ohne Ausnahmen. Schreibziele (`update`) und `packages/modules` prüft er nicht.
- **Zwei-Tenant-Test mit Verwechslungsgefahr:** Tenant B bekommt **denselben Namen und dieselbe Rufnummern-Endung** wie A; die Suche von A darf B nie treffen (Kern und Route), die Gegenprobe als B trifft B.
- **Deckel je Mandant vor dem globalen Deckel:** Eine prozesslokale Drossel mit nur Schlüssel- und globaler Stufe lässt ein Restaurant mit vielen Geräten alle anderen ausbremsen. Die Such-Drossel hat drei Stufen (Gerät → Mandant → global, ADR 0036 Nachtrag 2026-10-23); Schlüssel aus `request.auth` (`tenantId:deviceId`), nie das Token. Die Anmelde-Drossel hat die Mandanten-Stufe noch nicht (Q72).
- **Log-Merker je Tenant:** „nur einmal loggen“-Schlüssel tragen die `tenant_id`, damit sich Restaurants nicht gegenseitig die Warnzeile wegnehmen.

## Tabellenentwurf

Migrationen fügen nur hinzu, weil ein Rückroll die Datenbank nicht zurückspielt: neue Spalten an bestehenden Tabellen ohne `NOT NULL` oder mit Vorgabewert, neue Regeln so, dass die vorige Fassung weiter schreiben kann (`pnpm check:migrations`, `docs/entwicklung.md` „Migrationen“).

- `tenant_id uuid not null references tenants(id)` auf jeder Tabelle.
- Eindeutigkeit je Tenant: `unique (tenant_id, phone)`.
- Indizes beginnen mit `tenant_id`.
- Fremdschlüssel möglichst zusammengesetzt `(tenant_id, order_id)`, damit eine Zeile nie auf einen fremden Tenant zeigen kann.
- Verweis auf eine Tabelle, aus der gelöscht wird: eigener Index (`foreign-key-delete-indexes.db.test.ts`).
- Nur-Anfügen-Tabelle: Trigger `evidence_append_only()` anhängen (Betreiber-Tabelle ohne Verweis darauf: Recht auch der Eigentümerin entziehen) und in `operator-evidence-protection.db.test.ts` eintragen (Migration 0076, ADR 0069 Nachtrag 2026-12-26).

## Zwei-Tenant-Test (Pflicht)

Für jede neue Route und jede neue Abfrage:

1. Tenant A und B mit je eigenen Daten anlegen.
2. Als A: eigene Daten sichtbar, Daten von B nicht — Liste **und** Einzelabruf per ID von B (erwartet 404).
3. Als A: Schreiben (INSERT/UPDATE) auf eine ID von B schlägt fehl und verändert nichts — **Lesen und Schreiben beide testen**, nicht nur Lesen.
4. Direkt auf DB-Ebene mit Rolle `fluvo_app` **ohne gesetzten Tenant**: kein Zugriff. Zwei präzise Fälle (AP-017):
   - **frische Verbindung** → `current_setting('app.tenant_id')` existiert nicht → SQLSTATE **42704** (`unrecognized configuration parameter`);
   - **benutzte Verbindung**, auf der der Wert am Transaktionsende verfallen ist → leerer String → `::uuid`-Cast scheitert mit SQLSTATE **22P02** (`invalid_text_representation`).

   In **beiden** Fällen kommen **keine Zeilen** heraus — genau das soll RLS ohne Tenant leisten.
5. Nacheinander A und B über **dieselbe** Pool-Verbindung (Pool-Größe 1 im Test, über die interne `FLOVU_PG_POOL_MAX`): kein Überlaufen des Tenant-Kontexts.

Tests laufen gegen echtes PostgreSQL. RLS lässt sich nicht mocken.

**Auch auf Befehlsebene (AP-018), nicht nur auf der rohen Abfrage:** Zu jedem Kern-Befehl (`createMenuItem`, `updateMenuItem`, `archiveMenuItem`, …) gehört ein Zwei-Tenant-Test, der den **ganzen Befehl** unter `withTenant(A)` gegen eine ID von B laufen lässt — erwartet `not_found` (fremd ist wegen RLS wie unbekannt), und bei B wird **nichts** verändert. Ein Befund aus Phase 4 Runde 2: Der reine Tabellen-Test genügt nicht, weil ein Befehl bei fremder ID fälschlich Erfolg melden und ein Ereignis schreiben könnte — der Befehlstest deckt genau das ab.

## `NOT VALID` für direkte `tenant_id → tenants`-Fremdschlüssel (AP-018)

In späteren Migrationen werden die **direkten** `tenant_id → tenants(id)`-Fremdschlüssel neuer Tabellen mit `NOT VALID` angelegt. Grund: `tenants` trägt seit Migration 0000 `FORCE ROW LEVEL SECURITY`. Ein normaler `ADD CONSTRAINT` löst einen **Validierungs-Scan** aus, der `tenants` joint; bei der Migration ist **kein `app.tenant_id` gesetzt**, also scheitert die RLS-Policy mit **42704**. `NOT VALID` überspringt nur den Scan der (leeren) **neuen** Tabellen — der Fremdschlüssel wird bei jedem künftigen INSERT/UPDATE **voll erzwungen**. Die eigentliche Mandanten-Wand läuft ohnehin über die **zusammengesetzten** FKs `(tenant_id, parent_id)`, die normal validiert sind. drizzle-kit verfolgt `NOT VALID` nicht → kein Drift bei `db:generate`.

## `pg` nur in `packages/db` (dependency-cruiser)

Die Regel `no-direct-pg` in `.dependency-cruiser.cjs` verbietet außerhalb von `packages/db` den Treiber `pg`, **verwandte Pakete** (`pg-pool`, `pg-native`, `pg-cursor`, `postgres`) und die Treiber-Eingänge von drizzle (`drizzle-orm/node-postgres` u. a.; `drizzle-orm` selbst bleibt erlaubt) — Regel 10 (Anbieter hinter Adaptern), einziger DB-Zugang ist `withTenant`. Eine Gegenprobe-Fixture (`apps/__fixtures__/`, von `pnpm depcruise` per `--exclude __fixtures__` ausgenommen) stellt sicher, dass die Regel wirklich rot wird.
