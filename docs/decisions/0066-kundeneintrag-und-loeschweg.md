# 0066 · Kundeneintrag, Löschweg, Betroffenenrechte und Löschregister (AP-080, AP-088)

- **Status:** angenommen (2026-11-19); Nachtrag Indizes vom 2026-12-26 vorgeschlagen, wartet auf Sirat
- **Datum:** 2026-11-19
- **Stufe:** [STACK] — baut [ADR 0007](0007-storno-annahme-und-kundenstamm.md) (Kundenstamm, Weg B), [ADR 0016](0016-drei-datenklassen.md) (drei Datenklassen, harte a-Zeilen-Löschung), [ADR 0038](0038-suche-mit-personendaten-nur-post-body.md) (Suche mit Personendaten) und [ADR 0062](0062-sicherung-zugang-ort-zeitplan.md) (Sicherung, Löschregister) für den Bau aus. Berührt die [FEST]-Regeln 3 (ein Eingang), 6 (Mandantentrennung), 7 (Event-Log unveränderlich) und 8 (keine Personendaten in Logs) **in ihrem Sinn**, ändert keine. **Keine [FEST]-Entscheidung wird neu aufgemacht.** Die Entscheidung trifft Sirat.
- **Entschieden von:** Sirat, 2026-11-19 — alle Empfehlungen F1–F8 angenommen; siehe „Entscheidung Sirat“

## Entscheidung Sirat (2026-11-19)

Alle Empfehlungen angenommen. Wo der Text unten anders lautet, gilt diese Liste:

- **F1:** nach Übernahme „merken“ = Ja; „Nein“ lässt den Eintrag unverändert.
- **F2:** Ziffern-Suchschlüssel `phone_key` ohne neue Abhängigkeit, Index darauf, Altdaten per Migration nachziehen.
- **F3:** Bestellnummer als zweiter Lösch-Einstieg.
- **F4:** Auskunft als Anzeige und JSON-Datei; Druck später.
- **F5:** zwei Einstellungen je Restaurant: Kundeneintrag 24 Monate ab letzter Bestellung; Kundendaten in Bestellungen 24 Monate ab Bestelldatum — vorläufig, bis der Anwalt antwortet. Auslöser einstellbar.
- **F6:** **eine** Adresse je Kundeneintrag, als Spalten in `customers`; **keine** Tabelle `customer_addresses`, kein `known_place_id` (FA-24 ist nicht Teil).
- **F7:** Register-Schieber jede Minute, Alarm bei Stau.
- **F8 (nachgeschärft 2026-11-19):** gemerkter Kunde nur bei **genauem Treffer auf die ganze Rufnummer** (gleicher `phone_key`), höchstens ein Treffer, gedrosselt; keine Vorschläge zu Teilnummern. Der Prototyp wird angepasst.
- **Abholung:** kein „Kunde merken?“, nur bei Lieferung (Prototyp, Sirat 2026-10-18).
- **Löschen (Sirat, 2026-11-19, beim Prototyp „Kundendaten“):** zwei Wege je Rufnummer — „Nur den Kundeneintrag löschen“ (Widerruf; Bestellungen behalten ihre Daten bis zur Frist) und „Alles zu dieser Rufnummer löschen“; per Bestellnummer „Kundendaten dieser Bestellung löschen“. **Offene Bestellungen werden nicht gelöscht** (typisiertes Ergebnis, nichts gelöscht), sonst fehlt dem Fahrer die Adresse.
- **Auskunft:** nur Kundendaten (Name, Rufnummer, Adresse, Notizen, Bestellnummer, Datum, Art), keine Gerichte und Beträge.
- **Übernahme:** nach dem Antippen eines gemerkten Kunden erscheint der Hinweis „Gemerkter Kunde übernommen.".
- **Eintrag verlängern:** nur eine Bestellung mit „Ja" frischt den Kundeneintrag auf; „Nein" verlängert nicht.
- **Löschfrist im Inhaber-Bereich:** nur die Monate sind einstellbar (1–24, Vorgabe und Obergrenze 24); der Inhaber kann nur **verkürzen**, mit ausdrücklicher Bestätigung. Der Auslöser bleibt fest im Code.

## Anlass

Zwei Pakete werden zusammen gebaut: **AP-080** („Adresse merken?" und Kundeneintrag) und **AP-088** (Löschweg und Betroffenenrechte). Beide brauchen zuerst ein Datenmodell und eine Handvoll Architektur-Entscheidungen, die heute offen sind: Es gibt bisher **keine** Tabelle für Kundeneinträge (nur `order_customer_details` an der einzelnen Bestellung), **keinen** Löschweg und **kein** Löschregister. ADR 0062 Abschnitt A macht das Löschregister zur Vorbedingung für echte Kundendaten („**Ohne Register keine echten Kundendaten.**"); ADR 0038 Punkt 5 verlangt für eine Suche über alle Zeiträume einen eigenen ADR — das ist dieser.

**Neue Vorgabe (Sirat, 2026-11-19, vorläufige Angabe des Anwalts):** Kundeneinträge dürfen **24 Monate** gespeichert bleiben (bisher angenommen: 12). Gebaut wird das als **Einstellung je Restaurant mit Vorgabe 24 Monate**, nicht fest verdrahtet. Was die Frist auslöst (letzte Bestellung? Anlage? letzte Übernahme?) und ob sie auch für Kundendaten **in** Bestellungen gilt, ist nicht gesagt — hier als Frage an Sirat ausgewiesen, der Bau hält beide Antworten offen.

Die Abschnitte 1–9 unten folgen den neun Klärpunkten aus dem Auftrag; jeder nennt Wege, Folgen und — wo nötig — eine Frage an Sirat. Die Fristen und die Reichweite bleiben beim Anwalt (Q10), die Struktur entscheidet dieser ADR.

## Entscheidung (Kurzfassung)

1. Ein Kundeneintrag je Restaurant in zwei a-Tabellen (`customers`, `customer_addresses`); der Einwilligungs-Nachweis als personenfreies `order_events`-Ereignis. 2. Rufnummer als Ziffern-Suchschlüssel in einer eigenen Spalte, ohne neue Abhängigkeit. 3. Zwei getrennte Suchen (gemerkte Kunden bei der Übernahme; Auskunft/Löschung über alle Zeiträume), beide als `POST`, gedrosselt, in `withTenant`. 4.–6. Löschweg, Auskunft und eine Löschfrist-Durchsicht im Serverprozess, tabellen-scharf, jede Löschung durch eine einzige Kern-Funktion. 7. Das **Löschregister** ist eine nur-anfügen-Tabelle in der Datenbank, die der Sicherungs-Container zeitnah als eigene, verschlüsselte Objekte zum zweiten Ort (OVH) schiebt; nach einem Rückspielen wendet ein Betreiber-Befehl mit der Laufzeitrolle die Einträge an. **Alles unten steht unter Sirats Freigabe.**

---

## 1 · Tabellen für Kundeneinträge, Einwilligungs-Nachweis, Verhältnis zur Bestellung

**Zwei neue Tabellen, Klasse a** (DSGVO-löschbar, ADR 0016), wie im K5-Datenwörterbuch vorgezeichnet (`customers`, `customer_addresses`). Beide tragen `tenant_id` und bekommen RLS wie jede fluvo-Tabelle (Regel 6).

**`customers` — Stammkunde je Restaurant (Klasse a):**

| Spalte | Form | Bemerkung |
|---|---|---|
| `id` | UUID | — |
| `tenant_id` | UUID | Mandanten-Wand. |
| `phone_display` | Text | Rufnummer wie erfasst, nur ohne Rand-Leerraum (für die Anzeige). |
| `phone_key` | Text | **Suchschlüssel**, bereinigte Ziffernfolge (Abschnitt 2). `unique (tenant_id, phone_key)` — ein Eintrag je Rufnummer je Restaurant. |
| `name` | Text, leer erlaubt | — |
| `consent` | Ja/Nein | **Nur der Ist-Zustand** „Adresse merken". Der Eintrag existiert nur, wenn `true`. Der Nachweis liegt woanders (siehe unten). |
| `consent_logged_at` | Zeitpunkt | Wann die Einwilligung festgehalten wurde. |
| `created_at` | Zeitpunkt | Anlage. |
| `last_order_at` | Zeitpunkt, leer erlaubt | Zeitpunkt der letzten Bestellung über diesen Eintrag. |
| `last_taken_over_at` | Zeitpunkt, leer erlaubt | Zeitpunkt der letzten Übernahme bei einer neuen Bestellung. |

Die drei Zeitpunkte (`created_at`, `last_order_at`, `last_taken_over_at`) stehen bewusst **alle** da, damit der **Auslöser der 24-Monats-Frist eine Einstellung** sein kann und kein Schema-Umbau, falls der Anwalt einen anderen Auslöser nennt (Abschnitt 6, Frage an Sirat).

**`customer_addresses` — gemerkte Adresse(n) (Klasse a):**

| Spalte | Form | Bemerkung |
|---|---|---|
| `id` | UUID | — |
| `tenant_id` | UUID | — |
| `customer_id` | UUID | Verweis auf `customers`. |
| `street` / `house_number` / `postal_code` | Text | strukturiert. |
| `city_district` | Text, leer erlaubt | Ort/Ortsteil. |
| `floor` | Text, leer erlaubt | Stockwerk. |
| `known_place_id` | UUID, leer erlaubt | statt Adresse ein bekannter Lieferort (FA-24, später). |

Ob eine Rufnummer **mehrere** Adressen haben darf, ist in FA-02 offen (Sirat). Das Modell erlaubt `1..n` (eine Rufnummer → mehrere Zeilen); der Pilot nutzt eine. → Frage F6.

**Einwilligungs-Nachweis ohne Audio — als Ereignis, nicht als Spalte.** Der Nachweis (wer/wann/Kanal/Antwort) gehört **nicht** in eine eigene Spalte, sondern als personenfreies `order_events`-Ereignis festgehalten (`consent.recorded`: Fragetext-Version, Antwort Ja/Nein, Bezug `order`/`call`, Zeit, Akteur als Art — **ohne Name, Rufnummer, Audio**; `consent.revoked` beim Widerruf). Begründung: Regel 7 verbietet `UPDATE`/`DELETE` auf `order_events`; der Nachweis muss den 10-Jahres-Trail überleben, auch wenn der Kundeneintrag später hart gelöscht wird. Weil das Ereignis **keine** Personendaten trägt, bleibt es nach einer Löschung zulässig im Log stehen (ADR 0016 Punkt 3, Skill `fluvo-compliance`). `customers.consent` bleibt nur der Ist-Zustand.

**Verhältnis Kundeneintrag ↔ Bestellung.** `order_customer_details` (Klasse a, an der einzelnen Bestellung) bekommt eine **optionale** Spalte `customer_id` (Verweis auf `customers`), gesetzt nur, wenn ein Kundeneintrag besteht oder entsteht. Eine **„Nein"-Antwort speichert keinen Kundeneintrag** — `order_customer_details` trägt dann die Kontaktdaten der einen Bestellung ohne `customer_id` (das Feld bleibt leer). So funktioniert die spätere Löschung über beide Wege (Skill: „`order_customer_details.contact_phone` kann ohne `customers`-Zeile existieren"). **`orders` (Klasse b, Beleg) bekommt keine `customer_id`** — der 10-Jahres-Beleg soll keinen pseudonymen Rückweg zur Person tragen (Datensparsamkeit, Q46-nah). `last_order_at` wird beim Anlegen am Kundeneintrag fortgeschrieben, nicht am Beleg.

**Wie „Ja/Nein/nicht gefragt" durch `createOrder` läuft, ohne dass der Kern Kanäle kennt (Regel 3).** Die kanal-spezifische Route (Hand, später Voice) übergibt `createOrder` ein Einwilligungs-Feld als **Parameter** — genau wie heute die Hand-Route `acknowledged: true` übergibt (FA-05 Nachtrag 2026-10-21), ohne dass der Kern nach Kanal verzweigt. Der Kern behandelt den Parameter einheitlich: bei **Ja** mit Rufnummer legt er `customers`/`customer_addresses` an bzw. frischt sie auf und schreibt `consent.recorded` — **im selben Transaktionsschritt** wie das Anlegen der Bestellung (eine Transaktion, damit Bestellung, Kundeneintrag und Nachweis nur gemeinsam entstehen). Bei **Nein / nicht gefragt** speichert er keinen Kundeneintrag. Der HTTP-Body darf das Feld setzen (es ist eine fachliche Eingabe, kein Projektions-Merkmal wie `acknowledged`); „nicht gefragt" wird wie „Nein" behandelt (FA-05 T3).

**Q62 (Vorbelegung nach Übernahme).** Nach Übernahme eines gemerkten Kunden steht „Adresse merken?" auf **Ja** (der Eintrag besteht), umstellbar. **„Nein" nach einer Übernahme löscht den bestehenden Eintrag nicht** — es unterlässt nur das Auffrischen; nur ein ausdrücklicher Widerruf (`consent.revoked`) oder die Löschung entfernt ihn. Das ist eine Produktregel → Frage F1 (Bestätigung).

## 2 · Rufnummern-Normalisierung (Q70)

Die Suche nach gemerkten Kunden und die Löschung per Rufnummer brauchen, dass „030 …" und „+49 30 …" zusammenfinden (sonst übersähe eine Anfrage Datensätze). Heute ist `order_customer_details.contact_phone` Freitext; die Tagesseiten-Suche vergleicht nur Ziffern (`regexp_replace(…, '[^0-9]', '')`, `phone-suffix-search.ts`).

**Empfehlung: ein bereinigter Ziffern-Suchschlüssel `phone_key` in einer eigenen Spalte**, deterministisch erzeugt beim Schreiben: Ziffern aus der Eingabe, führende „0"/„00" und Landesvorwahl des Restaurants auf **eine** Form gebracht (Inlandsformat-bereinigt, so dass „030 1234" und „+49 30 1234" denselben Schlüssel ergeben). Reine Rechenregel, **keine neue Abhängigkeit**. `customers.phone_key` trägt den Eindeutigkeits-Schlüssel je Restaurant; `order_customer_details` bekommt denselben Schlüssel (`contact_phone_key`), damit der Löschweg ohne Vollscan über Freitext greift.

**Echtes E.164** (mit Länderzuordnung, Durchwahl-Erkennung) bräuchte eine Bibliothek wie `libphonenumber` — das wäre eine **neue Abhängigkeit** (Regel: Rückfrage). → Frage F2. Empfehlung: für den Piloten der Ziffernschlüssel, E.164 bleibt Q70.

**Altdaten.** Beim Piloten liegen vor dem Bau noch keine echten Kundendaten vor (ADR 0062: ohne Register keine echten Kundendaten). `contact_phone_key` wird für neue Zeilen beim Schreiben gesetzt; bestehende Test-Zeilen zieht die Migration einmal nach (`regexp_replace` als Startwert). → in F2 mitentscheiden, falls E.164 gewählt wird.

**Index mit Personenbezug.** Für `customers` ist der Schlüssel-Index unvermeidlich (`unique (tenant_id, phone_key)`) und gehört zum Modell — **braucht Sirats Ja** (Q70 hält fest: keinen Index mit Personenbezug anlegen, bevor entschieden). Für `order_customer_details` **kein** zusätzlicher Rufnummern-Index: die Auskunft/Löschung über alle Zeiträume ist Inhaber-only, hart gedrosselt und klein im Bestand (Abschnitt 3/5); ein Scan je Restaurant genügt. → Frage F2.

## 3 · Suchen mit Personendaten

Zwei verschiedene Suchen, beide nach ADR 0038 (Begriff nur im `POST`-Body, nie in URL/Logs, Zod-strict, gedrosselt, in `withTenant`):

**(a) Gemerkte Kunden bei der Übernahme (FA-02, Teil von AP-080).** `POST /api/customers/search`, Body = Ziffernfolge (wie `PhoneSuffixSchema`). **Abweichung von ADR 0038 „Antwort nur IDs": die Antwort trägt hier Name und Adresse(n)** — begründet: die Übernahme muss das Formular füllen, es sind die **eigenen** Kundendaten des Restaurants, gezeigt dem **eigenen** Personal für eine Bestellung, die es gerade aufnimmt. Kein Personendatum in URL/Log; die Trefferdaten stehen nur im Antwort-Körper und im Arbeitsspeicher der Ansicht (nicht in Adresse, `history.state`, Speicher, Konsole). **Wer:** Annahme und Inhaber (beide haben heute Rufnummern-Recht, ADR 0038 Folgen). **Breite der Suche (Gegenlesen `compliance-guard`):** Liefert schon eine dreistellige Endung Name und Adresse, kann man den Kundenstamm Treffer für Treffer abfragen. Deshalb kein Suffix ab 3 Ziffern wie bei der Tagesseite, sondern entweder **genauer Treffer auf die vollständige Rufnummer** oder eine **lange Mindest-Endung mit harter Treffergrenze** (z. B. ab 7 Ziffern, höchstens 3 Treffer). Der Prototyp zeigt die Liste ab 3 Ziffern (Sirat 2026-10-18) — das muss angepasst werden. → Frage F8.

**(b) Auskunft/Löschung über alle Zeiträume (ADR 0038 Punkt 5, AP-088).** `POST /api/privacy/search` im (neuen) Modul-Gedanken „privacy" — im Piloten als Routen in `apps/api`, kein eigenes Paket. Body = Ziffernfolge bzw. Bestellnummer (Abschnitt 4). Sucht über `customers` **und** `order_customer_details` aller Fassungen desselben Restaurants (keine Tagesseiten-Vorauswahl — das ist der Unterschied zu ADR 0038, der diesen eigenen ADR verlangt). **Wer:** nur **Inhaber**. Hart gedrosselt (eigene Drossel-Instanz, ADR 0036), damit sich der Bestand nicht Ziffer für Ziffer abfragen lässt. Für die Auskunft trägt die Antwort die Daten (es ist eine DSGVO-Auskunft an den Verantwortlichen); für die Löschung genügen die IDs.

**Index mit Personenbezug:** nur der Schlüssel-Index auf `customers` (Abschnitt 2); kein weiterer. → Frage F2.

## 4 · Löschweg

Eine **einzige Kern-Funktion** führt jede harte Löschung aus (von Hand ausgelöst **und** vom Frist-Job, Abschnitt 6), damit Löschung, Protokoll und Registereintrag immer zusammen entstehen. Sie läuft je Restaurant in `withTenant` mit der Laufzeitrolle `fluvo_app` (die die Lösch-Grants auf den a-Tabellen hat).

**Was eine Löschung per Rufnummer erfasst (alles Klasse a, harte Zeilen-Löschung):**
- `customers` + `customer_addresses` (über `customer_id`) zum Schlüssel,
- `order_customer_details` **aller Fassungen** mit passendem `contact_phone_key`,
- `order_item_notes` der betroffenen Bestellungen (über alle Fassungen, `WHERE order_id in …`),
- gemerkte Lieferorte (`known_delivery_places`), **sofern** eine Rufnummer-Zuordnung besteht — diese Tabelle hat aber **keinen** Rufnummern-Bezug (Datenwörterbuch) und wird daher über den Namens-/Freitext-Einstieg erfasst (unten), nicht über die Rufnummer (AP-080 nennt bekannte Lieferorte ausdrücklich als „nicht Teil"; für AP-088 gehören sie in die Vollständigkeits-Prüfung).

**Was bleibt:** der **Beleg (Klasse b)** — `orders`, `order_items` mit eingefrorenem Text/Preis/Steuersatz, Zeit, Summen, Bestellnummer — und **`order_events` ohne Personendaten**.

**Prüfpunkt (vor echten Daten zwingend): trägt heute irgendein Ereignis-Payload Personendaten?** Nach Durchsicht der gelesenen Schemas und Ereignisse (`order.created` mit Beträgen/Akteur-ID, `consent.recorded` ohne Name/Rufnummer, Notiz-Ereignisse nur mit Anzahl `positions_with_note`, Verteiler-Ereignisse nur IDs/SQLSTATE) **scheint keines** Name/Rufnummer/Adresse/Freitext zu tragen. Das ist **nicht abschließend geprüft** (der Ereignis-Katalog ist generisch, Q39). **Pflicht-Tor, keine Empfehlung:** Ein automatischer Test (nach Art von `logger-no-pii`) über **alle** Ereignisarten schließt Personendaten-Felder aus; er entsteht in der ersten Bau-Scheibe und gehört in `pnpm check`. Ohne ihn kein echtes Kundendatum — ein Personendatum im Ereignis-Log bliebe zehn Jahre (Regel 7). Das Ereignis `consent.revoked` fehlt heute in der Ereignis-Union (`packages/schemas/src/order-event.ts`) und kommt dazu.

**Zweiter Einstieg, nicht nur Rufnummer (Q45).** AP-023 schreibt eine Lieferadresse ohne Rufnummer; eine Notiz kann ohne Name/Telefon bestehen. Zweiter Einstieg = **Bestellnummer** (`order_number` je Restaurant → `order_id`): löscht `order_customer_details` + `order_item_notes` genau dieser Bestellung. Dritter Einstieg für `known_delivery_places`: **Namens-/Freitextsuche** (ebenfalls `POST`). Notizen ohne jeden Bezug (keine Rufnummer, kein Name) bleiben nur über die **Frist** löschbar (Abschnitt 6; Frist für Notizen → Anwalt Q10). → Frage F3 (reicht Bestellnummer als zweiter Einstieg?).

**Wie eine Löschung protokolliert wird, ohne Personendaten.** Ein `order_events`-Ereignis mit **nur IDs** (welche `customer_id`/`order_id`(s)/Tabellen betroffen, Akteur als Art, Zeit) — append-only, Regel 7. Zusätzlich der Registereintrag (Abschnitt 7).

**„Gelöscht" ist nicht „kaputt" (Q84).** Eine gelöschte Lieferung (fehlende `order_customer_details`-Zeile) sähe heute aus wie ein kaputter Beleg. Die Löschung schreibt deshalb ein Merkmal/Ereignis `customer_data.erased` an der Bestellung; die Lesewege zeigen dann „Kundendaten gelöscht" statt „Inhaber verständigen". → Bau-Aufgabe, in AP-088.

**Q46 (Zonenbezug) — nur eingeordnet.** `orders.delivery_zone_id` bleibt am Beleg (b). Umfasst eine Zone nur eine PLZ, könnte er auf einen kleinen Personenkreis zeigen. Ob er bei der Löschung zu entfernen/vergröbern ist, klärt der Anwalt (Q46); `delivery_zone_id` ist bereits nullable, ein späterer Löschweg könnte ihn mitnehmen, ohne den Beleg zu brechen. Nicht in diesem ADR entschieden.

## 5 · Auskunft

**Inhalt:** der `customers`-Eintrag samt Adressen und alle Personendaten der Bestellungen zur Rufnummer (`order_customer_details`, `order_item_notes`), serverseitig zusammengestellt — plus, soweit zutreffend, bekannte Lieferorte. **Form:** Anzeige im Inhaber-Bereich; zusätzlich ein **maschinenlesbarer Export** (JSON), wie der Skill `fluvo-compliance` ihn verlangt. Kein Personendatum in URL/Log; das Ergebnis wird in der Ansicht dargestellt, nicht protokolliert. Ob zusätzlich ein **Druck/PDF** nötig ist, ist eine Produktfrage → Frage F4.

## 6 · Löschfrist als tägliche Durchsicht

**Gebaut (2026-11-20): Monate je Restaurant einstellbar, Vorgabe 24, Spanne 1–24.** Zwei Werte in `tenants` (`customer_entry_retention_months`, `order_customer_data_retention_months`), beide Vorgabe und Obergrenze 24 (vorläufige Anwalts-Angabe, Q10); der Inhaber kann **nur verkürzen**, nie über 24. Routen `GET`/`PUT /api/owner/retention`, Ereignis `tenant.retention_changed` (nur alte/neue Monate, keine Personendaten).

**Auslöser fest im Code, nicht einstellbar.** Der Kundeneintrag zählt ab der **letzten Bestellung mit „Ja"** (`last_order_at`; nur eine Bestellung mit „Ja" frischt ihn auf und verlängert ihn), die Kundendaten in Bestellungen (`order_customer_details`, `order_item_notes`) **ab Bestelldatum**. Was auslöst, steht im Code der Durchsicht, nicht beim Inhaber.

**Tabellen-scharf (ADR 0016 Punkt 2), nie „alle a".** Je Tabelle eine eigene Regel; ein pauschaler „Klasse-a-Job" würde Beschäftigtendaten mitreißen und ist verboten.

**Wo der Job läuft.** Heute gibt es im Serverprozess eine Takt-Schleife für den Ereignis-Verteiler (`apps/api/src/dispatch-loop.ts`, ADR 0056) — kein eigener Dienst, kein Redis (Regel 1). Empfehlung: eine **tägliche Durchsicht im selben Prozess** nach demselben Muster (Uhr hereingereicht, testbar). Sie läuft über **alle** Restaurants, aber **je Restaurant in eigenem `withTenant`** (Regel 6). **Idempotent:** eine schon fehlende Zeile zu löschen ist ein Nichts; ein zweiter Lauf ändert nichts. Jede Löschung des Jobs geht durch dieselbe Kern-Funktion wie die Hand-Löschung (Abschnitt 4) und schreibt damit Protokoll **und** Registereintrag.

## 7 · Löschregister — unabhängig von der Sicherung

**Das Problem.** ADR 0062 A: Das Register „muss beim Löschen sofort weggeschrieben werden", „nur anfügen, nur interne IDs", und wird „nach einem Rückspielen vor dem Start angewandt". Die Datenbank allein genügt nicht — sie wird ja zurückgespielt, und ein Rückspielen bringt gelöschte Daten zurück. Eine Datei auf demselben Server stirbt mit dem Server. Das Register muss die gelöschten IDs so festhalten, dass man sie **nach** einem Rückspielen erneut löschen kann.

**Wege:**

| Weg | Folgen |
|---|---|
| **(a) Nur-anfügen-Tabelle `deletion_log`; der Sicherungs-Container schiebt neue Einträge zeitnah als eigene Objekte zu OVH** | Reihenfolge: Die Kern-Löschfunktion schreibt im **selben Transaktionsschritt** wie die Löschung einen Eintrag in `deletion_log` (nur interne IDs, kein Personendatum) — Löschung und Registereintrag entstehen gemeinsam. Der Sicherungs-Container liest neue Einträge mit seiner **nur lesenden** Rolle `fluvo_backup` und legt jeden als **eigenes, `age`-verschlüsseltes Objekt** am zweiten Ort ab — mit dem **schon vorhandenen** Anlegen-only-Zugang (`IfNoneMatch: *`, Sperre, kein Lesen/Löschen; ADR 0062). Zeitnah (kurzer Takt), **nicht** nur mit der nächtlichen Sicherung (ADR 0062 A). Die Register-Objekte dürfen am zweiten Ort nicht früher verfallen als die älteste Sicherung, auf die sie angewandt werden könnten (gleiche Aufbewahrung). **Empfohlen.** |
| (b) Das Programm schreibt die Einträge direkt an OVH | Der Programm-Container (`apps/api`) müsste einen OVH-Schlüssel kennen — das widerspricht ADR 0059 Frage 7 (der Programm-Container kennt den Sicherungs-Zugang nicht) und weitet seinen Ausgang nach außen; ein Leck erlaubte Müll im Sicherungsspeicher. **Verworfen.** |
| (c) Eigener Register-Speicher mit eigenem Schlüssel, von einem neuen kleinen Prozess geschrieben | mehr bewegliche Teile, zweiter Anlegen-Zugang, zweites Netz — gegen die Prüfliste 8 (Solo-Gründer). **Verworfen.** |

**Warum eine Tabelle und nicht direkt ein Objekt?** Die Tabelle dient als **Ausgangskorb** (wie die Ereignis-Outbox): Löschung und Registereintrag committen zusammen (nie gelöscht ohne Registereintrag), und der Programm-Container braucht **keinen** Sicherungs-Zugang (Frage 7). Die Tabelle wird selbst mitgesichert und zurückgespielt — maßgeblich für das Nachholen sind aber die **Objekte am zweiten Ort**, die ein Rückspielen überleben.

**`deletion_log` (nur anfügen, nur interne IDs):** `seq` (laufende Nummer, für die Reihenfolge der Auslieferung), `tenant_id`, `target_kind` (`customer` / `order_details` / `order_notes` / `known_place`), die betroffenen UUIDs (Kundeneintrag, Bestellungen), `occurred_at`. **Kein** Rufnummern-Hash: Eine Rufnummer hat so wenige Stellen, dass sich ein Hash durch Ausprobieren zurückrechnen lässt — er wäre ein Personendatum. Für das Nachholen reichen die IDs, weil ein Rückspielen nur Zeilen mit genau diesen IDs zurückbringt. `tenant_id` + RLS (Regel 6); die Laufzeitrolle darf nur `INSERT`, nie `UPDATE`/`DELETE` (append-only wie `order_events`).

**Wie der Container weiß, was schon weg ist.** Der Anlegen-only-Zugang darf am zweiten Ort nicht lesen/auflisten — der Container kann dort nicht nachsehen. Deshalb: Objektname = `seq` (fester, kurzer Name, kein Personendatum); der Container schiebt in `seq`-Reihenfolge und merkt sich einen **lokalen Höchststand** (wie er heute den Stand aus Dateinamen ableitet, ADR 0062 D5). Ein erneutes Anlegen desselben `seq` ergibt `412` (existiert) und wird als „schon da" übersprungen — so ist die Auslieferung **idempotent** auch nach einem Container-Neustart, ohne Lesezugriff.

**Verschlüsselung:** `age`, derselbe öffentliche Schlüssel wie die Sicherungen (ein übernommener Server kann weder Sicherung noch Register lesen). **Zeitfenster und Alarm:** Zwischen dem Commit der Löschung und dem Schieben zum zweiten Ort liegt ein kurzes Fenster; geht der Server **in** diesem Fenster verloren und wird auf einen älteren Stand zurückgespielt, fehlte diese eine Löschung im Register. Das Fenster = Takt + Dauer des Schiebens; Empfehlung: kurzer Takt (z. B. jede Minute) und **Alarm bei Stau** (ältester nicht geschobener Eintrag überschreitet eine Schwelle) über den Wächter (ADR 0060). Ein ganz lückenloses Fenster ist mit Frage 7 (Programm ohne Sicherungs-Zugang) nicht erreichbar — das ist der bewusste Preis. → Frage F7 (Takt/Schwelle, Risiko bestätigen); Anwalt Q10/Q87 (wie lange ein personenfreies Register).

**Wie es angewandt wird (nach einem Rückspielen, vor `deploy.sh`/Start, ADR 0062 D3).** Zwei Schritte, damit keine Rolle mehr kann als nötig:
1. **Holen & öffnen:** Der Sicherungs-Container holt die Register-Objekte vom zweiten Ort (wie `fetch`/`decrypt` im Ernstfall; Lese-Zugang und `age`-Öffnungsschlüssel reicht Sirat nur für diesen Lauf herein, nie in die Geheimnis-Datei). Ausgabe: die Liste der zu löschenden IDs (personenfrei) als Datei/Strom.
2. **Anwenden:** Ein **Betreiber-Befehl in `apps/api`** liest diese Liste (eine lokale Datei, **keinen** Sicherungs-Zugang) und löscht die Zeilen mit der Laufzeitrolle `fluvo_app` **je Restaurant in `withTenant`** — über dieselbe Kern-Löschfunktion. **Welche Rolle:** `fluvo_app` (hat die Lösch-Grants); **nicht** `fluvo_backup` (nur lesend), **nicht** der Superuser (bleibt im Datenbank-Container). **Idempotent:** eine schon fehlende Zeile → Nichts. **Einträge, deren IDs es im zurückgespielten Stand gar nicht gibt** (die Löschung lag vor dem Stand, den man zurückspielt): werden übersprungen, kein Fehler.

**Abgrenzung.** AP-165 behandelt das **umgekehrte** Problem — Bestellungen, die **seit** der Sicherung dazukamen und nach dem Rückspielen fehlen (System-Ereignis mit der Lücke, Nummernsprung Q69, Vorfall-Protokoll). Dieses Register behandelt Löschungen, die ein Rückspielen **rückgängig** machen würde. Beide laufen „nach dem Rückspielen, vor dem Start", bleiben aber getrennte Schritte. In der Ernstfall-Anleitung (Zweig `origin/docs/ap-157-ernstfall-anleitung`, Schritte 6/7a) ersetzt der Register-Anwenden-Befehl die bisher dort vorgesehene Handarbeit (im Entwurf **nicht gegengelesen** — der Zweig ist unmerged und war mit den hier verfügbaren Werkzeugen nicht zu öffnen; beim Bau abgleichen).

**`apps/backup` nur so weit ändern, wie das Register es braucht:** (1) ein zeitnaher **Schieber**, der `deletion_log` mit `fluvo_backup` (nur lesend) liest und neue Einträge als eigene Objekte über den **vorhandenen** Anlegen-only-Zugang ablegt; (2) im Ernstfall das **Holen/Öffnen** der Register-Objekte über die vorhandenen `fetch`/`decrypt`-Wege. Keine weitere Rolle, kein Schreibzugriff des Containers auf die Anwendungs-Datenbank.

**Umsetzung (2026-11-20), wo sie vom Text oben abweicht oder ihn genauer macht:**
- **Kein reiner Höchststand.** `seq` wird beim Schreiben vergeben, sichtbar wird ein Eintrag erst beim Commit; eine kleinere Nummer kann nach einer größeren erscheinen. Der Schieber liest ab einem Boden und schiebt ihn erst über einen Eintrag, wenn dieser und alle kleineren abgelegt sind, keine Transaktion mehr laufen kann, die eine kleinere Nummer hält (Schnappschuss: `xmin` liegt über dem `xmax` beim ersten Sehen), und er seit zwei Minuten zu sehen ist. Der Boden liegt als Datei im Sicherungsordner; passt er nach einem Rückspielen nicht mehr zur Datenbank, beginnt der Schieber von vorn (doppelt Abgelegtes lehnt OVH mit 412 ab).
- **Objektname = Nummer + Fingerabdruck** von Restaurant, Art und Ziel (SHA-256, 16 Zeichen), unter `<präfix>deletion-register/`. Nach einem Rückspielen vergibt die Datenbank Nummern erneut; mit der Nummer allein scheiterte ein neuer Eintrag am alten Objekt als „gibt es schon“ und ginge verloren. Keine Kennung im Klartext.
- **Wächter:** eigene Prüfung für das Register (jede Minute „lebt“, „gescheitert“ nach 15 Minuten Stau, einstellbar).
- **Nachholen:** `replayErasures` im Kern löscht je Ziel-ID, was der Stand noch hat, ohne Prüfung auf offene Bestellungen (damals war sie beendet), schreibt Registereintrag und Ereignisse mit dem Weg `register_replay`. Befehle: `backup register-fetch`, `backup register-decrypt`, `register-apply` im Betreiber-Container ([betrieb-ernstfall.md](../betrieb-ernstfall.md), Schritt 6).
- **Restrisiken:** Eine Löschung, deren Server in der Minute vor dem Schieben verloren geht, fehlt im Register (bewusster Preis, siehe oben). Umgekehrt kann ein übernommener Server mit Anlegen-Zugang und öffentlichem Schlüssel gefälschte Register-Objekte für Kennungen ablegen, die er kennt; nach einem Rückspielen löschte `register-apply` dann diese Kundendaten (nie Belege). Mehr als er live ohnehin könnte, ist das nicht; eine Signatur bräuchte ein Geheimnis auf dem Server und ist deshalb nicht vorgesehen (bewusst hingenommen).
- **Bedingung für den Schieber:** Wer in `deletion_log` schreibt, hat vorher in derselben Transaktion eine Zeile geändert (heute: die Löschung selbst). Nur dann hat die Transaktion beim Ziehen der Nummer schon eine Transaktionsnummer.

## 8 · Fehlerprotokolle (ADR 0060 Abschnitt 7) — nur benannt

Das Löschkonzept nennt, was mit den Server-Protokollen geschieht, ändert daran aber nichts: Protokolle mit IDs (Bestell-/Geräte-/Tenant-ID, Pseudonyme) verfallen nach Zeit (journald, Startwert 14 Tage, ADR 0064), nicht je Person. Eine Personen-Löschung **löscht keine Logzeilen**; sie trennt die Bestell-ID von der Person (durch Löschen von `order_customer_details`). Ob das für Auskunft/Löschung in den Protokollen genügt, klärt der Anwalt (Q10/Q45, ADR 0060 Abschnitt 7, Fragen 2–3). Schnappschüsse des Hosters und Sicherungen enthalten die Protokolle mit.

**Weitere Kopien, die eine Löschung nicht erreicht (bewusst benannt):** der Ausfall-Stand auf dem Tablet (ADR 0051: Adresse ohne PLZ, Notizen) verfällt nur über seine Frist (Geschäftstag bzw. 16 h). **Ohne Personendaten und deshalb nicht im Löschumfang:** `print_jobs` (nur Kennungen, der Bon wird beim Nachdruck neu gerechnet) und `order_revisions` (nur Akteur-ID).

*Nachtrag 2026-12-08 ([ADR 0070](0070-angebot-mit-nummer.md), Löschweg Weg a):* **Angebote in `order_quotes`** sind eine weitere kurzlebige Kopie der Klasse a, die eine Löschung nicht erreicht. Der Entwurf eines Angebots trägt Name, Rufnummer, Lieferadresse, Bestellnotiz, Positionsnotizen und die Antwort auf „Adresse merken?“, auch von Anrufern, die am Ende nicht bestellen.

- **Frist:** gültig bis zum Ende des Gesprächs, höchstens 10 Minuten (in der Datenbank erzwungen). Physisch gelöscht wird ein Angebot am Gesprächsende über den Kern-Befehl `discardConversationQuotes` (sobald das Telefon-Modul ihn aufruft, ab AP-210 V4.3) oder vom Aufräum-Takt im Serverprozess (gleich beim Start, danach jede Minute, je Restaurant in `withTenant`), also spätestens etwa 11 Minuten nach dem Ablegen. Steht der Server still, löscht der Takt die abgelaufenen Angebote beim nächsten Start. Scheitert er, meldet er `server.quote_cleanup_failed` ([ADR 0060](0060-fehler-meldeweg-ohne-sentry.md)).
- **Nicht im Löschweg:** nicht in `eraseCustomerData`, kein Eintrag in `deletion_log`, nicht in Auskunft oder Export.
- **Sicherungen und Schnappschüsse** enthalten Angebote bis zu deren Ablauf. Nach einem Rückspielen ist jedes Angebot abgelaufen, wird nie angenommen (`quote_expired`) und vom ersten Takt gelöscht.
- Rechtsfragen dazu: Q118.

*Nachtrag 2026-12-16 ([ADR 0069](0069-betreiber-bereich-abrechnung-und-provision.md)):* **Rechnungsdaten der Kunden** (`operator_billing_details`) gehören nicht in Auskunft und Löschung per Rufnummer, denn das ist der Weg des Restaurants für seine Gäste; Frist, Löschung und Auskunft für Rechnungsdaten sind offen (Q112, Q114).

## 9 · Rollen, Rechte, Bestätigung, Drossel

- **Gemerkte-Kunden-Suche (Übernahme):** Annahme und Inhaber (Abschnitt 3a).
- **Auskunft und Löschung auslösen:** nur **Inhaber** (Abschnitt 3b, 4, 5). Bestätigung des Inhaber-Bereichs wie ADR 0007 (Code am Gerät; keine Vertretung).
- **Bestätigungsschritt vor der Löschung:** die Löschung ist destruktiv — ein ausdrücklicher Bestätigungsschritt (Rufnummer/Anzahl der Treffer gegenlesen) vor dem Ausführen.
- **Drossel:** beide Suchen gedrosselt je Gerät/Mandant/global (ADR 0036/0038); die Privacy-Routen Inhaber-only mit eigener, strenger Drossel-Instanz. Der Frist-Job braucht keine Drossel (kein offener Eingang).

---

## Prüfung gegen die zehn Regeln und die Prüfliste

| Punkt | Ergebnis |
|---|---|
| Regel 1 · ein Monolith, eine DB, ein Deployment | eingehalten — Frist-Durchsicht als Schleife im Serverprozess (kein Redis/pg-boss), Register als Tabelle + vorhandener Sicherungs-Container; keine neuen Dienste. |
| Regel 2 · Modulgrenze | eingehalten — Kundeneintrag/Löschweg im Kern bzw. in `apps/api`; `apps/backup` importiert weiterhin kein Modul, nicht `core`/`db`. |
| Regel 3 · ein Eingang | eingehalten — Einwilligung läuft als Parameter durch `createOrder`, der Kern verzweigt nicht nach Kanal (wie `acknowledged`). |
| Regel 5 · Gehirn vs. Hände | eingehalten — Normalisierung, Suche, Fristberechnung, Löschung sind deterministischer Code; kein LLM. |
| Regel 6 · Mandantentrennung | eingehalten — jede neue Tabelle (`customers`, `customer_addresses`, `deletion_log`) trägt `tenant_id` + RLS; Suche/Löschung/Job je Restaurant in `withTenant`; Zwei-Tenant-Tests je Route/Abfrage. `fluvo_backup` liest `deletion_log` wie heute alles, nur lesend (ADR 0062). **Schlüssel-Index auf `customers` braucht Sirats Ja.** |
| Regel 7 · Event-Log unveränderlich | eingehalten — Einwilligungs-Nachweis und Löschprotokoll als `order_events` (nur anfügen, nur IDs/feste Werte, keine Personendaten); `deletion_log` ebenfalls nur anfügen. Gelöschte Personendaten stehen nie im 10-Jahres-Log. |
| Regel 8 · keine Personendaten in Logs/URLs | eingehalten — beide Suchen als `POST`, Begriff nie in URL/Log; Register/Ereignisse ohne Klartext; Register nur mit UUIDs, ohne Rufnummer oder deren Hash; Logzeilen mit festen Codes/IDs. |
| Regel 10 · Anbieter hinter Adaptern | eingehalten — zweiter Ort weiter hinter dem S3-/`age`-Adapter des Sicherungs-Containers. |
| Prüfliste 7 · Internetausfall | Küche und Bon unberührt; fällt das Schieben zum zweiten Ort aus, bleibt der Eintrag in `deletion_log`, Alarm meldet den Stau. |
| Prüfliste 8 · bewegliche Teile | neu: zwei a-Tabellen, eine Register-Tabelle, ein Frist-Takt, ein Register-Schieber im vorhandenen Container, ein Betreiber-Anwenden-Befehl. Weggelassen: zweiter Speicher-Zugang, eigener Register-Dienst, Sicherungs-Zugang im Programm. |

## Folgen

- **Einfacher:** Stammkunden müssen nichts wiederholen; Auskunft/Löschung sind ein Weg statt Handarbeit; nach einem Rückspielen holt ein Befehl die Löschungen nach, statt dass jemand sie von Hand wiederholt.
- **Schwerer:** drei neue Tabellen mit Fristen und Tests; ein kleines, unvermeidbares Zeitfenster zwischen Löschung und Register am zweiten Ort (Alarm-überwacht); `apps/backup` bekommt einen Schieber und einen Holen-Weg fürs Register.
- **Nachzuziehen (durch `doc-updater`, nach Sirats Zustimmung):** Datenwörterbuch (`customers.phone` → Ziffernschlüssel statt E.164, falls F2 so entscheidet; `deletion_log` ergänzen); Skill `fluvo-compliance` (Register, Ziffernschlüssel, `order_customer_details.contact_phone_key`); `open-questions.md` Q10/Q45/Q46/Q62/Q70/Q87 fortschreiben; AP-080/AP-088 Schritte; ADR 0062 A (Register-Ort entschieden); ADR 0038 (Punkt 5 durch diesen ADR erfüllt).

## Fragen an Sirat (je mit Empfehlung)

- **F1 · Q62:** Steht „Adresse merken?" nach Übernahme eines gemerkten Kunden auf **Ja**, und lässt „Nein" den bestehenden Eintrag unverändert (nur Widerruf/Löschung entfernt ihn)? — **Empfehlung: ja.**
- **F2 · Q70 (Normalisierung):** Ziffern-Suchschlüssel ohne neue Abhängigkeit (empfohlen) **oder** echtes E.164 mit `libphonenumber` (neue Abhängigkeit, Rückfrage)? Index-Schlüssel auf `customers` freigeben? Altdaten nachziehen? — **Empfehlung: Ziffernschlüssel, Schlüssel-Index ja, Altdaten per Migration nachziehen.**
- **F3 · Q45 (zweiter Einstieg):** Genügt die **Bestellnummer** als zweiter Lösch-Einstieg (neben Rufnummer und Namenssuche für Lieferorte)? — **Empfehlung: ja.**
- **F4 · Auskunft-Form:** Reicht Anzeige im Inhaber-Bereich plus JSON-Export, oder zusätzlich Druck/PDF? — **Empfehlung: Anzeige + JSON-Export; Druck später.**
- **F5 · Q10 (Auslöser & Reichweite der 24 Monate):** Was löst die 24 Monate aus — letzte Bestellung, Anlage oder letzte Übernahme? Und gelten sie auch für Kundendaten **in** Bestellungen (`order_customer_details`, Positionsnotizen)? — **Empfehlung: zwei getrennte Einstellungen (Kundeneintrag; Kundendaten in Bestellungen), Auslöser wählbar. Vorgabe bis zur Antwort: Kundeneintrag 24 Monate ab letzter Bestellung; für Kundendaten in Bestellungen setzt Sirat den Wert (nicht geraten), endgültig beim Anwalt.**
- **F6 · FA-02:** Darf eine Rufnummer **mehrere** Adressen haben? — **Empfehlung Jarvis (abweichend vom Entwurf oben): eine Adresse je Eintrag, in `customers` selbst, ohne eigene Tabelle `customer_addresses`** — der Prototyp kennt nur eine, und „nichts auf Vorrat“; mehrere Adressen ließen sich später ohne Bruch ergänzen.
- **F8 · Breite der Übernahme-Suche:** Genauer Treffer auf die ganze Rufnummer (empfohlen vom `compliance-guard`) **oder** Vorschläge ab langer Endung (z. B. 7 Ziffern, höchstens 3 Treffer)? Beides ändert den Prototyp, der ab 3 Ziffern vorschlägt. — **Empfehlung: Vorschläge ab 7 Ziffern Endung, höchstens 3 Treffer, gedrosselt** — fast so sparsam wie der genaue Treffer, aber die Annahme sieht den Kunden schon beim Tippen.
- **F7 · Register-Zeitfenster:** Takt des Register-Schiebers (z. B. jede Minute) und Stau-Schwelle für den Alarm bestätigen; das unvermeidbare kleine Fenster zwischen Löschung und zweitem Ort zur Kenntnis nehmen. — **Empfehlung: Minuten-Takt, Alarm ab wenigen Minuten Stau.**

## Wann neu bewerten

- Wenn der Anwalt (Q10) andere Fristen, einen anderen Auslöser oder eine andere Reichweite nennt.
- Wenn echtes E.164 nötig wird (zweites Land, portierte/Mobilnummern) → `libphonenumber` neu entscheiden (Q70).
- Wenn der Bestand so wächst, dass die Privacy-Suche über alle Zeiträume einen eigenen Index braucht.
- Wenn eine zweite Programm-Instanz entsteht → Frist-Takt und Register-Schieber neu prüfen (wie Drossel/Verteiler).
- Wenn bekannte Lieferorte (FA-24) rechtlich anders einzuordnen sind (A3) oder der Zonenbezug am Beleg zu entfernen ist (Q46).

## Nachtrag 2026-11-20 · Zweiter Nutzer des Lese-Schalters

Der Lese-Schalter `app.retention_scan` für den Rundblick der Durchsicht (Abschnitt 6, Migration 0049) hat einen zweiten Nutzer: `pnpm onboard` sucht damit auf der Wartungsverbindung nach einem Restaurant gleichen Namens und gleicher Zeitzone, liest dafür `id` und `name` und gibt nur Kennungen heraus. Einzelheiten in [ADR 0057](0057-speisekarte-import.md) Nachtrag 2026-11-20 Punkt 6.

## Nachtrag 2026-12-11 · Ortsvorwahl im Schlüssel und eigene Nummer (E16, Q93, Q104)

Entschieden von Sirat (E16 am 2026-12-02, Umsetzung am 2026-12-11), gebaut in AP-217.

1. **Ortsvorwahl im Schlüssel.** `phoneKeyOf` ergänzt bei einer Nummer, die weder mit 0 noch mit + beginnt, Landes- und Ortsvorwahl des Restaurants („23125 077“ und „+49 30 23125 077“ ergeben denselben Schlüssel). Würde der Schlüssel dadurch länger als 20 Ziffern, bleibt es bei den Ziffern. Gesucht wird weiter nur der genaue Treffer (F8); eine Suche „mit und ohne Vorwahl“ gibt es nicht, sie fände denselben Anschluss in einer anderen Stadt.
2. **Woher die Vorwahl kommt.** Neue Spalte `tenants.area_code` (2 bis 5 Ziffern ohne führende Null, nie mit 1 beginnend; Migration 0061). Vorerst ohne Formular: Der Betreiber setzt sie im Auftrag des Inhabers mit `pnpm tenant:area-code` (Laufzeitrolle unter `withTenant`, Rolle Inhaber, Akteur `system`). Ohne Vorwahl gilt die alte Regel. Ein Feld im Inhaber-Bereich kann folgen.
3. **Bestand umstellen.** Die Migration lässt die Spalte leer; erst `setTenantAreaCode` stellt in derselben Transaktion die Schlüssel von `customers` und `order_customer_details` des Restaurants um, gebildet aus der gespeicherten Rufnummer mit derselben Regel. Dafür bekommt `fluvo_app` spaltenweise UPDATE auf `tenants.area_code`, `customers.phone_key` und `order_customer_details` (`contact_phone_key`, `customer_id`). Bestellungen und Löschwege lesen die Regel mit `for share` auf der Zeile des Restaurants, das Setzen sperrt sie mit `for no key update`: Bestellungen warten auf ein laufendes Umstellen, Fremdschlüssel-Prüfungen (Ereignisse, Löschregister) nicht. Die neuen Spaltenrechte gelten für jeden Code der Laufzeitrolle, nicht nur für den Befehl — bewusst in Kauf genommen; RLS und der zusammengesetzte Verweis `order_customer_details_tenant_customer_fk` halten jede Änderung beim eigenen Restaurant (Zwei-Tenant-Test). Nach einem Rückspielen auf einen Stand vor dem Setzen fehlt die Vorwahl wieder: `pnpm tenant:area-code` dann erneut ausführen. Eine Nummer mit Landesvorwahl ohne + oder 00 („4930 …“) bekommt nach der Regel ebenfalls die Ortsvorwahl und trifft „+49 30 …“ nicht mehr.
4. **Zwei Einträge derselben Nummer.** Fallen beim Umstellen zwei Kundeneinträge auf einen Schlüssel, bleibt der mit der jüngeren Einwilligung. Er übernimmt die jüngste Bestellung der Gruppe (`last_order_at`), damit seine Löschfrist nicht zu früh abläuft; Name und Adresse des älteren werden nicht übertragen. Die Bestellungen des älteren verweisen danach auf ihn; der ältere geht über den Löschweg (Eintrag im Löschregister, `consent.revoked` mit Weg `area_code_merge`). Das Setzen selbst steht als `tenant.area_code_changed` im Protokoll, nur mit Anzahlen.
5. **Eigene Nummer (Q104).** Das Telefon des Restaurants aus den Stammdaten, mit derselben Regel geschlüsselt, zählt für Merken und Suche (Tablet und KI) als „keine Nummer“: kein Kundeneintrag, kein Treffer. Der Schlüssel an der Bestellung wird trotzdem geschrieben, und Auskunft und Löschung schließen die eigene Nummer nicht aus — sonst blieben Daten für die Betroffenenrechte unerreichbar.
6. **Offen.** Einträge, die vor dem Eintragen der eigenen Nummer unter ihr gemerkt wurden, bleiben bis zur Löschfrist liegen (nicht mehr auffindbar). Ob eine Zusammenführung als `consent.revoked` reicht und wie mit verschiedenen Personen am selben Anschluss umzugehen ist, klärt Q115.

## Nachtrag 2026-12-12 · Einwilligung am Telefon und Rückruf-Zettel (AP-221)

[ADR 0074](0074-rueckruf-zettel-im-kern.md) ergänzt Abschnitt 1 um die Frage am Telefon (Fassung 2) und die Abschnitte 4, 5 und 7 um den Rückruf-Zettel mit der Zielart `callback_ticket`. Seit 2026-12-14 gilt dazu: Ein „Ja“ am Telefon legt einen Eintrag neu an oder frischt ihn bei gleicher Adresse auf, ersetzt aber nie eine andere gemerkte Adresse (ADR 0074 B7). An der Annahme bleibt es beim Auffrischen.

## Nachtrag 2026-12-24 · Zeitgrenze des Löschregisters nach einem Einbruch (zu Abschnitt 7)

**Status:** angenommen (Sirat, 2026-12-24; Vorschlag `architect`). Schränkt das Restrisiko „gefälschte Register-Objekte“ aus Abschnitt 7 ein.

1. **Woran der Zeitpunkt hängt.** `register-fetch --before <UTC-Zeitpunkt>` nimmt nur Einträge, die der Speicher vorher abgelegt hat. Maßgeblich ist allein dessen eigenes `LastModified` (streng kleiner), nicht `occurred_at`, die Nummer im Namen oder das Sperr-Datum: Die setzt der Server, und mit ihm, wer ihn übernommen hat.
2. **Nie still.** Fehlt die Zeit bei einem Eintrag oder kam er zwischen Auflisten und Holen neu an, bricht der Lauf ab. Der Zeitpunkt wird als UTC im festen Format verlangt und darf nicht in der Zukunft liegen. Danach enthält der Ordner genau die Auswahl; Ausgeschlossene werden gezählt.
3. **Noch einmal abgelegte Einträge.** Wer anlegen darf, kann unter einem vorhandenen Namen eine neue Fassung ablegen; die echte Löschung trägt dann eine spätere Zeit und fiele heraus. Der Lauf meldet Ausgeschlossene mit kleinerer Nummer als ein Aufgenommener gesondert (`excluded_out_of_order`; kann auch harmlos sein). Frühere Fassungen werden nicht gelesen, der Lese-Zugang bleibt ohne `ListBucketVersions`.
4. **Echte Löschungen nach dem Zeitpunkt** sind mit ausgeschlossen und nach Rücksprache mit dem Restaurant von Hand nachzuholen ([betrieb-ernstfall.md](../betrieb-ernstfall.md), Schritt 6). Was nach Frist fällig ist, holt die tägliche Durchsicht selbst nach. Ob das Nachfragen für Art. 17 DSGVO genügt, klärt der Anwalt (Q10).
5. **Offen:** Die gefälschten Einträge bleiben bis zum Ende ihrer Aufbewahrung im Speicher. Ein zweites Rückspielen in dieser Zeit bräuchte eine Grenze nach unten **und** oben; gebaut ist nur „vorher“.

Kein neues Image, keine neue Abhängigkeit, kein neuer Dienst. Die Grenze gilt nur für das Register; bei der Sicherung selbst wählt der Betreiber den Namen von Hand.

## Nachtrag 2026-12-26 · Zwei Indizes an der Bestellung (zu Abschnitt 2 und 3)

**Status:** vorgeschlagen, wartet auf Sirat. Ersetzt „kein zusätzlicher Rufnummern-Index“ für `order_customer_details`. Migration 0076.

1. **Was dazukommt.** Je ein Index über Restaurant und Kundeneintrag und über Restaurant und Rufnummern-Schlüssel. Der Rufnummern-Index trägt Personenbezug (Klasse a); er enthält nichts, was nicht schon in der Zeile steht, und sein Eintrag geht mit ihr. Wer suchen darf (Abschnitt 3), ändert sich nicht.
2. **Warum.** Beim Löschen eines Kundeneintrags sucht PostgreSQL jede Bestellung mit Verweis darauf; ohne Index liest es dafür alle Bestellungen des Restaurants oder die ganze Tabelle, je Eintrag einmal, während der Löschweg seine Sperren hält. Gemessen mit 200.000 erfundenen Bestellungen: Eintrag löschen 10 ms → 0,2 ms, Bestellungen eines Gastes finden 12 ms → 0,1 ms.
3. **Nebenwirkung, behoben.** Der Hinweis „womöglich doppelt bestellt“ in der offenen Liste hätte den Rufnummern-Index benutzt und je offener Bestellung alle alten Bestellungen derselben Nummer gelesen: Trägt eine Nummer jede zehnte Bestellung (etwa die eigene als Lückenfüller), 14 ms → 576 ms. Er vergleicht die Nummer jetzt erst an den Bestellungen des Zeitfensters und bleibt bei rund 15 ms.
4. **Nicht schneller:** die Auskunft (42 ms vorher, 55 ms nachher, mit demselben Abfrageplan). Ihre Abfrage verknüpft Nummer, Kundeneintrag und Rückruf-Zettel mit „oder“; in dieser Form nutzt sie keinen Index. Sie ist selten und bleibt, wie sie ist.
