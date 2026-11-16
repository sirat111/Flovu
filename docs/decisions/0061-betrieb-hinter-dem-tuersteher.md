# 0061 · Betrieb hinter dem Türsteher: Betriebsart, echte Absender-Adresse, Traefik, Bremsen

- **Status:** angenommen
- **Datum:** 2026-11-15
- **Stufe:** [STACK] — setzt ADR 0059 Frage 6 für AP-154 um. **Markierte Abweichungen:** (1) Ausnahme zu ADR 0035 D3 („ohne TLS nur Loopback“), (2) Traefik statt Caddy, entgegen dem Vorschlag in ADR 0059 Frage 6 und der Rahmung „Reverse-Proxy-/Caddy-Weg“ in ADR 0035 D3. Keine [FEST]-Entscheidung wird berührt: ein Programm, eine Datenbank, ein Deployment (Regel 1, begründet unten).
- **Entschieden von:** Sirat, 2026-11-15, mit der Freigabe des Plans für [AP-154](../arbeitspakete/AP-154-hinter-dem-tuersteher.md) — samt Traefik als neuer Abhängigkeit, HSTS-Dauer und Prüfung von außen als Kriterium von AP-156. Die Form unten legt der Architekt fest, soweit der Bau sie braucht.
- **Ändert:** [ADR 0035](0035-betriebsschale-auslieferung-https-csp-logger.md) D3, [ADR 0036](0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md), [ADR 0059](0059-pilot-betrieb-server-auslieferung-sicherung.md) Frage 6

## Anlass

Im Internet endet die Verschlüsselung am Türsteher (Reverse-Proxy, ein vorgeschaltetes Programm, das HTTPS annimmt und die Anfrage an fluvo weiterreicht). Heute verweigert `apps/api/src/server-env.ts` ohne eigene TLS-Dateien jede Adresse außer Loopback (ADR 0035 D3) — fluvo könnte hinter dem Türsteher also gar nicht starten. Und ohne `trustProxy` (Fastify-Einstellung: welchem Vorgänger die mitgeschickte Absender-Angabe geglaubt wird) sähe fluvo für alle Tablets und Drucker nur die Adresse des Türstehers: Alle Bremsen je Quelle (Anmeldung, `/health`, CloudPRNT) würden zu einer einzigen, und eine Flut aus einer Quelle sperrte alle Restaurants aus. ADR 0059 Frage 6 hat die Richtung entschieden („ausdrückliche Betriebsart“) und das Werkzeug dem Plan von AP-154 überlassen. Dazu kommen der Drossel-Teil von [Q52](../open-questions.md) und Audit-Befund E4-01 (Limit am Netzrand).

## Entscheidung

fluvo bekommt eine **zweite Betriebsart `proxy`**: Klartext nur im internen Netz und nur von **einer fest eingestellten Türsteher-Adresse**, der fluvo als Einziger die Absender-Angabe glaubt und als Einzigem überhaupt antwortet. Der Türsteher ist **Traefik** aus dem offiziellen Image, nur per Datei konfiguriert; er bremst am Netzrand grob in zwei Töpfen je Absender und setzt HSTS. Die feinen Bremsen bleiben in fluvo, die Lesewege der Übersicht kommen dazu (Q52). Ohne die neue Einstellung verhält sich fluvo genau wie heute.

## 1 · Betriebsart (Ausnahme zu ADR 0035 D3)

| Weg | Folgen |
|---|---|
| **A · eigene Betriebsart `proxy` (gewählt)** | Klartext nur in einem eng umrissenen Fall; kleine Änderung an der Start-Prüfung mit Tests. Die Loopback-Regel gilt in `direct` wörtlich weiter. |
| B · internes Zertifikat zwischen Türsteher und fluvo | D3 bleibt wörtlich. Zweites Zertifikat zu erneuern und zu verteilen, ohne Gewinn: der Verkehr verlässt den Server nicht. `trustProxy` braucht es trotzdem. |
| C · fluvo teilt das Netz des Türsteher-Containers und lauscht auf Loopback | keine neue Regel, aber beide Container hängen aneinander (Neustart des einen reißt den anderen mit), die Trennung der Netze aus ADR 0059 Frage 2 wird unscharf. `trustProxy` braucht es trotzdem. |

**Form:**

- `FLUVO_TRANSPORT` = `direct` (Standard, exakt wie heute) oder `proxy`.
- `FLUVO_TRUSTED_PROXY` = **genau eine** IP-Adresse. Abgewiesen werden: Bereich (`/24`), Liste, Rechnername, die unbestimmte Adresse `0.0.0.0` oder `::` (auch in IPv4-in-IPv6-Schreibweise).
- Start verweigert bei: `direct` mit gesetzter Türsteher-Adresse · `proxy` ohne Adresse · `proxy` mit TLS-Dateien · unbekanntem Wert von `FLUVO_TRANSPORT`. Die Meldung nennt nur Feldnamen (ADR 0035 D4).
- In `proxy` entfällt die Loopback-Pflicht für `FLUVO_HOST` (fluvo muss im Container auf der Netz-Schnittstelle lauschen). Gerade deshalb gilt Punkt 3.

Die Verwechslungs-Fälle werden abgewiesen statt still korrigiert: Wer eine Türsteher-Adresse setzt, aber `proxy` vergisst, glaubt sich geschützt, ist es aber nicht.

## 2 · Echte Absender-Adresse (Nachtrag zu ADR 0036)

- `trustProxy` vertraut **nur dem direkten Socket-Sprung** von der Türsteher-Adresse. Vergleich normalisiert: Schreibweise vereinheitlicht, `::ffff:a.b.c.d` gilt wie `a.b.c.d` (wie `ipThrottleKey` in `apps/api/src/throttle.ts`).
- Kommt die Anfrage nicht vom Türsteher, wird eine mitgeschickte Absender-Angabe (`X-Forwarded-For`) ignoriert. Pflicht des Türstehers bleibt, eine von außen mitgeschickte Angabe zu ersetzen, nicht zu verlängern (ADR 0059 Frage 6); fluvo nimmt ohnehin nur den Eintrag, den der Türsteher selbst angehängt hat.
- Ist der Wert vom Türsteher keine lesbare IP-Adresse: **400** und eine feste Logzeile **ohne den Wert** (Regel 8).
- `request.ip` ist im Proxy-Betrieb die Adresse aus der Kopfzeile des Türstehers; daran hängen alle bestehenden Bremsen je Quelle. Die Schlüssel kürzen IPv6 weiter auf das /64-Netz (vorhanden in `ipThrottleKey`).
- Die Adresse ist weiter nur Speicherschlüssel und steht in keiner Logzeile (ADR 0035 D5, ADR 0036 Nachtrag 2026-11-13).

## 3 · Nur der Türsteher darf mit fluvo reden

Im Proxy-Betrieb weist fluvo jede Anfrage ab, deren **Socket-Adresse** (nicht `request.ip`) weder die Türsteher-Adresse noch Loopback ist. Loopback bleibt für die Sonde im eigenen Container (`/api/health`, ADR 0059 Frage 9). Antwort **403** mit festem Inhalt, ohne Echo von Pfad, Adresse oder Kopfzeilen; Prüfung als erster Schritt jeder Anfrage, vor Drossel und Datenbank.

Grund: Ohne diese Sperre könnte jeder Container im selben Netz fluvo am Türsteher vorbei erreichen — ohne Bremse am Netzrand und mit einer Absender-Angabe, die fluvo zwar ignoriert, die aber alle Anfragen auf die Socket-Adresse des Nachbarn bündelt. Die Sperre hält auch, wenn die Aufstellung (AP-155) einmal falsch verdrahtet ist.

## 4 · Werkzeug: Traefik statt Caddy (Abweichung von ADR 0059 Frage 6)

| Weg | Folgen |
|---|---|
| **A · Traefik, offizielles Image (gewählt)** | kein eigener Bau: das Image wird nur per Digest (eindeutiger Fingerabdruck) festgeschrieben, wie schon das Node- und das PostGIS-Image. Bremse am Netzrand eingebaut, samt Kürzung von IPv6 auf /64 (Vorbehalt unten). Zertifikat automatisch. Einstellungen umständlicher als bei Caddy; bringt von Haus aus Dashboard, Docker-Anbindung und Versionsprüfung mit, die abgeschaltet werden müssen. |
| B · Caddy mit Zusatzmodul eines Dritten | einfachere Konfiguration, in ADR 0035 genannt. Die Bremse kommt aus einem Modul eines Dritten: ein selbst gebautes Image mit Bauwerkzeug, Versionspflege für Caddy und Modul, mehr Angriffsfläche in der Lieferkette. |

**Pflichten für Traefik:** nur Datei-Konfiguration aus `deploy/proxy/`; **kein Zugriff auf Docker** (kein Docker-Anbieter, kein eingebundener Docker-Socket, ADR 0059 Frage 11); **kein Dashboard, keine API**; **keine Versionsprüfung nach außen** und keine anonyme Nutzungsmeldung. Updates über den normalen Deploy-Weg, zuerst auf dem Testserver (ADR 0059 Frage 11).

**Briefing §4** nennt Caddy mit On-Demand-TLS für die Kundendomains der späteren Restaurant-Website. Das bleibt unberührt und wird mit der Website eigens entschieden; diese Wahl gilt für den Türsteher vor Tablet- und Drucker-Verkehr.

**Neue Abhängigkeit,** von Sirat freigegeben.

**Vorbehalt:** Dass die eingebaute Bremse IPv6 auf /64 kürzt, ist **nicht nachgeprüft**. Der erste rote Test des Türsteher-Schritts (AP-154 Schritt 2, `pnpm check:proxy`) belegt es am festgeschriebenen Image. Scheitert er, wird die Wahl Sirat neu vorgelegt — nicht still auf Caddy gewechselt, nicht ohne /64 weitergebaut.

## 5 · Bremse am Netzrand

Zwei getrennte Töpfe je Absender-Adresse (IPv6 je /64):

| Topf | Weg | Startwert (Vorschlag des Plans) |
|---|---|---|
| Drucker | `/api/cloudprnt` | Ø 2 je Sekunde, Spitze 20 |
| übriger Verkehr | alles andere | Ø 10 je Sekunde, Spitze 300 |

Getrennt, damit ein Tablet in einer Schleife nie den Drucker hinter derselben Adresse bremst und umgekehrt. **Alle Zahlen sind gekennzeichnete Startwerte**, keine Fakten; sie werden am Testserver nachgestellt. Die Bremse am Netzrand ist grob: sie hält eine einzelne Quelle auf, keine verteilte Flut. Die feinen Bremsen in fluvo bleiben und bleiben nötig (ADR 0059 Frage 6) — die Bremse am Netzrand **ergänzt** die prozesslokale Drossel aus ADR 0036 D2, sie ersetzt sie nicht.

## 6 · Port 80, HSTS, Protokolle des Türstehers

- **Port 80:** nur die Zertifikatsprüfung der Zertifikatsstelle und die Umleitung von Seitenaufrufen auf HTTPS. `/api/*` ohne HTTPS wird mit **403 abgelehnt, nicht umgeleitet** (ADR 0058, ADR 0059 Frage 5). Ehrliche Grenze: Hat ein falsch eingestellter Drucker seinen Schlüssel schon über Port 80 geschickt, ist er unterwegs offen gewesen; die Ablehnung sorgt dafür, dass so ein Drucker nie funktioniert und die Fehleinstellung auffällt, statt still weiterzulaufen.
- **HSTS** (der Browser nimmt die Adresse danach nur noch über HTTPS an) setzt der Türsteher, nicht fluvo: Testserver 1 Tag; Produktion 1 Jahr, sobald die Domain fest ist (Q60). Ohne Unter-Adressen (`includeSubDomains`), ohne Eintrag in die Vorladeliste der Browser (`preload`). Die Sicherheits-Header von fluvo (`apps/api/src/plugins/security-headers.ts`) kommen unverändert durch.
- **Protokolle:** Zugriffsprotokoll aus; Fehlerprotokoll nur auf Stufe Fehler; keine Absender-Adresse, Adresszeile oder Kopfzeile in einem Protokoll (Regel 8, ADR 0059 Frage 11). `pnpm check:proxy` prüft das für die provozierbaren Fälle.

## 7 · Herkunftsprüfung (ADR 0037 D4) bleibt, wie sie ist

Die Prüfung vergleicht weiter `Origin` mit der **rohen Kopfzeile `Host`**; der Türsteher reicht sie unverändert durch. Keine Änderung an der Prüfung. Für den Bau: Unter `trustProxy` folgen Fastifys `request.host`/`request.hostname` einer mitgeschickten `X-Forwarded-Host`-Angabe — die Prüfung liest deshalb weiter die rohe Kopfzeile, nie diese Felder.

## 8 · Lesewege der Übersicht (Drossel-Teil von Q52)

Die laut Q52 bisher ungedrosselten Lesewege bekommen zwei Töpfe, je Gerät, je Tenant und global, nach dem Muster aus ADR 0036 (Nachtrag 2026-10-23: Schlüssel `tenantId:deviceId`, 429 mit `Retry-After`, eigene Instanz je Topf):

| Topf | Wege (laut Q52) | Startwert je Minute (Vorschlag) |
|---|---|---|
| Bestellungen lesen | `GET /api/orders?view=…`, `/api/orders/:id`, `/api/orders/:id/history` | 120 / 1.200 / 12.000 |
| Stammdaten | `GET /api/menu`, `GET /api/delivery-places` | 60 / 600 / 6.000 |

Gekennzeichnete Startwerte, am Testserver nachzustellen.

## 9 · Prüfung von außen gehört zum ersten Deployment

Sie braucht Domain und Server-Aufstellung. AP-154 ist mit dem **lokalen Nachweis** fertig (`pnpm check:proxy` mit Docker). Die Prüfung von außen — echte Absender-Adresse für IPv4 und IPv6, echtes Zertifikat, Port 80, Protokolle auf dem Server — ist Abnahmekriterium von [AP-156](../arbeitspakete/AP-156-deploy-befehl.md).

## 10 · Abgrenzung

In AP-154 lauscht der Türsteher intern auf hohen Ports. Die Server-Aufstellung mit zwei Netzen, fester interner Türsteher-Adresse, Ports 80/443 und IPv6-Weiterleitung baut [AP-155](../arbeitspakete/AP-155-server-aufstellung.md). Nicht Teil: Meldeweg (AP-089), geteilte Drossel für mehrere Instanzen.

## Prüfung gegen die zehn Regeln und die Prüfliste

| Punkt | Ergebnis |
|---|---|
| Regel 1 · ein Monolith | eingehalten. Der Türsteher ist **Betrieb, kein zweiter fluvo-Dienst**: kein fluvo-Code, keine Fachlogik, kein Zustand, den fluvo braucht, keine eigene Datenbank. fluvo läuft in `direct` ganz ohne ihn. Er gehört zur selben Compose-Aufstellung, schon in ADR 0059 gezählt. Kein Redis: die Bremse am Netzrand lebt im Speicher des Türstehers. |
| Regel 2, 3, 4, 5, 7, 9 | nicht berührt. |
| Regel 6 · Mandantentrennung | keine neue Tabelle. Die neuen Töpfe der Lesewege schlüsseln mit der Tenant-ID aus der Sitzung; Zwei-Tenant-Test je gedrosseltem Weg. |
| Regel 8 · keine Personendaten in Logs | eingehalten — die Absender-Adresse steht in keinem Protokoll von fluvo oder Türsteher; unlesbarer Wert → Logzeile ohne Wert; 403 und 400 ohne Echo. |
| Regel 10 · Anbieter hinter Adaptern | eingehalten — fluvo kennt nur „ein Türsteher an Adresse X“ über Standard-HTTP und `X-Forwarded-For`; nichts im Code ist Traefik-eigen. Ein Wechsel betrifft nur `deploy/proxy/`. |
| Prüfliste 7 · Internetausfall | unverändert ADR 0013. |
| Prüfliste 8 · bewegliche Teile | kein neues Teil gegenüber ADR 0059 (der Türsteher war schon gezählt); neu ist das Image eines Dritten statt eines selbst gebauten. Zwei Einstellungen mehr in fluvo. |

## Folgen

- **Einfacher:** fluvo startet hinter dem Türsteher, ohne die Loopback-Regel für den lokalen Betrieb aufzuweichen; die Bremsen sehen den echten Absender; kein eigenes Proxy-Image zu bauen und zu pflegen.
- **Schwerer:** eine zweite Betriebsart muss getestet bleiben (Start-Prüfung, Sperre, `trustProxy`); Traefik-Konfiguration ist umständlicher, und jede Version muss erneut zeigen, dass Dashboard, Docker-Anbindung und Versionsprüfung aus sind.
- **Neue Abhängigkeit:** das offizielle Traefik-Image, per Digest festgeschrieben.
- **Kein neuer Unterauftragsverarbeiter:** Traefik läuft auf fluvos Server und sendet nichts nach außen. Das Image kommt aus einer **öffentlichen Registry** (Docker Hub), wie schon Node- und PostGIS-Image; sie sieht nur den Abruf des Servers, nie Kundendaten. Die Zertifikatsstelle ist in ADR 0059 schon geführt.

## Nachzuziehen (durch `doc-updater`, nicht in dieser Datei)

- **ADR 0035, D3:** ein Verweis-Satz — Ausnahme „Betriebsart `proxy`“ nach ADR 0061; dort auch „Wann neu bewerten / vor dem ersten Internet-Deployment“: TLS am Türsteher samt HSTS, Rate-Limits am Netzrand, `trustProxy` eng und /64 als erledigt durch ADR 0061 vermerken.
- **ADR 0036:** ein Verweis-Satz — die echte Absender-Adresse kommt im Proxy-Betrieb aus der Kopfzeile des Türstehers; die prozesslokale Drossel wird am Netzrand **ergänzt, nicht ersetzt** (dort steht unter „Wann neu bewerten“ noch „ersetzt“).
- **ADR 0059, Frage 6:** ein Verweis-Satz — Werkzeug Traefik nach ADR 0061; „Was nicht geklärt ist“: der Punkt Caddy/Traefik ist entschieden.
- **Q52:** Drossel-Teil der Lesewege entschieden (Punkt 8); `trustProxy`, /64 und Schutz am Netzrand nach dieser ADR; offen bleiben geteilte Drossel für mehrere Instanzen und der Idempotenz-Hinweis.
- **AP-154:** Kriterium „von außen durch den echten Türsteher geprüft“ nach AP-156 verschoben (Punkt 9); Werkzeug entschieden.
- **AP-156:** neues Kriterium „Prüfung von außen“ — steht dort bereits.
- Beim Bau: der Kommentar an `ipThrottleKey` (`apps/api/src/throttle.ts`, „kein `trustProxy`“) und die Hinweise an den Drossel-Standards in `apps/api/src/app.ts` passen nicht mehr.

## Wann neu bewerten

- Eine **zweite Programm-Instanz** → geteilte Drossel; Sperre und `trustProxy` für mehr als eine Türsteher-Adresse neu entscheiden.
- Die **Restaurant-Website mit Kundendomains** kommt → Türsteher für Kundendomains (Briefing §4: Caddy mit On-Demand-TLS) eigens entscheiden; ob ein oder zwei Türsteher.
- Der **Vorbehalt zu IPv6 /64** scheitert am festgeschriebenen Image → Werkzeug Sirat neu vorlegen.
- Die Startwerte der Bremsen bremsen echten Betrieb am Testserver oder im Piloten → nachstellen.
- Drucker werden über das Internet statt aus dem Restaurant-Netz angebunden, oder mehrere Restaurants teilen sich eine Adresse → Drucker-Topf neu bemessen (ADR 0058 „Wann neu bewerten“).

## Was nicht geklärt ist

- Ob Traefiks eingebaute Bremse IPv6 auf /64 kürzt (Vorbehalt, Punkt 4).
- Ob Traefiks Fehlerprotokoll auf Stufe Fehler in seltenen, lokal nicht provozierbaren Fällen doch eine Adresse schreibt; zu prüfen auf dem Server (AP-156).
- Wie viele Geräte eines Restaurants hinter einer Adresse sitzen. Der Startwert des Drucker-Topfs (Ø 2/s ≈ 120 je Minute) liegt unter der inneren Stufe je Quelle in fluvo (300 je Minute, ausgelegt auf zehn Drucker hinter einer Adresse). Für wenige Drucker reicht er; die Bremse am Netzrand soll aber gröber sein als die innere — beim Nachstellen am Testserver prüfen.
- `/cloudprnt-setting.json` (Abfrage des Druckers beim Start, außerhalb `/api`) fällt in den Topf „übriger Verkehr“ und wird auf Port 80 umgeleitet, nicht abgelehnt. fluvo liefert dort nur 404 und prüft keinen Ausweis; ob der Drucker bei dieser Abfrage trotzdem seinen Schlüssel mitschickt, ist nicht geprüft (Gerätetest, AP-129).
- Ablage der Zertifikatsdatei des Türstehers (enthält den privaten Schlüssel des Zertifikats) auf dem Server: enge Rechte, Teil der Aufstellung in AP-155.
