# 0053 · Lieferzone ist ein benannter Ortsteil mit genau einer PLZ (AP-109)

- **Status:** angenommen
- **Stufe:** [STACK] — ändert FA-17 B18 („Zone = Liste von PLZ und/oder Ortsteil-Namen"). Respektiert [FEST] Regel 3 (ein Eingang, `createOrder` bleibt kanalfrei), Regel 5 (Zuordnung ist deterministischer Code), Regel 6 (`delivery_zones` trägt schon `tenant_id` und RLS) und Regel 7 (Event-Log nur anfügen). Kein neues bewegliches Teil.
- **Datum:** 2026-11-10
- **Entschieden von:** Sirat am 2026-11-10 (Vorführung Inhaberbereich; „ganze PLZ: ja", „Zeitraster streichen")

## Anlass

Das Restaurant denkt in benannten Ortsteilen („Musterstadt/Nord", „Musterstadt/Süd") mit eigener Gebühr und eigenem Mindestwert, oft mit derselben PLZ. Heute hat eine Zone eine Liste von Orten (AP-103); die Annahme sieht „PLZ Ortsteil" statt des Zonennamens.

## Entscheidung

1. **Zone = benannter Ortsteil:** genau eine PLZ, ein im Restaurant eindeutiger Name (normalisiert, nur aktive Zonen), eigene Lieferzeit, Liefergebühr, Mindestbestellwert. Mehrere Zonen dürfen dieselbe PLZ haben.
2. **Modell (neue Migration):** `delivery_zones.postal_code` (nullable; fehlt sie, ist das ein Pflege-Hinweis nach ADR [0041](0041-lesewege-fehlpflege-einzeln-aussortieren.md), die Zone wird nicht angeboten), Unique-Index auf `(tenant_id, lower(trim(name)))` für aktive Zonen, `GRANT UPDATE (postal_code)`. Übernahme: Zone mit genau einem aktiven Ort übernimmt dessen PLZ, sonst NULL. `delivery_zone_areas` wird stillgelegt (keine Rechte für `fluvo_app`, kein Leseweg); Löschen später per eigener Migration.
3. **Zuordnung Adresse → Zone, deterministisch im Kern:** Kandidaten = aktive Zonen gleicher normalisierter PLZ. Keine → außerhalb. Ortsteil gleich Zonenname → diese Zone. Genau ein Kandidat → diese Zone gilt für die ganze PLZ. Sonst mehrdeutig (KI übergibt, Annahme wählt).
4. **Annahme:** wählt die Zone beim Namen und schickt sie als Adresse (PLZ der Zone, Zonenname als Ortsteil). Keine Zonen-ID in `createOrder`; Beträge bestimmt der Server.
5. **Event-Log:** Alte Ereignisse (`delivery_zone.area_added`/`area_removed`, `created` mit `area_ids`) bleiben unverändert und lesbar. Neue Ereignisse tragen die PLZ; `updated` optional `postal_code_from`/`postal_code_to`. Die PLZ darf geändert werden, mit Ereignis.
6. **Straßenvorschläge:** Filter über `delivery_zones.postal_code`; bei geteilter PLZ nur ein Treffer, wenn der OSM-Ortsteil gleich dem Zonennamen ist, sonst wählt die Annahme. Die Entscheidung von ADR [0029](0029-strassenliste-ohne-tenant-id.md) bleibt, nur ihre Folgen ändern sich.
7. Der Block „Zeitraster" im Prototyp `inhaber-lieferzonen` wird gestrichen.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Eigene PLZ-Spalte, Name eindeutig (gewählt)** | Name ist das, was das Restaurant sagt; „ganze PLZ" mit einer Zone bleibt möglich; ein Zuordnungsweg | Migration mit Übernahme; Altereignisse mit `area_ids` bleiben im Trail |
| Zone mit genau einem Ort erzwingen | keine Schemaänderung | Name doppelt (Zone und Ort); „ganze PLZ" geht verloren |
| Zonen-ID in `createOrder` | eindeutige Wahl ohne Namensvergleich | zwei Zuordnungswege (Adresse und ID); erst bei Bedarf |

## Folgen

- **Nachzuziehen (nicht hier):** FA-17, FA-05, ADR 0029 (Folgen), ADR 0041 (neue Problemart fehlende PLZ), Q46, Q47, Datenwörterbuch, ER-Modell.
- Seed bekommt zwei Zonen mit derselben PLZ.
- Die Übernahme setzt die PLZ nur, wenn der einzige aktive Ort keinen Ortsteil hat (auch ein Ortsteil gleich dem Zonennamen vergrößerte sonst das Gebiet auf die ganze PLZ); sonst bleibt die Zone ohne PLZ und erscheint als Pflege-Hinweis. Bestehende doppelte Namen lassen die Migration mit Meldung abbrechen; es gibt nur Entwicklungsdaten, keinen Betrieb.
- **Grenzfall:** Beim Ändern gilt die gespeicherte Zone der Bestellung; neu gewählt wird nur, wenn sie nicht mehr angeboten wird.

## Wann neu bewerten

- Wenn die KI angebunden ist und mehrdeutige Zuordnungen oft übergeben werden.
- Wenn Umbenennen von Zonen Ablehnungen (Name nicht mehr gleich Ortsteil) auslöst — dann Zonen-ID in `createOrder` prüfen.

## Nachtrag 2026-12-30 (AP-309 S1) · Am Telefon: bestätigter Ort bleibt, unbekannter Ortsteil wird einmal erfragt

- **Status:** vorgeschlagen. Setzt FA-01 7b um (Sirat, 2026-09-23); Punkt 3 der Entscheidung gilt sonst weiter.

Punkt 3 endete am Telefon bei „mehrdeutig, KI übergibt“. Zwei Testgespräche brachen deshalb ab: Die KI schrieb den Ortsteil anders auf als den Zonennamen.

1. **Bestätigter Ort.** Ergibt die Adressprüfung eine Zone, merkt sich der Server je Restaurant und Anruf deren Kennung und einen Hash der genannten Straße, im Arbeitsspeicher nach [ADR 0036](0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md) D2. Die nächste Prüfung ersetzt oder löscht ihn, das Gesprächsende löscht ihn. PLZ und Name liest er beim Angebot frisch unter dem Restaurant.
2. **Nutzung beim Angebot.** Die Zuordnung aus Punkt 3 geht vor: Bestimmt die Adresse eine Zone oder keine, gilt das. Nur bei „mehrdeutig“ und gleicher Straße und PLZ gilt die bestätigte Zone, und nur, wenn der genannte Ortsteil ihr nicht widerspricht: Er fehlt, ist ein Teil ihres Namens oder umgekehrt, oder weicht je Wort um höchstens einen Laut ab (Ziffern und Wörter unter drei Buchstaben müssen genau stimmen), und keine andere Zone des Restaurants passt besser. Der Entwurf ([ADR 0070](0070-angebot-mit-nummer.md)) trägt dann ihren Namen, die Bestellung ebenso.
3. **Rückfrage.** Ein Ortsteil, der auf einer geteilten PLZ zu keiner Zone passt, ergibt einmal die Frage mit den Orten zur Wahl, beim zweiten Mal in Folge die Übergabe. Ein doppelter Name und eine Zone ohne Gebühr oder Mindestwert übergeben sofort.
4. **Verlust.** Nach Neustart oder in einem zweiten Prozess fehlt der bestätigte Ort: Dann gilt Punkt 3 dieses Nachtrags, nie eine geratene Zone.

**Bekannte Grenze:** Wechselt der Gast nur den Ort bei gleicher Straße und PLZ und gibt die KI das nicht weiter, bleibt der bestätigte Ort. Die Zusammenfassung nennt den Ort noch nicht (AP-309 S4). Wie oft der bestätigte Ort einspringt, zeigt die Logzeile (`confirmed_place_used`).

**Neu bewerten:** sobald mehr als ein Server-Prozess Anrufe bedient (wie ADR 0036 D2).
