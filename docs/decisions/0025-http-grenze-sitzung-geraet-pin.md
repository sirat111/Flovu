# 0025 · HTTP-Grenze: Sitzung, Geräte-Token und PIN-Anmeldung (Herkunft von tenant/role/actor)

- **Status:** angenommen
- **Datum:** 2026-10-13
- **Stufe:** [STACK] (setzt die [STACK]-Grundlage „Login: Inhaber E-Mail-Link, Personal PIN + registriertes Gerät", Briefing §4, konkret um; erzwingt erstmals [FEST 6] Middleware-Seite und [FEST 8] „keine Personendaten/PIN in Logs"; berührt keine [FEST]-Entscheidung neu, sondern baut die bisher fehlende Grenze)
- **Entschieden von:** Sirat (2026-10-13 — alle Empfehlungen angenommen, AP-026 freigegeben)

## Anlass

AP-026 (Scheibe 9) baut erstmals einen Fastify-Eingang vor den fertigen Kern. Heute nehmen die Kern-Befehle `tenant` (über `withTenant`), `role` (`owner | annahme`) und `actor` (Audit-ID) **als serverseitige Eingabe** entgegen; eine HTTP-Grenze, Tabellen `users`/`devices` und eine Sitzung existieren nicht. Der `security-reviewer` fordert seit AP-022/023/024 (Q40), dass `role`/`actor` **ausschließlich aus der authentifizierten Sitzung** stammen und ein im Request-Body mitgeschicktes `role`/`actor`/`tenant_id` **ignoriert** wird — sonst kann sich jeder Client zum Inhaber erklären und aus einem Endzustand stornieren.

Gleichzeitig war Q11 (Login-Details Küche/Fahrer) offen: Gerätebindung, Sperrschwelle nach Fehlversuchen, Gültigkeit am geteilten Gerät. FA-19 (Schicht beginnen) ist fachlich durchgegangen (Runden 43/49) und liefert die harten Rahmenbedingungen: PIN **nur** am registrierten Gerät (FA-19 1b, „Darf nicht"), genau **eine** aktive Person je Gerät mit Wechsel per PIN (FA-19 2a), **keine** automatische Abmeldung bei Inaktivität ([ENTSCHIEDEN Sirat 2026-09-22], FA-19 Regeln). FA-20 Schritt 8/9: der **Betreiber** legt Mitarbeiter mit PIN an und registriert die Geräte (Tablet/Hauptgerät, Inhaber-Handy).

Dieser ADR traf acht Einzelentscheidungen; **Sirat hat sie am 2026-10-13 vollständig angenommen** und AP-026 freigegeben. Die bei Q11 offenen Zahlen sind damit festgelegt (Sperre 5/5 min, absoluter Deckel 24 h). Die Betreiber-Bootstrap-Geräteregistrierung (Punkt 9) ist ein ausdrückliches Provisorium bis zum Inhaber-E-Mail-Login.

## Entscheidung

### 1. Sitzungsträger: Cookie (HttpOnly)

**Entschieden:** Opakes Sitzungs-Token in einem **HttpOnly-Cookie** (`Secure`, `SameSite=Strict`, `Path=/`), serverseitig in Postgres als Hash abgelegt — **nicht** ein Bearer-Token, das die PWA selbst im JS-Speicher hält.

- **Dafür (Regel 8, security.md):** HttpOnly ist für JavaScript unsichtbar → kein Diebstahl per XSS. `SameSite=Strict` schließt CSRF praktisch; zusätzlich das Standardmuster „nur same-origin, kein CORS für die Staff-PWA". Passt zum Skill `fluvo-multi-tenant` („Staff-PWA: Sitzung (Cookie) → Nutzer/Gerät → Tenant").
- **Umsetzung Cookie:** Das Setzen/Lesen des Cookies läuft über **`@fastify/cookie`** — als neue Abhängigkeit **von Sirat am 2026-10-13 genehmigt** (siehe [STACK]-Ergänzung in Punkt 5 und im Abschnitt „Verbindlichkeitsstufen berührt").
- **Gegen Bearer-Token abgewogen:** Ein Bearer-Token im Header ist CSRF-immun ohne SameSite-Feinheiten und bequemer für spätere native Apps (Q19 Fahrer-App). Für eine **PWA auf Tablet und Inhaber-Handy im selben Origin** ist das kein Vorteil; die Fahrer-App ist zurückgestellt (ADR 0008) und bekommt mit ihr ggf. einen eigenen Token-Weg.
- **Offline-PWA später (ADR 0013: Offline = Papier):** Offline-Anmeldung ist **nicht** Teil dieses AP; ein Cookie schließt sie nicht aus (das Session-Cookie bliebe gültig, nur der Server ist nicht erreichbar). Kein Konflikt.
- **Geräte-Bindung:** Die Sitzung wird **an das `device_id`** gebunden (Spalte in der Session-Zeile). Das Cookie allein genügt nie — die Sitzung lebt nur zusammen mit dem registrierten Gerät (siehe Punkt 2).
- **Gegen Regel 6/8 geprüft:** Das Cookie trägt ein zufälliges opakes Token, **keine** Tenant-/Nutzerdaten im Klartext; der Tenant wird serverseitig aus der Session-Zeile geholt.

> **CSRF für die Browser-Seite präzisiert in [ADR 0037](0037-anmelde-oberflaeche-geraetetoken-cookie-dauer-csrf.md) (2026-10-20, D4):** Zusätzlich zu `SameSite=Strict` prüft ein `preHandler` bei zustandsändernden POSTs die Herkunft (`Origin`/`Sec-Fetch-Site`), fail-open bei fehlendem Signal (Bootstrap/Seed). Tiefenstaffelung, kein Ersatz für `SameSite=Strict`.

### 2. Geräte-Token: 256-Bit-Zufall, nur als Hash, Tenant+Zweck gebunden, einmal im Klartext

**Entschieden:**
- **Format:** 32 Byte aus `crypto.randomBytes` (256 Bit, > geforderte 128 Bit, security.md), base64url-kodiert. Erzeugt **serverseitig**.
- **Ablage:** nur als **SHA-256-Hash** (`token_hash`) in `devices` — Klartext **nie** gespeichert, **nie** geloggt (Regel 8, FA-19 „Darf nicht"). (Ein langsames Passwort-KDF ist beim 256-Bit-Zufallstoken nicht nötig, weil der Eingang nicht ratbar ist; SHA-256 genügt, anders als beim PIN in Punkt 3.)
- **Bindung:** an `tenant_id` **und** `kind` (`annahme_tablet | owner_phone` — Werte aus K5 `devices.kind`; `printer` ist CloudPRNT, nicht Anmeldung). Der Lookup Token→Tenant ist der in `fluvo-multi-tenant` beschriebene **tenant-agnostische, global eindeutige** Pfad (`token_hash` GLOBAL-UNIQUE), der danach `withTenant` betritt — **kein `BYPASSRLS`**.
- **Ablauf/Rotation:** Geräte-Token **ohne festen Ablauf**, aber mit `revoked_at` (Betreiber/Inhaber kann ein verlorenes Gerät sperren) und `last_seen_at` (bereits in K5, Offline-Erkennung). Rotation bei Verdacht per Neuregistrierung. Begründung: Ein Tablet am Tresen wird selten neu aufgesetzt; ein fixer Ablauf erzwänge regelmäßiges Neu-Registrieren vor Ort ohne Sicherheitsgewinn gegenüber Sperrung. (Strenger wäre ein Ablauf nach z. B. 180 Tagen mit stiller Rotation — mehr bewegliche Teile, Prüfliste 8; nicht gewählt.)
- **Einmalige Klartext-Rückgabe:** Bei der Registrierung gibt der Server den Klartext **genau einmal** zurück (zum Einrichten auf dem Gerät, z. B. als QR/Code); danach ist er nur noch als Hash vorhanden.
- **Wer registriert:** in AP-026 der **Betreiber-Bootstrap-Pfad** (Punkt 9) — **nicht** die Laufzeitrolle im normalen Betrieb. Der Registrier-Befehl ist ein eigener, in diesem AP minimal gebauter Pfad.
- **Regeln:** 6 (tenant_id + RLS), 8 (nie geloggt), 10 (steht hinter keinem externen Anbieter, rein intern).

### 3. PIN: scrypt (Bordmittel), Länge 4–6, je-Tenant NICHT eindeutig (Variante A)

**Entschieden:**
- **Hashing:** Node-eingebautes **`crypto.scrypt`** mit zufälligem Salt je PIN — **keine neue Abhängigkeit für das Hashing** (typescript.md „bevorzugt: was die Plattform schon kann"; Regel 1 „wenige bewegliche Teile"). argon2 wird **nicht** aufgenommen: der Gewinn gegenüber scrypt ist bei einem **4–6-stelligen PIN** gering, weil die eigentliche Absicherung die **Sperre** (Punkt 4) und die **Gerätebindung** (Punkt 2) leisten, nicht die KDF-Härte. scrypt mit bewusst gesetzten Kostenparametern als benannte Konstante.
- **PIN-Länge:** **4 Ziffern** als Standard, **bis 6** erlaubt — bedienbar ohne Schulung, Touch (FA-19 „bedienbar ohne Schulung"). Die Kürze wird durch Sperre + Gerätebindung getragen.
- **Eindeutigkeit je Tenant — Variante A gewählt:** **Anmelden = Person antippen + PIN.** Die Person tippt sich zuerst an (Liste der aktiven `users` dieses Tenants) **und** gibt dann ihren PIN ein. Der **PIN muss daher NICHT eindeutig** sein (zwei Personen dürfen `1357` haben); der PIN prüft nur **eine** bereits bekannte Person. Vorteil: kein Zwang zu eindeutigen PINs, kein „dein PIN ist schon vergeben"; Fehlzurechnung ist schwerer, weil Raten eines fremden PINs nicht „als diese andere Person" durchgeht, solange man sie nicht gezielt antippt — und selbst dann bremst die personenbezogene Sperre. Preis: ein Antipp-Schritt mehr; die Namensliste aktiver Beschäftigter ist am Tablet sichtbar (Beschäftigtennamen, **kein** Kunden-Personenbezug).
- **Verworfen (Variante B, PIN identifiziert allein):** hätte restaurant-weit eindeutige PINs erzwungen und das Auftreten „als eine andere Person" durch PIN-Raten erleichtert.

### 4. Sperre nach Fehlversuchen: 5 Versuche → 5 Minuten, Zähler je (Tenant, Gerät) UND je (Tenant, user), in Postgres, als Ereignis

**Entschieden:**
- **Schwelle/Dauer:** **5 Fehlversuche**, dann **Sperre 5 Minuten**; nach Ablauf zurückgesetzt. Begründung: hoch genug für Vertipper am Touch-PIN, niedrig genug gegen Durchprobieren; kurze Dauer, weil der Betrieb am Tresen nicht minutenlang blockiert sein darf (FA-19: sofort annehmen/kassieren). Ein ansteigendes Backoff wurde als für den Betrieb überzogen **verworfen**.
- **Zähler doppelt:** je **(Tenant, Gerät)** (bremst Durchprobieren am geteilten Tablet, FA-19 2a) **und** je **(Tenant, user)** (bei Variante A die angetippte Person). Beide, weil ein geräteweiter Zähler sonst eine ehrliche zweite Person mitsperrt, ein rein personenbezogener Zähler aber das Durchprobieren vieler Personen am selben Gerät nicht bremst.
- **Ablage:** in **Postgres** (schmale Zähler-Tabelle `auth_attempts` mit `tenant_id`, `device_id`, `subject`, `failed_count`, `locked_until` — oder sparsamer aus einem append-only Auth-Ereignisstrom abgeleitet), **kein Redis** (Regel 1). Prüfliste 8: **eine** Tabelle, kein neuer Dienst.
- **Sperre als Ereignis:** Anmeldung, fehlgeschlagener Versuch und Sperre werden **als Ereignis** protokolliert (FA-19: „Anmeldung als Ereignis dokumentiert", [FEST 7]), **personenfrei** (nur IDs, nie PIN — Regel 8, FA-19-T9). Nutzt den bestehenden `order_events`-Trail mit `order_id = null` (Präzedenz `menu_item.*`/`business_day.closed`, ADR 0023 Punkt 5), Ereignistyp `staff.signed_in` / `auth.locked` (K6). Keine neue Tabelle für das Ereignis.

### 5. Sitzungsmodell am geteilten Tablet: eine aktive Person, Deckel 24 h, Sitzung getrennt von staff_shifts

**Entschieden:**
- **Genau eine aktive Person je Gerät** (FA-19 2a, [ENTSCHIEDEN]). Meldet sich M2 an, während M1 aktiv ist, wird die Sitzung von M1 am Gerät **ersetzt**; M1s **offene Schicht bleibt** bestehen, bis sie ausdrücklich beendet wird (FA-19-T5). Umsetzung: höchstens eine aktive Session-Zeile je `device_id` (partieller Unique, Muster `staff_shifts_tenant_user_open_uq`).
- **Keine automatische Abmeldung bei Inaktivität** — [ENTSCHIEDEN] (FA-19 Regeln, FA-19-T6). Die Sitzung läuft **nicht** über einen Inaktivitäts-Timeout ab.
- **Sitzungsdauer:** Die Sitzung endet, wenn (a) eine andere Person sich am selben Gerät anmeldet (Ersetzen), oder (b) die Person sich **ausdrücklich abmeldet**. **Nicht** automatisch bei `settleShift` (Abschluss ≠ Abmeldung) und **nicht** per Inaktivität. Zusätzlich gilt ein **absoluter Sicherheits-Deckel von 24 h**: danach läuft die Sitzung ab und es ist **erneut PIN** nötig (Schutz gegen Diebstahl des Tablets). Der Deckel ist kein Inaktivitäts-Timeout und widerspricht der Regel „keine Auto-Abmeldung" nicht — er greift unabhängig von Aktivität nach fester Lebensdauer.
- **Verhältnis Sitzung ↔ `staff_shifts`: getrennt halten.** Anmeldung (Sitzung) ist der Auth-Zustand am Gerät; `beginShift` eröffnet die Kassen-/Personenschicht. Die erfolgreiche Anmeldung **ruft `beginShift` auf** (FA-19 Normalablauf Schritt 2→3: „meldet an" → „eröffnet offene Schicht"); `beginShift` ist **idempotent** (höchstens eine offene Schicht je Person, `changed:false` bei Wiederholung) — passt genau. Sitzung und Schicht bleiben **zwei Dinge**: eine Person kann die Sitzung am Gerät verlieren (M2 meldet sich an), während ihre Schicht offen bleibt. Die Sitzung trägt `user_id`, `device_id`, `role`, `tenant_id`; die Schicht-ID wird über `user_id` gefunden.
- Regeln: 3 (ein Eingang — die Sitzung ist Vorstufe, der Kern bleibt kanalneutral), 4 (Zustandsmaschine unberührt — Schicht ist kein Bestellstatus, FA-19 Rückverfolgung).

> **Cookie-Lebensdauer entschieden in [ADR 0037](0037-anmelde-oberflaeche-geraetetoken-cookie-dauer-csrf.md) (2026-10-20, D3):** Das Sitzungs-Cookie erhält ein `maxAge`, gekoppelt an die verbleibende Server-Frist (`expires_at` = created_at + 24 h). Es überlebt damit das Schließen/Neuladen der PWA und läuft gemeinsam mit dem Server-Deckel ab; die übrigen `SESSION_COOKIE_OPTIONS` bleiben unverändert.

> **Der `beginShift`-Aufruf aus der Anmeldung ist ersetzt durch [ADR 0036](0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md) (2026-10-20, D1):** Seit ADR 0033 kassiert fluvo nicht; die Anmeldung öffnet **keine Schicht mehr** (`signIn` ruft `beginShift` nicht mehr auf, `shift_id` entfällt aus Ergebnis/Ereignis/Login-Antwort). Die Trennung Sitzung ↔ Schicht bleibt bestehen, nur wird keine Schicht mehr eröffnet. Der Rest von Punkt 5 (eine aktive Person je Gerät, 24-h-Deckel, keine Auto-Abmeldung) gilt unverändert.

### 6. Herkunft von tenant/role/actor: preHandler-Hook → request.auth, Zod-Schemas ohne diese Felder, strict → 400

**Entschieden:**
- Ein Fastify-**`preHandler`**-Hook (nach dem Rohbody-Parsing, damit Webhook-Signaturprüfung über den Rohbody separat bleibt) liest das Session-Cookie, lädt die Sitzung (inkl. Gerätebindung) und setzt `request.auth = { tenantId, userId, role, deviceId }`. Fehlt oder ist die Sitzung ungültig → **401**, Route wird nicht erreicht.
- **Jede Route** ruft den Kern-Befehl mit `tenant`/`role`/`actor` **ausschließlich aus `request.auth`** auf — nie aus dem Body. `withTenant(request.auth.tenantId, …)` setzt den Tenant-Kontext (Regel 6, `fluvo-multi-tenant`).
- **Zod-Eingabeschemas der Routen tragen `role`/`actor`/`tenant_id` NICHT.** Die bestehenden Kern-Schemas (`CancelOrderInputSchema` etc.) haben diese Felder noch; die **Route-Schemas** sind eine **engere Projektion** (nur die fachlichen Felder), aus denen die Route den Kern-Input zusammensetzt, indem sie `role`/`actor`/`tenant` aus `request.auth` ergänzt.
- **strict: ablehnen, nicht ignorieren.** Route-Body-Schemas mit **`.strict()`** → ein mitgeschicktes `role`/`actor`/`tenant_id` (oder irgendein Fremdfeld) führt zu **`invalid_input` (400)**, nicht zu stillem Ignorieren. Begründung: lautes Scheitern ist ehrlicher (silent-failure-hunter) und macht den Angriffsversuch sichtbar; der security-reviewer-Befund „wird ignoriert" ist damit **übererfüllt** (abgelehnt ist strenger als ignoriert). Die Fehlermeldung nennt **kein** Personendetail (Regel 8).
- **Sicherheits-Header und enge CORS** gehören **in den Fastify-Rumpf ab der ersten Route** (security.md: Sicherheits-Header eng, CORS eng, same-origin für die Staff-PWA) — nicht erst nachträglich.
- **Pflicht-Tests:** Zwei-Tenant-Test je Route (`fluvo-multi-tenant`, Lesen **und** Schreiben gegen fremde ID → 404/nichts verändert) **und** der Q40-Test: Body mit `role: "owner"` an einer Annahme-Sitzung → die Rolle aus der Sitzung gewinnt / der Request wird mit 400 abgelehnt; der Kern sieht nie die owner-Rolle.
- Regeln: 3, 5 (Rechte vom Server), 6, 8.

### 7. Tabellen `users` / `devices`: RLS, Klasse, spaltenbeschränkte Grants, FK von staff_shifts

**Entschieden:**
- **`users`** (K5): `id`, `tenant_id`, `role` (`owner | annahme`, Literal-Union, kein DB-enum — Muster `order_status`), `name`, `email` (nur Inhaber, E-Mail-Link später), `pin_hash` (nullable; Inhaber hat ggf. keinen PIN), `active` (bool, Default true), Zeitstempel. **Datenklasse a — Beschäftigtendaten** (ADR 0016 Punkt 1): **deaktivieren** (`active=false`), **nicht** kundenlöschen; ein Klasse-a-Kundenlöschjob fasst `users` **nicht** an (tabellen-scharf). PIN **nur** als Hash (Regel 8).
- **`devices`** (K5): `id`, `tenant_id`, `kind` (`annahme_tablet | owner_phone | printer`), `token_hash` (GLOBAL-UNIQUE für den tenant-agnostischen Lookup), `last_seen_at`, `revoked_at` (nullable). **Datenklasse c** (betrieblich, kein Personenbezug, ADR 0016).
- **Sitzung** (neu, nicht in K5): schmale Tabelle `auth_sessions` (`id`, `tenant_id`, `user_id`, `device_id`, `role`, `token_hash`, `created_at`, `expires_at` (absoluter 24-h-Deckel, Punkt 5), `ended_at?`). Klasse a/Beschäftigtenbezug (hängt an `user_id`), kurze Frist. Höchstens eine aktive Zeile je `device_id`.
- **RLS:** alle drei `ENABLE` + `FORCE ROW LEVEL SECURITY`, `tenant_isolation`-Policy, zusammengesetzte Unique/FK `(tenant_id, id)` **in derselben Migration** (`pre-write-guard`). Direkter `tenant_id → tenants`-FK `NOT VALID` (AP-018-Muster).
- **Minimale Grants (Muster ADR 0021/0022):** `fluvo_app` auf `users` nur `SELECT` + **spaltenbeschränktes `UPDATE (pin_hash, active)`** (PIN-Reset/Deaktivieren laufen über eigene Befehle; das Anlegen macht der Betreiber-Bootstrap-Pfad, Punkt 9). Auf `devices` nur `SELECT` + `UPDATE (last_seen_at, revoked_at)`. Auf `auth_sessions` `SELECT, INSERT` + `UPDATE (ended_at)`. Keine pauschalen Grants.
- **FK von `staff_shifts.user_id`/`device_id`:** **ja, zusammengesetzt** `staff_shifts (tenant_id, user_id) → users (tenant_id, id)` und `(tenant_id, device_id) → devices (tenant_id, id)` als **neue** Migration (Migration nie nachträglich ändern, git.md), `NOT VALID` (RLS-FORCE auf dem Ziel, AP-022-Muster) — so kann eine Schicht nie auf einen Nutzer/ein Gerät eines fremden Tenants oder einen nicht existierenden zeigen. `device_id` bleibt nullable.
- Regeln: 1, 2 (Module importieren nur core/schemas/db), 6, 8.

> **→ nach der Umsetzung korrigiert/präzisiert:** siehe „Nachtrag nach Umsetzung (AP-026, 2026-10-13)" Punkt 1 (Grants `users` INSERT, `auth_sessions` ohne `role`-Spalte, UPDATE auch `end_reason`, `devices.label`, `printer` im CHECK) und Punkt 7 (FK von `staff_shifts` verschoben auf Migration 0009).

### 8. Fehlerantworten: 404 für Fremd-Tenant, 423 für Sperre, keine Existenz-Auskunft

**Entschieden:**
- **Ressource eines anderen Tenants** (oder nicht existent): **404** — gleiche Antwort für „gibt es nicht" und „gehört einem anderen Tenant". RLS liefert ohnehin nichts; die Route darf den Unterschied **nicht** verraten (Regel 6/8, Zwei-Tenant-Test erwartet 404).
- **Gesperrt** (Punkt 4): **423 Locked** (oder 429 Too Many Requests) **ohne** Hinweis, ob der Nutzer/PIN existiert und ob der letzte Versuch „fast richtig" war — nur „gesperrt, später erneut". Kein Unterschied zwischen „PIN falsch" und „Nutzer unbekannt" (beide **401**, generische Meldung) → kein User-Enumeration.
- **Keine Personendaten/kein PIN** in irgendeiner Fehlerantwort, keinem Log, keiner URL (Regel 8, FA-19-T9).
- Regeln: 6, 8.

### 9. Geräteregistrierung in AP-026: Betreiber-Bootstrap (Provisorium)

**Entschieden (Provisorium):** Da der Inhaber-E-Mail-Login noch nicht gebaut ist, gibt es in AP-026 noch keinen authentifizierten Betreiber-Weg, über den Geräte registriert werden könnten. Für den Durchstich wird die Geräteregistrierung deshalb über einen **Betreiber-Bootstrap** abgesichert:

- **Ein Betreiber-Schlüssel aus einer Umgebungsvariable.** Der Registrier-Pfad akzeptiert einen Betreiber-Schlüssel, der **nur** als Umgebungsvariable gesetzt ist. Im Vergleich wird **nur der Hash** geprüft; der Klartext wird **nie geloggt**, nie in einer URL getragen, nie in einer Fehlermeldung genannt (Regel 8, security.md).
- **`.env.example` enthält nur den Namen** der Variable, nie einen Wert (security.md: `.env*` ignoriert, `.env.example` nur Namen). Getrennte Schlüssel je Umgebung.
- **Ausdrücklich Provisorium.** Dieser Weg ist eine Brücke, bis der Inhaber sich per E-Mail-Login authentifizieren kann und die Geräteregistrierung regulär über eine authentifizierte Betreiber-/Inhaber-Sitzung läuft (FA-20 Schritt 9). Er ist bewusst minimal und nicht für den Dauerbetrieb gedacht.

**Wann neu bewerten (Punkt 9):** sobald der Inhaber-E-Mail-Link-Login existiert — dann wird der Betreiber-Bootstrap **ersetzt** durch die reguläre, authentifizierte Geräteregistrierung und der Umgebungs-Schlüssel entfällt. Ebenso neu bewerten, falls vor diesem Zeitpunkt ein Mehr-Standort-/Mehr-Betreiber-Fall auftaucht, den ein einziger Umgebungs-Schlüssel nicht trägt.

> **→ nach der Umsetzung präzisiert:** siehe „Nachtrag nach Umsetzung (AP-026, 2026-10-13)" Punkt 4 (Schlüssel ≥ 32 Zeichen, zeitkonstanter Vergleich, erst im Handler gelesen, `X-Operator-Key` nicht CORS-freigegeben).

## Prüfung gegen die zehn Regeln

| Regel | Betroffen durch | Ergebnis |
|---|---|---|
| 1 Modularer Monolith | Punkt 4 (Sperre in Postgres, **kein Redis**), Punkt 7 (keine neue Infrastruktur) | eingehalten |
| 2 Modulgrenze | `apps/api` nutzt `core`/`schemas`/`db`; Auth-Logik gehört zur Grenze/Infrastruktur, nicht in ein Fachmodul | eingehalten |
| 3 Ein Eingang | Punkt 5/6: die Sitzung ist Vorstufe, `createOrder` bleibt der eine Kern-Befehl; die Grenze setzt nur Kontext | eingehalten |
| 4 Zustandsmaschine im Kern | Punkt 5: Schicht ist kein Bestellstatus; Übergänge bleiben im Kern | eingehalten |
| 5 Gehirn vs. Hände | Punkt 6: Rechte/Rolle vom Server, kein LLM beteiligt | eingehalten |
| 6 Mandantentrennung doppelt | Punkt 1/6/7/8: Middleware setzt Tenant aus Sitzung, RLS auf allen neuen Tabellen | **erfüllt die Middleware-Seite erstmals** |
| 7 Event-Log unveränderlich | Punkt 4: Anmeldung/Sperre als append-only Ereignis | eingehalten |
| 8 Keine Personendaten/Audio in Logs | Punkt 2/3/4/8/9: PIN/Token/Betreiber-Schlüssel nur als Hash, nie geloggt; generische Fehler | eingehalten (Kernanforderung) |
| 9 Eine Speisekarte | nicht berührt | — |
| 10 Anbieter hinter Adaptern | Auth ist rein intern (scrypt/crypto sind Plattform, kein externer Dienst) → kein neuer Unterauftragsverarbeiter | eingehalten |

**Verbindlichkeitsstufen berührt:** [STACK] Fastify + Login-Weg (Briefing §4) wird konkretisiert, nicht geändert. [FEST 6] Middleware-Seite und [FEST 8] werden erfüllt. **Keine** [FEST]-Entscheidung wird neu verhandelt. **[STACK]-Ergänzung (Sirat, 2026-10-13): `@fastify/cookie` als neue Abhängigkeit genehmigt** (Cookie-Handling an der HTTP-Grenze, Punkt 1/5). Das PIN-Hashing bleibt bewusst bei Node-Bordmitteln (`crypto.scrypt`); **argon2 wird nicht aufgenommen**.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Cookie HttpOnly (gewählt)** | XSS-sicher, CSRF über SameSite, passt zu `fluvo-multi-tenant` (Staff-PWA → Cookie) | CSRF braucht SameSite-Sorgfalt; für native Apps später weniger bequem |
| Bearer-Token im Header | CSRF-immun, bequem für native Apps | im JS erreichbar (XSS-Risiko), Fahrer-App ohnehin zurückgestellt (ADR 0008) |
| **scrypt (gewählt)** | keine neue Abhängigkeit (Regel 1/typescript.md), Plattform-eingebaut | argon2 moderner — aber Gewinn bei 4–6-stelligem PIN gering, Absicherung trägt Sperre+Gerät |
| argon2 | modernste KDF | neue Abhängigkeit → verworfen; marginaler Nutzen hier |
| **PIN + Personenauswahl (Variante A, gewählt)** | PIN muss nicht eindeutig sein; Fehlzurechnung schwerer | ein Antipp-Schritt mehr, Namensliste am Tablet sichtbar |
| PIN identifiziert allein (Variante B) | ein Schritt weniger | PIN je Tenant eindeutig erzwingen; Raten eines PINs = als diese Person auftreten |
| **Fremdfeld ablehnen (strict, gewählt)** | lautes Scheitern, Angriff sichtbar, übererfüllt den security-reviewer | ein wohlmeinender Client mit Extra-Feld bekommt 400 statt stillem Erfolg |
| Fremdfeld still ignorieren (`.strip()`) | toleranter gegenüber Clients | verdeckt Fehlkonfiguration/Angriff (silent-failure) |
| Sperr-Zähler nur je Gerät **oder** nur je Nutzer | einfacher, eine Dimension | je-Gerät sperrt ehrliche Zweitperson mit; je-Nutzer bremst Durchprobieren vieler Personen nicht |
| Sitzung = Schicht (eins) | weniger Begriffe | widerspricht FA-19 (Schicht bleibt offen, wenn Sitzung wechselt); Abschluss ≠ Abmeldung |
| Kein absoluter Sitzungs-Deckel | strikt „keine Auto-Abmeldung" | Tablet-Diebstahl bliebe unbegrenzt gültig — Deckel 24 h gewählt |
| Geräteregistrierung erst mit Inhaber-Login | kein Provisorium | blockiert den Durchstich; Betreiber-Bootstrap als Brücke gewählt (Punkt 9) |

## Folgen

- **Neue Migration (AP-026):** `users`, `devices`, `auth_sessions` (+ ggf. `auth_attempts`), je `tenant_id not null`, `ENABLE`+`FORCE RLS`, `tenant_isolation`-Policy, zusammengesetzte Unique/FK `(tenant_id, id)`, direkter `tenant_id`-FK `NOT VALID`, minimale/spaltenbeschränkte Grants. Neue Migration für die FK von `staff_shifts` → `users`/`devices`.
- **`apps/api`:** erster echter Eingang — `preHandler`-Auth-Hook, `request.auth`, **Sicherheits-Header und enge CORS im Fastify-Rumpf ab der ersten Route**, Routen für mindestens `beginShift`, `createOrder`, `advanceOrder`, `cancelOrder`, `amendOrder`, `recordCollection`, `settleShift`, `confirmSettlement`, `closeBusinessDay`; Registrier- (Betreiber-Bootstrap, Punkt 9), Anmelde-, Abmelde-Pfad. `@fastify/cookie` als genehmigte neue Abhängigkeit. Logger erst mit personenfreier Konfiguration (heute bewusst aus, `app.ts`).
- **`packages/schemas`:** schmale Route-Body-Schemas (**ohne** `role`/`actor`/`tenant_id`, `.strict()`); `users.role` nutzt `UserRoleSchema`; Auth-Ereignistypen (`staff.signed_in`/`auth.locked`) in die Ereignis-Union (K6, verstärkt Q41).
- **Kern unverändert** in der Logik: die Befehle nehmen `role`/`actor`/`tenant` weiter entgegen — neu ist nur, dass die **Grenze** sie setzt, nie der Client. Die erfolgreiche Anmeldung ruft `beginShift` (idempotent) auf; Sitzung und `staff_shifts` bleiben getrennt.
- **Tests zuerst:** Zwei-Tenant je Route; Q40-Test (Body-`role` wirkungslos → 400); FA-19-T1/T3/T4/T5/T9/T11 (Anmeldung, Sperre 5/5 min, nicht registriertes Gerät, Personenwechsel, PIN nie geloggt, Fremd-Tenant); 24-h-Deckel läuft ab → PIN erneut; PIN nur als Hash; Token nur als Hash; Betreiber-Schlüssel nur als Hash verglichen und nie geloggt.
- **Offen bleibt:** Inhaber-E-Mail-Link (eigene Scheibe, löst Punkt 9 ab), Oberfläche/PWA (K10), Offline-Anmeldung (ADR 0013), Fahrer/QR-Token (ADR 0008), Rate-Limit-Infrastruktur jenseits der PIN-Sperre.

## Wann neu bewerten

Wenn die Fahrer-App beginnt (QR-Token, ggf. Bearer statt Cookie, Q19/ADR 0008) · wenn die Offline-Anmeldung geklärt wird (FA-14/Q11) · wenn ein E-Mail-Link-Login für den Inhaber gebaut wird (ersetzt den Betreiber-Bootstrap aus Punkt 9) · wenn die PIN-/Sperr-Zahlen (5/5 min) oder der 24-h-Deckel sich im Pilotbetrieb als zu streng/zu lax erweisen · wenn argon2 aus anderem Grund ohnehin ins Projekt kommt · **vor dem ersten Internet-Deployment**: HTTP-Rate-Limit auf `/auth/login` und `/devices` als eigene Scheibe (neue Abhängigkeit → Rückfrage), im Piloten bewusst weggelassen (Nachtrag Punkt 8a) · wenn eine wiederholte Geräte-Sperre durch einen Token-Kenner im Betrieb stört (Betriebsregel „Gerät widerrufen + neu registrieren", FA-20; Nachtrag Punkt 8b) · wenn die Löschfristen für `auth_sessions`/`auth_attempts` (Q10) bzw. die Rechtsfrage zu Auth-Ereignissen mit Beschäftigtenbezug im 10-Jahre-Trail (Anwalt) geklärt werden · wenn Fehler-Sichtbarkeit (Sentry) eingeführt wird (neuer Unterauftragsverarbeiter → Q52) · sobald `endShift` für liegengebliebene Schichten und der Inhaber-E-Mail-Login als Folge-Scheiben kommen (Nachtrag Punkt 9).

---

## Entscheidungen Sirat 2026-10-13

Sirat hat am 2026-10-13 **alle fünf Empfehlungen angenommen** und AP-026 freigegeben.

1. **Anmelden: erst Namen antippen, dann PIN — oder nur PIN?**
   *Entschieden:* **erst Name antippen, dann PIN** (Variante A). Zwei Leute dürfen denselben PIN haben; der PIN muss nicht je Tenant eindeutig sein, und niemand kann durch PIN-Raten als jemand anderes auftreten.

2. **Sperre: Nach wie vielen Fehlversuchen, wie lange?**
   *Entschieden:* nach **5** falschen PINs **5 Minuten** gesperrt, dann wieder frei — gezählt je **(Tenant, Gerät)** und je **(Tenant, user)**, in Postgres.

3. **Wie lang bleibt jemand angemeldet?**
   *Entschieden:* bis sich jemand anderes am selben Tablet anmeldet oder die Person sich ausdrücklich abmeldet — **keine** Abmeldung bei Pause/Inaktivität. Zusätzlich ein **absoluter Deckel von 24 h**, danach erneut PIN (Schutz bei Tablet-Diebstahl).

4. **Ein Client, der heimlich „ich bin der Inhaber" mitschickt — ablehnen oder ignorieren?**
   *Entschieden:* **ablehnen** — Body-`role`/`actor`/`tenant_id` → Zod `.strict()` → **400**. Die Rolle kommt immer aus der Anmeldung, nie aus der Anfrage.

5. **PIN-Verschlüsselung: Node-Bordmittel (scrypt) oder neue Bibliothek (argon2)?**
   *Entschieden:* **scrypt** (Node-Bordmittel), kein argon2. **Zusätzlich genehmigt:** `@fastify/cookie` als neue Abhängigkeit für das Cookie-Handling an der HTTP-Grenze ([STACK]-Ergänzung).

**Zusätzlich festgehalten (Plan des `planner`, von Jarvis entschieden):** Die erfolgreiche Anmeldung ruft `beginShift` (idempotent) auf; Sitzung und `staff_shifts` bleiben getrennte Dinge. Sicherheits-Header und enge CORS gehören in den Fastify-Rumpf ab der ersten Route. Die Geräteregistrierung läuft in AP-026 über einen **Betreiber-Bootstrap** (Punkt 9) als Provisorium bis zum Inhaber-E-Mail-Login.

---

## Nachtrag nach Umsetzung (AP-026, 2026-10-13)

AP-026 ist umgesetzt, geprüft (zwei Review-Runden, 0 Blocker), verifiziert und von Sirat am 2026-10-13 vorgeführt und abgenommen. Beim Bauen wurden einige Entscheidungen aus den Punkten 1–9 **präzisiert oder begründet abgeweichend umgesetzt**. Dieser Nachtrag hält den tatsächlichen Stand fest, damit ADR und Code nicht auseinanderlaufen. Belege: `packages/db/migrations/0008_broad_weapon_omega.sql`, `packages/db/src/auth-resolvers.ts`, `packages/core/src/sign-in.ts`, `apps/api/src/routes/{devices,orders}.ts`, `apps/api/src/plugins/{auth,security-headers}.ts`, `packages/schemas/src/http/route-bodies.ts`.

### 1. Korrekturen an Punkt 7 (Tabellen, Grants, Spalten)

**Entschieden (Abweichungen von Punkt 7, von Jarvis 2026-10-13 angenommen):**
- **`users` erhält für `fluvo_app` auch `INSERT`** (nicht nur `SELECT` + `UPDATE (pin_hash, active)`). *Begründung:* Der Betreiber-Bootstrap legt Personen über **denselben Server** an (es gibt in dieser Scheibe keine separate Eigentümer-Rolle für das Anlegen); ohne INSERT könnte die Laufzeitrolle keine `users`-Zeile erzeugen. Weiterhin **nie `DELETE`** (deaktivieren statt löschen). Beleg: `GRANT SELECT, INSERT ON "users"` + `GRANT UPDATE ("pin_hash", "active")`.
- **`auth_sessions` hat KEINE `role`-Spalte.** Punkt 7 nannte `role` als Session-Spalte; umgesetzt wird `role` stattdessen **per JOIN aus `users`** gelesen (`resolveSession`). *Begründung:* eine einzige Quelle der Rolle (Geist von Regel 9) — ein in der Sitzung eingefrorener Rollen-Schnappschuss könnte veralten, wenn die Rolle der Person sich ändert. Beleg: `auth_sessions` ohne `role`-Spalte in der Migration; `resolveSession` JOINt `users u`.
- **UPDATE-Grant auf `auth_sessions` umfasst `ended_at` UND `end_reason`** (Punkt 7 nannte nur `ended_at`). *Begründung:* Eine Sitzung wird beendet, nie umgeschrieben; der Grund (`replaced | signed_out | expired`, CHECK) gehört zum Beenden dazu. Beleg: `GRANT UPDATE ("ended_at", "end_reason")`.
- **`devices` hat zusätzlich `label`** (nullable, Datenklasse c). *Begründung:* ein menschenlesbarer Gerätename zum Wiedererkennen bei Registrierung/Widerruf; **personenfrei halten** (z. B. „Tresen-Tablet", kein Personenbezug). UPDATE-Grant bleibt eng auf `revoked_at`/`last_seen_at`; `token_hash`/`kind`/`label` sind nicht updatebar.
- **`devices.kind` enthält im DB-CHECK auch `printer`**, das Zod-Schema der Anmeldung (`DeviceKindSchema` für den Login) kennt aber **nur `annahme_tablet | owner_phone`.** *Folge/Begründung:* Ein `printer`-Token (CloudPRNT) ist in der Tabelle erlaubt, kann sich aber **nie anmelden** — `resolveDeviceByToken` parst `kind` gegen das Login-Schema und gibt bei `printer` `null` zurück (wie unbekannt). So kann ein Drucker-Token keine Sitzung erzeugen.

### 2. Tenant-agnostischer Lookup (Punkt 2) als Lookup-Modus in der RLS-Policy

**Entschieden:** Der tenant-agnostische Token→Tenant-Lookup (Punkt 2, Skill `fluvo-multi-tenant`) ist umgesetzt als **Lookup-Modus innerhalb der `tenant_isolation`-Policy** von `devices` und `auth_sessions`: ein `CASE` über `current_setting('app.auth_token_hash', true)` — ist der Wert gesetzt (`nullif(…, '')` fängt den leeren String einer wiederverwendeten Pool-Verbindung nach Commit ab), ist **nur die eine Zeile mit diesem Hash lesbar**; sonst gilt wortgleich die übliche Tenant-Isolation. `WITH CHECK` (INSERT/UPDATE) verlangt **weiterhin den Tenant** — der Lookup-Modus ist lesen-only. Der Resolver setzt den Hash per `set_config(…, true)` in einer **eigenen, kurzen Transaktion** und setzt dabei **nie `app.tenant_id`** (kein Platzhalter-Tenant, keine Vermischung); danach liest er Rolle/Widerruf regulär unter `withTenant`.

- **Gegen SECURITY DEFINER abgewogen:** hilft unter `FORCE ROW LEVEL SECURITY` nicht — die Funktion träfe als Eigentümer dieselbe Policy.
- **Gegen zweite permissive Policy abgewogen:** PostgreSQL verknüpft permissive Policies mit `OR` ohne garantierte Auswertungsreihenfolge; der Tenant-Zweig würfe 42704, obwohl der Lookup-Zweig träfe. `CASE` ist das dokumentierte Mittel, eine Reihenfolge zu erzwingen.
- **Geprüft:** von `tenant-isolation-guard` und `database-reviewer` (Phase 4) als **dicht** bestätigt; die Lese-nur-Garantie ist per Test festgenagelt (Lookup-Modus kann nie schreiben). Belege: `0008_broad_weapon_omega.sql` (Policies mit CASE), `auth-resolvers.ts` (`inTokenLookup`).

### 3. 24-h-Deckel und Ungültigkeit wirken lesend in `resolveSession` (Punkt 5)

**Entschieden:** `end_reason='expired'` wird **nicht geschrieben**. Der absolute 24-h-Deckel (Punkt 5) wirkt rein **lesend** in `resolveSession`: ist `expires_at <= now` (Uhr hereingereicht), gilt die Sitzung als ungültig (`null`), die Zeile bleibt **unverändert**. *Begründung:* kein Schreibvorgang nötig, um eine abgelaufene Sitzung zu entwerten; die Historie bleibt unangetastet, und es braucht keinen Hintergrundjob, der abgelaufene Sitzungen umschreibt. `resolveSession` liefert außerdem `null` bei **widerrufenem Gerät** (`devices.revoked_at is not null`) und bei **deaktivierter Person** (`users.active=false`) — beides sofort wirksam, ohne die Sitzungszeile zu ändern. Beleg: `resolveSession` in `auth-resolvers.ts`.

### 4. Betreiber-Bootstrap-Schlüssel (Punkt 9) gehärtet

**Entschieden:**
- Der Schlüssel `FLUVO_OPERATOR_KEY` muss **≥ 32 Zeichen** haben (`OPERATOR_KEY_MIN_LENGTH`), sonst **fail-closed 401** — ein versehentlich schwacher Wert in der Umgebung zählt als „kein Schlüssel" und kann den Bootstrap-Pfad nie öffnen, selbst wenn der Header ihn exakt trifft.
- **Vergleich zeitkonstant über SHA-256-Digests** (`timingSafeEqual` über `createHash('sha256')`-Digests gleicher Länge) — kein früher Abbruch, kein Längen-Leak.
- Die Variable wird **erst im Handler gelesen** (nicht beim Bauen der App): fehlt sie, ist der Pfad schlicht geschlossen; `/health` und die Sicherheits-Header bleiben unberührt.
- Der Header **`X-Operator-Key` ist NICHT CORS-freigegeben** (`Access-Control-Allow-Headers` nennt nur `Content-Type`). *Begründung:* der Bootstrap ist **Server-zu-Server**, kein Browser-Fluss — es gibt keinen Grund, den Header für Browser-Herkünfte zu öffnen (Review AP-026 R2, security-reviewer). Belege: `apps/api/src/routes/devices.ts`, `apps/api/src/plugins/security-headers.ts`.

### 5. Neue Umgebungsvariable `FLUVO_CORS_ORIGINS`, CORS von Hand

**Entschieden:** Eine neue Umgebungsvariable **`FLUVO_CORS_ORIGINS`** (kommagetrennte Allowlist; **Standard leer = kein CORS**, die Staff-PWA läuft same-origin) steuert, welche Herkünfte `Access-Control-Allow-Origin` mit genau ihrer Herkunft und `Allow-Credentials: true` erhalten. **CORS ist von Hand umgesetzt**, ohne `@fastify/cors` — kein Freibrief (`*`), keine Spiegelung eines beliebigen `Origin`, ein Preflight einer erlaubten Herkunft wird mit 204 beantwortet. *Begründung:* eine Allowlist aus wenigen Zeilen spart eine weitere Abhängigkeit (Prüfliste 8, Regel 1); die CORS-Origin der PWA ist noch unbekannt und bleibt so konfigurierbar und eng. `FLUVO_CORS_ORIGINS` und `FLUVO_OPERATOR_KEY` gehören als **Namen** in `.env.example` (beim Bau durch eine Deny-Regel auf `.env.*` blockiert → an Sirat gemeldet). Beleg: `apps/api/src/plugins/security-headers.ts`.

### 6. `channel` der Bestellung serverseitig auf `manual`

**Entschieden:** `POST /orders` setzt `channel='manual'` **serverseitig** — `channel` ist **kein Body-Feld** (per `.omit()` aus dem Route-Body entfernt, wie `actor`), ein mitgeschicktes `channel` ist ein Fremdfeld → 400. *Begründung:* Diese Route **ist** die manuelle Annahme (FA-20); der Kanal ist ein Audit-Feld wie `actor` und darf nicht vom Client bestimmt werden (Regel 3: der Kern kennt keine Kanäle, die Grenze setzt ihn). Der Voice-Kanal ruft `createOrder` später über seinen eigenen Adapter mit eigenem `channel`. Belege: `apps/api/src/routes/orders.ts`, `CreateOrderBodySchema` in `route-bodies.ts`.

### 7. FK `staff_shifts → users/devices` verschoben auf Migration 0009

**Entschieden (Abweichung von Punkt 7):** Die zusammengesetzten FK `staff_shifts (tenant_id, user_id) → users` und `(tenant_id, device_id) → devices` wurden **nicht in Migration 0008** gelegt, sondern auf eine **spätere Migration 0009 verschoben.** *Begründung:* Die AP-024-Fixtures legen Schichten **ohne** zugehörige `users`-Zeile an; ein sofortiger FK würde diese Testdaten brechen. Das **Risiko ist gering**: `beginShift` wird im echten Fluss nur aus `signIn` heraus aufgerufen — unter `withTenant`, mit einer bereits aufgelösten `user_id` desselben Tenants. Die integritätssichernde FK kommt als eigene, `NOT VALID`-Migration nach (Migration nie nachträglich ändern, git.md).

### 8. Von Sirat akzeptierte Abweichungen (2026-10-13)

**Entschieden (von Sirat bei der Vorführung akzeptiert):**
- **(a) Kein HTTP-Rate-Limit im Piloten.** Auf `/auth/login` und `/devices` gibt es (entgegen security.md „öffentliche Endpunkte haben Rate-Limits") **keinen** Drossler. Schutz heute: die **PIN-Sperre** (5/5 min je Gerät und Person) und die **Schlüsselentropie** des Betreiber-Schlüssels (≥ 32 Zeichen). Ein echter HTTP-Drossler ist eine **neue Abhängigkeit** (→ Rückfrage) und kommt als **eigene Scheibe vor dem ersten Internet-Deployment**.
  > **Teilweise ersetzt durch [ADR 0036](0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md) (2026-10-20, D2):** `/api/auth/login` und `/api/auth/people` haben jetzt eine **prozesslokale In-Memory-Drossel** (ohne neue Abhängigkeit, kein Redis, Speicher begrenzt). Für diese beiden Pfade gilt (a) im Ein-Instanz-Piloten nicht mehr. Der Proxy-/shared-state-Drossel vor Mehr-Instanz-/Internet-Betrieb bleibt wie hier beschrieben offen (Q52).
- **(b) Geräte-Sperre als Lahmlegungs-Risiko.** Ein Kenner des Geräte-Tokens kann die Geräte-Sperre (Punkt 4) wiederholt auslösen und so das Tablet lahmlegen. **Gegenmittel:** das Gerät **widerrufen + neu registrieren** (`devices.revoked_at`, neuer Token). Als **Betriebsregel in FA-20** festgehalten.

### 9. Offene Folgen (nicht in dieser Scheibe)

**Festgehalten als Folgearbeiten/Rückfragen:**
- **Fehler-Sichtbarkeit:** Ein Dienst wie Sentry wäre ein **neuer Unterauftragsverarbeiter** → Rückfrage an Sirat, geführt als **Q52**. Der 500er-Pfad des Error-Handlers ist derzeit bewusst ungetestet (Folge-Thema).
- **Löschfristen** für `auth_sessions`/`auth_attempts` (Klasse-a-/Beschäftigtenbezug, kurze Frist) → **Q10**.
- **Rechtsfrage:** Auth-Ereignisse mit Beschäftigtenbezug (`staff.signed_in`/`auth.failed`/`auth.locked`) im 10-Jahre-GoBD-Trail — klären mit dem **Anwalt**.
- **`endShift`** für liegengebliebene Schichten (FA-19-T6/T7) und der **Inhaber-E-Mail-Login** (löst den Betreiber-Bootstrap aus Punkt 9 ab) bleiben eigene Folge-Scheiben.

## Nachtrag 2026-11-13: Sitzungen enden beim PIN-Wechsel (AP-132)

Aus dem Qualitätsaudit (Befund E4-03), gebaut auf Sirats Ansage vom 2026-11-12; seine Bestätigung bei der Vorführung steht aus.

- Eine Sitzung endet zusätzlich, wenn der PIN der Person neu gesetzt wird: durch `setStaffPin` oder durch das Einlösen einer Inhaber-Einladung ([ADR 0026](0026-inhaber-zugang-einladung.md)). Alle offenen Sitzungen der Person enden in derselben Transaktion wie der PIN-Wechsel, auf jedem Gerät. `end_reason` trägt dafür den vierten Wert `pin_reset` (Migration 0038).
- `signIn` sperrt die Personenzeile mit `FOR SHARE`, damit Anmeldung und PIN-Wechsel nacheinander laufen. Sperr-Reihenfolge: Gerät → Person → Zähler → Sitzungen.
- Unverändert: Geräte bleiben registriert, die Sperrlogik bleibt, das Einlösen erzeugt weiterhin keine Sitzung.
- **Offen (Frage an Sirat):** Beim Inhaber-Reset bleiben vorher registrierte Geräte und vom Angreifer angelegte Annahme-Personen bestehen; der Inhaber muss sie von Hand widerrufen bzw. deaktivieren.

## Nachtrag 2026-12-24: Antworten lesen die Oberflächen nachsichtig (AP-257)

- **Status:** vorgeschlagen, Sirat entscheidet mit dem Merge.
- **Anlass:** Nach einer Auslieferung läuft auf einem Gerät noch eine Weile die alte Fassung der Oberfläche. Sie prüfte Antworten mit denselben strengen Schemas wie der Server seine Eingaben. Ein neues Feld in einer Antwort ließ deshalb die ganze Antwort scheitern, bei einer Liste schon durch einen einzigen Eintrag.
- **Punkt 6 gilt unverändert für Eingaben:** Der Server lehnt ein Fremdfeld in einer Anfrage mit 400 ab. Jede Antwort mit Inhalt an die Restaurant-App und die Betreiber-App prüft er streng, bevor er sie schickt, auch die kleinen (Personen vor der Anmeldung, Kopf der Sitzung, Ergebnisse von Befehlen, Betreiber-Bereich); bei Befehlen in deren Transaktion, soweit der Befehl sie nicht selbst öffnet. Ausgenommen sind Fehler-Körper mit festem Code, die Drucker-Schnittstelle, die Webhooks der Telefon-KI, die Gesundheitsprüfung und der Ereignis-Strom der Live-Meldung (`apps/api/test/reply-check-inventory.test.ts`).
- **Neu für die Antwort-Seite:** Die Oberflächen (`apps/web-staff`, `apps/web-operator`) lesen jede Antwort über `readReply` (`@fluvo/schemas/read-reply`). Ein Feld, das die Oberfläche nicht kennt, wird überlesen und kommt nicht im Ergebnis an, auf jeder Tiefe. Fehlendes Pflichtfeld, falscher Typ, unbekannter Wert eines bekannten Feldes und verletzte Regel bleiben ein Fehler.
- **Wie:** Die Schemas bleiben streng und einmal definiert. `readReply` prüft zuerst streng; meldet das Schema als einzigen Befund unbekannte Felder, fallen genau diese aus einer Kopie heraus, und das Schema prüft die Kopie noch einmal streng.
- **Varianten:** Bei mehreren Formen an einer Stelle gilt ein Feld nur als unbekannt, wenn keine dieser Formen es kennt. Trägt eine Antwort Felder zweier Formen zugleich, bleibt sie ein Fehler. Grenze: Unterscheiden sich zwei Formen nur durch zusätzliche Felder und hat ein solches Feld den falschen Typ, liest die Oberfläche die schmalere Form; Formen mit eigenem Kennzeichen betrifft das nicht. Liest ein Aufrufer mehrere Schemas nacheinander, entscheiden weiter die bekannten Felder, welches passt.
- **Tabelle über eine feste Liste von Schlüsseln:** Ein unbekannter Schlüssel fällt heraus wie ein unbekanntes Feld, die bekannten bleiben Pflicht.
- **Folge:** Die Oberfläche lehnt eine Antwort mit einem fremden Feld nicht mehr ab, sie verwirft das Feld. Verhindert hat die Ablehnung ein Leck nie, denn das Feld war dann schon im Browser; sie hat es nur sichtbar gemacht. Dafür, dass nichts Fremdes hinausgeht, sorgt allein der Server mit seiner Prüfung beim Senden.
- **Nicht gemeldet:** Ein überlesenes Feld löst keine Fehlermeldung aus. Der Meldeweg kennt nur feste Fehlerarten (ADR 0060); eine neue Art wäre eine Änderung am Server, und die Meldung käme nach jeder Auslieferung mit neuem Feld von jedem Gerät, ohne dass etwas zu tun wäre.
- **Unverändert:** Gespeichertes im Browser (Stand für den Internetausfall, Themenwahl) prüft die Oberfläche streng; sie schreibt es selbst, nach dem Lesen der Antwort und damit ohne fremde Felder.
- **Absicherung:** `packages/schemas/test/surface-reply-reading.test.ts` wird rot, sobald eine Oberfläche ein Schema an `readReply` vorbei auf eine Antwort anwendet.

## Qn-Nachträge — was dieses AP beantwortet

- **Q11 (Login-Details):** AP-026 beantwortet den Annahme-/Inhaber-Teil: **Gerätebindung** (Geräte-Token, Punkt 2), **Sperrschwelle/-dauer** (Punkt 4: 5 Versuche / 5 min, beide Zähler), **Gültigkeit am geteilten Tablet** (Punkt 5: eine aktive Person, 24-h-Deckel). **Offen bleibt:** QR-Token des Fahrers (ADR 0008), **Offline-Anmeldung** (FA-14/ADR 0013). Q11 wird dadurch **teilweise** beantwortet, nicht geschlossen.
- **Q40 (Herkunft role/actor):** AP-026 beantwortet Q40 **vollständig für die gebauten Routen**: `role`/`actor`/`tenant` kommen ausschließlich aus `request.auth` (Sitzung), ein Body-`role`/`actor`/`tenant_id` wird mit 400 abgelehnt (Punkt 6); `payment_recorded` leitet der Kern bereits serverseitig ab (ADR 0023 Punkt 2). Der von AP-022/023/024 geforderte Test wird Pflicht. Q40 kann nach Abschluss von AP-026 als erledigt geführt werden (für die dann existierenden Routen).
- **Q43 (Validierung `tenants.timezone`/`cutoff` am Schreibbefehl):** **nicht** hier — AP-026 baut keinen Tenant-Schreibbefehl.
- **Q51 (Kontoinhaberschaft/AVV):** nicht berührt.
