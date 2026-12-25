# 0035 · Betriebsschale: Auslieferung, HTTPS fürs Tablet, CSP, Logger, Testdaten und Ende-zu-Ende-Tests

- **Status:** vorgeschlagen
- **Datum:** 2026-10-19
- **Stufe:** [STACK] — Ergänzung zu ADR [0017](0017-werkzeug-grundlagen-monorepo.md) (Werkzeug-Grundlagen), [0025](0025-http-grenze-sitzung-geraet-pin.md) (HTTP-Grenze, Cookie same-origin), [0028](0028-qualitaetswerkzeuge-lint-check-ci.md) (`pnpm check`) und [0034](0034-werkzeugkette-web-staff-importregel-oberflaechen.md) (web-staff, CSP vorbereitet). Keine Stack-Änderung: setzt den Tech-Stack Briefing §4 (Fastify als dauerhaft laufender Server) für den ersten echten Server-Betrieb am Tablet um. **Keine [FEST]-Entscheidung wird neu verhandelt.**
- **Entschieden von:** — (vorgeschlagen; wartet auf Sirat). Rahmen von Sirat 2026-10-19: Code für AP-062 angesagt; neue Abhängigkeiten `@fastify/static`, `@playwright/test`, `@axe-core/playwright` freigegeben; HTTPS-Weg `mkcert` entschieden; Cookie-Dauer bleibt offen bis AP-064.

## Anlass

AP-062 (`docs/arbeitspakete/AP-062-betriebsschale-testdaten.md`) baut die erste **laufende** Betriebsschale: Heute baut `buildApp()` nur die Fastify-Instanz, betrieben wird sie über `app.inject()` in Tests. Für die Tablet-Vorführung ab Scheibe 4 braucht es einen echten Server, der die Annahme-App **selbst** ausliefert (same-origin, ADR 0025), über **HTTPS im lokalen Netz** erreichbar ist (sonst setzt der Browser kein `Secure`-Sitzungs-Cookie und registriert keinen Service Worker), **nichts Personenbezogenes loggt** (Regel 8) und eine **strenge Content-Security-Policy** setzt (von ADR 0034 durch `injectRegister: false` vorbereitet). Dazu ein wiederholbares Testdaten-Kommando und eine erste Ende-zu-Ende-Prüfung im echten Browser. Die hier getroffenen Entscheidungen binden den Betrieb jeder weiteren Scheibe und werden deshalb als ADR festgehalten.

## Entscheidung

### 1. Alle API-Routen unter `/api` (D1)

Die bestehenden und künftigen API-Routen liegen unter dem Präfix `/api`. Das trennt API-Verkehr sauber von der statischen App-Auslieferung (Punkt 2) und passt zu dem von ADR 0034 bereits gesetzten `navigateFallbackDenylist: [/^\/api\//]` des Service Workers (`apps/web-staff/src/pwa/pwa-config.ts`). Auch die Betriebssonde liegt dort: **`/api/health`** (Jarvis 2026-10-19, nach Review; einheitlich, und ein Tippfehler im API-Pfad endet nie im SPA-Rückfall). Hinweis für späteres Monitoring: `/health` ohne Präfix liefert bei ausgelieferter App die App-Hülle (200) — Sonden zeigen deshalb auf `/api/health`.

### 2. App-Auslieferung same-origin per `@fastify/static`, SPA-Rückfall nur GET/HEAD außerhalb `/api` (D2)

Der Fastify-Server liefert die gebaute Annahme-App (`apps/web-staff/dist`) **same-origin** über `@fastify/static` aus. Navigationsanfragen, die keine Datei treffen, erhalten den SPA-Rückfall auf `index.html` — aber **nur für GET/HEAD und nur außerhalb von `/api`** (dort gilt der 404-Handler aus `apps/api/src/app.ts`). Das spiegelt exakt das SW-Verhalten (Denylist `/api/*`) und hält die Grenze: `/api` ist nie ein App-Dokument, die App ist nie eine API-Antwort. Same-origin ist die von ADR 0025 vorausgesetzte Grundlage (Cookie `SameSite=Strict`, kein CORS für die Staff-PWA) — ein eigener Hosting-Origin für die PWA würde CORS und ein laxeres `SameSite` erzwingen und ist damit ausgeschlossen.

### 3. HTTPS über Fastifys eingebaute `https`-Option mit mkcert; ohne TLS nur Loopback (D3)

Für das Tablet im lokalen Netz terminiert **Fastify selbst** TLS über die eingebaute `https`-Option (Node-TLS, **keine neue Abhängigkeit**) mit den von `mkcert` erzeugten Zertifikatsdateien (Sirat 2026-10-19). Das mkcert-Wurzelzertifikat wird einmal am Tablet als vertrauenswürdig hinterlegt. **Ohne TLS lauscht der Server ausschließlich auf Loopback (`127.0.0.1`)** und verweigert den Klartext-Betrieb auf einer nicht-Loopback-Schnittstelle — Klartext-HTTP verlässt so nie den Rechner. Dieser Weg ist die **lokale Tablet-/Entwicklungsspur**; die Produktions-TLS-Terminierung im Internet bleibt der in Briefing §4 vorgesehene Reverse-Proxy-/Caddy-Weg (eigene Scheibe vor dem ersten Internet-Deployment, vgl. ADR 0025 „Wann neu bewerten").

### 4. Server-Einstieg mit Zod-geprüften Umgebungsvariablen beim Start, Fehlermeldung nur Feldnamen (D4)

Ein Server-Einstieg (getrennt von `buildApp()`, damit `inject()`-Tests netzlos bleiben) prüft die Umgebungsvariablen **einmal beim Start mit Zod** (typescript.md: Validierung von Umgebungsvariablen beim Start). Fehlt oder stimmt etwas nicht, bricht der Start ab; die Fehlermeldung nennt **nur Feldnamen**, nie Werte (kein Leak von Schlüsseln/Geheimnissen, Regel 8 / security.md). Reiht sich in die vorhandenen Variablen `FLUVO_CORS_ORIGINS` und `FLUVO_OPERATOR_KEY` (ADR 0025, nur Namen in `.env.example`).

### 5. Fastifys eingebauter pino-Logger mit personenfreien Serializern (D5)

Der Logger wird eingeschaltet (heute bewusst aus, `apps/api/src/app.ts` Zeile 33) — Fastifys eingebauter **pino** mit eigenen **Serializern**, die nur noch **Methode, Routen-Muster, Status, `reqId`, Fehlertyp/-code und die Programmstellen des Stacks** (`at fn (datei:zeile)`, ohne die Kopfzeile mit der Meldung) durchlassen — so bleibt ein 500er auffindbar. **Nicht geloggt** werden: **IP-Adresse**, Header, URL mit Kennungen, Request-/Response-Body, Fehlermeldungstext. `requestIdHeader` ist ausdrücklich aus, damit kein Client-Header die `reqId` bestimmt. Begründung IP: Eine IP-Adresse ist nach DSGVO (CJEU Breyer, auch dynamische) **personenbezogen**; Regel 8 nennt Beispiele, meint aber „nur IDs" — die IP gehört damit nicht ins Log. Das Routen-**Muster** (nicht die konkrete URL) verhindert, dass IDs oder Tokens aus dem Pfad ins Log geraten.

### 6. Strenge Content-Security-Policy, `Cache-Control: no-store` bleibt (D6)

Das vorhandene Sicherheits-Header-Plugin (`apps/api/src/plugins/security-headers.ts`) setzt zusätzlich eine CSP:

```
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:;
font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self';
object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'
```

Ohne `'unsafe-inline'` — möglich, weil ADR 0034 (`injectRegister: false`, Service-Worker-Registrierung in eigener Datei, Design-System als CSS-Dateien) jedes Inline-Skript vermieden hat. `img-src 'self' data:` deckt die Manifest-/Icon-Fälle, `worker-src 'self'` den Service Worker, `connect-src 'self'` die same-origin-API-Aufrufe. Das bestehende `Cache-Control: no-store` bleibt (der SW-Precache nutzt die Cache-Storage-API, nicht den HTTP-Cache). `frame-ancestors 'none'` ergänzt das vorhandene `X-Frame-Options: DENY`.

### 7. Testdaten-Kommando außerhalb `src` mit `@fluvo/db/testing`, Geräte-Token einmal auf stdout (D7)

Ein Kommando (außerhalb von `src`, damit es nicht ins App-Bundle gerät; es darf `@fluvo/db` nutzen, weil es nicht unter der Importregel für Oberflächen-Apps steht, ADR 0034 Punkt 5) nutzt `@fluvo/db/testing`, **setzt die lokale DB zurück** und legt wiederholbar ein vorführbares Restaurant an (Karte, Liefergebiet, Öffnungszeiten, Personen mit PIN, ein Gerät, Bestellungen auf dem **heutigen** Geschäftstag). Alle Daten erfunden und erkennbar unecht (Rufnummern `+49 30 23125 xxx`, keine echten Kundendaten — testing.md). Das **Geräte-Token wird genau einmal auf stdout** ausgegeben, zum Hinterlegen am Tablet — das ist die von ADR 0025 Punkt 2 vorgesehene einmalige Klartext-Rückgabe, **kein Log**; das Token wird nie in eine Datei oder ein Log geschrieben.

### 8. Playwright + axe gegen den echten Server auf Loopback, `test:e2e` neben `pnpm check` (D8)

Playwright (nur **Chromium**) mit `@axe-core/playwright` läuft gegen den **echten Server ohne TLS auf `127.0.0.1`** (Punkt 3: Loopback erlaubt Klartext; Chromium behandelt `127.0.0.1`/`localhost` als sicheren Kontext, setzt dort also `Secure`-Cookies und registriert den SW). Erster Ende-zu-Ende-Test grün, axe ohne Verstöße. `pnpm test:e2e` ist ein **eigenes Skript neben `pnpm check`**; die Kette aus ADR 0028 bleibt unverändert. E2E ist **Pflicht vor „fertig“** (Phase 5, `/verify`) und vor jeder Vorführung. *Begründung (Jarvis 2026-10-19, nach Gegenvorschlag des `planner`):* `pnpm check` ist das schnelle Vor-Commit-Gate; E2E zieht Build, DB-Testdaten, echten Server und einen vorab installierten Browser herein. Sirat kann das jederzeit umdrehen — dann als letzter Schritt von `pnpm check`.

### 9. Service-Worker-Aktualisierung auf Dauer-Geräten: nur entschieden, gebaut mit AP-066 (D9)

Für dauerhaft laufende Tablets wird festgelegt: der SW ruft **stündlich `update()`**, das **Neuladen** einer neuen Fassung passiert **nur in einem sicheren Moment** (nicht mitten in einer Bestellannahme). Dieser Punkt ist **nur entschieden**, nicht in AP-062 gebaut — Umsetzung mit **AP-066**. Dabei ist zu prüfen, ob `registerType: 'autoUpdate'` (ADR 0034 Punkt 8, sofortige Aktivierung) mit „Neuladen nur im sicheren Moment" vereinbar bleibt oder auf einen kontrollierten Übernahme-Weg umgestellt wird.

## Prüfung gegen die zehn Regeln

| Regel | Betroffen durch | Ergebnis |
|---|---|---|
| 1 Modularer Monolith | Punkt 2 (ein Server liefert API **und** App aus), 3 (Fastify-TLS statt neuem Dienst), 8 (kein neuer Infrastruktur-Dienst) | eingehalten — eine Codebasis, ein Deployment; neue Pakete sind nur Serve-/Testwerkzeuge (von Sirat freigegeben) |
| 2 Modulgrenze | Punkt 7 (Testdaten nutzt `@fluvo/db` **in `apps/api`/Kommando**, nie in einer Oberflächen-App) | eingehalten (Importregel ADR 0034) |
| 3 Ein Eingang | nicht berührt — die Schale setzt nur Transport/Auslieferung | — |
| 4 Zustandsmaschine im Kern | nicht berührt | — |
| 5 Gehirn vs. Hände | kein LLM beteiligt | — |
| 6 Mandantentrennung doppelt | Punkt 5 (Routen-Muster statt URL mit Tenant-/IDs im Log) | eingehalten |
| 7 Event-Log unveränderlich | nicht berührt | — |
| 8 Keine Personendaten/Audio in Logs | Punkt 5 (Serializer ohne IP/Header/URL/Body/Meldung), 4 (Start-Fehler nur Feldnamen), 7 (Token einmalig auf stdout, nie geloggt) | **Kernanforderung erfüllt** |
| 9 Eine Speisekarte | nicht berührt | — |
| 10 Anbieter hinter Adaptern | TLS/Logger/Static sind Plattform-/Fastify-Bordmittel, kein externer Dienst, kein neuer Unterauftragsverarbeiter | eingehalten |

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **App same-origin per `@fastify/static` (gewählt)** | kein CORS, `SameSite=Strict` trägt (ADR 0025), ein Deployment (Regel 1) | ein weiteres (freigegebenes) Paket |
| App über eigenen Vite-/Static-Host, API getrennt | klare Trennung | zweiter Origin → CORS + laxeres `SameSite`; widerspricht ADR 0025 |
| **Fastify-eigenes HTTPS mit mkcert (gewählt)** | kein neuer Dienst, lokal am Tablet sofort nutzbar (Sirat 2026-10-19) | Zertifikat einmal am Tablet vertrauen; nicht der Produktionsweg |
| Reverse-Proxy (Caddy) auch lokal | ein Weg für lokal und Internet | mehr bewegliche Teile für die reine Tablet-Vorführung (Prüfliste 8); Produktionsweg ohnehin später |
| Klartext-HTTP auch im lokalen Netz | einfacher | kein `Secure`-Cookie, kein SW am Tablet; Mithören im WLAN — verworfen, Klartext **nur** Loopback |
| **pino mit personenfreien Serializern (gewählt)** | Betriebssicht ohne Personendaten (Regel 8), Fastify-Bordmittel | Serializer müssen bewusst eng gehalten und getestet werden |
| Standard-pino-Logger (voll) | bequem | loggt IP, URL, Header → Verstoß gegen Regel 8 |
| `test:e2e` in `pnpm check` | eine Prüfkette, E2E kann nicht vergessen werden | langsameres, spröderes Vor-Commit-Gate; Server + DB + Chromium nötig |
| **E2E als eigenes Skript, Pflicht vor „fertig“ (gewählt)** | schnelles Gate, ADR 0028 unverändert | kann vergessen werden — darum in `/verify` verankert |

## Folgen

- **`apps/api`:** neuer Server-Einstieg (Zod-Env, HTTPS/Loopback-Bindung, `@fastify/static` aus `apps/web-staff/dist`, SPA-Rückfall GET/HEAD außerhalb `/api`); Logger in `buildApp()` einschalten mit Serializern; CSP im `security-headers`-Plugin ergänzen; API-Routen unter `/api`.
- **`package.json`:** `@fastify/static` als Abhängigkeit von `apps/api`; `@playwright/test`, `@axe-core/playwright` als devDependencies im Wurzelordner; Skripte `serve`, `seed`, `test:e2e`; `check` bleibt unverändert.
- **CI (ADR 0028 Punkt 4):** muss Chromium-Browser bereitstellen und den Server mit Testdaten gegen Loopback starten; Laufzeit steigt — vgl. „Wann neu bewerten".
- **Testdaten-Kommando:** außerhalb `src`, `@fluvo/db/testing`, DB-Reset, Token einmal auf stdout.
- **`.env.example`:** etwaige neue Variablennamen (TLS-Zertifikatspfade, HTTPS-Schalter) nur als **Namen** (security.md; Deny-Regel auf `.env.*` → an Sirat melden).
- **Offen/Folge:** ~~Cookie-Dauer (AP-064)~~ **entschieden in [ADR 0037](0037-anmelde-oberflaeche-geraetetoken-cookie-dauer-csrf.md) (2026-10-20, D3):** `maxAge` an die verbleibende 24-h-Server-Frist gekoppelt; SW-Aktualisierung bauen (AP-066, D9); Produktions-TLS per Reverse-Proxy und HTTP-Rate-Limits **vor dem ersten Internet-Deployment** (ADR 0025).

## Offen für Sirat

1. **`test:e2e` neben oder in `pnpm check`?** Gewählt: daneben, Pflicht vor „fertig“ (Punkt 8). Sirat kann es in die Kette holen.
2. **Rahmung Produktions-TLS bestätigen:** mkcert + Fastify-HTTPS ist die **lokale Tablet-Spur**; die Internet-TLS-Terminierung bleibt der Reverse-Proxy-/Caddy-Weg (Briefing §4) als eigene spätere Scheibe. Nur Bestätigung dieser Einordnung nötig.

## Wann neu bewerten

- Wenn E2E im Alltag vergessen wird oder die CI kommt: `test:e2e` in `pnpm check` bzw. als eigenen CI-Job aufnehmen.
- **Vor dem ersten Internet-Deployment:** Produktions-TLS per Reverse-Proxy/Caddy samt HSTS, HTTP-Rate-Limits, TLS zur DB, `/api/health` mit DB-Berührung, Server-Laufpfad ohne Personennamen (die Programmstellen im Log enthalten Dateipfade) — eigene Scheibe (ADR 0025).
- Wenn Live-Updates per WebSocket (Briefing §4) kommen: `connect-src` muss dann `wss:` same-origin zulassen.
- Wenn die SW-Aktualisierung (AP-066) gebaut wird: `registerType: 'autoUpdate'` (ADR 0034) gegen „Neuladen nur im sicheren Moment" prüfen.
- Wenn eine zweite Oberflächen-App ebenfalls same-origin ausgeliefert werden soll (Static-Setup generisch halten).

## Nachtrag 2026-10-30 (AP-070 Teil E-b1, [ADR 0045](0045-verbindungs-und-stoerungserkennung-tablet-app.md))

- **Erledigt (gebaut, noch nicht eingecheckt):** `/api/health` berührt die Datenbank (`pingDatabase`, `select 1` ohne Tenant), mit Single-Flight, 1-s-Merker und einer Bremse je IP (120/min, ohne globalen Deckel; gebremst → gemerktes Ergebnis ≤ 15 s, sonst 503).
- **Neu auf der Liste „vor dem ersten Internet-Deployment“:**
  - `trustProxy` **eng auf die Adresse des Reverse-Proxys** setzen — sonst ist `request.ip` die Proxy-Adresse (alle Tablets teilen eine Bremse) oder über `X-Forwarded-For` fälschbar.
  - Bremsschlüssel bei **IPv6 auf das /64-Netz** kürzen, sonst umgeht ein Gerät die Bremse mit wechselnden Adressen.
  - [AP-076](../arbeitspakete/AP-076-db-verbindung-verwerfen.md): kaputte Datenbank-Verbindungen in Transaktionen verwerfen; Fehler ruhender Pool-Verbindungen ins API-Log statt nur auf stderr.

## Nachtrag 2026-11-16 ([ADR 0061](0061-betrieb-hinter-dem-tuersteher.md))

Zu D3 gilt eine Ausnahme: In der Betriebsart `proxy` (`FLUVO_TRANSPORT=proxy`, `FLUVO_TRUSTED_PROXY`) endet TLS am Türsteher (Traefik statt Caddy), der auch HSTS setzt; fluvo nimmt Klartext nur von dieser einen Adresse an, und `trustProxy` gilt nur für sie. Damit sind aus „vor dem ersten Internet-Deployment“ erledigt: TLS am Türsteher samt HSTS, Bremse am Netzrand, `trustProxy` eng und Bremsschlüssel je IPv6-/64; die Prüfung von außen gehört zu AP-156.

## Nachtrag 2026-12-25 (angenommen, Sirat, 2026-12-25)

Zur Auslieferung der Restaurant-App:

1. **Verdichtet wird beim Bau, nicht im Lauf.** Neben jeder JS-, CSS- und HTML-Datei liegen eine Brotli- und eine Gzip-Fassung (`apps/web-staff/vite.config.ts`, Bordmittel von Node); `@fastify/static` liefert sie über `preCompressed` aus. Schriften und Bilder sind schon verdichtet.
2. **Antworten der API und die Live-Meldung bleiben unverdichtet und ungepuffert** ([ADR 0076](0076-live-meldung-sse-und-signal-aus-der-datenbank.md)). Der Türsteher bekommt deshalb keine Regel zum Verdichten oder Puffern; `tools/proxy-check` hält das. Damit lässt sich auch kein Geheimnis über die verdichtete Größe einer Antwort erraten (BREACH).
3. **Eine fehlende Teil-Datei unter `/assets/` ist 404** statt der App-Hülle: Als HTML mit Status 200 legte ein Service Worker sie mitten in einer Auslieferung als Programmteil ab.

Verworfen: Verdichten am Türsteher (träfe ohne Ausnahmeliste auch API und Live-Meldung, rechnet bei jedem Abruf neu) und `@fastify/compress` (neue Abhängigkeit, gleicher Nachteil). `no-store` (Punkt 6) bleibt unverändert.

## Nachtrag 2026-12-25 zu Punkt 8 (angenommen, Sirat, 2026-12-25)

Die Browser-Tests laufen weiter in Chromium gegen den Server ohne TLS. Dazu kommt einmal in der Woche eine Auswahl in **WebKit**, der Grundlage von Safari, über `https`: WebKit verwirft `Secure`-Cookies auf `http://127.0.0.1`. Ein kleiner TLS-Vorsatz (`tools/e2e/tls-front.mjs`) mit einem je Lauf erzeugten Wegwerf-Zertifikat steht vor dem unveränderten Server; die Cookies der App bleiben, wie sie sind. Der Lauf ist kein Tor für den Merge.
