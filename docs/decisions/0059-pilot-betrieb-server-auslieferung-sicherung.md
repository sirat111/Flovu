# 0059 · Pilot-Betrieb im Internet: Server, Auslieferung, Adresse, Sicherung

- **Status:** angenommen
- **Datum:** 2026-11-14
- **Stufe:** [STACK] — setzt Briefing §4 „Hosting“ für den ersten Internet-Betrieb um. **Zwei Empfehlungen weichen von [STACK] ab** und sind unten so markiert: Hoster (netcup statt Hetzner) und Auslieferung (Docker Compose mit eigenem Befehl statt Coolify oder Kamal). Keine [FEST]-Entscheidung wird berührt: ein Programm, eine Datenbank, ein Deployment (Regel 1).
- **Entschieden von:** Sirat, 2026-11-14 — allen elf Empfehlungen zugestimmt, auch den beiden Abweichungen von [STACK]
- **Gegengelesen:** `security-reviewer` und `compliance-guard` (2026-11-14), Befunde eingearbeitet

## Anlass

Tablet und Drucker im Restaurant erreichen fluvo nur über einen Server im Internet. Heute läuft fluvo nur auf Sirats Rechner, gesichert wird von Hand auf dieselbe Platte (Audit E5-01), nach einem Absturz startet nichts von selbst (E5-03). [AP-149](../arbeitspakete/AP-149-pilot-betrieb-server.md) verlangt eine Vorlage; die Einrichtung folgt in [AP-151](../arbeitspakete/AP-151-pilot-betrieb-einrichten.md) (Scheiben AP-152 bis AP-159). Berührt sind [ADR 0035](0035-betriebsschale-auslieferung-https-csp-logger.md) (Liste „vor dem ersten Internet-Deployment“), [ADR 0036](0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md) (Drossel in einem Prozess), [ADR 0056](0056-ereignis-weg-zu-modulen.md), [ADR 0013](0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md) sowie Q10, Q32, Q52, Q60, Q66, Q76, Q87.

## Entscheidung

fluvo läuft auf **einem gemieteten Server in Deutschland** mit drei Containern (Türsteher, fluvo-Programm, Datenbank), ausgeliefert per **Docker Compose und einem eigenen Deploy-Befehl**, dazu ein kleiner **Testserver**. Gesichert wird automatisch, verschlüsselt und an einen **zweiten Ort**; Rhythmus und Ort sind Einstellungen (Q87). Ein **Wächter von außen** meldet Ausfälle. Die Empfehlungen je Frage stehen unten; Sirat hat ihnen am 2026-11-14 zugestimmt. Offen bleiben die Wahl der Anbieter für Sicherungsspeicher und Wächter, der Rhythmus der Sicherung (Q87) und die Domain (Q60).

## Überblick

| # | Frage | Empfehlung |
|---|---|---|
| 1 | Hoster | netcup Root-Server, Standort Deutschland — **Abweichung von [STACK]** |
| 2 | Datenbank | auf demselben Server, im internen Netz; kein TLS dorthin (Q32), bei verwalteter DB Pflicht |
| 3 | Auslieferung | Docker Compose + eigener Befehl — **Abweichung von [STACK]**; Images in der GitHub-Registry |
| 4 | Testserver | ja, klein, beim selben Hoster, nur Testdaten |
| 5 | Domain und Zertifikat | eigene Domain, je Umgebung eine Unter-Adresse, Zertifikat automatisch am Türsteher |
| 6 | Hinter dem Türsteher | ausdrückliche Betriebsart, `trustProxy` nur für die feste Türsteher-Adresse, grobe Bremse am Türsteher |
| 7 | Geheimnisse | eine Datei je Server mit engen Rechten, Kopie in Sirats Passwort-Manager |
| 8 | Sicherung | regelmäßige Abzüge, verschlüsselt, zweiter EU-Anbieter; Rhythmus und Ort als Einstellung |
| 9 | Neustart und Wächter | Neustart-Regel von Docker, Sonde `/api/health`, Wächter-Dienst von außen |
| 10 | Datenbank-Umbauten | nur im Deploy-Befehl außerhalb der Öffnungszeit, mit kurzer Sperrfrist |
| 11 | Zugänge, Härtung, Protokolle | Zwei-Faktor-Anmeldung auf allen Konten, Agenten ohne Zugang zur Produktion, gehärtete Container, begrenzte Protokolle |

---

## 1 · Ort des Servers (Hoster)

Beide Anbieter stehen in Deutschland. Die Angaben zu netcup sind hier nicht nachgeprüft.

| Weg | Folgen |
|---|---|
| **A · netcup Root-Server** (feste, nicht geteilte Rechenkerne, Nürnberg, zugesagte Verfügbarkeit 99,9 %, monatlich kündbar) | deutlich günstiger je Leistung. Kein eigenes Sicherungs-Produkt (nur Schnappschüsse), kein Lastverteiler, Wachsen ist umständlicher. Weicht von [STACK] ab. |
| **B · Hetzner Cloud** (Standort Deutschland ausdrücklich wählen) | wie im Briefing. Größerer Server per Knopfdruck, Lastverteiler, Speicher für Dateien, Abrechnung nach Stunden (Testserver nur bei Bedarf). 2026 mehrfach teurer geworden, für Neukunden teils nur begrenzt bestellbar. |
| C · zwei Hoster (Produktion bei A, Testserver bei B) | nutzt je die Stärke, aber zwei Verträge, zwei AVV, zwei Bedienwege. |

**Empfehlung: A, netcup.** Begründung: fluvo wächst auf absehbare Zeit nur, indem *ein* Server größer wird (ein Prozess, Drossel im Prozess nach ADR 0036). Lastverteiler und Rechenzuwachs per Knopf braucht der Pilot nicht. Das fehlende Sicherungs-Produkt wiegt wenig, weil fluvo die Datenbank ohnehin selbst sichert und den zweiten Ort bewusst *bei einem anderen Anbieter* hat (Frage 8) — Hetzners eigener Speicher wäre dafür nicht unabhängig genug. Der Wechsel zu einem anderen Hoster ist derselbe Ablauf wie die Ernstfall-Übung (neuer Server aus der Sicherung) und bleibt damit geübt. Vor der Bestellung prüfen: AVV verfügbar, Standort Deutschland, Rettungs-Zugang (Konsole) vorhanden. Will Sirat beim Briefing bleiben, ist B gleichwertig tragfähig. Ein späterer Wechsel von Hoster, Speicherort oder Wächter ist ein Wechsel des Unterauftragsverarbeiters: Er wird dem Restaurant vorab nach AVV angekündigt, erst danach wird umgezogen.

**Folge für die Pakete:** AP-152 und AP-159 bestellen beim gewählten Hoster; die Anleitung bleibt hoster-neutral (nur Linux, Docker, Firewall auf dem Server selbst). Bei A ersetzt der Schnappschuss kein Backup.

## 2 · Datenbank: auf demselben Server oder verwaltet

| Weg | Folgen |
|---|---|
| **A · Container auf demselben Server** | wie lokal: PostGIS, zwei Rollen (`fluvo_app`, `fluvo_migrator`), RLS, `pnpm db:backup`/`db:restore-check` laufen unverändert. Kein weiterer Dienstleister. Sichern, Aktualisieren der Datenbank-Software und Überwachen liegen bei fluvo. |
| B · verwalteter Dienst eines EU-Anbieters | Sicherung mit Rückkehr zu jedem Zeitpunkt und Updates macht der Anbieter. Neuer Unterauftragsverarbeiter mit allen Personendaten; PostGIS und eigene Rollen ohne Umgehung der Zeilen-Sicherheit müssen dort gehen; Verbindung übers Netz, TLS Pflicht; ein weiterer Vertrag. |

**Empfehlung: A.** Weniger bewegliche Teile, kein weiterer Vertrag, die vorhandenen Werkzeuge greifen.

**Q32 eingeordnet:** TLS schützt eine Verbindung gegen Mitlesen auf dem Weg. Im internen Docker-Netz *desselben* Servers verlässt der Verkehr den Rechner nie; wer dort mitlesen kann, hat den Server ohnehin übernommen und käme auch an die Geheimnis-Datei. Das stimmt nur, wenn der aus dem Internet erreichbare Türsteher nicht im selben Netz hängt; ein übernommener Container könnte sonst den Verkehr der Nachbarn mitlesen. **Vorschlag: begründeter Verzicht auf TLS**, unter fünf Bedingungen: (1) die Datenbank veröffentlicht keinen Port, auch nicht auf dem Server selbst; (2) zwei getrennte Netze — eines für Türsteher und Programm, ein rein internes für Programm, Datenbank, Sicherungs- und Umbau-Schritt; der Türsteher ist nie im Datenbank-Netz; (3) die Datenbank lässt Programm-, Umbau- und Sicherungsrolle nur per `scram-sha-256` aus dem internen Netz zu, den Superuser nur innerhalb ihres eigenen Containers, alles andere wird abgelehnt; (4) Türsteher und Programm laufen ohne das Recht, rohen Netzverkehr zu lesen; (5) Programm und Datenbank liegen auf demselben Server — ein zweiter Server heißt TLS als Pflicht. Die TLS-Einstellungen kommen trotzdem als Umgebungsvariablen in `packages/db/src/pool.ts` (heute fehlen sie), damit Weg B ohne Umbau möglich bleibt — dann mit Prüfung des Zertifikats, nicht nur Verschlüsselung. Gegenlesen durch `security-reviewer` (AP-155).

**Folge:** AP-155 baut A und hält Q32 fest. Bei Weg B entfiele die Datenbank aus der Aufstellung, AP-157 würde kleiner, Q90 bekäme einen Anbieter mehr.

## 3 · Auslieferung und Registry

| Weg | Folgen |
|---|---|
| A · Coolify | Web-Oberfläche auf dem Server, holt Zertifikate selbst, Sicherung per Klick. Bringt eine eigene Verwaltungs-Anwendung mit eigener Datenbank und eigenem Zwischenspeicher auf den Server: mehr Teile, eine zusätzliche Anmeldeseite im Internet (Angriffsfläche), Geheimnisse liegen in Coolify. |
| B · Kamal | Befehl vom eigenen Rechner per SSH, Wechsel ohne Unterbrechung, Geheimnisse aus dem Passwort-Manager. Braucht Ruby, auf Windows nur über Umwege (WSL oder Container); die Datenbank als Nebendienst ist dort schwach unterstützt; braucht eine Registry. |
| **C · Docker Compose + eigener Deploy-Befehl** | eine Datei beschreibt die drei Container, ein Befehl im Repo führt den Ablauf aus (sichern → prüfen → umbauen → starten → Lebenszeichen → bei Fehler zurück). Kurze Unterbrechung von Sekunden bis wenigen Minuten, deshalb nur außerhalb der Öffnungszeit. Den Ablauf schreibt und testet fluvo selbst. |

Jarvis' Einschätzung geprüft und bestätigt: Für einen Server und ein Programm reicht C. Ein Wechsel ohne Unterbrechung lohnt im Piloten nicht — Updates laufen außerhalb der Öffnungszeit, Tablets erkennen die kurze Störung (ADR 0045), der Drucker fragt einfach wieder, und eine kurze Überlappung zweier Prozesse ist ohnehin abgesichert (ADR 0056). Coolifys Oberfläche wäre der einzige Teil, der aus dem Internet eine Anmeldung annimmt, ohne zu fluvo zu gehören.

**Empfehlung: C — Abweichung von [STACK]** (Briefing nennt Coolify oder Kamal). Der Befehl läuft auf dem Server; Sirat stößt ihn mit einer SSH-Zeile an. „Bei Fehler zurück“ heißt nur: die vorige Fassung des Programms starten. **Die Datenbank wird nie automatisch zurückgespielt** — das würde Ereignisse still entfernen (Regel 7) und ist eine Entscheidung von Hand (Frage 8). Ausgeliefert wird nach Digest (dem eindeutigen Fingerabdruck eines Images), nicht nach Namen. Die CI hat keinen Zugang zum Server; der Server holt sich die Images.

**Registry** (Lager für die fertigen Pakete):

| Weg | Folgen |
|---|---|
| **a · GitHub Container Registry, privat** | GitHub ist schon im Einsatz (Code, CI); das Image entsteht dort, wo `pnpm check` lief. Der Server liest mit einem Nur-Lese-Schlüssel. Images enthalten keine Personendaten und keine Geheimnisse — dann ist GitHub hier kein Auftragsverarbeiter für Kundendaten. |
| b · Image auf dem Server selbst bauen | keine Registry, aber auf dem Server läuft dann nicht genau das Geprüfte, und Bauwerkzeuge liegen im Betrieb. |
| c · eigene Registry | ein bewegliches Teil mehr, ohne Gewinn. |

**Empfehlung: a.** Bedingung für AP-153: Kunden-Ordner von `pnpm onboard`, Testdaten und `.env*` kommen nie ins Image (Ausschlussliste, Prüfung in der CI). In die Registry schiebt nur der CI-Lauf auf `main`; der Lese-Schlüssel des Servers hat ein Ablaufdatum. GitHub sitzt in den USA: Abzüge, Kunden-Ordner und Produktionsprotokolle gelangen nie dorthin, weder ins Repo noch in CI-Ausgaben oder die Registry.

**Folge:** AP-153 baut das Image und legt es nach grünem `pnpm check` in die Registry. AP-155 schreibt die Compose-Datei, AP-156 den Befehl. Bei A oder B fiele AP-156 kleiner aus, AP-152 bekäme die Einrichtung des Werkzeugs dazu.

## 4 · Testserver zusätzlich

| Weg | Folgen |
|---|---|
| **A · ja, dauerhaft, klein, beim selben Hoster** | jede Fassung läuft zuerst dort; AP-152 bis AP-158 können vor der Rechtsprüfung fertig werden; dieselbe Anleitung wie Produktion. Laufende Kosten, ein Server mehr zu pflegen. |
| B · nur bei Bedarf anlegen | günstiger, aber jedes Mal Einrichtung; bei monatlicher Abrechnung kaum Ersparnis. |
| C · kein Testserver, nur lokal | am wenigsten Teile; Fehler in Proxy, Zertifikat, Deploy und Sicherung zeigen sich dann zuerst beim Piloten. |

**Empfehlung: A.** Ein kleiner Server ohne feste Kerne genügt. **Auf dem Testserver nie echte Kunden- oder Pilotdaten**, nur Testdaten (`pnpm seed`); das gilt auch für den Kunden-Ordner von `pnpm onboard`. Eigene Geheimnisse, eigene Unter-Adresse, keine Zugänge zur Produktion. Liegen Test und Produktion unter derselben Domain, gelten sie für den Browser als dieselbe Seite; die Trennung hängt dann allein an der Herkunftsprüfung (ADR 0037). Sicherer ist eine eigene Domain für den Test.

**Folge:** AP-152 richtet ihn ein, AP-153 bis AP-158 laufen dort, AP-159 wiederholt die Anleitung für Produktion.

## 5 · Domain und Zertifikat für Tablet und Drucker

Tablet und Drucker rufen dieselbe Adresse auf: das Tablet die App, der Drucker per CloudPRNT die Abholroute (AP-129). Die Adresse wird in **jedem Drucker von Hand eingetragen** — sie muss deshalb lange gleich bleiben.

| Weg | Folgen |
|---|---|
| **A · eigene Domain, je Umgebung eine Unter-Adresse** (z. B. `app.` und `test.`), Zertifikat holt der Türsteher selbst (Let's Encrypt) | stabil, beim Hoster-Wechsel nur ein DNS-Eintrag. Hängt an der Markenprüfung (Q60): ändert sich der Name, müssten alle Drucker umgestellt werden. |
| B · markenneutrale Betriebs-Domain nur für Geräte | unabhängig von Q60; der Name im Browser des Tablets ist dann nicht „fluvo“. |
| C · Rechnername des Hosters | keine Domain nötig, aber bei jedem Umzug neue Adresse in jedem Drucker. Verworfen. |

Ein vorgeschalteter Dienst, der den Verkehr entschlüsselt (Schutz-/Beschleunigungsdienst), ist verworfen: er sähe alle Personendaten.

**Empfehlung: A**, wenn Q60 vor der Bestellung der Domain geklärt ist; sonst B. Domain-Anbieter und Zertifikatsstelle sehen keine Kundendaten (nur Domainnamen). Rechnernamen bleiben neutral (`app.`, `test.`) und nennen nie ein Restaurant, weil Zertifikate öffentlich verzeichnet werden. DNS läuft ohne Proxy-Funktion und mit einem CAA-Eintrag (nur die gewählte Zertifikatsstelle darf ausstellen). Auf Port 80 gibt es nur die Zertifikatsprüfung und die Umleitung von Seitenaufrufen; `/api/*` ohne HTTPS wird abgelehnt, damit der Drucker-Schlüssel nie unverschlüsselt reist (ADR 0058).

**Nicht geklärt:** ob der Star TSP143IV der Zertifikatskette von Let's Encrypt vertraut. Am Gerät prüfen (AP-129/AP-002), bevor die Domain fest in Drucker eingetragen wird.

**Folge:** AP-152 legt die Test-Adresse an, AP-154 das Zertifikat, AP-159 die Produktions-Adresse im Drucker.

## 6 · fluvo hinter dem Türsteher (Reverse-Proxy)

Heute verweigert der Server ohne eigenes Zertifikat jede Adresse außer dem eigenen Rechner (`apps/api/src/server-env.ts`, Regel „ohne TLS nur Loopback“). Im Internet endet die Verschlüsselung am Türsteher.

| Weg | Folgen |
|---|---|
| **A · ausdrückliche Betriebsart „hinter Türsteher“** | Klartext nur im internen Netz, nur wenn die Adresse des Türstehers eingestellt ist; `trustProxy` genau auf diese eine Adresse (feste Adresse im internen Netz, kein ganzer Bereich). Ohne Einstellung gilt die heutige Regel unverändert. Kleine Code-Änderung mit Tests. |
| B · internes Zertifikat zwischen Türsteher und fluvo | Loopback-Regel bleibt wörtlich; zusätzliche Zertifikate zu erneuern, ohne Gewinn auf demselben Rechner. |
| C · fluvo teilt das Netz des Türsteher-Containers und lauscht auf Loopback | keine neue Regel nötig, aber die beiden Container hängen aneinander (Neustart des einen reißt den anderen mit); `trustProxy` braucht es trotzdem. |

**Empfehlung: A.** Dazu, aus ADR 0035 und Audit E4-01:
- **Bremse am Netzrand:** Der Türsteher begrenzt Anfragen je Absender grob, bevor sie fluvo erreichen. Grob deshalb, weil alle Geräte eines Restaurants meist hinter *einer* öffentlichen Adresse sitzen (Router) und der Drucker alle paar Sekunden fragt; auch Handys im Mobilfunk teilen sich Adressen. Die feinen Bremsen bleiben in fluvo (ADR 0036) und bleiben nötig: die Bremse am Netzrand hilft nur gegen eine einzelne Quelle, nicht gegen eine verteilte Flut. Die Bremsschlüssel kürzen IPv6 auf das /64-Netz.
- **Echte Absender-Adresse:** Der Türsteher muss für IPv4 und IPv6 die echte Adresse sehen; Docker kann sie in der Standard-Einstellung verdecken, dann teilen sich alle eine Bremse. Das wird von außen geprüft. Der Türsteher ersetzt die Absender-Angabe (vertraut keiner mitgeschickten) und reicht den Rechnernamen unverändert durch, sonst bricht die Herkunftsprüfung (ADR 0037). In dieser Betriebsart startet fluvo nur, wenn die Türsteher-Adresse eingestellt ist.
- **Werkzeug für den Türsteher:** Caddy (in ADR 0035 genannt, Zertifikat automatisch) braucht für die Bremse ein Zusatzmodul eines Dritten, also ein selbst gebautes Image mit festgeschriebener Version; Traefik bringt beides mit, ist aber umständlicher einzustellen. Vorschlag Caddy mit Modul; endgültig im Plan von AP-154.
- HSTS (der Browser nimmt danach nur noch HTTPS an) am Türsteher für die echte Domain; die bestehenden Sicherheits-Header bleiben. Keine Absender-Adresse im Log, auch nicht in den Zugriffs- und Fehlermeldungen des Türstehers (Frage 11).

**Folge:** AP-154 baut A samt Tests (gefälschte Absender-Angabe wird ignoriert, zwei Absender getrennt gebremst).

## 7 · Geheimnisse je Umgebung

| Weg | Folgen |
|---|---|
| **A · eine Datei je Server** außerhalb des Images, nur für den Betriebs-Nutzer lesbar | einfach, passt zu Compose und zur heutigen Start-Prüfung (Zod). Wer den Server übernimmt, liest sie — gilt für jeden Weg auf demselben Server. |
| B · Geheimnisverwaltung des Deploy-Werkzeugs (Coolify-Oberfläche, Kamal-Geheimnisse) | hängt an Frage 3; bei Weg C nicht vorhanden. |
| C · externer Geheimnis-Dienst | neuer Dienstleister, ein Teil mehr. Verworfen. |

**Empfehlung: A, je Container getrennt.** Das Programm bekommt nur den Zugang der Laufzeitrolle `fluvo_app` und seine eigenen Schlüssel, nie den Superuser- oder Umbau-Zugang. Sonst könnte ein Einbruch ins Programm die Trennung der Restaurants und das Ereignis-Protokoll umgehen (Regeln 6 und 7). Der Umbau-Zugang lebt nur im Umbau-Schritt des Deploy-Befehls, der Sicherungslauf hat seinen eigenen Zugang. Test und Produktion bekommen getrennt erzeugte Werte (AP-159). Eine Kopie liegt in Sirats Passwort-Manager; der Schlüssel zum Öffnen der Sicherungen liegt getrennt davon (Frage 8). Nichts davon im Repo, in der CI-Ausgabe oder im Protokoll des Deploy-Befehls.

**Betreiber-Zugang:** Befehle wie `pnpm onboard` laufen auf dem Server in einem kurzlebigen Container aus demselben Image. Es wird kein Datenbank-Port geöffnet, auch nicht für einen SSH-Tunnel, und Produktions-Zugangsdaten liegen nie auf Sirats Rechner. Kunden-Ordner werden hochgeladen und danach gelöscht. Der Betreiber-Schlüssel für Einladungen bleibt in Produktion ungesetzt; die Route ist damit aus dem Internet geschlossen. Die Betreiber-Skripte arbeiten heute nur gegen den eigenen Rechner und brauchen dafür eine kleine Code-Änderung (AP-155).

**Folge:** AP-155 legt die Dateien je Container an, prüft die Rechte und baut den Betreiber-Container; AP-156 gibt keine Werte aus.

## 8 · Sicherung (Q87)

**Rhythmus und zweiter Ort bleiben Einstellungen.** Den Rhythmus klärt die Steuerberaterin, den Ort Sirat. Gebaut wird so, dass jede Antwort zu Abstand und Ort ohne Umbau passt; verlangt Q87 Verluste unter dem kleinsten Abstand, kommt Weg B als eigene Scheibe.

**Art der Sicherung:**

| Weg | Folgen |
|---|---|
| **A · regelmäßige Abzüge** (`pg_dump`, wie `pnpm db:backup`) | vorhanden und geprüft. Verlust bis zum letzten Abzug; der Abstand ist einstellbar (täglich, stündlich in der Öffnungszeit, …). |
| B · laufende Mitschrift der Datenbank (Änderungsprotokoll fortlaufend wegschreiben, Rückkehr zu jeder Minute) | Verlust nur Minuten; neues Werkzeug, mehr Teile, schwierigere Rückspiel-Probe. |
| C · Schnappschuss des Hosters | nicht unabhängig (gleicher Anbieter), für eine laufende Datenbank nicht verlässlich. Nur vor Betriebssystem-Updates, nach wenigen Tagen löschen (enthält die Datenbank unverschlüsselt). |

**Zweiter Ort:**

| Weg | Folgen |
|---|---|
| **a · verschlüsselter Speicher bei einem zweiten EU-Anbieter** (mit AVV) | automatisch, unabhängig vom Hoster. Neuer Unterauftragsverarbeiter (Q87). Der Speicher führt Versionen und sperrt abgelegte Stände für eine Mindestdauer gegen Überschreiben und Löschen; der Zugang des Servers darf nur neu anlegen. Die Ablaufregel setzt Sirat mit einem eigenen Zugang, der nicht auf dem Server liegt — sonst zerstört ein Angreifer mit dem Server auch die Sicherungen. Die Sperrdauer bleibt unter der Höchstdauer aus Q10. |
| b · verschlüsselter Datenträger bei Sirat | kein Dienstleister. Das Abholen braucht Sirats Rechner oder Handarbeit, fällt also leicht aus. |

**Empfehlung: A + a**, Start mit täglichem Abzug und einem vor jedem Deploy, bis die Steuerberaterin antwortet; B erst, wenn Q87 kürzere Verlustzeiten verlangt. Verschlüsselt wird mit einem Schlüsselpaar: der Server kennt nur den Schlüssel zum Verschließen, den zum Öffnen hat nur Sirat. Ein übernommener Server kann alte Sicherungen dann nicht lesen. Der Öffnungsschlüssel liegt an zwei Orten, getrennt von den Server-Geheimnissen (Passwort-Manager und offline verwahrt, z. B. versiegelt); alte Schlüssel bleiben, solange damit verschlossene Sicherungen existieren. Der Abzug läuft aus einem eigenen Container ohne Zugriff auf Docker und wird schon beim Schreiben verschlossen.

**Prüfen, melden, üben:**
- **Rückspiel-Probe:** nachts auf dem Produktions-Server in eine Wegwerf-Datenbank, **nie auf dem Testserver** (wie `pnpm db:restore-check`). Sie prüft Inhalt und Rechte (Zeilen-Sicherheit aktiv, `fluvo_app` darf auf `order_events` weder ändern noch löschen), nicht nur die Datei; die Prüf-Kopie wird danach verworfen, auch nach einem Abbruch. Unverschlüsselte Abzüge bleiben nicht auf dem Server liegen. Weil der Server die Sicherung nicht öffnen kann, prüft er den Abzug vor dem Verschließen und danach, dass die abgelegte Datei vollständig angekommen ist. Das Öffnen der Datei am zweiten Ort prüft die Ernstfall-Übung.
- **Alarm:** Fehlschlag erzeugt eine Nachricht an Sirat. Jeder erfolgreiche Lauf meldet sich beim Wächter (Frage 9); bleibt die Meldung aus, alarmiert der Wächter — so fallen auch ausgebliebene Läufe auf.
- **Ernstfall-Übung:** einmal vor dem Pilot (AP-157), danach in festem Abstand: neuer Server, letzte Sicherung, App läuft; Dauer und möglicher Verlust messen. Übung mit echten Daten nur auf einem Wegwerf-Server beim vertraglich gebundenen Hoster; geöffnet wird dort, nie auf einem Arbeitsrechner. Danach Server und Schnappschüsse löschen. Nach einem vermuteten Einbruch wird ein Stand von davor genommen.
- **Löschfristen:** Sicherungen enthalten Personendaten. Die Höchstdauer ist eine Einstellung und folgt Q10 (Anwalt); nach einem Rückspielen werden Löschungen über ein personenfreies Register nachgeholt (Q45). Das Register liegt **unabhängig von der Datenbank-Sicherung** am zweiten Ort (nur anfügen, nur interne IDs) und wird vor dem Start von fluvo angewendet — in derselben Datenbank ginge es beim Rückspielen mit verloren. Ohne Register keine echten Kundendaten (AP-088, AP-157, AP-159). Das gilt auch für Hoster-Schnappschüsse.
- **Nach einem Rückspielen (Vorschlag):** Bestellungen seit dem Abzug fehlen in der Datenbank, stehen aber auf Bon oder Papier. Deshalb wird ein System-Ereignis mit der Lücke angefügt (nichts wird geändert oder gelöscht), die Bestellnummern springen über den höchsten möglicherweise gedruckten Wert (Q69), und die Lücke steht in einem Vorfall-Protokoll außerhalb der Datenbank. Wie Belege aus der Lücke nachzuerfassen sind, klärt die Steuerberaterin (Q87).

**Folge:** AP-157 baut Zeitplan, Verschlüsselung, Ablage, Ablaufregel, Alarm; braucht von Sirat den Ort samt AVV. Ein neues Verschlüsselungswerkzeug auf dem Server ist eine neue Abhängigkeit (Rückfrage im Plan).

## 9 · Neustart, Sonde, Wächter von außen

**Neustart:**

| Weg | Folgen |
|---|---|
| **A · Neustart-Regel von Docker** („immer, außer von Hand gestoppt“), Docker startet mit dem Server | einfach. Docker startet einen Container neu, wenn das Programm endet — nicht, wenn es nur hängt (die Sonde markiert ihn dann nur als „ungesund“). |
| B · zusätzlicher Helfer-Container, der „ungesunde“ Container neu startet | fängt Hänger ab, braucht aber Vollzugriff auf Docker (gleichbedeutend mit Vollzugriff auf den Server). Verworfen. |
| C · Systemdienste des Betriebssystems statt Docker-Regel | zweite Steuerung neben Compose. Verworfen. |

**Empfehlung: A.** Zusätzlich (E5-04): Der Start bricht ab, wenn die Datenbank nicht erreichbar ist oder Migrationen fehlen — Docker versucht es dann erneut, der Wächter meldet es. Die Sonde der Container und der Deploy-Befehl nutzen `/api/health` (berührt die Datenbank, ADR 0035 Nachtrag).

**Wächter von außen:**

| Weg | Folgen |
|---|---|
| **A · Überwachungsdienst eines EU-Anbieters** | ruft `/api/health` jede Minute, prüft das Ablaufdatum des Zertifikats, nimmt die Meldungen der Sicherung entgegen, benachrichtigt per Mail oder Handy. Neuer Unterauftragsverarbeiter, sieht aber nur Adresse und Antwortstatus. |
| B · Testserver überwacht Produktion | kein neuer Dienst; fallen beide Server zugleich aus (gleicher Hoster), meldet niemand etwas, und für die Nachricht braucht es trotzdem einen Versanddienst. |
| C · zeitgesteuerter Lauf in GitHub | kein neuer Dienst, aber zeitlich unzuverlässig (Verzögerungen). Höchstens als zweites Netz. |

**Empfehlung: A.** Voller Datenträger meldet ein kleiner Lauf auf dem Server auf demselben Weg wie die Sicherung (Meldung bleibt aus → Alarm). Fehlermeldungen aus Programm und Tablet sind nicht Teil davon (Q52, Q76, AP-089). Im Ausfall arbeitet das Restaurant auf Papier (ADR 0013); der Notfallplan in AP-158 sagt Sirat, was er prüft und wann er zurückrollt. Er deckt auch den Verdacht auf Datenpanne oder Einbruch: Restaurant unverzüglich informieren (Frist und Inhalt nach AVV), Zugänge von Geräten und Druckern widerrufen, Vorfall festhalten. Meldungen an den Wächter enthalten nur Status und Zeit, nie Programmausgaben; die Melde-Adressen sind Geheimnisse. Fehlermeldungen aus dem Programm (AP-089) sind Voraussetzung für AP-159.

**Folge:** AP-155 setzt Neustart-Regel und Sonde, AP-158 richtet den Wächter ein, AP-157 hängt die Meldung der Sicherung daran.

## 10 · Datenbank-Umbauten im Betrieb (Q66)

drizzle-kit führt jede Migration in einer Transaktion aus; ein neuer Index sperrt dabei kurz das Schreiben auf die Tabelle.

| Weg | Folgen |
|---|---|
| **A · Umbau nur im Deploy-Befehl außerhalb der Öffnungszeit**, mit kurzer Sperrfrist (`lock_timeout`) für den Umbau-Zugang | einfach. Beim Piloten-Bestand dauert ein Index Sekunden. Die Sperrfrist lässt einen Umbau sauber scheitern, statt alle Schreibzugriffe hinter sich warten zu lassen. |
| B · große Indizes ohne Sperre (`CREATE INDEX CONCURRENTLY`) als eigener Schritt außerhalb der Transaktion | kein Stillstand auch bei großem Bestand; ein zweiter Migrationsweg neben drizzle-kit. |
| C · Umbau in mehreren Schritten für Wechsel ohne Unterbrechung | nur nötig bei Wechsel ohne Unterbrechung. Für den Piloten zu viel. |

**Empfehlung: A**; B, sobald ein Umbau auf dem Testserver mit realistisch großer Testmenge spürbar lange sperrt. Regel für alle Migrationen: Die vorige Programmfassung muss mit der umgebauten Datenbank noch laufen (nur hinzufügen, nichts umbenennen oder entfernen in einem Schritt). Sonst gibt es nach einem Umbau kein Zurückrollen ohne Rückspielen der Sicherung — mit Verlust seit dem Abzug. Eingecheckte Migrationen bleiben unverändert (git.md).

Umbauten laufen in einem eigenen kurzlebigen Container mit dem Umbau-Zugang; der Programm-Container kennt ihn nicht. Damit der Start fehlende Migrationen erkennt, darf `fluvo_app` den Migrationsstand nur lesen.

**Folge:** AP-155 legt den Weg fest, AP-156 baut Sperrfrist und Rückroll-Grenze in den Befehl.

## 11 · Zugänge, Härtung, Protokolle

Aus dem Gegenlesen. Keine Wahl zwischen Wegen, sondern Grundsätze, die für alle Fragen oben gelten.

- **Konten:** Hoster, Domain, GitHub, Sicherungsspeicher und Wächter gehören Sirat und haben Zwei-Faktor-Anmeldung. Über Hoster-Konto (Rettungszugang, Schnappschüsse) und Domain (gültiges Zertifikat für eine umgeleitete Adresse) kommt man an alle Daten.
- **Agenten haben keinen Zugang** zu Produktions-Server oder Produktions-Daten. Den Deploy-Befehl startet Sirat.
- **Zugang zum Server:** nur mit Schlüssel, kein Passwort, kein direkter Root-Zugang, eigener Betriebs-Nutzer, getrennte Schlüssel für Test und Produktion.
- **Container:** ohne Root, mit den geringsten nötigen Rechten und Speichergrenzen. Kein Container bekommt Zugriff auf Docker selbst. Nur der Türsteher öffnet Ports; das prüft die CI.
- **Updates:** Betriebssystem automatisch, Neustart nur in einem Fenster außerhalb der Öffnungszeit. Datenbank, Türsteher und Programm-Basis werden regelmäßig und bei Sicherheitsmeldungen über den normalen Deploy-Weg erneuert, zuerst auf dem Testserver. Die Uhr des Servers wird abgeglichen (Zertifikate, Bremsen, Zeitstempel im Ereignis-Protokoll).
- **Protokolle:** Türsteher ohne Absender-Adresse, Adresszeile und Kopfzeilen, auch in Fehlermeldungen. Docker-Protokolle in Größe und Anzahl begrenzt. Protokolle des Servers mit Adressen (Anmeldungen, Firewall) haben eine kurze, feste Aufbewahrung als Einstellung (Q10). Wo Protokolle liegen und wie lange, steht im Verarbeitungsverzeichnis.
- **Vor echten Kundendaten:** Aus den Fragen 2 und 6 bis 11 wird die Anlage „technische und organisatorische Maßnahmen“ zum AVV abgeleitet. Es gelten die Voraussetzungen aus AP-159 (AVV mit dieser Anlage und der Liste der Unterauftragsverarbeiter, Verarbeitungsverzeichnis, DSFA, Löschweg AP-088 samt Register).

**Folge:** AP-152 (Konten, Zugang, Updates), AP-155 (Container, Protokolle), AP-159 (Voraussetzungen).

---

## Prüfung gegen die zehn Regeln und die Prüfliste

| Punkt | Ergebnis |
|---|---|
| Regel 1 · ein Monolith, eine DB, ein Deployment | eingehalten — ein Programm-Container, eine Datenbank; Türsteher und Zeitplan sind Betrieb, kein zweiter Dienst von fluvo. Kein Redis (Coolify mit eigenem Zwischenspeicher wäre auf dem Server ein Fremdkörper). |
| Regel 2, 3, 4, 5, 7, 9 | nicht berührt. Umbauten ändern nie bestehende Ereignisse (Regel 7). |
| Regel 6 · Mandantentrennung | Programm läuft nur mit `fluvo_app`, Umbauten nur mit `fluvo_migrator`; Rückspiel-Probe prüft RLS. Durchgesetzt dadurch, dass der Programm-Container keinen anderen Datenbank-Zugang kennt (Frage 7). |
| Regel 8 · keine Personendaten in Logs | keine Absender-Adresse im Log von Türsteher und fluvo; Sicherungen verschlüsselt, nie im Log; Wächter sieht keine Personendaten. |
| Regel 10 · Anbieter hinter Adaptern | Hoster, Speicher und Wächter sind über Standards angebunden (Docker, S3-Schnittstelle, HTTP-Abruf) und austauschbar. |
| Internetausfall (Prüfliste 7) | unverändert ADR 0013: Papier, Bon wird nachgedruckt. |
| Bewegliche Teile (Prüfliste 8) | neu: ein Server (plus Testserver), Türsteher, Zeitplan, drei Dienstleister (Hoster, zweiter Speicherort, Wächter). Bewusst weggelassen: Deploy-Plattform, verwaltete DB, eigene Registry, Helfer mit Docker-Vollzugriff. |

## Unterauftragsverarbeiter

| Dienst | Sitz | Sieht Kundendaten? | Frage |
|---|---|---|---|
| Hoster | Deutschland | Produktion: ja, alle · Test: nein (nur Testdaten), gleicher Vertrag | Q90 |
| Zweiter Sicherungsort | EU | ja, verschlüsselt und für ihn nicht zu öffnen | Q87, Q90 |
| Wächter-Dienst | EU | nein: Status, Zeit und technische Kennungen ohne Restaurant- oder Personenbezug (Nachtrag 2026-11-15, ADR 0060); ob trotzdem ein AVV nötig ist, klärt der Anwalt | Q90 |
| GitHub (Code, CI, Registry) | USA | nein, solange nie Abzüge, Kunden-Ordner oder Produktionsprotokolle dorthin gelangen | Q90 |
| Zertifikatsstelle (Let's Encrypt) | USA | nein; Rechnernamen werden öffentlich verzeichnet | keine |
| Domain-Anbieter | offen | nein (nur Domainname, DNS ohne Proxy) | keine |
| Passwort-Manager von Sirat | offen | nein, aber Zugangsschlüssel zur Produktion | Q90 |
| Kanal für Alarm-Nachrichten, falls nicht der Wächter selbst | offen | nein, nur feste Alarmtexte | Q90 |
| Fehlermeldedienst (Sentry), falls gewählt | EU-Region | personenfrei gedacht | Q52, Q76 — hier nicht entschieden |

## Betrachtete Alternativen

Je Frage oben in den Tabellen. Verworfen über alle Fragen hinweg: Microservices oder mehrere Programm-Instanzen (Regel 1, ADR 0036), ein vorgeschalteter Dienst, der den Verkehr entschlüsselt (sähe Personendaten), Kopien echter Daten auf dem Testserver.

## Folgen

- **Einfacher:** ein Ablauf für Update, Zurückrollen und Umzug; jede Fassung erst auf dem Testserver; Ausfälle und fehlende Sicherungen fallen Sirat auf, bevor das Restaurant sie meldet.
- **Schwerer:** fluvo pflegt Server, Datenbank-Software und Deploy-Befehl selbst; Updates nur außerhalb der Öffnungszeit.
- **Nachgezogen:** Briefing §4 „Hosting“. **Noch nachzuziehen:** ADR 0035 „Wann neu bewerten“ (Punkte als erledigt durch AP-154/155 vermerken), AP-152 bis AP-159 mit der jeweiligen Wahl.

## Nachtrag 2026-11-14

Sirat hat einen Server bei netcup bestellt und den AVV abgeschlossen; Unterauftragnehmer von netcup ist Anexia. Der Server dient **zunächst als Testserver** (Sirat: „erst hier testen“) und trägt nur Testdaten. Vor echten Kundendaten entscheidet Sirat, ob er neu aufgesetzt zum Produktions-Server wird oder ein zweiter dazukommt (AP-152); Frage 11 gilt in beiden Fällen.

## Nachtrag 2026-11-15

Fehlermeldungen aus Programm und Tablet-App laufen ebenfalls über den Wächter ([ADR 0060](0060-fehler-meldeweg-ohne-sentry.md)). Frage 9 sagte: „nur Status und Zeit“ und „Fehlermeldungen … sind nicht Teil davon“ — beides ist damit überholt. Die Fehlernachricht trägt nur Status, Zeit und feste technische Kennungen ohne Bezug zu Restaurant oder Person (Fehlerart, Stelle im Programm, Fassung, Anzahl, Meldungs-Kennung); Tenant-, Bestell-, Ereignis- und Geräte-ID bleiben im Protokoll auf dem Server (Sirat 2026-11-15). Die Einstufung des Wächters „sieht keine Kundendaten“ bleibt; der Zustellweg zu Sirat (Mail, Push) trägt dieselben Inhalte.

## Nachtrag 2026-11-16

[ADR 0062](0062-sicherung-zugang-ort-zeitplan.md) setzt Frage 8 für den Bau um (Sirat, 2026-11-16). **Frage 2 Bedingung 2:** zu den zwei Netzen kommen ein **Sicherungs-Netz** (nur Datenbank und Sicherungs-Container) und ein **Proben-Netz** (nur Sicherungs-Container und Wegwerf-Probe). **Bedingung 3:** Die Sicherungsrolle `fluvo_backup` (nur lesend, `BYPASSRLS`) meldet sich nur aus dem Sicherungs-Netz an; die Superuser-Regel „nur im eigenen Container" gilt für die Datenbank der Anwendung — die Wegwerf-Probe hat ihren eigenen Superuser übers Proben-Netz. **Frage 8:** „nie auf dem Testserver" heißt, nie eine Produktions-Sicherung auf dem Testserver zu öffnen; der Testserver probt seine eigenen Testdaten mit eigenem Schlüssel. Das Löschregister und die Schritte nach einem Rückspielen gehören zu AP-088 bzw. zum Folge-Paket AP-165.

**Frage 5 (Sirat, 2026-11-16, [ADR 0063](0063-produktname-flovu.md)):** Der Produktname heißt jetzt „flovu“, der Anwalt hat ihn freigegeben; Q60 ist beantwortet. Damit gilt **Weg A** mit einer flovu-Domain (AP-152).

## Nachtrag 2026-11-16 (zweiter)

Fragen 2, 7, 9, 10, 11 für den Bau umgesetzt in [ADR 0064](0064-server-aufstellung-und-deploy-befehl.md) (Netz `migrate` für die Umbau-Rolle zusätzlich).

## Nachtrag 2026-11-17 — Wächter gewählt (Frage 9)

Sirat hat zwei Dienste gewählt: **Healthchecks.io** (Sitz Lettland, Server in Deutschland) nimmt Lebenszeichen der Sicherung, den Plattenfüllstand und die Fehlernachrichten aus [ADR 0060](0060-fehler-meldeweg-ohne-sentry.md) an — Text im POST-Body, je Signal eine eigene Melde-Adresse; **updown.io** (Sitz Frankreich, DPA vorhanden) ruft `/api/health` ab und meldet ablaufende Zertifikate. Verworfen: ein eigener Uptime Kuma (zweiter Server, Pflegeaufwand für einen Betreiber allein). Beide sind neue Unterauftragsverarbeiter (Q90); Healthchecks.io hat keinen DPA veröffentlicht, Sirat fragt an. Die Push-Zustellung aufs Handy über Apple bzw. Google ist erlaubt (Sirat 2026-11-17), weil Nachrichten nur Status, Zeit und technische Kennungen ohne Restaurant- oder Personenbezug tragen (ADR 0060).

## Nachtrag 2026-11-17 — Test- und Produktions-Adresse unter derselben Domain (Fragen 4 und 5)

Sirat hat entschieden, dass der Testserver unter einer **Unter-Adresse derselben Domain** läuft (`test.flovu.de`), Produktion später z. B. `app.flovu.de` — **keine eigene Test-Domain** (Frage 4 hatte die als sicherer genannt). Folge: Test und Produktion sind für den Browser **dieselbe Site**. Statt getrennter Domain diese Gegenmaßnahmen (umgesetzt in [ADR 0064](0064-server-aufstellung-und-deploy-befehl.md), AP-156):

- Das Sitzungs-Cookie ist **host-only mit Präfix `__Host-`** — ein Testserver kann der Produktion kein Cookie unterschieben.
- Das Programm nimmt nur seinen eigenen Rechnernamen an (`FLOVU_PUBLIC_HOST`; fremder Host → 421).
- Die Herkunftsprüfung (Frage 6, ADR 0037) weist eine Nachbar-Adresse ab (fremder Origin → 403, auch bei `Sec-Fetch-Site: same-site`).

## Wann neu bewerten

- Ein Server reicht nicht mehr, oder es braucht eine zweite Programm-Instanz → Hoster-Ausbauweg, geteilte Drossel, Lastverteiler neu prüfen.
- Q87 verlangt kürzere Verlustzeiten als der Abzugs-Abstand → laufende Mitschrift (Frage 8, Weg B).
- Updates müssen in der Öffnungszeit möglich sein (mehrere Restaurants mit verschiedenen Zeiten) → Wechsel ohne Unterbrechung, Umbau in Schritten.
- Ein Umbau sperrt auf dem Testserver spürbar lange → Q66 Weg B.
- Die Datenbank zieht vom Server weg → TLS Pflicht (Q32).
- fluvo kassiert oder bindet eine TSE an (ADR 0033, Q2) → Sicherung und Rückspielen neu bewerten.
- Die Marke ändert sich (Q60) oder der Drucker vertraut dem Zertifikat nicht → Frage 5.

## Was nicht geklärt ist

- Ob der Star TSP143IV der Zertifikatskette von Let's Encrypt vertraut (Gerätetest).
- Die Angaben zu netcup und zu Hetzners Bestellbarkeit stammen aus Sirats Recherche und sind hier nicht nachgeprüft; ebenso, welche Anbieter für zweiten Speicherort und Wächter einen AVV anbieten.
- Ob Caddy mit Zusatzmodul oder Traefik der bessere Türsteher ist (Plan von AP-154).
- Wie viele Geräte eines Restaurants hinter einer Adresse sitzen; davon hängt die Höhe der Bremse am Netzrand ab.

## Was Sirat entschieden hat (2026-11-14: allen zugestimmt)

1. **Hoster:** netcup (Abweichung vom Briefing) oder Hetzner — Empfehlung netcup.
2. **Datenbank:** auf demselben Server, ohne TLS im internen Netz (Q32) — Empfehlung ja.
3. **Auslieferung:** Docker Compose mit eigenem Befehl (Abweichung vom Briefing) statt Coolify oder Kamal; Images in der privaten GitHub-Registry — Empfehlung ja.
4. **Testserver:** ja, klein, nur Testdaten — Empfehlung ja.
5. **Domain:** eigene Domain nach Q60, sonst markenneutral — Empfehlung: Q60 vor dem Kauf klären.
6. **Hinter dem Türsteher:** ausdrückliche Betriebsart mit Bremse am Netzrand — Empfehlung ja.
7. **Geheimnisse:** Datei je Server, Kopie im Passwort-Manager — Empfehlung ja.
8. **Sicherung:** Abzüge, verschlüsselt, zweiter EU-Anbieter; Ort wählt Sirat, Rhythmus die Steuerberaterin — Empfehlung: Start täglich plus vor jedem Deploy.
9. **Wächter:** Überwachungsdienst eines EU-Anbieters — Empfehlung ja; Anbieter wählt Sirat.
10. **Umbauten:** nur außerhalb der Öffnungszeit, mit Sperrfrist (Q66) — Empfehlung ja.
11. **Zugänge, Härtung, Protokolle:** die Grundsätze aus Frage 11, darunter „Agenten ohne Zugang zur Produktion“ — Empfehlung ja.

## Nachtrag 2026-11-19 · Ernstfall-Übung keine Voraussetzung für den Pilot

Sirat hat entschieden: Die Ernstfall-Übung auf einem eigenen, frischen Server (Frage 8, „einmal vor dem Pilot“) ist **keine Voraussetzung** für den Pilotbetrieb mehr; sie wird später nachgeholt, danach in festem Abstand. Belegt ist bis dahin: Zurückspielen in eine leere Datenbank mit allen Prüfungen bei jedem Lauf von `pnpm check:restore`, Holen vom zweiten Ort und Öffnen mit dem echten Schlüssel auf dem Testserver (AP-157, 2026-11-19); die Reihenfolge steht in `docs/betrieb-ernstfall.md`. In Kauf genommen: Die Einrichtung eines frischen Servers unter Zeitdruck und die Dauer bis zum Wiederanlauf sind ungeübt und ungemessen.

## Nachtrag 2026-11-20 · Kunden-Ordner als Strom statt Upload (Frage 7)

Der Satz „Kunden-Ordner werden hochgeladen und danach gelöscht“ unter Frage 7 (Betreiber-Zugang) ist durch [ADR 0057](0057-speisekarte-import.md) Nachtrag 2026-11-20 präzisiert (Sirat, 2026-11-20): Der Ordner wird nicht hochgeladen, sondern als eine Zeile über die Standardeingabe an den Betreiber-Container übergeben und dort nie als Datei abgelegt.

## Nachtrag 2026-11-20 · Testserver wird neu aufgesetzt zum Produktions-Server (Fragen 4, 8, 9, 11) — Entwurf

**Entschieden (Sirat, 2026-11-20):** Es kommt kein zweiter Server. Der bisherige Testserver wird Produktions-Server. Dafür wird sein Betriebssystem neu installiert und er wird nach `docs/entwicklung.md` „Einmalig auf einem neuen Server“ neu aufgesetzt. Verworfen: Umbenennen, denn der OVH-Speicher lässt sich nicht umbenennen und die Geheimnisse und Zugänge der Testphase wären dann die der Produktion. Ebenfalls verworfen: Umwidmen ohne Neuinstallation, denn es lässt Reste, die sich nicht nachweisbar entfernen lassen, und spart keinen Aufwand. Der Betriebs-Nutzer bekommt eine uid ungleich 1000, die Firewall bremst SSH mit `ufw limit 22/tcp` (AP-159). Vor dem Wechsel läuft die Vorführung von AP-185 noch auf dem Testserver, mit erfundenen Daten. Die Produktions-Adresse ist `app.flovu.de`. Reihenfolge der Handgriffe: [betrieb-wechsel-produktion.md](../archiv/betrieb-vor-start/betrieb-wechsel-produktion.md).

**Frage 8:** Der Sicherungsspeicher bleibt bei OVH, aber als neuer Speicher mit neuen Zugängen und einem neuen age-Schlüsselpaar. Die Zugänge des Test-Speichers werden sofort gelöscht, der Test-Speicher selbst, sobald seine Sperre von 14 Tagen abgelaufen ist.

**Frage 9:** Für Sicherung, Fehler, Platte und Löschregister gibt es neue Prüfungen bei Healthchecks.io mit neuen Melde-Adressen. updown.io wird auf die neue Adresse umgestellt.

**Frage 4:** Ab dem Wechsel gilt Weg C („kein Testserver, nur lokal“). In Kauf genommen: Fehler am Netzrand, beim Zertifikat und beim Hoster zeigen sich zuerst in Produktion; ob ein Umbau spürbar lange sperrt (Frage 10), fällt nur noch lokal oder im Deploy-Protokoll auf.

**Frage 11, „zuerst auf dem Testserver“:** An seine Stelle treten lokale Wegwerf-Aufstellungen (`pnpm check:server-stack`, `pnpm check:deploy`, `pnpm check:restore`). Ein Deploy läuft nur im Wartungsfenster und mit Zurückrollen.

**Frage 11, „Agenten ohne Zugang“:** In der Testphase lag der Server-Schlüssel im ssh-agent von Sirats Windows-Konto und war damit auch für Agenten-Shells erreichbar. Für Produktion gilt deshalb: ein eigener Schlüssel mit Passphrase, nicht im ssh-agent (`IdentityAgent none`, `IdentitiesOnly yes`).

**Offen, entscheidet Sirat:**

- Ein Wegwerf-Server beim Hoster für riskante Änderungen (Hauptversion der Datenbank, Türsteher, Dateien auf dem Server, Firewall, OVH-Richtlinien), nur für die Probe angelegt und danach gelöscht.
- Ein eigenes Windows-Konto für den Betrieb, in dem kein Agent läuft.
- Holen vom zweiten Ort und Öffnen sind nur für den Test-Speicher und den alten Schlüssel belegt (Nachtrag 2026-11-19); ob das nach dem Aufsetzen einmal mit erfundenen Daten wiederholt wird.
