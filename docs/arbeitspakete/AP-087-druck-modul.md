# AP-087 · Druck-Modul: Bon über Star CloudPRNT (packages/modules/printing)

- **Status:** in Arbeit
- **Angelegt:** 2026-11-04 · **Zuletzt geändert:** 2026-11-15
- **Herkunft:** Vorschlag Jarvis, Plan `planner` (Anlass: Auftrag Sirat zu [AP-086](AP-086-nachdruck-heute.md))
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-11 (S1, AP-116) und 2026-11-12 (Kette S2–S6, ohne Ansage je Paket)
- **Phase:** —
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

## Ergebnis

—
