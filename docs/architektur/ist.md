# Ist-Architektur flovu

Heutiger Aufbau, geprüft von `pnpm check:architektur`. Ziel: [ziel.md](ziel.md).

## Bausteine

<!-- BEGIN:erzeugt (pnpm gen:architektur) -->

```mermaid
flowchart TD
  apps_api["apps/api"]
  apps_backup["apps/backup"]
  apps_site["apps/site"]
  apps_web_operator["apps/web-operator"]
  apps_web_staff["apps/web-staff"]
  packages_core["packages/core"]
  packages_db["packages/db"]
  packages_modules_printing["packages/modules/printing"]
  packages_modules_voice["packages/modules/voice"]
  packages_schemas["packages/schemas"]
  apps_api --> packages_core
  apps_api --> packages_db
  apps_api --> packages_modules_printing
  apps_api --> packages_modules_voice
  apps_api --> packages_schemas
  apps_site --> packages_schemas
  apps_web_operator --> packages_schemas
  apps_web_staff --> packages_schemas
  packages_core --> packages_db
  packages_core --> packages_schemas
  packages_db --> packages_schemas
  packages_modules_printing --> packages_core
  packages_modules_printing --> packages_db
  packages_modules_printing --> packages_schemas
  packages_modules_voice --> packages_core
  packages_modules_voice --> packages_db
  packages_modules_voice --> packages_schemas
```

| Baustein | Paket | hängt ab von | Ordner unter `src/` |
|---|---|---|---|
| `apps/api` | `@fluvo/api` | `packages/core`, `packages/db`, `packages/modules/printing`, `packages/modules/voice`, `packages/schemas` | `error-report`, `mail`, `operator`, `plugins`, `routes`, `staff-access` |
| `apps/backup` | `@fluvo/backup` | – | `database`, `register`, `storage` |
| `apps/site` | `@fluvo/site` | `packages/schemas` | `bausteine`, `lib`, `pages`, `server` |
| `apps/web-operator` | `@fluvo/web-operator` | `packages/schemas` | `areas`, `fonts`, `session` |
| `apps/web-staff` | `@fluvo/web-staff` | `packages/schemas` | `activation`, `ai-intake`, `amend`, `api`, `area`, `callbacks`, `connectivity`, `error-report`, `fonts`, `late`, `live`, `new-order`, `operator`, `orders`, `outage`, `owner`, `printing`, `pwa`, `screens`, `today` |
| `packages/core` | `@fluvo/core` | `packages/db`, `packages/schemas` | `operator-auth` |
| `packages/db` | `@fluvo/db` | `packages/schemas` | `maintenance`, `operator`, `schema` |
| `packages/modules/printing` | `@fluvo/module-printing` | `packages/core`, `packages/db`, `packages/schemas` | – |
| `packages/modules/voice` | `@fluvo/module-voice` | `packages/core`, `packages/db`, `packages/schemas` | `providers`, `speech`, `testing` |
| `packages/schemas` | `@fluvo/schemas` | – | `http` |

Maschinell geprüfte Abhängigkeitsregeln (`.dependency-cruiser.cjs`):

- `no-cross-module`
- `module-allowed-deps`
- `app-allowed-deps`
- `app-src-no-node-builtins`
- `backup-allowed-deps`
- `s3-only-in-storage-adapter`
- `core-allowed-deps`
- `db-allowed-deps`
- `no-maintenance-in-runtime`
- `no-tools-in-runtime`
- `operator-code-only-via-operator-db`
- `operator-db-unreachable-outside-operator-code`
- `operator-code-imported-only-by-operator-places`
- `operator-mount-only-through-api-folder`
- `operator-code-reaches-only-allowed-db`
- `operator-account-admin-only-from-commands`
- `operator-client-stays-out-of-test-helpers`
- `no-relative-import-into-other-package`
- `external-packages-unlisted-place`
- `external-packages-tests`
- `provider-only-through-connection-point`
- `providers-do-not-know-each-other`
- `schemas-allowed-deps`
- `tools-no-path-into-packages`
- `no-circular`
- `no-direct-pg`
- `no-testing-helpers-in-src`
- `no-test-doubles-in-src`

<!-- END:erzeugt -->

## Was jeder Baustein tut

| Baustein | Zweck | Einstieg | gehört nie hierher |
|---|---|---|---|
| `apps/api` | HTTP-Server: prüft Eingaben, setzt Tenant, ruft Kern und Module, startet Hintergrund-Takte | `apps/api/src/server.ts`, `apps/api/src/app.ts:buildApp` | SQL, Fachregeln |
| `apps/backup` | Eigener Prozess: Datenbank sichern, verschlüsseln, ablegen | `apps/backup/src/main.ts` | Import aus anderen Bausteinen |
| `apps/site` | Öffentliche Restaurant-Website (Astro, nur Server): zeigt je Auftritt die Karte, sonst neutrale Fehlseite; nur ansehen, kein Bestellen | `apps/site/src/pages/index.astro` | Preise oder Rechte rechnen, Client-Skript, Import außer `@fluvo/schemas` |
| `apps/web-operator` | Oberfläche des Betreiber-Bereichs, eigener Rechnername | `apps/web-operator/src/main.tsx` | Import aus `apps/web-staff`, `packages/core` oder `packages/db` |
| `apps/web-staff` | PWA für Annahme und Inhaber | `apps/web-staff/src/main.tsx` | Beträge oder Rechte berechnen; Netz außerhalb von `apps/web-staff/src/api` |
| `packages/core` | Fachlogik: Befehle, Lesewege, Regeln, Ereignis-Verteiler | `packages/core/src/index.ts` | Anbieter-Code, HTTP |
| `packages/db` | Schema, Migrationen, Tenant-Transaktion, Ereignisprotokoll, Token-Auflösung | `packages/db/src/with-tenant.ts:withTenant` | Fachregeln |
| `packages/modules/printing` | Bons: Warteschlange, Layout, Star-CloudPRNT-Adapter | `packages/modules/printing/src/index.ts:registerPrintingModule` | Import aus anderen Modulen |
| `packages/modules/voice` | Telefon-KI: Retell-Adapter, Vorab-Entscheidung, Prüf-Funktionen, Agenten-Abgleich je Rolle, KI-Schalter | `packages/modules/voice/src/index.ts` | Audio, Import aus anderen Modulen |
| `packages/schemas` | Zod-Schemas und Typen aller Grenzen | `packages/schemas/src/index.ts` | Datenbank, Logik mit Nebenwirkung |

## Abläufe

### Bestellung anlegen

1. Annahme sendet `POST /api/orders` mit Idempotenz-Schlüssel: `apps/web-staff/src/api/new-order.ts:createOrder`.
2. `apps/api/src/plugins/auth.ts:requireSession` löst das Cookie zu Tenant, Person, Rolle.
3. `apps/api/src/routes/orders.ts:orderRoutes` prüft den Body, ruft in `withTenant` den Kern-Befehl; Kanal `manual`, sofort quittiert.
4. `packages/core/src/create-order.ts:createOrder` gibt bei bekanntem Schlüssel die vorhandene zurück.
5. `priceOrderDraft` lehnt einen abgeschlossenen Tag ab (`packages/core/src/business-day-gate.ts:isBusinessDayClosedForNewOrders`), rechnet Preise serverseitig.
6. `createOrder` schreibt `orders` samt Positionen.
7. `packages/db/src/append-order-event.ts:appendOrderEvent` schreibt in derselben Transaktion `order.created` nach `order_events` und `event_dispatch`.

### Ereignis bis Bon

1. `apps/api/src/dispatch-loop.ts:createDispatchLoop` (Takt: `apps/api/src/pass-loop.ts`) ruft jede Sekunde `packages/core/src/dispatch-pass.ts:runDispatchPass`.
2. Er liest Tenants mit offenen Zeilen (`packages/db/src/dispatch-scan.ts:listTenantsWithPendingDispatch`), ruft je Tenant in `withTenant` die Handler aus `apps/api/src/modules.ts:createModuleRegistry`, die `packages/core/src/entitlement.ts:hasEntitlement` freigibt (heute immer).
3. Bei `order.created` legt `packages/modules/printing/src/handlers.ts:queueInitialPrintJobs` je Exemplar eine Zeile in `print_jobs`. Quittiert niemand, schreibt der Takt `packages/modules/printing/src/unacknowledged-print-timer.ts:unacknowledgedPrintTimer` über `packages/core/src/record-unacknowledged-print.ts:recordUnacknowledgedPrint` ein Ereignis; derselbe Weg druckt.
4. `POST /api/cloudprnt` → `apps/api/src/routes/cloudprnt.ts:poll` erkennt den Drucker (`packages/db/src/auth-resolvers.ts:resolvePrinterByCredentials`), meldet `jobReady` samt Auftragskennung.
5. `GET /api/cloudprnt` → `packages/modules/printing/src/print-queue.ts:fetchNextPrintJob`: sperrt den Auftrag, zieht überholte zurück, rendert (`packages/modules/printing/src/receipt-layout.ts:renderReceipt`), kodiert über `packages/modules/printing/src/print-provider.ts:starCloudPrnt`.
6. `DELETE /api/cloudprnt` → `confirmPrintJob`: gedruckt, erneut wartend, zurückgezogen oder fehlgeschlagen.
7. `apps/api/src/print-watch-pass.ts:runPrintWatchPass` meldet zu lange wartende Bons.

### Live-Meldung am Tablet

1. `appendOrderEvent` und die Zettel-Befehle (`packages/core/src/callback-tickets.ts`) senden in ihrer Transaktion nur die Kennung: `packages/db/src/tenant-changed.ts:notifyTenantChanged`.
2. `packages/db/src/tenant-signals.ts:createTenantSignals` lauscht je Prozess auf einer Pool-fremden Verbindung, verteilt je Restaurant.
3. `apps/api/src/live-lines.ts:createLiveLines` schreibt „neu laden“ auf offene Leitungen (`GET /api/live/stream`, SSE).
4. Das Tablet fragt darauf, sonst getaktet, `GET /api/live/state`: `packages/core/src/read-live-state.ts:readLiveState`.
5. `apps/web-staff/src/live/use-shell-live.ts:useShellLive` klingelt, zählt Rückrufe, lädt nach.

### Anmeldung mit Gerät und PIN

1. Ein Gerät entsteht beim Einlösen einer Einladung (`packages/core/src/redeem-invitation.ts:redeemInvitation`) oder Anlegen eines weiteren (`packages/core/src/register-device.ts:registerDevice`); das Tablet behält den Geräte-Code (`apps/web-staff/src/device-token.ts:writeDeviceCode`).
2. `apps/web-staff/src/api/auth.ts:createAuthApi` holt damit die Personen (`POST /api/auth/people`), sendet Code, Person, PIN an `POST /api/auth/login`.
3. `apps/api/src/routes/auth.ts:authRoutes` drosselt je IP und Gerät, ruft `packages/core/src/sign-in.ts:signIn`.
4. `signIn` findet Gerät und Tenant über `resolveDeviceByToken`, öffnet selbst `withTenant`, prüft Sperrfrist und PIN, ersetzt die Geräte-Sitzung.
5. Das Token geht nur als HttpOnly-Cookie hinaus (`COOKIE_NAME`).
6. Jede weitere Anfrage: `requireSession` → `packages/db/src/auth-resolvers.ts:resolveSession`.

### Tagesabschluss

1. Inhaber-Bereich: `apps/web-staff/src/api/owner-closing.ts:createOwnerClosingApi` → `POST /api/business-days/close`.
2. `apps/api/src/routes/business-days.ts:businessDayRoutes` lässt nur Rolle `owner` durch, ruft in `withTenant` `packages/core/src/close-business-day.ts:closeBusinessDay`.
3. Er lehnt einen künftigen Tag ab, nimmt den Advisory-Lock je Tenant/Geschäftstag (`packages/core/src/closing-lock.ts:closingLockKey`).
4. Ist der Tag geschlossen, kommt sein Abschluss zurück.
5. Offene Bestellungen ergeben `day_not_closable`.
6. Sonst schreibt er `business_day_closings` und `business_day.closed`.

Routen für Schichten und Abrechnung (`apps/api/src/routes/shifts.ts`, `apps/api/src/routes/settlements.ts`) sind nicht registriert.

### Anruf über die Telefon-KI

1. Eingänge gibt es nur mit Retell-Schlüsseln (`apps/api/src/voice-env.ts:parseVoiceEnv`, `apps/api/src/routes/voice-retell.ts:voiceRetellRoutes`).
2. Jede Anfrage: Signatur über den rohen Body (`apps/api/src/routes/voice-retell-common.ts:readSignedBody`), dann Agent → Tenant, Rolle (`packages/db/src/voice-agent-resolver.ts:resolveVoiceAgent`).
3. Anrufbeginn: `apps/api/src/routes/voice-retell-events.ts:receiveCallEvent` → `packages/modules/voice/src/call-log.ts:recordCallStarted`.
4. Funktionsaufruf: `apps/api/src/routes/voice-retell-functions.ts:receiveFunctionCall` nur für Rolle `order`, mit Frist, sonst übergibt sie an Menschen.
5. `packages/modules/voice/src/handle-check-call.ts:handleFunctionCall` prüft Artikel, Adresse, Öffnung, bekannte Kunden, legt Angebot (`packages/core/src/saved-quotes.ts:saveOrderQuote`), Bestellung und Rückruf-Zettel an, über `packages/modules/voice/src/check-port.ts:tenantCheckPort` im Kern.
6. Anrufende: `recordCallEndedDiscardingQuotes` verwirft Angebote; hob der Notfall-Agent unaufgefordert ab, meldet `apps/api/src/routes/voice-retell-events.ts:reportWebhookFallback` `server.voice_webhook_fallback`.

Daneben: Abgleich-Takte (`packages/modules/voice/src/register-voice-module.ts:registerVoiceModule`), Ausfall-Wächter (`apps/api/src/voice-provider-watch.ts:createVoiceProviderWatch`).

**Vor dem Abheben:** `POST /api/voice/retell/call-inbound` (`apps/api/src/routes/voice-retell-inbound.ts:receiveInboundCall`) prüft die Signatur, ordnet Agent → Tenant zu; `gatherState` liest KI-Schalter, Öffnung, zweite Nummer, veröffentlichte Agenten; `packages/modules/voice/src/inbound-decision.ts:decideInbound` wählt Bestell-Agent, Notfall-Agent, Ablehnung oder leer, `apps/api/src/routes/voice-inbound-flood.ts:createInboundFloodGate` lenkt Überlast zum Notfall-Agenten; `packages/modules/voice/src/call-log.ts:recordWebhookDecision` hält die Entscheidung fest, nach einer Sekunde antwortet der Server leer.

**KI-Annahme umschalten:** `GET /api/ai-intake` → `packages/modules/voice/src/intake-state.ts:readAiIntakeState`, `PUT` → `packages/modules/voice/src/set-ai-intake.ts:setAiIntake`.

### Website (Schaufenster)

`apps/site` wählt per `Host`-Kopfzeile einen Auftritt (`apps/site/src/lib/page.ts:resolveStartPage`), liest Karte und Liefergebiete über `GET /api/public/menu` (`apps/api/src/routes/public-menu.ts`) → `packages/db/src/site-host-resolver.ts:resolveTenantByHost` → `withTenant` → `packages/core/src/public-menu.ts:readPublicMenu`, zeigt sonst die neutrale Fehlseite und liegt in keinem Image.

## Abweichungen vom Ziel

Übrige Zielpunkte: erfüllt.

| Zielpunkt | Stand | Beleg |
|---|---|---|
| Z4 | teilweise | `packages/core/src/order-quote-cleanup.ts` öffnet `withTenant`, heißt nicht `*-pass.ts`; `packages/core/src/sign-in.ts` nicht in `identity/` |
| Z5 | teilweise | Routen setzen Kern und Modul zusammen oder tragen Ablauf-Logik, etwa `apps/api/src/routes/cloudprnt.ts`, `apps/api/src/routes/voice-retell-inbound.ts`, `apps/api/src/routes/orders.ts`, `apps/api/src/routes/order-reprint.ts` |
| Z9 | offen | `packages/core/src` hat keine Unterordner |
| Z10 | offen | keine `.rule.ts`-Datei; keine Regel in `.dependency-cruiser.cjs` |
| Z11 | teilweise | `packages/modules/printing/src/print-queue.ts` und `packages/modules/printing/src/handlers.ts` lesen `orders`, `order_revisions`, `order_events` per SQL |
| Z12 | teilweise | eingefrorene Ausreißer über der Zielgrenze noch in `tools/lint-limits/frozen-limits.mjs` |
| Z13 | offen | `apps/web-staff/src/owner` hat keine Unterordner |
| Z14 | offen | Zeilentypen an `tx.execute<…>` von Hand, etwa in `packages/core/src/create-order.ts` |
| Z15 | teilweise | kein Baustein hat eine `CLAUDE.md`; mehrere Skills über der Größengrenze; Routentabelle und Befehlsverzeichnis fehlen |
