# AP-087 · Druck-Modul: Bon über Star CloudPRNT (packages/modules/printing)

- **Status:** in Arbeit (Epic, belegt keinen WIP-Platz)
- **Angelegt:** 2026-11-04 · **Zuletzt geändert:** 2026-12-16
- **Herkunft:** Vorschlag Jarvis, Plan `planner` (Anlass: Auftrag Sirat zu [AP-086](AP-086-nachdruck-heute.md))
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-11 (S1, AP-116), 2026-11-12 (Kette S2–S6) und 2026-12-02 (Scheiben A und B); für die nächste Scheibe steht die Ansage aus
- **Phase:** Planen
- **Rang:** 2.94 — Notwendigkeit: ohne Modul kein Durchstich bis zum Bon, und AP-086 (2.95) hängt daran
- **Epic:** eigenes Epic, belegt keinen WIP-Platz; die Scheiben werden bei Freigabe eigene APs. Nicht Teil von AP-060, das den Druck ausschließt.
- **In Arbeit seit:** 2026-11-11 · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich zu jeder Bestellung automatisch den richtigen Bon aus dem Drucker bekommen und sofort sehen, wenn das nicht geklappt hat, damit keine Bestellung ohne Bon verschwindet.

Danach druckt fluvo: Bestellungen werden zu Druckaufträgen in einer Warteschlange, der Star TSP143IV holt sie per CloudPRNT ab und bestätigt sie. Erst diese Bestätigung zählt als gedruckt. Der Nachdruck-Knopf (AP-086) setzt darauf auf.

**Vorführung:** Eine Lieferung von Hand anlegen, zwei Bons „Station“ und „Fahrer/Kunde“ kommen aus dem echten Drucker. Papier herausnehmen, die Annahme sieht „Bon nicht gedruckt: Papier leer“.

**Stand 2026-12-08 (GitHub-main `f7dd3959`):** Für Bestellungen, die von Hand am Tablet angelegt werden, ist der Druck fertig gebaut: Bon, Abholen, Nachdruck, Störungsanzeige, geänderter Bon und Pflicht-Hinweis. Offen sind der Druck einer KI-Bestellung nach dem Quittieren, der Notdruck und alles am echten Drucker mit dem heutigen Code. Keine offenen Pull Requests zum Druck.

## Einordnung

- **Berührt:** Regel 2 und 7, Regel 6, 8, 10 · [STACK] [ADR 0039](../decisions/0039-druckweg-star-tsp143iv-cloudprnt.md) · [ADR 0008](../decisions/0008-fahrer-teil-spaeter-zwei-bons.md) (zwei Exemplare, kein QR, keine Zahlart) · [ADR 0009](../decisions/0009-storno-ohne-bon-annahmestopp-statt-bestellschluss.md) (kein Storno-Bon) · [ADR 0010](../decisions/0010-bon-nach-quittierung-hier-essen-raus-nie-abgeholt.md) (Bon nach Quittierung) · [ADR 0013](../decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md) (Internetausfall: Papier) · [ADR 0022](../decisions/0022-bestellung-aendern-fassungen-spaltengrant.md) (Pflicht-Hinweis, auch beim Nachtrag der Adresse) · [FA-06](../konzept/anwendungsfaelle/FA-06-bon-druck.md) · Datenwörterbuch [`print_jobs`](../konzept/vertraege/datenwoerterbuch.md) · [OFFEN] Q8, Q10
- **Business Brain:** —
- **Skills:** `fluvo-printing`, `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-compliance`.
- **Nicht Teil dieses Pakets:**
  - **[AP-002](AP-002-drucker-test.md):** Gerätetest ohne Modulbau; offen dort nur 58 mm und Q8.
  - **[AP-086](AP-086-nachdruck-heute.md):** Knopf, Route, Ereignis, Verlauf und Exemplar-Wahl beim Nachdruck.
  - **[AP-159](AP-159-produktions-start.md):** Drucker im Restaurant einrichten, Probebestellung bis zum Bon an der Produktion.
  - **[AP-171](AP-171-bon-logo-flovu.md):** Bon-Logo „flovu“.
  - **[AP-073](AP-073-zeitwahl-quittieren.md):** Zeitwahl. Der Bon druckt die Zeit, wenn sie vorhanden ist; FA-06-T16 bis T18 ruhen bis dahin.
  - **Q8:** lokaler Druck ohne Internet. AP-087 baut Ende B (ADR 0013), kein WebPRNT.
  - TSE-Block (Andockstelle ja, Inhalt nein), Fahrer-QR, Küchen-Bons je Station.

## Abnahmekriterien

- [x] Lieferung von Hand ergibt je einen Auftrag `station` und `fahrer_kunde`; Abholung und Mitnehmen je einen `single` — AP-128, am Drucker vorgeführt
- [ ] KI-Bestellung: vor der Quittierung kein Auftrag, danach genau die vorgesehenen; doppelte Quittierung und erneute Ereigniszustellung erzeugen keinen weiteren — **nur die erste Hälfte gilt:** das Modul hört nur auf `order.created`, nicht auf `order.acknowledged`; eine später quittierte KI-Bestellung bekommt heute nie einen Bon
- [x] Nach 2 Minuten (Uhr hereingereicht) Notdruck mit Hinweis und eigenem Ereignis; spätes Quittieren erzeugt keinen zweiten Bon — AP-229
- [x] Storno erzeugt keinen Auftrag und zieht wartende zurück; Bon ohne QR und ohne Zahlart, mit Rufnummer, Notiz und Fahrer-Hinweis; eine Lieferung ohne Straße trägt „ADRESSE NACHTRAGEN“ (ADR 0022) — AP-126, Scheibe B
- [x] Ein Nachdruck-Bon trägt „NACHDRUCK“ (Sirat 2026-11-04) — AP-086 S1
- [x] Gedruckt zählt erst nach der Bestätigung des Druckers; Unbestätigtes führt nach Frist zur sichtbaren Warnung mit Grund — AP-129, Scheibe A
- [x] Derselbe Exemplar-Nachdruck ist mehrfach möglich; ein Doppeltipp erzeugt trotzdem keinen zweiten Auftrag — AP-086 S2–S4
- [x] Drucker A erhält nie einen Auftrag von Tenant B; ein widerrufenes Token bekommt nichts; ein Drucker-Token kann sich nicht anmelden — AP-125, AP-129
- [x] Token nur als Hash, nie in URL oder Log; keine Personendaten in `print_jobs`, Ereignissen und Logs — AP-125, AP-129, Scheibe A
- [x] `recordReprintDecision` sperrt die Bestellzeile (`for update`), bevor es das Ereignis anhängt; mit Test — Scheibe B
- [x] Lese-Schemas tragen den Druckzustand; Nachtrag einer Adresse an einem schon gedruckten Liefer-Bon zeigt den Pflicht-Hinweis und protokolliert `order.reprint_decision` (ADR 0022) — Scheiben A und B
- [x] Modul importiert nur `core`, `schemas`, `db`; `pnpm check` grün; Adapter-Test mit Test-Drucker; Zwei-Tenant-Test je Route und Abfrage — je Scheibe in der CI
- [ ] Am echten Star TSP143IV: Testfälle aus S9 mit dem heutigen Code bestanden, Vorführung von Sirat bestätigt — Scheiben A und B liefen nie am echten Drucker

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | nächste Scheibe schärfen |
| 2 | `tdd-guide` | rote Tests zuerst, je Scheibe |
| 3 | `code-reviewer` | Prüfung ohne Vorwissen, je Scheibe |
| 4 | `database-reviewer`, `tenant-isolation-guard` | Abfragen, RLS |
| 5 | `silent-failure-hunter` | verlorene Aufträge, Notdruck, Ausfälle des Verteilers |
| 6 | `react-reviewer`, `a11y-architect` | Oberfläche, falls die Scheibe eine hat |
| 7 | `doc-updater`, `code-erklaerer` | Skill, FA-06, Code-Übersicht |

## Schritte

| # | Scheibe | Stand |
|---|---|---|
| S1 | Ereignis-Verteiler | fertig — [AP-116](AP-116-ereignis-weg-module.md), dazu [AP-150](AP-150-ereignis-weg-fehler-auffindbar.md) |
| S2 | Warteschlange und Drucker als Gerät | fertig — [AP-125](AP-125-druckauftraege-drucker.md) |
| S3 | Bon-Layout und StarPRNT-Befehle | fertig — [AP-124](AP-124-restaurant-stammdaten.md), [AP-126](AP-126-bon-layout.md), [AP-127](AP-127-bon-druckbefehle.md) |
| S4 | Auslöser nach Quittierung oder Handanlage | gebaut — Handanlage [AP-128](AP-128-druck-ausloeser.md), nach Quittierung einer KI-Bestellung [AP-210](AP-210-voice-angebot-anlegen.md) |
| S5 | Notdruck nach 2 Minuten | fertig — [AP-229](AP-229-notdruck.md), vorgeführt 2026-12-16 |
| S6 | Abfrage-Route, `PrintProvider`, Test-Drucker | fertig — [AP-129](AP-129-cloudprnt-route.md) |
| S7 | Warnung „Bon nicht gedruckt“, Druckzustand in den Lese-Schemas | fertig — Scheibe A (#279), vorgeführt 2026-12-02 |
| S8 | Pflicht-Hinweis beim Adress-Nachtrag, Sperre in `recordReprintDecision` | fertig — Scheibe B (#283, #286, #288), vorgeführt 2026-12-05 |
| S9 | Am echten Star TSP143IV | offen — Lieferung zwei Bons, Abholung einen, Papier leer, Nachdruck, „GEÄNDERT“-Bon, offline; am besten zusammen mit AP-159 im Restaurant |

**Vorschlag nächste Scheibe:** „KI-Bestellung druckt“ = S4-Rest und S5 zusammen. Pflicht, bevor das KI-Telefon ([AP-192](AP-192-anrufmanager-ki.md)) live geht, nicht vor dem ersten Bon am Tablet.

**Weitere Reste (je eigenes kleines Stück, keine Eile):**
- F5: Nach der Warnung druckt ein wartender Bon heute weiter von selbst (bewusste Abweichung, Sirat 2026-12-02); „nur per Tipp“ ist nicht gebaut.
- „Bestellung stornieren“ im Pflicht-Hinweis gibt es nur in der Übersicht, nicht in „Heute“ und „Ändern“.
- Aufräumen: doppelte Logik um den Hinweis zusammenführen; `ReprintNoticeDialog.tsx`, `AmendPage.tsx`, `OrdersView.tsx` aufteilen; Bestandsgrenze für Altaufträge vor Migration 0052.
- „Aktualisierung klemmt“ in der lokalen Wegwerf-Umgebung (Vorführung 2026-12-05), Ursache ungeprüft.
- Veraltete Verweise: ADR 0039 nennt „Küchen- und Fahrerbon“ statt „Station / Fahrer-Kunde“; ADR 0010 und FA-06 verweisen für den Druck beim Quittieren noch auf AP-002.
- Baustein „Listen-Markierung mit Symbol“ im Design-System Fokus; bis dahin `.warn-note` (Sirat 2026-12-05).

Die Widersprüche aus der Planung vom 2026-11-04 sind bis auf den Verlauf mit Namen (AP-086 S6) und die veralteten Verweise oben erledigt; Ursprungsfassung in Git.

## Arbeitszyklus

Scheiben A und B haben alle sechs Phasen durchlaufen (vorgeführt 2026-12-02 bzw. 2026-12-05, am echten Drucker und Pilot-Tablet ungeprüft). Der Nachzug zu den Fragen 13–20 (#288) ist geprüft und gemergt, eine Vorführung ist nicht vermerkt. Die Zeilen unten gelten für die nächste Scheibe.

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

**Offen:**
- Code-Ansage und Planfreigabe für die nächste Scheibe („KI-Bestellung druckt“).
- Zeit am echten Drucker für S9, am besten mit AP-159 im Restaurant. Vorher den heutigen Stand auf app.flovu.de ausliefern: laut AP-159 lief die Produktion zuletzt auf dem Stand vom 2026-11-21, Scheiben A und B kamen danach (Auslieferung seither ungeprüft).
- „Fahrer unterwegs: nur ‚anders informiert‘“ als Folgepaket? Braucht einen neuen Zustand oder ein neues Ereignis (`architect`, ADR); unbeantwortet.
- F6: Reicht die Anzeige beim nächsten Abruf der App (alle 30 s), solange es die Live-Meldung (AP-067) nicht gibt?
- Aus Scheibe A: Bündelung der Meldungen über mehrere Restaurants (ADR 0060), Entwarnung „Drucker läuft wieder“, „unbekannt“ auch ohne Netz.

**Entschieden (gebaut, Wortlaut in Git):**
- **F1** Dasselbe Exemplar beliebig oft nachdrucken, Doppeltipp zählt einmal. **F2** Gerät da und geprüft. **F3** Verteiler mit ADR, Drucken ohne Freischalt-Prüfung. **F4** Bon-Inhalt nach [Bon-Muster](../konzept/oberflaechen/bon/bon-muster.md) und [Bon-Inhalte](../konzept/oberflaechen/bon/bon-inhalte.md), Text mit StarPRNT-Befehlen. **F5** siehe Reste. **F6** Warnung nach 30 Sekunden. **F7** „Noch einmal drucken“ ohne „NACHDRUCK“. **F8** Nachdruck-Bon trägt „NACHDRUCK“; Name im Verlauf offen (AP-086 S6). **F9** Mehrere Drucker im Datenmodell, der Pilot nutzt einen.
- Scheibe A und B: Schwellen 30 s / 60 s / 2 min, Meldung an Sirat nur bei wartendem Bon, geänderter Bon wird angeboten statt gedruckt, Pflicht-Hinweis mit drei Wahlen, Fragen 13–20 (Sirat 2026-12-02 bis 2026-12-05; PR 279, 283, 287, 288).
- **Bewusste Abweichungen vom Prototyp (2026-12-04):** Fokus beim Öffnen auf der Frage statt auf „Drucken“; Adresse nur neu statt „alt → neu“; Kasten in der Mitte statt Blatt von unten.
- **Geräte-Prüfliste (2026-12-04):** Auf dem Pilot-Tablet laufen weder Vorleser noch Kontrastmodus. Von Hand prüfen: Zurück-Geste (zweimal schnell zurück bei stehendem Pflicht-Hinweis: Dialog und Blatt bleiben) und Fingerbedienung.

## Ergebnis

Gebaut und gemergt: S1–S3, S4 für die Handanlage, S6, S7 (Scheibe A, #279) und S8 (Scheibe B, #283, #286, #288). Bei Scheibe A wurden Bestandstests an geänderte Anforderungen angepasst; Liste und Gründe in der Fassung dieses AP vom 2026-12-05 in Git. Offen: S4 für KI-Bestellungen, S5, S9 und die Reste oben.
