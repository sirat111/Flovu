# AP-027 · Scheibe 10: Inhaber-Zugang per E-Mail-Link und reguläre Geräte-/Personenverwaltung

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-13 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat (2026-10-13, „Vorschlag A") — löst das Betreiber-Bootstrap-Provisorium aus ADR 0025 Punkt 9 ab
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-13 (Bau beginnt erst nach Freigabe des Plans)
- **Phase:** 6 · Vorführen und Sichern
- **Rang:** 4.10 — Notwendigkeit: ohne Inhaber-Zugang gibt es keinen regulären Weg, Geräte und Mitarbeiter anzulegen; der Betreiber-Schlüssel ist ausdrücklich Provisorium (ADR 0025 P9)
- **Epic:** AP-015
- **In Arbeit seit:** 2026-10-13 · **Fertig am:** 2026-10-14

## Ziel

> Als Inhaber will ich meinen Zugang über einen Link aus der Übergabe-E-Mail einmalig einrichten und danach mein Handy als registriertes Gerät mit eigenem Code nutzen, damit ich Abschlüsse bestätigen, den Tag schließen und Mitarbeiter sowie Geräte selbst verwalten kann — ohne Passwort und ohne dass der Betreiber-Schlüssel im Dauerbetrieb bleibt.

Der Betreiber erzeugt einen einmaligen, ablaufenden Einladungs-Link (FA-20 Schritt 12); darüber registriert der Inhaber sein Handy (`owner_phone`) und setzt seinen Code, danach Anmeldung wie das Personal per Person + Code (AP-026). Als angemeldeter Inhaber verwaltet er Mitarbeiter und Geräte. Der Betreiber-Schlüssel bleibt nur für Tenant und erste Einladung.

**Vorführung** (Demo-Skript): Einladung → einlösen (Handy registrieren, Code setzen) → zweites/abgelaufenes Einlösen abgelehnt → Inhaber anmelden → Mitarbeiter mit PIN → Tablet registrieren/anmelden → Tablet widerrufen → Anmeldung scheitert. Geliefert als `pnpm demo:ap027` (siehe Ergebnis).

## Einordnung

- **Berührt:** [STACK] Login „Inhaber: E-Mail-Link" (Briefing §4) · [FEST] 6/7/8 · ADR 0025 (P2 Geräte-Token, P9 Bootstrap-Ablösung) · [OFFEN] **Q11** (Inhaber-Teil, Gerätebindung Inhaber-Handy), Q52 · **neu zu klären:** E-Mail-Versand = neuer externer Dienst (Unterauftragsverarbeiter, `rules/security.md`) — oder im Piloten manueller Versand des Links durch den Betreiber
- **Grundlage:** FA-20 Schritt 8/9/12 (Mitarbeiter mit PIN, Geräte registrieren, Übergabe per E-Mail-Link), FA-16 (Inhaber öffnet seinen Bereich mit seinem Code am Hauptgerät oder registrierten Handy), FA-19, `rules/security.md` (Tokens ≥ 128 Bit, Tenant- und Zweck-gebunden, ablaufend, nur als Hash)
- **Business Brain:** keine Seite zu Mail-Anbietern/Unterauftragsverarbeitern außer WhatsApp-Recherche (Suche 2026-10-13: „Resend/Postmark/Brevo" ohne Treffer) → Entscheidung neu
- **Nicht Teil dieses Pakets:** Betreiber-Zentrale/Betreiber-Login (Tenant-Anlage bleibt am Schlüssel), Oberfläche, Fahrer, Passwort-Login, Selbstregistrierung, Löschung von Nutzern (nur deaktivieren)

## Abnahmekriterien

- [x] Einladung: einmaliger Token (≥ 128 Bit, nur Hash, Tenant + Zweck + Nutzer gebunden, ablaufend), Klartext genau einmal, nie geloggt; Einlösen setzt `used_at`, zweites/abgelaufenes Einlösen abgelehnt ohne Existenz-Auskunft — `create-invitation.db.test.ts`, `redeem-invitation.db.test.ts`, `logger-no-pii.db.test.ts`
- [x] Einlösen registriert `owner_phone` für diesen Tenant und setzt den Inhaber-Code (scrypt), ohne Sitzung aus dem Link (danach reguläre Anmeldung per Code) — `invitations-redeem.db.test.ts`; Geräteart seit ADR 0050 `annahme_tablet` statt `owner_phone`
- [ ] Inhaber-Routen (nur `owner`, Sitzung aus AP-026): Mitarbeiter anlegen/deaktivieren/PIN, Geräte registrieren/widerrufen; Zwei-Tenant- und Q40-Test je Route; `annahme` → 403 — geprüft: `users-create`, `users-deactivate`, `users-pin` und `devices-revoke` (`.db.test.ts`); bei `POST /devices` fehlt der Zwei-Tenant-Test an der Route, geprüft ist er nur im Kern (`register-device.db.test.ts`); kann `tdd-guide` liefern
- [x] Betreiber-Pfad auf Minimum: Tenant + erste Einladung; `POST /devices` am Schlüssel entfällt — `invitations-create.db.test.ts`, `devices-bootstrap.db.test.ts`; das Restaurant selbst kam weiter aus dem Seed (Plan, Punkt 5)
- [x] Ereignisse im Trail personenfrei (Einladung, Mitarbeiter, Gerät) — je Befehl in `packages/core/test` geprüft
- [x] Versandweg entschieden (manuell, kein Mail-Dienst im Piloten) mit Eintrag in `open-questions.md` — ADR 0026, Eintrag Q65
- [x] `pnpm typecheck`/`test`/`test:db`/`depcruise` grün; `security-reviewer`, `tenant-isolation-guard`, `compliance-guard` ohne Blocker — siehe Phase 4 und 5

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` (parallel) | Plan; Architekt: Einladungs-Modell, Versandweg (Mail-Dienst vs. manuell), Ablösung des Bootstrap, ADR-0026-Entwurf, Entscheidungsvorlage |
| 2 | `tdd-guide` + Skills `fluvo-multi-tenant`, `fluvo-compliance` | Tests zuerst (FA-20-Szenarien, Einmal-Link, Zwei-Tenant, Rollen-Gate) |
| 3 | Umsetzung | nur so viel Code, dass die Tests grün werden |
| 4 | `code-reviewer`, `security-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `compliance-guard`, `silent-failure-hunter` | Prüfen ohne Vorwissen |
| 5 | `/verify` | Standards, Sicherheit, Abdeckung |
| 6 | Vorführung mit Sirat, `doc-updater`, `code-erklaerer` | Vorführen und Sichern |

## Schritte

Vom `planner` erzeugt (2026-10-13), vom `architect` mit ADR-0026-Entwurf unterlegt. Kette: B1 → {B2, B3} → B4 → B5 → B6.

## Plan (Phase 1, freigegeben 2026-10-13)

Entscheidungen von Sirat (2026-10-13, alle Empfehlungen angenommen → ADR 0026): (1) Link = einmalige Einrichtung, Alltag per Person + Code am registrierten Gerät; (2) Versand im Piloten manuell, kein Mail-Dienst (`MailProvider`-Port mit Null-Adapter); (3) Gültigkeit **7 Tage**, neue Einladung invalidiert alte; (4) Einlösen meldet **nicht** an, danach reguläre Anmeldung per Code; (5) Betreiber-Schlüssel nur noch für die erste Einladung, `POST /devices` am Schlüssel entfällt, Tenant-Anlage bleibt Seed.

Grundlage: **ADR 0026** `docs/decisions/0026-inhaber-zugang-einladung.md` (maßgeblich). Kernpunkte: der E-Mail-Link ist die **einmalige Einrichtung** (Handy als `owner_phone` + Inhaber-Code), Alltag danach über Person + Code am registrierten Gerät (AP-026); Versand im Piloten **manuell** hinter einem `MailProvider`-Port (Null-Adapter, Regel 10); Tabelle `invitations` (256-Bit-Token nur Hash, einmalig, ablaufend, neue invalidiert alte; RLS mit Lookup-Modus wie `devices`); Einlösen per POST-Body, meldet **nicht** selbst an; Betreiber-Schlüssel schrumpft auf die erste Einladung, Tenant-Anlage bleibt Seed.

- **B1** Migration `0009`, Tabelle `invitations`. Tests zuerst: Zwei-Tenant, RLS ohne Tenant, Lookup-Modus liest eine Zeile / schreibt nie, Grant-Beleg, globale Eindeutigkeit.
- **B2** Kern `createInvitation`/`redeemInvitation`, `MailProvider`-Port + Null-Adapter. Tests zuerst: Token nur Hash/einmal/nie geloggt, Einmal-Einlösung, abgelaufen abgelehnt ohne Auskunft, nebenläufiges Doppel-Einlösen, Rolle-Guard, Zwei-Tenant.
- **B3** Inhaber-Verwaltung `createStaffUser`/`setStaffPin`/`deactivateUser`/`revokeDevice`. Tests zuerst: Zwei-Tenant, Ereignisse personenfrei, nach `revokeDevice`/`deactivateUser` Sitzung sofort ungültig, doppelt → `changed:false`.
- **B4** Routen (siehe Ergebnis). Tests zuerst: Q40 und Zwei-Tenant je Route, `annahme` → 403, `/invitations` ohne Schlüssel/owner → 401, Token nie in Antwort außer bei create.
- **B5** Bootstrap-Reduktion: `POST /devices` nur hinter owner-Sitzung; Schlüssel sichert allein `/invitations`.
- **B6** `pnpm demo:ap027` + Schluss-Verify.

**Risiken:** der Link trägt ein Geheimnis in der URL — Gegenmittel einmalig, kurzlebig, nur Hash, Einlösen per POST, Logger aus; `/invitations/redeem` öffentlich ohne Rate-Limit (Q52); Betreiber-Schlüssel wird mächtiger (gleiche Härtung wie ADR 0025); Guard „letzten aktiven owner nicht deaktivieren" erwägen.

**Nicht in dieser Scheibe:** Betreiber-Zentrale und `POST /tenants` (Tenant bleibt Seed), echter Mail-Dienst (nur Adapter-Port), Oberfläche, Fahrer, Passwort-Login, Selbstregistrierung, Löschen von Nutzern, Rate-Limit (Q52), FK `staff_shifts → users/devices` (eigene Migration mit Fixture-Umbau der AP-024-Seeds — nicht in 0009 bündeln).

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner` + `architect` parallel, ADR 0026), **Sirat hat freigegeben** am 2026-10-13 — alle fünf Empfehlungen angenommen
- [x] 2 · Testen zuerst — B1–B3: 10 DB-Testdateien + 1 Unit, rot (Tabelle `invitations` fehlt, Befehle/Resolver `not implemented`); B4/B5: 7 Testdateien, rot. Testschreiber-Entscheidungen: `redeemInvitation` gibt das Geräte-Token einmal im Klartext zurück (sonst keine Authentifizierung), B3-Befehle tragen `actor`/`role_of_caller`, `created_by` nullable
- [x] 3 · Bauen — B1–B5 umgesetzt (Details im Ergebnis); zwei AP-026-Tests mit Begründung umformuliert (ADR 0026 T6). Kern-Nachbesserung: `createInvitation` liefert bei unbekannter `userId` `not_found`
- [x] 4 · Prüfen — drei Runden ohne Vorwissen, **0 Blocker**; Mandantentrennung/RLS-Lookup-Modus bestätigt. Fachlicher Fund (3 Reviewer unabhängig): Inhaber konnte weitere Inhaber anlegen → **Entscheidung Sirat: genau ein Inhaber je Restaurant** (siehe Ergebnis). Sollte behoben: Selbstreset-Pfad entfernt (ADR 0026 N1), Mail-Adapter Zeitlimit, 23505-Rennen → `owner_exists`, PIN 4–6 Ziffern beim Setzen, Rollback-Test, Tiebreaker/Versand entkoppelt. Folgen: Q10, Anwalt (Art. 13/14), Inhaberwechsel als Betreiber-Vorgang
- [x] 5 · Verifizieren — `/verify` grün (typecheck 0, Prettier, depcruise 0, `drizzle-kit check` ohne Drift, `pnpm audit --prod` 0, keine Geheimnisse); Pflichtbereiche abgedeckt (Zwei-Tenant je Route/Befehl inkl. Betreiber-Pfad, Event-Log 7 neue Ereignisarten, Idempotenz, Nebenläufigkeit, Fault-Injection); Testzahlen und Abweichungen im Ergebnis
- [x] 6 · Vorführen und Sichern — **Sirat hat die Vorführung bestätigt am 2026-10-14**. Dabei Zeitbombe behoben: `seedSignedInSession` legte Sitzungen fest auf eine feste Zeit an, `buildApp()` ohne `deps` prüft mit echter Uhr → ab 24 h 56 Tests rot; Standard ist jetzt die echte Uhr (`apps/api/test/helpers/auth-fixture.ts`). `code-uebersicht.md` nachgezogen; ADR 0026 Nachtrag Routenpfade (`/users` statt `/staff`)

## Braucht von Sirat

- Entscheidungen (angefragt und **beantwortet 2026-10-13**): siehe Plan — Versand manuell im Piloten, 7 Tage Gültigkeit, keine Auto-Anmeldung beim Einlösen, Betreiber-Schlüssel nur noch für die erste Einladung, Tenant-Anlage bleibt Seed.

## Ergebnis

**Geliefert** (Migration `0009_tiresome_wildside`, Commit `df3d0bf`):

- **Tabelle `invitations`** (RLS ENABLE+FORCE mit Lookup-Modus, Grants `SELECT, INSERT, UPDATE(used_at)`, kein DELETE); Kern-Befehle `createInvitation`, `redeemInvitation` (tenant-agnostischer Resolver, atomar), `createStaffUser`, `setStaffPin`, `deactivateUser`, `revokeDevice`, `insertDevice`-Hilfe; 7 neue personenfreie Ereignisarten.
- **`apps/api`:** `routes/invitations.ts`, `routes/staff-admin.ts` (`/users`, `/users/:id/pin`, `/users/:id/deactivate`, `/devices/:id/revoke`), `operator-key.ts`, Null-`MailProvider`; `routes/devices.ts` entfernt — der Betreiber-Schlüssel-Weg auf `/devices` ist geschlossen, `POST /devices` nur noch hinter owner-Sitzung. Betreiber-Schlüssel sichert allein `/invitations`.
- **Entscheidung Sirat 2026-10-13 → ADR 0026: genau ein Inhaber je Restaurant** (DB-Unique, Personal nur `annahme`, Inhaber-Code nur per Betreiber-`owner_reset`, Inhaber nie deaktivierbar — löst zugleich den Deadlock-Befund). Selbstreset über die eigene Sitzung entfernt (ADR 0026 N1).
- **Demo `pnpm demo:ap027`** (`apps/api/demo/ap027.ts`), von Sirat bestätigt: Einladung → einlösen → zweites/abgelaufenes Einlösen abgelehnt → Inhaber anmelden → Mitarbeiter mit PIN → Tablet registrieren/anmelden → Tablet widerrufen → Anmeldung scheitert.

**Tests:** unit 547/547, db 697/697 grün (`/verify`); Abdeckung neue Dateien 93,9 % (`invitations.ts` 100 %, `app.ts` 67 % — 500er-Pfad bewusst ungetestet, Q52). Drei Prüfrunden ohne Vorwissen, zuletzt 0 Blocker / 0 Sollte.

**Von Sirat akzeptierte Abweichungen:** (a) kein Rate-Limit auf `/invitations/redeem` (wie AP-026, Q52; Schutz: 256-Bit-Einmal-Token, 7 Tage); (b) Fehler-Sichtbarkeit weiter ohne Sentry (Q52).

**Offene Reste:** FK `staff_shifts → users/devices` als eigene Migration (nicht in 0009); Löschfristen `invitations`/Auth-Daten → Q10; Anwalt (Information des Inhabers Art. 13/14); Inhaberwechsel als Betreiber-Vorgang; echter Mail-Dienst statt Null-Adapter; Inhaber-E-Mail-Login löst den Betreiber-Bootstrap ab.
