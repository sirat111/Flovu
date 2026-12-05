# AP-087 · Druck-Modul: Bon über Star CloudPRNT (packages/modules/printing)

- **Status:** in Arbeit
- **Angelegt:** 2026-11-04 · **Zuletzt geändert:** 2026-12-05
- **Herkunft:** Vorschlag Jarvis, Plan `planner` (Anlass: Auftrag Sirat zu [AP-086](AP-086-nachdruck-heute.md))
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-11 (S1, AP-116) und 2026-11-12 (Kette S2–S6, ohne Ansage je Paket)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.94 — Notwendigkeit: ohne Modul kein Durchstich bis zum Bon, und AP-086 (2.95) hängt daran
- **Epic:** eigenes Epic, belegt keinen WIP-Platz; die Scheiben werden bei Freigabe eigene APs. Nicht Teil von AP-060, das den Druck ausschließt.
- **In Arbeit seit:** 2026-11-11 · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich zu jeder Bestellung automatisch den richtigen Bon aus dem Drucker bekommen und sofort sehen, wenn das nicht geklappt hat, damit keine Bestellung ohne Bon verschwindet.

Danach druckt fluvo: Bestellungen werden zu Druckaufträgen in einer Warteschlange, der Star TSP143IV holt sie per CloudPRNT ab und bestätigt sie. Erst diese Bestätigung zählt als gedruckt. Der Nachdruck-Knopf (AP-086) setzt darauf auf.

**Vorführung:** Eine Lieferung von Hand anlegen, zwei Bons „Station“ und „Fahrer/Kunde“ kommen aus dem echten Drucker. Papier herausnehmen, die Annahme sieht „Bon nicht gedruckt: Papier leer“.

Der Star TSP143IV ist da und am 2026-11-05 geprüft (AP-002).

## Einordnung

- **Berührt:** Regel 2 und 7 (erster Weg, auf dem ein Modul Kern-Ereignisse erhält: `architect` und ADR nötig), Regel 6, 8, 10 · [STACK] [ADR 0039](../decisions/0039-druckweg-star-tsp143iv-cloudprnt.md) · [ADR 0008](../decisions/0008-fahrer-teil-spaeter-zwei-bons.md) (zwei Exemplare, kein QR, keine Zahlart) · [ADR 0009](../decisions/0009-storno-ohne-bon-annahmestopp-statt-bestellschluss.md) (kein Storno-Bon) · [ADR 0010](../decisions/0010-bon-nach-quittierung-hier-essen-raus-nie-abgeholt.md) (Bon nach Quittierung) · [ADR 0013](../decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md) (Internetausfall: Papier) · [ADR 0022](../decisions/0022-bestellung-aendern-fassungen-spaltengrant.md) (Pflicht-Hinweis, auch beim Nachtrag der Adresse) · [FA-06](../konzept/anwendungsfaelle/FA-06-bon-druck.md) · Datenwörterbuch [`print_jobs`](../konzept/vertraege/datenwoerterbuch.md) · [OFFEN] Q8, Q10
- **Business Brain:** —
- **Skills:** `fluvo-printing`, `new-module`, `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-compliance`. Star-Protokoll in der aktuellen Star-Dokumentation nachschlagen, nicht aus dem Gedächtnis; das ist für diesen Plan noch nicht geschehen.
- **Nicht Teil dieses Pakets:**
  - **[AP-002](AP-002-drucker-test.md):** bleibt der Gerätetest ohne Modulbau. Er liefert die Protokoll-Fakten und die Antwort auf Q8. Scheibe S9 hängt daran. Vorschlag: AP-002 klärt zusätzlich, wie sich der Drucker ausweist.
  - **[AP-086](AP-086-nachdruck-heute.md):** Knopf, Route, Ereignis, Verlauf und Exemplar-Wahl bleiben dort. AP-087 liefert die Warteschlange, die mehrere Nachdrucke erlaubt, das Layout und den Auftragsstand.
  - **[AP-073](AP-073-zeitwahl-quittieren.md):** baut die Zeitwahl. Der Bon druckt die Zeit, wenn sie vorhanden ist, sonst ohne; beide Reihenfolgen sind möglich. FA-06-T16 bis T18 ruhen bis dahin.
  - **FA-11, Änderungs-Paket:** Angebot „Geänderten Bon drucken“ und der Pflicht-Hinweis bei geändertem Betrag. AP-087 liefert nur Bon-Art `changed` und Layout.
  - **Q8:** lokaler Druck ohne Internet bleibt in AP-002. AP-087 baut Ende B (ADR 0013), kein WebPRNT.
  - TSE-Block (Andockstelle ja, Inhalt nein), Fahrer-QR, Küchen-Bons je Station.

## Abnahmekriterien

- [ ] Lieferung von Hand ergibt je einen Auftrag `station` und `fahrer_kunde`; Abholung und Mitnehmen je einen `single`
- [ ] KI-Bestellung: vor der Quittierung kein Auftrag, danach genau die vorgesehenen; doppelte Quittierung und erneute Ereigniszustellung erzeugen keinen weiteren
- [ ] Nach 2 Minuten (Uhr hereingereicht) Notdruck mit Hinweis und eigenem Ereignis; spätes Quittieren erzeugt keinen zweiten Bon
- [ ] Storno erzeugt keinen Auftrag; Bon ohne QR und ohne Zahlart, mit Rufnummer, Notiz und Fahrer-Hinweis; eine Lieferung ohne Straße trägt „ADRESSE NACHTRAGEN“ (ADR 0022)
- [ ] Ein Nachdruck-Bon trägt „NACHDRUCK“ (Sirat 2026-11-04)
- [ ] Gedruckt zählt erst nach der Bestätigung des Druckers; Unbestätigtes führt nach Frist zur sichtbaren Warnung mit Grund
- [ ] Derselbe Exemplar-Nachdruck ist mehrfach möglich; ein Doppeltipp erzeugt trotzdem keinen zweiten Auftrag
- [ ] Drucker A erhält nie einen Auftrag von Tenant B; ein widerrufenes Token bekommt nichts; ein Drucker-Token kann sich nicht anmelden
- [ ] Token nur als Hash, nie in URL oder Log; keine Personendaten in `print_jobs`, Ereignissen und Logs
- [ ] `recordReprintDecision` sperrt die Bestellzeile (`for update`), bevor es das Ereignis anhängt. Heute liest `packages/core/src/record-reprint-decision.ts` ohne Sperre; sobald eine Route daran hängt, droht ein Deadlock (40P01, HTTP 500) mit `completeDeliveryAddress`, `amendOrder`, `advanceOrder`, `cancelOrder` und `acknowledgeOrder`. Mit Test (Befund Datenbank-Prüfung AP-078, nur gelesen, nicht nachgestellt)
- [ ] Lese-Schemas tragen den Druckzustand; Nachtrag einer Adresse an einem schon gedruckten Liefer-Bon zeigt den Pflicht-Hinweis und protokolliert `order.reprint_decision` (ADR 0022)
- [ ] Modul importiert nur `core`, `schemas`, `db`; `pnpm check` grün; Adapter-Test mit Test-Drucker; Zwei-Tenant-Test je Route und Abfrage
- [ ] Am echten Star TSP143IV: Testfälle aus S9 bestanden, Vorführung von Sirat bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Weg der Ereignisse zum Modul samt ADR, Eindeutigkeit der Aufträge |
| 2 | `planner` | Scheiben nach Freigabe je PR schärfen |
| 3 | `tdd-guide` | rote Tests zuerst, je Scheibe |
| 4 | `code-reviewer` | Prüfung ohne Vorwissen, je Scheibe |
| 5 | `database-reviewer`, `type-design-analyzer` | Migration, Indizes, Abfrage-Last; Schemas |
| 6 | `tenant-isolation-guard` | RLS, Token-Lookup, Verteiler über Tenants |
| 7 | `security-reviewer` | Drucker-Token und offene Abfrage-Route |
| 8 | `compliance-guard` | Personendaten auf dem Bon und in Logs, Stations-Exemplar (Q10) |
| 9 | `silent-failure-hunter` | verlorene Aufträge, unbestätigter Druck, Ausfälle des Verteilers |
| 10 | `react-reviewer`, `a11y-architect` | Warnung in der Annahme (S7, S8) |
| 11 | `doc-updater`, `code-erklaerer` | Skill, Datenwörterbuch, FA-06 nachziehen; Code-Übersicht für Sirat |

## Schritte

Vorschlag für Scheiben von PR-Größe. S1 bis S8 gehen ohne Gerät, S9 nur mit Gerät.

| # | Scheibe | Story | Vorführung | Hängt an |
|---|---|---|---|---|
| S1 | Ereignis-Verteiler (`core`, `db`, `schemas`, `apps/api`) | Als Modul will ich Kern-Ereignisse zuverlässig erhalten, damit Regel 2 hält | Testmodul reagiert auf ein Ereignis, nach Neustart keine Doppelwirkung | F3 |
| S2 | Warteschlange und Drucker als Gerät | Als Inhaber will ich einen Drucker meinem Restaurant zuordnen, damit Aufträge ein Ziel haben | Drucker registrieren, Token einmal sichtbar, Anmeldung damit scheitert | S1, F1 |
| S3 | Bon-Layout `renderReceipt` als reine Funktion | Als Küche will ich alle Daten klar auf dem Bon, damit nichts nachgefragt wird | Vorschau als Text aller Bon-Arten | F4 |
| S4 | Auslöser nach Quittierung oder Handanlage | Als Annahme will ich genau die vorgesehenen Exemplare in der Warteschlange | `pnpm demo` zeigt die Aufträge | S1, S2 |
| S5 | Notdruck nach 2 Minuten | Als Restaurant will ich, dass keine KI-Bestellung ohne Bon liegen bleibt | Demo mit hereingereichter Uhr | S4 |
| S6 | Abfrage-Route, `PrintProvider`, Test-Drucker | Als Drucker will ich nur Aufträge meines Restaurants holen und bestätigen | Simulator holt den Bon, schreibt ihn in eine Datei, Status `printed` | S2, S3 |
| S7 | Warnung „Bon nicht gedruckt“, Druckzustand in den Lese-Schemas | Als Annahme will ich Störung und Grund sehen, damit kein Bon lautlos fehlt | Simulator meldet Papier leer, Warnung erscheint | S6, F6 |
| S8 | Pflicht-Hinweis beim Adress-Nachtrag, Sperre in `recordReprintDecision` | Als Annahme will ich beim Nachtrag gefragt werden, ob der Fahrer-Bon neu muss, damit der Fahrer die Adresse hat | Adresse an gedrucktem Bon nachtragen, Hinweis erscheint, Wahl steht im Protokoll | S7 |
| S9 | Am echten Star TSP143IV | Als Annahme will ich den echten Bon in der Hand | Lieferung ergibt zwei Bons, Abholung einen; Umlaute, €, Autocutter, 80 mm, Papier leer, offline | AP-002 |

Risiken: S1 ist die größte Scheibe, wohl zwei PRs; den Weg gibt es heute nicht. S5 braucht einen Zeitgeber im Server, den es noch nicht gibt. S6 bildet Annahmen über das Star-Protokoll ab, die erst S9 bestätigt; bei frühem Start droht dort Nacharbeit.

## Widersprüche und Lücken in den Quellen

Geprüft am Stand dieses Zweigs, mit Fundstelle. Wird beim Start abgearbeitet, Skill und Datenwörterbuch zieht `doc-updater` nach.

1. **Eindeutigkeit der Aufträge.** Skill `fluvo-printing`: `unique (tenant_id, order_id, kind)`; die Spalte `kind` steht nicht im Datenwörterbuch, und die zwei Liefer-Exemplare würden kollidieren. Datenwörterbuch: `unique (tenant_id, order_id, copy_label, bon_type)` trägt den Erstdruck, **verbietet aber den zweiten Nachdruck desselben Exemplars** (gegen FA-06 4d) und einen geänderten Bon nach der zweiten Änderung. Siehe F1.
2. **Bon-Inhalt.** Skill: Zahlart, QR, Kanal, Telefon nur bei Bedarf. FA-06 und ADR 0008: keine Zahlart, kein QR, Rufnummer immer. FA-06 und ADR gelten, der Skill ist veraltet. Das Briefing („Bon mit QR“ bei `order.created`) ist durch ADR 0008 und 0010 abgelöst; AP-002 prüft noch QR.
3. **Auslöser.** Skill: `order.created`, ggf. `order.cancelled`. ADR 0010 und 0009: nach Quittierung, kein Storno-Bon. Die ADRs gelten.
4. **Drucker als Gerät.** Die Datenbank kennt `printer` (`packages/db/src/schema/devices.ts`), `DeviceKindSchema` bewusst nicht (`packages/schemas/src/device.ts`, nur Anmelde-Geräte). Der Drucker braucht eigenen Anlegeweg und Lookup. Es fehlen Papierbreite und eine Regel, was ohne Drucker gilt; `device_id` ist in `print_jobs` Pflicht.
5. **Wie sich der Drucker ausweist.** ADR 0039 nennt nur „Geräte-Token“, nirgends steht, wie es übertragen wird. Ein Token in der URL verstieße gegen `.claude/rules/security.md`. Kann das Gerät nichts anderes: ADR nötig.
6. **Der Weg der Ereignisse existiert nicht.** `event_dispatch` hat Tabelle und RLS, aber kein Produktionscode schreibt hinein. Es fehlen Verteiler, Modul-Kontext, Entitlement-Prüfung und jeder Zeitgeber (Skill `new-module`). Das Lesen über Tenants hinweg braucht einen Weg ohne `BYPASSRLS`.
7. **`print_jobs` unvollständig.** `unacked_print` mischt Druckzustand und Merkmal, gegen den Nachtrag in ADR 0010; `triggered_by = timeout` reicht. Für „abgeholt, nicht bestätigt“ fehlt ein Feld. Ein erneutes Angebot kann doppelt drucken, wenn nur die Bestätigung verloren ging.
8. **Ereignisnamen.** `order.printed_unacknowledged` und ein Nachdruck-Ereignis fehlen. FA-06 nennt vorläufig `print.*`, einen Bestellbezug tragen laut `order-event.ts` aber nur `order.*`. Module schreiben nicht in `order_events`, es braucht also Kern-Befehle.
9. **Pflicht-Hinweis.** FA-06 4e nennt nur den Betrag; FA-11 und ADR 0022 auch die Adresse. `recordReprintDecision` kennt nur Summen, sein Ereignis trägt keinen Adressfall.
10. **Verlauf.** Prototyp und AP-086 zeigen den Nachdruck im Verlauf mit Namen. `packages/schemas/src/http/history-reads.ts` schließt `order.reprint_decision` als „Druckfrage“ aus, und die Einträge tragen nur die Art des Akteurs.
11. **Veraltete Verweise.** ADR 0039 nennt „Küchen- und Fahrerbon“ gegen „Station / Fahrer-Kunde“. ADR 0010, FA-06, AP-060 und AP-073 verweisen für den Druck auf AP-002, das den Modulbau ausschließt. Das Testprotokoll empfiehlt noch ein anderes Modell.

## Arbeitszyklus

Scheibe A (Drucker-Störung sichtbar), danach Scheibe B im eigenen Durchgang.

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-02 (beide Scheiben, fünf Vorschläge pauschal)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot (Scheibe A): Server 55 Unit und 76 DB, App 75 web-staff und 19 Unit; Grund jeweils fehlendes Verhalten
- [x] 3 · Bauen — Tests grün (Scheibe A: Unit 9302, web-staff 4227, gezielte DB-Dateien 641), keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `react-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter` (ohne Vorwissen), Blocker: keine — erste Runde 2026-12-02 mit acht Prüfern: keine formalen Blocker, aber Pflicht-Nachbesserungen (abgelehnter Bon ungemeldet, veralteter Gerätezustand, Ursache je Bon, „Druckzustand unbekannt“, Fokus und Ansagen); zurück nach 2/3. Zweite Runde mit fünf Prüfern: keine Blocker; hoch: Fehlalarm „unbekannt“ nach „Neue Bestellung“, Ansage bei offenem Blatt stumm, Bons stornierter oder abgeschlossener Bestellungen bleiben stehen; wieder zurück nach 2/3. Dritte Runde (gezielt, dazu `a11y-architect`): keine Blocker, keine hohen Befunde; mittlere Punkte (Entwarnung, Ansagen zu drängend, „N weitere“ ohne Bezugswort, alter Ansagetext bleibt stehen) warten auf Sirats Antworten
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-02 (Unit und web-staff 13 640, DB 5 233); keine Geheimnisse im Diff; `pnpm audit --prod`: eine mittlere Meldung in `glob` über `@fastify/static`, nicht durch diese Scheibe; Abgleich mit dem Prototyp (Übersicht, Blatt, „Heute“, hell und dunkel) im Browser mit Wegwerf-Datenbank
- [x] 6 · Vorführen und Sichern — Scheibe A: Sirat hat die Vorführung bestätigt am 2026-12-02 („Ja, bestätigt“; Browser mit Wegwerf-Datenbank und stummem Drucker); am echten Drucker, mit echtem Vorleser und echtem Tablet ungeprüft. Offen an Sirat: Bündelung der Meldungen über mehrere Restaurants (ADR 0060), Entwarnung „Drucker läuft wieder“, Vorleser im Piloten, „unbekannt“ auch ohne Netz
- [x] Scheibe B (Bon passt zum Stand) — eigener Durchgang; PR #283 gemergt am 2026-12-05. Sirat hat die Vorführung bestätigt am 2026-12-05 („Ja, bestätigt“; Browser mit Wegwerf-Datenbank, CloudPRNT-Abholen per Skript nachgespielt: Pflicht-Hinweis bei Betrag und Adresse, „GEÄNDERT“-Bon mit NEU und „vorher“, Hinweis nach Neuladen samt Listen-Markierung, Storno nach dem Druck mit Küchen-Hinweis, Storno vor dem Druck zieht den Bon zurück); am echten Drucker und Pilot-Tablet ungeprüft

## Braucht von Sirat

Angefragt 2026-11-04, beantwortet 2026-11-11 (Sirat, Gespräch mit Jarvis), außer F4.

- **F1 · Mehrfach-Nachdruck — entschieden:** Dasselbe Exemplar darf beliebig oft nachgedruckt werden. Jeder bewusste Tipp ist ein eigener Nachdruck (Bon „NACHDRUCK“, Eintrag im Verlauf); ein Doppeltipp zählt einmal (Idempotenz-Schlüssel), je Exemplar höchstens ein offener Auftrag. Erstdruck eindeutig je Exemplar, geänderter Bon je Fassung. `architect` schreibt die Eindeutigkeit fest.
- **F2 · Start vor der Lieferung — erledigt:** Das Gerät ist da und am 2026-11-05 geprüft (AP-002); S9 hat seine Grundlage.
- **F3 · Ereignis-Weg — entschieden:** `architect` plant den Verteiler samt ADR. Drucken gehört zur Grundausstattung, im Piloten keine Freischalt-Prüfung je Restaurant.
- **F4 · Bon-Inhalt — entschieden (Sirat 2026-11-11):** Aufbau und Größen am Drucker erprobt ([Bon-Muster](../konzept/oberflaechen/bon/bon-muster.md)), alle Inhalte, Grenzfälle und die Entscheidungen E1–E10 in [Bon-Inhalte](../konzept/oberflaechen/bon/bon-inhalte.md); Name steht drauf. Gedruckt wird als Text mit StarPRNT-Befehlen, nicht als Bild. Neu nötig: Adresse und Telefon des Restaurants als Stammdaten (E10, eigene kleine Scheibe vor S3), KI-Zeit `quoted_minutes` mit der KI-Anbindung (E1).
- **F5 · Nach Netz-Rückkehr — entschieden:** Ein wartender Auftrag druckt von selbst nach, solange die Annahme noch keine Warnung „Bon nicht gedruckt“ gesehen hat. Nach der Warnung druckt er nur noch per Tipp, damit eine Bestellung mit Handzettel nicht doppelt in die Küche kommt. _Lesart Jarvis, zu bestätigen:_ ein Storno zieht einen noch offenen Auftrag zurück (kein Storno-Bon, ADR 0009).
- **F6 · Warnung — entschieden:** nach **30 Sekunden** ohne Bestätigung des Druckers (gemessen normal 3–6 s, Abfrage alle 5 s). _Offen:_ ob die Anzeige beim nächsten Abruf der App als „Push“ (FA-06 4a) reicht, solange es die Live-Meldung (AP-067) nicht gibt.
- **F7 · Fehlgeschlagener Erstdruck — entschieden:** „Noch einmal drucken“ ist ein neuer Versuch desselben Auftrags, der Bon trägt **kein** „NACHDRUCK“; der Verlauf nennt „erneut versucht“ mit Person und Zeit.
- **F8 · Nachdruck auf dem Bon und im Verlauf:** Entschieden (Sirat 2026-11-04): Der Bon trägt „NACHDRUCK“, damit die Küche nicht doppelt kocht; FA-06 regelt das bisher nur für „GEÄNDERT“ und muss nachgezogen werden. Der von Sirat bestätigte Prototyp zeigt im Verlauf den Namen der Person. Wie der Name in den Lese-Weg kommt, bleibt offen (Punkt 10 oben).
- **F9 · Mehrere Drucker — entschieden:** Datenmodell für mehrere Drucker je Restaurant, der Pilot nutzt einen.
- **Ansage** für den Bau, je Scheibe.

**Audit 2026-12-02 (AP-198), Ansage Sirat 2026-12-02:** Zwei Scheiben werden gebaut, Code angesagt, ein Storno zieht wartende Bons zurück. Jede Scheibe eigener Zweig und Pull Request.

- **Scheibe A · Drucker-Störung sichtbar** (S7, AP-086 S5; Befunde E5-01, E2-10): Server merkt sich letzte Abfrage und Zustand des Druckers (neue Migration), Druck-Zustand je Restaurant und je Bestellung als Abfrage und Route, Hinweis oben in Übersicht und „Heute“ (App fragt alle 30 s), Meldung über den Meldeweg (ADR 0060) durch einen Wächter-Takt; die festen Druck-Texte richten sich nach dem Zustand.
- **Scheibe B · Bon passt zum Stand** (Befunde E1-01, E1-02): Storno zieht wartende Bons zurück (`withdrawn`), Abholen prüft den Bestellstatus erneut; geänderter Bon „GEÄNDERT“ mit „NEU“/„ENTFÄLLT“, bei Lieferung zwei Exemplare; die Bestätigung nach dem Ändern sagt, was aus dem Drucker kommt.

**Von Sirat pauschal freigegeben am 2026-12-02, Vorschlag von Jarvis** (in der Bau-Sitzung bestätigt: „Ja, so bauen“) — bei der Vorführung noch einmal zeigen:

1. **Schwellen:** wartender Bon ist nach 30 s eine Störung (F6); „Drucker meldet sich nicht“ nach 60 s ohne Abfrage; Meldung an Sirat nach 2 min. Anzeige damit nach höchstens rund 90 s (Zielwert 5 min).
2. **Meldung an Sirat** nur, wenn wirklich ein Bon wartet; ein ausgeschalteter Drucker ohne Auftrag zeigt nur das Tablet, damit nachts kein Alarm kommt.
3. **Nach der Warnung** druckt ein wartender Bon in Scheibe A weiter von selbst, sobald der Drucker wieder läuft, und der Hinweis sagt das deutlich. Abweichung von F5 („nach der Warnung nur per Tipp“); die Regel F5 wird ein eigenes Stück danach.
4. **Geänderter Bon** wird angeboten, nicht von selbst gedruckt (FA-11, Prototyp): „Geänderten Bon drucken“ oder „Zettel von Hand ergänzen“. Ist der erste Bon noch nicht gedruckt, kommt er ohnehin mit dem neuen Stand.
5. **Storno, Bon schon abgeholt oder gedruckt:** nicht zurückholbar; die Storno-Bestätigung sagt „Bon ist schon gedruckt, bitte der Küche Bescheid sagen“. Holt der Drucker einen stornierten Bon nach Stromausfall erneut, bekommt er ihn nicht mehr. Kein Storno-Bon (ADR 0009).

**Plan Scheibe A (`planner`, 2026-12-02):** Migration 0051 (Zustand des Druckers an `devices`), Adapter liest den Status der Abfrage, Abfrage schreibt höchstens alle 10 s, zwei Lese-Routen (`/api/printing/status`, `/api/orders/:id/print-copies`), Wächter-Takt alle 30 s über denselben Restaurant-Scan wie die Löschfrist, Hinweis in Übersicht und „Heute“, feste Texte nach Zustand. Anzeige im ungünstigsten Fall nach rund 100 s. Von Jarvis im Rahmen der Freigabe festgelegt, bei der Vorführung zeigen: Hinweis sagt „druckt dann von selbst“ statt „noch einmal drucken“ (Prototyp); ohne Drucker kein Hinweis oben; in `AmendPage` entfällt in A nur die falsche Behauptung, der Rest kommt mit B; der Hinweis steht nur in Übersicht und „Heute“, nicht auf „Neue Bestellung“.

**Plan Scheibe B (`planner`, 2026-12-04):** B1 Storno zieht wartende Bons zurück, Abholen prüft Bestellstatus und Bestellart erneut (keine Migration, `withdrawn` gibt es); B2 Storno-Bestätigung nennt „zurückgezogen“ / „schon draußen“ / „kein Bon“; B3 Migration 0052 `print_jobs.rendered_revision` (welche Fassung wirklich gedruckt ist) und Lesen früherer Fassungen im Kern; B4 Bon-Layout „GEÄNDERT“ mit „NEU“/„ENTFÄLLT“ als reine Funktion; B5 Abholen druckt den geänderten Bon, Erstbon nach Wechsel der Bestellart mit den richtigen Exemplaren; B6 neues Ereignis `order.changed_bon_requested`, Befehl und Route „Geänderten Bon drucken“; B7 Bestätigung nach dem Ändern sagt, was aus dem Drucker kommt. B8 Pflicht-Hinweis (FA-11, ADR 0022) bei Lieferung mit gedrucktem Bon und geändertem Betrag oder Adresse — von Sirat freigegeben am 2026-12-04 als Ende von Scheibe B. Annahmen bei der Vorführung zeigen: „abgeholt, nicht bestätigt“ zählt beim Storno als schon gedruckt; geänderte Menge = alte Zeile ENTFÄLLT + neue Zeile NEU; wartender Erstbon wird nicht ersetzt, er druckt ohnehin die neue Fassung.

**Entscheidung Sirat 2026-12-04 (Pflicht-Hinweis ohne Verbindung):** Bleibt die Antwort auf eine Wahl unklar oder fehlt die Verbindung, bietet der Dialog den Ausweg „Keine Verbindung, Fahrer bitte selbst informieren“. Der Server hält den Hinweis offen, er erscheint beim nächsten Öffnen der Bestellung wieder.

**Entscheidungen Sirat 2026-12-04 (Pflicht-Hinweis, geänderter Bon):** Nach „Fahrer anders informiert“ misst der Hinweis am letzten Stand, den der Fahrer kennt, nicht am Papier (Betrag und Adresse); eine Rückänderung auf den Papier-Stand löst also erneut einen Hinweis aus. „Geänderten Bon drucken“ gibt es nur, solange die Bestellung offen ist; der normale Nachdruck bleibt unberührt. **Ebenfalls 2026-12-04:** Ein offener Pflicht-Hinweis ist schon in der Bestellliste sichtbar (Warnzeichen aus dem Design-System, z. B. „Fahrer-Bon prüfen“, nicht nur Farbe); ein Tipp öffnet das Detail mit dem Hinweis.

**Entscheidungen Sirat 2026-12-04 (Runde 5):** Ist der Fahrer-Bon gescheitert, gibt es nach einer Betragsänderung keinen Pflicht-Hinweis (wie gebaut). Bei reiner Adressänderung druckt „Drucken“ nur den Fahrer-Bon, nicht den Küchen-Bon. Der Text nach „Drucken“ lautet „Geänderter Bon ist angefordert …“ statt „wird gedruckt“. Wird eine Abholung nach dem Druck zur Lieferung, kommt der Pflicht-Hinweis auch ohne Betrags- oder Adressänderung. Offener Rest: Baustein „Listen-Markierung mit Symbol“ im Design-System Fokus nachziehen; bis dahin `.warn-note` mit Warnzeichen als Zwischenlösung, Sirat entscheidet bei der Vorführung. **Ebenfalls 2026-12-04:** Beim Öffnen des Pflicht-Hinweises liegt der Fokus auf der Frage, nicht auf „Drucken“ (bewusste Abweichung vom Prototyp: ein versehentliches Enter soll nicht drucken). Ist der Fahrer schon unterwegs, bietet der Hinweis kein „Drucken“ mehr, nur „Fahrer anders informiert“, mit dem Zusatz „Fahrer ist unterwegs, bitte anrufen“. **Ebenfalls 2026-12-04:** Der Pflicht-Hinweis bietet als dritte Wahl „Bestellung stornieren“; sie nutzt den bestehenden Storno-Weg des Kerns (Grund, Protokoll, Rückzug wartender Bons). Die Adresse erscheint im Hinweis nur neu, nicht „alt → neu“. Der Hinweis ist ein Kasten in der Mitte, kein Blatt von unten. Die Markierung heißt „Fahrer-Bon prüfen“. Ist die Bestellung beim Neulesen nicht mehr da, heißt es „Bestellung nicht mehr gefunden.“ statt „Für diese Bestellung ist schon entschieden.“ (von der steuernden Sitzung als Textberichtigung freigegeben).

**Bewusste Abweichungen vom Prototyp (Sirat 2026-12-04):** Fokus beim Öffnen auf der Frage statt auf „Drucken“; Adresse nur neu statt „alt → neu“; Kasten in der Mitte statt Blatt von unten.

**Geräte-Prüfliste (Sirat 2026-12-04):** Auf dem Pilot-Tablet laufen weder Vorleser noch Kontrastmodus. Die Handprüfung am Gerät beschränkt sich deshalb auf die Zurück-Geste (zweimal schnell zurück bei stehendem Pflicht-Hinweis: Dialog und Blatt bleiben) und die Fingerbedienung. Ansagen und Fokus decken automatische Tests und Prüfer ab; WCAG 2.2 AA bleibt Bauvorgabe.

**Stand Scheibe B (2026-12-04):** Gebaut und geprüft (`pnpm check:throwaway` grün, unabhängige Prüfungen ohne Blocker). Offene Reste:
- „Fahrer unterwegs: nur ‚anders informiert‘“ ist nicht gebaut: Der Pilot-Ablauf (ADR 0015) kennt keinen solchen Zustand; dafür braucht es einen neuen Zustand oder ein neues Ereignis (architect, ADR) – Vorschlag Folgepaket.
- „Bestellung stornieren“ im Pflicht-Hinweis gibt es nur in der Übersicht; „Heute“ und „Ändern“ haben keinen Storno-Weg.
- **Entscheidungen Sirat 2026-12-05 (Fragen 13–20):** Wechsel Abholung → Lieferung bei gleichem Betrag: nur Fahrer-Bon, wie gebaut. Freiwilliger Knopf „Geänderten Bon drucken“ bei reiner Adressänderung: nur Fahrer-Bon (Code). Bei geändertem Betrag nennt die Frage Küchen- und Fahrer-Bon (Code). Sperre bis 30 s bei abgeholtem Küchen-Bon und „unklar“ mit „Weiter“ ohne Verbindung: bleiben. Inzwischen storniert: „Bestellung ist storniert.“ (Code). Zurück-Geste nach unklarem „Fahrer anders informiert“: „Noch einmal ‚Fahrer anders informiert‘ tippen oder ‚Weiter‘.“; bei gebremster Wahl: „Bitte kurz warten oder Bestellung stornieren.“ (Code). Texte „Bestellart geändert“ und „Art: jetzt Lieferung“ endgültig. Listen-Markierung `.warn-note` darf bleiben, Baustein im Design-System später. „Fahrer unterwegs“ als Folgepaket: unbeantwortet.
- Ungeprüft: echter Drucker, Zurück-Geste und Fingerbedienung am Pilot-Tablet.
- Funde bei der Vorführung (2026-12-05): neue Adresse steht doppelt im Hinweis, wenn sie nach dem Öffnen nachgeladen wird (sichtbare Status-Region); „Summe X → X“ nach reiner Adressänderung (schon vor Scheibe B); „Aktualisierung klemmt“ in der lokalen Wegwerf-Umgebung, Ursache ungeprüft. Listen-Markierung `.warn-note` bei der Vorführung gezeigt, nicht ausdrücklich entschieden.
- Folgearbeit: doppelte Logik um den Hinweis zusammenführen; `ReprintNoticeDialog.tsx`, `AmendPage.tsx`, `OrdersView.tsx` aufteilen; Bestandsgrenze für Altaufträge vor Migration 0052 (zwei Uhren).

## Ergebnis

**Scheibe A, umgestellter Test (2026-12-02, bei der Vorführung nennen):** `apps/api/test/printing-cloudprnt-condition.db.test.ts`, Fall „records the condition, but logs neither the status code nor anything else from the body“. Vorher verbot er das Wort `statusCode` im Protokoll; nachher verbietet er statt dessen den Status-Text des Druckers (`23 86 00`) und den Feldnamen `clientAction`, weiter auch Fehlertext (roh und kodiert), MAC, `printerMAC` und Kontrollwert. Grund: Widerspruch zu `logger-no-pii.db.test.ts`, das `"statusCode":200` (HTTP-Status der Antwort) in jeder Anfragezeile verlangt. In Phase 4 an `silent-failure-hunter` und `compliance-guard`: Verbietet der Test weiter jede Angabe aus der Drucker-Meldung im Protokoll (Regel 8)?

**Scheibe A, zweiter umgestellter Test (2026-12-02):** `apps/web-staff/src/orders/OrdersView.printing.test.tsx`, Fall „nennt nur „Quittiert“, solange der Stand des Bons nicht geladen ist“: Erwartung `/quittiert$/` → `/Quittiert$/`. Grund: Schreibfehler im neuen Test, zwei bestehende Tests verlangen in derselben Stufe „Quittiert“. **Bestandstests mit geänderter Anforderung:** `OrderConfirmation.test.tsx` und `NewOrderPage.create.test.tsx` erwarten statt „Bon-Druck ist noch nicht eingerichtet“ ohne Druckzustand „Bestellung steht in der Übersicht.“.

**Scheibe A, Nachbesserung nach der ersten Prüfrunde (2026-12-02), geänderte Bestandstests:** `printing-cloudprnt.db.test.ts` „Body, der kein JSON ist“: 400 → 200 mit `jobReady`, Auftrag bleibt `queued` (kaputter Body darf den Drucker nicht aussperren; JSON erst nach der Anmeldung lesen). `printing-cloudprnt-logs.db.test.ts`: erwartete Status `[200, 400, …]` → `[200, 200, …]`, gleicher Grund. Der Log-Test oben ist verschärft (Stufe trace, JSON-Zeilen, kein `410`, Fälle kaputtes JSON und zu großer Body; Ausnahme: UUID-förmige Werte bei der Suche nach `410`) — in der zweiten Prüfrunde erneut an `silent-failure-hunter` und `compliance-guard`. App: Texte je Ursache neu („Strom und Netzkabel prüfen, der Bon druckt dann von selbst“ statt „Druckt von selbst …“), Bestätigung ohne „Drucker:“ am Satzanfang, „Ansehen“ mit eindeutigem Namen, Druckzustand als Prop aus der Hülle.
