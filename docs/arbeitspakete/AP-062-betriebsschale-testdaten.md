# AP-062 · Betriebsschale: Server, HTTPS fürs Tablet, Testdaten, Ende-zu-Ende-Tests

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-19 · **Zuletzt geändert:** 2026-10-19
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-19 (Epic AP-060); Bau erst nach Freigabe des Plans
- **Phase:** —
- **Rang:** 2.3 — Risiko: ohne HTTPS setzt das Tablet kein Sitzungs-Cookie und keinen Service Worker; jede Tablet-Vorführung ab Scheibe 4 hängt daran
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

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

- [ ] Ein Server-Einstieg lauscht auf einem Port, prüft die Umgebungsvariablen beim Start mit Zod und liefert die gebaute App same-origin aus; CORS bleibt eng (leere Liste).
- [ ] Der Logger ist eingeschaltet und schreibt keine Personendaten, keine Tokens und keine URLs mit Kennungen — mit Test belegt.
- [ ] Content-Security-Policy ist gesetzt und erlaubt nur eigene Quellen.
- [ ] Das Tablet öffnet die HTTPS-Adresse im lokalen Netz; das Sitzungs-Cookie kann gesetzt werden und der Service Worker registriert sich.
- [ ] Das Testdaten-Kommando legt wiederholbar ein Restaurant mit Karte (Nummern, Größen, Extras), Liefergebiet mit Straßen, Öffnungszeiten, Personen mit PIN, einem Gerät und Bestellungen auf dem **heutigen** Geschäftstag an; alle Daten erfunden und erkennbar unecht (Rufnummern `+49 30 23125 xxx`). Das Geräte-Token wird einmal zum Hinterlegen am Tablet ausgegeben und nie geloggt.
- [ ] Playwright mit axe läuft gegen den echten Server mit Testdaten: erster Ende-zu-Ende-Test grün, axe ohne Verstöße; die Einordnung in `pnpm check` ist festgelegt.
- [ ] `pnpm check` grün.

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

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch code-reviewer, security-reviewer, compliance-guard (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Angefragt 2026-10-19:

- ~~Freigabe der neuen Abhängigkeiten~~ — **freigegeben von Sirat am 2026-10-19:** `@fastify/static`, `@playwright/test`, `@axe-core/playwright` (lädt einmalig Browser für die Tests herunter).
- ~~HTTPS fürs Tablet~~ — **entschieden von Sirat am 2026-10-19: `mkcert`.** Abgewogen war: `mkcert` auf dem Entwicklungsrechner und dessen Zertifikat einmal am Tablet als vertrauenswürdig installieren (Empfehlung, kein Dienst im Internet) oder Reverse-Proxy mit echter Domain.
- Welches Tablet für die Vorführung (Q53) und ob es im selben WLAN wie der Entwicklungsrechner ist.
- Soll die Anmeldung das Schließen des Browsers überleben (dauerhaftes Cookie, höchstens 24 h)? Empfehlung: ja; Entscheidung spätestens mit Scheibe 4.

## Ergebnis

Wird beim Abschluss ausgefüllt.
