# 0010 · Bon erst nach Quittierung, „Hier essen" raus aus dem Piloten-Schnitt, „nie abgeholt" auch durch die Annahme — Korrekturen aus K1 vom 2026-09-22

- **Status:** angenommen (Sirat, im Gespräch) — ersetzt Teile von ADR 0007 (Geldrecht „Ende ohne Bezahlung") und ADR 0008 (Bestellart „Hier essen" im Piloten-Schnitt) sowie die frühere Annahme „Bon sofort beim Anlegen". Alles Übrige aus 0007, 0008 und 0009 gilt weiter.
- **Datum:** 2026-09-22
- **Stufe:** [ENTSCHIEDEN Sirat] (fachlich, im Rahmen von K1 / AP-003) — nicht [FEST]
- **Entschieden von:** Sirat

## Anlass

Bei der Einzeldurchsicht von FA-06 und FA-15 (Mitschrift in `docs/archiv/_gespraechsnotizen-K1.md`, Runden 34–37) hat Sirat drei Punkte entschieden, die frühere Festlegungen ändern: den Auslöser des Bon-Drucks, den Schnitt der Bestellarten für den Piloten und das Geldrecht „Ende ohne Bezahlung". Bestehende ADRs werden nicht geändert; dieser ADR hält fest, welche Sätze er ersetzt. Die Fassung von heute gilt.

## Entscheidung

- **Bon erst nach Quittierung** (Runden 34, 35 — ersetzt die bisherige Annahme „Bon sofort beim Anlegen", Mitschrift Runde 7/10, FA-06 alt): Geht eine **KI-Bestellung** ein (auch eine Vorbestellung), **signalisiert das Annahme-Gerät** (Ton + Anzeige „Neue Bestellung"). Die Annahme **quittiert** die Anzeige; erst die Quittierung **löst den Bon-Druck** aus und die Bestellung geht weiter. Wird **2 Minuten** lang nicht quittiert, druckt der Bon **trotzdem**, mit Hinweis an der Annahme, dass unquittiert gedruckt wurde. Bis dahin signalisiert das Gerät weiter. **Von Hand angelegte Bestellungen** (FA-05) gelten als **direkt quittiert** — der Bon druckt sofort beim Anlegen, ohne zusätzlichen Schritt.
- **„Hier essen" fällt aus dem Piloten-Schnitt** (Runde 37 — ändert den Schnitt vom 2026-09-18, „vier Bestellarten" in `docs/konzept/README.md`; ersetzt in ADR 0008 die Nennung von „Hier essen" in „plus Tresen: Abholung, Mitnehmen, Hier essen mit Kassieren im System" und im Satz „Abholung, Mitnehmen und Hier essen bleiben wie entschieden"): Der Pilot hat ein **bestehendes Kassensystem** für den Tischbetrieb; der Gastraum bleibt dort. fluvo kennt im Piloten **drei Bestellarten**: **Lieferung**, **Abholung nach Anruf**, **Mitnehmen ohne Anruf**. Das **Bargeld von Abholung und Mitnehmen wird in fluvo kassiert** (Tresen-Kassieren FA-15, Abschluss FA-16), nicht in der bestehenden Kasse.
- **„Nie abgeholt" auch durch die Annahme** (Runde 36 — ersetzt „nur der Inhaber", Runde 10 vom 2026-09-18, in ADR 0007 als Geldrecht des Inhabers „Ende ohne Bezahlung … bestätigen" geführt): Das **Ende einer Bestellung ohne Bezahlung** darf auch die **Annahme** bestätigen — mit **Pflichtgrund**, protokolliert und **sichtbar im Inhaber-Log**. Gleiches Muster wie Storno vor Zahlung (ADR 0007/0009: Grund Pflicht, Protokoll, Log). Im Piloten betrifft das den Fall „nie abgeholt"; der Liefer-Fall „nicht zustellbar" ist mit dem Fahrer-Teil zurückgestellt (ADR 0008).

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| Bon sofort beim Anlegen (FA-06 alt, Runde 7/10) | kein zusätzlicher Handgriff; Bon liegt immer sofort vor | niemand muss die Bestellung wahrgenommen haben, bevor sie in die Küche geht; Sirat: erst quittieren, damit die Annahme jede KI-Bestellung bewusst annimmt |
| Signal ohne Zeitgrenze, bis jemand quittiert | keine unquittiert gedruckten Bons | Bestellung bleibt in der Stoßzeit oder ohne Gerät in Hörweite liegen; Sirat: nach 2 Minuten trotzdem drucken, mit Hinweis |
| Quittierung auch für von Hand angelegte Bestellungen | ein einheitlicher Ablauf | die Annahme gibt sie selbst ein — die Wahrnehmung ist schon erfolgt; Sirat: direkt quittiert, Bon sofort |
| „Hier essen" in fluvo behalten (Schnitt 2026-09-18 / ADR 0008) | eine Plattform für alle Bestellarten | Doppelerfassung neben der bestehenden TSE-Kasse des Piloten; anderes Produkt (Tische, offene Rechnungen); Sirat: Gastraum bleibt in der bestehenden Kasse |
| „Ende ohne Bezahlung" nur durch den Inhaber (ADR 0007, Runde 10) | Vier-Augen-Prinzip beim Geld | Inhaber nicht immer da → Fall bleibt offen liegen; Sirat: wie beim Storno reicht die Annahme mit Pflichtgrund und Log |

## Folgen

- **Neues Merkmal/Zustand „quittiert" (K3):** Eine KI-Bestellung existiert ab dem Anlegen im System und ist bis zur Quittierung „neu/unquittiert". Der **Druck wird durch die Quittierung ausgelöst**, nicht durch das Anlegen. K3 hält fest, ob „quittiert" ein eigener Zustand oder ein Merkmal an der Bestellung ist, und wie der 2-Minuten-Zwangsdruck abgebildet wird. Von Hand angelegte und quittierte Bestellungen überspringen diesen Schritt.
- **Zahl 2 Minuten (K8):** Die Frist bis zum Zwangsdruck gehört als benannte Zahl nach K8 (Anforderungen mit Zahlen), zusammen mit dem wiederholten Signal bis dahin.
- **Anzeige (K10):** FA-06 und K10 beschreiben das Signal (Ton + „Neue Bestellung"), die Quittier-Aktion und den Hinweis „unquittiert gedruckt". FA-01 (Schritt 12/13) verliert den direkten Bon-Druck; an seine Stelle tritt das Signal.
- **Offline (Q8/FA-14):** Ungeklärt bleibt das Verhalten bei Internet-/Geräteausfall — signalisiert und quittiert das lokale Gerät auch offline, und läuft die 2-Minuten-Frist lokal? Gehört zu FA-14 und dem Offline-Verhalten (Regel 7 des Briefings, laufende Bestellungen immer abrufbar).
- **Drei Bestellarten im Piloten (K5, K11):** Das Merkmal „Bestellart" trägt im Piloten nur noch Lieferung, Abholung nach Anruf, Mitnehmen ohne Anruf. FA-05 (Bestellart-Auswahl), FA-15 (Ausnahme „Hier essen" streichen, Storno-nach-Zahlung-Beispiel anpassen), FA-16, FA-11 (B14 „Getränk nach Bezahlung" wird für „Hier essen" gegenstandslos, bleibt für Mitnehmen), FA-06, K3, K5 und K11 (MVP-Schnitt) sowie der Schnitt-Absatz „Vier Bestellarten" in `docs/konzept/README.md` sind nachzuziehen.
- **Fiskalische Frage (Q2):** Der Pilot betreibt fluvo **neben** einer bestehenden TSE-Kasse. Ob fluvo Barzahlungen von Abholung/Mitnehmen am Tresen erfassen darf, während daneben eine TSE-Kasse läuft — oder ob jede Barzahlung in *die* bestehende Kasse muss — klärt **nur die Steuerberaterin, vor Pilotstart** (Q2). Ob dieses Bargeld heute in die bestehende Kasse eingetippt wird, ist für sie relevant und offen.
- **Geldrechte-Liste (K9):** Das Geldrecht „Ende ohne Bezahlung bestätigen" wandert vom Inhaber zur Annahme (mit Pflichtgrund und Log), analog zum Storno vor Zahlung (ADR 0007/0009). Beim Inhaber bleiben die übrigen Geldrechte aus ADR 0007 (Kassen bestätigen, Abschluss mit Abweichung beenden, Storno nach erfasster Zahlung — ADR 0007 Runde 19). FA-15 (2a, „Darf nicht", Regeln) und FA-16 setzen das um; K9 (Rechte-Matrix) und K5 (Pflichtfeld „Grund", ohne Personendaten im Freitext) ziehen nach.
- **Testszenarien:** (1) KI-Bestellung erzeugt bei Eingang genau ein Signal und keinen Druckauftrag; Quittierung löst genau einen Druck aus. (2) Ohne Quittierung druckt der Bon nach 2 Minuten (Uhr wird hereingereicht) mit gesetztem „unquittiert"-Hinweis. (3) Von Hand angelegte Bestellung druckt sofort, ohne Quittier-Schritt. (4) Bestellart kennt nur Lieferung/Abholung/Mitnehmen; „Hier essen" wird nicht angeboten. (5) „Ende ohne Bezahlung" durch die Annahme ohne Grund wird abgelehnt, mit Grund abgeschlossen und im Log sichtbar.

## Nachtrag 2026-10-18 (ADR 0033 — fluvo kassiert vorerst nicht)

[ENTSCHIEDEN Sirat 2026-10-18] Der Satz aus der Entscheidung oben, **„Das Bargeld von Abholung und Mitnehmen wird in fluvo kassiert"** (Tresen-Kassieren FA-15, Abschluss FA-16), **gilt nicht mehr.** fluvo kassiert im Piloten **nirgends** — bei Abholung und Mitnehmen wird an der Kasse des Restaurants bezahlt, außerhalb von fluvo (ADR [0033](0033-fluvo-kassiert-vorerst-nicht.md)). fluvo nimmt Bestellungen auf, druckt Bons und markiert die Übergabe über `advanceOrder` (`received → handed_over`, ohne Geld). **Unverändert gültig:** Bon erst nach Quittierung, die drei Bestellarten (Lieferung, Abholung, Mitnehmen; „Hier essen" bleibt gestrichen) und das Ende „nie abgeholt" durch die Annahme mit Pflichtgrund (`ended_unpaid`). Entscheidung dieses ADR im Übrigen unberührt.

## Nachtrag 2026-10-21 (AP-068)

[ENTSCHIEDEN Sirat 2026-10-21, Planfreigabe [AP-068](../arbeitspakete/AP-068-quittieren.md)] Die Quittierung ist gebaut — mit drei Festlegungen, die über den Text oben hinausgehen bzw. ihn vorerst einschränken:

- **Merkmal, kein Zustand.** Quittieren setzt das Merkmal `orders.acknowledged` (`false → true`) über den Kern-Befehl `acknowledgeOrder` und schreibt genau ein Ereignis `order.acknowledged` (Payload leer, Akteur = Mitarbeiter-ID). Der Status bleibt unverändert (ADR [0015](0015-zustandskette-bestellung-pilot.md), K3). Eine zweite Quittierung ist idempotent (`changed:false`, kein Ereignis). Spalten-Grant: Nachtrag zu ADR [0022](0022-bestellung-aendern-fassungen-spaltengrant.md).
- **Vorerst ohne Zeitwahl und ohne Bon-Druck.** Im Piloten quittiert ein Tipp ohne Zeitwahl. Die zugesagte Zeit (`confirmed_minutes`) kommt mit L37 als **optionales** Feld im selben Ereignis `order.acknowledged`; bestehende Ereignisse ohne das Feld bleiben gültig. Der Bon-Druck beim Quittieren und der 2-Minuten-Zwangsdruck kommen mit dem Druck (AP-002) — bis dahin löst die Quittierung keinen Druck aus.
- **Hand-Bestellungen direkt quittiert, aus der Eingangsschicht.** Die manuelle Route übergibt `acknowledged: true` an `createOrder`; `order.created` trägt das Merkmal (GoBD-Nachvollziehbarkeit). Hand-Bestellungen erzeugen **kein** eigenes `order.acknowledged`. Der Kern verzweigt nicht nach Kanal (Regel 3) — er übernimmt das Merkmal als Tatsache vom Eingang; der HTTP-Body darf es nicht setzen.
- **„Unquittiert gedruckt" bleibt ein unabhängiges Merkmal.** Der Hinweis aus der Entscheidung oben kommt mit dem Druck als eigenes Merkmal und eigenes Ereignis, nicht als dreiwertige Union an `acknowledged` — sonst bliebe eine nachträgliche Quittierung nach dem Zwangsdruck unsichtbar (L40).

Der DB-seitige Schutz von `acknowledged` gegen `true → false` ist offen (Q68 in `docs/open-questions.md`); heute verhindert es nur der Kern. Entscheidung dieses ADR im Übrigen unberührt.

## Nachtrag 2026-12-16: Notdruck gebaut

[ENTSCHIEDEN Sirat 2026-12-16, Planfreigabe [AP-229](../arbeitspakete/AP-229-notdruck.md)]

- **Frist:** 2 Minuten ab Eingang, auch bei Vorbestellungen, für jede nicht quittierte Bestellung, gleich welcher Kanal (Regel 3).
- **Merkmal:** „Unquittiert gedruckt“ ist das Ereignis `order.printed_unacknowledged` (Akteur System, Payload leer). Es gibt keine eigene Spalte. Das Ereignis heißt „ausgelöst“, nicht „auf Papier“: Die Übersicht nennt eine Bestellung erst so, wenn der Drucker jedes Exemplar bestätigt hat; im Verlauf steht „Bon ohne Quittieren angefordert“. Status und `acknowledged` bleiben unberührt, Quittieren bleibt möglich.
- **Nachholen:** Nach einem Ausfall drucken nur Bestellungen von selbst, die höchstens 60 Minuten alt sind. Ältere bleiben unter „Quittieren“ sichtbar und drucken beim Quittieren.
- **Kein zweiter Bon:** Gibt es einen Erstdruck, der noch wartet oder schon auf Papier ist (auch mit verlorener Bestätigung), erzeugt auch ein spätes Quittieren keinen mehr, selbst wenn die Bestellart dazwischen gewechselt hat.
- **Drucker getauscht:** Ein Exemplar, das an einem widerrufenen Drucker wartet, druckt dort nie. Es geht an den neuen Drucker, beim Quittieren oder, solange niemand quittiert, bis 60 Minuten nach Eingang über den Takt. Schon gedruckte Exemplare kommen nicht noch einmal. Ein gescheitertes Exemplar (der Drucker meldete einen Fehler) druckt auch dann nicht von selbst neu; es ist gemeldet und bleibt dem Nachdruck, wie beim Artwechsel. Wird der Drucker erst nach dem Quittieren getauscht, hilft ebenfalls der Nachdruck.
- **Nachdruck nach einem Notdruck:** erst quittieren, dann nachdrucken; ebenso der geänderte Bon. Den Pflicht-Hinweis („Fahrer-Bon neu drucken?“) öffnet die App bis dahin nicht, sie schreibt, dass zuerst quittiert werden muss; danach kommt er wie gewohnt. Der Server lehnt vorher nur das Drucken ab, nicht „Fahrer anders informiert“.
- **Beendet ohne Quittieren:** Ein noch wartender Notdruck entfällt beim Abholen.
- **Kein Drucker eingerichtet:** kein Ereignis, weil „gedruckt“ unwahr wäre; stattdessen eine Meldung je Vorfall. Kommt innerhalb der 60 Minuten ein Drucker dazu, druckt der Bon noch.

## Wann neu bewerten

Wenn im Piloten Bestellungen wegen fehlender Quittierung liegen bleiben (dann Frist/Signal nachschärfen oder Auslöser überdenken) · wenn die Steuerberaterin die Bargelderfassung neben der bestehenden Kasse untersagt (dann wandert das Tresen-Kassieren von Abholung/Mitnehmen zurück in die bestehende Kasse) · wenn der Pilot den Gastraum doch über fluvo führen will (dann „Hier essen" wieder in den Schnitt, größerer Umbau) · wenn Fehlbeträge mit „Ende ohne Bezahlung"-Bestätigungen der Annahme zusammenfallen (dann Vier-Augen-Prinzip erneut erwägen).
