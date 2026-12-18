# 0075 · Betreiber geht in den Betrieb eines Kunden (voller Zugriff)

- **Status:** entschieden (Sirat, 2026-12-14); Q116 (Recht) und Q112 (Aufbewahrung) offen
- **Datum:** 2026-12-14
- **Stufe:** [STACK] für die Bauform. **Berührt [FEST]:** die Auslegung von Regel 6 (Mandantentrennung) und den Geist von ADR 0069 Entscheidung 8 („Betreiber sieht keine Gästedaten"). Entschieden von Sirat am 2026-12-14 (Abschnitt 8).
- **Entschieden von:** Sirat (2026-12-14). Fest: **voller Zugriff** (wie der Inhaber, auch schreibend), nicht „nur ansehen" (2026-12-14, „Weg C"), und die sechs Punkte aus Abschnitt 8 — jeweils wie empfohlen entschieden.

## Anlass

AP-222: Sirat will aus dem Betreiber-Bereich (`apps/web-operator`, eigener Rechnername, ADR 0071) in die Restaurant-App (`apps/web-staff`) eines Kunden gehen und dort handeln wie der Inhaber. Das steht quer zu ADR 0069: Dort hat die Rolle `fluvo_operator` **kein** Recht auf Restaurant-Tabellen, und Betreiber-Code benutzt nie `withTenant`. Offene Rechtsfrage Q116 (Anwalt).

## Grundprinzip (hält Regel 6)

Der schreibende Zugriff läuft **nicht** über `fluvo_operator`, sondern über den **normalen Restaurant-Weg**: `withTenant(X)`, Rolle `fluvo_app`, RLS wie bei jeder Inhaber-Anfrage. `fluvo_operator` bekommt also **kein neues Recht** auf Restaurant-Tabellen. Neu ist nur eine Sitzungsart, die den Restaurant-Auth-Hook (`apps/api/src/plugins/auth.ts`) veranlasst, `request.auth` mit `tenantId=X`, `role='owner'` und einem Akteur `operator:<Konto-ID>` zu füllen — ohne Geräte-Token des Kunden. Downstream ist alles identisch zu einer Inhaber-Sitzung; RLS trennt A von B.

## 1 · Übergabe zwischen den zwei Rechnernamen

Beide Namen sind für den Browser dieselbe Site, aber `__Host-`-Cookies sind je Name getrennt (ADR 0071). Ein Wert muss hinüber, ohne in URL, Verlauf, Referrer oder Log zu landen.

| Variante | Dafür | Dagegen |
|---|---|---|
| **A · Einmal-Ticket per Formular-POST (gewählt)** | Betreiber-Name erzeugt ein Einmal-Ticket; die Betreiber-App schickt es als selbst-absendendes Formular (POST, JSON im Body) an einen Restaurant-Weg, der es gegen ein `__Host-`-Cookie tauscht und per 303 in die App leitet. Ticket nie in URL/Referrer (`Referrer-Policy: no-referrer`), einmalig, kurzlebig, nur als Hash. | ein Austausch-Weg mehr |
| B · Wert im URL-Fragment (`#…`) | Fragment geht nie zum Server, nicht in den Referrer | steht im Verlauf, im JS lesbar — schwächer |
| C · zweites Fenster + `postMessage` | kein Austausch-Weg | zwei Fenster, mehr bewegliche Teile |

**Ticket:** 32 Byte Zufall, nur als Hash im **Arbeitsspeicher** (wie die Betreiber-Sitzungen, Regel 1), gebunden an Betreiber-Konto + genau ein Restaurant + Zweck, Ablauf ~60 s, beim Einlösen gelöscht. **Wichtig:** Der Restaurant-Weg darf **nicht** unter `/api/operator*` liegen — den fängt auf dem Restaurant-Namen schon der leere Türsteher ab (ADR 0071). Eigener Pfad, z. B. `/api/staff-access/redeem`.

## 2 · Sitzungsart „Betreiber im Betrieb"

Eine **eigene** Sitzungsart, keine Nachahmung einer Person des Restaurants (kein `users`-/`devices`-Eintrag des Kunden). Ablage wie die Betreiber-Sitzung **nur im Arbeitsspeicher** (Hash → Betreiber-Konto + `tenant_id`), erkannt vom Restaurant-Auth-Hook neben dem normalen Cookie. Dauer kürzer als die 24 h des Kunden: Leerlauf 15 min, absolut 60 min. **Endet** bei Abmelden, Ablauf, Ende der Betreiber-Sitzung (im selben Prozess gekoppelt), gesperrtem/abgeschaltetem Betreiber-Konto und bei jedem Einspielen/Neustart. Kein Geräte-Token nötig.

## 3 · Wer ist der Handelnde

Neuer Akteur `operator:<Konto-ID>` in `ActorSchema` und neue Art `operator` in `HistoryActorKindSchema` (`packages/schemas/src/actor.ts`); `actorOf` in `auth.ts` liefert für diese Sitzung den Betreiber-Akteur statt `user:…`. In `order_events` steht der Betreiber damit erkennbar und ohne Namen (die Konto-ID ist kein Gästedatum). `fluvo_app` kann die ID nicht zum Namen auflösen (keine Rechte auf `operator_accounts`) — gewollt: der Inhaber sieht „der Betreiber", nicht Interna.

**Nicht erlaubt trotz „wie der Inhaber" (Sperrliste, entschieden):** PINs setzen/zurücksetzen, Personen anlegen/deaktivieren, Geräte registrieren/widerrufen, Einladungen; Löschläufe und Fristen (Kundendaten löschen, Einwilligung widerrufen, Aufbewahrung ändern); Kassen-/Abrechnungshandlungen (`recordCollection`, `settleShift`, `confirmSettlement`, `closeBusinessDay`). Grund: Erstere sind ein Dauer-Hintertür-Risiko, Letztere machen „wer hat kassiert?" rechtlich (Q116) und für TSE später unklar. Durchsetzung serverseitig an der Route, nicht nur in der Oberfläche.

## 4 · Protokoll (beides)

- **Betreiber-Protokoll** `operator_audit_log` (ohne `tenant_id`, aber mit `customer_tenant_id`, ADR 0071 Nachtrag 2026-12-10): neue Handlungen `operator.customer_access_started` / `operator.customer_access_ended`, Kunden-Kennung Pflicht. Felder nur Konto, Restaurant, Zeit — keine Gästedaten.
- **Restaurant-Seite** `order_events` (unter `withTenant(X)`, damit der Inhaber es sieht): neue Arten `operator.entered` / `operator.left`, `order_id` null, Akteur `operator:<id>`, keine Gästedaten.
- Aufbewahrung: Verweis Q112.

## 5 · Mandantentrennung / Pflicht-Tests

Regel 6 bleibt, weil der Weg der normale `fluvo_app`/`withTenant`-Weg mit RLS ist. Pflicht: Zwei-Tenant (Zugriff für A liest/schreibt nichts in B), abgelaufenes Ticket, fremdes Ticket (A-Ticket öffnet B nicht), wiederverwendetes Ticket (einmalig), `fluvo_operator` weiterhin ohne Recht auf Restaurant-Tabellen (bestehender `operator-isolation`-Test unverändert), jede Sperrlisten-Handlung abgewiesen.

## 6 · Risiken (ehrlich)

- **Generalschlüssel:** Ein gekapertes Betreiber-Konto schreibt jetzt in **jedes** Restaurant. Minderung: **erneute TOTP-Abfrage unmittelbar vor dem Hineingehen** (entschieden; deckt sich mit ADR 0071 „Wann neu bewerten"), höchstens **ein** Restaurant gleichzeitig je Konto, optional eine Meldung an den Wächter bei Auffälligkeit. Die Sperrliste (Punkt 3) begrenzt den Schaden.
- **Fehlklick** landet in Küche und unveränderlichem Audit-Trail. Minderung: Hinweisbalken durchgehend, klare Betreiber-Zuschreibung, destruktive Handlungen ohnehin gesperrt.
- **Rechtslage offen (Q116):** Der Betreiber sieht beim Handeln Gästedaten — das weicht den Geist von ADR 0069 Entscheidung 8 auf. **Vor echten Kundendaten nicht nutzen**, bis der Anwalt Q116 beantwortet hat.

## 7 · Scheiben-Vorschlag

1. **S1 · Übergabe + Sitzung (vorführbar):** Ticket, Restaurant-Sitzung „Betreiber im Betrieb", Auth-Hook, Hinweisbalken, Beginn/Ende im Betreiber-Protokoll. Betreiber geht in Restaurant A, sieht Balken und Bestellungen, Zugriff steht im Protokoll.
2. **S2 · Schreiben + Zuschreibung:** Akteur `operator:<id>`, `order_events`-Einträge, Inhaber-Ansicht, Sperrliste serverseitig.
3. **S3 · Härtung:** erneute TOTP-Abfrage, ein Restaurant gleichzeitig, „verlassen", Verhalten bei Notweg/gesperrtem Konto.

## 8 · Entscheidungen (Sirat, 2026-12-14)

Alle sechs wie empfohlen entschieden:

1. **Übergabe:** Variante A (Formular-POST, Einmal-Ticket).
2. **Erneute TOTP-Abfrage vor dem Hineingehen:** ja.
3. **Sperrliste** (Punkt 3) so übernommen: ja.
4. **Sitzungsdauer** 15 min Leerlauf / 60 min absolut, Ende mit der Betreiber-Sitzung: ja.
5. **Nur ein Restaurant gleichzeitig** je Betreiber-Konto: ja.
6. **Neuer Akteur `operator:<id>`, Inhaber sieht den Zugriff** in `order_events`: ja.

Umgesetzt wird das als **Nachtrag zu ADR 0071** (neue Protokoll-Handlungen, Sitzungsart „Betreiber im Betrieb", Ticket im Arbeitsspeicher, Kopplung ans Ende der Betreiber-Sitzung) und **Nachtrag zu ADR 0069** (die Rolle bleibt ohne Rechte, aber der Mensch Betreiber sieht/handelt per ablaufender Restaurant-Sitzung in einem Restaurant — Carve-out zum Geist von Entscheidung 8); `doc-updater` zieht Briefing und `open-questions.md` nach. Der Bau braucht Planfreigabe und Code-Ansage. **Vor echten Kundendaten** muss der Anwalt Q116 beantworten (bis dahin nur Testdaten); Aufbewahrung Q112.

## Wann neu bewerten

- Ein zweites Betreiber-Konto oder mehrere Programm-Instanzen (Sitzungen im Arbeitsspeicher reichen dann nicht).
- Q116 ergibt Auflagen (Anlass nötig, Zustimmung/Information des Restaurants, Frist).
- Der Betreiber braucht doch eine der gesperrten Handlungen.

## Nachtrag 2026-12-14 (Planung der ersten Scheibe)

Entschieden von Sirat (2026-12-14). Stufe unverändert [STACK]. Scheiben: S1 = [AP-222](../arbeitspakete/AP-222-betreiber-kundenzugriff.md), S2 = [AP-223](../arbeitspakete/AP-223-betreiber-kundenzugriff-schreiben.md), S3 = [AP-224](../arbeitspakete/AP-224-betreiber-kundenzugriff-haertung.md).

1. **Ticket als Formular-Feld, nicht JSON.** Berichtigt Abschnitt 1, Variante A („POST, JSON im Body"): Das Ticket geht als `application/x-www-form-urlencoded` in einem versteckten Feld. Nur ein vom Browser selbst abgeschicktes, navigierendes Formular löst die 303-Weiterleitung als echte Navigation aus und kann kein JSON senden. Der Parser dafür gilt nur für den Einlöse-Weg.
2. **S1 ist am Server rein lesend.** Für die Sitzungsart „Betreiber im Betrieb" weist der Server jede ändernde Methode ab (Standard, auch für künftige Wege; einzige Ausnahme: den Zugriff beenden), bis S2 Akteur `operator:<id>` und Sperrliste bringt. Grund: Regel 7 — ein falsch zugeschriebenes Ereignis lässt sich nie berichtigen.
3. **Aus S3 vorgezogen:** erneute TOTP-Abfrage beim Anlegen des Tickets und „ein Restaurant gleichzeitig" gelten schon in S1, weil der Code nach dem Merge auf dem Produktions-Server läuft.
4. **Schalter.** Umgebungsvariable `FLOVU_OPERATOR_CUSTOMER_ACCESS`, beim Start geprüft, Standard aus: kein Knopf, kein Ticket-Weg, kein Einlöse-Weg, der Sitzungs-Hook erkennt die Sitzungsart nicht. Bleibt in Produktion aus, bis Q116 beantwortet ist.
5. **Neutraler Speicher und Naht.** Ticket und Zugriffs-Sitzung liegen in `apps/api/src/staff-access/` (nur Arbeitsspeicher, kein Datenbankzugriff, kein Betreiber-Code); `apps/api/src/plugins/auth.ts` importiert keinen Betreiber-Code. Kontoprüfung je Anfrage (gesperrt/abgeschaltet/Zugang neu gesetzt) und das Schreiben von `operator.customer_access_started/ended` reicht `apps/api/src/app.ts` als Funktionen herein; das Ende der Betreiber-Sitzung beendet die Zugriffs-Sitzung über den Speicher. Eigenes Cookie mit `__Host-`-Präfix, getrennt vom Restaurant-Cookie. Die Naht hält die vier Importregeln: `app.ts` reicht Funktionen aus `apps/api/src/operator/` weiter (deren Kontoprüfung nur `withOperator`, nie `withTenant`), der Hook bekommt sie als Option statt sie zu importieren.

## Nachtrag 2026-12-16 (Betreiber-Seite)

Technische Ergänzungen beim Bau, Entscheidungen unverändert.

1. **Kopfzeilen des Betreiber-Namens.** Nur bei eingeschaltetem Schalter erlaubt seine Content-Security-Policy ein Formular an genau den Restaurant-Namen (`form-action`), und die `Referrer-Policy` ist dort `strict-origin` statt `no-referrer`. Grund: Unter `no-referrer` schickt der Browser beim Formular `Origin: null`, und der Einlöse-Weg weist das zu Recht ab. `strict-origin` verrät nur Schema, Rechnername und Port, nie den Pfad der Seite.
2. **Adresse des Restaurant-Namens.** Sie kommt aus `FLOVU_PUBLIC_HOST`, ohne ihn nur auf dem eigenen Rechner aus Adresse und Port des Servers. Ist der Schalter an und die Adresse unbekannt, startet der Server nicht.
3. **Erneute Code-Abfrage.** Gleicher Zähler und gleiche Sperre wie bei der Anmeldung (ADR 0071); ein falscher Code steht ebenfalls als `operator.sign_in_wrong_code` im Protokoll und ist dort nicht von einer Anmeldung zu unterscheiden. Der fünfte falsche Code in Folge sperrt das Konto und beendet Betreiber-Sitzung, Zugriff und offenes Ticket sofort. **Restrisiko:** Wer nur das Betreiber-Cookie erbeutet, kann das Konto damit sperren; bisher brauchte das auch das Passwort. Betroffen ist nur der Betreiber-Bereich, entsperrt wird am Server.
4. **Gelöschtes Restaurant.** Ein geleerter Name im Verzeichnis heißt, dass es den Betrieb nicht mehr gibt: kein Knopf, der Weg antwortet 404.

## Nachtrag 2026-12-16 (Ende eines Zugriffs)

Punkt 1 und 2 entschieden von Sirat (2026-12-16); der Rest sind technische Ergänzungen beim Bau. Stufe unverändert [STACK].

1. **Notweg des Betreiber-Zugangs.** Der Notweg aus [ADR 0071](0071-betreiber-zugang.md) (der Türsteher lässt nur eine Adresse auf den Betreiber-Namen) beendet keinen laufenden Zugriff: Einlöse-Weg und Restaurant-App liegen auf dem Restaurant-Namen. Neue Zugriffe sperrt er von selbst, weil ein Ticket nur am Betreiber-Namen entsteht. Bei Verdacht auf ein übernommenes Konto beendet `operator-account disable` den Zugriff, siehe Punkt 5.
2. **Ende der Betreiber-Sitzung, wörtlich.** Abschnitt 2 gilt für jedes Ende der Betreiber-Sitzung, auch für Ablauf durch Leerlauf, den absoluten Deckel und die Verdrängung durch eine weitere Anmeldung. Gebaut ist bisher nur das ausdrückliche Ende (Abmelden, neue Anmeldung, abgelehnte Kontoprüfung); bis der Rest gebaut ist, bleibt der Schalter aus.
3. **Eine Stelle für jedes Ende.** Wer eine Zugriffs-Sitzung aus dem Speicher nimmt, reicht sie mit seinem Grund an eine Stelle (`apps/api/src/staff-access/end-of-access.ts`): verlassen, verdrängt, abgelaufen, Betreiber-Sitzung beendet, Konto ungültig, Herunterfahren. Der Grund steht in einer Logzeile mit dem Restaurant, nie mit Konto oder Sitzungswert; die Felder des Betreiber-Protokolls (Abschnitt 4) bleiben unverändert. Dort hängt sich der Eintrag im Protokoll des Restaurants ein.
4. **Herunterfahren.** Beim geordneten Beenden des Programms endet jeder laufende Zugriff mit einem Eintrag im Betreiber-Protokoll, bevor auf laufende Anfragen gewartet wird. Halt des Aufräum-Takts und Schreiben der Enden teilen sich eine Frist; läuft sie ab, nennt eine Warnung Zahl und Restaurants der offenen Enden, und der Meldeweg bekommt eine Meldung ([ADR 0060](0060-fehler-meldeweg-ohne-sentry.md), Nachtrag 2026-12-16). Danach entsteht keine Zugriffs-Sitzung mehr.
5. **Kontoprüfung im Aufräum-Takt.** Jeder Durchlauf prüft das Konto jeder laufenden Zugriffs-Sitzung mit derselben Prüfung wie je Anfrage: Ein abgeschaltetes oder gesperrtes Konto oder ein neu gesetzter Zugang beendet den Zugriff spätestens nach einem Takt (30 Sekunden), auch ohne Anfrage. Scheitert die Prüfung selbst, endet nichts; die Prüfung je Anfrage bleibt streng. Nach der Prüfung je Anfrage gilt der Zugriff nur, wenn die Sitzung noch im Speicher steht.
6. **Benannte Lücken.** Ein Absturz oder hartes Beenden hinterlässt einen Beginn ohne Ende. Der Grund eines Endes steht nur im Anwendungslog. Im Augenblick des Einlösens kann ein Ende vor seinem Beginn im Protokoll stehen. Eine Anfrage, die beim Ende eines Zugriffs schon bearbeitet wird, läuft zu Ende. Ein Ablauf steht bis zu einem Takt später im Protokoll; handeln lässt sich in dieser Zeit nicht.

## Nachtrag 2026-12-16 (zweite Scheibe: Schreiben und Zuschreibung)

Entschieden von Sirat (2026-12-16); so gebaut in [AP-223](../arbeitspakete/AP-223-betreiber-kundenzugriff-schreiben.md). Stufe unverändert [STACK].

1. **Sperrliste als Standard „abgewiesen", mit ausdrücklicher Freischaltung.** Punkt 3 nennt eine Sperrliste; gebaut ist die sichere Umkehrung: Die Sitzungsprüfung (`requireSession`) weist dem Betreiber jede ändernde Methode ab, außer die Route trägt die Freischaltung `config.operatorAccess: 'allow-write'` (`OPERATOR_MAY`). Eine neue Route ist damit zu, bis jemand sie bewusst öffnet. Ein Test ordnet jede ändernde Route genau einer Liste zu (freigeschaltet, gesperrt, ohne Sitzung) und wird bei einer nicht eingeordneten Route rot.
2. **Was offen ist, was zu bleibt** (in Gruppen, nicht je Route). Offen: Bestellungen (anlegen, ändern, stornieren, weiterschalten, Notiz, Zeit, Suche, Vorschau, unvollständige Bestellungen), Nachdruck und geänderter Bon, Karte samt Optionen und Verfügbarkeit, Liefergebiete, Angebote und Kombis, Öffnungszeiten und Schließtage, Stammdaten des Betriebs. Zu bleibt: Personen, PIN und Geräte; Aufbewahrungsfristen; Auskunft und Löschung; Kundensuche; Rückruf-Zettel; Tagesabschluss und Kasse; Fehlerberichte der App; Feiertage der Angebote. Grenzfälle: Die Feiertage der Angebote bleiben zu, weil die Tabelle eine Person des Restaurants als Urheber verlangt; ein Schließtag des Betreibers hat keinen Urheber in der Tabelle, wer es war, steht im Ereignis.
3. **Lesen bleibt pauschal offen** (seit der ersten Scheibe). Daraus die Regel, dass eine lesende Route hinter der Sitzungsprüfung nichts verändern darf; am 2026-12-16 durchgesehen, keine tut es. Lese-Anfragen des Betreibers zählen in der Drossel des Restaurants mit.
4. **Zuschreibung.** Akteur `operator:<Konto-ID>`, Art `operator`. Lesewege zeigen nur „Betreiber", nie Konto-ID, Name oder Rolle; die Verbindung zu Personen des Restaurants greift nur für `user:`.
5. **Kombis ja, Personen-Ausnahmen nein.** Der Betreiber darf Kombis wählen (Ergänzung zu ADR 0065, das dafür nur Personal und Telefon-KI nennt). Gesamtpreis von Hand, erlassener Mindestbestellwert und offene Straße/Hausnummer bleiben einer Person des Restaurants vorbehalten.
6. **Einträge beim Restaurant.** `operator.entered` und `operator.left` im Ereignis-Protokoll, ohne Bestellung, ohne Nutzdaten, geschrieben über den Kern-Befehl `recordOperatorAccess` auf dem normalen Restaurant-Weg; der Akteur entsteht im Kern aus der Konto-ID. Im Inhaber-Protokoll ein eigener Bereich „Betreiber-Zugriff". Keine Migration. Der Schreiber liegt außerhalb des Ordners der Zugriffs-Sitzung (Punkt 5 des Nachtrags 2026-12-14 gilt weiter).
7. **Zwei Protokolle, kein gemeinsamer Abschluss.** Beginn erst Betreiber-Protokoll, dann Restaurant; scheitert das Restaurant, bekommt das Betreiber-Protokoll ein ausgleichendes Ende und der Zugriff entsteht nicht. Ende: beide werden versucht, kein zweiter Versuch; ein Fehlschlag wird gemeldet, der Fehler benennt das betroffene Protokoll und trägt den Fehlercode der Datenbank. Hingenommene Lücken: Beim Inhaber kann „begonnen" ohne „beendet" stehen (Neustart des Servers, gescheitertes Ende, Beginn geschrieben, aber Verbindung vor der Bestätigung abgerissen); ein Abgleich der Paare fehlt und gehört zur dritten Scheibe.
8. **Offen bleibt** Q116 (Zulässigkeit; Schalter in Produktion aus) und Q112 (Aufbewahrung der Zugriffs-Einträge).
9. **Verhältnis zur Restaurant-App (Stand 2026-12-18).** Dieser Nachtrag öffnet nur den Server. Die App sperrt im Zugriff weiter jede ändernde Handlung (Nachtrag 2026-12-17 Punkt 1 und 4); bis sie folgt, kann der Betreiber im Browser nichts ändern. Der Fehler-Meldeweg der App bleibt für ihn gesperrt (Nachtrag 2026-12-17 Punkt 6, damit neu bewertet). Ändernde Wege, die nach dem 2026-12-16 dazukamen (KI-Annahme schalten, Durchstell-Nummer), sind gesperrt, weil über sie nichts entschieden ist.

## Nachtrag 2026-12-17 (Restaurant-App im Zugriff)

Entschieden von Sirat (2026-12-17) bzw. technische Ergänzungen beim Bau.

1. **Was der Betreiber sieht (Sirat).** Alle Seiten von Annahme und Inhaber-Bereich, auch Personen- und Geräteliste, Tageszahlen und Tagesabschluss; jede ändernde Handlung ist sichtbar gesperrt und nennt ihren Grund. Was am Server nur per POST lesbar ist (Suche, Vorschau), bleibt gesperrt.
2. **Nichts auf dem Rechner (Sirat).** Beim Einlösen setzt der Server zusätzlich ein Merker-Cookie ohne Geheimnis (nicht HttpOnly). Liegt es beim Start vor, legt die App keine Ablage für den Internetausfall an, registriert keinen Service Worker und liest oder schreibt keinen Geräte-Code. Erkennt eine schon laufende App eine Betreiber-Sitzung ohne Merker, lädt sie neu.
3. **Leerlauf.** Im Zugriff stellt die App keine zeitgesteuerten Anfragen, nur solche auf eine Handlung hin; sonst hielte sie die Sitzung selbst wach, und die 15 Minuten Leerlauf griffen nie. Einzige Ausnahme: Zum spätesten Ende fragt sie einmal lesend nach und räumt nur auf, wenn der Server den Zugriff nicht mehr kennt; so beendet ein liegengebliebener Tab keinen neueren Zugriff aus einem anderen Tab.
4. **Zugriff beenden.** Der einzige ändernde Weg im Zugriff. Er braucht keine gültige Sitzung: Ist der Zugriff schon abgelaufen, räumt er trotzdem Zugriffs-Cookie und Merker weg, sonst bliebe die Restaurant-App in diesem Browser gesperrt. Räumt die App nach einem Ablauf auf, löscht sie den Merker zusätzlich selbst, er ist kein Geheimnis. Der Weg ist je Quell-Adresse gedrosselt.
5. **Gescheitertes Einlösen.** Eine Browser-Navigation (`Sec-Fetch-Mode`/`Sec-Fetch-Dest`) landet auf einer deutschen Seite der Restaurant-App, gleich für jede Art der Abweisung; ohne diese Kopfzeilen bleibt die bisherige Antwort. Browser, die sie nicht senden, sehen weiter die knappe Server-Antwort.
6. **Kein Fehler-Meldeweg im Zugriff.** Fehler, die nur der Browser sieht, werden im Zugriff nicht gemeldet, weil der Meldeweg eine ändernde Anfrage ist. Bewusst hingenommen, solange der Zugriff am Server nur lesend ist; neu bewerten mit [AP-223](../arbeitspakete/AP-223-betreiber-kundenzugriff-schreiben.md).
7. **Keine Live-Meldung im Zugriff.** Die App baut im Zugriff keine Live-Verbindung auf und klingelt nicht ([ADR 0076](0076-live-meldung-sse-und-signal-aus-der-datenbank.md)); der Server weist den Live-Weg für die Betreiber-Sitzung ohnehin ab.

## Nachtrag 2026-12-18 (dritte Scheibe: Härtung)

Punkte 1, 2, 5 und 6 entschieden von Sirat (2026-12-16 und 2026-12-18); der Rest sind technische Ergänzungen beim Bau ([AP-224](../arbeitspakete/AP-224-betreiber-kundenzugriff-haertung.md)). Stufe unverändert [STACK]. Der Schalter bleibt in Produktion aus, bis Q116 beantwortet ist.

1. **Jedes Ende der Betreiber-Sitzung beendet den Zugriff (Sirat).** Punkt 2 des Nachtrags „Ende eines Zugriffs“ ist gebaut: auch Ablauf durch Leerlauf, der absolute Deckel und die Verdrängung durch eine weitere Anmeldung beenden den Zugriff, mit dem Grund „Betreiber-Sitzung beendet“. **Gekoppelt wird je Konto** (Sirat 2026-12-18, abgewogen gegen die Bindung an die ausstellende Sitzung): Endet irgendeine Betreiber-Sitzung des Kontos, endet sein Zugriff, auch wenn er aus einer anderen, noch lebenden Sitzung begann — etwa eine vergessene Anmeldung auf einem zweiten Gerät oder die Verdrängung der ältesten Sitzung. Der Zugriff hält die Betreiber-Sitzung nicht wach; ohne Handlung im Betreiber-Bereich endet er also mit deren Leerlauf ([ADR 0071](0071-betreiber-zugang.md)), vor seinem eigenen spätesten Ende. Der Hinweisbalken sagt das neben der Uhrzeit dazu (Sirat 2026-12-18). Einlösen (vor dem Vormerken und noch einmal direkt vor dem Anlegen der Sitzung), jede Anfrage im Zugriff und „Zugriff beenden“ räumen zuerst die abgelaufenen Betreiber-Sitzungen auf: Ein Zugriff überlebt eine still abgelaufene Betreiber-Sitzung nicht bis zum nächsten Takt, und ein Ticket lässt sich danach nicht mehr einlösen. Scheitert dieser Schritt, läuft die Anfrage mit der gewohnten Prüfung weiter und eine Meldung geht hinaus; der Zugriff des betroffenen Kontos endet dann womöglich erst mit seinem eigenen Ablauf oder der Kontoprüfung.
2. **Grund im Betreiber-Protokoll (Sirat).** Das Ende trägt seinen Grund in einer eigenen Spalte `end_reason` (feste Liste, nur beim Ende, nur anfügbar): verlassen, verdrängt, abgelaufen, Betreiber-Sitzung beendet, Konto ungültig, Herunterfahren, dazu „Beginn nicht festgehalten“ für das ausgleichende Ende. Das ersetzt in Abschnitt 4 „Felder nur Konto, Restaurant, Zeit“ und im Nachtrag „Ende eines Zugriffs“ Punkt 3 („Felder bleiben unverändert“) und Punkt 6 („Grund nur im Anwendungslog“). Einträge von vor der Spalte bleiben ohne Grund. Im Protokoll des Restaurants steht kein Grund. **Kein Nachtragen:** Nach einem Absturz oder harten Beenden wird kein Ende nachgeschrieben und kein Abgleich der Paare gebaut; der Satz dazu im Nachtrag zur zweiten Scheibe (Punkt 7) entfällt, die Lücke bleibt benannt.
3. **Erst der Beginn, dann die Sitzung.** Beim Einlösen ist die Sitzung nur vorgemerkt, bis ihr Beginn in beiden Protokollen steht; vorher sieht und beendet sie kein anderer Weg. Damit steht kein Ende mehr vor seinem Beginn (ersetzt die Lücke aus dem Nachtrag „Ende eines Zugriffs“ Punkt 6). Endet der Zugriff, während sein Beginn geschrieben wird (Abmelden, Ablauf der Betreiber-Sitzung, neueres Ticket, Herunterfahren), schreibt der Einlöse-Weg das Ende mit dem wahren Grund, setzt kein Cookie und antwortet wie für ein unbrauchbares Ticket; das ist ein erwartbarer Wettlauf und löst keine Meldung aus. Das Herunterfahren zählt eine laufende Einlösung als ausstehendes Ende.
4. **Abgelaufen heißt abgelaufen.** War ein Zugriff beim Herausnehmen schon abgelaufen, steht „abgelaufen“ im Protokoll, gleich auf welchem Weg er herausgenommen wurde (Klick, Verdrängung, Kontoprüfung, Ende der Betreiber-Sitzung). Einzige Ausnahme ist das Herunterfahren. Das gilt auch, wenn Betreiber-Sitzung und Zugriff zugleich abgelaufen sind: Es steht „abgelaufen“.
5. **„Zugriff beenden“ führt zurück (Sirat).** Nach dem Ende zeigt die Restaurant-App ihre Seite „Zugriff beendet“ und wechselt dann zur Seite dieses Restaurants im Betreiber-Bereich; dort bleibt der Betreiber angemeldet. Die Adresse bildet nur der Server (feste Herkunft des Betreiber-Bereichs, fester Pfad, Restaurant aus der Sitzung) und nennt sie nur einer Betreiber-Sitzung; die App prüft Form und eigenes Restaurant und legt sie nirgends ab. Die Seite sagt, dass es zurückgeht, und bietet dieselbe Adresse als Link, falls der Wechsel ausbleibt. Das ersetzt „ohne Weg zurück“ im Nachtrag 2026-12-17. War der Zugriff beim Klick schon vorbei, geht es trotzdem zurück, ohne auf das Aufräumen zu warten. Stellt der Browser die Seite bei „Zurück“ aus seinem Zwischenspeicher wieder her, zeigt sie keinen Rückweg mehr. Ohne gültige Adresse bleibt die bisherige Seite.
6. **Meldung bei jedem Beginn (Sirat).** Jeder begonnene Zugriff geht einzeln und sofort an den Wächter ([ADR 0060](0060-fehler-meldeweg-ohne-sentry.md), Nachtrag 2026-12-18), ohne Restaurant und Konto in der Nachricht. Das ersetzt in Abschnitt 6 „optional eine Meldung an den Wächter bei Auffälligkeit“. Scheitert die Meldung, beginnt der Zugriff trotzdem. **Voraussetzung vor dem Einschalten:** Die Rücksetz-Adresse des Wächters muss gesetzt sein; ohne sie bleibt der Wächter nach dem ersten Beginn auf „gestört“, und spätere Fehler kommen still an.
7. **Beginn ohne Ende wird benannt.** Scheitert nach dem Beginn im Betreiber-Protokoll das Protokoll des Restaurants und auch das ausgleichende Ende, entsteht kein Zugriff, und eine eigene Meldung benennt den offenen Beginn (zusätzlich zur Meldung des gescheiterten Einlösens). Dasselbe gilt, wenn nach dem geschriebenen Beginn das Anlegen der Sitzung scheitert (ein Fehler im Code): Der Beginn bleibt dann in beiden Protokollen ohne Ende, weil kein Grund eines Endes zutrifft, und wird als offen gemeldet.
8. **Benannte Lücken.** Ein Absturz oder hartes Beenden hinterlässt einen Beginn ohne Ende, in beiden Protokollen. Reißt die Verbindung zur Datenbank ab, nachdem ein Beginn schon geschrieben ist, gilt er als nicht geschrieben: Es entsteht kein Zugriff und die Störung wird gemeldet, aber im betroffenen Protokoll bleibt ein Beginn ohne Ende, den keine Meldung als offen benennt (ein Ende auf Verdacht stünde sonst womöglich ohne Beginn da). Eine Anfrage, die beim Ende eines Zugriffs schon bearbeitet wird, läuft zu Ende. Ohne jede Anfrage steht ein Ablauf bis zu einem Takt später im Protokoll. Wird eine ältere Vormerkung desselben Kontos verdrängt, können im Betreiber-Protokoll zwei Beginne aufeinander folgen, bevor das Ende des ersten steht; gleichzeitig offen war dabei nie mehr als ein Zugriff. Die Meldung eines gescheiterten Endes nennt nicht, welches der beiden Protokolle betroffen ist (das steht in der Logzeile). Ist die Warteschlange zum Wächter voll, geht die Meldung eines Beginns verloren; im Protokoll steht er trotzdem. Die Obergrenze aller Betreiber-Sitzungen kann die älteste Sitzung eines anderen Kontos verdrängen und damit dessen Zugriff beenden; mit einem Konto kommt das nicht vor.
9. **Offen bleibt** Q116 (Zulässigkeit; ob Beginn und Ende ohne Grund gegenüber dem Restaurant genügen), Q112 (Aufbewahrung, jetzt auch des Grundes) und Q90 (der Wächter erhält mit Punkt 6 erstmals einen Hinweis statt eines Fehlers). Ab einem zweiten Betreiber-Konto werden Grund, Logzeile und Meldung zu Angaben über das Verhalten einer beschäftigten Person; das gehört zu „Wann neu bewerten“.
