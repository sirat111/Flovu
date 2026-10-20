# AP-062 · Betriebsschale: Server, HTTPS fürs Tablet, Testdaten, Ende-zu-Ende-Tests

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-19 · **Zuletzt geändert:** 2026-10-20
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-19 (Epic AP-060); Bau erst nach Freigabe des Plans
- **Phase:** fertig
- **Rang:** 2.3 — Risiko: ohne HTTPS setzt das Tablet kein Sitzungs-Cookie und keinen Service Worker; jede Tablet-Vorführung ab Scheibe 4 hängt daran
- **Epic:** AP-060
- **In Arbeit seit:** 2026-10-19 · **Fertig am:** 2026-10-20

## Ziel

> Als Sirat will ich die App am Tablet über eine HTTPS-Adresse vom echten Server öffnen und mit erfundenen Testdaten arbeiten, damit jede weitere Scheibe am Gerät vorführbar ist.

Heute gibt es keinen laufenden Server: `buildApp()` baut nur die Fastify-Instanz, betrieben wird sie über `app.inject()` in Tests und in `pnpm demo`. Danach startet ein echter Server, der die App selbst ausliefert (same-origin, ADR 0025), über HTTPS im lokalen Netz erreichbar ist und nichts Personenbezogenes loggt. Ein Testdaten-Kommando legt ein vorführbares Restaurant an, und Ende-zu-Ende-Tests laufen im echten Browser gegen diesen Server.

**Vorführung:** Sirat öffnet am Tablet die HTTPS-Adresse im lokalen Netz und sieht die fluvo-Shell, ausgeliefert vom echten Server. Das Testdaten-Kommando zeigt, was angelegt wurde (Restaurant, Karte, Liefergebiet, Personen, Gerät, Bestellungen des heutigen Geschäftstags).

## Einordnung

- **Berührt:** [STACK] Fastify als dauerhafter Server (Briefing §4) · ADR 0025 (Cookie `Secure`, `SameSite=Strict`, nur same-origin; Geräte-Token nie geloggt) · ADR 0028 (`pnpm check`) · [FEST] Regel 8 (Logger ohne Personendaten) · Q32, Q52 nur abgegrenzt
- **Business Brain:** —
- **Aus AP-061 übernommen (2026-10-19):** Content-Security-Policy nur mit eigenen Quellen (die App hat kein Inline-Skript); klären, wie sich die App auf dauerhaft laufenden Tablets aktualisiert (der Service Worker übernimmt eine neue Fassung erst, wenn alle Fenster geschlossen sind); Service-Worker-Verhalten im Ende-zu-Ende-Test prüfen.
- **Nicht Teil dieses Pakets:** Anmelden, Übersicht, Live (spätere Scheiben); Inhaber-Oberfläche für Geräte; Härtung vor dem Betrieb im Internet (Rate-Limit, TLS zur Datenbank, Fehler-Sichtbarkeit); Offline-Teil nach ADR 0013

## Abnahmekriterien

- [x] Ein Server-Einstieg lauscht auf einem Port, prüft die Umgebungsvariablen beim Start mit Zod und liefert die gebaute App same-origin aus; CORS bleibt eng (leere Liste).
- [x] Der Logger ist eingeschaltet und schreibt keine Personendaten, keine Tokens und keine URLs mit Kennungen — mit Test belegt.
- [x] Content-Security-Policy ist gesetzt und erlaubt nur eigene Quellen.
- [x] *(abgenommen am Entwicklungsrechner über die WLAN-Adresse, zweites Gerät zurückgestellt — siehe Ergebnis)* Das Tablet öffnet die HTTPS-Adresse im lokalen Netz; das Sitzungs-Cookie kann gesetzt werden und der Service Worker registriert sich.
- [x] Das Testdaten-Kommando legt wiederholbar ein Restaurant mit Karte (Nummern, Größen, Extras), Liefergebiet mit Straßen, Öffnungszeiten, Personen mit PIN, einem Gerät und Bestellungen auf dem **heutigen** Geschäftstag an; alle Daten erfunden und erkennbar unecht (Rufnummern `+49 30 23125 xxx`). Das Geräte-Token wird einmal zum Hinterlegen am Tablet ausgegeben und nie geloggt.
- [x] Playwright mit axe läuft gegen den echten Server mit Testdaten: erster Ende-zu-Ende-Test grün, axe ohne Verstöße; die Einordnung in `pnpm check` ist festgelegt.
- [x] `pnpm check` grün.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan; ADR Auslieferung, HTTPS und CSP (verschränkt mit ADR 0025) |
| 2 | `tdd-guide` | Prüfung der Umgebungsvariablen, Auslieferung und Logger zuerst |
| 3 | `security-reviewer` | CSP, same-origin, HTTPS, Logger, Geräte-Token |
| 4 | `compliance-guard` | Logger und Testdaten ohne Personendaten |
| 5 | `e2e-runner` | Playwright- und axe-Grundlage |
| 6 | `code-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Plan mit `planner` und `architect`, Sirats Freigabe.
2. Tests zuerst: Startprüfung der Umgebungsvariablen, Auslieferung der App, Logger ohne Personendaten.
3. Server-Einstieg in `apps/api`, `@fastify/static`, CSP im vorhandenen Sicherheits-Header-Plugin.
4. HTTPS-Weg nach Sirats Wahl einrichten und am Tablet prüfen.
5. Testdaten-Kommando auf Basis der vorhandenen Test-Helfer; Playwright mit axe einrichten.
6. `/review`, `/verify`, Vorführung am Tablet, `/handoff`.

## Plan (Phase 1, 2026-10-19)

Erstellt von `planner`, geprüft von `architect` (Entwurf [ADR 0035](../decisions/0035-betriebsschale-auslieferung-https-csp-logger.md)). Kein Konflikt mit [FEST].

| Schritt | Inhalt | Tests (zuerst rot) |
|---|---|---|
| S1 | Alle API-Routen unter `/api` (Registrierung mit Präfix, Handler unverändert); bestehende Tests und `pnpm demo` ziehen nach — Anforderung geändert | `api-prefix.test.ts` |
| S2 | `server-env.ts` (Zod, Fehler nur mit Feldnamen; ohne TLS nur Loopback; TLS-Dateien beide oder keine), `server.ts` (Start, DB-Umgebung prüfen, sauberes Beenden), `pnpm serve` | `server-env.test.ts` |
| S3 | Logger (pino aus Fastify): nur Methode, Routen-Muster, Status, reqId, Fehlertyp/-code — keine IP, Header, URL, Body, Meldung | `logger-no-pii.test.ts` |
| S4 | CSP im Sicherheits-Header-Plugin; Vite ohne Inline-Skript (modulepreload-Polyfill aus) | `security-headers.test.ts`, `build-output.test.ts` |
| S5 | Auslieferung der App per `@fastify/static`, SPA-Rückfall nur GET/HEAD außerhalb `/api`; fehlt `dist` → lauter Startfehler | `static-serving.test.ts` |
| S6 | HTTPS über Fastify mit mkcert-Dateien | `server-env.test.ts` |
| S7 | `pnpm seed`: setzt die lokale Entwicklungs-DB zurück, legt Restaurant, Karte, Liefergebiet, Öffnungszeiten (heute, um die echte Uhrzeit), Personen mit PIN, Gerät und Bestellungen in mehreren Zuständen an; Geräte-Token einmal auf stdout | `seed.db.test.ts` |
| S8 | Playwright + axe gegen den echten Server auf `127.0.0.1`, nur Chromium; `pnpm test:e2e` **neben** `pnpm check`, Pflicht vor „fertig“ | `e2e/shell.spec.ts` |
| S9 | ADR 0035, Betriebsanleitung `docs/betrieb-tablet-vorfuehrung.md` (mkcert, Firewall, zweites Gerät), Vermerk SW-Aktualisierung für AP-066 | — |

**Entscheidungen von Jarvis im Rahmen der Vorab-Freigabe** (umkehrbar, Sirat kann widersprechen): E2E neben statt in `pnpm check`; `pnpm seed` setzt die lokale Entwicklungs-DB zurück (wie `pnpm demo`); Service-Worker-Aktualisierung auf Dauer-Geräten nur entschieden, gebaut mit AP-066.

**Sirat selbst:** `mkcert` installieren und der Stammzertifizierungsstelle vertrauen (auch auf einem zweiten Gerät), Firewall-Freigabe des Ports im WLAN — Schritte stehen in der Betriebsanleitung.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-10-19 (vorab, zusammen mit der Code-Ansage)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot (2026-10-19, `tdd-guide`): server-env, static-dir, api-prefix, static-serving, CSP in security-headers, logger-no-pii (db), seed (db), e2e/shell.spec; 16 bestehende Routen-Tests rot durch den /api-Zug (Anforderung geändert). Ehrlich grün: Build ohne Inline-Stil (Absicherungstest).
- [x] 3 · Bauen — Tests grün (2026-10-19): `pnpm check` grün (686 Unit, 883 DB), `pnpm test:e2e` 2/2, `pnpm demo` „Alle Schritte wie erwartet“, HTTPS mit Wegwerf-Zertifikat geprüft. Nachbesserung am Test: `seed.db.test.ts` setzte die DB zurück und löste in parallel laufenden DB-Tests Deadlocks aus — Reset entfernt, jeder Lauf legt einen eigenen Tenant an (Anforderung unverändert).
- [x] 4 · Prüfen — `/review` (2026-10-19), alle ohne Vorwissen: `code-reviewer`, `security-reviewer`, `compliance-guard`, `silent-failure-hunter`. **Blocker: keine.** Umgesetzt: ADR-Widerspruch `/health` aufgelöst (Sonde ist `/api/health`), Logger behält die Programmstellen des Stacks (ohne Meldungs-Kopfzeilen, Test erst rot), Serializer wirft nie selbst, `requestIdHeader: false` ausdrücklich, Zeitlimit 10 s beim Beenden, Cast im Seed-Test entfernt. Zweite Runde `compliance-guard` auf den Logger: keine Blocker. Offen als Folge: `.env.example` (Sperrregel, Sirat), `/api/health` mit DB-Berührung, HSTS und Laufpfad vor dem Internet-Betrieb.
- [x] 5 · Verifizieren — 2026-10-19: `pnpm check` grün (Typen, Lint, Modulgrenzen, Format, 686 Unit, 883 DB), `pnpm test:e2e` 2/2 (Shell vom echten Server, CSP ohne Verstoß, keine Konsolenfehler, Service Worker, axe ohne Verstöße), `pnpm demo` „Alle Schritte wie erwartet“, `pnpm audit --prod` ohne Befund, HTTPS mit Wegwerf-Zertifikat geprüft (200 über HTTPS, Klartext abgewiesen, LAN-Host ohne TLS beim Start abgelehnt).
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-10-20: Chrome am Entwicklungsrechner öffnet `https://<WLAN-Adresse>:8443` ohne Zertifikatswarnung (mkcert), zeigt die Hülle vom echten Server, „App installieren“ erscheint (Service Worker aktiv); `pnpm seed` legt das Vorführ-Restaurant an. Zweites Gerät auf Sirats Ansage zurückgestellt (siehe Ergebnis). Über PR #7 auf `main`.

## Braucht von Sirat

Angefragt 2026-10-19:

- ~~Freigabe der neuen Abhängigkeiten~~ — **freigegeben von Sirat am 2026-10-19:** `@fastify/static`, `@playwright/test`, `@axe-core/playwright` (lädt einmalig Browser für die Tests herunter).
- ~~HTTPS fürs Tablet~~ — **entschieden von Sirat am 2026-10-19: `mkcert`.** Abgewogen war: `mkcert` auf dem Entwicklungsrechner und dessen Zertifikat einmal am Tablet als vertrauenswürdig installieren (Empfehlung, kein Dienst im Internet) oder Reverse-Proxy mit echter Domain.
- ~~Welches Tablet für die Vorführung (Q53) und ob es im selben WLAN wie der Entwicklungsrechner ist~~ — **Sirat 2026-10-19:** zunächst ein Touch-Laptop in derselben Größe; das Tablet folgt. Der Plan ist von Sirat vorab freigegeben (2026-10-19: „plan den AP 062 und anschließend hast du schon jetzt die Freigabe für den Code“).
- Soll die Anmeldung das Schließen des Browsers überleben (dauerhaftes Cookie, höchstens 24 h)? Empfehlung: ja; Entscheidung spätestens mit Scheibe 4.

## Ergebnis

Server-Einstieg mit Zod-geprüfter Umgebung, Auslieferung der App same-origin unter `/api`-Trennung, strenge CSP, Logger ohne Personendaten, HTTPS mit mkcert, `pnpm seed` und Ende-zu-Ende-Tests mit axe ([ADR 0035](../decisions/0035-betriebsschale-auslieferung-https-csp-logger.md), Anleitung [betrieb-tablet-vorfuehrung.md](../betrieb-tablet-vorfuehrung.md)). Über PR #7 auf `main` (Merge-Commit `e68e0e7`, CI grün).

**Abweichung, von Sirat akzeptiert am 2026-10-20:** Abgenommen am Entwicklungsrechner selbst über die WLAN-Adresse. Auf einem zweiten Gerät (iPhone, Safari) blieb die Seite schwarz. Wahrscheinliche Ursache: Beide Geräte waren im Gast-WLAN der FRITZ!Box (`192.168.179.x`), das die Geräte gegeneinander abschottet; nicht belegt, weil der Server absichtlich keine Geräteadressen loggt. Nachzuholen vor der ersten Vorführung am Tablet: beide Geräte ins normale WLAN, Zertifikat für die neue Adresse neu erzeugen, Probe mit `/api/health`; bleibt Safari danach schwarz, ist es ein Fehler der Hülle in WebKit. Das Sitzungs-Cookie ist erst mit der Anmeldung (Scheibe 4) prüfbar.
