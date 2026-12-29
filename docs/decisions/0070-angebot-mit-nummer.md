# 0070 · Angebot mit Nummer und Prüfung der vorgelesenen Summe

- **Status:** angenommen
- **Datum:** 2026-12-08
- **Stufe:** [STACK] — innerhalb von [FEST] Regel 3 (ein Eingang), 5 (Gehirn vs. Hände), 6 (Mandantentrennung), 7 (Event-Log), 8 (keine Personendaten in Logs) und 10 (Adapter). Löst Punkt 8 von [ADR 0040](0040-quoteorder-eine-rechnung.md) ab. **Keine [FEST]-Entscheidung wird neu verhandelt.**
- **Entschieden von:** Sirat, 2026-12-08 (Inhalte, AP-210 „Ja, alle sieben“); Löschweg Weg a: Sirat, 2026-12-08 („Bestätigt, Weg a“); Entwurf `architect`.

## Anlass

Die Telefon-KI liest dem Gast eine Zusammenfassung mit Summe vor und legt erst nach seinem Ja an (Scheibe V4, AP-210; Studio E7, K10, K11, K12a). Nach ADR 0040 Punkt 8 gibt es kein eingefrorenes Angebot: `createOrder` rechnet beim Anlegen neu. Ohne Angebot könnte nach dem Ja etwas anderes oder zu einem anderen Preis entstehen, als vorgelesen wurde (FA-01 „Darf nicht“, Leitplanke S3). Positionen und Beträge dürfen nach dem Ja nicht mehr beim Sprachmodell liegen (Regel 5).

## Entscheidung

1. **`createOrder` prüft die vorgelesene Summe.**
   - Neues optionales Feld `expected_total_cents`. Weicht die neu gerechnete zahlbare Summe ab, ist das Ergebnis `total_changed`: keine Zeile, kein Ereignis.
   - Reihenfolge: Schema → Replay → Tagesabschluss → `quoteOrder` → Urteil → **Summenprüfung** → schreiben, in derselben Transaktion. Lehnt schon das Urteil ab, gilt dessen Code. Ein Replay mit demselben Idempotenz-Schlüssel liefert die bestehende Bestellung.
   - Die Route der Annahme von Hand nimmt das Feld nicht an. Der Kern verzweigt nicht nach Kanal (Regel 3).
2. **Angebot im Kern, Tabelle `order_quotes`.**
   - Kanalneutral: Telefon jetzt, WhatsApp später. `wa_quotes` aus [ADR 0024](0024-whatsapp-bestellkanal.md) entfällt; der Nachtrag zu 0024 folgt mit der WhatsApp-Arbeit.
   - Gebunden an Restaurant und Gespräch (`conversation_ref`, interne Kennung, nie die Rufnummer). Nur das jüngste Angebot je Gespräch gilt.
   - Gültig bis zum Ende des Gesprächs, höchstens 10 min; die Uhr wird hereingereicht.
   - Inhalt: der Entwurf in der Form der `createOrder`-Eingabe ohne `actor`, `channel` und `idempotency_key` (Schema daraus abgeleitet, eine Definition), dazu die Summe. Es entsteht nur aus `quoteOrder` und einem angenommenen Urteil (ADR 0040 Punkt 1).
   - Klasse a (Name, Adresse, Rufnummer, Notizen; [ADR 0016](0016-drei-datenklassen.md)): `tenant_id`, RLS, Zwei-Tenant-Test; nie in `order_events`, Log, Fehlermeldung oder URL.
   - Abgelaufene Angebote löscht ein Aufräum-Takt (Abschnitt „Löschweg“).
3. **Anlegen aus dem Angebot.**
   - Die KI schickt nur die `quote_id`. Der Server setzt Akteur `voice` und Kanal `voice`.
   - Gibt es zum Schlüssel `quote:<id>` schon eine Bestellung, wird sie geliefert, auch nach Ablauf des Angebots (Wiederholung nach 503).
   - Sonst typisiert `quote_unknown` (auch fremdes Restaurant oder anderes Gespräch), `quote_superseded` oder `quote_expired`.
   - Sonst `createOrder` mit dem Entwurf, Schlüssel `quote:<id>` und `expected_total_cents` = Summe des Angebots. `total_changed` heißt: neues Angebot, neue Zusammenfassung, neues Ja.
   - Je Anruf höchstens eine Bestellung: Hat der Anruf schon eine aus einem anderen Angebot, gilt `already_ordered`. Das ist eine Regel des Moduls `voice`, nicht des Kerns.
4. **Fristen.** Anlegen 6 s am Server (Retell 8 s, eine Wiederholung). Prüf-Funktionen: Grenzwert bei Retell 4 s statt 5 s, am Server weiter 2 s (Studio K12, K17). Nach Fristablauf beim Anlegen antwortet der Server mit 503 statt mit der Übergabe; die Wiederholung findet die Bestellung über den Schlüssel. Der Endsatz der KI behauptet nie „nicht angelegt“.
5. **Q85 · volle Adresse.** Die KI verlangt immer die volle Adresse; nennt der Gast nur einen bekannten Ort, übergibt sie an einen Menschen. Die Akteur-Regel in `createOrder` (ADR 0040, Nachtrag 2026-11-04) bleibt unverändert.
6. **Testmarke je Agent.** Ein Test-Restaurant mit eigenem Agenten; alles dort zählt als Test, nicht für die Provision. Gehört zu [ADR 0069](0069-betreiber-bereich-abrechnung-und-provision.md); der Nachtrag dort folgt mit V4.4. *(Berichtigt im Nachtrag 2026-12-10: Die Marke hängt am Restaurant.)*
7. **Abgrenzung.** Der Rückruf-Zettel (K13, K26) kommt mit V5 in ein eigenes ADR oder einen Nachtrag, die Großbestellung (K15) mit V4.6.

## Löschweg des Angebots (entschieden: Weg a)

- **Weg a · nur Aufräumen (gewählt).** Ein Takt im Serverprozess nach dem Muster der Löschfrist-Durchsicht ([ADR 0066](0066-kundeneintrag-und-loeschweg.md) Abschnitt 6): je Restaurant in `withTenant`, nur diese Tabelle, kurzer Takt (Vorschlag: jede Minute) und einmal beim Start. Zusätzlich löscht das Ende des Gesprächs dessen Angebote sofort über einen Kern-Befehl. Scheitert der Takt, meldet er das über den Meldeweg ([ADR 0060](0060-fehler-meldeweg-ohne-sentry.md)).
- **Weg b · zusätzlich im Löschweg nach ADR 0066 (verworfen).** Das Angebot bräuchte `contact_phone_key`, eine weitere Zielart in `deletion_log` und Tests in `eraseCustomerData`.
- **Begründung für a:** Ein Angebot lebt höchstens 10 min. Ein Antrag auf Auskunft oder Löschung trifft praktisch nie ein lebendes Angebot. Das Register braucht es nicht: Es schützt Löschungen vor einem Rückspielen. Ein zurückgespieltes Angebot ist aber immer abgelaufen, wird nie mehr angenommen (`quote_expired`) und beim ersten Takt gelöscht. Weg b brächte Code, einen Index mit Personenbezug und Tests für ein Zeitfenster von Minuten (Prüfliste 8).
- **Pflicht bei Weg a:** In ADR 0066 Abschnitt 8 und im Verarbeitungsverzeichnis als kurzlebige Kopie benennen; Sicherungen enthalten sie bis zu deren Ablauf.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Angebot im Kern + Summenprüfung in `createOrder` (gewählt)** | angelegt wird genau das Vorgelesene, eine Rechnung; WhatsApp nutzt dasselbe | eine Tabelle mit Klasse-a-Daten und ein Takt |
| Kein Angebot, die KI schickt nach dem Ja die Positionen erneut | nichts zu speichern | das Sprachmodell hält Positionen nach dem Ja; Abweichung vom Vorgelesenen möglich (Regel 5) |
| Summe vor `createOrder` in eigener Transaktion prüfen | `createOrder` bleibt unverändert | dazwischen kann sich die Karte ändern (K11) |
| Angebot im Modul `voice`, daneben `wa_quotes` | Kern bleibt kleiner | zwei Kopien derselben Form; Rückruf-Zettel und Anlegen brauchen es im Kern |
| Preis des Angebots garantieren, auch wenn die Karte sich ändert | Gast hört nie „geändert“ | zweite Preiswahrheit neben `createOrder` (Regel 3, 5) |

## Prüfliste

Monolith: eine Tabelle und ein Takt im bestehenden Prozess. Modulgrenze: Angebot und Anlegen im Kern, `voice` ruft nur Kern-Befehle. Ein Eingang: angelegt wird nur über `createOrder`. Deterministisch: Summe, Ablauf und Gültigkeit sind Code, das Sprachmodell liefert nur die `quote_id`. Adapter: Retell-Eigenes bleibt im Adapter. `tenant_id` und RLS: ja. Internetausfall: Küche und Bon unberührt. Neue Teile: ein Feld, eine Tabelle, ein Takt.

## Folgen

- V4.1 ändert `createOrder` ohne Migration; V4.2 bringt `order_quotes` (Migration, Zwei-Tenant-Test).
- ADR 0040 Punkt 8 ist abgelöst (Nachtrag dort), die Reihenfolge aus Punkt 5 um die Summenprüfung ergänzt.
- Nachzuziehen durch `doc-updater` nach Sirats Zustimmung: Briefing §5.4 (Anlegen aus dem Angebot), Q85 in `open-questions.md`, Studio K10 (Löschweg: Weg a statt „im Löschweg nach ADR 0066“), ADR 0066 Abschnitt 8 (kurzlebige Kopie). Nachträge zu ADR 0060, 0068 und 0069 kommen mit V4.4 und V4.5.
- Die Pflicht bei Weg a ist für ADR 0066 (Abschnitt 8, Nachtrag 2026-12-08) und das Datenwörterbuch (`order_quotes`) erledigt. Ein Verarbeitungsverzeichnis gibt es im Repo noch nicht; der Eintrag bleibt offen bis zum Verzeichnis, das nach Briefing §6 vor dem Piloten stehen muss.
- Die `quote_id` ist kein Inhaber-Token im Sinne von `security.md`: Sie ist an Restaurant und Gespräch gebunden und zufällig (UUID). Eine Wiederholung mit einer schon angelegten Nummer liefert die Bestellung auch an ein anderes Gespräch desselben Restaurants; das ist gewollt (Punkt 3). *(Berichtigt im Nachtrag 2026-12-10: Ein anderer Anruf bekommt `quote_unknown`.)*

## Nachtrag 2026-12-10 (V4.4, `create_order`)

**Ergebnisse von `create_order`.** Die KI schickt nur `quote_id` (striktes Schema).

- `ordered`: Aus dem Angebot entsteht genau eine Bestellung, Kanal `voice`, unquittiert, in der Annahme mit „· KI“. Der Abschlusssatz nennt keine Bestellnummer, nur „aufgenommen“ und die vorgelesenen Minuten.
- `total_changed` mit `next_step` `requote`: Der Preis hat sich geändert. Der Server legt aus demselben Entwurf sofort ein neues Angebot an (neue Nummer, Summe, Zusammenfassung); eine Bestellung entsteht nicht. Die KI liest vor und holt ein neues Ja.
- Eine Wiederholung mit derselben Nummer im selben Anruf liefert dieselbe Bestellung, auch nach einer Preisänderung. Nach dem Gesprächsende gibt es nur noch diese Wiederholung.
- `already_ordered`: Der Anruf hat schon eine Bestellung aus einem anderen Angebot. `quote_unknown`, `quote_superseded`, `quote_expired`, `day_closed` wie in Punkt 3. Erwartbare Ablehnungen des Kerns (etwa ein Gericht nicht mehr verfügbar) ergeben `order_rejected` mit dem Code des Kerns. Alle diese Fälle übergeben an einen Menschen; angelegt ist nichts.
- Der Anruf hält seine Bestellung in `voice_calls.order_id` mit `outcome = 'ordered'`, in derselben Transaktion. Die Spalte wird einmal gesetzt und danach nie geändert (Trigger, Migration 0059). Endet ein Anruf ohne Bestellung, setzt das Ende `no_order`; `ordered` bleibt.

**Siegel.** Eine Antwort, die etwas festschreibt (Bestellung oder neues Angebot), wird erst festgeschrieben, wenn sie ihr Schema bestanden hat. Der Handler reicht die Prüfung als `checkAnswer` in die Transaktion; lehnt sie ab, rollt die Transaktion zurück. Bei `quote_order` macht der Server die älteren Angebote des Gesprächs in derselben Transaktion ungültig. Das neue Angebot liegt in einem Savepoint; eine Ablehnung oder ein Wurf rollt nur diesen zurück. So bleibt kein Angebot liegen, das die KI nie vorlesen konnte, und kein älteres wird wieder gültig.

**Fristen und 503.** `create_order` hat am Server 6 s ab Eingang. Ist der Ausgang unklar, antwortet der Server 503 ohne Satz, nie mit „nicht angelegt“. Unklar heißt: Die Frist ist um, der Anruf ist gesperrt, das Anlegen scheiterte unerwartet, der Agent ist unbekannt oder nicht nachschlagbar, oder die Drossel greift. Die Wiederholung findet die Bestellung über `quote:<id>` oder legt sie an. Prüf-Funktionen und `quote_order` bleiben bei 2 s und antworten immer mit 200. Sperrfristen: beim Anlegen 800 ms je Wartestelle (höchstens sechs, zusammen unter 6 s), beim Gesprächsende 2 s. Eine aufgelöste Verklemmung (40P01) gilt wie die abgelaufene Sperrfrist (55P03) als belegt und gefahrlos wiederholbar.

**Bedingung für V4.5.** Vorlage v2 gibt `create_order` bei Retell 8 s und eine Wiederholung. Heute stehen alle Werkzeuge auf 4 s und 0 Wiederholungen (`voice-retell-setup.ts`, `check.ts`). Sonst kann eine Bestellung doppelt entstehen. Dass Retell nach einem 503 wiederholt, muss vor dem Livegang belegt sein.

**Punkt 3 im Code.** „Sonst `createOrder`“ heißt: derselbe Schreibweg wie `createOrder` (Schema, Rechnung, Urteil, Summenprüfung, Ereignis). Aufgerufen wird er über die paketinterne Variante `createOrderUnderQuoteKey`, die zusätzlich nur die vorgelesene Zeit des Angebots schreibt (`order_quotes.promised_minutes` → `orders.quoted_minutes`). `createOrder` selbst und die Route der Annahme von Hand lehnen jeden Schlüssel mit dem Präfix `quote:` in jeder Schreibweise als ungültig ab. Die Variante wird nicht über `@fluvo/core` exportiert. Regel 3 bleibt gewahrt: Der Kern verzweigt nach der Herkunft des Schlüssels, nie nach dem Kanal.

**Berichtigung zu Punkt 6.** Die Testmarke hängt am Restaurant (`tenants.is_test`), nicht am Agenten. Die Laufzeitrolle darf sie nicht ändern. Beim Anlegen übernimmt der Kern sie in `orders.is_test`. Der Weg bleibt ein Test-Restaurant mit eigenem Agenten; Messvorgabe im Nachtrag zu ADR 0069.

**Berichtigung zu „Folgen“, letzter Punkt.** Eine Wiederholung liefert die Bestellung nur dem Anruf, der sie angelegt hat. Ein anderer Anruf desselben Restaurants bekommt zur selben Nummer `quote_unknown`. Diese Regel hält das Modul `voice` über `voice_calls.order_id`, unter der Sperre der Anruf-Zeile.

## Nachtrag 2026-12-10 (Vorlage v2)

- **Zu Punkt 3 · Anlegen nach dem Ja:** In Vorlage v2 ruft die KI `create_order` nur auf das ausdrückliche Ja zur Zusammenfassung (oder zur neuen nach `requote`) und nur mit `quote_id`. Die Nummer setzt Retell aus der Variable ein, die `quote_order` abgelegt hat (`const`), nicht das Sprachmodell. Nummer und Zusammenfassung kommen nur vom Server.
- **Zu Punkt 4:** Die Bedingung aus dem Nachtrag V4.4 steht in der Vorlage: `create_order` 8 s und eine Wiederholung, die übrigen Werkzeuge 4 s ohne. Der Beleg, dass Retell nach 503 wiederholt, steht aus (Web-Call). Für diese Probe verkürzt `FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS` (1–6000 ms) die Frist nur für Test-Restaurants (`tenants.is_test`); alle anderen behalten 6 s. Weil das Anlegen dafür die Marke liest, wartet es an höchstens sieben statt sechs Stellen (je 800 ms, zusammen unter 6 s).
- **Bereinigung der Argumente von `quote_order`:** Vor dem strikten Schema gelten leere, nur aus Leerzeichen bestehende oder `null`-Felder als nicht genannt, und eine Adresse bei Abholung fällt weg. Gelesen werden nur eigene Felder. Was danach ungültig bleibt (unsichtbare Zeichen, unbekannte Felder, falsche Typen), ist `invalid_arguments`.
- **Zu Punkt 5 · PLZ-Rückfrage:** Fehlt bei Lieferung die PLZ (leer, `null` oder ganz weg) oder ist die Adresse `null`, fällt die Adresse weg und der Server antwortet `address_missing` mit `ask_postal_code`. Fehlen Straße oder Hausnummer, antwortet er `street_missing`. In beiden Fällen entsteht kein Angebot, und ältere Angebote des Gesprächs werden ungültig.

## Wann neu bewerten

- Ein Kanal braucht Angebote, die länger als einige Minuten gelten (etwa WhatsApp): dann Weg b und die Frist neu prüfen.
- Ein Anruf soll mehr als eine Bestellung anlegen dürfen.

## Nachtrag 2026-12-12 · Rückruf-Zettel und Einwilligung (AP-221)

Den unter „Abgrenzung“ ausgenommenen Zettel regelt [ADR 0074](0074-rueckruf-zettel-im-kern.md). `create_order` nimmt dazu die Antwort auf „Adresse merken?“ an und hängt die Bestellung an einen offenen Zettel des Gesprächs. Das Anlegen wartet damit an höchstens neun Stellen (neu: Rufnummern-Regel, Kundeneintrag, Zettel); die Sperrfrist sinkt von 800 auf 650 ms je Stelle, zusammen unter 6 s.

## Nachtrag 2026-12-14 · Gemerkte Adresse im Angebot (AP-221)

`quote_order` nimmt statt der Adresse das Merkmal `use_remembered_address`; der Server schlägt sie nach (ADR 0074 B5). Das Angebot trägt dann `delivery_address_remembered`, damit die Zusammenfassung nur die Straße nennt. An `createOrder` geht diese Markierung nicht weiter.

## Nachtrag 2026-12-25 · Rufnummer, Notiz und Ablehnung nach dem Ja (AP-284)

**Status: angenommen (Sirat, 2026-12-25).**

- **Genannte Rufnummer.** `quote_order` nimmt `contact_phone` an, bei Lieferung und Abholung. Sie zählt nur, wenn der Anruf keine Nummer mitbringt; eine übermittelte geht immer vor, und nennt der Gast eine andere, sagt ihm die Zusammenfassung, welche gilt. Die eigene Nummer des Restaurants (Rufumleitung) gilt als keine. Fehlt bei Lieferung jede Nummer, fragt der Server einmal (`phone_missing`, `ask_phone`), nach einer unbrauchbaren ein zweites Mal, und nimmt die Bestellung danach auch ohne an. Eine genannte Nummer ist ungeprüft: Sie dient nur dem Rückruf bei der Lieferung und ist nie Grundlage, um einen Stammkunden zu erkennen oder eine Adresse zu merken.
- **Zu Punkt 3 · Ablehnung nach dem Ja.** `order_rejected` legt weiter nichts an. Statt das Gespräch zu beenden, holt die Vorlage ein neues Angebot im selben Gespräch; es nennt das Gericht, das fehlt. Die Grenze von zehn Angeboten je Gespräch bleibt.
- **Zusammenfassung in Teilen.** Das Siegel schreibt das Angebot nur fest, wenn auch die Teile (`summary_parts`) zur Antwortform passen.

## Nachtrag 2026-12-26 · Sperrfrist beim Festschreiben (AP-289)

**Status:** angenommen (Sirat, 2026-12-26). Berichtigt die Rechnung aus dem Nachtrag 2026-12-12.

- Das Festschreiben zählt als letzte Wartestelle. Es bekommt, was von der Frist des Aufrufs ab Eingang übrig ist (ohne 0,1 s für die Antwort), mindestens die Frist je Stelle. Das gilt auch für den Rückruf-Zettel (ADR 0074).
- Die Fristen der übrigen Stellen bleiben. „Höchstens neun Stellen“ stimmt nicht: Es gibt mehr, die Liste steht in `check-port.ts`. Neun gleichzeitig belegte, das Festschreiben eingeschlossen, bleiben unter 6 s. Sind mehr belegt, bleibt es bei 503, und die Wiederholung findet die Bestellung oder legt sie an.
- Der Kern bleibt unverändert; die Frist kennt nur das Telefon-Modul.

## Nachtrag 2026-12-28 · Wunschzeit im Angebot (AP-230)

**Status: angenommen (Sirat, 2026-12-28).**

- `quote_order` nimmt Tag (als Wort) und Uhrzeit an; Datum und Prüfung liegen beim Server. Das Angebot trägt die Wunschzeit im Entwurf und keine zugesagten Minuten.
- Liegt die Wunschzeit vor der üblichen Abhol- oder Lieferzeit, entsteht kein Angebot (`requested_time_too_soon`). Ohne gepflegte Zeit gibt es keine Grenze.
- Nach dem Ja prüft der Kern wie bei jeder Vorbestellung, ob die Zeit noch kommt und dann geöffnet ist. „Zu kurzfristig“ prüft er nicht noch einmal: Der Gast hat das Angebot rechtzeitig gehört.

## Nachtrag 2026-12-28 · Große Bestellung (AP-230)

**Status: angenommen (Sirat, 2026-12-28).** Ergänzt Punkt 7.

- Über der Grenze des Restaurants und ohne genug Vorlauf legt der Kern weder Angebot noch Bestellung an (`large_order`). Geprüft wird beim Ablegen des Angebots und noch einmal nach dem Ja, falls der Inhaber die Grenze inzwischen gesenkt hat.
- Der Vorlauf zählt ab dem Ablegen des Angebots, auch bei der zweiten Prüfung: Die Minuten zwischen Vorlesen und Ja kippen keine Vorbestellung.
- Die Regel liegt nur im Weg des Angebots, nicht in der gemeinsamen Rechnung: Wer eine Bestellung von Hand aufnimmt, ist der Mensch, an den die KI übergäbe.
