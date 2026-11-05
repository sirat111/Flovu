# AP-078 · Lieferadresse weich: Straße und Hausnummer als Hinweis, Nachtragen in der Übersicht

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-01 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Auftrag Sirat (am Gerät, 2026-11-01, Befund aus AP-070 E-e0; Entscheidung F12)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-04 (Epic AP-060)
- **Phase:** 6 abgeschlossen · PR #68, #69, #74, #73 in `main`
- **Rang:** 2.891 — Nutzen: Annahme kann eine Lieferung anlegen, auch wenn der Kunde Straße oder Hausnummer erst später nennt; heute sperrt das Anlegen. Vor AP-075, weil es jeden Lieferanruf betrifft
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-04 · **Fertig am:** 2026-11-04

## Ziel

> Als Annahme-Kraft will ich eine Lieferung auch ohne vollständige Straße/Hausnummer anlegen und die Adresse später nachtragen, damit das Telefonat nicht an einem Pflichtfeld hängt.

Heute verlangt das Anlegen einer Lieferung Straße, Hausnummer und PLZ (`DeliveryAddressSchema`, `packages/schemas`). **Entscheidung Sirat 2026-11-01 (F12 in AP-070):** Straße und Hausnummer werden **weich** wie der Name — Hinweis im Rückfrage-Blatt statt Sperre. **PLZ/Ort bleiben Pflicht**, weil Zone, Liefergebühr und Summe daraus gerechnet werden (Regel 5, [ADR 0040](../decisions/0040-quoteorder-eine-rechnung.md)). Eine Bestellung mit unvollständiger Adresse trägt sichtbar „Adresse nachtragen“ (Übersicht, Detailblatt, Bon), und das Detailblatt bekommt einen Weg, die Adresse nachzutragen — als eigenes Ereignis im Protokoll, nie als Änderung eines alten Ereignisses (Regel 7).

**Vorführung:** Lieferung ohne Straße anlegen → Rückfrage-Blatt zeigt den Hinweis, Bestellung steht in der Übersicht mit „Adresse nachtragen“; im Detailblatt Straße und Hausnummer nachtragen → Kennzeichnung verschwindet, Verlauf zeigt den Nachtrag.

## Einordnung

- **Berührt:** [FEST] Regel 5 (Beträge nur vom Server — PLZ bleibt deshalb Pflicht), Regel 7 (Nachtrag als Ereignis), Regel 8 (Adresse nie in Logs/Ereignis-Payload — Klasse a nach [ADR 0016](../decisions/0016-drei-datenklassen.md)) · [STACK] [ADR 0040](../decisions/0040-quoteorder-eine-rechnung.md), [ADR 0043](../decisions/0043-genau-einmal-anlegen-tablet-app.md) · Konzept FA-05 (Pflichtangaben), FA-06 (Bon mit Lieferadresse) · [OFFEN] Q62 (weiche Felder, Fortsetzung)
- **Business Brain:** — (Ablauf am Telefon, Angabe Sirat)
- **Nicht Teil dieses Pakets:** PLZ/Ort weich machen (nein — Regel 5); Voice-Kanal (die KI fragt die volle Adresse ab, FA-01/FA-02); Löschkonzept der Adresse (Q10/Q45); Positionen bearbeiten (AP-075)

## Abnahmekriterien

- [x] Schema: `DeliveryAddressWithGapsSchema` erlaubt beim Anlegen fehlende Straße/Hausnummer und wird aus dem strengen `DeliveryAddressSchema` abgeleitet (Nachtrag ADR 0040); `postal_code` bleibt Pflicht; Zod bleibt die eine Definition (keine zweite Form in der App)
- [x] `createOrder`: Lieferung ohne Straße/Hausnummer wird angelegt und als „Adresse unvollständig“ gekennzeichnet; Zone und Gebühr unverändert aus PLZ/Ort
- [x] Neuer Kern-Befehl `completeDeliveryAddress` (Nachtrag ADR 0022) mit Ereignis `order.delivery_address_completed` — nur Anfügen, Adresse nur in `order_customer_details`, nie im Ereignis-Payload; Zwei-Tenant-Test
- [x] Tablet: Rückfrage-Blatt nennt die fehlenden Felder als Hinweis im selben Blatt wie Mindestwert/Name (ein Blatt, [ADR 0043](../decisions/0043-genau-einmal-anlegen-tablet-app.md)); Übersicht und Detailblatt zeigen „Adresse nachtragen“; Nachtragen im Detailblatt, Beträge weiterhin nur vom Server
- [x] Bon-Vertrag (FA-06, Modul printing, sobald gebaut): „ADRESSE NACHTRAGEN“ sichtbar statt leerer Zeile — als Anforderung festgehalten
- [x] Tablet: Ein eingefügtes unsichtbares Zeichen führt zu einem Satz am Feld, der die Lösung nennt (Feld leeren und neu tippen), statt zum heutigen „So nicht möglich. Bitte prüfen.“; Test mit echtem Zeichen (T1)
- [x] Nutzerreise E-e-tauglich: Vorleser liest den Hinweis und die Kennzeichnung; axe grün hell/dunkel
- [x] FA-05 und Datenwörterbuch nachgezogen; `pnpm check` grün, e2e grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Scheiben: Server (Schema, Kern, Ereignis) · Tablet (Blatt, Kennzeichnung, Nachtragen) |
| 2 | `architect` | kurz: neuer Kern-Befehl und Ereignis, Abgleich FA-05/FA-06, ADR-Nachtrag zu 0040/0043 falls nötig |
| 3 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst: Schema, `createOrder`, Nachtrag-Befehl, Zwei-Tenant |
| 4 | Umsetzung + Skills `fluvo-design-system`, `fluvo-offline-pwa`, `fluvo-accessibility` | Tablet-Teil nach Prototyp |
| 5 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `compliance-guard` (Adresse Klasse a), `react-reviewer`, `a11y-architect`, `type-design-analyzer` (Schema) | Prüfen ohne Vorwissen |
| 6 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Plan von `planner`, 2026-11-04. Jede Scheibe durchläuft den Arbeitszyklus. Die Lesewege kommen zuerst, sonst fiele jede neue Bestellung unter „Bitte ansehen“.

| Scheibe | Inhalt | Hängt ab von |
|---|---|---|
| S1 | Lesewege vertragen die Adresslücke; kaputt heißt künftig: PLZ fehlt oder keine Kundenzeile | — |
| S2 | `createOrder` nimmt Straße und Hausnummer optional, nur für Personen; `amendOrder` und KI verlangen weiter die volle Form | S1 |
| S3 | Kern-Befehl, Route und Ereignis fürs Nachtragen; Beträge bleiben unberührt | S1, S2, `architect` |
| P | Prototyp nachziehen: Kennzeichnung, Blatt, Ort hart; Sirat sieht es vor T1 | — |
| T1 | Tablet: Hinweis statt Sperre im Rückfrage-Blatt, nur der fehlende Ort sperrt | S2, P |
| T2 | Tablet: Kennzeichnung „Adresse nachtragen“; Anforderung an den Bon in FA-06 | S1, S2, P |
| T3 | Tablet: Nachtragen im Detailblatt der Übersicht | S3, T2 |

**Abnahmekriterien für T3 (aus der Prüfung von S3):**

- Ein Konflikt (`not_pending`, `replay_mismatch`) schließt das Blatt nicht. Das Blatt lädt `GET /orders/:id` neu und zeigt geltende Adresse und eigene Eingabe nebeneinander. Scheitert das Laden: „Nicht gespeichert, Stand unklar“. Die 409 trägt nie eine Adresse.
- Je Eingabestand ein neuer Schlüssel aus `crypto.randomUUID()`; eine geänderte Eingabe ist ein neuer Stand. Bei `changed: false` das Detail neu laden.
- Ein leeres Stockwerk wird weggelassen, denn ein leerer Text ergibt 400. Vorhandene Teile sind vorbelegt.
- Sirat sieht bei der Vorführung, dass eine andere Straße im Blatt die alte ersetzt.
- Ausweg, wenn ein Schlüssel kollidiert (500).
- Keine Adresse in URL, `history.state` oder Konsole.

Keine Migration: Alle Adressspalten dürfen schon leer sein. Bestehende Tests, die Straße und Hausnummer als Sperre prüfen, ändern sich wegen F12, mit Begründung im Commit.

## Arbeitszyklus

- [x] 1 · Planen — Plan von `planner`; Sirat hat am 2026-11-04 angesagt, jetzt zu bauen
- [x] 2 · Testen zuerst — je Scheibe rot gesehen, siehe Ergebnis
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — Prüfer ohne Vorwissen je Scheibe, Blocker behoben, siehe Ergebnis
- [x] 5 · Verifizieren — `pnpm check`, `pnpm test:e2e`, `pnpm audit --prod` grün, siehe Ergebnis
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am 2026-11-04 am Tablet bestätigt; `/handoff`, Doku und Skill `fluvo-core-domain` nachgezogen 2026-11-05

## Braucht von Sirat

- Entscheidung F12 — **erteilt 2026-11-01:** Straße/Hausnummer weich mit Hinweis, PLZ/Ort bleiben Pflicht.
- Ansage, dass Code entstehen darf — **erteilt 2026-11-04:** nach dem Merge der offenen PRs, vor „Ohne“.
- **Entschieden 2026-11-04:** „Adresse nachtragen“ sperrt nichts, auch nicht das Beenden oder eine spätere Übergabe an den Fahrer.
- **Entschieden 2026-11-04:** Straße und Hausnummer werden nur zusammen nachgetragen.
- **Entschieden 2026-11-04:** Die Etage ist beim Nachtrag optional. Ein leeres Feld lässt eine vorhandene Etage stehen.
- **Prototyp von Sirat bestätigt 2026-11-04** samt Empfehlungen: Vorhandene Straße im Blatt vorbelegt, gesendet wird beides; „Adresse merken?“ entfällt ohne Straße (im Prototyp noch nachziehen); „Übergaben nachgetragen“ statt „Alles nachgetragen“, die App übernimmt das; Wort „Stockwerk“; keine Straßenvorschläge im Blatt und keine Kennzeichnung in der Jetzt-Leiste.
- **Entschieden 2026-11-04 (Prüfbefund S3):** Bis das Ändern am Tablet angebunden ist (AP-071), sagt das Blatt „Nach dem Speichern lässt sich die Adresse hier nicht mehr ändern.“ Wenn es kommt: Straße oder Hausnummer korrigieren lässt einen gesetzten Gesamtpreis stehen; ein anderer Ort rechnet neu und nimmt ihn zurück, mit Hinweis vor dem Speichern. Das braucht in AP-071 einen eigenen Weg, weil `amendOrder` den Preis heute immer löscht.
- Zur Kenntnis bei Sirat, keine Einwände bisher: Der Pflicht-Hinweis aus FA-11 bei gedrucktem Bon gilt auch beim Nachtrag; wirksam erst mit dem Druck-Modul.

## Ergebnis

Von Sirat am 2026-11-04 nach der Vorführung am Tablet bestätigt („alles passt“). In `main` über PR #68 (S1), #69 (S2), #74 (S3) und #73 (T1 bis T3). Stand von #73: `pnpm check` grün (5240 Unit/Web, 1842 DB), `pnpm test:e2e` 507 grün, `pnpm audit --prod` ohne Funde. Der Zyklus oben gilt fürs ganze Paket; die Angaben je Scheibe unten geben den Stand vor der Vorführung wieder.

- **Nicht einzeln belegt:** Ob Sirat den Konflikt im Blatt und das Ersetzen einer vorhandenen Straße gesehen hat, wie für T3 vorgesehen. Der Konflikt ist durch Tests belegt.
- **Wirksam erst mit dem Druck-Modul:** „ADRESSE NACHTRAGEN“ auf dem Bon (FA-06) und der Pflicht-Hinweis aus FA-11 beim Nachtrag.
- **Kommt mit AP-071:** „Ändern“ am Tablet und der eigene Weg für den gesetzten Gesamtpreis, siehe „Braucht von Sirat“. AP-071 hat noch keine eigene Datei.

**S1 · Lesewege (2026-11-04, verifiziert, PR #68).** Eine Lieferung ohne Straße oder Hausnummer ist regulär, kaputt ist nur eine ohne PLZ oder ohne Kundenzeile. Neues Server-Merkmal `delivery_address_pending`, im Schema in beide Richtungen an Adresse und Zustand gebunden. Die Listen lesen nur `has_postal_code`, nie die PLZ. Anzeigen zeigen nur Vorhandenes, sonst `ohne Adresse`; die Tagessuche durchsucht den Platzhalter nicht; das Storno-Blatt nennt bei einer Lücke den Namen.

- **Geprüft:** `code-reviewer` zweimal, `database-reviewer`, `compliance-guard`, `type-design-analyzer`, `react-reviewer`, `tenant-isolation-guard`, `security-reviewer`, alle ohne Vorwissen. Keine Blocker; alle Muss für diese Scheibe behoben.
- **Verifiziert:** `pnpm check` grün (4781 Unit/Web, 1587 DB), `pnpm audit --prod` ohne Funde. `pnpm test:e2e` 504 grün, gelaufen vor der letzten kleinen Änderung am Storno-Blatt und an zwei Tests. Abdeckung 56 % nur Unit-Projekt, kein Maß.
- **In S2 erledigt:** Trimmen am Eingang; Zwei-Tenant-Test für „ohne Kundenzeile“ auf Kern- und Routenebene; fremder kaputter Eintrag fehlt in der Listenantwort.
- **Benannt, außerhalb des Pakets:** Logger ohne zweite Schwärzung; Joins in Übersicht und Detail nicht zusätzlich an `tenant_id` gebunden; Offen- und Erledigt-Liste prüfen nicht je Zeile; Personendaten-Hook erkennt Spaltennamen nicht; ein offenes Tablet mit altem Stand zeigt nach einem Update Fehler, bis es neu lädt; leere PLZ `''` nur mit Rohdaten erreichbar. Sammeln für AP-049. Gelöschte Kundendaten: Q84.

**S2 · Anlegen (2026-11-04, verifiziert, PR #69).** `createOrder` nimmt von einer Person eine Lieferung ohne Straße oder Hausnummer; Zone, Gebühr und Summe bleiben gleich. Alle anderen Akteure und `amendOrder` brauchen die volle Adresse. Adressfelder werden getrimmt und lehnen Steuerzeichen, Nullbyte und unsichtbare Zeichen ab. Der Seed legt eine „Lieferung ohne Straße“ an. Das Tablet sperrt weiter, das ändert T1.

- **Geprüft:** `code-reviewer` zweimal, `type-design-analyzer`, `compliance-guard`, `security-reviewer`, ohne Vorwissen. Keine Blocker; alle Muss für diese Scheibe behoben.
- **Prüfbefund übernommen:** Die Vorschau lehnt eine PLZ aus Leerzeichen jetzt mit 400 ab (Nachtrag ADR 0040). Das Tablet erreicht den Fall nicht.
- **Wackel-Tests:** In rund jedem dritten vollen Lauf ein bis zwei wechselnde Web-Tests rot, auch auf dem unveränderten Stand (2 von 6 Läufen). Sitzungsvorschlag und Sammelliste in AP-049.

**S3 · Nachtragen (2026-11-04, verifiziert, PR #74).** Neuer Kern-Befehl `completeDeliveryAddress` und `POST /api/orders/:id/delivery-address`: Straße und Hausnummer zusammen, das Stockwerk optional, nur an offenen Lieferungen mit Lücke. Kein Betrag, keine Fassung, leeres Ereignis `order.delivery_address_completed`; der Verlauf zeigt „Adresse nachgetragen“. Das Tablet nutzt die Route noch nicht, das ändert T3.

- **Geprüft:** Sechs Prüfer ohne Vorwissen, danach `code-reviewer` und `silent-failure-hunter` erneut auf die Korrekturen. Kein Blocker offen.
- **Blocker behoben:** Eine Wiederholung mit gleichem Schlüssel und anderen Werten meldete Erfolg, und der Fahrer wäre zur alten Hausnummer gefahren. Sie bekommt jetzt `replay_mismatch` (409, ohne Adresse). Nachtrag in ADR 0022.
- **Weitere Korrekturen:** Serverfehler stehen mit Tenant- und Bestell-ID im Log, UUID in Großbuchstaben, bedingtes UPDATE, die Zeichenprüfung lehnt einzelne Surrogate, feste Nichtzeichen und ein Kombinationszeichen am Anfang ab. Nicht belegte Zeichen bleiben bewusst erlaubt, weil ihre Prüfung vom Unicode-Stand des Tablets abhinge.
- **Verifiziert:** `pnpm check` grün (5160 Unit/Web, 1842 DB), `pnpm test:e2e` 504 grün, `pnpm audit --prod` ohne Funde. Neue Tests zu Wiederholung, Großbuchstaben und Log-IDs waren mit der alten Logik rot.
- **Abdeckung:** Pflichtbereiche Mandantentrennung, Idempotenz und Event-Log sind mit Tests belegt. `pnpm test:coverage` 55,84 % nur Unit-Projekt, kein Maß. Zuletzt gelaufen vor der Änderung an der Zeitgrenze der Seed-Tests.
- **Sicherheit:** `security-reviewer`, `tenant-isolation-guard`, `compliance-guard` auf dem Stand vor der Zeitgrenzen-Änderung: kein Blocker, kein Muss.
- **Gelernt:** Volle DB-Läufe scheitern an der 5-Sekunden-Grenze, solange eine andere Sitzung große Testläufe fährt (`seed.db.test.ts`, `orders-preview-throttle.db.test.ts`). Einzeln grün, ohne die Last auch im vollen Lauf. Die beiden Seed-Tests legen zwei ganze Seeds an und haben jetzt eine eigene Zeitgrenze; die Prüfungen darin sind unverändert. Der e2e-Lauf stammt vom Stand vor dieser Teständerung.

**T1 · Hinweis statt Sperre (2026-11-04, verifiziert, PR #73).** Straße und Hausnummer sperren am Tablet nicht mehr. Das Blatt „Nicht alles ausgefüllt“ nennt sie und sagt, dass die Bestellung „Adresse nachtragen“ trägt; „Trotzdem anlegen“ schickt nur, was da ist. Nur der fehlende Ort sperrt, mit dem Satz aus dem Prototyp. Vom Server abgelehnte Adressfelder nennen den Ausweg (Feld leeren, neu tippen). Das Blatt verspricht Kennzeichnung und Nachtragen; beides kommt erst mit T2 und T3, also T1 nicht allein ausliefern.

- **Angeglichen an den Prototyp:** Nach „Zurück zum Ausfüllen“ tragen alle leeren Felder den Hinweis, nicht nur das erste. Rufnummer steht vor dem Namen, der Fokus geht also zuerst in die Rufnummer. Dazu entfällt im Prototyp „Adresse merken?“ ohne Straße.
- **Geprüft:** `code-reviewer`, `react-reviewer`, `a11y-architect` ohne Vorwissen; kein Blocker, das Muss behoben. Bewusst nicht übernommen: Pflicht am Label „Ort“ (`a11y-architect`), weil der bestätigte Prototyp es nicht zeigt; am Knopf steht der Grund.
- **Verifiziert:** `pnpm check` grün (5173 Unit/Web, 1842 DB), `pnpm test:e2e` 506 grün, darunter die Lieferung ohne Straße und das unsichtbare Zeichen gegen den echten Server samt axe, `pnpm audit --prod` ohne Funde. Noch nicht am Tablet und nicht vorgeführt.

**T2 · Kennzeichnung (2026-11-04, verifiziert, PR #73).** Übersicht, Heute und Detailblatt zeigen „Adresse nachtragen“; eine beendete Bestellung heißt neutral „Adresse unvollständig“. Die Kennzeichnung sperrt nichts und steht in der Jetzt-Leiste bewusst nicht. Der Knopf nach dem Ausfall heißt jetzt „Übergaben nachgetragen“. Die Anforderung an den Bon steht in FA-06, wirksam erst mit dem Druck-Modul.

**T3 · Nachtragen (2026-11-04, verifiziert, PR #73).** Das Detailblatt der Übersicht bietet „Adresse nachtragen“. Das Blatt belegt Vorhandenes vor, verlangt Straße und Hausnummer, nimmt das Stockwerk freiwillig und sagt vor dem Speichern, dass die Adresse danach hier nicht mehr änderbar ist. Beim Konflikt bleibt es offen und zeigt geltende Adresse und eigene Eingabe nebeneinander.

- **Geprüft:** `code-reviewer`, `react-reviewer`, `a11y-architect`, `silent-failure-hunter`, `compliance-guard` ohne Vorwissen. Zwei Blocker und mehrere Muss behoben, je mit Test, der zuerst rot war: Fokus-Einschluss fehlte, Fokus ging verloren, wenn der auslösende Knopf mit dem neuen Stand wegfiel, Felder blieben während des Speicherns änderbar (eine Korrektur ginge still verloren), eine unlesbare 409 behauptete „steht schon da“. Zurück-Taste schließt das Blatt mit.
- **Bewusst anders als gefragt:** Ein Konflikt ohne lesbaren Stand heißt „Stand unklar: Ob diese Eingabe gespeichert ist, lässt sich gerade nicht sagen.“ statt „Nicht gespeichert, Stand unklar“, weil eine vorherige Anfrage durchgegangen sein kann.
- **Bewusst belassen:** Ein Tipp neben das Blatt führt ohne Rückfrage zurück und verwirft die Eingabe, wie im Prototyp.
- **Verifiziert:** `pnpm check` grün (5240 Unit/Web, 1842 DB), `pnpm test:e2e` 507 grün, `pnpm audit --prod` ohne Funde, alles auf dem Stand des Commits. Am laufenden Server einmal durchgespielt: Adresse steht danach da, Kennzeichnung weg, Fokus auf „Schließen“, Meldung ohne Adresse. Am echten Tablet nicht geprüft.
- **Prototyp-Abgleich:** Blatt und Detail stimmen im Text überein. Abweichungen: „Ändern“ fehlt (AP-071); ohne Ortsteil steht die PLZ statt eines Ortsnamens (FA-Regel „ohne Ortsteil die PLZ“); der Konflikt ist im Prototyp nicht gezeichnet, das muss Sirat bei der Vorführung sehen.
