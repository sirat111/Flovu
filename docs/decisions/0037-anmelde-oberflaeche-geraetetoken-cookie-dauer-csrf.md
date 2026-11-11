# 0037 · Anmelde-Oberfläche: Geräte-Token im Browser, Sitzungs-Cookie-Dauer, CSRF-Herkunftsprüfung (AP-064)

- **Status:** angenommen; präzisiert durch ADR [0050](0050-anmeldung-bereichswahl-geraeteeinrichtung.md) (Normalweg der Einrichtung ist das Einlösen des Links, das Einfügen bleibt Rückfall).
- **Datum:** 2026-10-20
- **Stufe:** [STACK] — ergänzt/präzisiert ADR [0025](0025-http-grenze-sitzung-geraet-pin.md) (Punkt 1 Sitzungsträger, Punkt 2 Geräte-Token, Punkt 5 Sitzungsdauer, Punkt 6 CSRF/same-origin) und ADR [0035](0035-betriebsschale-auslieferung-https-csp-logger.md) (dort ausdrücklich offen gelassen: „Cookie-Dauer (AP-064)"; CSP). Baut auf ADR [0034](0034-werkzeugkette-web-staff-importregel-oberflaechen.md) (web-staff, Importregel), [0032](0032-design-system-fokus.md) (Design-System) und [0036](0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md) (Lesewege, Drossel) auf. **Keine [FEST]-Entscheidung wird neu verhandelt** (Regel 2, 3, 5, 6, 8 bleiben erfüllt). Entscheidung liegt bei Sirat.
- **Entschieden von:** Sirat am 2026-10-20 (Freigabe des AP-064-Plans mit allen Empfehlungen: D1 Geräte-Token in localStorage unter Auflagen, D2 Einfügen als Standard und Fragment-Link optional, D3 Cookie bis zum Ende der Serverfrist, D4 Herkunftsprüfung nur bei positivem Fremd-Signal; Navigationsleiste nur „Bestellungen“; ohne Internet nur Hinweis). Rahmen: AP-064 (Anmelde-Oberfläche), Epic AP-060, Code von Sirat je Scheibe nach Planfreigabe angesagt.

## Anlass

AP-064 baut die erste echte Bedien-Seite der Annahme-PWA auf den Lesewegen aus AP-063/ADR 0036 (`POST /api/auth/people`, `POST /api/auth/login`, `GET /api/session`, `POST /api/auth/logout`). Dabei entstehen vier Entscheidungen, die die bestehenden ADRs **nicht** abdecken:

1. **Wo hält das Tablet im Browser sein Geräte-Token?** ADR 0025 Punkt 2 legte die Server-Seite fest (256-Bit-Zufall, Ablage **nur als Hash**, einmalige Klartext-Rückgabe zum Einrichten) und ADR 0035 Punkt 7 gibt das Token beim Seed **einmal auf stdout** aus. Wie die **PWA** das Token über Neustarts hält, ist nicht entschieden — und die bereits gebaute Server-Grenze **verlangt** das Token im Body von `/auth/people` und `/auth/login` (`device_token`), also muss es dem Client-JavaScript zur Verfügung stehen. ADR 0025 Punkt 1 hat bewusst **kein** JS-erreichbares Token gewählt — das galt aber dem **Sitzungs-Token**, nicht dem Geräte-Token.
2. **Wie wird das Tablet eingerichtet?** Einfügen (paste) und/oder ein Einrichtungslink mit dem Token im URL-Fragment (`#token=…`).
3. **Wie lange bleibt das Sitzungs-Cookie bestehen?** ADR 0035 ließ die „Cookie-Dauer (AP-064)" ausdrücklich offen. Heute setzt die Login-Route **kein `maxAge`** → ein reines Sitzungs-Cookie, das beim Schließen des Browsers/der PWA verfällt. ADR 0025 Punkt 5 fordert aber **keine Abmeldung bei Inaktivität** und einen **absoluten 24-h-Deckel** serverseitig.
4. **Zusätzlicher CSRF-Schutz.** ADR 0025 Punkt 1 stützt CSRF auf `SameSite=Strict` + same-origin. AP-064 schlägt eine zusätzliche, token-freie Herkunftsprüfung (`Origin`/`Sec-Fetch-Site`) für zustandsändernde POSTs vor.

## Entscheidung

**D1 — Geräte-Token in `localStorage`, XSS-Restrisiko für den Piloten bewusst getragen.** Die PWA legt das Geräte-Token in `localStorage` ab (überlebt PWA-/Browser-Neustart, anders als `sessionStorage`). Bedingungen, alle verbindlich: das Token wird **nie** geloggt, nie in eine Fehlermeldung, nie an einen Fehlerdienst (Sentry o. Ä.) gegeben; es gibt **keine Drittanbieter-Skripte** (die strenge CSP aus ADR 0035 ist aktiv und ohne `'unsafe-inline'`); das Token **allein** öffnet keine Sitzung (Person + PIN + Sperre 5/5 min + Drossel aus ADR 0025/0036 bleiben davor); bei einem eindeutigen „Gerät unbekannt/widerrufen"-Signal (401 auf `/auth/people`) wird das Token aus `localStorage` **entfernt**. Das XSS-härtere **HttpOnly-Geräte-Cookie** ist eine eigene Härtungs-Scheibe **vor dem ersten Internet-Deployment** (wie ADR 0025 „Wann neu bewerten").

**D2 — Einrichtung per Einfügen; Einrichtungslink mit `#token` nur als optionaler Komfort unter Auflagen.** Standardweg ist das **Einfügen** des beim Seed/Bootstrap einmalig ausgegebenen Tokens auf einer Seite „Tablet einrichten" (ein bewegliches Teil weniger, Prüfliste 8; der Mensch richtet das Tablet ohnehin einmal händisch ein). Wird ein Einrichtungslink gebaut, dann **nur** mit dem Token im **URL-Fragment** (`#token=…`, nie im Query-String — der landet in Server-Logs/Referrer), das sofort nach dem Lesen und Speichern per `history.replaceState` aus der Adresse entfernt wird; der Link gilt als Einmal-Einrichtung und wird nicht in Logs getragen. Kein Token im URL-**Pfad** oder **Query** (Regel 8, security.md).

**D3 — Sitzungs-Cookie wird dauerhaft, `maxAge` an die verbleibende 24-h-Server-Frist gekoppelt.** Die Login-Route setzt `maxAge` so, dass das Cookie **mit der serverseitigen `expires_at`** (created_at + 24 h, ADR 0025 Punkt 5) abläuft, nicht länger. Die Anmeldung überlebt damit das Schließen/Neuladen der PWA (ADR 0025 „keine Abmeldung bei Inaktivität"); nach Ablauf des Deckels oder bei widerrufenem Gerät / deaktivierter Person liefert `resolveSession` `null` → 401 → Bildschirm „Sitzung abgelaufen" → zurück zur Personenliste. Die übrigen `SESSION_COOKIE_OPTIONS` (`httpOnly`, `secure`, `sameSite:'strict'`, `path:'/'`) bleiben unverändert.

**D4 — Token-freie Herkunftsprüfung als Zusatzschutz, fail-open bei fehlendem Signal.** Ein `preHandler` lehnt zustandsändernde Anfragen (POST; GET/HEAD und OPTIONS-Preflight ausgenommen) mit **403** ab, **wenn** ein positives Fremdherkunfts-Signal vorliegt: `Origin` ist gesetzt und stimmt **nicht** mit der eigenen Herkunft (Abgleich gegen den `Host` der Anfrage) oder einer konfigurierten `FLUVO_CORS_ORIGINS`-Herkunft überein, **oder** `Sec-Fetch-Site: cross-site`. Fehlt `Origin`/`Sec-Fetch-Site` ganz, wird **nicht** abgelehnt (Server-zu-Server-Pfade wie der Betreiber-Bootstrap `POST /api/devices` und der Seed senden keinen `Origin`; manche Webviews liefern `Sec-Fetch-Site` nicht). Das ist Tiefenstaffelung **zusätzlich** zu `SameSite=Strict` (ADR 0025 Punkt 1), kein Ersatz. `Sec-Fetch-Site` ist nur ein Bonus-Signal; die Prüfung stützt sich auf `Origin`.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **D1: Geräte-Token in `localStorage` (gewählt)** | überlebt PWA-Neustart; die gebaute Grenze verlangt das Token im Body ohnehin im JS; Token allein öffnet keine Sitzung; ein bewegliches Teil weniger als ein Cookie-Weg jetzt | JS-erreichbar → XSS-Exposition, die ADR 0025 Punkt 1 für das **Sitzungs**-Token vermied; nur vertretbar unter den D1-Auflagen + strenger CSP |
| Geräte-Token in `sessionStorage` | wird beim Schließen verworfen (kleineres Fenster) | überlebt den PWA-Neustart **nicht** → Tablet müsste nach jedem Neustart neu eingerichtet werden; untauglich fürs Dauer-Tablet |
| HttpOnly-Geräte-Cookie schon jetzt | XSS-fest wie die Sitzung | das Token muss zusätzlich in den **Body** (die gebaute Grenze liest `device_token` aus dem Body, nicht aus einem Cookie); eigener Setz-Pfad + Umbau der Routen → mehr Scheibe, verschoben auf die Härtung vor Internet-Betrieb |
| **D2: Einfügen (gewählt), `#token`-Link optional** | fewest moving parts (Prüfliste 8); kein History-/Teilen-Risiko; Mensch hat das Token aus dem Seed-stdout | ein Tippschritt mehr beim einmaligen Einrichten |
| Einrichtungslink mit `#token` als Standard | bequem (QR/Link) | Token landet im Browser-Verlauf; Link kann geteilt/fotografiert werden; größere Angriffsfläche für marginalen Nutzen bei Einmal-Einrichtung |
| Token im Query-String (`?token=`) | trivial zu lesen | landet in Server-Logs, Referrer, Verlauf → Verstoß gegen Regel 8/security.md — verworfen |
| **D3: dauerhaftes Cookie, `maxAge` = Rest der 24-h-Frist (gewählt)** | passt zu ADR 0025 „keine Auto-Abmeldung"; übersteht Neuladen/versehentliches Schließen; Cookie und Server laufen gemeinsam ab | geteiltes Tablet öffnet als die zuletzt angemeldete Person (bereits von ADR 0025 Punkt 5 getragen: eine aktive Person, Wechsel per PIN) → UI-Minderung nötig |
| Reines Sitzungs-Cookie (Status quo, kein `maxAge`) | natürliche Abmeldung beim Schließen; sicherer am geteilten Tablet | Absturz/versehentliches Schließen erzwingt erneut PIN — widerspricht ADR 0025 „keine Abmeldung bei Inaktivität"; schlechtere Bedienung |
| `maxAge` frisch 24 h bei jedem Login, entkoppelt vom Server | einfacher zu setzen | Cookie kann die Server-Frist über-/unterlaufen; zwei Wahrheiten über die Lebensdauer |
| **D4: Herkunftsprüfung, fail-open bei fehlendem Signal (gewählt)** | Tiefenstaffelung über `SameSite=Strict`; bricht Bootstrap/Seed/Webviews nicht; e2e auf Loopback besteht (Origin = Host) | kein Schutz, wenn ein Angreifer `Origin` ganz unterdrücken kann — akzeptabel, da `SameSite=Strict` die eigentliche Sperre ist |
| Herkunftsprüfung fail-closed (fehlendes `Origin` → 403) | strenger | bricht den Server-zu-Server-Betreiber-Bootstrap (`POST /api/devices`, kein `Origin`) und den Seed; kann Webviews aussperren — verworfen |
| Nur `SameSite=Strict`, keine Zusatzprüfung (Status quo) | nichts zu bauen | kein Zweitschutz; AP-064 nimmt L05 (Schutz zustandsändernder POSTs) in die Abnahme auf |
| CSRF-Token (Double-Submit o. Ä.) | klassischer Schutz | neues bewegliches Teil, überflüssig neben `SameSite=Strict` + same-origin (ADR 0025) — verworfen |

## Prüfung gegen die zehn Regeln

| Regel | Betroffen durch | Ergebnis |
|---|---|---|
| 1 Modularer Monolith | D1 (`localStorage`, kein Dienst), D4 (preHandler, keine Infrastruktur) | eingehalten — kein neuer Dienst, keine neue Abhängigkeit |
| 2 Modulgrenze | Oberfläche parst Antworten mit Zod aus `@fluvo/schemas`, importiert nie `core`/`db` (ADR 0034 Importregel) | eingehalten |
| 3 Ein Eingang | Anmeldung ist Vorstufe; `createOrder` unberührt | eingehalten |
| 5 Gehirn vs. Hände | Rolle/Rechte/Zeit kommen aus der Sitzung bzw. `GET /api/session` (Server), kein LLM | eingehalten |
| 6 Mandantentrennung | Tenant aus der Sitzung (`withTenant`), keine neue Tabelle in dieser Scheibe | eingehalten |
| 8 Keine Personendaten/Token in Logs/URLs | D1 (Token nie geloggt), D2 (Fragment statt Query/Pfad, sofort entfernt), D4 (Prüfung token-frei); Personennamen nur im Speicher/DOM, nie in URL/Log | eingehalten — Kernauflage |
| 10 Anbieter hinter Adaptern | `localStorage`/`Origin`-Header sind Plattform, kein externer Dienst | eingehalten |

**Verbindlichkeitsstufen berührt:** [STACK] Login-Weg (Briefing §4, ADR 0025) wird für die Browser-Seite konkretisiert, nicht geändert. **Keine neue Abhängigkeit** (ADR 0034: web-staff ohne Router, ohne neues Paket). **Keine** [FEST]-Entscheidung wird neu verhandelt.

## Folgen

- **`apps/web-staff`:** Einrichtungs-Bildschirm (Einfügen; optional `#token`-Fragment mit `history.replaceState`); kleine API-Schicht (`fetch` same-origin, Antworten per Zod aus `@fluvo/schemas`, typisiertes Fehlerergebnis 401/423/429/400/Netz); Zustand per `useReducer`; Geräte-Token in `localStorage`, nie geloggt, Entfernen bei 401 auf `/auth/people`.
- **`apps/api/src/routes/auth.ts`:** `SESSION_COOKIE_OPTIONS` um `maxAge` ergänzen, gekoppelt an die verbleibende Server-Frist (24-h-Deckel aus der Session). Wert aus der hereingereichten Uhr ableiten (testbar).
- **`apps/api/src/plugins/security-headers.ts`:** Herkunfts-`preHandler` für zustandsändernde POSTs (403 nur bei positivem Fremdherkunfts-Signal; GET/HEAD/OPTIONS ausgenommen; „eigene Herkunft" = `Host`-Abgleich + `FLUVO_CORS_ORIGINS`). Bootstrap-/Seed-Pfade ohne `Origin` bleiben zulässig.
- **Tests zuerst:** Komponententests (Vitest + Testing Library, jsdom, API injizierbar) für die Bildschirme und Fehlerwege; Ende-zu-Ende (Playwright + axe) gegen den echten Loopback-Server mit `pnpm seed`; Herkunftsprüfung: fremde Herkunft → 403, same-origin/Loopback → 200, fehlendes `Origin` (Bootstrap) → nicht abgelehnt; Cookie-`maxAge` deckt sich mit der Server-Frist.
- **Doku nachziehen (`doc-updater`):** Querverweis in ADR 0025 (Punkt 1/5/6) und ADR 0035 (offener Punkt „Cookie-Dauer (AP-064)" geschlossen); Briefing-Abschnitt Anmeldung/PWA; `open-questions.md` bei Bedarf. Skills `fluvo-offline-pwa`/`fluvo-multi-tenant` um die Token-Haltung ergänzen.
- **Schwerer wird:** Das Geräte-Token ist nun JS-erreichbar (bewusstes Restrisiko, D1); die XSS-Härtung (HttpOnly-Geräte-Cookie) bleibt als benannte Folge-Scheibe offen.

## Wann neu bewerten

- **Vor dem ersten Internet-Deployment:** HttpOnly-Geräte-Cookie statt `localStorage` (D1), geteilter/Proxy-seitiger Rate-Limit (ADR 0025/0036), Produktions-TLS (ADR 0035) — gemeinsame Härtungs-Scheibe.
- Wenn die Fehler-Sichtbarkeit (Sentry, Q52) eingeführt wird: prüfen, dass das Geräte-Token (und Namen/PINs) nie in Fehlerberichte geraten.
- Wenn sich am geteilten Tablet zeigt, dass die dauerhafte 24-h-Sitzung zu „als die Vorperson weiterarbeiten" verleitet: UI-Minderung verschärfen oder Cookie-Dauer verkürzen.
- Wenn ein Webview im Feld `Origin` unterdrückt oder der Herkunfts-`preHandler` legitime Aufrufe blockt: Signal-Set (D4) nachjustieren.
- Wenn die Fahrer-App beginnt (ADR 0008, ggf. Bearer-Token) — eigener Token-Weg, D1/D4 neu betrachten.

## Nachtrag nach Umsetzung (AP-064, 2026-10-20)

AP-064 ist umgesetzt, geprüft, verifiziert und von Sirat am 2026-10-20 abgenommen. Beim Bauen kam eine Entscheidung hinzu, die die Punkte D1–D4 nicht abdecken; sie ist hier festgehalten, damit ADR und Code nicht auseinanderlaufen.

**Antwortprüfung mit Zod, aber `jitless` im Browser.** Der Client prüft die Server-Antworten mit den **Zod-Schemas aus `@fluvo/schemas`** (eine Definition je Datenform, Regel 2 / typescript.md) — nicht mit handgeschriebenen Wächtern. Im Browser läuft Zod jedoch mit `z.config({ jitless: true })`: Die Konfiguration wird als **allererster Import** gesetzt (`apps/web-staff/src/zod-jitless.ts`), bevor irgendein Schema geladen wird; `@fluvo/schemas` wird über den Einstieg `@fluvo/schemas/zod` bezogen. *Grund:* Ohne `jitless` baut Zod zur Laufzeit per `new Function(...)` einen schnelleren Prüfpfad; unter der strengen CSP aus [ADR 0035](0035-betriebsschale-auslieferung-https-csp-logger.md) (ohne `'unsafe-eval'`) löst diese Probe eine **CSP-Verletzung** aus. `jitless` schaltet den `new Function`-Pfad ab und hält die CSP streng. *Preis:* Das Client-Bundle wächst von rund **237 KB auf etwa 356 KB** — bewusst getragen zugunsten einer einzigen Datenform-Definition und der strengen CSP.

**Ergänzte Zustände der Oberfläche** (Folge der zweiten Review-Runde, über die in „Folgen" skizzierten Fehlerwege hinaus): das **Zeitlimit** wird getrennt von „keine Verbindung" angezeigt (nicht mehr als Offline-Fall); **Fehlerflächen** je Bereich (Start, Personenliste, Anmelden) mit Überschrift und Knopf „Erneut versuchen"; eine letzte **Fanglinie** („Etwas ist schiefgelaufen") fängt unbehandelte Fehler, ohne das Abmelden zu blockieren.
