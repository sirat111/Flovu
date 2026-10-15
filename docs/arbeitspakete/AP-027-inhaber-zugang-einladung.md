# AP-027 · Scheibe 10: Inhaber-Zugang per E-Mail-Link und reguläre Geräte-/Personenverwaltung

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-13 · **Zuletzt geändert:** 2026-10-14
- **Herkunft:** Auftrag Sirat (2026-10-13, „Vorschlag A") — löst das Betreiber-Bootstrap-Provisorium aus ADR 0025 Punkt 9 ab
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-13 (Bau beginnt erst nach Freigabe des Plans)
- **Phase:** 6 · Vorführen und Sichern
- **Rang:** 4.10 — Notwendigkeit: ohne Inhaber-Zugang gibt es keinen regulären Weg, Geräte und Mitarbeiter anzulegen; der Betreiber-Schlüssel ist ausdrücklich Provisorium (ADR 0025 P9)
- **Epic:** AP-015
- **In Arbeit seit:** 2026-10-13 · **Fertig am:** 2026-10-14

## Ziel

> Als Inhaber will ich meinen Zugang über einen Link aus der Übergabe-E-Mail einmalig einrichten und danach mein Handy als registriertes Gerät mit eigenem Code nutzen, damit ich Abschlüsse bestätigen, den Tag schließen und Mitarbeiter sowie Geräte selbst verwalten kann — ohne Passwort und ohne dass der Betreiber-Schlüssel im Dauerbetrieb bleibt.

Danach: Der Betreiber erzeugt für den benannten Inhaber einen **einmaligen, ablaufenden Einladungs-Link** (FA-20 Schritt 12). Über den Link registriert der Inhaber sein Handy als Gerät (`owner_phone`) und setzt seinen Code; danach meldet er sich wie das Personal per Person + Code am registrierten Gerät an (AP-026). Als angemeldeter Inhaber kann er **Mitarbeiter anlegen/deaktivieren, PINs setzen, Geräte registrieren/widerrufen**. Der Betreiber-Schlüssel bleibt nur für das, was vor dem ersten Inhaber liegt (Tenant und erste Einladung).

**Vorführung** (Demo-Skript): Betreiber erzeugt Einladung → Link (gekürzt) → Inhaber löst ihn ein, registriert Handy, setzt Code → Link ein zweites Mal → abgelehnt → Inhaber meldet sich am Handy an → legt Mitarbeiter mit PIN an → registriert Annahme-Tablet → Mitarbeiter meldet sich am Tablet an → Inhaber widerruft das Tablet → Anmeldung dort schlägt fehl → abgelaufene Einladung → abgelehnt.

## Einordnung

- **Berührt:** [STACK] Login „Inhaber: E-Mail-Link" (Briefing §4) · [FEST] 6/7/8 · ADR 0025 (P2 Geräte-Token, P9 Bootstrap-Ablösung) · [OFFEN] **Q11** (Inhaber-Teil, Gerätebindung Inhaber-Handy), Q52 · **neu zu klären:** E-Mail-Versand = neuer externer Dienst (Unterauftragsverarbeiter, `rules/security.md`) — oder im Piloten manueller Versand des Links durch den Betreiber
- **Grundlage:** FA-20 Schritt 8/9/12 (Mitarbeiter mit PIN, Geräte registrieren, Übergabe per E-Mail-Link), FA-16 (Inhaber öffnet seinen Bereich mit seinem Code am Hauptgerät oder registrierten Handy), FA-19, `rules/security.md` (Tokens ≥ 128 Bit, Tenant- und Zweck-gebunden, ablaufend, nur als Hash)
- **Business Brain:** keine Seite zu Mail-Anbietern/Unterauftragsverarbeitern außer WhatsApp-Recherche (Suche 2026-10-13: „Resend/Postmark/Brevo" ohne Treffer) → Entscheidung neu
- **Nicht Teil dieses Pakets:** Betreiber-Zentrale/Betreiber-Login (Tenant-Anlage bleibt am Schlüssel), Oberfläche, Fahrer, Passwort-Login, Selbstregistrierung, Löschung von Nutzern (nur deaktivieren)

## Abnahmekriterien

- [ ] Einladung: Tabelle/Befehl für einen einmaligen Einladungs-Token (≥ 128 Bit, nur Hash, Tenant + Zweck + Nutzer gebunden, Ablauf — Dauer von Sirat), Klartext genau einmal zurückgegeben, nie geloggt; Einlösen setzt `used_at`, zweites Einlösen und abgelaufene Einladung werden abgelehnt (ohne Existenz-Auskunft)
- [ ] Einlösen registriert ein Gerät `owner_phone` für genau diesen Tenant und setzt den Code des Inhabers (scrypt), ohne Sitzung aus dem Link heraus zu verlängern (Entscheidung Sirat: direkt angemeldet oder erst Anmeldung per Code?)
- [ ] Inhaber-Routen (nur `owner`, Sitzung aus AP-026): Mitarbeiter anlegen/deaktivieren/PIN setzen, Geräte registrieren/widerrufen, Einladung erneut ausstellen; Zwei-Tenant- und Q40-Test je Route; `annahme` → 403
- [ ] Betreiber-Pfad auf das Minimum reduziert: Tenant + erste Einladung; `POST /devices` mit Betreiber-Schlüssel entfällt oder bleibt nur für den Erst-Lauf (Entscheidung Sirat)
- [ ] Ereignisse im Trail personenfrei: Einladung erstellt/eingelöst, Mitarbeiter angelegt/deaktiviert, Gerät registriert/widerrufen
- [ ] Versandweg entschieden und umgesetzt oder bewusst manuell (kein Mail-Dienst im Piloten) — mit Eintrag in `docs/open-questions.md`
- [ ] `pnpm typecheck`, `pnpm test`, `pnpm test:db`, `pnpm depcruise` grün; `security-reviewer`, `tenant-isolation-guard`, `compliance-guard` ohne Blocker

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

Grundlage: **ADR 0026 (Entwurf)** `docs/decisions/0026-inhaber-zugang-einladung.md` — der E-Mail-Link ist die **einmalige Einrichtung** (Handy als `owner_phone` registrieren + Inhaber-Code setzen), der Alltag läuft danach über Person + Code am registrierten Gerät (AP-026); Versand im Piloten **manuell** durch den Betreiber hinter einem `MailProvider`-Port (Null-/Konsolen-Adapter, Regel 10); Tabelle `invitations` (256-Bit-Token nur als Hash, global unique, Tenant+Zweck+Person gebunden, einmalig, ablaufend, neue Einladung invalidiert alte; RLS mit Lookup-Modus wie `devices`); Einlösen per **POST-Body**, meldet **nicht** selbst an; Inhaber-Verwaltung ohne neue Grants auf `users`/`devices`; Betreiber-Schlüssel schrumpft auf die erste Einladung, Tenant-Anlage bleibt Seed.

| Schritt | Ziel | Tests zuerst |
|---|---|---|
| B1 | Migration `0009`: Tabelle `invitations` (`tenant_id`, `id`, `purpose owner_setup\|owner_reset`, `user_id`, `token_hash` global unique, `expires_at`, `used_at`, `created_by`, `created_at`), RLS ENABLE+FORCE mit Lookup-Modus, Grants `SELECT, INSERT, UPDATE(used_at)`, nie DELETE; FKs NOT VALID | Zwei-Tenant lesen+schreiben, RLS ohne Tenant, Lookup-Modus liest genau eine Zeile und schreibt nie, Grant-Beleg, globale Eindeutigkeit |
| B2 | Kern `createInvitation` (legt bei Erst-Einladung den Inhaber-`users`-Satz an, Token einmal Klartext, Ereignis `invitation.created` ohne E-Mail) und `redeemInvitation` (tenant-agnostischer Resolver; atomar in einer Transaktion: bedingtes `UPDATE … SET used_at … RETURNING`, Gerät `owner_phone` registrieren per tx-skopiger Hilfe aus `registerDevice`, `pin_hash` setzen, Ereignisse `invitation.redeemed`/`device.registered`); `MailProvider`-Port in `schemas`, Null-Adapter in `apps/api` | Token nur Hash/einmal/nie geloggt; Einmal-Einlösung; abgelaufen → abgelehnt ohne Auskunft; nebenläufiges Doppel-Einlösen (einer gewinnt); Rolle-Guard; Zwei-Tenant; Ereignisse personenfrei |
| B3 | Inhaber-Verwaltungsbefehle `createStaffUser` (optional mit PIN), `setStaffPin`, `deactivateUser`, `revokeDevice`; `registerDevice` bekommt das Ereignis `device.registered`; fremde ID → `not_found` | je Befehl Zwei-Tenant; Ereignisse personenfrei; nach `revokeDevice`/`deactivateUser` ist Sitzung/Anmeldung sofort ungültig; doppelt → `changed:false` |
| B4 | Routen: `POST /invitations` (Betreiber-Schlüssel **oder** owner-Sitzung), `POST /invitations/redeem` (öffentlich, Token im Body `{token, pin, device_label?}`), owner-Routen `POST /users`, `POST /users/:id/pin`, `POST /users/:id/deactivate`, `POST /devices/:id/revoke`; Body-Schemas als `.omit().strict()`-Projektionen; ggf. in zwei PRs (B4a Einladung, B4b Verwaltung) | Q40 je Route, Zwei-Tenant je Route, `annahme` → 403, Einmal-/Ablauf über die Route, `/invitations` ohne Schlüssel/owner → 401, `/redeem` ohne Sitzung erreichbar, Token nie in Antwort außer bei create |
| B5 | Bootstrap-Reduktion: `POST /devices` nur noch hinter owner-Sitzung; Betreiber-Schlüssel sichert allein `POST /invitations`; `.env.example` unverändert (Namen existieren) | Geräteregistrierung per owner-Sitzung grün, ohne Sitzung 401, Schlüssel öffnet `/devices` nicht mehr |
| B6 | `pnpm demo:ap027` (`apps/api/demo/ap027.ts`): Einladung → Link → einlösen → zweites Einlösen abgelehnt → abgelaufen abgelehnt → Inhaber meldet sich an → Mitarbeiter mit PIN → Tablet registrieren → Mitarbeiter meldet sich an → Tablet widerrufen → Anmeldung scheitert; Schluss-Verify | Demo Exit 0; typecheck/test/test:db/depcruise grün |

**Risiken:** der E-Mail-Link trägt ein Geheimnis in der URL (wie ein Passwort-Reset-Link) — Gegenmittel: einmalig, kurzlebig, nur Hash, Einlösen per POST-Body, Logger aus; `POST /invitations/redeem` ist ein weiterer öffentlicher Endpunkt ohne Rate-Limit (Q52); der Betreiber-Schlüssel wird mächtiger (legt Inhaber-Nutzer an) — gleiche Härtung wie ADR 0025; ein Inhaber könnte sich selbst deaktivieren (Guard „letzten aktiven owner nicht deaktivieren" erwägen).

**Nicht in dieser Scheibe:** Betreiber-Zentrale und `POST /tenants` (Tenant bleibt Seed), echter Mail-Dienst (nur Adapter-Port), Oberfläche, Fahrer, Passwort-Login, Selbstregistrierung, Löschen von Nutzern, Rate-Limit (Q52), FK `staff_shifts → users/devices` (eigene Migration mit Fixture-Umbau der AP-024-Seeds — nicht in 0009 bündeln).

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner` + `architect` parallel, ADR 0026), **Sirat hat freigegeben** am 2026-10-13 — alle fünf Empfehlungen angenommen
- [x] 2 · Testen zuerst — B1–B3: 10 DB-Testdateien + 1 Unit (`tdd-guide`), von Jarvis nachgeprüft 2026-10-13: db 48 rot / 568 grün, unit 542 grün — Gründe: Tabelle `invitations` fehlt (17×), Befehle/Resolver `not implemented` (54×). Entscheidungen des Testschreibers angenommen: `redeemInvitation` gibt das Geräte-Token einmal im Klartext zurück (sonst könnte das Handy nie authentifizieren; keine Sitzung), alle B3-Befehle tragen `actor`/`role_of_caller`, `created_by` nullable. B4/B5: 7 Testdateien (`tdd-guide`), von Jarvis nachgeprüft 2026-10-13: 34 rot, alle „404 statt erwartetem Code" bzw. Schlüssel-Weg auf `/devices`; 626 db + 542 unit grün
- [x] 3 · Bauen — B1–B3 (Migration `0009_tiresome_wildside`, `invitations`, `createInvitation`/`redeemInvitation`/`createStaffUser`/`setStaffPin`/`deactivateUser`/`revokeDevice`, `insertDevice`-Hilfe, Resolver) und B4–B5 (`routes/invitations.ts`, `routes/staff-admin.ts`, `operator-key.ts`, Null-`MailProvider`, `routes/devices.ts` entfernt — Schlüssel-Weg geschlossen; zwei AP-026-Tests mit Begründung umformuliert, ADR 0026 T6) umgesetzt; von Jarvis nachgeprüft 2026-10-13: typecheck 0, depcruise 0 (354 Module), unit 542/542, db 660/660. Kern-Nachbesserung aus B4: `createInvitation` liefert bei unbekannter `userId` `not_found` statt `invalid_input`. Offen: `demo:ap026` nutzt noch den Schlüssel-Weg → in B6 umstellen
- [x] 4 · Prüfen — Runde 1 (2026-10-13, sechs Reviewer ohne Vorwissen): **0 Blocker**; Mandantentrennung und RLS-Lookup-Modus bestätigt. Fachlicher Fund (3 Reviewer unabhängig): Inhaber konnte weitere Inhaber anlegen und deren Code setzen → **Entscheidung Sirat 2026-10-13: genau ein Inhaber je Restaurant** (DB-Unique, Personal nur `annahme`, Inhaber-Code nur per Betreiber-`owner_reset`, Inhaber nie deaktivierbar — löst zugleich den Deadlock-Befund). Weitere Sollte in Nachbesserung: Tiebreaker „jüngste Einladung" bei gleichem Zeitstempel, Versand vom 201 entkoppelt (`delivery`), leerer Betreiber-Header, Härtungstests am Betreiber-Pfad, Zwei-Tenant-Test Betreiber-Pfad, Fault-Injection beim Einlösen. **Folgen:** Q10 (Einladungen, Inhaber-E-Mail), Anwalt (Information des Inhabers Art. 13/14), Inhaberwechsel als Betreiber-Vorgang. Runde 2 (`code-reviewer`, `security-reviewer`, `silent-failure-hunter` frisch): **0 Blocker**; Code 0 Sollte; Sicherheit 1 Sollte (Inhaber-Sitzung konnte sich selbst eine `owner_reset`-Einladung ausstellen → Pfad entfernt, nur noch Betreiber-Schlüssel, gemäß ADR 0026 N1), stille Fehler 2 Sollte (Mail-Adapter ohne Zeitlimit → Frist; 23505-Rennen zweier Erst-Einladungen → `owner_exists`); dazu PIN-Regel 4–6 Ziffern beim Setzen (ADR 0025 P3) und Rollback-Test `createInvitation`. Runde 3 (`security-reviewer`, geänderte Route): **0 Blocker, 0 Sollte** — Selbstreset über Sitzung unmöglich, SAVEPOINT-Fang eng, Zeitlimit sauber, PIN-Regel ohne Login-Oracle. Blocker: keine
- [x] 5 · Verifizieren — `/verify` 2026-10-13 (von Jarvis ausgeführt): typecheck 0 · Prettier sauber · depcruise 0 (358 Module) · `drizzle-kit check` ohne Drift · `pnpm audit --prod` 0 · keine Geheimnisse im Diff · unit 547/547 · db 697/697 · Abdeckung der neuen Dateien im db-Lauf 93,9 % Zeilen (`invitations.ts` 100 %; `app.ts` 67 % — 500er-Pfad bewusst ungetestet, Q52) · Pflichtbereiche: Zwei-Tenant je Route und Befehl (inkl. Betreiber-Pfad), Event-Log (7 neue Ereignisarten personenfrei), Idempotenz (deactivate/revoke `changed:false`), Nebenläufigkeit (Einlösen, Erst-Einladung), Fault-Injection (Rollback) — abgedeckt; Preise/Zustandsmaschine/Webhooks nicht berührt · Demos `ap026`/`ap027` Exit 0 · Sicherheit: drei Runden, zuletzt 0/0. **Benannte Abweichungen für Sirat:** (a) kein Rate-Limit auf `/invitations/redeem` (wie AP-026, Q52; Schutz: 256-Bit-Einmal-Token, 7 Tage); (b) Fehler-Sichtbarkeit weiter ohne Sentry (Q52)
- [x] 6 · Vorführen und Sichern — **Sirat hat die Vorführung bestätigt am 2026-10-14**, Commit angesagt. Vor dem Commit frisch geprüft 2026-10-14: typecheck 0 · depcruise 0 · Prettier sauber · unit 547/547 · db 697/697. Dabei Zeitbombe gefunden und behoben: `seedSignedInSession` legte Sitzungen fest auf 2026-10-13 10:00 an, `buildApp()` ohne `deps` prüft mit der echten Uhr → ab 24 h danach 56 Tests rot; Standard ist jetzt die echte Uhr (`apps/api/test/helpers/auth-fixture.ts`). Commit `df3d0bf`. `code-erklaerer`: `docs/code-uebersicht.md` auf AP-027 nachgezogen; ADR 0026 Nachtrag Routenpfade (`/users` statt `/staff`); Übergabe in der Sitzungs-Übergabe vom 2026-10-14

## Braucht von Sirat

- Entscheidungen (angefragt und **beantwortet 2026-10-13**): siehe Plan — Versand manuell im Piloten, 7 Tage Gültigkeit, keine Auto-Anmeldung beim Einlösen, Betreiber-Schlüssel nur noch für die erste Einladung, Tenant-Anlage bleibt Seed.

## Ergebnis

Wird beim Abschluss ausgefüllt.
