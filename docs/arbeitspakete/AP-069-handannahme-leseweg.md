# AP-069 · Leseweg Bestellung von Hand: Karte, Suche, Straßen, Orte, Vorschau

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-26 · **Zuletzt geändert:** 2026-10-27
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-19 (Epic AP-060, je Scheibe nach Planfreigabe); Bau erst nach Freigabe des Plans
- **Phase:** fertig
- **Rang:** 2.88 — Notwendigkeit: ohne diese Lesewege kann die Annahme keine Bestellung von Hand aufnehmen (AP-070); von Sirat vor AP-073 gezogen (2026-10-26)
- **Epic:** AP-060
- **In Arbeit seit:** 2026-10-26 · **Fertig am:** 2026-10-27

## Ziel

> Als Aushilfe an der Annahme will ich beim Aufnehmen einer Bestellung am Telefon die Speisekarte mit Preisen, eine Artikelsuche, Straßenvorschläge, die Orte des Liefergebiets und eine Vorschau von Liefergebiet und Summe vom Server bekommen, damit ich eine Bestellung schnell und mit richtigen Beträgen aufnehmen kann.

Der Server bekommt die Lesewege, die die Seite „Bestellung von Hand“ braucht. Beträge, Liefergebühr, Mindestwert und Lieferzeit rechnet nur der Server (Regel 5) — auch in der Vorschau vor dem Anlegen. Noch ohne Oberfläche; die folgt mit AP-070.

**Vorführung:** `pnpm demo` zeigt die Speisekarte mit Kategorien, Größen und Extras, Treffer der Artikelsuche, Straßenvorschläge, die wählbaren Orte und eine Vorschau (Zone, Gebühr, Mindestwert, Summe) — alles vom Server; ein fremdes Restaurant taucht nie auf.

## Einordnung

- **Berührt:** [FEST] Regel 3 (ein Eingang: Vorschau darf keinen zweiten Rechenweg neben `createOrder` öffnen), Regel 5 (Beträge vom Server), Regel 6 (Mandantentrennung doppelt), Regel 8 (keine Personendaten in Logs und URLs), Regel 9 (eine Speisekarte) · ADR 0029 (Straßenliste aus OSM), ADR 0035 (`/api`) · K5 (Datenmodell)
- **Business Brain:** —
- **Lücken aus AP-060:** L43 (Speisekarte zum Bestellen), L44 (Artikelsuche), L45 (Straßenvorschläge), L46 (Liefergebiet vorab), L47 (Vorschau-Rechnung), N3-02 (Orte des Liefergebiets)
- **Nicht Teil dieses Pakets:** Oberfläche (AP-070), Zusatzregeln der Handannahme (L48, L50–L60), zugesagte Zeit (AP-073), Bon-Druck (nach AP-002)

## Abnahmekriterien

- [x] Speisekarte zum Bestellen mit Kategorien, Artikeln, Artikelnummer, Größen/Preisen und Extras/Aufpreisen; Zwei-Tenant-Test. — Teil A, `GET /api/menu`
- [x] Artikelsuche nach Nummer oder Name über HTTP; Zwei-Tenant-Test. — Teil A, `POST /api/menu/search`
- [x] Straßenvorschläge über HTTP, nur für die PLZ der eigenen Zonen; Zwei-Tenant-Test. — Teil B, `POST /api/streets/search`
- [x] Liste der wählbaren Orte des Liefergebiets mit Anzeigename; Zwei-Tenant-Test. — Teil B, `GET /api/delivery-places`
- [x] Vorschau für einen Bestellentwurf: Zone, Liefergebühr, Mindestwert, Lieferzeit, Warenwert und Gesamtsumme — mit derselben Rechnung wie `createOrder` (Test belegt Gleichheit); typisierte Ablehnungen statt Fehler; Zwei-Tenant-Test. — Teile C und D, `POST /api/orders/preview`
- [x] Beträge kommen nur vom Server; keine Personendaten in Logs, URLs oder Fehlermeldungen — mit Test belegt. — Tests „Suchbegriff/Präfix nicht im Log“, Suchbegriffe nur im POST-Body (ADR 0038), Vorschau ohne Straße, Name, Rufnummer, Notiz
- [x] `pnpm check` grün; `pnpm demo` zeigt die Vorführung. — grün in allen vier Teilen; `pnpm demo` Abschnitte 24–26

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan; Vorschau ohne zweiten Rechenweg, Schemas, Orte-Anzeigename |
| 2 | `tdd-guide` | Tests zuerst, Zwei-Tenant-Tests, Gleichheit Vorschau ↔ `createOrder` |
| 3 | `tenant-isolation-guard`, `database-reviewer`, `security-reviewer` | Mandantentrennung, Abfragen, Rate-Limit der Suchen |
| 4 | `compliance-guard`, `type-design-analyzer` | Personendaten (Adresse im Vorschau-Entwurf), neue Schemas |
| 5 | `code-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Plan mit `planner` und `architect`, Sirats Freigabe.
2. Tests zuerst, dann bauen im TDD-Ablauf.
3. `/review`, `/verify`, Vorführung mit `pnpm demo`, `/handoff`.

## Plan (Phase 1, 2026-10-26)

Erstellt von `planner`; Gegenprüfung durch `architect` (2026-10-26): **freigabefähig, kein [FEST]-Verstoß, keine [STACK]-Abweichung, keine Blocker** — Vorgaben H1–H4 und Hinweise unten sind Teil des Plans. Vier Teil-Scheiben, **nacheinander, nie gestapelt**, je ein PR mit eigenen Prüfern:

| Teil | Inhalt | Kern der Tests (zuerst rot) |
|---|---|---|
| A | Speisekarte zum Bestellen (`GET /api/menu`: Kategorien → Artikel → Größen → Extras mit Aufpreis je Größe) und Artikelsuche (`POST /api/menu/search`, Drossel) | Gruppierung, archiviert fehlt, „aus“ sichtbar, fehlender Aufpreis nicht bestellbar, Zwei-Tenant, Suchbegriff nicht im Log |
| B | Orte des Liefergebiets (`GET /api/delivery-places`, Anzeigename abgeleitet, keine Migration) und Straßenvorschläge (`POST /api/streets/search`, Drossel, `place_id` je Vorschlag) | jeder Ort führt zu seiner Zone (Eigenschaftstest), fremde PLZ nie vorgeschlagen, Zwei-Tenant, Präfix nicht im Log |
| C | Rechnung `quoteOrder` + Urteil `createOrderVerdict` aus `createOrder` herausziehen — **ändert kein Verhalten**; Zone liefert zusätzlich Name und Lieferzeit | bestehende `createOrder`- und `amendOrder`-Suite unverändert grün; Reihenfolge der Ablehnungen; `quoteOrder` schreibt nichts |
| D | Vorschau `POST /api/orders/preview` (Body ohne Straße, Name, Rufnummer, Notiz; Ablehnungen als Ergebnis mit 200) und Vorführung in `pnpm demo` | **Gleichheitstest** Vorschau ↔ angelegte Bestellung über eine Tabelle von Entwürfen; keine Zeile, kein Ereignis, kein Zähler geschrieben; Zwei-Tenant |

Abweichungen von der Lückenliste (vom `planner` im Code gefunden): `resolveDeliveryTerms` ist eigene Funktion (auch von `amendOrder` genutzt) und liefert weder Zonenname noch Lieferzeit; N3-01 ist teilweise veraltet (Hand-Route legt bereits quittiert an); `MenuItemSuggestion` ist noch kein Zod-Schema; Testdaten haben nur ein Gebiet ohne Ortsteil.

Risiken: Umbau des zentralen Schreibwegs (Abhilfe: C ohne Verhaltensänderung, eigener PR, `architect` prüft); Zeitlücke Vorschau ↔ Anlage (Vorschau ist Hinweis, `createOrder` entscheidet — AP-070 muss abweichende Ablehnung zeigen); Drossel-Werte (60/600/6.000 je Minute) sind Annahme und einstellbar.

**Vorgaben aus der Gegenprüfung (`architect`):**

- **H1 Reihenfolge:** In `createOrder` bleiben Schemaprüfung, Idempotenz-Replay und Namenspflicht **vor** `quoteOrder`; eine späte Wiederholung liefert weiter die bestehende Bestellung. Das Urteil wählt: Lieferablehnung → Positionsablehnung → Mindestwert → Obergrenzen (nach der Gebühr).
- **H2 Eingabe:** Das Vorschau-Schema wird aus `CreateOrderInputSchema` abgeleitet (dieselben Positionen, Mengen, Extras, Obergrenzen; Adresse nur `postal_code`/`city_district`) — kein eigenes Schema.
- **H3 `place_id`** ist nur Hilfe für die Oberfläche: Vorschau und `createOrder` lösen die Zone beide über `postal_code`/`city_district` auf; `place_id` wird nirgends angenommen. Nur bei eindeutigem Treffer gesetzt, sonst null; mehrdeutige Gebiete (Fehlpflege, Q47) weder verschweigen noch als wählbar anbieten.
- **H4 Lieferzeit** darf null sein → „keine Angabe“, keine neue Ablehnung. `DeliveryTerms` nur ergänzen, nichts umbenennen; `amendOrder` unverändert.
- **„Ändert kein Verhalten“ mit einer Ausnahme:** Bei verletzter Karten-Invariante (unbekannter Steuersatz) und gleichzeitiger Lieferablehnung kommt künftig ein Fehler statt der Ablehnung — praktisch ausgeschlossen (CHECK in der DB), hingenommen; Test: Lieferablehnung bei gültiger Karte unverändert.
- **Gleichheitstest** vergleicht auch Steuer, Zeilensummen und Reihenfolge der Extras, nicht nur die Summe.
- **Karte:** Eigenschaftstest „jede als bestellbar gelieferte Kombination nimmt `resolveOrderLines` an“ (keine zweite Regelsammlung, Regel 9); Zusammenführung mit `listMenuForOrdering` als Folgepunkt (Q37).
- **Drossel:** je Suche eine eigene Instanz, nicht die der Rufnummernsuche. Vorschau ohne Drossel (Nachtrag zu Q52); AP-070 entprellt.
- **ADR 0038:** Straßensuche antwortet mit Straßenzeilen statt nur IDs — vertretbar (öffentliche OSM-Daten ohne Personenbestand), im Code-Kommentar begründen.
- **Reihenfolge:** `architect` empfiehlt **C zuerst** (einziges Risiko am zentralen Schreibweg, legt die Form der Rechnung fest) → **C → D → A → B**.
- **ADR 0040** (vorgeschlagen, mit Teil C): `quoteOrder` + `createOrderVerdict` sind die eine Rechnung; Vorschau ist nur Hinweis, `createOrder` rechnet immer neu; keine eingefrorenen Angebote. Baut auf ADR 0024 auf (Voice/WhatsApp nutzen später dasselbe).

Annahmen: Annahme und Inhaber lesen gleich; Vorschau prüft weder Namenspflicht (Q62 bleibt offen) noch Öffnungszeit bei Abholung (L54 bleibt bei AP-070); Karte ohne Allergene und Beschreibung; `listMenuForOrdering` bleibt.

## Arbeitszyklus

- [x] 1 · Planen — Plan von `planner`, Gegenprüfung `architect` ohne Blocker; **Sirat hat freigegeben am 2026-10-26** (Reihenfolge C → D → A → B, ADR 0040 mit Teil C)
- [x] 2 · Testen zuerst — **Teil C:** 34 neue Tests, rot aus dem richtigen Grund (`quoteOrder`/`createOrderVerdict` fehlten, Zone ohne Name/Lieferzeit); 5 Absicherungstests bewusst grün; nach zwei Nachbesserungen je erneut rot vor dem Code. **Teil D:** Schema-, Kern- und Routen-Tests rot (Schemas/Route/`previewOrder` fehlten); Nachbesserung zweimal mit erneut roten Tests. **Teil A:** Schema-, Kern-, Routen- und Drossel-Tests rot (Karte/Suche fehlten); drei Nachbesserungen je mit roten Tests. **Teil B:** Unit-, Schema-, Kern- und Routen-Tests rot (Orte/Straßensuche fehlten); zwei Nachbesserungen mit roten Tests — Ausnahme: der DB-Test für Namenskollisionen wurde vor dem Code nicht separat rot gesehen (kein zweiter DB-Lauf neben `pnpm check`), er belegt aber ein Verhalten, das ohne die Änderung am Antwort-Schema scheitern würde.
- [x] 3 · Bauen — Teile C, D, A, B grün, `pnpm check` grün.
- [x] 4 · Prüfen — **Teil C:** fünf Prüfer ohne Vorwissen (`code-reviewer`, `database-reviewer`, `architect`, `silent-failure-hunter`, `type-design-analyzer`), keine Blocker; zwei Nachbesserungsrunden (Typen schließen unmögliche Zustände schon beim Erzeugen aus, flache Form), danach drei bzw. ein frischer Prüfer ohne Blocker. **Teil D:** sechs Prüfer ohne Vorwissen (`code-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard`, `type-design-analyzer`, `silent-failure-hunter`), keine Blocker; Nachbesserung (eine Definition aller Formen als Schema, Urteil an Rechnung gekoppelt, aufklärbare Fehlerzeile, fehlende Tests), danach frischer `code-reviewer` ohne Blocker, Reste geschlossen. **Teil A:** sechs Prüfer ohne Vorwissen ohne Blocker; Nachbesserung nach Sirats Entscheidung „Fehlpflege kippt die Karte nicht“ (einzeln aussortieren mit Grund und Warnung); zwei Nachprüfungen fanden je einen weiteren Kipp-Weg (leere Kategorie, Nicht-RFC-UUID), beide geschlossen. **Teil B:** fünf Prüfer ohne Vorwissen ohne Blocker; Nachbesserung mit Sirats Entscheidungen (gleiche Namen mit PLZ, Zonen ohne Gebühr/Mindestwert als Pflege-Hinweis), Nachprüfung ohne Blocker, Reste geschlossen.
- [x] 5 · Verifizieren — **Teil C (2026-10-26):** `pnpm check` grün (1877 Unit, 1118 DB, 11 übersprungen = stillgelegte Kassier-Routen); `security-reviewer` und `tenant-isolation-guard` ohne Blocker; Zwei-Tenant-Fälle für fremde Extras und gemischte Paare ergänzt (sofort grün, Absicherung des neuen Aufrufwegs); Abdeckungszahl misst nur Unit-Tests und ist für den Kern wenig aussagekräftig; `pnpm audit --prod` 10 Funde (1 hoch `zod`) — **nicht aus diesem AP, Abhängigkeiten unverändert; von Sirat als Abweichung akzeptiert, Folge-AP [AP-048](AP-048-abhaengigkeiten-sicherheitsupdates.md)**. Committet als `b190b05` + ADR 0040 `de0a9f3`, [PR #25](https://github.com/sirat111/Fluvo/pull/25). **Teil D (2026-10-26):** `pnpm check` grün (1943 Unit, 1158 DB, 11 übersprungen); `database-reviewer` und `compliance-guard` ohne Blocker; `pnpm demo` Abschnitt 24 läuft; Audit unverändert (AP-048). **Teil A (2026-10-26):** `pnpm check` grün (1911 Unit, 1145 DB) allein gelaufen; `security-reviewer`, `tenant-isolation-guard`, `database-reviewer` ohne Blocker; `pnpm demo` Abschnitt 25; [PR #27](https://github.com/sirat111/Fluvo/pull/27) gemergt. **Teil B (2026-10-26):** `pnpm check` grün (2014 Unit, 1212 DB); `security-reviewer`, `tenant-isolation-guard`, `compliance-guard` ohne Blocker; `pnpm demo` Abschnitt 26; Audit unverändert (AP-048); [PR #28](https://github.com/sirat111/Fluvo/pull/28) gemergt. Teil D: [PR #26](https://github.com/sirat111/Fluvo/pull/26) gemergt.
- [x] 6 · Vorführen und Sichern — **Teile C + D: Sirat hat die Vorführung (`pnpm demo`, Abschnitt 24: Lieferung, unter Mindestwert, außerhalb, Mitnehmen, fremdes Restaurant, Straße abgelehnt) bestätigt am 2026-10-26**; **Teil A (Abschnitt 25: Karte, „aus“, Pflege-Hinweis, Suche nach Nummer) bestätigt am 2026-10-26**; **Teil B (Abschnitt 26: Orte mit eindeutigen Namen, Zone ohne Gebühr als Pflege-Hinweis, Straßenvorschläge mit Ort) bestätigt am 2026-10-26**; `/handoff`, Doku und Skills nachgezogen

## Vorgemerkt

**Für Teil D (Vorschau-Route):**
- Eingabe-Schema `OrderQuoteDraftSchema` in `packages/schemas`, per `.pick()` aus der `createOrder`-Eingabe abgeleitet, mit denselben Grenzen (50 Positionen, 10 Extras, Menge 99, Längen PLZ/Ortsteil); `.strict()`, nur PLZ und Ortsteil.
- Rate-Limit auf der Route (wird beim Tippen oft aufgerufen); Aufruf von `quoteOrder` in `withTenant` und in einer Nur-Lese-Transaktion.
- Uhrzeit und Zeitzone nur vom Server (`tenants.timezone`, `deps.now()`), nie aus der Anfrage.
- Eine vom Client gelieferte Rechnung geht nie ins Urteil; die Antwort-Form kommt aus einer Definition (Schema oder Typ-Import), nicht in der App nachgebaut.
- Eigener Zwei-Tenant-Test der Route.

**Für die Oberfläche (AP-070):**
- Für die Zone zählen nur `postal_code` und `district` des gewählten Orts; nie den Ortsteil eines Straßenvorschlags mitschicken.
- Pflege-Hinweise (`incomplete` von Karte und Orten) in der Inhaber-Ansicht zeigen; bis dahin stehen sie nur im Log.
- Quellenhinweis `OPENSTREETMAP_ATTRIBUTION` („© OpenStreetMap-Mitwirkende“ + Link) sichtbar unter dem Adressfeld, sobald Straßenvorschläge angezeigt werden (ADR 0029, L61, Q57).
- Suchvorschläge tragen `available`; „aus“ kennzeichnen.
- Vorschau erst nach kurzer Tipp-Pause abfragen (Drossel 60/Min je Gerät).
- „Betrag über der Obergrenze“ (`charge.exceeds_limits`) als eigener Hinweis, nicht wie ein Eingabefehler.
- „würde angenommen“ heißt nicht angelegt: Namenspflicht prüft erst `createOrder` — ein `name_required` beim Anlegen sichtbar melden. *(Überholt 2026-10-27, AP-070 F1: Name ist Hinweis, keine Sperre; `name_required` entfällt, die Vorschau liefert `contact_name_expected` für den Hinweis beim Anlegen.)*

**Später (eigene Pakete):**
- Prüfregeln in der DB und beim Anlegen angleichen: leere Namen (Kategorie, Artikel, Größe, Extra, Zone), negative Variantenpreise, ungültige Artikelnummern — die Karte lässt sie aus, `createOrder` nimmt einen Artikel mit negativem Preis heute noch an; Eingabe-Schemas prüfen IDs streng (`z.uuid()`), Lese-Schemas nur das Format (`z.guid()`): Artikel mit Nicht-RFC-ID stehen auf der Karte, sind aber nicht bestellbar.
- Wackeliger Test `apps/web-staff/src/App.errors.test.tsx` („bleibt angemeldet, wenn die Sitzungsprüfung bei Rückkehr ans Tablet wirft“) — einmal rot, einzeln dreimal grün; alter Zweig `fix/anmelden-flaky-test` ungemergt.
- Parallele DB-Testläufe verklemmen sich beim Global-Setup (Deadlock) — Prüfer ohne DB-Läufe beauftragen oder Setup absichern.
- Datenbank-Regeln als Migration: Zonenname 1–100 Zeichen ohne reine Leerzeichen (heute führt ein leerer Name zu 500 in der Vorschau, aber Anlage gelingt), PLZ in `delivery_zone_areas` nicht leer; Zod-Schemas angleichen.
- Last: Positionen gebündelt abfragen (Anlegen, Ändern, Vorschau) und Drossel-Werte prüfen, sobald Messwerte da sind.
- Testdaten: einheitlich erkennbar unechter PLZ-Bereich.
- Datenbank-Regel „Lieferung braucht Zone“ (`order_type <> 'delivery' OR delivery_zone_id IS NOT NULL`) als Migration.
- `item_index` der abgelehnten Position für die Telefon-KI — mit der Voice-Scheibe klären.
- `amendOrder`: fehlende Liefergebühr wird still zu 0 € (sollte als Invariante laut scheitern); bei zwei gleichzeitigen Fehlern meldet `amendOrder` zuerst die Position, `createOrder` zuerst die Lieferung — angleichen oder bewusst festhalten.

## Braucht von Sirat

- ~~Freigabe des Plans~~ — **freigegeben 2026-10-26** (C → D → A → B, ADR 0040 mit Teil C).
- ~~Wortlaut des Ortsnamens~~ — **entschieden 2026-10-26 (Sirat):** wie vorgeschlagen ableiten (Ortsteil · bei Doppelung „Ortsteil (PLZ)“ · reine PLZ → Ort aus der Straßenliste, sonst „PLZ 10115“); keine Migration.
- ~~Allergene in der Karte der Annahme~~ — **entschieden 2026-10-26 (Sirat):** vorerst nicht zeigen; später ohne Umbau ergänzbar (Q17).
- ~~ADR 0038~~ — **angenommen 2026-10-26 (Sirat).**

## Ergebnis

**Fertig (geprüft) am 2026-10-27.** Vier Teil-Scheiben, je mit vollem Arbeitszyklus und von Sirat bestätigter Vorführung, alle in `main` gemergt:

| Teil | PR | Was steht |
|---|---|---|
| C | [#25](https://github.com/sirat111/Fluvo/pull/25) | Eine Rechnung `quoteOrder` + Urteil `createOrderVerdict` (`packages/core/src/order-quote.ts`); `createOrder` nutzt sie ohne Verhaltensänderung (Ausnahme siehe ADR 0040, Folgen) |
| D | [#26](https://github.com/sirat111/Fluvo/pull/26) | `POST /api/orders/preview` (`apps/api/src/routes/orders.ts`, Kern `previewOrder` in `packages/core/src/preview-order.ts`, Schemas `OrderQuoteDraftSchema`/`OrderQuoteSchema`/`OrderPreviewResponseSchema` in `packages/schemas/src/http/order-preview.ts`); Gleichheitstest Vorschau ↔ angelegte Bestellung; `pnpm demo` Abschnitt 24 |
| A | [#27](https://github.com/sirat111/Fluvo/pull/27) | `GET /api/menu` und `POST /api/menu/search` (`apps/api/src/routes/menu.ts`, Kern `readOrderingMenu`/`searchOrderingMenu` in `packages/core/src/ordering-menu.ts`, Schemas `packages/schemas/src/http/menu-reads.ts`); `pnpm demo` Abschnitt 25 |
| B | [#28](https://github.com/sirat111/Fluvo/pull/28) | `GET /api/delivery-places` und `POST /api/streets/search` (`apps/api/src/routes/delivery.ts`, Kern `listDeliveryPlaces`/`suggestDeliveryStreets` in `packages/core/src/delivery-places.ts`, Schemas `packages/schemas/src/http/delivery-reads.ts`, Quellenhinweis `OPENSTREETMAP_ATTRIBUTION` in `packages/schemas/src/street.ts`); `pnpm demo` Abschnitt 26 |

Gemeinsam: Lese-Bausteine mit Einzelprüfung in `packages/schemas/src/http/read-shared.ts` (`StoredIdSchema`, `fieldIssuesOf`), entprellte Pflege-Hinweise je Tenant in `apps/api/src/maintenance-notes.ts`; je Suche und für die Vorschau eine eigene Drossel (`apps/api/src/throttle.ts`).

**Produktentscheidungen Sirat (2026-10-26):** Ortsname wird abgeleitet (Ortsteil; ganze PLZ → einziger Ort aus der Straßenliste, sonst „PLZ …“; jeder mehrfach vorkommende Name mit PLZ), keine Migration · Allergene nicht in der Karte der Annahme (Q17) · „geschlossen“ bleibt Ablehnung ohne Zonenangaben · Fehlpflege kippt Karte und Orte nicht, Einträge fallen einzeln mit Pflege-Hinweis heraus · Orte in Zonen ohne Gebühr oder Mindestwert sind Pflege-Hinweis (`zone_incomplete`) · eine kaputt gepflegte Größe nimmt den ganzen Artikel von der Karte.

**ADRs:** [0038](../decisions/0038-suche-mit-personendaten-nur-post-body.md) (Suchbegriffe mit Personendaten nur im POST-Body) angenommen 2026-10-26 · [0040](../decisions/0040-quoteorder-eine-rechnung.md) (`quoteOrder` als eine Rechnung) angenommen 2026-10-26 · [0041](../decisions/0041-lesewege-fehlpflege-einzeln-aussortieren.md) (Fehlpflege kippt Lesewege nicht) als Entwurf vorgeschlagen 2026-10-27.

**Folge-APs und -Punkte:**
- **AP-070** Bestellung von Hand (Oberfläche) — nimmt die Punkte unter „Vorgemerkt → Für die Oberfläche“ mit (u. a. OSM-Quellenhinweis, Pflege-Hinweise, `name_required` beim Anlegen — *überholt 2026-10-27: stattdessen Hinweis über `contact_name_expected`, AP-070 F1*).
- **[AP-048](AP-048-abhaengigkeiten-sicherheitsupdates.md)** Sicherheits-Updates `zod`/`fast-uri`/`fastify` (vorgeschlagen, wartet auf Ansage) — Audit-Befund aus Phase 5, nicht aus diesem AP.
- **Prüfregeln in DB und `createOrder` angleichen** (leere Namen, negative Preise, Nicht-RFC-IDs, Zonenname, leere PLZ in `delivery_zone_areas`) als Migration — als Frage geführt ([Q74](../open-questions.md)).
- **Wackeliger Test** `apps/web-staff/src/App.errors.test.tsx` — eigene kleine Scheibe (alter Zweig `fix/anmelden-flaky-test` ungemergt).
- **Deadlock bei parallelen DB-Testläufen** im Global-Setup — Setup absichern; bis dahin Prüfer ohne DB-Läufe beauftragen.
- Übrige Punkte unter „Vorgemerkt → Später“ bleiben dort geführt.

**Mini-Retrospektive:** Teil C zuerst legte die Form der Rechnung fest, auf der D ohne Umbau aufsetzen konnte. Zweimal haben Nachprüfungen weitere Wege gefunden, auf denen Fehlpflege die Karte kippen konnte (leere Kategorie, Nicht-RFC-UUID) — das Muster steht jetzt als ADR-Entwurf 0041, damit künftige Lesewege es von Anfang an einhalten. Parallele DB-Läufe mehrerer Prüfer verklemmen sich; Prüfer daher ohne eigenen DB-Lauf beauftragen.
