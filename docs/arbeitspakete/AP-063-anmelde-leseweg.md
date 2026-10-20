# AP-063 · Anmelde-Leseweg: Personen je Gerät, „wer ist angemeldet“

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-20 · **Zuletzt geändert:** 2026-10-20
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-19 (Epic AP-060, je Scheibe nach Planfreigabe); Bau erst nach Freigabe des Plans
- **Phase:** fertig
- **Rang:** 2.4 — Notwendigkeit: ohne Personenliste und Sitzungs-Leseweg kann die Anmelde-Oberfläche (AP-064) nichts anzeigen
- **Epic:** AP-060
- **In Arbeit seit:** 2026-10-20 · **Fertig am:** 2026-10-20

## Ziel

> Als Aushilfe an der Annahme will ich auf dem Tablet sehen, wer an diesem Gerät arbeiten darf, und nach einem Neuladen noch angemeldet sein, damit ich mich mit einem Tipp und meiner PIN anmelde und die App weiß, wer gerade arbeitet.

Der Server bekommt die Lesewege, die die Anmelde-Seite braucht: die aktiven Personen des Restaurants für ein registriertes Gerät und „wer ist angemeldet“ für die laufende Sitzung, samt Restaurantname, Geschäftstag und Serverzeit für den Kopf. Noch ohne Oberfläche; die folgt mit AP-064.

**Vorführung:** `pnpm demo` zeigt: Ein registriertes Gerät bekommt nur die Personen des eigenen Restaurants; ein unbekanntes oder widerrufenes Gerät wird abgewiesen; nach der Anmeldung liefert die Sitzung Name, Rolle und „angemeldet seit“, nach dem Abmelden nicht mehr.

## Einordnung

- **Berührt:** [FEST] Regel 6 (Mandantentrennung doppelt), Regel 8 (keine Personendaten in Logs und URLs) · ADR 0025 (Anmeldung, Sitzungs-Cookie, Gerät) · ADR 0033 (Annahme arbeitet ohne Schicht) · ADR 0035 (`/api`, Logger) · `rules/security.md` (Rate-Limit auf öffentlichen Endpunkten, Tokens nie loggen) · Q11
- **Business Brain:** —
- **Lücken aus AP-060:** L10 (Gerätebezug nach der Anmeldung), L23 (Personenliste vor der Anmeldung), L24 (Sitzung nach Neuladen), L36 (Kopf: Restaurantname, Geschäftstag, Serverzeit), N1-01 (drei Ausgänge der Personenliste), N1-02 (Rate-Limit auf Login und Personenliste), N1-03 (Anmeldung ohne Schicht, ADR 0033), N2-02 (angemeldete Person im Kopf)
- **Nicht Teil dieses Pakets:** Anmelde-Oberfläche (AP-064); Entscheidung, ob die Sitzung das Schließen des Browsers überlebt (spätestens AP-064); Inhaber-Anmeldung per E-Mail-Link; Bestell-Lesewege (AP-065)

## Abnahmekriterien

- [x] Ein registriertes, aktives Gerät bekommt die aktiven Personen seines Restaurants (Anzeigename, Rolle), nie die eines anderen; die Antwort unterscheidet „Liste“, „keine aktive Person“ und „Gerät nicht eingerichtet oder widerrufen“ (N1-01). Zwei-Tenant-Test.
- [x] Eine angemeldete Sitzung liefert Person (Name, Rolle), „angemeldet seit“, Restaurantname, Geschäftstag und Serverzeit; ohne oder mit abgelaufener Sitzung eine einheitliche Ablehnung ohne Details. Zwei-Tenant-Test.
- [x] Die Anmeldung öffnet keine Schicht mehr, im Einklang mit ADR 0033 (N1-03); bestehende Tests ziehen nach, wenn sich die Anforderung ändert.
- [x] Login und Personenliste sind gegen Missbrauch gedrosselt (N1-02); Weg nach Plan (neue Abhängigkeit nur mit Sirats Freigabe).
- [x] Geräte-Token, Sitzungs-Token und Personendaten erscheinen nie in Logs, URLs oder Fehlermeldungen — mit Test belegt.
- [x] `pnpm check` und `pnpm test:e2e` grün; `pnpm demo` zeigt die Vorführung.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan; Gerätebezug nach der Anmeldung (L10), Rate-Limit-Weg, Schicht bei der Anmeldung |
| 2 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Tests |
| 3 | `tenant-isolation-guard`, `security-reviewer` | Mandantentrennung, Tokens, Rate-Limit |
| 4 | `compliance-guard` | keine Personendaten in Logs |
| 5 | `code-reviewer`, `type-design-analyzer` | Prüfung ohne Vorwissen, neue Schemas |

## Schritte

1. Plan mit `planner` und `architect`, Sirats Freigabe.
2. Tests zuerst, dann bauen im TDD-Ablauf.
3. `/review`, `/verify`, Vorführung mit `pnpm demo`, `/handoff`.

## Plan (Phase 1, 2026-10-20)

Erstellt von `planner`, geprüft von `architect` ([ADR 0036](../decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md), angenommen 2026-10-20). Kein Konflikt mit [FEST]; berührt [STACK] ADR 0025 Punkt 5 und Nachtrag 8a sowie den Nachtrag von ADR 0033.

| Schritt | Inhalt | Tests (zuerst rot) |
|---|---|---|
| S1 | Anmeldung ohne Schicht: `beginShift` aus `signIn`, `shift_id` aus Ergebnis, Ereignis und Login-Antwort; ungenutzte Importe und `deps` mit entfernen (ADR 0036 D1) | Kern-Anmeldetest, `auth-login.db.test.ts`, Schema-Test — Anforderung geändert |
| S2 | `POST /api/auth/people`, Body `{ device_token }`: Gerät tenant-übergreifend auflösen, dann `withTenant`; 200 Liste · 200 leer · 401 generisch; Kern-Leser `listPeopleForDevice`; Schemas in `packages/schemas/src/http/session-reads.ts` | `auth-people.db.test.ts` (Zwei-Tenant, leer, unbekannt, widerrufen, Drucker, Fremdfeld), Zwei-Tenant-Test des Lesers |
| S3 | `GET /api/session`: Person, `signed_in_at` aus `auth_sessions.created_at`, Restaurantname, Zeitzone, Geschäftstag (vorhandene Kern-Funktion), Serverzeit; 401 einheitlich | `session-info.db.test.ts` (Zwei-Tenant, ohne Cookie, abgelaufen, Gerät widerrufen, Person deaktiviert) |
| S4 | Eigene Drossel im Prozess auf Login und Personenliste, Schlüssel = Hash des Geräte-Tokens (keine IP), begrenzter Schlüsselraum mit Verdrängung, globaler Deckel, Uhr hereingereicht, 429 (ADR 0036 D2) | Drossel-Einheitstest mit Uhr, API-Test 429, Flut mit Zufalls-Tokens bleibt im Speicherdeckel |
| S5 | Logs und Fehler ohne Token und Personendaten | `logger-no-pii.db.test.ts` erweitert |
| S6 | `pnpm demo`: Personenliste, fremdes und widerrufenes Gerät, Sitzung vor und nach dem Abmelden; Schritte 9 und 14 ohne `shift_id` | `pnpm demo` |

Wächter in Phase 4: `tenant-isolation-guard`, `security-reviewer`, `database-reviewer`, `compliance-guard`, `type-design-analyzer`, `silent-failure-hunter`, `code-reviewer`.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, geprüft von `architect`), **Sirat hat freigegeben** am 2026-10-20 mit ADR 0036 und allen Empfehlungen (Routennamen, Geräte-Cookie später)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot (2026-10-20, `tdd-guide`, von Jarvis nachgeprüft): 32 rot · 19 grün in den betroffenen Dateien — neu `auth-people.db.test.ts` 9, `session-info.db.test.ts` 7, `list-people-for-device.db.test.ts` 7, `throttle.test.ts`, `throttle.db.test.ts` 2, `schemas/test/sign-in.test.ts` 2, `logger-no-pii.db.test.ts` 1 neuer Fall; angepasst wegen ADR 0036 D1 (Anforderung geändert): `sign-in.db.test.ts` 3, `auth-login.db.test.ts` 1
- [x] 3 · Bauen — Tests grün (2026-10-20, von Jarvis nachgeprüft): `pnpm check` grün (727 Unit, 909 DB + 11 übersprungen, Prozess-Spuren 0), `pnpm test:e2e` 2/2, `pnpm demo` „Alle Schritte wie erwartet“; keine neue Abhängigkeit. Zusätzlich angepasst (Schnittstelle geändert): `seed.db.test.ts` (Login ohne `shift_id`), `resolve-session.db.test.ts` (`signed_in_at` additiv)
- [x] 4 · Prüfen — `/review` (2026-10-20) ohne Vorwissen durch `code-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `database-reviewer`, `compliance-guard`, `silent-failure-hunter`, `type-design-analyzer`: **Blocker keine.** Wichtig: globaler Drossel-Deckel trifft alle Restaurants ohne Signal im Log; Q10 nachziehen (Phase 6). Auf Sirats Ansage nachgebessert (Test zuerst): Warnung im Log beim globalen Deckel, Geschäftstag streng (`z.iso.date()`), Abmelden erst Sitzung beenden dann Cookie löschen, `return reply` in der Drossel, kein `?? ''` beim PIN-Hash; Abmelden löscht das Cookie bei ok und nicht-ok weiter, nur ein Wurf lässt es stehen (Wurf-Fall ohne DB-Mock nicht testbar). Als Hinweis stehen gelassen: Antwort-Schemas serverseitig nicht geparst, Zeitzone/Anzeigename ohne Grenze, Drucker nur implizit unbekannt, kein Index `users(tenant_id, active)`, Namen der Mitarbeiter für Geräte-Token-Inhaber (Q10/A5)
- [x] 5 · Verifizieren — 2026-10-20: `pnpm check` grün (730 Unit, 913 DB + 11 übersprungen, Prozess-Spuren 0, depcruise 453 Module 0), `pnpm test:e2e` 2/2, `pnpm demo` „Alle Schritte wie erwartet“, `pnpm audit --prod` ohne Befund; Abdeckung unit 44 % Zeilen, `throttle.ts` 100 % Zeilen, Lesewege und Anmeldung über DB-Tests (zählen nicht in die Unit-Abdeckung); Pflichtbereiche: Zwei-Tenant-Tests für beide Routen und den Kern-Leser, Ereignis `staff.signed_in` ohne `shift_id` getestet; `security-reviewer` auf die Nachbesserungen: grün, keine Blocker
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-10-20 (`pnpm demo` Schritte 9, 14, 17: Personenliste nur des eigenen Restaurants, unbekanntes und widerrufenes Gerät 401, Login ohne `shift_id`, `GET /api/session` vor und nach dem Abmelden, Tagesabschluss ohne Schicht); Doku über `doc-updater` und `code-erklaerer`

## Braucht von Sirat

- ~~Freigabe des Plans~~ — **freigegeben von Sirat am 2026-10-20** (ADR 0036 D1 und D2, `POST /api/auth/people`, `GET /api/session`, Geräte-Cookie auf später).

## Ergebnis

Server-Lesewege für die Anmelde-Seite: `POST /api/auth/people` (Personen des eigenen Restaurants für ein registriertes Gerät, 200 Liste · 200 leer · 401) und `GET /api/session` (Person, angemeldet seit, Restaurant, Zeitzone, Geschäftstag, Serverzeit). Die Anmeldung öffnet keine Schicht mehr; eigene Drossel im Prozess auf Login und Personenliste mit Speicherdeckel und Warnung beim globalen Deckel ([ADR 0036](../decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md)). Neu: `packages/schemas/src/http/session-reads.ts`, `packages/core/src/session-reads.ts`, `apps/api/src/throttle.ts`, `apps/api/src/routes/session.ts`. Geschäftstag-Schema jetzt streng (`z.iso.date()`), Abmelden beendet erst die Sitzung.

Offen als Hinweis: Antwort-Schemas serverseitig nicht geparst, Zeitzone und Anzeigename ohne Längengrenze, Drucker nur implizit unbekannt, kein Index `users(tenant_id, active)`, Wurf-Fall beim Abmelden ungetestet, Namen der Mitarbeiter für Geräte-Token-Inhaber (Q10/A5). Drossel prozesslokal: vor Mehr-Instanz- oder Internet-Betrieb neu bewerten (ADR 0036). Folge-Scheibe: AP-064 (Anmelden, Oberfläche).
