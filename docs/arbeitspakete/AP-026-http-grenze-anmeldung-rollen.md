# AP-026 · Scheibe 9: HTTP-Grenze mit Anmeldung und Rollenbindung

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-13 · **Zuletzt geändert:** 2026-10-13
- **Herkunft:** Auftrag Sirat (2026-10-13, „fang an mit 1") — offener `security-reviewer`-Befund aus AP-022/023/024 (Q40), Q11
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-13 (Bau beginnt erst nach Freigabe des Plans)
- **Phase:** 6 · Vorführen und Sichern
- **Rang:** 4.9 — Notwendigkeit: der Kern hat keinen Eingang von außen; `role`/`actor`/`tenant` müssen aus einer echten Sitzung kommen, sonst kann sich jeder Client zum Inhaber erklären
- **Epic:** AP-015
- **In Arbeit seit:** 2026-10-13 · **Fertig am:** 2026-10-13

## Ziel

> Als Annahme-Person will ich mich am registrierten Tablet mit meinem PIN anmelden und danach Bestellungen anlegen, ändern, kassieren und abschließen, damit jede Aktion mir zugeordnet ist und niemand ohne Anmeldung oder mit fremder Rolle in den Kern kommt.

Danach existiert in `apps/api` erstmals ein Fastify-Eingang: Geräteregistrierung (Betreiber/Inhaber), PIN-Anmeldung am registrierten Gerät (FA-19), Sitzung → `tenant`/`role`/`actor` **serverseitig** gesetzt, und die bestehenden Kern-Befehle als Routen, bei denen ein im Body mitgeschicktes `role`/`actor`/`tenant_id` ignoriert wird. Tabellen `users` und `devices` (K5) entstehen hier.

**Vorführung:** Demo-Folge Gerät registrieren → PIN-Anmeldung → Bestellung → Kassieren → Body-`role: owner` abgelehnt → Storno aus Endzustand als Annahme abgelehnt → Sperre nach Fehlversuchen → Fremd-Tenant 404 (geliefert als `pnpm demo:ap026`, siehe Ergebnis).

## Einordnung

- **Berührt:** [FEST] 6 (Mandantentrennung doppelt: Middleware + RLS — die Middleware entsteht hier), [FEST] 7/8 (Anmeldung als Ereignis, PIN nie geloggt) · [STACK] Fastify, Login „Inhaber E-Mail-Link, Personal PIN + registriertes Gerät" (Briefing §4) · [OFFEN] **Q11** (Gerätebindung, Sperrschwelle, Gültigkeit), **Q40** (Herkunft `role`/`actor`), Q12 Stammdaten-Schnitt
- **Grundlage:** FA-19 (Schicht beginnen), FA-20 Schritt 8/9 (Mitarbeiter mit PIN, Geräte registrieren), K5 `users`/`devices`, `rules/security.md` (PIN nur mit Gerät, Rate-Limit, Tokens ≥128 Bit nur als Hash)
- **Business Brain:** — (keine Geschäftszahlen betroffen)
- **Nicht Teil dieses Pakets:** Inhaber-Login per E-Mail-Link (nur Vorbereitung im Modell, Umsetzung eigene Scheibe), Oberfläche (PWA), Offline-Anmeldung (ADR 0013: Papier), Fahrer/QR-Token (ADR 0008), Voice-Webhooks, Rate-Limit-Infrastruktur jenseits der PIN-Sperre, WebSockets

## Abnahmekriterien

- [x] Tabellen `users` (PIN nur als Hash, Rolle `owner | annahme`) und `devices` (Geräte-Token nur als Hash, Tenant-gebunden, Zweck, Ablauf) mit RLS ENABLE+FORCE, Laufzeitrolle minimal; Zwei-Tenant-Tests (`register-device.db.test.ts`). Details im Ergebnis
- [x] Geräteregistrierung erzeugt ein zufälliges Token (≥128 Bit), nur einmal im Klartext zurückgegeben, nie geloggt — `registerDevice` `crypto.randomBytes(32)`, nur SHA-256-Hash abgelegt; Tests auf Einmal-Rückgabe und „Token nie in Logs/Fehlern"
- [x] PIN-Anmeldung nur mit gültigem Geräte-Token **und** PIN desselben Tenants; falscher PIN zählt, nach Schwelle Sperre je Nutzer (Q11); Anmeldung/Sperre als personenfreies Ereignis im Trail — `signIn` scrypt, Fehlversuche atomar je (Tenant, Gerät) **und** (Tenant, Person), Sperre 5/5 min; Tests `sign-in.db.test.ts`, `sign-in-concurrency.db.test.ts` (FA-19-T1/T3/T4/T9/T11)
- [x] Sitzung: `tenant_id`/`role`/`actor` **ausschließlich** serverseitig gesetzt; Body-Fremdfeld wird abgelehnt (**Q40-Test** je Route grün; → **400**, strenger als ignorieren, ADR 0025 Punkt 6)
- [x] Tenant-Middleware setzt den Kontext in jeder Transaktion (`withTenant`); Zugriff mit Sitzung A auf Tenant B → **404** ohne Information (Zwei-Tenant-Test je Route)
- [x] Routen für `beginShift`, `createOrder`, `advanceOrder`, `cancelOrder`, `amendOrder`, `recordCollection`, `settleShift`, `confirmSettlement`, `closeBusinessDay`; Zod an der Grenze; Inhaber-Gates (`confirmSettlement`, `closeBusinessDay`, Storno aus Endzustand) über die Sitzungsrolle (`annahme` → 403). 12 Routen und Status-Mapping im Ergebnis
- [x] Keine Personendaten, kein PIN, kein Token in Logs/Fehlern/URLs; Sicherheits-Header und enge CORS — Logger aus, generische Fehler, Plugin `security-headers` mit CORS-Allowlist `FLUVO_CORS_ORIGINS` (kein `*`); `compliance-guard`/`security-reviewer` ohne Blocker
- [x] `pnpm typecheck`/`test`/`test:db`/`depcruise` grün; `security-reviewer` und `tenant-isolation-guard` ohne Blocker (Lookup-Modus als dicht bestätigt). Testzahlen im Ergebnis
- [x] Rate-Limit auf öffentlichen Endpunkten — **nicht gefordert in diesem AP** (ausdrücklich draußen); von Sirat als Abweichung akzeptiert (PIN-Sperre + Schlüsselentropie tragen im Piloten; Drossler = neue Abhängigkeit → Folge-Scheibe vor Internet-Deployment, Q52)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` (parallel) | Plan der Scheibe; Architekt: Sitzungsmodell (Token-Format, Ablage, Ablauf), Q11-Entscheidungsvorlage, ADR-Entwurf |
| 2 | `tdd-guide` + Skills `fluvo-multi-tenant`, `fluvo-core-domain`, `fluvo-compliance` | Tests zuerst aus FA-19, Q40-Test, Zwei-Tenant je Route |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `security-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `compliance-guard`, `silent-failure-hunter` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Schritte

Vom `planner` erzeugt (2026-10-13), vom `architect` mit ADR-0025-Entwurf unterlegt. Reihenfolge linear; B4 hängt an B2 **und** B3.

## Plan (Phase 1, freigegeben 2026-10-13)

Entscheidungen von Sirat (2026-10-13, alle Empfehlungen angenommen → ADR 0025): (1) Anmelden = Person antippen + PIN, PIN muss nicht eindeutig sein; (2) Sperre nach **5** Fehlversuchen für **5 Minuten**, je Gerät und je Person; (3) Sitzung bis Personenwechsel oder Abmeldung, keine Pausen-Abmeldung, **oberer Deckel 24 h**; (4) Body-`role`/`actor`/`tenant_id` → **400 abgelehnt**; (5) PIN-Hashing `crypto.scrypt`, `@fastify/cookie` als neue Abhängigkeit erlaubt; (6) Geräteregistrierung in dieser Scheibe über **Betreiber-Bootstrap** (Schlüssel aus Umgebungsvariable, Provisorium bis zum Inhaber-E-Mail-Login).

Grundlage: **ADR 0025** `docs/decisions/0025-http-grenze-sitzung-geraet-pin.md` (maßgeblich). Kernpunkte: Sitzung ≠ Schicht (genau eine aktive Person je Gerät, Wechsel per PIN ersetzt die Sitzung, Schicht bleibt offen; Anmeldung ruft das idempotente `beginShift`); `tenant`/`role`/`actor` nur aus `request.auth`, Body-Schemas `.strict()`; Fremd-Tenant → 404, Sperre → 423 ohne Existenz-Auskunft.

- **B1** Tabellen `users`/`devices` + Sitzungs-/Zähler-Ablage, Migration `0008` (RLS ENABLE+FORCE+Policy, spaltenbeschränkte Grants nach Muster ADR 0021/0022). Tests zuerst: Zwei-Tenant, RLS ohne Tenant, Grant-Beleg, globale Eindeutigkeit `token_hash`.
- **B2** Geräteregistrierung (`crypto.randomBytes(32)`, Klartext einmal, nur Hash); tenant-agnostischer Resolver `token_hash → tenant` ohne BYPASSRLS, danach `withTenant`. Tests zuerst: Hash-Ablage, Einmal-Rückgabe, nie geloggt, Zwei-Tenant, ungültig/widerrufen → kein Treffer.
- **B3** PIN-Anmeldung (scrypt am registrierten Gerät, Fehlversuche atomar je Gerät und Person, Sitzung, `beginShift`, Ereignisse personenfrei). Tests zuerst: **FA-19-T1, T3** (Sperre), **T4** (fremdes Gerät), **T5** (Personenwechsel), **T9** (PIN nie in Logs/URLs), **T11** (Person A am Gerät B abgelehnt), nebenläufige Fehlversuche.
- **B4** Fastify-Rumpf (Sicherheits-Header + CORS, Auth-Hook → `request.auth`, `withTenant`); Routen `POST /devices` (Betreiber-Bootstrap), `/auth/login`, `/orders`. Tests zuerst: **Q40-Test** (Body → 400), ohne Sitzung → 401, Header/CORS, Zwei-Tenant.
- **B5** Routen `beginShift`, `advanceOrder`, `cancelOrder`, `amendOrder`, `recordCollection`, `settleShift`, `confirmSettlement`, `closeBusinessDay` (Zod → Kern → Antwort, Inhaber-Gates über Sitzungsrolle). Tests zuerst: Q40 und Zwei-Tenant je Route, Inhaber-Gate als `annahme` → 403, **FA-19-T2** (jede Aktion trägt den Sitzungs-`actor`).
- **B6** `pnpm demo:ap026` + Schluss-Verify.

**Risiken:** `@fastify/cookie` = neue Abhängigkeit (Frage 5); tenant-agnostische Resolver laufen vor `withTenant` → eng ohne Existenz-/Timing-Leak; Migration nach Check-in unveränderlich; CORS-Origin der PWA konfigurierbar und eng.

**Nicht in dieser Scheibe:** Inhaber-E-Mail-Link, PWA, Fahrer/QR (ADR 0008), Voice-Webhooks, Offline-Anmeldung (ADR 0013), WebSockets, Rate-Limit jenseits der PIN-Sperre, `endShift` für liegengebliebene Schichten (FA-19-T6/T7 → Folge-AP).

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner` + `architect` parallel, ADR 0025), **Sirat hat freigegeben** am 2026-10-13 — alle sechs Empfehlungen angenommen
- [x] 2 · Testen zuerst — B1–B3: 9 Testdateien + Seed-Helfer, rot (Tabellen fehlen 42P01, Befehle/Resolver `not implemented`); B4/B5: 14 Testdateien, rot (Routen nicht registriert → „404 statt erwartetem Code"). **Abweichungen vom ADR 0025 Punkt 7, von Jarvis angenommen:** `users` bekommt INSERT für `fluvo_app` (Betreiber-Bootstrap); `auth_sessions` ohne `role`-Spalte, `role` per JOIN aus `users` (eine Quelle) → ADR in Phase 6 nachgezogen
- [x] 3 · Bauen — B1–B3 und B4–B5 umgesetzt (`@fastify/cookie` von Sirat genehmigt); Tests grün. Zwei Test-Widersprüche (festes Test-Token doppelt; zweite aktive Sitzung je Gerät) mit Begründung behoben, Anforderung unverändert. **Hook-Blockade:** `.env.example` konnte nicht um `FLUVO_OPERATOR_KEY=`/`FLUVO_CORS_ORIGINS=` ergänzt werden (Deny auf `.env.*`) → Sirat
- [x] 4 · Prüfen — zwei Runden ohne Vorwissen: **0 Blocker**; Q40 erfüllt, RLS-Lookup-Modus dicht bestätigt; Sollte/Kann behoben. Reviewer und Folge-Punkte im Ergebnis. B6 Demo Exit 0
- [x] 5 · Verifizieren — `/verify` grün (typecheck 0, Prettier, depcruise 0, `drizzle-kit check` ohne Drift, `pnpm audit --prod` 0, keine Geheimnisse); Pflichtbereiche abgedeckt (Zwei-Tenant je Route/Tabelle, `createOrder`/Zustandsmaschine/Kassenfakten über Routen, Event-Log, Idempotenz); Testzahlen und Abdeckung im Ergebnis. Benannte Abweichungen (a)–(c) für Sirat (siehe Ergebnis)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung `pnpm demo:ap026` bestätigt am 2026-10-13 und die Abweichungen (a) kein Rate-Limit im Piloten, (b) Geräte-Sperre mit Widerruf als Gegenmittel akzeptiert; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- **Q11-Entscheidung** beantwortet 2026-10-13 — siehe Plan (Name + PIN, 5 Versuche / 5 Minuten, Deckel 24 h, scrypt + `@fastify/cookie`, Betreiber-Bootstrap).

## Ergebnis

**Geliefert** (Migration `0008_broad_weapon_omega`):

- **Vier neue Tabellen mit RLS ENABLE+FORCE, spaltenbeschränkten Grants, kein DELETE:** `users` (Klasse a/§ 26 BDSG: `display_name`, `role owner|annahme`, scrypt-`pin_hash`, `email` nullable, `active`), `devices` (Klasse c: `kind annahme_tablet|owner_phone|printer`, `token_hash` SHA-256 global unique, `label`, `revoked_at`, `last_seen_at`), `auth_sessions` (`token_hash` unique, `expires_at` +24 h, `end_reason` `replaced|signed_out|expired`, partieller Unique „eine aktive Sitzung je Gerät") und `auth_attempts` (Zähler je (Tenant, Gerät) und (Tenant, Person), `locked_until`). **Lookup-Modus** in den Policies von `devices`/`auth_sessions`: transaktionslokale Variable `app.auth_token_hash` macht genau die eine Zeile lesbar (Schreiben nur mit Tenant) — tenant-agnostischer Nachschlag ohne `BYPASSRLS`, als dicht bestätigt.
- **Kern-Befehle:** `registerDevice`, `signIn` (ruft idempotent `beginShift`, Ereignisse `staff.signed_in`/`auth.failed`/`auth.locked` personenfrei), `signOut`, `hashPin`/`verifyPin` (`crypto.scrypt`); Resolver `resolveDeviceByToken`/`resolveSession` in `packages/db`.
- **`apps/api` (erster Fastify-Eingang):** Plugins `security-headers` (nosniff, DENY, no-referrer, no-store, CORS-Allowlist `FLUVO_CORS_ORIGINS`, kein `*`) und `auth` (`@fastify/cookie`, Cookie `fluvo_session` HttpOnly/Secure/SameSite=Strict; `preHandler` → `request.auth`); 12 Routen (`POST /devices` mit Betreiber-Bootstrap `X-Operator-Key` gegen `FLUVO_OPERATOR_KEY` ≥ 32 Zeichen, zeitkonstant, Provisorium; `POST /auth/login`, `POST /auth/logout`; `POST /orders` mit `channel` serverseitig `manual`; `/orders/:id/{advance,cancel,amend,collect}`; `POST /shifts`, `/shifts/:id/settle`; `/settlements/:id/confirm` und `/business-days/close` nur `owner`). Body-Schemas als abgeleitete `.omit().strict()`-Projektionen in `packages/schemas/src/http/route-bodies.ts` — `role`/`actor`/`tenant_id`/`*_by`/`channel` im Body → 400. Status-Mapping: `not_found`→404 (fremd = unbekannt), `forbidden`→403, `locked`→423, Auth-Fehler→401 generisch, sonstige typisierte Ablehnungen→409.
- **Q40 vollständig** für die gebauten Routen (`role`/`actor`/`tenant` nur aus `request.auth`, Body-Fremdfeld → 400). **Q11 teilweise** (Gerätebindung, Sperre 5/5 min, Sitzung + 24-h-Deckel, Person + PIN).
- **Demo `pnpm demo:ap026`** (`apps/api/demo/ap026.ts`), von Sirat bestätigt: Registrieren → Anmelden → Bestellen → Kassieren → Body-Rolle abgelehnt → Storno aus Endzustand als Annahme abgelehnt → Sperre → Sitzung A auf Bestellung B: 404.

**Tests:** 538 unit + 568 db grün (`/verify` 2026-10-13). Abdeckung der neuen Dateien im db-Lauf 92,4 % Zeilen (`sign-in.ts` 98 %, `auth-resolvers`/`sign-out` 100 %, `app.ts` 65 % — der 500er-Pfad des Error-Handlers ist bewusst ungetestet, Folge-Thema Fehler-Sichtbarkeit).

**Prüfrunden:** Runde 1 (sechs Reviewer ohne Vorwissen: `code-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `database-reviewer`, `compliance-guard`, `silent-failure-hunter`) und Runde 2 (`code-reviewer`, `security-reviewer`, `silent-failure-hunter` frisch): **0 Blocker**; Q40 erfüllt, RLS-Lookup-Modus dicht bestätigt; Sollte/Kann behoben (`signIn` mit `IdSource`, `channel` serverseitig `manual`, Schlüssel ≥ 32, Längengrenzen `pin`/`deviceToken`, Platzhalter-Hash-Cache, 8 neue Testgruppen).

**Von Sirat akzeptierte Abweichungen:** (a) **kein HTTP-Rate-Limit** auf `/auth/login`/`/devices` im Piloten (security.md) — Schutz heute: PIN-Sperre + Schlüsselentropie; ein Drossler wäre eine neue Abhängigkeit, Folge vor Internet-Deployment (Q52); (b) die **Geräte-Sperre kann von einem Token-Kenner wiederholt** ausgelöst werden → Betriebsregel: Gerät widerrufen + neu registrieren. **Genehmigte Abweichungen vom ADR-0025-Entwurf (Punkt 7):** `users` bekommt zusätzlich ein INSERT-Grant (Betreiber-Bootstrap legt Personen über denselben Server an); `role` per JOIN aus `users` statt als Spalte in `auth_sessions` (eine Quelle, Regel-9-Geist).

**Offene Reste (keine Blocker):**

- **FK `staff_shifts → users`/`devices`** als neue Migration `0009` (Migration nie nachträglich ändern, git.md) — in dieser Scheibe nicht gelegt.
- **Fehler-Sichtbarkeit der HTTP-Grenze:** der 500er-Pfad ist ungetestet; Sentry wäre ein **neuer Dienst** (Unterauftragsverarbeiter) → Frage an Sirat (Q52).
- **Löschfristen `auth_sessions`/`auth_attempts`** (Beschäftigtenbezug, kurze Frist) → Q10; **Rechtsfrage** an den Anwalt: Auth-Ereignisse mit Beschäftigtenbezug im 10-Jahre-Trail (`order_events`).
- **Rate-Limit-Scheibe** vor Internet-Deployment (Q52); **`endShift`** für liegengebliebene Schichten (FA-19-T6/T7) → eigener Folge-AP; **Inhaber-E-Mail-Login** (löst den Betreiber-Bootstrap ab, ADR 0025 Punkt 9).
- **`.env.example`** um `FLUVO_OPERATOR_KEY=` und `FLUVO_CORS_ORIGINS=` ergänzen — Hook-Blockade auf `.env.*`, von Sirat manuell nachzutragen (Status unbestätigt).

**Aufträge Business Brain:** keine (keine Geschäftszahlen, kein Pilot-Name betroffen).
