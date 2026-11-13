# Bon-Inhalte · Alles, was auf einem Bon stehen kann

- **Status:** Entscheidungen E1–E10 von Sirat getroffen (2026-11-11); Muster noch nicht abgenommen
- **Stand:** 2026-11-11
- **Gehört zu:** [AP-087](../../../arbeitspakete/AP-087-druck-modul.md) · [Bon-Muster](bon-muster.md) · [FA-06](../../anwendungsfaelle/FA-06-bon-druck.md)
- **Grundlage:** FA-01, FA-05, FA-06, FA-11, FA-14, FA-24; ADR 0008, 0009, 0010, 0013, 0022, 0033, 0039, 0046, 0048; Q2, Q8, Q10, Q20, Q44, Q71, Q82, Q84; Datenwörterbuch; Schemas in `packages/schemas/src` (`order.ts`, `create-order.ts`, `order-time.ts`, `http/order-reads.ts`) und `packages/core/src/create-order.ts`. Zahlen und Felder am Code nachgeprüft.

## 1 · Bon-Arten

| Bon-Art | Wann | Was anders draufsteht |
|---|---|---|
| Erstdruck Lieferung | Handanlage sofort, KI nach Quittierung | zwei Exemplare „Station“ und „Fahrer/Kunde“ (ADR 0008) |
| Erstdruck Abholung / Mitnehmen | wie oben | ein Exemplar, keine Adresse |
| Vorbestellung | `is_preorder` | Balken „VORBESTELLUNG“, Datum und Uhrzeit; kein zweiter Bon zur Fälligkeit (FA-06 1b) |
| Notdruck | KI-Bestellung 2 Min nicht quittiert | Balken „NICHT QUITTIERT“, Zeit laut KI (FA-06 2a); bis das Feld kommt „Zeit offen – bitte zurückrufen“ (E1) |
| Geändert | Annahme druckt nach „Bestellung ändern“ | Balken „GEÄNDERT“, Fassung; neue Artikel „NEU“, weggefallene unter „ENTFÄLLT“ (E4) |
| Adresse nachgetragen | Adresse kommt nach dem Druck (ADR 0022) | neuer Fahrer-Bon mit Straße statt „ADRESSE NACHTRAGEN“, nach Pflicht-Hinweis |
| Nachdruck | Tipp der Annahme, beliebig oft je Exemplar (F1) | Balken „NACHDRUCK“, Uhrzeit des Nachdrucks |
| Neuer Versuch | nach Fehler (F7) | wie Erstdruck, **kein** „NACHDRUCK“ |
| Nach Netz-Rückkehr | wartender Auftrag ohne Warnung (F5) | wie Erstdruck |
| Testbestellung | `is_test` beim Onboarding | Balken „TESTBESTELLUNG“, „Nicht zubereiten“ — über `createOrder` heute nicht setzbar (Q44) |
| Storno | — | **kein Bon** (ADR 0009); ein noch offener Auftrag wird zurückgezogen (Lesart, F5) |

## 2 · Felder

| Auf dem Bon | Herkunft | Heute vorhanden | Wenn leer |
|---|---|---|---|
| Bestellnummer | `order_number`, fortlaufender Zähler je Restaurant, ohne Tagesrückstellung, ohne führende Nullen | ja | — (immer da) |
| Bestellart | `order_type` | ja | — |
| Kanal „KI-Telefon“ / „von Hand“ | `channel` | ja | auf Wunsch weglassbar (E5) |
| „Für“-Uhrzeit | `due_at` | ja | „Ohne Zeitangabe“ |
| Datum (nur Vorbestellung) | `due_at` bzw. Wunschzeit | ja | — |
| Eingang | `received_at` | ja | — |
| Zeit laut KI (Notdruck) | `quoted_minutes` laut FA-01/FA-06 | **nein**, in keinem Schema | Notdruck ohne Zeit (E1) |
| Artikel: Menge, Nummer, Name, Größe, Preis | Positions-Schnappschuss | ja | Nummer und Größe entfallen still |
| Auswahl, Extras (+), ohne (-) | `choices`, `options`, `removals` | ja | Zeile entfällt |
| Notiz zum Artikel | `note`, bis 140 Zeichen, **mehrzeilig erlaubt** | ja | entfällt |
| Liefergebühr, Zone | `delivery.fee_cents`, `zone_name` | ja | nur bei Lieferung |
| Aufpreis / Nachlass von Hand | `manual_total` (ADR 0046/0048) | ja | keine Zeile |
| Summe | `total_cents` | ja | — |
| Name | `contact_name`, optional | ja | Zeile entfällt (oft bei Mitnehmen) |
| Telefon | `contact_phone`, optional | ja | Zeile entfällt |
| Adresse: Straße, Nr., Etage, PLZ, Ortsteil | Lieferadresse | ja | Straße fehlt → „ADRESSE NACHTRAGEN“ |
| Fahrer-Hinweis | `driver_hint` des bekannten Lieferorts (FA-24) | nur im Datenwörterbuch, **nicht im Code** | entfällt (E2) |
| Notiz zur Bestellung | `note`, bis 500 Zeichen, **mehrzeilig erlaubt** | ja | Block entfällt |
| Restaurant | Stammdaten des Restaurants | nur Name und Zeitzone; **Adresse und Telefon fehlen im Datenmodell** | E10 |
| Allergene | nur in der Speisekarte, nicht in der Bestellung | **nein** | — (E3) |

## 3 · Grenzfälle

- **Bestellnummer wächst:** Sie zählt je Restaurant immer weiter (`1`, `2`, … `12345`). Die Muster mit „0412“ sind nur Beispiele. Groß gedruckt passen bis zu 16 Zeichen in eine Zeile, das reicht.
- **Viele Artikel:** bis 50 Positionen, je bis 99 Stück. Der Bon wird dann lang; einen Seitenumbruch gibt es bei Rollenpapier nicht, nur Länge.
- **Lange Texte:** Artikelnamen sind in der Karte nicht begrenzt. Notizen haben bis 500 Zeichen und dürfen Zeilenumbrüche enthalten (rund 11 Zeilen). Regel nötig: Umbruch an Wortgrenzen, eingerückt; Preis bleibt in der ersten Zeile.
- **Große Beträge:** Stückpreis bis 1.000 €, Summe bis 10.000 €. „10.000,00 €“ passt auch groß in eine Zeile. Tausenderpunkt festlegen (Vorschlag: ja).
- **0 €:** erlaubt, z. B. „aufs Haus“ über den Preis von Hand; Bon zeigt dann „Nachlass (von Hand)“ und Summe 0,00 €.
- **Ohne Name:** Mitnehmen oft ohne Namen; dann nur Telefon, und ohne Telefon nur die Nummer.
- **Ohne Straße:** „ADRESSE NACHTRAGEN“ groß, nie eine leere Zeile oder „null“ (FA-06-T20).
- **Vorbestellung über Mitternacht oder Tage später:** Datum steht dabei, Uhrzeit in der Zeitzone des Restaurants, nicht UTC.
- **Gelöschte Kundendaten:** Ein Nachdruck nach der Löschung hat keinen Namen, keine Adresse, kein Telefon. Er darf nicht wie ein Druckfehler aussehen (Q84) — Vorschlag: Zeile „Kundendaten gelöscht“.
- **Sonderzeichen:** Der Drucker kennt nur Codepage 1252 (Deutsch, Westeuropa). Türkische (ş, ğ, İ), polnische (ł, ś), kyrillische, arabische Zeichen und Emojis würden als „?“ gedruckt (E6).

## 4 · Steht nie auf dem Bon

- Zahlart und Zahlungseingang (ADR 0008, 0033)
- Fahrer-QR (ADR 0008)
- Steuerzeilen, TSE-Block (Q82, Q2); unten bleibt Platz für später
- Storno-Bon (ADR 0009)
- In Druckaufträgen, Ereignissen und Logs keine Personendaten; Personendaten nur auf dem Papier. Das Stations-Exemplar mit Name, Adresse, Telefon liegt außerhalb der Löschfunktion (Q10, Q20).

## 5 · Entscheidungen (Sirat 2026-11-11)

| # | Frage | Entscheidung |
|---|---|---|
| E1 | Notdruck soll die KI-Zeit tragen, `quoted_minutes` fehlt. | Feld kommt mit der KI-Anbindung; bis dahin trägt der Notdruck „Zeit offen – bitte zurückrufen“. |
| E2 | Fahrer-Hinweis des bekannten Lieferorts? | Ja, Zeile „Hinweis Fahrer: …“ unter der Adresse, sobald FA-24 gebaut ist. |
| E3 | Allergene auf dem Bon? | Nein im Piloten. |
| E4 | Geänderter Bon markieren? | Ja: ganze neue Fassung, neue Artikel mit „NEU“, weggefallene unter „ENTFÄLLT“. |
| E5 | Kanal drucken? | Ja, klein beim Eingang („· KI-Telefon“ / „· von Hand“); Q71 bleibt offen. |
| E6 | Zeichen außerhalb Codepage 1252? | Umschreiben (ş → s, ł → l, İ → I); was sich nicht umschreiben lässt (z. B. kyrillisch, arabisch) als „?“, Emojis weglassen. |
| E7 | Extras mit eigenem Aufpreis? | Nein, nur Preis je Artikel. |
| E8 | Nachdruck nach gelöschten Kundendaten? | Zeile „Kundendaten gelöscht“ statt des Kundenblocks. |
| E9 | Tausenderpunkt? | Ja („1.250,00 €“). |
| E10 | Adresse und Telefon des Restaurants fehlen im Datenmodell. | Als Stammdaten im Inhaber-Profil ergänzen (eigene kleine Scheibe); bis dahin steht unten nur der Name. |

## 6 · Widersprüche in den Quellen

1. Fahrer-Hinweis: FA-06 und FA-24 sagen „steht auf dem Bon“, kein Muster zeigt ihn, der Code kennt das Feld nicht.
2. `quoted_minutes`: in FA-01 und FA-06 genannt, im Code nicht vorhanden.
3. Datenwörterbuch `print_jobs`: die Eindeutigkeit verbietet den zweiten Nachdruck desselben Exemplars, gegen F1 (bekannt aus AP-087).
4. Skill `fluvo-printing` nennt noch Zahlart, QR und „Telefon nur bei Bedarf“, gegen FA-06 und ADR 0008.
5. Die Text-Muster im Bon-Muster folgen noch dem alten Aufbau; maßgeblich sind Sirats Aufbau und der Testdruck vom 2026-11-11.
