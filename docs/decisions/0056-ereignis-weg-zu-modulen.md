# 0056 · Ereignis-Weg zu den Modulen: Outbox-Verteiler, Modul-Anbindung und Zeitgeber (AP-087 S1)

- **Status:** angenommen
- **Stufe:** [STACK] — baut den in `briefing.md` §Stack („Events/Audit: Outbox-Muster", „Jobs: pg-boss") und im Skill `fluvo-core-domain` bereits beschriebenen, aber nie gebauten Weg. Respektiert [FEST] Regel 1 (ein Prozess, nur Postgres — kein Kafka/Redis), Regel 2 (Modulgrenze), Regel 3 (`createOrder` bleibt der eine Eingang), Regel 5 (Zeitgeber und Verteilung sind deterministischer Code), Regel 6 (RLS + `SET LOCAL`, kein `BYPASSRLS`), Regel 7 (`order_events` nur anfügen), Regel 8 (keine Personendaten in Logs), Regel 10 (Anbieter hinter Adaptern). Berührt AP-087 Punkte 1, 6, 7, 8 und die Antworten F1, F3, F6.
- **Datum:** 2026-11-11
- **Entschieden von:** Sirat, 2026-11-11 (alle Empfehlungen F-A bis F-E übernommen)

## Anlass

Scheibe S1 des Druck-Moduls braucht den ersten Weg, auf dem ein Fachmodul (`packages/modules/printing`) zuverlässig auf Kern-Ereignisse reagiert. Heute gibt es ihn nicht: Die Outbox-Tabelle `event_dispatch` steht mit RLS in der Datenbank (`packages/db/src/schema/event-dispatch.ts`, Migration `0000`, Grant `SELECT, INSERT, UPDATE` für `fluvo_app`), aber **kein Produktionscode schreibt oder liest sie**. Es fehlen Verteiler, Modul-Kontext, ein Weg zum Lesen über Tenants hinweg ohne `BYPASSRLS` und jeder Zeitgeber (AP-087 Punkt 6). Der Skill `fluvo-core-domain` beschreibt das Ziel bereits: „Nach dem Commit werden die Events in-process an die Module verteilt (Outbox-Muster: ein Verteiler liest unverarbeitete Events, damit nach einem Absturz nichts verloren geht)." Dieser ADR legt fest, **wie**.

## Entscheidung

### 1. Outbox-Eintrag entsteht in derselben Transaktion wie das Ereignis

`appendOrderEvent` (`packages/db/src/append-order-event.ts`) ist der einzige Schreibweg ins Log. Es fügt künftig **in derselben Transaktion** eine `event_dispatch`-Zeile (`status = 'pending'`) für das gerade geschriebene Ereignis an. Nur der Pfad `recorded` schreibt eine Dispatch-Zeile; `already_recorded` und `idempotency_key_reused` schreiben keine (es gibt kein neues Ereignis). So können Log und Outbox nie auseinanderlaufen: Jedes aufgezeichnete Ereignis bekommt genau eine Outbox-Zeile, atomar mit dem Commit des Kern-Befehls.

**Für welche Ereignisarten:** für **alle** Ereignisse (auch die ohne Bestellbezug). Begründung: Der Verteiler soll nie raten müssen, ob ein neuer Ereignistyp zugestellt werden muss; die Entscheidung „interessiert mich das?" trifft allein der Handler des Moduls. Das kostet Outbox-Zeilen für Ereignisse, die kein Modul liest — bei Pilot-Mengen vernachlässigbar, und eine erledigte Zeile (`dispatched`) ist billig.

### 2. Verteiler: eine Hintergrund-Schleife im `apps/api`-Prozess

Ein Monolith mit einem Deployment (ADR 0035, ein Serverprozess). Der Verteiler ist **keine eigene Anwendung und kein Redis/Kafka** (Regel 1), sondern eine Hintergrund-Schleife, die `buildApp`/`server.ts` beim Start neben den Routen aufzieht und beim `shutdown` sauber beendet.

- **Wecker:** eine Abfrage-Schleife im festen Takt (Vorschlag ~1 s, hereingereicht/konfigurierbar). LISTEN/NOTIFY als späterer Beschleuniger ist möglich, bringt aber eine eigene, dauerhaft offene Verbindung (ein bewegliches Teil) — für den Piloten **nicht** nötig, ein Bon innerhalb ~1 s ist schnell genug.
- **Claim:** Pro Durchlauf pro Tenant `SELECT … FOR UPDATE SKIP LOCKED` auf die `pending`-Zeilen, damit auch bei einem zweiten Prozess (Deploy-Überlappung) nichts doppelt läuft.
- **Reihenfolge je Bestellung:** `event_dispatch` trägt heute keine `order_id`/`seq` (`packages/db/src/schema/event-dispatch.ts`). Der Verteiler liest beide per Join auf `order_events` im Tenant-Kontext: `join order_events e on e.tenant_id = d.tenant_id and e.id = d.event_id` (unter RLS, zusätzlich an `tenant_id` gebunden). Je Tenant wird nach `seq` **aufsteigend** verarbeitet; ein noch offenes älteres Ereignis **derselben Bestellung** hält die jüngeren derselben Bestellung zurück — keine `dispatched`-Markierung springt über eine offene Lücke (sonst sähe `printing` z. B. `order.amended` vor dem gescheiterten `order.created`). Verschiedene Bestellungen blockieren sich nicht. Ereignisse ohne Bestellbezug (`order_id`/`seq` null) tragen keine solche Ordnung und werden einzeln zugestellt.
- **Zustellung mindestens einmal, Handler idempotent:** Eine Zeile wird erst auf `dispatched` (mit `dispatched_at`) gesetzt, **nachdem alle** registrierten Handler für dieses Ereignis erfolgreich waren. Wirft ein Handler, bleibt die Zeile `pending` und wird später erneut versucht. Weil Handler idempotent sind (Skill `new-module`), ist das erneute Ausführen bereits erfolgreicher Handler desselben Ereignisses unschädlich (beim Druck sichert das der Idempotenz-Schlüssel aus Punkt 6). `order_events` wird dabei nie geändert (Regel 7); verändert wird nur `event_dispatch`.
- **Fehlerbuchführung in eigener Transaktion:** Claim, Handler und `dispatched` laufen in **einer** `withTenant`-Transaktion; wirft ein Handler, rollt sie zurück und die Zeile bleibt `pending`. Das Hochzählen von `attempts`, das Setzen von `last_error_code` und `next_attempt_at` sowie der Übergang nach `failed` (Punkt 8) geschehen **danach** in einer **zweiten, kurzen** `withTenant`-Transaktion. Sonst nähme der Rollback des Handlers die Zählung mit, und eine dauerhaft scheiternde Zeile bliebe ewig `pending` ohne Spur — gegen „nichts verschwindet lautlos".
- **Neustart:** `pending`-Zeilen überleben den Neustart und werden erneut zugestellt — genau das verlangt die S1-Vorführung („nach Neustart keine Doppelwirkung").

### 3. Mandantentrennung beim Verteilen ohne `BYPASSRLS`

Der Verteiler muss tenant-übergreifend sehen, **welche** Tenants offene Arbeit haben — das darf `fluvo_app` unter `tenant_isolation` nicht. Statt `BYPASSRLS` (vom Skill `fluvo-multi-tenant` ausdrücklich verboten) der bereits gebaute **Lookup-Modus** analog zu `token_lookup` auf `devices` (AP-026): eine **zweite, enge, nur-SELECT**-Policy auf `event_dispatch`, die bei gesetzter transaktionslokaler Variable `app.dispatch_scan` die `pending`-Zeilen sichtbar macht — **und nur deren Schlüssel** (`tenant_id`, `event_id`, `status`). `event_dispatch` trägt keine Personendaten, der Scan gibt also nie etwas Schützenswertes preis.

Ablauf (klar benannte, tenant-agnostische Funktion in `packages/db`, wie `auth-resolvers.ts`):
1. Scan-Transaktion: `set_config('app.dispatch_scan', 'on', true)` → `SELECT DISTINCT tenant_id FROM event_dispatch WHERE status = 'pending'` → Liste der Tenants mit Arbeit.
2. Pro Tenant eine **neue** `withTenant(tenantId, …)`-Transaktion (voller `tenant_isolation`-Pfad, `SET LOCAL`): Zeilen claimen (SKIP LOCKED), Handler laufen, Zeile auf `dispatched`.

`app.dispatch_scan` und `app.tenant_id` werden **nie in derselben Transaktion** gesetzt (gleiche Regel wie beim Token-Lookup). Zwei-Tenant-Nachweis Pflicht: Der Scan listet Tenants; die eigentliche Verarbeitung läuft je Tenant unter RLS, Drucker A bekommt nie einen Auftrag von Tenant B.

### 4. Wie Module Handler registrieren, ohne Regel 2 zu brechen

- **`apps/api` ist die Verdrahtungsstelle** (Composition Root; `.dependency-cruiser.cjs` nimmt `apps/api` von der Oberflächen-App-Regel aus und erlaubt ihm Modul-Importe). `apps/api` ruft `registerPrintingModule(ctx)` beim Start und meldet die Handler am Verteiler an. Das Modul importiert nur `@fluvo/core`, `@fluvo/schemas`, `@fluvo/db` (Regel 2; `module-allowed-deps`).
- **`ModuleContext` und die Handler-Signatur werden in `@fluvo/core` definiert** (vom Modul typierbar, ohne `apps/api` zu importieren). Vorbild im Skill `new-module`: `ctx.events.on('order.…', handler)`, optional `ctx.http.register(routes)`, später `ctx.timers.every(…)`.
- **Der Verteiler reicht dem Handler die Transaktion herein:** Der Handler bekommt `(tx, event)` **bereits innerhalb** der `withTenant`-Transaktion des jeweiligen Tenants. Das Modul verwaltet nie selbst Tenant-Kontext oder `SET LOCAL` — Mandantentrennung bleibt zentral (wie Kern-Befehle, Skill `fluvo-core-domain`: „`withTenant` ruft der Aufrufer").
- **Lesen/Schreiben:** Das Modul liest über `withTenant`/`tx` und schreibt **nur in eigene Tabellen** (`print_jobs`, Drucker-Geräte) — mit `tenant_id` und RLS, Migration in `packages/db`. Es schreibt **nie** in `orders` oder `order_events`.
- **Ergebnisse ins Ereignis-Log nur über Kern-Befehle, Ereignisnamen nur `order.*`** (AP-087 Punkt 8): Ein Modul-Ergebnis, das ins Protokoll soll (z. B. „gedruckt, aber unbestätigt", Nachdruck), entsteht über einen **neuen Kern-Befehl**, der ein `order.*`-Ereignis anhängt. Grund: `order_events → orders` bindet den Bestellbezug nur über `order.*` (`packages/schemas/.../order-event.ts`). Die in AP-087 Punkt 8 vermissten Namen (`order.printed_unacknowledged` und ein Nachdruck-Ereignis) sind Kern-Befehle späterer Scheiben, **nicht** S1. S1 weist den Weg mit einem **Testmodul** nach, das auf ein bestehendes Ereignis reagiert (S1-Vorführung), ohne selbst schon `order.*`-Ereignisse zu erzeugen.

### 5. Zeitgeber: derselbe Takt, zweite Art von Arbeit

Notdruck nach 2 Minuten (FA-06 2a) und Warnung nach 30 s (F6) sind zeitgesteuert, nicht ereignisgetrieben. Vorschlag: **derselbe Hintergrund-Takt** aus Punkt 2 bekommt eine zweite, registrierbare Art von Rückruf — „fällige Arbeit" (`ctx.timers`). Ein solcher Rückruf läuft je Tenant unter `withTenant`, fragt die **eigenen** Tabellen des Moduls nach Überfälligem (z. B. `print_jobs` älter als 2 min ohne Bestätigung) und löst über einen **Kern-Befehl** aus. Die **Uhr wird hereingereicht** (`deps.now`, Regel 5/`testing.md`) — die Demos aus S5 laufen mit gestellter Uhr.

Kein neuer externer Dienst für S1. Der Stack nennt **pg-boss** für Jobs; es ist für S1 **noch nicht nötig** und bringt eine Abhängigkeit und eigene Tabellen (ein bewegliches Teil mehr). pg-boss wird erst eingeführt, wenn mehrere zeitgesteuerte Jobs zusammenkommen (z. B. automatische Löschfristen, Briefing §DSGVO).

### 6. Eindeutigkeit der Druckaufträge (F1, entschieden) — Vorschlag für `print_jobs`-Constraints

Die heutige Zusage im Datenwörterbuch (`unique (tenant_id, order_id, copy_label, bon_type)`) **verbietet** den zweiten Nachdruck desselben Exemplars (gegen FA-06 4d) und einen geänderten Bon nach der zweiten Änderung (AP-087 Punkt 1). Vorschlag, der F1 abbildet (Entwurf; die Tabelle baut S2, nicht S1):

- `print_jobs` trägt einen **`idempotency_key` (text)** je Auftrag. **`unique (tenant_id, idempotency_key)`** macht den Doppeltipp wirkungslos. Der Schlüssel wird gebildet aus:
  - **Erstdruck:** `(order_id, copy_label)` → eindeutig je Exemplar.
  - **Geänderter Bon:** `(order_id, copy_label, revision)` → je Fassung einer (`revision` aus `order_revisions`).
  - **Nachdruck:** aus der ausdrücklichen Aktion (ein Schlüssel je Tipp, vom Aufrufer mitgegeben, wie Offline-Aktionen) → beliebig viele möglich, jeder Doppeltipp genau einer.
- **Höchstens ein offener Auftrag je Exemplar:** partieller Index **`unique (tenant_id, order_id, copy_label) WHERE status IN ('queued','fetched')`**.
- `status` trägt den **Zustand** (`queued | fetched | printed | failed | withdrawn`), ein eigenes Feld die **Art/Herkunft** (`triggered_by = … | timeout`). Damit mischt — anders als heute (AP-087 Punkt 7) — kein Feld Zustand und Merkmal; „abgeholt, nicht bestätigt" ist `fetched`. Das Datenwörterbuch widerspricht und wird von `doc-updater` nachgezogen (nicht hier).

### 7. Entitlement: Weg vorhanden, im Piloten offen (F3, entschieden)

Drucken gehört zur Grundausstattung; im Piloten **keine** Freischalt-Prüfung je Restaurant. Der Weg erlaubt Entitlements trotzdem: `apps/api` meldet jedes Modul mit einem Entitlement-Schlüssel an; der Verteiler fragt vor dem Lauf der Handler eine Kern-Funktion `hasEntitlement(tenant, '<modul>')` (Skill `new-module`, `fluvo-core-domain`). Für Grundausstattungs-Module liefert sie heute `true`. Die Naht besteht also; ein kostenpflichtiges Modul später ist eine Datenfrage, kein neuer Weg.

### 8. Beobachtbarkeit ohne Personendaten — nichts verschwindet lautlos

- `event_dispatch` wird um **`attempts` (int)**, **`last_error_code` (text, nur Code/Klasse, nie Meldung)**, **`next_attempt_at`** (einfacher Rückzug) und den Zustand **`failed`** erweitert (neue Migration — alte Migration wird nie geändert, `git.md`). Diese Felder werden in der **eigenen, kurzen Transaktion** nach dem Rollback des Handlers geschrieben (Punkt 2), damit der Rollback die Zählung nicht mitnimmt.
- **Partieller Index für den Scan:** Der Sekundentakt fragt über alle Tenants nach offener Arbeit; ein partieller Index **`event_dispatch (tenant_id) WHERE status = 'pending'`** gehört in **dieselbe Migration**, damit Scan und Claim die erledigten Zeilen nicht mitlesen.
- Scheitert ein Handler wiederholt, zählt `attempts` hoch; nach einer Grenze wird die Zeile `failed` und **bleibt sichtbar** (abfragbar als „festhängende Zustellung", kein Löschen). Eine `failed`-Outbox-Zeile ist ein lauter Endzustand, kein stilles Verschwinden (`silent-failure-hunter` ist im Team).
- Logs tragen nur `event_id`, `tenant_id`, `type`, `attempts`, Fehler-**Code** — **nie** Payload, Name, Adresse, Rufnummer (Regel 8, `security.md`). Für den Druck wird das Steckenbleiben zusätzlich in der Annahme sichtbar (Warnung „Bon nicht gedruckt", F6/S7).

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **In-Prozess-Outbox-Verteiler, Abfrage-Takt, Lookup-Policy (gewählt)** | genau das im Stack/Skill beschriebene Muster; nur Postgres, kein neues bewegliches Teil; kein `BYPASSRLS`; überlebt Neustart | eigener Hintergrund-Pfad in `apps/api`; Scan-Policy braucht Nachweis |
| Events direkt nach Commit synchron an Module (ohne Outbox) | kein Hintergrund-Takt | nach einem Absturz zwischen Commit und Zustellung geht die Reaktion verloren — gegen „nichts verschwindet" und gegen den Skill |
| `BYPASSRLS`-Rolle für den Verteiler | einfacher Scan über alle Tenants | von Regel 6 und Skill `fluvo-multi-tenant` ausdrücklich verboten |
| pg-boss schon für S1 (Events als Jobs) | der [STACK]-Job-Runner | neue Abhängigkeit + eigene Tabellen jetzt; die Outbox ist bereits die dauerhafte Warteschlange — pg-boss obendrauf dupliziert sie |
| LISTEN/NOTIFY als einziger Wecker | geringste Latenz | verlorene NOTIFY = verlorene Zustellung ohne Abfrage-Netz; dauerhafte Sonderverbindung (bewegliches Teil) |

## Prüfung gegen die zehn Regeln

| Regel | Betroffen durch | Ergebnis |
|---|---|---|
| 1 Monolith, kein Kafka/Redis | Verteiler als Schleife im `apps/api`-Prozess, Outbox in Postgres | eingehalten |
| 2 Modulgrenze | Modul importiert nur core/schemas/db; `apps/api` verdrahtet; `ModuleContext` in core | eingehalten; `pnpm depcruise` Pflicht |
| 3 Ein Eingang | `createOrder` unberührt; der Weg sitzt hinter dem Commit | eingehalten |
| 5 Gehirn vs. Hände | Verteilung und Zeitgeber sind deterministischer Code, Uhr hereingereicht, kein LLM | eingehalten |
| 6 Mandantentrennung doppelt | Scan-Policy nur-SELECT ohne Personendaten, Verarbeitung je Tenant unter `withTenant`/`SET LOCAL`, kein `BYPASSRLS` | beim Bau prüfen (Zwei-Tenant-Test Pflicht, `tenant-isolation-guard`) |
| 7 Event-Log unveränderlich | Verteiler ändert nur `event_dispatch`, nie `order_events`; Modul schreibt nie ins Log | eingehalten |
| 8 Keine Personendaten in Logs | Outbox/Logs nur IDs, Typ, Fehler-Code | beim Bau prüfen (`compliance-guard`, `silent-failure-hunter`) |
| 10 Anbieter hinter Adaptern | `PrintProvider` erst S6; S1 berührt keinen Anbieter | später |

## Entschieden (Sirat, 2026-11-11)

- **F-A — Outbox-Reichweite:** Eine `event_dispatch`-Zeile für **alle** Ereignisse; der Handler des Moduls entscheidet, was ihn angeht.
- **F-B — Wecker:** **Abfrage-Takt allein** (~1 s); LISTEN/NOTIFY erst, wenn die Latenz spürbar stört.
- **F-C — Tenant-übergreifendes Lesen:** **Lookup-Policy** `app.dispatch_scan` (nur-SELECT, nur Schlüssel) — kein `SECURITY DEFINER`, kein `BYPASSRLS`.
- **F-D — Zeitgeber:** **in-Prozess-Takt** für S1/S5; pg-boss (der [STACK]-Job-Runner) erst, wenn mehrere zeitgesteuerte Jobs zusammenkommen.
- **F-E — Mehrere Abnehmer:** vorerst **eine** `event_dispatch`-Zeile je Ereignis (ein Status, ein Abnehmer); der Fan-out an mehrere Module wird erst beim zweiten Abnehmer entschieden.

## Folgen

- **S1 berührt:** `packages/db/src/append-order-event.ts` (Dispatch-Zeile im selben Commit), eine **neue Migration** in `packages/db/migrations` (Spalten `attempts`/`last_error_code`/`next_attempt_at` + Zustand `failed` auf `event_dispatch`, partieller Index `WHERE status = 'pending'`, Scan-Policy `dispatch_scan`, Grants), eine neue tenant-agnostische Lese-Funktion in `packages/db` (wie `auth-resolvers.ts`), der Verteiler + `ModuleContext`-Typ in `packages/core`, die Verdrahtung in `apps/api` (`app.ts`/`server.ts`, Start/Shutdown), ein **Testmodul** unter `packages/modules/__fixtures__/` oder `packages/modules/printing` (Skelett).
- **Tests (zuerst rot, `testing.md`):** Outbox-Zeile entsteht atomar mit dem Ereignis; Zustellung mindestens einmal; Handler-Fehler lässt Zeile `pending`; **Fehlerbuchführung überlebt den Rollback** — ein Handler-Fehler lässt die Zeile `pending`, aber `attempts`/`last_error_code` sind in der zweiten Transaktion dennoch erhöht/gesetzt, nach der Grenze `failed`; **Reihenfolge je Bestellung** — ein offenes älteres `order.created` hält `order.amended` derselben Bestellung zurück, eine andere Bestellung wird nicht blockiert; Neustart stellt erneut zu, ohne doppelte Wirkung (idempotenter Handler); `FOR UPDATE SKIP LOCKED` verhindert Doppelverarbeitung; **Zwei-Tenant-Test** für Scan und Verarbeitung (Drucker-/Modul-Wirkung bleibt im Tenant); Scan gibt keine Personendaten; wiederholter Fehler endet sichtbar in `failed`. DB-Tests gegen echtes Postgres als `fluvo_app` (nie Eigentümer).
- **Nachzuziehen (nicht hier):** Datenwörterbuch (`print_jobs`-Constraints, Punkt 6/F1), Skill `fluvo-printing` (`unique (tenant_id, order_id, kind)` veraltet), Skill `new-module` (gebaute `ModuleContext`), `docs/code-uebersicht.md`. Erledigt `doc-updater` nach Zustimmung.
- **Spätere Scheiben:** Die `order.*`-Ereignisse des Druckmoduls (`order.printed_unacknowledged`, Nachdruck) sind Kern-Befehle in S4–S8, nicht S1.

## Nachtrag 2026-11-13 (AP-150): ansteigende Wartezeit, Rückweg aus `failed`, Log-Felder

**Vermerk:** Plan und Bau hat Sirat am 2026-11-13 freigegeben. Anlass ist Befund E5-02 im [Qualitätsaudit](../quality/AUDIT-2026-11-12.md): Mit festem Abstand (10 s, 5 Versuche) war eine Zustellung nach rund 40 s endgültig `failed`, ohne Rückweg und ohne Logzeile je Fehlschlag. Die Punkte 1 bis 7 gelten unverändert; dieser Nachtrag präzisiert Punkt 8.

- **Wartezeit verdoppelt sich, gedeckelt (statt „einfacher Rückzug").** Nach dem n-ten Fehlversuch wartet die Zeile `min(Basis · 2^(n−1), Deckel)`; nach der Höchstzahl an Versuchen wird sie `failed`. Berechnet von einer reinen Funktion im Kern, die Uhr wird hereingereicht (Regel 5, `testing.md`). Die Werte sind benannte Konstanten: **Basis 10 s, Deckel 5 min, 5 Versuche** — Wartezeiten 10/20/40/80 s, endgültig nach rund 2,5 min. **Bauannahme, Bestätigung durch Sirat steht aus.** Mit diesen Werten greift der Deckel noch nicht; er schützt erst, wenn die Versuchszahl steigt. Begründung für die Grenze: Ein Handler-Fehler ist ein Code- oder Datenbankfehler, kein „Drucker aus“ (das fängt der Druck selbst über `print_jobs` ab, Punkt 5). Ein Bon soll nicht Stunden später überraschend entstehen.
- **`failed` bleibt Endzustand für den Verteiler.** Der Takt holt keine `failed`-Zeile von selbst zurück. Einziger Rückweg nach `pending` ist der Kern-Befehl **`requeueFailedDispatch`** je Bestellung:
  - aufgerufen vom Betreiber-Befehl `pnpm dispatch:requeue --tenant <id> --order <id>` (`apps/api/ops/`, Muster ADR 0026 Nachtrag 2026-11-11: nur lokaler Host, Testumgebung abgewiesen);
  - läuft unter `withTenant` mit der Laufzeitrolle `fluvo_app` — kein `BYPASSRLS`, keine Eigentümer- oder Migrator-Rolle; das bestehende `UPDATE`-Recht auf `event_dispatch` reicht;
  - setzt alle `failed`-Zeilen der Bestellung auf `pending`, `attempts` auf 0 und `next_attempt_at` auf sofort fällig; `last_error_code` bleibt als Spur stehen; `blocked_by_failed`-Zeilen kommen mit, die Reihenfolge je Bestellung (Punkt 2) gilt danach wieder;
  - ändert nie `order_events` (Regel 7) und keine `dispatched`-Zeile.
  Erneute Zustellung ist unschädlich, weil Handler idempotent sein müssen (Punkt 2). Ereignisse **ohne** Bestellbezug deckt der Befehl nicht ab; sie bleiben sichtbar `failed`. Regel 4 ist nicht berührt: `event_dispatch.status` ist Zustellzustand, kein Bestellstatus.
- **Log-Felder.** Je Fehlschlag (gebucht oder sofort beendet) genau eine Zeile `dispatch_delivery_failed` mit `tenant_id`, `event_id`, `order_id`, `type`, `module`, `reason`, `error_class`, `sqlstate`, `attempts`, `final`, `retry_at`, `booked`. `booked: false` heißt: Der Handler ist gescheitert, aber das Buchen des Fehlversuchs selbst schlug fehl; die Zeile bleibt unverändert `pending` und wird im nächsten Takt wieder versucht. Scheitert der Durchlauf für ein Restaurant als Ganzes, steht zusätzlich eine Zeile `dispatch_tenant_failed` mit `tenant_id`, `error_class` und `sqlstate` im Log; die Fehlschläge der anderen Restaurants gehen dabei nicht verloren. Der Typ eines Ereignisses, das die Ereignisform verletzt, wird als `unknown` geloggt, nie als roher Spaltentext. `error_class` stammt aus der festen Menge `database | validation | other` und wird am Typ des Fehlers bestimmt, **nie** aus Name oder Meldung. `sqlstate` steht nur da, wenn der Code dem SQLSTATE-Muster entspricht. Die Fehlerklasse steht nur im Log; `last_error_code` bleibt `<modul>:handler_failed` (im Scan über alle Tenants lesbar, Migration 0035). Weiter gilt Regel 8: nie Payload, Meldung oder Name.
- **Bekannte Grenzen (bewusst nicht gebaut).** (a) Stößt der Betreiber eine Bestellung genau in dem Augenblick an, in dem der Verteiler eine jüngere Zeile derselben Bestellung gerade als blockiert beendet, bleibt diese eine Zeile `failed`; ein zweiter Aufruf des Befehls behebt es. (b) Scheitert das Buchen dauerhaft, läuft der Handler in jedem Takt erneut, ohne dass die Versuchsgrenze greift; sichtbar an den Zeilen mit `booked: false`. (c) Übernimmt ein zweiter Verteiler eine Zeile zwischen Zustellversuch und Buchung, loggt nur dieser zweite seinen Versuch. (d) Fehler, die nicht aus einem Handler stammen (verletzte Invariante, Verbindungsabbruch), lassen den Durchlauf des Restaurants scheitern und werden je Restaurant geloggt, nicht je Ereignis gezählt.
- **Keine Migration, keine neue Abhängigkeit.** Spalten, Prüfbedingungen und Recht gibt es seit Migration 0035. Alarmierung nach außen bleibt AP-089/Q52.

## Nachtrag 2026-12-16: Notdruck als Takt (Punkt 5)

Plan von Sirat am 2026-12-16 freigegeben ([AP-229](../arbeitspakete/AP-229-notdruck.md)). Der Notdruck läuft über `ctx.timers`, alle 5 Sekunden, mit hereingereichter Uhr. Abweichend von Punkt 5 fragt er nicht eine eigene Tabelle des Moduls: Vor dem Notdruck gibt es keinen Druckauftrag, an dem man Überfälliges sähe. Was fällig ist, liest das Modul über eine Lesefunktion des Kerns; festgehalten wird es über den Kern-Befehl `recordUnacknowledgedPrint`, der unter der Sperre der Bestellung alles noch einmal prüft. Den Druckauftrag legt der Handler auf `order.printed_unacknowledged` an, auf demselben Weg wie jeden Erstdruck.

## Wann neu bewerten

- Wenn ein zweites Modul dasselbe Ereignis abonniert (F-E) oder mehrere zeitgesteuerte Jobs zusammenkommen (dann pg-boss, F-D).
- Wenn fluvo je mehrere `apps/api`-Instanzen fährt: `SKIP LOCKED` trägt das bereits; der Abfrage-Takt bleibt, der Scan-Weg ist zu prüfen.
- Wenn die Zustell-Latenz spürbar stört (dann LISTEN/NOTIFY, F-B).
