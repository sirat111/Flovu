# Übergabe 2026-10-13 · AP-026 HTTP-Grenze mit Anmeldung und Rollenbindung — fertig (geprüft)

Sitzung: Jarvis mit Sirat · Zweig `feat/ap-026-http-grenze-anmeldung` · Vorgänger: [2026-10-12-ap024-tagesabschluss-abschluss.md](2026-10-12-ap024-tagesabschluss-abschluss.md)

Eine Sitzung, eine Scheibe: Der Kern hat erstmals eine Tür nach außen. AP-026 wurde angelegt, geplant (ADR 0025), freigegeben, durch alle sechs Phasen geführt und von Sirat per `pnpm demo:ap026` abgenommen. Commit-Stand siehe „Offen" — zum Zeitpunkt dieser Notiz noch **nicht committet**.

## Erledigt

**Geprüft (Jarvis selbst: Befehle ausgeführt, Dateien gelesen)**

- **Doku-Commit `28b30bd`** auf `main` gepusht (Nachzug vom 12.10.: Roadmap R1, Q51, Q9-Vermerk, Übergabe) — Sirats Ansage.
- **AP-026 angelegt** (Rang 4.9, Epic AP-015), Zweig `feat/ap-026-http-grenze-anmeldung`.
- **Phase 1:** `planner` (6 Schritte B1–B6) und `architect` (ADR-0025-Entwurf) parallel; Sirat hat am 2026-10-13 **alle sechs Empfehlungen angenommen** und freigegeben: Person antippen + PIN; Sperre 5 Versuche / 5 Minuten je Gerät und Person; Sitzung bis Personenwechsel/Logout + 24-h-Deckel; Body-`role`/`actor`/`tenant_id` → 400; `crypto.scrypt` + `@fastify/cookie` (neue Abhängigkeit genehmigt); Geräteregistrierung per Betreiber-Bootstrap (Umgebungsvariable, Provisorium). ADR 0025 auf `angenommen`.
- **Phase 2:** `tdd-guide` zweimal — B1–B3 (9 Testdateien, 59 rot: Tabellen fehlen / `not implemented`) und B4/B5 (14 Testdateien, 43 rot: Routen 404). Jarvis hat beide Stände selbst laufen lassen und die Rot-Gründe verifiziert. Zwei untereinander widersprüchliche Tests (festes Test-Token doppelt registriert; zweite aktive Sitzung je Gerät) von Jarvis mit Begründungskommentar korrigiert — Anforderung unverändert.
- **Phase 3:** zwei Bau-Agenten (B1–B3, dann B4/B5) + Demo-Bauer (B6). Migration `0008_broad_weapon_omega` (`users`, `devices`, `auth_sessions`, `auth_attempts`; RLS ENABLE+FORCE, spaltenbeschränkte Grants, kein DELETE; **Lookup-Modus** in den Policies über `app.auth_token_hash`), Kern-Befehle `registerDevice`/`signIn`/`signOut`/`hashPin`, Resolver, `apps/api` mit Plugins `security-headers`/`auth` und 12 Routen, Body-Schemas als `.omit().strict()`-Projektionen, Demo `apps/api/demo/ap026.ts`. Jarvis: typecheck 0, depcruise 0 (321 Module), unit 538, db 568, Demo Exit 0.
- **Phase 4:** Runde 1 sechs Reviewer ohne Vorwissen → **0 Blocker** (Q40 vom `security-reviewer` als erfüllt bestätigt; Lookup-Modus von `tenant-isolation-guard` und `database-reviewer` als dicht bestätigt; `compliance-guard` Regel 7/8 bestätigt). Nachbesserung (ein Agent): `signIn` mit `IdSource`, `channel` serverseitig `manual`, Betreiber-Schlüssel ≥ 32 Zeichen, Längengrenzen, Platzhalter-Hash-Cache, 8 neue Testgruppen. Runde 2 drei Reviewer frisch → **0 Blocker, 0 Sollte im Code**; zwei Kann von Jarvis direkt behoben (Env-Reset im Bootstrap-Test, `X-Operator-Key` aus der CORS-Freigabe).
- **Phase 5 `/verify`:** typecheck 0 · Prettier sauber · depcruise 0 · `drizzle-kit check` ohne Drift · `pnpm audit --prod` 0 · keine Geheimnisse im Diff · unit 538/538 · db 568/568 · Abdeckung neuer Code im db-Lauf 92,4 % · Pflichtbereiche abgedeckt.
- **Phase 6:** Sirat hat die Vorführung bestätigt und die Abweichungen (a) kein Rate-Limit im Piloten, (b) Geräte-Sperre mit Widerruf als Gegenmittel akzeptiert. **AP-026 `fertig (geprüft)`**, Fertig am 2026-10-13. Abschnitt „Ergebnis" im AP von Jarvis gelesen.

**Ungeprüft (nur per Agentenbericht)**

- `doc-updater`: `README.md` (AP-026 → Fertig-Tabelle, 0/2 in Arbeit — Zeile von Jarvis gesehen), `roadmap.md` Schritt 1, `open-questions.md` (Q40 ✅ für die gebauten Routen, Q11 teilweise, Q10 Ergänzung, **neue Q52** Fehler-Sichtbarkeit/Rate-Limit — Überschriften von Jarvis gesehen), K5-Nachtrag `er-durchstich.md` (zwei neue Entitäten), Umsetzungsstand in FA-19/FA-20, Skill `fluvo-multi-tenant` (zwei neue Muster).
- `architect`: Nachtrag „nach Umsetzung" in ADR 0025 (Punkt 7 korrigiert, Lookup-Modus, ≥ 32 Zeichen, `FLUVO_CORS_ORIGINS`, `channel`, FK auf 0009 verschoben, akzeptierte Abweichungen a/b).
- `code-erklaerer`: `docs/code-uebersicht.md` um die HTTP-Grenze ergänzt.

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| Sitzung als HttpOnly-Cookie; Geräte-Token 256 Bit nur als Hash; Person antippen + PIN; Sperre 5/5 min je Gerät und Person; Sitzung bis Personenwechsel/Logout, Deckel 24 h; Body-Fremdfeld → 400; scrypt; `@fastify/cookie` genehmigt; Betreiber-Bootstrap als Provisorium | Sirat 2026-10-13 | **0025** (angenommen) |
| Abweichungen akzeptiert: (a) kein HTTP-Rate-Limit im Piloten, (b) Geräte-Sperre wiederholbar durch Token-Kenner → Betriebsregel Widerruf | Sirat 2026-10-13 | 0025 Nachtrag |
| `users` INSERT-Grant; `role` per JOIN statt Spalte in `auth_sessions`; Anmeldung ruft `beginShift`; `channel` serverseitig | Jarvis 2026-10-13 (im AP vermerkt) | 0025 Nachtrag |
| FK `staff_shifts → users/devices` auf Migration 0009 verschoben | Bau-Agent/Jarvis | 0025 Nachtrag |

## Geänderte Dateien (die wichtigsten)

- Code (nicht committet): `apps/api/src/{app,deps,http-result}.ts`, `apps/api/src/plugins/{auth,security-headers}.ts`, `apps/api/src/routes/{devices,auth,orders,shifts,settlements,business-days}.ts`, `apps/api/demo/ap026.ts`, `apps/api/package.json`; `packages/core/src/{pin-hash,register-device,sign-in,sign-out}.ts`; `packages/db/src/auth-resolvers.ts`, `packages/db/src/schema/{users,devices,auth-sessions,auth-attempts}.ts`, `packages/db/migrations/0008_broad_weapon_omega.sql` (+meta); `packages/schemas/src/{device,user,auth-session,register-device,sign-in}.ts`, `packages/schemas/src/http/route-bodies.ts`, angepasst `order-event.ts`, `record-collection.ts`, `create-order.ts`, `advance-order.ts`, `amend-order.ts`; 23 neue Testdateien + 4 Helfer; `package.json` (`demo:ap026`), `pnpm-lock.yaml`.
- Doku: `docs/arbeitspakete/AP-026-http-grenze-anmeldung-rollen.md` (neu), `README.md`, `docs/decisions/0025-http-grenze-sitzung-geraet-pin.md` (neu), `docs/roadmap.md`, `docs/open-questions.md`, `docs/konzept/modelle/er-durchstich.md`, FA-19, FA-20, `.claude/skills/fluvo-multi-tenant/SKILL.md`, `docs/code-uebersicht.md`.

## Offen / blockiert

- **Commit/Push** von AP-026: wartet auf Sirats Ansage (Vorschlag: Code-Commit + Doku-Commit auf dem Zweig, Push, Merge nach `main` auf zweite Ansage).
- **`.env.example`**: `FLUVO_OPERATOR_KEY=` und `FLUVO_CORS_ORIGINS=` müssen ergänzt werden — Hook sperrt `.env.*` auch für die Beispieldatei; Sirat trägt manuell nach, Bestätigung steht aus.
- **Q52** (neu): Fehler-Sichtbarkeit (Sentry = neuer Unterauftragsverarbeiter) und Rate-Limit vor dem ersten Internet-Deployment — Sirat.
- **Anwalt:** Auth-Ereignisse mit Beschäftigtenbezug im 10-Jahre-Trail (Q10-Ergänzung).
- **Folge-Scheiben-Kandidaten:** Migration 0009 (FK `staff_shifts`), `endShift` (FA-19-T6/T7), Inhaber-E-Mail-Login (löst Bootstrap ab), Fahrer, AP-025 WhatsApp (pausiert), AP-002 Druckertest, AP-001 Reste.
- **Pilot-Feedback (ADR 0018):** Seit dem letzten Stand beim Piloten sind mit AP-024 und AP-026 wieder zwei Code-Scheiben fertig — Vorschlag: einen Stand zeigen, sobald eine erste Oberfläche existiert, da die HTTP-Grenze allein für den Piloten nicht sichtbar ist.

## Nächster Schritt

1. Sirats Ansage → Commit + Push, ggf. Merge.
2. Nächste Scheibe festlegen. Jarvis-Vorschlag nach Hebel: **Inhaber-E-Mail-Login** (ersetzt das Bootstrap-Provisorium, FA-20 Schritt 12) **oder** die erste **Annahme-Oberfläche** (macht alles Gebaute für den Piloten sichtbar; braucht K10-Skizze und Skill `fluvo-ui-design`). Vorher kurz Q52 entscheiden.

## Retrospektive (ADR 0018)

- **Gut:** Planer + Architekt parallel, Tests für B1–B3 und B4/B5 in zwei Wellen, Bau überlappend mit Testschreiben — die größte Scheibe bisher in einer Sitzung, zwei Prüfrunden mit 0 Blockern. Reviewer meldeten Test-Widersprüche statt sie zu „heilen".
- **Reibung:** Shell-Heredocs mit Backticks haben einmal eine AP-Datei verstümmelt (korrigiert); Hook auf `.env.*` blockiert auch `.env.example` — Regel bleibt eng, aber der Schritt braucht Sirat.
- **Lernen:** Für Scheiben mit vielen Dateien lohnt ein Patch-Export in den Scratchpad als gemeinsame Review-Grundlage; die Zwei-Tenant-Positivkontrolle („erst eigene Ressource 2xx, dann fremde 404") gehört ins Muster, sonst sind 404-Tests vor dem Bau trivial grün.
