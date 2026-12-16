# 0071 · Betreiber-Zugang: eigene Adresse, Anmeldung mit Passwort und Code, Sitzungen im Arbeitsspeicher

- **Status:** angenommen (Sirat, 2026-12-09); Nachtrag 2026-12-16 geänderte Feldnamen im Protokoll (Sirat, 2026-12-10)
- **Datum:** 2026-12-08
- **Stufe:** [STACK] — setzt [ADR 0069](0069-betreiber-bereich-abrechnung-und-provision.md) Abschnitt A („Anmeldung“) und Konzept [Betreiber-Bereich](../konzept/betreiber-bereich.md) §6 und §8 um. **Keine [FEST]-Entscheidung wird neu verhandelt:** Die Ausnahme von Regel 6 für Konto und Protokoll ist zugestimmt (Sirat, 2026-12-08). **Ändert ein angenommenes [STACK]:** ADR 0069 legte die Konto-Befehle in den ops-Container. Sie laufen jetzt im laufenden Programm-Container (F1, Sirat, 2026-12-09). ADR 0069 Abschnitt A ist nachgezogen.
- **Entschieden von:** Sirat. Am 2026-12-08: eigene Adresse; Sitzungen im Arbeitsspeicher, keine weitere Tabelle, nach jedem Einspielen neu anmelden; Schlüssel des zweiten Faktors als Text, kein QR-Code, keine neue Abhängigkeit; die Zahlen für Sitzungsdauer und Sperren (F2). Am 2026-12-08 und 2026-12-09: Konto-Befehle im laufenden Programm-Container (F1); Passwort tippt Sirat am Befehl selbst ein, der Server erzeugt keins; Bau der Anmeldung in drei Scheiben. Am 2026-12-09: die weiche Sperre zählt je Konto und je Herkunft; der gemeinsame Deckel zählt nur Fehlversuche und meldet an den Wächter (F3); Notweg bei Dauerangriff am Türsteher (F4); das Dokument als Ganzes angenommen; der lokale Weg der Herkunftsprüfung und die Auslieferung der Betreiber-App (Nachtrag 2026-12-09). Früher: Passwort plus zweiter Faktor; Konten nur per Befehl auf dem Server. Die übrigen technischen Einzelheiten sind Vorgabe dieses ADR und mit dem Dokument angenommen.

## Anlass

Scheibe S2 von [AP-205](../arbeitspakete/AP-205-betreiber-bereich-bau.md) baut die Anmeldung zum Betreiber-Bereich. S1 ([AP-206](../arbeitspakete/AP-206-betreiber-zugang-datenbank.md)) hat die Datenbank-Seite gelegt: Rolle `fluvo_operator` ohne Recht auf Restaurant-Tabellen, Tabellen `operator_accounts` (nur `id`, `created_at`) und `operator_audit_log` (nur anfügen), `withOperator`, Importregeln. Offen sind die Folgen der eigenen Adresse, Sitzung, Passwort, zweiter Faktor (TOTP: sechsstelliger Code aus einer Authenticator-App, der alle 30 Sekunden wechselt), die Spalten der Tabellen und die Liste der protokollierten Handlungen.

Die Anmeldung wird in drei Scheiben gebaut: **S2a** Konten, Befehle und Anmelde-Routen, samt Migration; **S2b** die Anmelde-Seite in `apps/web-operator`; **S2c** der Server-Teil mit eigener Adresse und Zertifikat, dazu der Notweg bei Dauerangriff (Punkt 4), einmal ausprobiert und in der Ernstfall-Anleitung aufgeschrieben.

## Entscheidung

Der Betreiber-Bereich hat einen **eigenen Rechnernamen** mit eigenem Zertifikat. Auf diesem Namen liefert der Server nur die Betreiber-App und `/api/operator/*` aus, auf dem Restaurant-Namen nie. Angemeldet wird in **einem Schritt** mit Kontoname, Passwort und Code. Die Sitzung ist ein Zufallswert im `__Host-`-Cookie; der Server hält nur ihren Hash im Arbeitsspeicher. Passwort mit `crypto.scrypt`, Code nach dem TOTP-Standard mit `crypto.createHmac`, Geheimnis des Codes mit AES-256-GCM verschlüsselt. Alles mit `node:crypto`, keine neue Abhängigkeit. Die Konto-Befehle laufen im laufenden Programm-Container.

## 1 · Eigene Adresse und ihre Folgen

**Rechnername und DNS.** Ein zweiter Name unter derselben Domain, mit A- und AAAA-Eintrag auf denselben Server. Er steht nie in einer Datei im Repo, sondern kommt als `FLOVU_OPERATOR_HOST` aus der Server-Umgebung, wie `FLOVU_PUBLIC_HOST`. Den Namen wählt Sirat. Er wird trotzdem bekannt, denn jedes Let's-Encrypt-Zertifikat steht in öffentlichen Zertifikatslisten (Certificate Transparency). Der Schutz darf deshalb nie davon abhängen, dass der Name geheim bleibt.

**Zertifikat.** Der Türsteher holt für den zweiten Namen ein eigenes Zertifikat, auf demselben Weg wie heute (Prüfung über Port 80, [ADR 0061](0061-betrieb-hinter-dem-tuersteher.md)). Das braucht keinen Zugang zum DNS-Anbieter und keinen neuen Dienstleister. Der CAA-Eintrag der Domain deckt den Namen schon ab. Ein Sammelzertifikat für alle Namen (Wildcard) wird nicht genommen, weil es die Prüfung über DNS und damit einen Zugang zum DNS-Anbieter auf dem Server bräuchte.

**Türsteher (`deploy/proxy` und `deploy/server/proxy`).** Für den Betreiber-Namen gibt es eigene Wege nach dem Muster der heutigen: Auf Port 80 wird `/api` abgelehnt und Seitenaufrufe auf HTTPS umgeleitet. Auf HTTPS gelten HSTS, strenge SNI, TLS ab 1.2 und ein **eigener Bremstopf** `limit-operator`. Startwert, zu kennzeichnen: im Mittel 5 je Sekunde, Spitze 60 (deckt das Laden der App). Dazu kommt ein Weg auf dem **Restaurant-Namen** für `/api/operator` und `/api/operator/*`, der im leeren Dienst des Türstehers endet. So erreicht eine solche Anfrage fluvo nie, selbst wenn fluvo selbst falsch verdrahtet wäre.

**Programm.** Die Prüfung des Rechnernamens ([ADR 0064](0064-server-aufstellung-und-deploy-befehl.md) Nachtrag 2026-11-17, Antwort 421) kennt dann zwei Namen. Geprüft wird weiter die **rohe `Host`-Kopfzeile**, nie `request.hostname`, das hinter dem Türsteher einer mitgeschickten `X-Forwarded-Host`-Angabe folgt (ADR 0061 Punkt 7). Daraus folgt eine harte Aufteilung, jeweils mit Test:

| Anfrage an | erlaubt | alles andere |
|---|---|---|
| Betreiber-Name | `/api/operator/*`, Dateien und App-Hülle von `apps/web-operator` | 404, ohne Hinweis auf die Restaurant-Seite |
| Restaurant-Name | wie heute (Annahme, CloudPRNT, Telefon-KI, Lebenszeichen) | `/api/operator/*` → 404, dieselbe Antwort wie für einen unbekannten Weg |

Der Rückfall auf die App-Hülle bei unbekannten Seiten (heute `index.html` von `web-staff`) wird abhängig vom Namen: Der Betreiber-Name bekommt nie `web-staff`, der Restaurant-Name nie `web-operator`.

**Schalter.** Der Betreiber-Bereich ist nur an, wenn drei Einstellungen vollständig sind: `FLOVU_OPERATOR_HOST`, der Datenbank-Zugang `FLOVU_OPERATOR_USER`/`FLOVU_OPERATOR_PASSWORD` und der Schlüssel `FLOVU_OPERATOR_TOTP_KEY` (Punkt 4). Fehlen alle drei, läuft fluvo wie heute, ohne Betreiber-Wege und ohne Betreiber-Pool. Ist nur ein Teil gesetzt, startet der Server nicht. Er startet auch nicht, wenn `FLOVU_OPERATOR_HOST` gleich `FLOVU_PUBLIC_HOST` ist (ohne Rücksicht auf Groß- und Kleinschreibung), denn sonst bekäme jeder Restaurant-Weg 404. Die Meldung nennt nur die Namen der Felder. Prüfung beim Start mit Zod.

**Server-Aufstellung.** `app.env` bekommt Zugang und Schlüssel. Das Rollen-Passwort `FLOVU_OPERATOR_PASSWORD` steht außerdem schon in `db.env`, denn dort legt das Rollen-Skript `docker/postgres/init/40-fluvo-operator-role.sh` die Rolle an. Der Schlüssel `FLOVU_OPERATOR_TOTP_KEY` steht nur in `app.env`. Der Server-Check (`tools/server-check/server-check.mjs`, Liste `FOREIGN_ENV`) ändert sich so:

- Für `app` wird der Zugang `FLOVU_OPERATOR_(USER|PASSWORD)` gelockert, wie der Kommentar dort es schon vorsieht.
- `FLOVU_OPERATOR_TOTP_KEY` wird außerhalb von `app` **ausdrücklich gesperrt**: für `ops`, `backup`, `backup-probe` und `db`. Beim `proxy` fängt ihn schon das Muster `_KEY$`. Heute sperrt die Liste außerhalb von `app` nur den Zugang `FLOVU_OPERATOR_(USER|PASSWORD)`, der Schlüssel fiele durch.
- `FLOVU_OPERATOR_HOST` ist kein Geheimnis und fällt nicht unter die Sperre.

`pg_hba.conf` bekommt eine Zeile `fluvo_operator` nur aus dem Netz `database` (10.157.2.0/24). Für `ops`, `backup`, `backup-probe` und `proxy` bleibt der Zugang gesperrt: kein zweiter Zugangsweg in `pg_hba.conf`, keine Lockerung des Server-Checks für `ops` (F1).

**Sicherheits-Header auf dem Betreiber-Namen.** Dieselbe strenge CSP wie heute, dazu `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin` und `X-Robots-Tag: noindex`. **Kein CORS:** `FLOVU_CORS_ORIGINS` gilt auf dem Betreiber-Namen nicht, es gibt dort nie `Access-Control-Allow-*`.

**Wichtig — gleiche Site.** Restaurant- und Betreiber-Name liegen unter derselben Domain und sind für den Browser **dieselbe Site** (ADR 0064 Nachtrag 2026-11-17). `SameSite=Strict` schützt deshalb **nicht** vor einer Anfrage, die eine Seite auf dem Restaurant-Namen an den Betreiber-Namen schickt, etwa nach einer eingeschleusten Schadstelle im Skript (XSS) in der Annahme-App. Dagegen hilft Punkt 2 „CSRF“. Der Präfix `__Host-` verhindert umgekehrt, dass der Restaurant-Name dem Betreiber-Namen ein Cookie unterschiebt.

## 2 · Sitzung

- **Token:** 32 Byte aus `crypto.randomBytes` (256 Bit), base64url, einmal erzeugt bei erfolgreicher Anmeldung. Es verlässt den Server nur im Cookie, nie im Body, in einer URL oder einem Log.
- **Ablage:** nur im Arbeitsspeicher des Prozesses, als Tabelle von `SHA-256(token)` → Konto-ID, Marke der Zugangsdaten, Beginn, letzte Nutzung (Sirat, 2026-12-08). Keine Datenbank-Tabelle. Obergrenze: höchstens 5 Sitzungen je Konto (die älteste fällt weg), höchstens 50 insgesamt. Nach jedem Einspielen und jedem Neustart sind alle Sitzungen weg.
- **Ablauf:** Leerlauf 30 Minuten, absolut 8 Stunden ab Anmeldung (Sirat, 2026-12-08, F2). Jede angemeldete Anfrage verlängert den Leerlauf, nie den absoluten Deckel. Die Betreiber-App fragt nicht selbsttätig nach, damit eine offene Seite die Sitzung nicht künstlich wach hält. Im Code stehen Fristen und Sperrdauern in Millisekunden, abweichend von der Sekunden-Regel, weil sie unmittelbar mit der Uhr verglichen werden.
- **Prüfung je Anfrage:** Hash nachschlagen, beide Fristen prüfen (Uhr hereingereicht), dann eine kurze Abfrage der Kontozeile mit `withOperator`. Die Sitzung gilt nur, wenn das Konto weder abgeschaltet noch hart gesperrt ist und `credentials_changed_at` noch genau den Wert hat, den sich die Sitzung als **Marke der Zugangsdaten** gemerkt hat. Diesen Wert liest die Anmeldung unter der Zeilensperre. Es gibt keinen Zeitvergleich mit dem Beginn der Sitzung: Auch ein Befehl, der zwischen Anmeldung und Beginn der Sitzung fertig wird, beendet sie. Jeder Konto-Befehl außer `status` rückt die Marke weiter, mindestens um eine Mikrosekunde (Punkt 5). Eine so beendete Sitzung fällt sofort aus dem Speicher. So beendet ein Befehl auf dem Server alle Sitzungen, ohne an den Arbeitsspeicher des Programms zu kommen. Das gilt auch für den Befehl im Programm-Container: Er läuft als eigener Prozess und teilt den Arbeitsspeicher des Servers nicht.
- **Cookie:** `__Host-flovu_operator` mit `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`, **ohne** `Domain` und **ohne** `Max-Age`. Es ist ein reines Sitzungs-Cookie, das mit dem Browser endet. Ein `Max-Age` bringt nichts, weil die Sitzung beim Einspielen ohnehin stirbt. Der Betreiber-Code liest nur dieses Cookie. Das Restaurant-Cookie `__Host-fluvo_session` gilt nur für den Restaurant-Namen und kommt beim Betreiber-Namen nie an.
- **CSRF** (eine fremde Seite löst im Namen des angemeldeten Browsers eine Handlung aus): Auf dem Betreiber-Namen ist die Herkunftsprüfung **streng**, anders als die nachsichtige Prüfung aus ADR 0037 D4. Jede Anfrage außer GET und HEAD wird abgelehnt (403), wenn `Origin` fehlt oder nicht genau dem erwarteten Wert entspricht, oder wenn `Sec-Fetch-Site` vorhanden und nicht `same-origin` ist (`same-site` reicht nicht, siehe Punkt 1). Der erwartete Wert wird einmal beim Start gebildet und als Ganzes verglichen: Schema `https`, Betreiber-Name **und** Port. Beim Port 443 ist er `https://<Betreiber-Name>` ohne Port, bei jedem anderen HTTPS-Port `https://<Betreiber-Name>:<Port>`, denn dann trägt `Origin` den Port mit. Einzige Ausnahme ist der lokale Weg für Entwicklung und Browser-Tests (Nachtrag 2026-12-09); im Betrieb gilt ausnahmslos `https`. Es gibt hier keinen Aufruf von Server zu Server, der ohne `Origin` käme. Dazu verlangt jede ändernde Anfrage `Content-Type: application/json`. Ein eigenes CSRF-Token ist damit nicht nötig.
- **Wege:** Anmelden `POST /api/operator/session` (Erfolg 204 mit Cookie; eine mitgebrachte alte Sitzung endet dabei), Abfrage `GET /api/operator/session`, Abmelden `POST /api/operator/session/end`. Abmelden löscht den Eintrag und das Cookie (gleiche Eigenschaften beim Löschen). Abmelden über GET gibt es nicht. Eine abgelaufene oder unbekannte Sitzung ergibt 401, die App zeigt dann die Anmeldung.

## 3 · Passwort

- **Verfahren:** `crypto.scrypt`, dasselbe Verfahren und dasselbe Ablageformat (`scrypt$N$r$p$salt$key`) wie die PIN-Ablage `packages/core/src/pin-hash.ts` ([ADR 0025](0025-http-grenze-sitzung-geraet-pin.md) Punkt 3). Die Kosten sind aber deutlich höher, weil hier allein das Passwort schützt und kein Gerät. **Startwert: N = 2^17, r = 8, p = 1** (rund 128 MiB je Prüfung, `maxmem` entsprechend). Gleichzeitig läuft im Server höchstens **eine** Passwortprüfung. Eine zweite bekommt sofort 429, ohne Warteschlange. Grund: Der Programm-Container hat 512 MiB Speicher, und Node rechnet scrypt parallel in bis zu vier Hintergrund-Threads. Der Bau misst den Speicher (siehe Risiken „Speicher“). Reicht er nicht, gilt N = 2^16 mit p = 2 als Ersatz, vermerkt in diesem ADR. Die Rechenfunktion wird mit der PIN-Ablage geteilt, die Kostenwerte nicht. Ort: `packages/core/src/operator-auth/`, das die Importregel schon als Betreiber-Code führt.
- **Mindestanforderungen:** mindestens 16 Zeichen, höchstens 256. Nicht gleich dem Kontonamen. Keine Regeln wie „ein Sonderzeichen“: Länge schützt besser, und Sirat erzeugt das Passwort ohnehin im Passwort-Manager. Kein Ablaufdatum.
- **Eingabe:** Sirat tippt das Passwort am Befehl auf dem Server selbst ein, zweimal, verdeckt. Der Server erzeugt kein Passwort und zeigt keins an. Nie als Befehlsargument, weil es dann im Befehlsverlauf und in der Prozessliste stünde. Über die Oberfläche gibt es weder Ändern noch Zurücksetzen.
- **Gleiche Arbeit:** siehe Punkt 4 „Antwort immer gleich“. Ist der Kontoname unbekannt, rechnet der Server trotzdem einen scrypt-Durchgang gegen einen festen Platzhalter-Hash mit den Betreiber-Kosten (Muster in `sign-in.ts`).

## 4 · Zweiter Faktor (TOTP)

- **Verfahren:** TOTP nach RFC 6238 mit HMAC-SHA1, 6 Ziffern, 30 Sekunden. Das versteht jede gängige Authenticator-App. SHA-256 können nicht alle Apps. Gerechnet wird mit `crypto.createHmac`. Die Umwandlung des Schlüssels in Base32 (die Schreibweise, die Apps zum Abtippen erwarten) sind wenige eigene Zeilen mit Test gegen die Prüfwerte aus RFC 6238.
- **Einrichten:** Der Befehl erzeugt 20 Zufallsbytes (160 Bit) und zeigt sie **einmal als Text** an, Base32 in Vierergruppen, dazu Aussteller „flovu“ und Kontoname (Sirat, 2026-12-08: kein QR-Code). Danach wartet der Befehl auf einen Code aus der App. Erst wenn der Code stimmt, wird gespeichert. So gibt es keinen halb eingerichteten Zustand und keinen Abtippfehler, der erst bei der nächsten Anmeldung auffällt. **Nach der Bestätigung leert der Befehl den Bildschirm** samt Rücklauf des Terminals, damit der Schlüssel nicht sichtbar stehen bleibt. Weil das Geheimnis an die Konto-ID gebunden verschlüsselt wird (unten „Form“), erzeugt beim Anlegen der Code die ID (`crypto.randomUUID`) vor dem INSERT, nicht die Datenbank. Dass die Ausgabe nicht im Protokoll des Programm-Containers landet, ist noch nicht geprüft (siehe „Was nicht geklärt ist“).
- **Zeitfenster:** Angenommen wird der Code des aktuellen Abschnitts und je eines Abschnitts davor und danach (±30 s Uhrabweichung).
- **Keine Wiederverwendung:** Die Nummer des zuletzt angenommenen Abschnitts steht in `totp_last_step`. Ein Code aus demselben oder einem früheren Abschnitt wird abgelehnt, auch nach einem Neustart. Geschrieben wird diese Nummer im selben Schritt wie eine erfolgreiche Anmeldung, mit Sperre der Kontozeile, damit zwei gleichzeitige Anmeldungen mit demselben Code nicht beide durchkommen. Auch das Einrichten und das Neusetzen per Befehl schreiben sie, damit der dort geprüfte Code nicht gleich danach noch für eine Anmeldung taugt. Ein gerade benutzter Code, erneut geschickt, zählt als falscher Code, auch für die harte Sperre.
- **Ablage des Geheimnisses — verschlüsselt.** Abgewogen:

| Weg | Dafür | Dagegen |
|---|---|---|
| **verschlüsselt mit Schlüssel aus der Umgebung (gewählt)** | Ein Abzug der Datenbank allein reicht nie, um Codes zu erzeugen. Das gilt auch für jede Sicherung, die `fluvo_backup` über alle Tabellen zieht und an den zweiten Ort legt (ADR 0062). Konzept §8 verlangt es schon. | ein Schlüssel mehr in `app.env`; Verlust des Schlüssels heißt Code neu einrichten |
| Klartext in einer Spalte, die nur `fluvo_operator` lesen kann | nichts zu verwalten | Rechte schützen nur gegen das laufende Programm, nicht gegen Abzug, Sicherung oder Probe. Die Sicherung liest bewusst alles. |

  **Form:** AES-256-GCM aus `node:crypto`. Der Schlüssel `FLOVU_OPERATOR_TOTP_KEY` hat genau 32 Byte (base64url) und wird beim Start geprüft. Je Verschlüsselung gibt es eine neue Zufallszahl (12 Byte). Als Zusatzdaten wird `operator-totp:<Konto-ID>` mitgeprüft, damit sich ein Geheimnis nicht auf ein anderes Konto umkopieren lässt. Ablage als Text `v1$<nonce>$<chiffre>$<tag>`. Das `v1` lässt einen späteren Schlüsselwechsel zu, ohne heute einen zu bauen. **Der Schlüssel gehört nicht in dieselbe Sicherung wie die Datenbank.** Geht er verloren, richtet Sirat den Code per Befehl neu ein. Daten gehen dabei nicht verloren.
- **Sperren nach Fehlversuchen** (Sirat, 2026-12-08, F2; Zählweise 2026-12-09, F3). Zwei Sperren, denn sie bedeuten Verschiedenes:
  - **Weiche Sperre — falsches Passwort:** 10 Fehlversuche in Folge **je Konto und je Herkunft** → diese Herkunft ist für dieses Konto 15 Minuten gesperrt. Herkunft ist die Absender-Adresse, die das Programm vom Türsteher übernimmt (ADR 0061), bei IPv6 das /64-Netz. Wer von woanders falsche Passwörter schickt, sperrt nur sich selbst, nie Sirat. Der Zähler liegt **im Arbeitsspeicher des Servers.** Ein Neustart setzt ihn zurück; das kann ein Angreifer nicht auslösen. Der Befehl auf dem Server erreicht diesen Zähler nicht, denn er läuft als eigener Prozess. Freigeben per Befehl gibt es für die weiche Sperre deshalb nicht: Sie endet nach 15 Minuten. Ein Neustart leert den Zähler zwar auch, ist aber kein Ausweg (Risiken „Aussperren“). Die Herkunft steht nur im Arbeitsspeicher als Schlüssel des Zählers, nie in Log, Protokoll oder Meldung (Regel 8). Der Speicher ist begrenzt: Durch den Deckel unten kommen höchstens 30 neue Einträge je Minute dazu, Einträge verfallen nach 15 Minuten; eine feste Obergrenze sichert das zusätzlich ab.
  - **Harte Sperre — richtiges Passwort, falscher Code:** 5 Fehlversuche in Folge **je Konto**, gleich von welcher Herkunft → das Konto ist **gesperrt, bis ein Befehl auf dem Server es freigibt** (`locked_at`). Der Zähler liegt **in der Datenbank**, Spalte `totp_failures`: Eine Sperre, die Neustarts übersteht, darf nicht von einem Zähler abhängen, den jedes Einspielen auf null setzt. Er wird im selben Schritt wie `totp_last_step` geschrieben, mit Sperre der Kontozeile. Eine erfolgreiche Anmeldung, `unlock` und `reset-totp` setzen ihn auf 0. Der fünfte falsche Code schreibt nur `operator.locked`, nicht zusätzlich `operator.sign_in_wrong_code`. Der Eintritt der Sperre geht einmal als Meldung `server.operator_locked` (`error_type` `hard_lock_entered`) über den Meldepunkt an den Wächter, ohne Herkunft, Kontoname und Konto-ID. Grund für die harte Sperre: Wer das Passwort kennt, rät sonst über Tage den Code. Bei 30 Fehlversuchen je Minute und drei gültigen Codes je Versuch hätte er nach einem Tag rund 12 % Treffer-Wahrscheinlichkeit. Fünf falsche Codes nach richtigem Passwort sind das deutlichste Zeichen, dass jemand das Passwort kennt. Dass Sirat sich nach fünf Tippfehlern per SSH selbst freigeben muss, ist gewollt.
  - **Antwort immer gleich:** 401 mit einem festen Body (`{"error":"sign_in_failed"}`) für unbekannten Namen, falsches Passwort, falschen Code, weiche und harte Sperre und abgeschaltetes Konto. Den Text („Anmeldung nicht möglich“) zeigt die App. Dieselbe 401 gilt, wenn der eingestellte Schlüssel das Geheimnis des Kontos nicht öffnet: Das ist ein Fehler der Aufstellung, kein Fehlversuch; er zählt und sperrt nicht, schreibt `operator.sign_in_key_mismatch` und intern eine Logzeile und eine Meldung (`server.unexpected`, Fehlerklasse `OperatorTotpKeyMismatch`). Nach außen bleibt er unsichtbar, sonst verriete er vorhandene Kontonamen. Gleich ist nicht nur der Text, sondern auch die **Arbeit**: In jedem dieser Zweige läuft genau ein scrypt-Durchgang mit den Betreiber-Kosten (bei unbekanntem Namen gegen den Platzhalter-Hash) und die Prüfung aller drei TOTP-Abschnitte in fester Zeit, ohne vorzeitigen Abbruch und mit Vergleich über `crypto.timingSafeEqual` (bei unbekanntem Namen gegen ein Platzhalter-Geheimnis). Jeder Zweig schreibt genau eine Protokollzeile. Wer von außen probiert, erfährt weder aus Text noch aus Antwortzeit, welcher Teil gestimmt hat. Den Grund sieht Sirat an der Handlung im Protokoll (Punkt 6) oder über den Befehl `status`. Die Antwortzeit gleicher Zweige ist Abnahmekriterium im Bau.
- **Bremse vor allem:** vor der Anmeldung zwei prozesslokale Stufen nach dem Muster aus [ADR 0036](0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md). Sie greifen vor scrypt und Datenbank, darüber kommt 429 ohne Protokollzeile.
  - **Je Herkunft** (wie oben): Startwert 10 Anfragen je Minute.
  - **Deckel für alle Quellen zusammen:** 30 **Fehlversuche** je Minute. Er zählt nur Fehlversuche, also jede Anmeldung, die mit 401 endet; eine erfolgreiche Anmeldung zählt nicht. Ist er erreicht, gibt es bis zum Ende der Minute für alle 429. Beim Erreichen geht eine **Meldung an den Wächter**, über den Meldepunkt aus [ADR 0060](0060-fehler-meldeweg-ohne-sentry.md) (`ErrorReporter`, Methode `server`), wie die übrigen Server-Meldungen. Dafür steht die Fehlerart `server.operator_sign_in_cap` in der festen Liste `SERVER_ERROR_KINDS` in `@fluvo/schemas`, mit festem `error_type` `failure_cap_reached`. Die Meldung trägt nur die Felder aus ADR 0060 Abschnitt 3 und 8: keine Herkunft, keinen Kontonamen, keine Konto-ID. Gleiche Meldungen bündelt der Meldepunkt selbst (ADR 0060 Abschnitt 5), ein Dauerangriff schickt also nicht jede Minute eine Nachricht.
  - **Restrisiko:** Ein Angreifer mit vielen Adressen hat je Adresse 10 Versuche, bevor die weiche Sperre greift. Insgesamt begrenzt ihn nur der Deckel (30 Fehlversuche je Minute). Das tragen die Passwortlänge von mindestens 16 Zeichen und der zweite Faktor, nicht die Bremse je Herkunft.
- **Notweg bei Dauerangriff** (Sirat, 2026-12-09, F4; ohne Code): Füllt jemand den gemeinsamen Deckel dauerhaft, lässt Sirat am Türsteher vorübergehend nur seine eigene Adresse für den Betreiber-Namen zu. Danach nimmt er diese Zeile wieder heraus. Der Notweg ist nicht dauerhaft eingeschaltet. Er ist ein Handgriff in der Ernstfall-Anleitung (`docs/betrieb-ernstfall.md`). Die Restaurant-Wege berührt er nicht. S2c probiert ihn einmal aus und schreibt ihn auf; das ist Abnahmekriterium dort. **Ein Neustart des Programms ist kein Notweg:** Er leert die Zähler nur kurz, und die Restaurants wären dabei kurz offline.
- **Handy verloren:** Befehl `reset-totp` auf dem Server erzeugt ein neues Geheimnis, prüft einen Code, setzt `credentials_changed_at` (beendet alle Sitzungen), hebt `locked_at` auf und setzt `totp_failures` auf 0. Es gibt keine Ersatzcodes zum Ausdrucken: Der Rückweg ist der SSH-Zugang zum Server (Schlüssel mit Passphrase, Zwei-Faktor beim Hoster), notfalls die Konsole im Panel des Hosters. Das ist ein Teil weniger, und dieser Zugang ist ohnehin stärker geschützt als jede Ersatzliste.

## 5 · Befehle auf dem Server

Ein Befehl `operator-account` mit Unterbefehlen. Er läuft im laufenden Programm-Container (Punkt 7). Alle Unterbefehle sind interaktiv (Terminal nötig), keiner nimmt ein Geheimnis als Argument an, keiner schreibt ein Geheimnis in ein Protokoll des Servers. Ins Betreiber-Protokoll (`operator_audit_log`) schreiben sie nur die Handlung:

| Unterbefehl | Wirkung | Betreiber-Protokoll |
|---|---|---|
| `create --login <name>` | Konto anlegen: Passwort zweimal, Code einrichten (Punkt 4) | `operator.account_created` |
| `reset-password --login <name>` | neues Passwort, alle Sitzungen enden | `operator.password_reset` |
| `reset-totp --login <name>` | neues Geheimnis, alle Sitzungen enden, harte Sperre aufgehoben, `totp_failures` auf 0 | `operator.totp_reset` |
| `unlock --login <name>` | harte Sperre aufheben, `totp_failures` auf 0, Marke weiter (keine alte Sitzung lebt wieder auf); die weiche Sperre erreicht er nicht (Punkt 4) | `operator.account_unlocked` |
| `disable --login <name>` | Konto abschalten, alle Sitzungen enden, Marke weiter (auch nach späterem Wiedereinschalten lebt keine auf); kein Löschen | `operator.account_disabled` |
| `status --login <name>` | harte Sperre ja/nein, letzte Anmeldung, letzte Fehlversuche mit ihrer Art aus dem Protokoll; die weiche Sperre sieht er nicht | — (liest nur) |

Der **Kontoname** ist ein kurzes Kürzel (`^[a-z0-9._-]{3,32}$`), keine E-Mail-Adresse. Er steht in keinem Log.

## 6 · Spalten und Protokoll (Vorgabe für den Bau, neue Migration in S2a)

**`operator_accounts`** — dazu kommen (die Tabelle ist bisher leer, Pflichtfelder gehen deshalb ohne Standardwert, außer beim Zähler):

| Spalte | Art | Zweck |
|---|---|---|
| `login_name` | Text, Pflicht, eindeutig, CHECK auf das Muster | Kontoname für die Anmeldung |
| `password_hash` | Text, Pflicht | scrypt-Ablage (Punkt 3) |
| `totp_secret_enc` | Text, Pflicht | verschlüsseltes Geheimnis (Punkt 4) |
| `totp_last_step` | bigint, leer erlaubt | Schutz gegen Wiederverwendung |
| `totp_failures` | smallint, Pflicht, Standard 0, CHECK ≥ 0 | falsche Codes in Folge bei richtigem Passwort (harte Sperre, Punkt 4) |
| `credentials_changed_at` | Zeitstempel, Pflicht | Marke der Zugangsdaten: Eine Sitzung gilt nur, solange der Wert gleich bleibt (Punkt 2) |
| `locked_at` | Zeitstempel, leer erlaubt | harte Sperre nach falschen Codes |
| `disabled_at` | Zeitstempel, leer erlaubt | Konto abgeschaltet |

Rechte für `fluvo_operator`: Lesen, Anlegen (mit `id` aus dem Code, Punkt 4), **Ändern nur dieser Spalten**: `password_hash`, `totp_secret_enc`, `totp_last_step`, `totp_failures`, `credentials_changed_at`, `locked_at`, `disabled_at`. Dazu eine eigene Policy `FOR UPDATE TO fluvo_operator`. Kein Löschen, kein Leeren, `login_name` und `id` nie änderbar. `fluvo_app` hat weiter keinerlei Recht.

**Eine Rolle für Server und Befehl.** Server und Befehl melden sich beide als `fluvo_operator` an. Die Datenbank kann die beiden deshalb nicht unterscheiden. „Konten anlegen, Passwort setzen, Code neu einrichten, entsperren und abschalten nur per Befehl“ ist damit eine **Regel im Code, keine der Datenbank.** Abgesichert wird sie mit der Importregel `operator-account-admin-only-from-commands` in `.dependency-cruiser.cjs`, mit Test wie die Regeln aus S1: Die Konto-Schreibfunktionen (anlegen, Passwort setzen, entsperren, abschalten, TOTP neu) liegen in `packages/core/src/operator-auth/account-admin/`, den nur der Befehl (`apps/api/ops/operator-*`) importieren darf, nie `apps/api/src/**`. Die Web-Routen schreiben nur, was die Anmeldung braucht: `totp_last_step`, `totp_failures` und das Setzen von `locked_at`, nie dessen Aufheben. Wer Code im Programm-Container ausführen kann, hat Rollen-Passwort und Schlüssel ohnehin; davor schützt keine der beiden Varianten.

**`operator_audit_log`** — dazu kommen:

| Spalte | Art | Zweck |
|---|---|---|
| `account_id` | uuid, leer erlaubt, Fremdschlüssel auf `operator_accounts` | das handelnde oder betroffene Konto. Leer genau bei `operator.sign_in_unknown_login` (CHECK). Der eingetippte Name wird nie gespeichert, er könnte ein vertipptes Passwort sein. |
| `via` | Text, Pflicht, CHECK `web` oder `server_command` | über die Oberfläche oder per Befehl auf dem Server |

Einfügen weiter nur spaltenweise (`action`, `account_id`, `via`). Zeit und laufende Nummer setzt die Datenbank. **Keine** Quell-Adresse, kein Browser-Kennzeichen, keine Sitzungs-ID, kein eingetippter Name im Protokoll (Regel 8).

**Feste Liste der Handlungen.** Statt des heutigen Namensmusters gilt eine feste Liste, als Literal-Union in `@fluvo/schemas` und als CHECK mit genau dieser Liste in der Datenbank. Eine neue Handlung braucht eine neue Migration. Das ist gewollt: Die Datenbank lässt dann nichts Unbekanntes zu.

- Mit S2a (die Migration gehört zu S2a; S2b ist die Anmelde-Seite, S2c der Server-Teil):
  - Befehle: `operator.account_created`, `operator.password_reset`, `operator.totp_reset`, `operator.account_unlocked`, `operator.account_disabled`
  - Anmeldung: `operator.signed_in`, `operator.signed_out`, `operator.locked` (harte Sperre tritt ein)
  - Fehlversuche, je Grund eine eigene Handlung: `operator.sign_in_unknown_login` (Name unbekannt, ohne Konto), `operator.sign_in_wrong_password`, `operator.sign_in_wrong_code` (Passwort richtig), `operator.sign_in_paused` (weiche Sperre aktiv), `operator.sign_in_locked` (harte Sperre aktiv), `operator.sign_in_disabled` (Konto abgeschaltet), `operator.sign_in_key_mismatch` (eingestellter Schlüssel öffnet das Geheimnis nicht; zählt und sperrt nicht)
- Mit späteren Scheiben (Konzept §6, nur als Vorgabe; Namen siehe Nachtrag 2026-12-10): `operator.price_list_changed`, `operator.contract_version_added`, `operator.billing_details_changed`, `operator.statement_closed`, `operator.statement_corrected`, `operator.statement_exported`, `operator.statement_invoiced`, `operator.statement_paid`

Die sieben Fehlversuch-Handlungen werden je Fehlversuch geschrieben, aber nur unterhalb der Bremse aus Punkt 4. Weil der Deckel alle Fehlversuche zusammen auf 30 je Minute begrenzt, wächst das Protokoll durch sie höchstens um rund 43.000 Zeilen am Tag, auch bei einem Dauerangriff. Anfragen mit 429 und abgelaufene Sitzungen protokollieren nichts.

## 7 · Ort der Befehle (F1, entschieden)

Zum Konto-Befehl braucht man drei Dinge: den Datenbank-Zugang `fluvo_operator`, den Schlüssel `FLOVU_OPERATOR_TOTP_KEY` und eine Ausgabe, die in kein Protokoll geht. Im ops-Container fehlt heute alles davon. `ops` meldet sich als `fluvo_migrator` und `fluvo_app` aus dem Netz `migrate` an. `tools/server-check` verbietet ihm den Betreiber-Zugang ausdrücklich, und `pg_hba.conf` kennt `fluvo_operator` aus keinem Netz. Der Eigentümer der Tabellen sieht unter `FORCE ROW LEVEL SECURITY` ohne eigene Policy keine Zeile. Der Migrator kann also auch nicht einspringen.

**Entschieden (Sirat, 2026-12-09): A, im laufenden Programm-Container** (`docker compose exec app …`, wie die Probe-Meldung an den Wächter). Das Rollen-Passwort liegt beim Programm (`app.env`) und bei der Datenbank (`db.env`, für das Rollen-Skript), nicht bei `ops`. `FLOVU_OPERATOR_TOTP_KEY` liegt nur beim Programm. Die Datenbank bekommt keinen zweiten Zugangsweg in `pg_hba.conf`, und der Server-Check wird für `ops` nicht gelockert. Das Programm-Image muss den Befehl enthalten. Der Befehl läuft im Container, der aus dem Internet erreichbar ist, aber als eigener, kurzer Prozess. Der ops-Container behält seine heutige, enge Aufgabe (Umbau und Restaurant-Skripte).

**Verbindungen:** Die Rolle `fluvo_operator` hat `CONNECTION LIMIT 3`. Der Pool des Servers hält höchstens 2, der Befehl stellt sich vor dem ersten Zugriff auf 1 (`limitOperatorPool(1)`). So laufen Server und Befehl nebeneinander, ohne dass die Datenbank eine Anmeldung abweist.

| Weg | Folgen |
|---|---|
| **A · im laufenden Programm-Container (gewählt)** | Schlüssel nur beim Programm, Rollen-Passwort nur bei Programm und Datenbank; kein weiteres Netz in `pg_hba`. Die Ausgabe eines `exec` soll an den Aufrufer gehen, nicht in das Protokoll des Containers. Das ist ungeprüft und Abnahmekriterium im Bau. |
| B · im ops-Container (verworfen) | Befehle blieben, wo alle Betreiber-Skripte sind; das Image enthält sie schon. Dafür bräuchte es Passwort der Rolle und Schlüssel auch in `ops.env`, eine zweite `pg_hba`-Zeile für das Netz `migrate` und eine Lockerung im Server-Check für `ops`. Die Geheimnisse lägen an einem Ort mehr als nötig. Verworfen, weil jedes Geheimnis nur dort liegen soll, wo es gebraucht wird. |

## Entscheidungen von Sirat

**Annahme.** Sirat hat das Dokument am 2026-12-09 als Ganzes angenommen, mit dem Notweg F4 und den Ergänzungen in Alternativen, Risiken und „Was nicht geklärt ist“.

**F1 · Ort der Konto-Befehle.** Entschieden (Sirat, 2026-12-09): im laufenden Programm-Container (A, Punkt 7). Das Datenbank-Passwort der Betreiber-Rolle liegt beim Programm und bei der Datenbank, nicht bei `ops`; der Schlüssel des zweiten Faktors nur beim Programm. Die Datenbank bekommt keinen zweiten Zugangsweg für die Betreiber-Rolle. ADR 0069 Abschnitt A ist nachgezogen.

**F2 · Zahlen.** Entschieden (Sirat, 2026-12-08): Abmeldung nach 30 Minuten ohne Klick und spätestens nach 8 Stunden. Nach 10 falschen Passwörtern 15 Minuten Pause. Nach 5 falschen Codes bei richtigem Passwort bleibt das Konto zu, bis Sirat es per Befehl auf dem Server freigibt (Punkt 2 und Punkt 4).

**F3 · Zählweise der Sperren.** Entschieden (Sirat, 2026-12-09): Die 10 falschen Passwörter zählen je Konto und je Herkunft (Adresse, bei IPv6 das /64-Netz). Wer von woanders falsche Passwörter schickt, sperrt nur sich selbst. Der gemeinsame Deckel für alle Quellen (30 je Minute) zählt nur Fehlversuche; wird er erreicht, geht eine Meldung an den Wächter. Die harte Sperre nach 5 falschen Codes bleibt je Konto (Punkt 4).

**F4 · Notweg bei Dauerangriff.** Entschieden (Sirat, 2026-12-09): ohne Code. Am Türsteher vorübergehend nur Sirats eigene Adresse für den Betreiber-Namen zulassen, danach die Zeile wieder herausnehmen. Handgriff in der Ernstfall-Anleitung, in S2c einmal ausprobiert. Ein Neustart des Programms ist kein Notweg (Punkt 4).

**Passwort.** Entschieden (Sirat): Sirat tippt es am Befehl selbst zweimal verdeckt ein, mindestens 16 Zeichen. Der Server erzeugt und zeigt kein Passwort (Punkt 3).

**Handgriffe für Sirat (keine Entscheidung):** den Namen wählen und A/AAAA-Eintrag beim Domain-Anbieter setzen; `FLOVU_OPERATOR_HOST` in die Server-Umgebung; das Rollen-Passwort in `app.env` (derselbe Wert wie in `db.env`) und `FLOVU_OPERATOR_TOTP_KEY` nur in `app.env` (der Schlüssel nicht in dieselbe Sicherung wie die Datenbank); die Namen der neuen Einstellungen in `.env.example`, weil Agenten die Datei nicht schreiben dürfen; im Ernstfall der Notweg F4 nach der Ernstfall-Anleitung.

## Prüfung gegen die Prüfliste und die zehn Regeln

Die Prüfliste des Architekten ist mit „Prüfliste“ bezeichnet, die zehn Regeln aus `CLAUDE.md` mit „Regel“.

| Punkt | Ergebnis |
|---|---|
| Prüfliste 1 · Monolith | eingehalten — dasselbe Programm, dieselbe Datenbank, dasselbe Deployment. Der zweite Name ist nur ein weiterer Weg am Türsteher. Sitzungen und Zähler der weichen Sperre im Arbeitsspeicher, kein Redis. Die Konto-Befehle laufen im selben Programm-Container. |
| Prüfliste 2 · nur vom Kern abhängig | eingehalten — Betreiber-Code in `apps/api/src/operator/`, `apps/api/ops/operator-*` und `packages/core/src/operator-auth/`, Datenbank nur über `@fluvo/db/operator`. Die Importregeln aus S1 gelten unverändert, dazu die Regel für die Konto-Schreibfunktionen (Punkt 6). Kein Modul wird berührt. |
| Prüfliste 3 · `createOrder` | nicht berührt. |
| Prüfliste 4 · deterministisch | eingehalten — Anmeldung, Fristen, Zähler und Sperren sind Code mit hereingereichter Uhr. Kein LLM. |
| Prüfliste 5 · Adapter | kein externer Anbieter. TOTP ist ein offener Standard, die App auf dem Handy wählt Sirat frei. Let's Encrypt, der DNS-Anbieter und der Wächter sind schon geführt; die Meldung läuft über die vorhandene Anschlussstelle `ErrorReporter`. Kein neuer Unterauftragsverarbeiter. |
| Prüfliste 6 · `tenant_id` + RLS | keine neue Tabelle. Neue Spalten nur an den zwei Betreiber-Tabellen, deren Ausnahme zugestimmt ist (Sirat, 2026-12-08). RLS bleibt an und erzwungen, Policies nur für `fluvo_operator`. |
| Prüfliste 7 · Internetausfall | Küche und Bon unberührt. Der Betreiber-Bereich braucht Internet, das ist in Ordnung. |
| Prüfliste 8 · bewegliche Teile | neu: ein DNS-Name mit Zertifikat, Wege und ein Bremstopf am Türsteher, ein Schlüssel in der Umgebung, Spalten, ein Befehl, eine Fehlerart im Meldeweg. Der Notweg F4 ist ein Handgriff, kein dauerhaftes Teil. Weggelassen: Sitzungstabelle, QR-Code-Bibliothek, Ersatzcodes, CSRF-Token, eigene Domain, Tunnel, zweiter Ort für die Betreiber-Geheimnisse. |
| Regel 7 · Event-Log unveränderlich | Das Betreiber-Protokoll bleibt nur anfügen, ohne Ändern und Löschen. Die feste Liste schärft es. |
| Regel 8 · keine Personendaten | keine Quell-Adresse (nur als Schlüssel der Zähler im Arbeitsspeicher), kein Kontoname, kein eingetippter Name, kein Passwort, kein Code und kein Token in Log, Protokoll, Meldung, URL oder Fehlermeldung. Geheimnis und Passwort nur im Terminal des Befehls; dass das Container-Protokoll die Ausgabe nicht mitschreibt, belegt der Bau. |

**Gegen `security.md`:** Token mit 256 Bit, an den Zweck gebunden (nur Betreiber-Sitzung, nur auf dem Betreiber-Namen), ablaufend, nur als Hash gehalten, nie geloggt — erfüllt. Prüfung jeder Eingabe mit Zod und `.strict()` (Anmelde-Body, Befehlseingaben, Umgebung beim Start) — erfüllt. Öffentlicher Endpunkt mit Bremse, CORS aus, Header eng — erfüllt. Datenbank nur über `withOperator` — erfüllt. Keine neue Abhängigkeit, kein neuer Dienst.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Anmeldung in einem Schritt (gewählt)** | kein Zwischenzustand „Passwort ok, Code fehlt“ im Speicher; eine Antwort für alle Fehler | im Formular ein Feld mehr gleichzeitig |
| Zwei Schritte (erst Passwort, dann Code) | übliche Bedienung | Zwischenzustand mit eigenem Token und eigener Frist; verrät nach Schritt 1, dass das Passwort stimmte |
| **Rechnername unter derselben Domain (gewählt, Sirat)** | ein DNS-Eintrag, gleiches Zertifikatsverfahren | dieselbe Site wie die Annahme-App, deshalb strenge Herkunftsprüfung nötig (Punkt 2) |
| eigene Domain nur für den Betreiber | Browser trennt die Sites vollständig, `SameSite=Strict` greift voll | zweite Domain, zweiter DNS-Bereich, zweiter CAA-Eintrag — mehr Teile für einen Fall, den die strenge Herkunftsprüfung schon abdeckt |
| Sitzung in der Datenbank | übersteht Einspielen | von Sirat abgelehnt (2026-12-08); eine Tabelle mehr |
| Code-Geheimnis im Klartext mit Spaltenrechten | nichts zu verwalten | liegt offen in jedem Abzug und jeder Sicherung (Punkt 4) |
| Ersatzcodes für verlorenes Handy | Rückweg ohne Server | Teil mehr; der SSH-Weg ist sicherer und schon da |
| Sperre nur vorübergehend, auch für falsche Codes | kein Gang zum Server | Raten des Codes nach gestohlenem Passwort wird nur verlangsamt, nicht gestoppt |
| Weiche Sperre je Konto allein | ein Zähler weniger | jeder, der den Kontonamen kennt, sperrt Sirat beliebig oft aus; von Sirat verworfen (2026-12-09, F3) |
| Zähler der falschen Codes im Arbeitsspeicher | keine Spalte mehr | jedes Einspielen setzt ihn zurück, die harte Sperre hinge an der Zahl der Neustarts |
| Deckel für alle Quellen streichen (verworfen) | kein gemeinsames Aussperren mehr | jede Passwortprüfung braucht viel Speicher im Container, in dem auch die Anmeldung der Restaurants läuft; ohne Deckel wäre die Zahl der Prüfungen unbegrenzt |
| Anmeldung mit gerade gültigem TOTP-Code kommt am gemeinsamen Deckel vorbei, Code-Vorprüfung vor scrypt (verworfen) | löst das Aussperren ohne neue Teile; die Prüfung ist billig; ein Fremder ohne das Handy trifft den Code praktisch nie | die Antwortzeit verrät, ob der Code stimmt, und durchbricht so die Vorgabe „gleiche Arbeit in jedem Zweig“ (Punkt 4); ein Sonderweg mitten in der Anmeldung |
| Bereich nur über VPN oder feste Adress-Freigabe am Türsteher (verworfen) | Fremde erreichen die Anmeldung gar nicht | Sirats Adresse wechselt; ein zusätzlicher Dienst; Sirat sperrt sich häufiger selbst aus. Die Adress-Freigabe bleibt nur als vorübergehender Notweg (F4) |
| Passkeys (WebAuthn) statt Passwort und Code | stärkster Schutz gegen Phishing | braucht eine Bibliothek oder viel eigenen Code; Sirat hat Passwort plus Code entschieden |
| Konto-Befehle im ops-Container | Befehle bei den übrigen Betreiber-Skripten | Geheimnisse an einem Ort mehr, zweiter Zugangsweg in `pg_hba.conf`, Lockerung im Server-Check; von Sirat verworfen (2026-12-09, Punkt 7) |
| Server erzeugt das Passwort und zeigt es an | kein schwaches Passwort möglich | Passwort stünde in der Ausgabe des Befehls; von Sirat verworfen |

## Risiken und Folgen

- **Gleiche Site:** Eine Schadstelle im Skript der Annahme-App könnte Anfragen an den Betreiber-Namen schicken. Die strenge Herkunftsprüfung muss deshalb mit Tests belegt sein: fehlender `Origin` → 403, `Origin` des Restaurant-Namens → 403, `Origin` mit falschem Port → 403, `Sec-Fetch-Site: same-site` → 403.
- **Speicher:** Der Programm-Container hat `mem_limit: 512m` (`deploy/server/compose.yml`). Darin laufen der Server mit einer scrypt-Prüfung von bis zu 128 MiB und den PIN-Anmeldungen der Restaurants, und beim Anlegen oder Zurücksetzen der Befehl als zweiter Node-Prozess mit weiteren 128 MiB für scrypt plus Lader und Laufzeit. Die Grenze „eine Prüfung gleichzeitig“ gilt nur je Prozess und deckt den Befehl nicht ab. Wird der Speicher knapp, kann das System den Server beenden, und die Restaurants wären kurz offline. **Vorgabe für den Bau:** die Speicherspitze messen, während der Befehl gleichzeitig zu einer Anmeldung rechnet. Reicht der Platz nicht, wird das Limit erhöht. Das ist eine Änderung an der Server-Aufstellung und wird eigens genannt und Sirat vorgelegt.
- **Befehl im erreichbaren Container:** Der Programm-Container ist aus dem Internet erreichbar. Der Befehl läuft dort nur kurz und nur auf Sirats Aufruf über SSH. Er öffnet keinen Port und keinen Weg.
- **Eine Rolle für Web und Befehl:** Policy und Spaltenrechte lassen auch die Web-Rolle alle Konto-Spalten ändern, die in Punkt 6 genannt sind. Dass die Web-Routen keine Konten anlegen, entsperren oder Passwörter setzen, sichert nur die Importregel mit Test, nicht die Datenbank (Punkt 6).
- **Sicherung:** Sie enthält Passwort-Hash und verschlüsseltes Geheimnis des zweiten Faktors, nicht den Schlüssel `FLOVU_OPERATOR_TOTP_KEY`. Wer nur die Sicherung hat, kann keine Codes erzeugen, aber offline Passwörter gegen den Hash raten (scrypt mit den Betreiber-Kosten bremst das).
- **Aussperren:** Falsche Passwörter von fremden Adressen sperren Sirat nicht mehr aus (F3). Es bleiben zwei Wege, auf denen ein Angreifer auch Sirat abweist. Die Restaurants merken von beiden nichts.
  - **Deckel voll:** Wer von vielen Adressen den Deckel voll hält, sorgt für 429 bei allen, auch bei Sirat, solange der Angriff läuft. Sirat erfährt es über die Meldung an den Wächter.
  - **Prüfplatz belegt:** Es läuft höchstens eine Passwortprüfung gleichzeitig (Punkt 3), sonst 429. Ist der Platz belegt, bekommt auch Sirat eine Absage, schon bevor der Deckel voll ist. Getragen, weil der Deckel die Zahl der Prüfungen begrenzt.
  - **Ausweg für beide:** der Notweg F4 am Türsteher nach der Ernstfall-Anleitung (Punkt 4). Ein Neustart des Programms ist kein Ausweg: Er leert die Zähler nur kurz, und die Restaurants wären dabei kurz offline. Die weiche Sperre von Sirats eigener Herkunft endet nach 15 Minuten; der Befehl `unlock` erreicht sie nicht.
- **Viele Adressen:** Je Adresse gibt es 10 Passwort-Versuche, insgesamt höchstens 30 Fehlversuche je Minute. Getragen wird das von der Passwortlänge (mindestens 16 Zeichen) und dem zweiten Faktor (Punkt 4, Restrisiko).
- **Einspielen meldet ab:** von Sirat so gewollt. Es leert auch die Zähler der weichen Sperre und der Bremse; als Ausweg gegen einen Angriff taugt das nicht (siehe „Aussperren“). Mehrere Programm-Instanzen würden Sitzungen und Zähler nicht teilen (siehe „Wann neu bewerten“).
- **Name wird öffentlich** über die Zertifikatslisten; Bots werden ihn finden. Bremse am Türsteher, Bremse in fluvo und die Sperren tragen das.
- **Nachzuziehen (`doc-updater`):** Konzept §6 (Sperren, Kontoname, Handlungsliste), Skill `fluvo-multi-tenant` (Betreiber-Name, Aufteilung der Wege), Server-Handgriffe in `docs/entwicklung.md` mit S2c. Die Ernstfall-Anleitung `docs/betrieb-ernstfall.md` (Notweg F4: Zeile am Türsteher setzen und wieder herausnehmen; Neustart ist kein Notweg) schreibt S2c, nachdem der Handgriff einmal ausprobiert ist. Der Bau zieht nach: `deploy/proxy` und `deploy/server/proxy` gemeinsam, `pg_hba.conf`, `tools/server-check` (Lockerung für `app`, Sperre des Schlüssels außerhalb von `app`), `.dependency-cruiser.cjs` (Konto-Schreibfunktionen), Startprüfung in `apps/api/src/server-env.ts`, gegebenenfalls `mem_limit` in `deploy/server/compose.yml`.

## Wann neu bewerten

- Ein zweites Betreiber-Konto kommt dazu, oder Rollen innerhalb des Betreiber-Bereichs werden nötig.
- Eine zweite Programm-Instanz: Sitzungen und Zähler im Arbeitsspeicher reichen dann nicht.
- Restaurants bekommen eigene Namen unter der flovu-Domain, oder Inhalte Dritter laufen unter ihr. Dann wächst die gemeinsame Site, und eine eigene Domain für den Betreiber wird ernsthaft zu prüfen.
- Der Betreiber-Bereich bekommt Handlungen mit Wirkung nach außen (Versand an Wirte, Zahlungsanbieter). Dann eine erneute Bestätigung mit Code vor solchen Handlungen prüfen.
- Die harte Sperre löst ohne Angriff aus, oder 8 Stunden und 30 Minuten stören im Alltag.
- Die Meldung zum erreichten Deckel kommt regelmäßig: dann die Bremse am Türsteher oder den Zugang zum Betreiber-Namen enger fassen.
- Ein Dauerangriff auf den Deckel kommt tatsächlich vor: dann die verworfene Variante „gültiger TOTP-Code kommt am Deckel vorbei“ neu prüfen (Alternativen).
- `app.env`, `db.env` oder eine Sicherung gerät in falsche Hände: Rollen-Passwort und Code-Schlüssel wechseln, Code neu einrichten.
- Der Bau zeigt, dass die Ausgabe des Befehls im Protokoll des Programm-Containers landet und sich das nicht abstellen lässt: dann den Ort der Befehle neu prüfen.

## Was nicht geklärt ist

Gebaut ist S2a. Offen und ungeprüft, alles Abnahmekriterium von S2c:

- **Ungemessen:** die Antwortzeit der Fehlversuch-Zweige. Gleiche Arbeit in jedem Zweig ist gebaut, aber nicht gemessen.
- **Ungemessen:** die Speicherspitze bei gleichzeitigem Befehl (Risiken „Speicher“).
- **Ungeprüft:** ob die Terminal-Ausgabe des Befehls im Programm-Container (vor allem der einmal gezeigte TOTP-Schlüssel) wirklich nicht im Container-Protokoll landet.
- **Noch nicht im Image:** Das Programm-Image enthält den Befehl `operator-account` noch nicht; auf dem Server läuft er erst mit S2c.
- **Nicht ausprobiert:** der Notweg F4 am Türsteher. Die genaue Zeile legt S2c fest, probiert sie einmal aus und schreibt sie in die Ernstfall-Anleitung.
- **Vor echten Kundendaten zu klären:** die Aufbewahrungsfrist des Betreiber-Protokolls (Q112, mit der Steuerberaterin); die Einordnung von Anmeldedaten des Betreibers (eigene Daten von flovu); die Beschreibung der Schutzmaßnahmen im Verarbeitungsverzeichnis.

Der lokale Weg für zwei Namen ist mit dem Nachtrag 2026-12-09 entschieden.

## Nachtrag 2026-12-09 (lokaler Weg, Betreiber-App)

Entschieden von Sirat (2026-12-09). Stufe unverändert [STACK].

**Erwartete Herkunft lokal.** Abweichend von Punkt 2 „CSRF“ ist die erwartete Herkunft `http://<Betreiber-Name>:<Port>` (beim Port 80 ohne Port), wenn **alle vier** Bedingungen zugleich gelten:

1. Der Server läuft ohne eigenes TLS.
2. Er läuft nicht hinter einem vertrauten Türsteher (Betriebsart `proxy`, ADR 0061).
3. Der Betreiber-Name ist lokal: `localhost` oder endet auf `.localhost`.
4. `NODE_ENV` ist nicht `production`.

Fehlt eine davon, gilt `https` wie in Punkt 2. Ein lokaler Betreiber-Name wird bei `NODE_ENV=production` schon beim Start abgelehnt. Im Betrieb gilt ausnahmslos `https`. Alles Übrige aus Punkt 2 bleibt: Vergleich als Ganzes, `Sec-Fetch-Site` nur `same-origin`, JSON, Cookie `__Host-flovu_operator` mit `Secure`.

- **Grund:** Browser behandeln `*.localhost` als sicheren Kontext und nehmen das `Secure`-Cookie mit `__Host-` dort auch ohne HTTPS an (in Chromium mit dem Browser-Test belegt). So lässt sich der ganze Anmeldeweg lokal und in der CI ohne Zertifikat prüfen.
- **Verworfen:** ein lokales Zertifikat für jeden Lauf — mehr bewegliche Teile, Aufwand in der CI.
- **Risiko:** Die Ausnahme darf im Betrieb nie greifen. Gegenmittel: vier Bedingungen zugleich, die Startprüfung, `NODE_ENV=production` im Produktions-Image, Tests für jeden Fall (`apps/api/test/operator/operator-expected-origin.test.ts`, `apps/api/test/operator/operator-local-origin.test.ts`).

**Betreiber-App.** Ergänzt Punkt 1: `apps/web-operator` ist eine eigene Browser-App **ohne Service Worker, ohne Manifest und ohne Browser-Speicher**. Der Server liefert sie nur unter dem Betreiber-Namen aus, aus dem Ordner `FLOVU_OPERATOR_STATIC_DIR` (Standard `apps/web-operator/dist`). Die Restaurant-App liefert er unter diesem Namen nie aus, auch dann nicht, wenn die Betreiber-App fehlt.

## Nachtrag 2026-12-10 (Protokoll mit Kunden-Kennung, Sitzungsprüfung)

Entschieden von Sirat (2026-12-10). Setzt [ADR 0069](0069-betreiber-bereich-abrechnung-und-provision.md) Nachtrag 2026-12-10 um, Migration 0060. Stufe unverändert [STACK].

**Kunden-Kennung.** Ergänzt Punkt 6: `operator_audit_log` bekommt die Spalte `customer_tenant_id` (uuid, leer erlaubt), die Kennung des Kunden-Restaurants. **Kein Fremdschlüssel:** Der Eintrag bleibt, wenn das Restaurant verschwindet. Die Spalte heißt bewusst nicht `tenant_id`, damit die Wächter (RLS-Katalog, Rechte-Matrix) das Protokoll weiter als reine Betreiber-Tabelle behandeln; es bekommt keine Policy nach `app.tenant_id`. Eingefügt wird weiter spaltenweise, jetzt `action`, `account_id`, `via` und `customer_tenant_id`.

**Handlungen.** Die Liste aus Punkt 6 wächst um `operator.price_list_versioned`, `operator.contract_versioned` und `operator.billing_details_changed`. Die beiden ersten **ersetzen** die Vorgabe `operator.price_list_changed` und `operator.contract_version_added` aus Punkt 6: Preisliste und Vertrag werden nie geändert, neue Fassungen werden nur angefügt, daher „versioned“. Die `operator.statement_*`-Handlungen bleiben Vorgabe für spätere Scheiben.

**Regel.** Die Kunden-Kennung ist genau bei `operator.contract_versioned` und `operator.billing_details_changed` Pflicht und bei allen anderen Handlungen verboten; die Preisliste gilt für alle Kunden und nennt keinen. Die Datenbank prüft das mit dem CHECK `operator_audit_log_customer_ck`, das Zod-Schema in `packages/schemas/src/operator-audit-action.ts` mit einer eigenen Form je Fall (Liste `OPERATOR_CUSTOMER_AUDIT_ACTIONS`). Ein Test vergleicht die Liste im CHECK der Handlungen mit der des Schemas; weitere Tests probieren jede Handlung des Schemas in ihrer erlaubten Form gegen die Datenbank.

**Kein Inhalt.** Das Protokoll hält weiter nur fest, **dass** etwas geändert wurde, bei Rechnungsdaten später auch, welche Feldnamen. Nie Inhalte: keine Beträge, Namen, Anschriften oder Bankdaten (Regel 8).

**Sitzungsprüfung.** Ergänzt Punkt 2: Die Prüfung je Anfrage ist ein eigener Baustein (`apps/api/src/operator/session-guard.ts`); jeder Betreiber-Bereich registriert seine Wege in einer eigenen Datei und muss ihn benutzen.

## Nachtrag 2026-12-11 (Notweg als Einstellung)

Entschieden von Sirat (2026-12-11). Legt die Form des Notwegs F4 aus Punkt 4 fest. Stufe unverändert [STACK].

**Entscheidung.** Der HTTPS-Weg des Betreiber-Namens läuft dauerhaft über eine eigene Erlaubnisliste `operator-allow` (Traefik `ipAllowList`), vor dem Bremstopf `limit-operator`. Vorgabe: alle Adressen erlaubt (`0.0.0.0/0`, `::/0`). Der Wert kommt als `FLOVU_OPERATOR_ALLOW` (CIDR-Einträge, durch Kommas getrennt) aus `server.env` und geht über Compose in die Umgebung des Türstehers; `fluvo.yml` setzt ihn per Template ein, jeden Eintrag in Anführungszeichen. Im Notfall trägt Sirat dort die eigene Adresse ein und erstellt den Türsteher neu, danach nimmt er die Zeile wieder heraus. Eine von Hand geschriebene Datei im Ordner der Wege gibt es nicht.

- **Nur eine fehlende Zeile bekommt die Vorgabe, eine leere nicht.** Compose mit `${FLOVU_OPERATOR_ALLOW-…}` ohne Doppelpunkt, im Template kein `default`. Die Skripte verweigern eine leere Zeile; käme sie an ihnen vorbei, schließt der Türsteher den Betreiber-Namen und öffnet ihn nie.
- **Zeichen- und Formprüfung im Skript** vor jedem Neuerstellen des Türstehers (Notweg-Handgriff, `deploy.sh`, `prepare-server.sh`): nur Ziffern, `a`–`f`, `A`–`F`, `.`, `:`, `/` und `,`; jeder Eintrag eine CIDR. Mit diesen Zeichen kann die YAML-Datei nicht brechen.
- **Mindest-Präfix in `server.env`:** IPv4 ab `/24`, IPv6 ab `/48`; ein `/0` oder ein vertipptes `/3` lehnen die Skripte ab, „alle erlaubt“ gibt es nur über die fehlende Zeile.
- **Kein IPv4 in IPv6-Schreibweise:** Einträge, die mit 80 Null-Bits und `ffff` beginnen (`::ffff:…` in jeder Schreibweise), wertet der Türsteher als IPv4 — `::ffff:0:0/96` wäre `0.0.0.0/0`. Die Skripte lehnen sie ab; IPv4 wird direkt eingetragen.
- **Abgleich mit Compose:** `deploy.sh`, `rollback.sh` und `recreate-proxy.sh` gleichen den geprüften Wert mit dem ab, den Compose dem Türsteher gäbe (`config --format json proxy`, ohne Zeile die Vorgabe), und brechen bei Abweichung ab, ohne Werte zu nennen. So zählt, was Compose liest, nicht ein Nachbau seines Parsers.
- **Rückroll prüft die Liste hart** wie `deploy.sh` (Form der Zeile, Zeichen, Präfix): `up` kann den Türsteher mit der geänderten `server.env` neu erstellen. Nur der Abgleich des Betreiber-Passworts mit `db.env` warnt dort, statt abzubrechen.
- **Prüfung im Template:** `fluvo.yml` ersetzt per `regexMatch` jeden Eintrag mit anderen Zeichen durch `255.255.255.255/32`, auf den kein Absender passt; so bricht auch ein Wert, der an den Skripten vorbeikommt, die YAML-Datei nicht und schließt.
- **Die Liste hängt nie an einem Restaurant-Weg.**

**Begründung.** Eine eigene Datei mit einem zusätzlichen Weg höherer Priorität öffnet bei Fehler: Ist ein Eintrag ungültig, verwirft Traefik Erlaubnisliste und Zusatzweg, der normale Betreiber-Weg bleibt, und der Betreiber-Name ist weiter für alle offen. Außerdem entfernt jeder Lauf von `prepare-server.sh` eine solche Datei still. Die dauerhafte Liste schließt bei Fehler: Ein ungültiger Eintrag legt den einzigen Betreiber-Weg still, die Restaurant-Wege bleiben. `server.env` übersteht den Tausch der Aufstellung. Bewegliche Teile: eine Middleware und eine Einstellung mehr, eine von Hand geschriebene Datei weniger.

**Verhältnis zu Punkt 4 und F4.** Der Notweg bleibt ein Handgriff ohne Code, vorübergehend und nur für den Betreiber-Namen. Die dauerhafte Liste schaltet ihn nicht dauerhaft ein, denn die Vorgabe lässt alle zu; die verworfene Alternative „feste Adress-Freigabe am Türsteher“ bleibt verworfen. Das Neuerstellen des Türstehers trennt die Restaurants wie bisher für einige Sekunden, weil er seine Wege nur beim Start liest. Zu „Was nicht geklärt ist“: Die genaue Zeile des Notwegs ist damit festgelegt; das einmalige Ausprobieren bleibt Abnahmekriterium von S2c.

**Server-Check.** `tools/server-check` erzwingt:

- Jeder HTTPS-Weg unter `FLOVU_OPERATOR_HOST` trägt `operator-allow`, vor `limit-operator`.
- Kein anderer Weg trägt `operator-allow`.
- `operator-allow` gibt es genau einmal; die Liste kommt nur aus dem Template, keine feste Adresse im Repo.
- Kein `ipStrategy` mit `depth` oder `excludedIPs` an der Liste: Es zählt die Socket-Adresse, nie eine mitgeschickte Angabe (ADR 0061 Punkt 2).
- Compose reicht `FLOVU_OPERATOR_ALLOW` an den Türsteher durch, mit der Vorgabe „alle erlaubt“ nur für eine fehlende Zeile.
- Kein zweiter HTTPS-Weg auf dem Betreiber-Namen ohne `operator-allow`, der den ersten über die Priorität umgehen könnte.
- `deploy/proxy/dynamic/fluvo.yml` gleicht der Server-Datei weiter bis auf die Bindung an die Domain.

**Am laufenden Türsteher belegt** (2026-12-11, Prüfaufbau `check:server-stack`): Ein Weg mit ungültiger CIDR wird verworfen (404), ein leerer Wert schließt ebenso, `splitList` zerlegt den Wert, und ein zeichengültiger falscher Eintrag trifft nur den Betreiber-Namen; die Restaurant-Adresse liefert weiter `{"ok":true}`.

**Am Testaufbau `check:server-stack` belegt (2026-12-12):** Traefik kennt `regexMatch` im Template; ein ungültiger, leerer oder mit YAML-Zeichen versehener Wert schließt den Betreiber-Namen (403 oder 404), eine fremde Adresse bekommt 403, die Restaurants antworten immer.

## Nachtrag 2026-12-14 (Betreiber geht in den Betrieb eines Kunden)

Entschieden von Sirat (2026-12-14). Stufe unverändert [STACK]. Einzelheiten [ADR 0075](0075-betreiber-zugriff-auf-kundenbetrieb.md).

- **Sitzungsart „Betreiber im Betrieb".** Eine eigene Sitzung, nur im Arbeitsspeicher, erkannt vom Restaurant-Auth-Hook neben dem normalen Cookie. Sie endet mit der Betreiber-Sitzung und läuft nach 15 min Leerlauf, spätestens 60 min absolut ab; je Betreiber-Konto ist höchstens ein Restaurant gleichzeitig offen.
- **Einmal-Ticket der Übergabe.** Für den Wechsel vom Betreiber- zum Restaurant-Namen dient ein Einmal-Ticket, nur als Hash im Arbeitsspeicher, Ablauf etwa 60 s, einmalig einlösbar. Sein Einlöse-Weg liegt **nicht** unter `/api/operator*` (den fängt auf dem Restaurant-Namen der leere Türsteher ab).
- **Erneute Code-Abfrage.** Vor dem Hineingehen wird der TOTP-Code erneut verlangt.
- **Protokoll.** Neue Handlungen `operator.customer_access_started` und `operator.customer_access_ended` im Betreiber-Protokoll (Kunden-Kennung Pflicht) für Beginn und Ende des Zugriffs; auf der Restaurant-Seite zusätzlich `operator.entered`/`operator.left` in `order_events`, damit der Inhaber den Zugriff sieht.

## Nachtrag 2026-12-16 (Protokoll: geänderte Feldnamen)

Entschieden von Sirat (2026-12-10), zusammen mit [ADR 0069](0069-betreiber-bereich-abrechnung-und-provision.md) Nachtrag 2026-12-16 (Schreibrecht). Stufe [STACK]. Ergänzt Punkt 6 und den Nachtrag 2026-12-10.

**Spalte.** `operator_audit_log` bekommt `changed_fields` (`text[]`, leer erlaubt): die Namen der geänderten Felder, **nie den alten oder neuen Wert** (Regel 8). Eingefügt wird weiter nur spaltenweise, jetzt auch `changed_fields` (Eintrag in `insertColumns` von `OPERATOR_TABLE_GRANTS`); kein Ändern, kein Löschen.

**Regel**, als CHECK und gleich im Zod-Schema:

- Pflicht genau bei `operator.billing_details_changed`, bei jeder anderen Handlung verboten, auch bei `operator.customer_access_started` und `operator.customer_access_ended`. Im Schema bekommt die Handlung dafür eine eigene Form. Die CHECKs für Handlung und Kunde (Stand Migration 0065) bleiben unverändert.
- Mindestens ein Name, nur aus einer festen Liste: die Felder aus ADR 0069 Nachtrag 2026-12-16 Punkt 9. Eine neue Liste braucht eine Migration; ein Test hält CHECK und Schema gleich.
- **Zwei getrennte CHECKs**, weil ein CHECK auch bei NULL durchlässt: `(action = 'operator.billing_details_changed') = (changed_fields is not null)` und `changed_fields is null or (array_ndims(changed_fields) is not distinct from 1 and changed_fields <@ array[…])`. Kein `array_length`. Doppelte Namen weist das Schema ab.

**Wann.** Genau eine Zeile je gespeicherter Änderung, in derselben Transaktion: beides oder keines. Das erste Anlegen nennt die gefüllten Felder. Speichern ohne Unterschied schreibt nichts. Die Schreibfunktion nimmt den Kunden einmal entgegen und benutzt ihn für Datenzeile und Protokoll.

**Grenzen.** Die Feldnamen verraten, welche Angaben ein Kunde hat, nicht deren Inhalt. Dass jede Änderung eine Zeile bekommt, sichern Schreibfunktion und Test, nicht die Datenbank.

**Im Bau zu belegen** (in einer Wegwerf-Datenbank nachgestellt): Ein leerer Eintrag in der Liste und ein leeres Feld scheitern am CHECK. In einer lokalen Datenbank können Testzeilen mit `operator.billing_details_changed` ohne Feldnamen liegen; dort scheitert die Migration, bis sie neu aufgesetzt ist. In der Produktion schreibt heute kein Code diese Handlung.
