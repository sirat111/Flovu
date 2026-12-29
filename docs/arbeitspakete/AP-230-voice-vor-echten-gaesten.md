# AP-230 · Anrufmanager KI V4.6: Regeln vor echten Gästen

- **Status:** in Arbeit
- **Angelegt:** 2026-12-14 · **Zuletzt geändert:** 2026-12-29
- **Herkunft:** Teilscheibe V4.6 aus [AP-210](AP-210-voice-angebot-anlegen.md), eigenes Paket, weil V4.5b dort noch läuft
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-17
- **Phase:** Sichern
- **Stand:** S1 bis S7 gemergt und vorgeführt; S8 und S9 nicht gebaut, sie brauchen Sirats Ansage
- **Rang:** 2.99597 — Risiko: ohne diese Regeln sagt die KI Bestellungen zu, die der Laden nicht schafft oder nicht sieht; Pflicht vor echten Anrufen
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-17 · **Fertig am:** —

## Ziel

> Als Inhaber will ich, dass die KI große Bestellungen, Wunschzeiten und ein ausgefallenes Tablet richtig behandelt, damit sie nichts zusagt, was mein Laden nicht schafft oder nicht sieht.

**Vorführung:** Selbst signierte Funktionsaufrufe mit der Wegwerf-Datenbank: Großbestellung, große Vorbestellung, Wunschzeit, Tablet nicht erreichbar.

## Entscheidungen

| Frage | Antwort |
|---|---|
| Ab wann ist eine Sofort-Bestellung „groß“? | **mehr als 30 Artikel** (Sirat 2026-12-14); Startwert, je Restaurant änderbar (FA-01 9b, FA-20). Genau 30 nimmt die KI noch selbst an. |
| Wie viel Vorlauf braucht eine große Vorbestellung, damit die KI sie selbst annimmt? | **24 Stunden** (Sirat 2026-12-14); Startwert, je Restaurant änderbar (FA-01 9b). Darunter übergibt sie wie bei einer Sofort-Bestellung. |
| Was tut die KI, wenn das Annahme-Gerät nicht erreichbar ist? | **an die zweite Nummer durchstellen** statt absagen (Sirat 2026-12-14; Nachtrag ADR 0013) |
| Ab wann gilt das Annahme-Gerät als nicht erreichbar? | **nach 2 Minuten** ohne Lebenszeichen (Sirat 2026-12-14) |
| Welche zweite Nummer? (Q4, Studio E6; Empfehlung: ein Handy, das Festnetz kann mit dem Internet ausfallen) | **Jedes Restaurant hat immer eine zweite Nummer zum Durchstellen** (Sirat 2026-12-17) — Pflichtangabe beim Einrichten; welche Nummer es beim Piloten konkret ist, wird beim Einrichten eingetragen |
| Ausnahme von der Umbau-Prüfung für Migration 0078? | **ja** (Sirat 2026-12-28): Die Prüfung meldet jede neue Bereichs-Regel an einer bestehenden Tabelle; hier sind beide Spalten neu, die vorige Fassung schreibt sie nie |
| Der Gast nennt eine Wunschzeit vor der üblichen Abhol- oder Lieferzeit? | **kein Angebot** (Sirat 2026-12-28; Nachtrag ADR 0070) |
| Dreimal dieselbe Frage zur Wunschzeit? | **Übergabe an einen Menschen** statt freundlichem Ende (Sirat 2026-12-28; FA-01 3b-i) |
| Wie weit im Voraus geht eine Vorbestellung am Telefon? | **höchstens sieben Tage** (Sirat 2026-12-28) |
| Was tut die KI bei Allergie-Fragen? | Sie behält die festen Sätze und bietet zusätzlich **„Soll ich Sie verbinden?“** an, sobald das Durchstellen gebaut ist (AP-221 V5.6); **Pflicht vor echten Gästen** (Sirat 2026-12-14). Eine Notiz wie „ohne Nüsse“ ersetzt das nicht. |

Schon früher entschieden: Vorbestellungen am Telefon ja, weiter im Voraus ein Rückruf-Zettel (Studio E24). Zahlweise als Einstellung je Restaurant (Sirat 2026-12-08).

## Einordnung

- **Berührt:** [FEST] Regeln 3, 5, 6 · FA-01 3b und 9b, FA-13 1c, FA-14 1a · ADR 0013, 0070 · Studio K9-Rest, K15, K16, K32
- **Business Brain:** nichts zu diesen Zahlen gefunden (2026-12-14)
- **Nicht Teil dieses Pakets:** Anzeige der Rückruf-Zettel (AP-221), Live-Meldung (AP-067), Ein/Aus-Schalter (V6), Entscheidung vor dem Abheben (V3c-a)

## Abnahmekriterien

- [ ] 30 Artikel: Die KI legt an. 31 Artikel sofort: kein Angebot, keine Bestellung, sondern Übergabe mit dem Grund „Großbestellung“ — am Server mit Tests belegt (S5, S6), Vorführung von Sirat bestätigt am 2026-12-29; offen: am Telefon, denn Durchstellen und Grund am Rückruf-Zettel kommen aus Vorlage 13 (AP-221), die beim Restaurant erst veröffentlicht sein muss
- [ ] 31 Artikel mit Wunschzeit in 24 Stunden oder später: Die KI nimmt selbst an; bei weniger Vorlauf Übergabe (Uhr hereingereicht) — am Server mit Tests belegt (S6, S7), die Annahme mit genug Vorlauf auch in der Vorführung, von Sirat bestätigt am 2026-12-29; offen: am Telefon, erst S8 fragt nach der Wunschzeit
- [x] Der Server prüft die Grenze beim Rechnen und noch einmal beim Anlegen — S6, mit Tests belegt
- [ ] Annahme-Gerät seit 2 Minuten ohne Lebenszeichen: Die KI legt nichts an und stellt durch; meldet sich das Gerät wieder, nimmt sie von selbst wieder an — am Server mit Tests belegt (S2–S4), die Entscheidung vor dem Abheben auch in der Vorführung, von Sirat bestätigt am 2026-12-29; offen: am Telefon, im laufenden Gespräch stellt erst Vorlage 13 (AP-221) durch, sobald sie beim Restaurant veröffentlicht ist
- [ ] Am echten Tablet geprüft: Es bleibt während der Öffnungszeit wach und meldet sich, auch wenn es niemand berührt — offen, prüft Sirat am Gerät
- [ ] Bei einer Frage nach Allergenen oder einer genannten Allergie bietet die KI einen Menschen an; sie sagt nie etwas als „frei von“ zu (mit V5.6, per Web-Call geprüft) — offen: Vorlage 13 verbindet auf Wunsch, bietet es bei Allergien aber nicht an (S8); Web-Call steht aus
- [ ] Testanruf über eine echte Leitung: „KI-Assistent“ kommt vollständig an; sonst Startverzögerung setzen und erneut prüfen (Auflage aus AP-233, Q71) — offen, prüft Sirat
- [ ] Zwei-Tenant-Test, kein Personendatum im Log, `pnpm check` grün, Sirat hat die Vorführung bestätigt — für S1 bis S7 erfüllt (Tests je Scheibe; volle Kette siehe Arbeitszyklus; Vorführungen von Sirat bestätigt am 2026-12-17 und 2026-12-29); offen für S8

**Vorschlag, noch nicht entschieden (2026-12-25) — Freigabe-Bedingung für das Gespräch:** Vor jeder neuen Vorlage läuft der Prüfstand mit genau dieser Fassung ([`pnpm voice:bench`](../../retell-ai/pruefstand/README.md)). Mit echten Gästen spricht sie erst, wenn in drei Läufen alle Geld- und Datenfälle immer grün sind, die KI-Ansage nie fehlt und Priorität 1 mindestens 90 % erreicht. Nicht Gelaufenes zählt als nicht bestanden. Empfehlung dazu: Aussagen zu Allergenen, die Antwort auf „Sind Sie ein Mensch?“ und kein Anlegen ohne Ja ebenfalls immer grün. Testanrufe und die rechtlichen Bedingungen (Briefing §6, ADR 0067) ersetzt das nicht.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect`, `fluvo-voice`, `fluvo-core-domain` | Zerlegung, Regeln im Kern |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter`, `voice-integrator` | Prüfung ohne Vorwissen |

## Schritte

Plan vom `planner` (2026-12-17), freigegeben von Sirat am 2026-12-17. Je Schritt ein PR, Tests zuerst; Migrationsnummern erst beim Bau festlegen (V6/AP-236 plant schon 0068).

1. **S1 · Zweite Nummer je Restaurant** — `tenants.transfer_phone` (Migration; DB-seitig leer erlaubt für bestehende Restaurants, Pflicht in `create-tenant`), `TransferPhoneSchema`, `readTenantTransferPhone`/`setTenantTransferPhone`, ungleich Hauptnummer, nie im Log. Wächter: `database-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer`.
2. **S2 · Lebenszeichen am Server** — `devices.last_seen_at` (gibt es, nur Drucker schreiben sie), `recordIntakeSignOfLife`, `isIntakeDeviceReachable(tx, now)`, Route `POST /api/devices/sign-of-life` nur für `annahme_tablet`. Keine Migration. Wächter: `tenant-isolation-guard`, `database-reviewer`, `security-reviewer`.
3. **S3 · Tablet meldet sich und bleibt wach** — Lebenszeichen alle 30 s über `useBackgroundPoll`, Screen Wake Lock (Browser, keine Abhängigkeit), Meldung bei Ablehnung. Wächter: `code-reviewer`, `react-reviewer`, `silent-failure-hunter`.
4. **S4 · Kein Anlegen bei stillem Tablet** — `quote_order`/`create_order` antworten `intake_unreachable` mit Übergabe; Wiederholung nach 503 liefert die schon angelegte Bestellung (ADR 0070); keine neuen Sperren. Wächter: `voice-integrator`, `tenant-isolation-guard`, `silent-failure-hunter`.
5. **S5 · Einstellungen Großbestellung** — Grenze (30) und Vorlauf (24 h) je Restaurant (Migration), Inhaber-Route. Wächter: `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`.
6. **S6 · Regel Großbestellung** — reine Funktion `largeOrderVerdict`, geprüft beim Angebot und beim Anlegen, nur im `quote:`-Weg (Handannahme unberührt, Regel 3). Wächter: `voice-integrator`, `tenant-isolation-guard`, `code-reviewer`.
7. **S7 · Wunschzeit am Telefon (K9-Rest)** — Tag + Uhrzeit, Datum rechnet der Server in der Zeitzone des Restaurants; mehr als 7 Tage → `preorder_too_far`. Wächter: `voice-integrator`, `code-reviewer`.
8. **S8 · Vorlage** — Übergaben bei `large_order`, `preorder_too_far`, `intake_unreachable`; Allergie: feste Sätze plus „Soll ich Sie verbinden?“. Braucht AP-221 V5.6 und V3c-a. Wächter: `voice-integrator`, `compliance-guard`, `code-reviewer`.
9. **S9 · Vorführung und Doku** — lokale Vorführung; Nachträge ADR 0013, 0074; FA-01 3b. (ADR 0070, FA-01 9b und die Roadmap-Zeile sind mit S6 erledigt.)

**Nach Gegenlesen durch `architect` (2026-12-17):** keine Regelverletzung. Präzisiert: `largeOrderVerdict` nur im Befehl, der das Angebot anlegt, und in `createOrderUnderQuoteKey`, nie in `quoteOrder` (die Rechnung teilt sich `createOrder`, ADR 0040/0070). Lebenszeichen gehört in den Kern. Ergänzen: Pause bei stillem Tablet als Ereignis protokollieren (ADR 0013 Punkt 1; Anzeige im Monitoring FA-22 zurückgestellt). Nachtrag für das Lebenszeichen zu ADR 0045 statt 0074. S3 am echten Tablet als Risikotest vorziehen. Vor S8 klären, ob Retell dynamische Variablen (zweite Nummer) in Gesprächsprotokollen aufbewahrt.

**Antworten Sirat (2026-12-17, Empfehlungen übernommen):**
1. „Artikel“ = Summe der Mengen aller Positionen; Getränke zählen mit, Kombi-Teile einzeln, Extras nicht.
2. Die zweite Nummer ändern der Inhaber (Inhaber-Bereich) und der Betreiber beim Einrichten.
3. Lebenszeichen zählt nur von einem `annahme_tablet` mit angemeldeter Person und sichtbarer App; eines genügt.
4. Zahlweise am Telefon (K16) wird ein eigenes kleines Paket.
5. Test über die echte Leitung (Kriterium 7, Q71) wandert zu V3c/V7 mit eigenem Ja.

**Naht:** S1 besitzt die zweite Nummer; V3c-a (AP-240) gibt sie je Anruf als `transfer_number` an die KI (feste Nummern in der Vorlage verbietet die Prüfregel `phone_number`) und liest `isIntakeDeviceReachable`; V3c-b (AP-239) schreibt sie in den Notfall-Agenten; V6 (AP-236) liest nichts aus AP-230. Vorlagen-PRs (V5.6, S8, V3c, AP-233) nacheinander, sonst kollidiert `TEMPLATE_VERSION`.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-17 (mit den fünf Empfehlungen unten)
- [x] 2 · Testen zuerst — S1: Tests für Schema, DB, Kern, Route, Onboarding, Log waren rot (2026-12-17)
- [x] 3 · Bauen — S1: grün, keine Hook-Blockade
- [x] 4 · Prüfen — S1: drei Runden `code-reviewer` ohne Vorwissen, dazu `security-reviewer`, `tenant-isolation-guard`, `compliance-guard`; Blocker: keine
- [x] 5 · Verifizieren — S1: `pnpm check:throwaway` grün (19 047 Unit, 7 787 DB); `pnpm audit --prod`: nur bekannter `semver`-Fund aus Fastify
- [x] 6 · Vorführen und Sichern — S1: Sirat hat die Vorführung bestätigt am 2026-12-17 (`pnpm demo:onboarding:throwaway`, Abschnitt 61); `/handoff`, Doku und Skills nachgezogen

**S2–S4 stilles Tablet (2026-12-28):**

- [x] 1 · Planen — Plan vom 2026-12-17 mit dem heutigen Code abgeglichen, keine wesentliche Abweichung; Code erneut angesagt am 2026-12-28
- [x] 2 · Testen zuerst — alle neuen Tests waren rot
- [x] 3 · Bauen — grün, keine Hook-Blockade
- [x] 4 · Prüfen — je Scheibe Prüfer ohne Vorwissen (S4: acht), Blocker: keine
- [x] 5 · Verifizieren — betroffene Tests grün (17 790 ohne, 815 mit Datenbank); volle Kette auf GitHub vor dem Merge grün auf den gemergten Köpfen: S2 Flovu#445 `7dad3f93`, S3 Flovu#453 `aa3ed1f6` (samt Browser-Lauf), S4 Flovu#448 `09cb218b`
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-29 (`pnpm demo:voice-inbound:throwaway`, Abschnitt 54, Schritt 3 „Tablet still“). Sie stellt das letzte Lebenszeichen von Hand; dass das Tablet selbst sendet und wach bleibt (S3), zeigt erst die Probe am Gerät. **Abkürzung für S3 bis S7:** Sirat hat am 2026-12-28 angesagt, die offenen Pull Requests nach und nach zu mergen. Die Vorführung stand da noch aus; die Hauptsitzung hat ihm das Risiko genannt. Sie wird nachgeholt. Risiko: Was erst beim Vorführen auffällt, ist dann schon in `main`. **Nachgeholt am 2026-12-29**, ohne Einwand; offen bleibt nur, was erst das echte Tablet zeigt (S3)

**S7 Wunschzeit (2026-12-28):**

- [x] 1 · Planen — Plan vom 2026-12-17 gilt; Sirat hat S7 vor S5 und S6 gezogen, weil S5 auf zwei fremde Migrationen wartet
- [x] 2 · Testen zuerst — alle neuen Tests waren rot
- [x] 3 · Bauen — grün, keine Hook-Blockade
- [x] 4 · Prüfen — acht Prüfer ohne Vorwissen, Blocker: keine; Befunde behoben oder unter „Für S8“ notiert
- [x] 5 · Verifizieren — betroffene Tests grün (18 146 ohne, 864 mit Datenbank); volle Kette auf GitHub vor dem Merge grün auf dem gemergten Kopf: Flovu#451 `35e06edf`
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-29 (`pnpm demo:voice-order:throwaway`, Abschnitt 52, Teil (y5))

**S5 Grenzen für die Großbestellung (2026-12-28):**

- [x] 1 · Planen — Plan vom 2026-12-17 gilt; Migration 0078 mit Sirat abgestimmt (er: „Jetzt bauen“), wer zuerst gemergt wird, behält die Nummer
- [x] 2 · Testen zuerst — alle neuen Tests waren rot
- [x] 3 · Bauen — grün, keine Hook-Blockade
- [x] 4 · Prüfen — fünf Prüfer ohne Vorwissen, Blocker: keine
- [x] 5 · Verifizieren — betroffene Tests über S3 bis S7 zusammen grün (18 810 ohne, 1 669 mit Datenbank); volle Kette auf GitHub vor dem Merge grün auf dem gemergten Kopf: Flovu#454 `df17630c`
- [x] 6 · Vorführen und Sichern — zusammen mit S6 von Sirat bestätigt am 2026-12-29 (`pnpm demo:voice-order:throwaway`, Abschnitt 52, Teil (y6)); ohne die Regel ist nichts zu sehen

**S6 Regel für die Großbestellung (2026-12-28):**

- [x] 1 · Planen — Plan vom 2026-12-17 gilt, keine wesentliche Abweichung
- [x] 2 · Testen zuerst — alle neuen Tests waren rot
- [x] 3 · Bauen — grün, keine Hook-Blockade
- [x] 4 · Prüfen — acht Prüfer ohne Vorwissen, Blocker: keine
- [x] 5 · Verifizieren — betroffene Tests grün, Zahlen wie S5; volle Kette auf GitHub vor dem Merge grün auf dem gemergten Kopf: Flovu#455 `5764f381`; Browser-Lauf dort von Hand angestoßen, grün (enthält S4 bis S7)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-29 (`pnpm demo:voice-order:throwaway`, Abschnitt 52, Teil (y6))

## Braucht von Sirat

- **Offen, noch nicht entschieden:** Ist das Tablet gesperrt oder die App nicht im Vordergrund, gehen nach zwei Minuten alle Anrufe an die zweite Nummer. Braucht es vor dem Start beim Piloten einen Hinweis am Tablet, dass die KI gerade nicht annimmt? Heute gibt es keinen: Der Kopf der Annahme sagt während der Öffnungszeit weiter „KI an“, weil er nur Schalter und Öffnungszeit kennt (`readAiIntakeState`), und im Protokoll des Inhabers fehlt die Pause. Gefragt am 2026-12-29, Antwort steht aus.
- Die Probe am echten Tablet: Bleibt es einen Abend lang wach und meldet es sich?
- Die Ansage für S8 (Vorlage) und S9 (Doku).
- Die konkrete zweite Nummer des Piloten nur beim Einrichten, nicht im Repo.

## Ergebnis

**S1 zweite Nummer (vorgeführt 2026-12-17):** `tenants.transfer_phone` (Migration 0069, DB-CHECK nur deutsches E.164), Pflicht bei `tenant:create` (stdin) und `onboard` (Spalte `Durchstellnummer`, setzt sie auch bei bestehender Karte, wenn noch keine da ist), Inhaber-Route `/api/owner/transfer-phone`, Betreiber liest nur. Positivliste im Kern: nur deutsche Mobil- und Festnetznummern; nie gleich der Hauptnummer, auch nach Vorwahl-Änderung. Vorführung `pnpm demo:onboarding:throwaway`, Abschnitt 61.

**Offene Reste S1:**
- Keine Benachrichtigung des Inhabers bei Änderung, keine PIN-Abfrage (Übernahme eines unbeaufsichtigten Inhaber-Geräts).
- Pilot: vor V3c einmal `onboard --tenant … --apply` mit seiner zweiten Nummer; endet gewollt mit Code 1 (Karte nicht neu eingespielt).
- Q121 beim Anwalt; Oberfläche für den Inhaber fehlt noch (nur Route).

**S2–S4 stilles Tablet (in `main`, vorgeführt 2026-12-29):** Das Annahme-Tablet meldet sich alle 30 Sekunden (`POST /api/devices/sign-of-life`), solange jemand angemeldet, die App sichtbar und der Stand der Bestellungen abrufbar ist. Nach zwei Minuten Stille nimmt vor dem Abheben der Notfall-Agent ab, und `quote_order`/`create_order` antworten `intake_unreachable` mit Übergabe. Eine Wiederholung bekommt weiter die schon angelegte Bestellung. Die Pause steht je Stille einmal im Ereignisprotokoll. Keine Migration.

**Offene Reste S2–S4:**
- **Beim Ausliefern:** Das Tablet braucht zuerst die neue Fassung der App. Bis es sich zum ersten Mal meldet, geht jeder Anruf an den Notfall-Agenten.
- Ein liegen gelassenes Tablet gilt als besetzt. Ein Handy, das eine Inhaber-Einladung einlöst, zählt heute als Annahme-Tablet.
- Das Personal sieht am Tablet nicht, dass Sperren oder Verbergen der App nach zwei Minuten alle Anrufe umleitet (Frage unter „Braucht von Sirat“).
- FA-13 und FA-14 sagen noch „KI sagt ab“; Nachtrag in S9.

**S5 Grenzen für die Großbestellung (in `main`, mit S6 vorgeführt 2026-12-29):** Zwei Werte je Restaurant an `tenants` (Migration 0078): Grenze in Artikeln (Start 30, erlaubt 1 bis 200) und Vorlauf in Stunden (Start 24, erlaubt 1 bis 168). Der Inhaber liest und ändert sie über `/api/owner/large-order`, jede Änderung steht mit altem und neuem Wert im Protokoll; der Betreiber ist gesperrt.

**Offene Reste S5:** Es gibt nur die Route, noch keine Oberfläche für den Inhaber (wie bei der zweiten Nummer).

**S6 Regel für die Großbestellung (in `main`, vorgeführt 2026-12-29):** Mehr Artikel als die Grenze und weniger Vorlauf als eingestellt: `quote_order` antwortet `large_order` mit Übergabe, ohne Angebot; „Eine so große Bestellung nimmt das Restaurant lieber selbst auf.“ Mit genug Vorlauf wird es eine Vorbestellung wie jede andere. Nach dem Ja prüft der Server noch einmal mit der heutigen Grenze; der Vorlauf zählt dabei ab dem Vorlesen. Von Hand geht jede Größe. Keine Migration.

**Offene Reste S6:**
- **Vor den ersten Gästen nötig:** Bei einer großen Bestellung verbindet erst Vorlage 13 (AP-221). Solange beim Restaurant eine ältere veröffentlicht ist, endet das Gespräch mit dem allgemeinen Schlusssatz.
- Den Hinweis „große Bestellung“ bei der Annahme von Hand gibt es nicht (spätere Zusatzregel, AP-060 L53).

**S7 Wunschzeit am Telefon (in `main`, vorgeführt 2026-12-29):** `quote_order` nimmt Tag und Uhrzeit an, das Datum rechnet der Server nach der Uhr des Restaurants, höchstens sieben Tage voraus. Fehlt etwas, ist der Tag ein Ruhetag oder die Uhrzeit geschlossen, vorbei oder zu knapp, fragt die KI nach und nennt, was geht. Die Zusammenfassung und der Abschlusssatz nennen Wochentag, Datum und Uhrzeit statt Minuten; es entsteht eine Vorbestellung, die die Annahme quittiert. Keine Migration.

**Für S8 (Vorlage), aus S6:** Übergeben wird bei `large_order` schon mit Vorlage 13, die auch den Grund `large_order` für den Rückruf-Zettel kennt. Fragt der Gast nach einem späteren Tag, geht dieselbe Bestellung mit Wunschzeit noch einmal an `quote_order`.

**Für S8 (Vorlage), aus S7:**
- Argumente `requested_day` und `requested_time` an `quote_order`; der Satz `RETELL_NO_DESIRED_TIME_TEXT` entfällt.
- Weg für `ask_time` (Satz des Servers, dann neu fragen) und Übergabe bei `preorder_too_far`.
- Die KI schickt beide Angaben bei **jedem** `quote_order` mit, auch nach einer Rückfrage zu Name oder Straße; sonst wird daraus „sofort“. Hörbar ist das nur, wenn das Restaurant eine Abhol- oder Lieferzeit gepflegt hat. Die Kennwörter für den Tag schreibt sie klein, sonst sind die Argumente ungültig.
- Ausnahmen für die Wunschzeit in `retell-template.test.ts`, `retell-template-parts.test.ts` und `retell-template-edges.test.ts` zurücknehmen.

**Offene Reste S7:**
- Solange geschlossen ist, nimmt die KI keine Vorbestellung an (Q15, Q83 offen). Ein Angebot von kurz vor Ladenschluss gilt nach dem Ja weiter.
- Uhrzeiten in Worten („halb acht“) liest der Server nicht, er fragt nach; in S8 schickt die KI sie als `19:30`.
