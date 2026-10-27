# FA-15: Bestellung wird abgeholt bzw. vor Ort übergeben und bezahlt

- **Status:** abgenommen (2026-10-06) — mit Vorbehalt **Q2** (Steuerberaterin: TSE-Beleg/Karte am Tresen), der den Bau nicht blockiert.
- **Stand:** 2026-10-18

> **fluvo kassiert im Piloten nicht ([ADR 0033](../../decisions/0033-fluvo-kassiert-vorerst-nicht.md), [ENTSCHIEDEN Sirat 2026-10-18]):** Bei Abholung und Mitnehmen wird **nicht in fluvo kassiert** — bezahlt wird an der Kasse des Restaurants, außerhalb von fluvo. Die unten beschriebenen Geld-, Zahlart- und Gutschein-Schritte **ruhen im Piloten**; sie bleiben als Entscheidung dokumentiert und im Code hinter AP-040 stillgelegt. **Übergabe bleibt** (`received → handed_over` = „übergeben/abgeholt", ohne Geld), ebenso **`ended_unpaid`** (nie abgeholt, Pflichtgrund).

| | |
|---|---|
| **Ziel** | Eine Bestellung ohne Fahrer (Abholung nach Anruf, Mitnehmen ohne Anruf) wird am Tresen/an der Annahme **übergeben**. (Bezahlung erfolgte im Piloten außerhalb von fluvo, ADR 0033; die frühere Barzahlung/Papier-Gutschein-Erfassung ruht.) |
| **Akteur** | Annahme (die zuständige Person am Tresen), Kunde |
| **Auslöser** | Der Kunde kommt zur Abholung ans Restaurant oder steht zum Mitnehmen am Tresen — die zuständige Person übergibt. |
| **Vorbedingungen** | Es besteht eine Bestellung im Status **Eingegangen** mit Bestellart **Abholung** oder **Mitnehmen** (FA-01 oder FA-05). Der Bon **ohne Fahrer-QR** ist gedruckt (FA-06). **Die handelnde Person ist angemeldet.** |
| **Nachbedingungen** | Die Bestellung ist **„übergeben"** (`handed_over`): Die Übergabe ist als Ereignis erfasst. Wie der Endzustand in die feste Zustandskette passt → K3 (abgenommen: `received → handed_over`). |

## Einordnung (aus der Mitschrift)

Die Bestellarten Abholung und Mitnehmen laufen **nicht** über einen Fahrer und tragen **keinen** Fahrer-QR auf dem Bon. Im Piloten gibt es **keine** Status-Meldungen aus der Küche: Nach dem Bon-Druck läuft die Küche wie heute auf Papier; das System erfährt erst wieder etwas, **wenn am Tresen übergeben wird**. Genau dieser Wiedereintritt ist FA-15.

> Der Pilot hat für den **Tischbetrieb** („Hier essen" im Gastraum) ein **eigenes Kassensystem**; fluvo läuft im Piloten **daneben** und deckt den Gastraum **nicht** ab ([ENTSCHIEDEN Sirat 2026-09-22]). fluvo kennt im Piloten nur **drei Bestellarten**: Lieferung · Abholung nach Anruf · Mitnehmen ohne Anruf. (Das frühere „Bargeld von Abholung/Mitnehmen wird in fluvo kassiert" ist durch ADR 0033 überholt — es wird nicht mehr in fluvo kassiert.)

## Normalablauf (Abholung nach Anruf — kommt sehr oft vor)

1. Der Kunde kommt zur Abholung und nennt sich (Name/Bestellung).
2. Die zuständige Person ruft die Bestellung an der Annahme-Oberfläche auf.
3. Das System zeigt die Bestellung mit dem vom Server berechneten, auf dem Bon stehenden Betrag ([FEST 8]).
4. Die Person **übergibt** das Essen; das System hält die Übergabe fest (`handed_over`). *Bezahlung läuft im Piloten außerhalb von fluvo (ADR 0033). **Ruht:** die frühere Erfassung der Barzahlung bei der Übergabe und die Zuordnung zur kassierenden Person ([ENTSCHIEDEN Sirat 2026-09-18]).*

## Ausnahmeabläufe

- **1a. Mitnehmen, Kunde kommt ohne Anruf** (zweigt von Schritt 1 ab): Die Bestellung wird am Tresen von Hand angelegt (FA-05, Bestellart Mitnehmen) und übergeben. *Ruht (ADR 0033): das frühere „bezahlt sofort beim Bestellen bar" ([ENTSCHIEDEN Sirat 2026-09-22]).*
- **2a. Abhol-Bestellung wird nie abgeholt** (zweigt von Schritt 2 ab): Der Kunde erscheint nicht; es wird nie übergeben. Die Bestellung darf **nicht** lautlos verschwinden — sie wird am Tagesende als **nicht abgeschlossen** sichtbar (FA-16). Dass sie **ohne Bezahlung endet**, bestätigt die **Annahme mit Pflichtgrund** **oder** der **Inhaber** (Grund Pflicht, Protokoll, sichtbar im Inhaber-Log; Muster wie Storno, ADR 0007, ADR 0010) ([ENTSCHIEDEN Sirat 2026-09-22], ändert die frühere Nur-Inhaber-Regel). Der benannte Endzustand ist **`ended_unpaid`** — ein **eigenes** Ende (nicht Storno), mit eigenem Ereignis `order.ended_unpaid`, damit Schwund und Storno getrennt auswertbar sind ([ENTSCHIEDEN Sirat 2026-09-23]; K3, ADR 0015). Fiskalisch offen (Q3). *(`ended_unpaid` bleibt unter ADR 0033 unverändert.)*
- **4a/4b. Zahlung per Gutschein (ganz oder teilweise)** (zweigt von Schritt 4 ab) — **ruht im Piloten (ADR 0033).** Dokumentierte Entscheidung: Ein Papier-Gutschein des Restaurants konnte als Zahlungsanteil eingelöst werden; die Einlösung wurde am Tresen **bestätigt**, **nicht auf dem Bon** ausgewiesen; deckte er nur einen Teil, wurde der **Rest bar** kassiert (zwei Zahlarten) ([ENTSCHIEDEN Sirat 2026-09-18/2026-09-22]). Gutscheine werden **nicht tief ins System eingebunden** (keine Verwaltung, keine Nummern, keine Entwertung; der Inhaber legt die Handhabung selbst fest). Ohne Zahlung in fluvo entsteht kein Gutschein-Fakt.
- **4c. Kunde will an der Übergabe ändern oder stornieren** (zweigt von Schritt 4 ab): Muss erst mit der Küche abgeklärt werden → **FA-11**. Die Annahme darf **vor** der Übergabe frei ändern und stornieren (protokolliert). Ein Storno verlangt einen **Grund** (FA-11). *(Die frühere Regel „nach erfasster Zahlung storniert nur der Inhaber" bezieht sich auf die ruhende Zahlungserfassung, ADR 0033.)* Endet in: geänderte Bestellung oder Storno-Pfad (Q3).
- **4d. Internet fällt beim Übergeben aus — kein automatisches Puffern** (zweigt von Schritt 4 ab, [ENTSCHIEDEN Sirat 2026-10-06], ändert frühere „Warteschlange, nachspielen"-Logik): Das Personal steigt sofort auf Papier um (FA-14 / ADR 0013); die Übergabe wird **nicht** still gepuffert. War die Bestellung **schon im System**, wird sie nach dem Ausfall **bewusst nachträglich** auf `handed_over` gesetzt, markiert als **„nachgetragen nach Ausfall"** (`orders.collected_late`, tatsächliche **und** erfasste Zeit), im Abschluss (FA-16) sichtbar. Die **Liste offener Bestellungen** (FA-16) zwingt zum Nachtragen. Neu während des Ausfalls auf Papier angenommene Bestellungen bleiben außerhalb des Systems (FA-14). *Ruht (ADR 0033): die mit dem Nachtrag früher erfasste Barzahlung.* Endet in: bewusst nachgetragen und markiert — oder (neue Papierbestellung) außerhalb des Systems.

## Darf nicht

- Auf dem Bon einer Abhol-/Tresen-Bestellung steht **kein** Fahrer-QR.
- Der auf dem Bon stehende Betrag wird **nicht** verändert; der Server hat ihn berechnet ([FEST 8]).
- Eine Bestellung wird **nicht** still als übergeben markiert — die Übergabe wird erfasst.
- Eine nie abgeholte Bestellung verschwindet **nicht** lautlos; sie wird in FA-16 sichtbar, ihr Ende ohne Bezahlung wird **mit Pflichtgrund** bestätigt (Annahme oder Inhaber), nie stumm ([ENTSCHIEDEN Sirat 2026-09-22]; ADR 0007, ADR 0010).
- Eine während des Ausfalls übergebene **Systembestellung** wird **nicht** still gepuffert und **nicht** still nachgetragen; der Nachtrag ist **bewusst** und als „nachgetragen nach Ausfall" **markiert** ([ENTSCHIEDEN Sirat 2026-10-06]).
- Die zuständige Person sieht **keine** Bestellungen eines anderen Restaurants ([FEST 4], Briefing §6).
- *Ruht (ADR 0033):* es wird **keine** Zahlart (bar/Gutschein) erfasst und **kein** Betrag einer kassierenden Person zugeordnet; **kein** Trinkgeld. (Die Entscheidungen hierzu bleiben dokumentiert, sind im Piloten aber stillgelegt.)

## Regeln und Zahlen

| Regel / Anforderung | Stufe | Quelle |
|---|---|---|
| Bon ohne Fahrer-QR bei Abholung/Mitnehmen | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift |
| Summen rechnet der Server, nicht der Mensch | [FEST 8] | Briefing §2.8 |
| Im Piloten keine Küchen-Status; System erfährt nach Bon-Druck erst beim Übergeben wieder etwas | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift |
| **fluvo kassiert im Piloten nicht** — keine Barzahlung, Zahlart oder Gutschein-Erfassung in fluvo; bezahlt wird an der Kasse des Restaurants | [ENTSCHIEDEN Sirat 2026-10-18] | ADR 0033 |
| Übergabe als reiner Statuswechsel `received → handed_over` („übergeben/abgeholt", ohne Geld) | [ENTSCHIEDEN Sirat 2026-10-18] | ADR 0033, ADR 0015 |
| Benanntes Ende einer nie abgeholten Bestellung = **`ended_unpaid`** (eigenes Ende, nicht Storno; eigenes Ereignis `order.ended_unpaid`); Pflichtgrund, bestätigt durch Annahme oder Inhaber | [ENTSCHIEDEN Sirat 2026-09-22/2026-09-23] | K3, ADR 0010, ADR 0015 |
| `ended_unpaid`-Gründe = **feste Kategorie** (nicht abgeholt · nicht zustellbar · Kunde verweigert · Sonstiges), für alle Restaurants gleich; ein Restaurant kann eigene Gründe ergänzen/ausblenden (`tenant_end_reasons`). eigener Text zusätzlich möglich ⇒ Kategorie **Sonstiges**. Im Ereignis (`order_events`) steht nur der **Code**; eigener Freitext getrennt in `order_customer_details.end_reason_note` (≤ 200 Zeichen, Klasse a, „keine Namen/Telefon/Adressen"). Jeder Fall trägt die **actor-ID** (kein Name) | [ENTSCHIEDEN Sirat 2026-10-06] | K3, K5 |
| **Nicht zustellbar** (Lieferung kommt zurück): `ended_unpaid` mit Grund „nicht zustellbar" — Schwund, kein Storno, kein neuer Zustand; eigener Weg erst mit der Fahrer-App (ADR 0008) | [ENTSCHIEDEN Sirat 2026-10-06] | K3 |
| **Mitnehmen ohne Name:** Name **freiwillig** (`tenants.require_name_takeaway`, Standard aus); Aufruf/Übergabe über die **Bestellnummer**; ohne Angaben **keine** `order_customer_details`-Zeile. Bei Abholung nach Anruf bleibt der Name Pflicht — seit 2026-10-27 heißt „Pflicht“ **Hinweis, keine Sperre** (Sirat, AP-070 F1; FA-05 Regel „Name“): die Oberfläche weist beim Anlegen darauf hin, `createOrder` lehnt nicht ab; dasselbe gilt für Mitnehmen bei aktivierter Einstellung | [ENTSCHIEDEN Sirat 2026-10-06], Hinweis statt Sperre 2026-10-27 | K5, FA-05 |
| Storno: die Annahme darf **vor** der Übergabe ändern/stornieren (protokolliert); Storno verlangt einen Grund (FA-11). Fahrer dürfen weder ändern noch stornieren | [ENTSCHIEDEN Sirat 2026-09-21] | ADR 0007 |
| *Ruht (ADR 0033):* Zahlung am Tresen nur bar, kein Kartengerät; Abholung bezahlt bei Übergabe, Mitnehmen sofort beim Bestellen; jede Kassierung der kassierenden Person zugeordnet | [ENTSCHIEDEN Sirat 2026-09-18/2026-09-22] | Mitschrift (stillgelegt ADR 0033) |
| *Ruht (ADR 0033):* Papier-Gutschein möglich (Rest bar, zwei Zahlarten), nicht auf dem Bon, Einlösung am Tresen bestätigt, nicht tief ins System eingebunden; Einlösung trägt `collected_by`, eigene Gutschein-Zeile im Abschluss (FA-16) | [ENTSCHIEDEN Sirat 2026-09-18/2026-09-22/2026-10-06] | Mitschrift (stillgelegt ADR 0033) |
| *Ruht (ADR 0033):* Trinkgeld taucht nirgends im System auf; Tresen-Bareinnahmen nicht in den Fahrer-Kassensturz (FA-10), sondern in FA-16 | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift (stillgelegt ADR 0033) |
| Nachbestellung nach bereits übergebenem Mitnehmen ist eine **neue Bestellung**, keine Nachzahlung (FA-05/FA-11) | [ENTSCHIEDEN Sirat 2026-09-21] | Mitschrift (B14) |
| Fiskalische Behandlung (§ 146a AO/TSE-Pflicht ohne Kassierfunktion; Beleg; Signaturzeitpunkt) | [OFFEN] Q2 | open-questions.md Q2 |
| Fiskalische Behandlung von `ended_unpaid` (produzierte, nie kassierte Ware) | [OFFEN] Q3 | open-questions.md Q3 |

## Testszenarien

> Die Szenarien T1/T3/T4/T5/T8/T13/T14 beschreiben die **im Code gebaute und getestete** Kassier-/Gutschein-/Nachtrag-Funktion; sie **ruht im Piloten** (ADR 0033, Stilllegung AP-040). Übergabe (`handed_over`) und `ended_unpaid` gelten unverändert.

| Szenario | Eingabe / Setup | Erwartetes Ergebnis | Darf nicht | Prüfung |
|---|---|---|---|---|
| FA-15-T1 · Standardfall Abholung nach Anruf | Bestellung Eingegangen, Bestellart Abholung, Bon ohne QR, Betrag 22,00 €, Person M1 angemeldet | *(gebaut/ruht)* übergeben, Zahlart bar 22,00 € M1 zugeordnet, geht in M1s Abschluss (FA-16); im Piloten: nur Übergabe `handed_over` | Fahrer-QR; Betragsänderung; Betrag ohne zugeordnete Person | manuell + automatisch |
| FA-15-T2 · Übergabe/Kassieren ohne angemeldete Person (Grenzfall) | Betrag 22,00 €, keine Person angemeldet | Erst nach Anmelden möglich | Betrag ohne zugeordnete Person erfassen | automatisch |
| FA-15-T3 · Standardfall Mitnehmen ohne Anruf | Tresen-Bestellung (FA-05), Betrag 14,50 € | *(gebaut/ruht)* Zahlung beim Bestellen erfasst, zugeordnet; bei Übergabe kein erneutes Kassieren; im Piloten: Übergabe ohne Geld | Zahlart außerhalb bar/Gutschein; erneut kassieren bei Übergabe | manuell + automatisch |
| FA-15-T4 · Zahlung per Gutschein (voll) | Betrag 20,00 €, Gutschein deckt 20,00 € | *(gebaut/ruht)* Einlösung am Tresen bestätigt, Zahlart Gutschein; Gutschein nicht auf dem Bon; kein Bargeld in FA-16 | Gutschein als Bargeld werten; auf dem Bon ausweisen | manuell + automatisch |
| FA-15-T5 · Gutschein deckt nur Teil, Rest bar | Betrag 30,00 €, Gutschein 20,00 €, Rest 10,00 € bar | *(gebaut/ruht)* zwei Zahlarten; nur 10,00 € bar in FA-16 | Voller Betrag als bar gewertet | manuell + automatisch |
| FA-15-T6 · Abhol-Bestellung nie abgeholt, Inhaber bestätigt (Grenzfall) | Abholung, Bon gedruckt, nie übergeben; Inhaber bestätigt Ende ohne Bezahlung mit Grund | Bleibt bis dahin nicht abgeschlossen, erscheint in FA-16; Ende mit Grund bestätigt, protokolliert, im Inhaber-Log sichtbar | verschwindet lautlos; Ende ohne Grund | manuell + automatisch |
| FA-15-T7 · Nie abgeholt, Annahme bestätigt mit Grund | wie oben; die **Annahme** bestätigt mit Pflichtgrund | Bestätigung durch die Annahme möglich; Grund Pflicht; protokolliert, im Inhaber-Log sichtbar (ADR 0010) | Ende ohne Grund; Vorgang nicht protokollieren | manuell + automatisch |
| FA-15-T8 · Internet weg beim Übergeben — kein automatisches Puffern (Grenzfall offline) | Verbindung getrennt bei Schritt 4; Bestellung war **schon im System** | **Kein** stilles Puffern; nach dem Ausfall **bewusst nachgetragen** (`handed_over`, *gebaut/ruht:* mit Barzahlung), markiert „nachgetragen nach Ausfall" (tatsächliche + erfasste Zeit), in der Liste offener Bestellungen (FA-16) sichtbar | still puffern; still nachtragen; Datenverlust | manuell + automatisch |
| FA-15-T9 · Zwei-Restaurant-Fall | Abhol-Bestellung von A; Restaurant B `+49 30 23125 402` hat eigene Tresen-Bestellungen | Nur Bestellungen von A sichtbar und bearbeitbar | Übergriff auf fremden Tenant | automatisch |
| FA-15-T10 · Nie abgeholt, feste Kategorie + actor | Abhol-Bestellung nie abgeholt; Annahme beendet mit Kategorie „nicht abgeholt" | `ended_unpaid` mit **Kategorie** + actor-ID; eigenes Ereignis `order.ended_unpaid`, getrennt von Storno | als `cancelled` verbuchen; Grund-Freitext im Ereignis; actor fehlt | manuell + automatisch |
| FA-15-T11 · Nicht zustellbar (Lieferung kommt zurück) | Liefer-Bestellung kommt zurück; Annahme setzt `ended_unpaid` „nicht zustellbar" | `ended_unpaid` (Schwund); kein Storno, kein neuer Zustand | als Storno verbuchen; neuen Zustand anlegen | manuell + automatisch |
| FA-15-T12 · Mitnehmen ohne Name, Übergabe über Bestellnummer | `require_name_takeaway=false`; Mitnehmen ohne Name; Übergabe am Tresen | Aufruf/Übergabe über Bestellnummer; **keine** `order_customer_details`-Zeile; (Nach-)Druck ohne Name/Adresse/Telefon | Name erzwingen; leere Kundendaten-Zeile anlegen | manuell + automatisch |
| FA-15-T13 · Nachtrag nach Ausfall markiert | Systembestellung während Ausfall übergeben; nach Netz-Rückkehr abgeschlossen | `handed_over`; `orders.collected_late` gesetzt; Ereignis trägt **tatsächliche und erfasste** Zeit; in FA-16 als „nachgetragen nach Ausfall" sichtbar | Nachtrag ohne Markierung; tatsächliche Zeit verlieren; still nachtragen | manuell + automatisch |
| FA-15-T14 · Gutschein-Einlösung mit Mitarbeiter-ID | M1 löst Papier-Gutschein 20,00 € ein | *(gebaut/ruht)* Einlösung trägt `collected_by` = M1; keine Vorab-Freigabe; zählt in M1s **Gutschein-Zeile** (FA-16), nicht ins Bargeld; Inhaber sieht die Einlösung im Protokoll | Einlösung ohne Mitarbeiter-ID; Vorab-Freigabe; Gutschein als Bargeld | manuell + automatisch |

## Rückverfolgung

- **Prozessschritt:** P? „Übergabe am Tresen" (K2 noch offen)
- **Zustandsübergänge:** **Eingegangen (`received`)** → **`handed_over`** (übergeben); nie abgeholt → **`ended_unpaid`**. Keine Küchen-/„Unterwegs"-Zustände im Piloten (K3, ADR 0015).
- **Technische Anwendungsfälle:** TU-? (Übergabe erfassen; *gebaut/ruht:* Zahlung erfassen, Kassierung der angemeldeten Person zuordnen; Personenwechsel/Login → K10/Q11; Zuordnung in K7)
- **Verträge / Events:** `order.handed_over` (Übergabe; bei Nachtrag nach Ausfall mit **tatsächlicher und erfasster** Zeit, Marker `collected_late`), `order.ended_unpaid` (eigenes Ereignis mit Pflichtgrund, getrennt vom Storno; K3, ADR 0015); *ruht (ADR 0033):* `order.paid`, `payments` (Namen vorläufig, K6 noch offen)
- **Testszenarien:** FA-15-T1 … FA-15-T14 (Tabelle oben)
- **Nachbar-Fälle:** FA-01 (KI-Annahme Abholung/Vorbestellung), FA-05 (Annahme von Hand), FA-06 (Bon: ein Exemplar, kein Fahrer-QR), FA-11 (Ändern/Storno), FA-16 (Tagesabschluss Tresen), FA-10 (Fahrer-Kassensturz — **zurückgestellt**, ADR 0008)

## Offene Fragen

> **Beantwortet (K3 abgenommen 2026-10-06):** Abholung/Mitnehmen laufen `received → handed_over`; nie abgeholt → `received → ended_unpaid`. Keine Küchen-/„Unterwegs"-Zustände im Piloten (ADR 0015). Siehe `docs/konzept/modelle/zustand-bestellung.md`.

> **Frage an Sirat / Steuerberaterin (Q2):** Welche fiskalische Behandlung gilt am Tresen **ohne** Kassierfunktion (§ 146a AO/TSE-Pflicht, Beleg, Signaturzeitpunkt, GoBD für Bons/Bestellsummen)? → Steuerberaterin **vor** Pilotstart (open-questions.md Q2).

## Nicht Teil dieses Anwendungsfalls

- Anlegen der Bestellung (Telefon/Website/Hand) → FA-01, FA-05.
- Bon-Druck und Fehlerfall beim Drucken → FA-06.
- Tagesabschluss der Tresen-Einnahmen (je Mitarbeiter) → FA-16.
- Wie der Personenwechsel am geteilten Gerät bedient wird → K10 (Oberfläche), Q11 (Login).
- Auslieferung und Kassieren durch den Fahrer sowie dessen Kassensturz → FA-08, FA-10 (**zurückgestellt**, ADR 0008).
- Ändern oder Storno nach dem Anlegen → FA-11.
- Kundengebundener Gutschein im System (Guthaben je Kunde) → späterer Anwendungsfall, nicht im Piloten-Schnitt.
- Fiskalische Signatur/DSFinV-K-Export → K5/K6, hängt an Q2.
- **„Hier essen" (Gastraum/Tischbetrieb)** → im Piloten **nicht** Teil von fluvo, läuft über das bestehende Kassensystem des Piloten ([ENTSCHIEDEN Sirat 2026-09-22]).
