# 0081 · Website-Bestellungen: öffentlicher Schreibweg, Kanal, Grenzen

- **Status:** angenommen (Sirat, 2026-12-29)
- **Datum:** 2026-12-29
- **Stufe:** [STACK] — innerhalb von [FEST] Regel 3 (ein Eingang), 5 (Gehirn vs. Hände), 6 (Mandantentrennung), 7 (Event-Log), 8 (keine Personendaten in Logs/URLs), 9 (eine Speisekarte), 10 (Adapter) und [FEST 19] (Website). Setzt [ADR 0077](0077-website-eine-bestellstrecke-auftritt-je-restaurant.md) und [ADR 0078](0078-website-im-einen-deployment.md) für den Bestell-Eingang (Scheibe S2a, [AP-306](../arbeitspakete/AP-306-website-bestell-eingang.md)) fort. **Keine [FEST]-Entscheidung wird neu verhandelt.**
- **Entschieden von:** Sirat am 2026-12-29: Grenzen je Restaurant, stilles Tablet „nichts annehmen", eigenes Skript im Browser erlaubt; danach dieser ADR samt Startwerten (Punkt 6). Die Form stammt vom Architekten, geprüft vom `security-reviewer`.

## Anlass

ADR 0078 ließ den Bestell-Eingang offen („Wann neu bewerten": öffentlicher Schreibweg, Kanal `website`, Idempotenz, Missbrauchsgrenzen). Dieser ADR entscheidet ihn, bevor Code entsteht. Warenkorb, Checkout und Bestätigungsseite für den Gast folgen in S2b; hier nur Kanal, Schreibweg, öffentliche Vorschau und die Grenzen.

## Entscheidung

Jede Website-Bestellung läuft über denselben Kern wie Telefon und Hand (Regel 3). `website` wird ein Kanal und ein eigener Akteur, der weniger darf als eine Person; durchgesetzt über die Art des Akteurs, nie über eine Verzweigung nach dem Kanal. Der Browser schickt an `apps/site`, das serverseitig mit einem Dienst-Schlüssel an `apps/api` weiterreicht. Summe und Zeit rechnet der Server; weicht die Summe von der gezeigten ab, entsteht nichts. Grenzen gegen Missbrauch sind Einstellungen je Restaurant, geprüft in der Website-Eingangsschicht vor dem gemeinsamen Anlegen.

## 1 · Kanal `website` und eigener Akteur

- **Kanal:** `ChannelSchema` bekommt `website` neben `voice`, `manual` (`order-type.ts`); der CHECK `orders_channel_ck` wird um den Wert erweitert. `channel` wird nur gespeichert, die Logik verzweigt nie danach.
- **Akteur:** ein neues Literal `website` in `ActorSchema` und eine neue Art `website` in `HistoryActorKindSchema` (`actor.ts`), parallel zu `voice`/`system`. Kein `uuid`-Präfix: es handelt kein einzelner Mensch und kein Gerät, sondern der Kanal. Kein DB-CHECK auf den Akteur betroffen (`order_events.actor` ist Text).
- **Was er nicht darf:** `mayGivePersonExceptions` gibt nur `staff` zurück → `website` kann keinen Gesamtpreis setzen, keinen Mindestbestellwert erlassen, keine Straße/Hausnummer auslassen. Die Kombi-Erlaubnis gilt `staff`/`voice`/`operator` → `website` nicht; eine Kombi-Wahl ergibt `combo_not_allowed`. Beide Regeln fragen schon heute nach `actorKindOf(actor)`, nie nach dem Kanal (Regel 3). Die Route setzt `actor` und `channel` serverseitig; der Body trägt sie nie (`.strict()` → 400).
- **Beschriftung:** Tablet und Bon zeigen „Website", abgeleitet aus `channel`, wie „· KI" aus `voice`. Der Bon schreibt die genannte Zeit heute fest als „ca. N Min (KI)" (`receipt-layout.ts`); bei einer Website-Bestellung steht dort „(Website)", am Telefon ändert sich nichts.

## 2 · Schreibweg und Dienst-Schlüssel

- **Weg:** Browser → `apps/site` (serverseitig) → `apps/api`, über den Türsteher wie der Karten-Leseweg (ADR 0078 Weg 1). Der Gast-Browser ruft `apps/api` nie direkt; `apps/site` bleibt reine Oberfläche und importiert nur `@fluvo/schemas` + `fetch`.
- **Schlüssel:** ein gemeinsames Geheimnis (≥ 128 Bit, je Umgebung), wie das Retell-Signiergeheimnis behandelt — kein Benutzer-Token. Er liegt in der Umgebung von `apps/site` (zum Mitschicken, Kopfzeile `X-Flovu-Site-Key`) und als erwarteter Wert in der Umgebung von `apps/api`; **nie im Browser**. Vergleich zeitkonstant. Nie in Logs, URLs oder Antworten.
- **Stärke und Wechsel:** mindestens 32 Zeichen, zufällig (≥ 128 Bit), Vergleich über SHA-256 (Muster `operator-key.ts`). `apps/api` nimmt eine Liste gültiger Schlüssel (Muster `verifyRetellSignature`), damit ein Wechsel ohne Ausfall geht.
- **Ohne Schlüssel in `apps/api`** (fehlt, leer oder zu kurz): die Wege für Vorschau und Bestellung werden nicht registriert → 404. Der Unterschied zu 403 verrät nur, ob es den Website-Weg gibt; das ist hingenommen.
- **Falscher/fehlender Schlüssel am Request:** neutrale, byte-gleiche Ablehnung ohne Echo (403 `forbidden`, Muster `createSourceGuard`), vor jeder Datenbank-Abfrage. Abgelehnte Schlüssel zählen je Absender in einer eigenen Bremse (Muster `operatorKeyThrottle`). Eine Bremse je Absender vor der Schlüssel-Prüfung gibt es bewusst nicht: Die Website ist für `apps/api` ein einziger Absender, sie träfe alle Gäste aller Restaurants.
- **Vertrauen in die Internet-Adresse des Gastes:** Für `apps/api` kommt jede Website-Anfrage vom selben Absender. `apps/site` reicht deshalb die Internet-Adresse des Gastes in einer eigenen Kopfzeile weiter. `apps/api` liest sie nur bei gültigem Schlüssel, nur als gültige IP-Adresse und nur als Zähler für die Bremse (Punkt 6). Sie wird nicht gespeichert. Der Türsteher filtert diese Kopfzeile nicht; geschützt ist sie allein durch den Schlüssel. In S2b setzt `apps/site` sie immer aus der eigenen Verbindung und verwirft eine vom Browser mitgeschickte.
- **Nie in einer Logzeile:** Schlüssel, Internet-Adresse, Rufnummer, Name, Anschrift (Regel 8). Rufnummer, Name und Anschrift stehen nur im Body, nie in der Adresse des Aufrufs.
- **Fremde Seiten im Namen des Gastes:** der Schlüssel erreicht den Browser nie, also kann keine fremde Seite eine Website-Bestellung an `apps/api` fälschen. Der gast-seitige Absende-Weg entsteht erst in S2b; er bekommt dort eine Herkunftsprüfung (`Origin`/`Sec-Fetch-Site`). Ein Cookie setzt die Website auch dann nicht (ADR 0078).

## 3 · Welches Restaurant, woher der Tenant-Kontext

Wie ADR 0078 Punkt 2, unverändert: `apps/site` liest die rohe `Host`-Kopfzeile des Gastes und gibt sie **ausdrücklich als Parameter** mit (`host=`), nie als vertraute Weiterleitungs-Kopfzeile. `apps/api` leitet das Restaurant allein daraus über `resolveTenantByHost` ab (Tenant-agnostischer Lookup auf `site_hosts`, Migration 0077, ohne erhöhte Rolle), danach alles unter `withTenant`. Nichts vom Client (Cookie, Body-Feld) bestimmt den Tenant. Unbekannte/ungültige Adresse → dieselbe neutrale 404.

## 4 · Kennungen in der öffentlichen Karte

- **Neu nach außen:** die stabilen Kennungen, die eine Bestellung braucht — `item_id`, `variant_id`, Options-IDs, Wahlgruppen- und Wahl-IDs —, dazu Liefergebiete (Ortsteil/PLZ, Gebühr, Mindestbestellwert) und der Öffnungszustand. Eine gemeinsame, erweiterte Karten-Wahrheit aus `readPublicMenu`/`readOrderingMenu`, keine zweite Antwortform mit eigenen Preisen (Regel 9). Die IDs sind tenant-gebundene uuids, keine Personendaten; angemeldeten Geräten liegen sie längst vor.
- **Nie nach außen:** `tenant_id`, archivierte Zeilen, interne Zustände/IDs über das Bestellbare hinaus. Preise, Gebühr und Summe bleiben serverseitig gerechnet; die Karte zeigt nur Einzelpreise zur Anzeige.

## 5 · Vorschau und Bestellung: gezeigte Summe statt gespeichertem Angebot

- **Gewählt:** die gezeigte Summe vergleichen, **nicht** das Angebot mit Nummer aus ADR 0070. Die Vorschau rechnet über denselben `previewOrder`-Weg (Waren, Gebühr, Zeit); die Bestellung schickt `expected_total_cents` = gezeigte Summe; auf dem Website-Weg ist das Feld Pflicht, ebenso die Rufnummer. Weicht der neu gerechnete zahlbare Betrag ab → `total_changed`, nichts entsteht; die Website zeigt die neue Summe und lässt den Gast erneut bestätigen. `expected_total_cents` und dieser Weg sind schon gebaut (ADR 0070 Punkt 1).
- **Warum nicht `order_quotes`:** die Tabelle ist an ein Gespräch gebunden, lebt Minuten und braucht Aufräum-Takt und Klasse-a-Pflege — für einen zustandslosen Web-Request unnötige bewegliche Teile (Prüfliste 8). Der Gast sieht seine Summe im Browser.
- **Idempotenz:** `apps/site` erzeugt je Checkout einen zufälligen Schlüssel mit 128 Bit (32 Zeichen, hexadezimal); gleicher Schlüssel → dieselbe Bestellung („erster gewinnt"). `apps/api` weist auf diesem Weg jede andere Form ab, vor jeder Abfrage: Der allgemeine `IdempotencyKeySchema` nimmt schon ein Zeichen an, und mit geratenen Schlüsseln ließen sich sonst Nummer und Stand fremder Bestellungen auslesen. Die Antwort trägt nur Kennung, Nummer, Status, Summe und Zeit, nie Personendaten. Bei `total_changed` bestätigt der Gast erneut, mit demselben Schlüssel und der neuen erwarteten Summe.

## 6 · Grenzen als Einstellung je Restaurant

- **Werte je Restaurant** (Spalten an `tenants`, Muster wie Großbestellung/Migration 0078, mit Bereichs-CHECK; Lese-Route `GET`/`PUT /owner/website-limits`, nur Inhaber, Ereignis `tenant.website_limits_changed` — Muster `setLargeOrderSettings`): Höchstbetrag je unbezahlter Website-Bestellung; offene unbezahlte Website-Bestellungen je Rufnummer; wartende Website-Bestellungen je Restaurant. „Wartend" heißt: angelegt und noch nicht quittiert. Gezählt werden nur Bestellungen von der Website; der Plan in AP-306 zählte alle Kanäle. Grund: Der Deckel schützt vor erfundenen Website-Bestellungen, ein Abend mit vielen Anrufen soll die Website nicht schließen.
- **Startwerte, bis ein Inhaber sie ändert:** 100 € (10 000 Cent), 3, 10. Von Sirat am 2026-12-29 angenommen; gemessen sind sie nicht.
- **Artikelzahl:** die vorhandene Einstellung „Großbestellung" (`large_order_threshold_items`, Startwert 30) **wiederverwenden**, keine zweite Zahl.
- **Wo geprüft:** in einer Website-Eingangs-Schicht **vor** dem gemeinsamen Anlegen, nicht in der geteilten Rechnung — wie die Großbestellungs-Regel „nur im Weg des Angebots" (ADR 0070). Der Höchstbetrag prüft den zahlbaren Betrag nach dem Rechnen; die Zählungen je Rufnummer (über den Suchschlüssel, nicht die Nummer) und je Restaurant laufen über zählende Abfragen.
- **Deckel bei zwei gleichzeitigen Bestellungen:** die Website-Eingangsschicht nimmt je Transaktion eine Postgres-Transaktionssperre je Restaurant (`pg_advisory_xact_lock`, eigener Marker `website_intake:<tenant>`, Muster `lockConversation`); Zählen und Anlegen werden so serialisiert. Der Marker trennt den Sperr-Raum; Telefon und Hand nehmen ihn nie. **Reihenfolge:** Sie ist die erste Sperre der Transaktion, vor Abschluss-, Zähler- und Ereignis-Sperre (wie die Gesprächssperre in `business-day-gate.ts`), sonst droht eine Verklemmung. **Wartezeit:** höchstens 2 Sekunden (`lock_timeout`, Startwert), danach 503, und die Website versucht es mit demselben Schlüssel erneut. Sonst belegte eine Flut alle Datenbank-Verbindungen, auch die von Telefon und Annahme.
- **Wiederholung zuerst:** Die Schicht sucht nach der Sperre zuerst die schon angelegte Bestellung zum Idempotenz-Schlüssel und liefert sie, bevor eine Grenze zählt. Sonst schlüge die Wiederholung der dritten Bestellung an ihrer eigenen Grenze fehl.
- **Telefon/Hand unberührt:** die Schicht und ihre Grenzen gehören nur dem Website-Weg; `createOrder` bleibt für `voice`/`manual` unverändert.
- **Bekannte Grenze des Schutzes:** Wer viele Internet-Anschlüsse und erfundene Rufnummern nutzt, kann den Deckel absichtlich füllen und die Website eines Restaurants schließen, bis jemand quittiert oder storniert. Telefon und Annahme bleiben offen. Unquittierte Bestellungen druckt flovu nach 2 Minuten als Notdruck, bei jedem Kanal gleich (Regel 3); der Deckel begrenzt damit auch den Papierstapel. Einen SMS-Code gibt es erst bei Bedarf (E12).
- **Bremse je Anschluss (fest):** 5 Bestellversuche in 10 Minuten je Internet-Adresse des Gastes (IPv6 je /64), in `apps/api` mit den vorhandenen Drosseln (`throttle.ts`), nach der Prüfung des Schlüssels. In `apps/site` gäbe es sie erst mit S2b und als zweite Drossel-Technik. Vorschau: eigene, weitere Bremse. Nicht einstellbar, weil sie den Server aller Restaurants schützt.

## 7 · Stilles Annahme-Tablet

- Prüfung über `isIntakeDeviceReachable(tx, now)` **bei der Vorschau** und **noch einmal beim Anlegen**. Meldet sich kein Tablet, entsteht keine Website-Bestellung; die Website zeigt die Karte und bittet um einen Anruf (Sirat 2026-12-29: „nichts annehmen"; anders als am Telefon kein Durchstellen).
- **Wiederholung:** die schon angelegte Bestellung wird zuerst über den Idempotenz-Schlüssel gefunden und ausgeliefert, auch wenn das Tablet inzwischen still ist; die Erreichbarkeits-Prüfung steht erst danach.
- Meldet sich das Tablet wieder, geht es von selbst weiter (die Prüfung liest nur, nimmt keine Sperre).
- **Offen für S3:** Restaurants ganz ohne Tablet (dann greift „ohne Bestätigen drucken", E5/E6/E7); hier nicht entschieden.

## 8 · Die dem Gast genannte Zeit

Die Vorschau zeigt die übliche Abhol-/Lieferzeit (`promisedMinutesOf`, dieselbe Quelle wie das Angebot). Die Bestellung schickt die gezeigten Minuten mit. Der Server rechnet neu; weichen sie ab, entsteht nichts, und der Gast sieht die neue Zeit (wie bei der Summe). So glaubt der Server dem Browser keine Zeit, und auf dem Bon steht genau, was der Gast gelesen hat. Gespeichert wird in `orders.quoted_minutes` (ADR 0070): die genannte, nicht bestätigte Zeit. Der Website-Eingang ruft denselben privaten Anlege-Kern wie `createOrderUnderQuoteKey` (Argument `quotedMinutes`), ohne eigene Preislogik und ohne `quote:`-Schlüssel. S2a kennt nur „so bald wie möglich", keine Wunschzeit.

## 9 · Migrationen (Reihenfolge, verträglich beim Ausrollen)

Nummern hier nicht festgelegt (nächste freie Nummern nach dem, was in `main` liegt — nicht 0079, das gehört AP-307 und ist noch nicht in `main`):

1. **Kanal:** `orders_channel_ck` um `'website'` erweitern. Rein additiv: die vorige Fassung schreibt weiter `voice`/`manual`, der CHECK lässt mehr zu.
2. **Website-Grenzen:** drei Spalten an `tenants` mit Vorgabewert und Bereichs-CHECK; Ereignisart `tenant.website_limits_changed` im Schema. Additiv: Spalten mit Default, alte Inserts bleiben gültig.

`quoted_minutes`, `site_hosts` und die Großbestellungs-Einstellung bestehen bereits — keine Migration. **Reihenfolge beim Ausliefern:** Erst die Fassung, die `website` lesen kann, dann der erste Eingang. Eine ältere Fassung auf dem Server oder auf einem Tablet lehnt schon eine einzige Website-Bestellung ab und zeigt dann die ganze Liste nicht mehr. Der Dienst-Schlüssel (Punkt 2) ist deshalb der Schalter: Er wird erst gesetzt, wenn jedes Annahme-Tablet die neue Fassung zeigt („Fassung …“ in der App). Danach wird nie auf eine Fassung davor zurückgerollt.

Reihenfolge im Bau: Kanal zuerst (Schritt 1 des AP), Grenzen später (Schritt 6a); beide unabhängig von einander ausrollbar.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Kanal + eigener Akteur, Grenzen in der Eingangsschicht (gewählt)** | ein Anlegen für alle; Verbote über den Akteur, nie über den Kanal (Regel 3) | eine neue Akteur-Art und eine Website-Schicht vor dem Kern |
| Browser ruft `apps/api` direkt | kein Sprung über `apps/site` | Schlüssel im Browser unmöglich; Gast-Adresse nicht mehr belegbar; CORS/Türsteher-Bruch |
| Angebot mit Nummer wie am Telefon (ADR 0070) | angelegt wird genau das Gezeigte | Tabelle, Takt und Klasse-a-Pflege für einen zustandslosen Request (Prüfliste 8) |
| Grenzen in `createOrder` | eine Stelle | verzweigt nach Kanal (Regel 3); verändert Telefon und Hand |
| Grenzen als feste Zahlen | nichts einzustellen | Sirat: „die Inhaber entscheiden selbst" |

## Prüfung gegen die zehn Regeln

| Regel | Ergebnis |
|---|---|
| 1 Monolith | eingehalten — kein neuer Dienst, keine zweite DB; `apps/site` besteht schon (ADR 0078). |
| 2 Modulgrenze | eingehalten — `apps/site` bleibt Oberfläche, ruft `apps/api` per `fetch`. |
| 3 ein Eingang | eingehalten — ein Anlege-Kern; Verbote und Grenzen am Akteur bzw. in der Vor-Schicht, nie am Kanal. |
| 4 Zustandsmaschine | eingehalten — Website legt nur an, `received`, unquittiert. |
| 5 Gehirn vs. Hände | eingehalten — kein LLM; Summe, Gebühr, Zeit, Grenzen sind Code. |
| 6 Mandantentrennung | eingehalten — Adresse → Tenant über `resolveTenantByHost`, danach `withTenant`; neue Spalten mit `tenant_id`/RLS; Zwei-Tenant-Test je Weg. |
| 7 Event-Log | eingehalten — nur Anfügen; Payload personenfrei. |
| 8 keine Personendaten | eingehalten — Schlüssel, Adresse, Rufnummer, Name nie in Log/URL. |
| 9 eine Speisekarte | eingehalten — eine erweiterte Karten-Wahrheit, keine zweite Kopie. |
| 10 Adapter | nicht berührt (Zahlung/Druck in eigenen ADRs). |

## Offene Fragen (nicht hier entschieden)

Q2/Q3 (Aufzeichnung, Storno nach Zahlung — Online-Zahlung erst S4), Q17 (Allergen-Haftung), Q57 (Straßenvorschläge — nicht Teil), Q83 (bleibt offen; bis zur Antwort nimmt die Website außerhalb der Öffnungszeit nichts an, die Vorschau meldet `closed`), Q88 (Zusatzstoffe), Q123 (Impressum/Datenschutz vor dem ersten echten Restaurant). Was davon abhängt, wird nicht gebaut.

## Folgen

- **Nachzuziehen** (durch `doc-updater`, erst nach Sirats Annahme): Briefing [FEST 19]/§5.4 (Website als dritter Eingang über `createOrder`), `ist.md`/`ziel.md` (Kanal, Website-Grenzen), Datenwörterbuch (neue `tenants`-Spalten, Ereignisart). Die neuen Wege in `.claude/hooks/lib/high-risk-paths.json`.
- **Schwerer:** eine Akteur-Art mehr und eine Website-Eingangsschicht; ein Dienst-Schlüssel je Umgebung.
- **Einfacher:** kein neues Angebots-System, kein neuer Dienst, keine zweite Rechnung.

## Wann neu bewerten

- Ein gast-seitiger Absende-Weg im Browser (S2b) braucht die Herkunftsprüfung aus Punkt 2.
- Online-Zahlung (S4) ändert, was „unbezahlt" heißt und ob der Höchstbetrag noch greift.
- Restaurants ohne Tablet (S3) ändern Punkt 7.
- Die Zahl der Website-Bestellungen macht die Transaktionssperre je Restaurant (Punkt 6) zum Engpass → feinere Sperre je Rufnummer prüfen.
