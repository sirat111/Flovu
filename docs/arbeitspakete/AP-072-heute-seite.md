# AP-072 · Heute: alle Bestellungen des Tages (Seite nach AP-044)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-21 · **Zuletzt geändert:** 2026-10-23
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Epic AP-060 (Ansage 2026-10-19); **Bau ohne Planfreigabe angesagt von Sirat am 2026-10-22** („planen und danach loslegen, diesmal ohne meine Zusage“) — Abkürzung des Tors von Phase 1; Jarvis hat das Risiko benannt (Zuschnitt-Entscheidungen ohne Rückkopplung); Fachfragen werden trotzdem einzeln gestellt
- **Phase:** fertig — alle fünf Scheiben gebaut, geprüft, vorgeführt und gemergt (A = PR #16, Wackeltest = PR #17, B = PR #19, C = PR #20, D1 = PR #21, D2 = PR #22; `main` = be87d3e); Doku und Skills am 2026-10-23 nachgezogen
- **Rang:** 2.10 — Nutzen: die Annahme findet jede Bestellung des Tages, auch erledigte („Wo bleibt meine Bestellung?“); ersetzt den Umschalter „Erledigt heute“ aus AP-066
- **Epic:** AP-060
- **In Arbeit seit:** 2026-10-22 · **Fertig am:** 2026-10-23

## Ziel

> Als Annahme will ich alle Bestellungen des heutigen Geschäftstags sehen und durchsuchen, auch gelieferte, stornierte und nie abgeholte, damit ich jede Rückfrage beantworten kann.

Zweiter Reiter „Heute“ nach Prototyp `docs/konzept/oberflaechen/prototyp/annahme-heute/`: Anzahlen als Filter, Suche (Nummer, Name, Straße, Ende der Rufnummer), Art-Filter, Liste neueste zuerst, Detailblatt mit Verlauf. Braucht einen Server-Leseweg „alle Bestellungen des Geschäftstags“ mit Suche (Vorgänger: `GET /api/orders?view=done` aus AP-065).

**Vorführung:** Reiter „Heute“ am Tablet, alle Testbestellungen, Suche nach dem Ende einer Rufnummer findet die Bestellung, Filter „Storniert“ zeigt den Grund.

## Einordnung

- **Berührt:** [FEST] Regel 5, 6, 8 · ADR 0033 (keine Tagessumme für die Annahme) · FA-06, FA-16, K3 · Q10 (Suche nach Rufnummer: Personendaten nur in der Anfrage, nie in URL/Log)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Tagesabschluss (Inhaber), Nachdruck (AP-002), Verlauf mit Namen der Bearbeiter (offen)

## Abnahmekriterien

- [x] Leseweg „alle Bestellungen des Geschäftstags“ mit Suche; Zwei-Tenant-Test; keine Personendaten in URL und Logs. — `GET /api/orders?view=day`, `POST /api/orders/search`, `GET /api/orders/:id/history`; Zwei-Tenant-Tests in Kern (`day-orders.db.test.ts`, `order-history.db.test.ts`) und Route (`orders-day.db.test.ts`, `orders-history.db.test.ts`), Gegenprobe gleicher Name und gleiche Rufnummern-Endung beim fremden Restaurant; Begriff in keiner URL, nicht in Speicher und `history.state` (E2E-Request-Mitschnitt, Scheibe C); Server-Log ohne Begriff und ohne Echo in 400ern (`logger-no-pii.db.test.ts`, +3 Fälle) (geprüft).
- [x] Reiter „Heute“ in der Leiste; Liste, Anzahlen-Filter, Art-Filter, Suche; Detailblatt mit Verlauf; offene Bestellungen führen in die Übersicht. — Scheiben B, C, D2; „In der Übersicht bearbeiten“ öffnet `/?order=<uuid>` mit dem Blatt der Übersicht (E2E) (geprüft).
- [x] WCAG 2.2 AA, axe hell/dunkel, 360 px; `pnpm check`, E2E grün; Vorführung bestätigt. — zuletzt `pnpm check` grün (1.863 Unit, 1.073 DB), `pnpm test:e2e` 74/74, davon 38 Heute-Fälle (axe hell/dunkel mit und ohne Blatt, 320/360 px, Tippziele 52 px, Tastatur); `a11y-architect` je Oberflächen-Scheibe; alle fünf Vorführungen von Sirat abgenommen (geprüft). Vorleser-Durchgang, 200 % Zoom und Graustufen am echten Tablet stehen noch aus (Rest unten).

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan; Such-Leseweg, Index |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `tenant-isolation-guard`, `database-reviewer`, `compliance-guard`, `react-reviewer`, `a11y-architect` | Wächter |
| 4 | `code-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Plan, Freigabe. 2. Tests zuerst, bauen. 3. `/review`, `/verify`, Vorführung, `/handoff`.

## Plan (Phase 1, 2026-10-22) — `planner` + `architect`, zusammengeführt von Jarvis

**Vorgehen:** Sirat hat am 2026-10-22 angesagt, ohne Planfreigabe zu bauen. Wo Planer und Architekt sich widersprachen, hat Jarvis entschieden (unten als **J-Entscheidung**); jede offene Fachfrage hat eine Bau-Vorgabe, die später mit einer Bedingung oder einem Text umstellbar bleibt.

### Was im Code schon feststeht (nachgesehen)

- **Geschäftstag** existiert: `tenants.timezone` + `tenants.business_day_cutoff` (Standard 04:00), `businessDateFor`/`businessDayBoundsUtc` in `packages/core/src/business-date.ts`, Sommerzeit getestet (AP-065). `orders.business_date` wird in `createOrder` aus **`now`** gesetzt (Zeile 119) — also aus dem Zeitpunkt der Annahme, nicht aus einer Wunschzeit (der Planer hatte das anders gelesen; Jarvis hat es geprüft). Kein ADR nötig.
- **Rufnummer** `order_customer_details.contact_phone` ist Freitext, nicht E.164-normalisiert → Suche vergleicht nur Ziffern (`regexp_replace(…, '[^0-9]', '', 'g')`), Muster als Parameter, kein SQL-String.
- **Logger** (`apps/api/src/logger.ts`) schreibt nur Methode, Routen-Muster, Status, Fehlertyp; Body und URL erreichen ihn nie. Fehlerantworten (`http-result.ts`) spiegeln keine Eingabe. Tests dafür trotzdem.
- **Indizes** reichen: `orders_tenant_business_date_idx`, `order_events_tenant_end_occurred_idx`, `order_events_tenant_order_seq_uq`. Tagesmenge = Dutzende bis wenige hundert Zeilen → sequentielle Prüfung billig. **Keine Migration geplant** (höchste 0016; falls `database-reviewer` einen Index verlangt: 0017).
- **SPA-Rückfall** liefert `index.html` für alle Nicht-`/api`-GETs, Service Worker hat `navigateFallback` → Pfad `/heute` überlebt Neuladen.
- `OrderDetailSheet.tsx` (546 Z.) ist mit Befehlen verflochten → kein reines Lese-Blatt; wiederverwendbar: `DetailContent`, `SheetError`, `formatDetailAddress`.

### J-Entscheidungen bei Widerspruch

| Thema | Planer | Architekt | **Entscheidung Jarvis** |
|---|---|---|---|
| Suche | ein `POST /orders/search { query }` über alle Felder, Treffer im Kern, Antwort = Listenzeilen | Tagesliste `GET ?view=day` ohne Begriff; Nummer/Name/Straße **in der App**; nur Rufnummern-Ende als `POST /orders/search { phone_suffix }`, Antwort **nur IDs** | **Architekt.** Datensparsamer (Rufnummer verlässt den Kern nie, nicht einmal als Treffer-Zeile), kleinere Server-Fläche, Suche nach Nummer/Name/Straße funktioniert auch ohne Verbindung. Planer-Trefferregeln (Normalisierung NFC/Kleinschreibung/ß→ss; nicht PLZ/Etage/Notiz) gelten für die App-Suche; Ziffern-Suffix ab 3 Ziffern für den Server. |
| Verlauf | eigene Route `GET /orders/:id/history` | Feld `history[]` in `GET /orders/:id` | **Planer.** Eigene Route: Detail-Schema und alle Detail-Testdaten der Übersicht bleiben unberührt; Verlauf kann unabhängig fehlschlagen und eigenen Hinweis zeigen. |
| „Heute“ umfasst offene Bestellungen vom Vortag? | nein (Übersicht zeigt sie markiert) | ja (damit nichts fehlt) | **Planer (F1).** „Heute“ = `business_date = heute` ∪ heute beendet. Offene vom Vortag stehen in der Übersicht; Fuß-Text ohne Zahl (F5) vermeidet die Abweichung. Umstellbar: eine Bedingung in `readDayOrders`. |
| Zuschnitt | ein AP, fünf PRs | — | **Ein AP, fünf PRs** (A → B → C → D1 → D2); Phasen 2–5 je Scheibe, Vorführung nach A, B, D2. |

**ADR 0038 (Entwurf `architect`, Stufe [STACK], wartet auf Sirats Ja):** Lesewege mit Personendaten in der Eingabe (Rufnummer, Name, Adresse) nehmen sie nur im JSON-Body eines `POST /api/<ressource>/search` an, Zod-strict, keine Werte in Fehlerantworten; Antwort möglichst nur IDs; Suchen immer in `withTenant` mit fachlicher Vorauswahl (Geschäftstag); Suche über alle Zeiträume braucht einen eigenen ADR. Der Bau folgt dem Entwurf, weil nur so Regel 8 eingehalten wird; die ADR-Datei schreibt der `architect` nach Sirats Ja.

### Scheiben

| Scheibe | Inhalt | PR | Vorführung | Schätzung |
|---|---|---|---|---|
| **A** | Server: `GET /api/orders?view=day` (Tagesliste, Form wie AP-065 + `status`, `ended_at`/`reason_code`, `business_date`, `incomplete`, `truncated`), `POST /api/orders/search { phone_suffix }` → `{ order_ids }`; Kern `day-orders.ts` (`readDayOrders(tx, now, limit)` = heute angelegt ∪ heute beendet, Endzeit/Grund per `lateral` aus jüngstem Endereignis, `created_at desc, id desc`, Limit+1 → `truncated`), `phone-suffix-search.ts`; Zod: `DayOrderListItemSchema`, `DayOrdersResponseSchema`, `'day'` im View-Enum, `PhoneSuffixSearchBodySchema` (strict, nur Ziffern, 3–15); Demo Abschnitt 22 | `feat/ap-072-heute-server` | `pnpm demo` 22: Tagesliste alle Zustände, Suffix-Suche trifft, fremder Tenant mit gleicher Endung nie | 1,5 Sitzungen |
| **B** | App: Reiter „Heute“ — `view-url.ts` (`/` Übersicht, `/heute`, Unbekanntes → `/`), `Shell.tsx` Zustand `view` aus Pfad + `pushState`/`popstate` + Fokus auf h1, `NavBar.tsx` echter Link mit `aria-current` (kein „Bald“), `today/TodayView.tsx` (Laden, Zustände, Neu laden per Knopf + `visibilitychange`, kein Polling), `today/TodayTable.tsx`, `today/day-filters.ts` (erschöpfend über `OrderStatus`: Offen / Erledigt / Storniert / Nicht abgeholt oder zugestellt; Art-Filter; Zählen), `OverviewNotes` Fuß → Verweis `/heute`, `screen.css` des Prototyps auf Tokens; `e2e/heute.spec.ts`, Seed ergänzen (Storno mit Grund, `ended_unpaid`, gestern angelegt/heute beendet). **Nicht angefasst:** alle Hooks aus AP-074, `NowBar`, `OrderColumns`, Dialoge, `Toast`. Zeilen in B noch nicht antippbar. | `feat/ap-072-heute-app` (Teil 1) | am Tablet: Reiter, alle Testbestellungen, „Storniert“ zeigt Grund | 1,5 |
| **C** | App: Suche — Feld nach Prototyp (bleibt beim Tippen stehen, „Suche leeren“, `enterkeyhint`); Nummer/Name/Straße+Hausnummer+Ortsteil **lokal** über die Tagesliste mit `normalizeSearchText` (`@fluvo/schemas`); Begriff aus ≥ 3 Ziffern (Leerzeichen erlaubt) zusätzlich `searchByPhoneSuffix` (POST), Antwort-IDs ∩ Liste; `today/use-day-search.ts` (Entprellen 300 ms, mit Fake-Timern testbar; Abrufzähler gegen veraltete Antworten); `window.location` unverändert; `console.*`-Spion sieht den Begriff nie | Teil 2 | am Tablet: Ende der Rufnummer findet die Bestellung; Request-Listener belegt: keine URL trägt den Begriff | 1 |
| **D1** | Server: `GET /api/orders/:id/history` → `OrderHistoryResponseSchema { entries[]: type (order.*-Positivliste), occurred_at, actor_kind: voice/staff/device/system, reason_code oder null }`, strict; Kern `order-history.ts` (UUID-Prüfung, nach `seq`, Freigabeliste: `created`, `acknowledged`, `amended` (nur Fassungsnummer), `delivered`, `handed_over`, `ended_unpaid`, `cancelled`; **nicht**: `actor`-ID, `payload`, `end_reason_note`, `reprint_decision`; unbekannte Arten ausgelassen, nicht Fehler); fremd/unbekannt/ungültig → identisches 404; Demo Abschnitt 23 | `feat/ap-072-verlauf-server` | `pnpm demo` 23 | 0,75 |
| **D2** | App: D2.0 reine Verschiebung `DetailContent`/`SheetError`/`formatDetailAddress` → `orders/detail-content.tsx` (kein Test geändert); `today/TodaySheet.tsx` (Dialog, Fokus auf Überschrift, Escape, Schleier, `inert` via `onCoverChange`, `?order=<uuid>` auf `/heute`); `today/history-labels.ts` erschöpfend; Zeile = Knopf; offene Bestellung → „In der Übersicht bearbeiten“ = `pushState('/?order=<uuid>')`, Übersicht öffnet Blatt wie heute (`readOrderIdFromUrl`); erledigte → Hinweistext ohne Aktion; Verlauf-Fehler eigener Hinweis mit „Erneut versuchen“, Detail bleibt | Teil 3 | Gesamtvorführung laut AP | 1,5 |

**Summe:** ~6–6,5 Sitzungen. D1 kann parallel zu B/C laufen, wenn ein WIP-Platz frei ist.

### Tests zuerst (je Scheibe, Auszug — vollständige Liste führt `tdd-guide`)

- **A:** Unit `phone-suffix` („074“ trifft `+49 30 23125 074` und `030 23125074`; „07“ nicht; Buchstaben → kein Treffer); Schema-Tests (strict, Längen, `DayOrderListItem` Endzustand ↔ Grund); DB-Tests als `fluvo_app` mit hereingereichter Uhr: alle Zustände von heute; gestern angelegt + heute beendet drin; gestern beendet fehlt; offen vom Vortag fehlt (F1); morgen fehlt; Sortierung; Endzeit/Grund aus jüngstem Endereignis; `incomplete`; `truncated` N+1; Tagesgrenze 03:59/04:00, 23-/25-Stunden-Tag; Antwort-JSON enthält nie eine Rufnummer; **Zwei-Tenant** (B mit gleichem Namen und gleicher Endung erscheint nie bei A, Gegenprobe); Route: 200/401/400 (Antwort ohne Begriff)/403 fremde Herkunft; `logger-no-pii` erweitert (Suche + 400er).
- **B:** API-Schicht (`day` parsen, 401/Netz/Zeitlimit/kaputt), `view-url`, NavBar (`aria-current`), Shell (hin/zurück, Zurück-Taste, Neuladen auf `/heute`, Fokus h1), TodayView (Spalten Nr. · Eingang · Art (+KI) · Kunde · Stand · Summe; Filter mit `aria-pressed` und Anzahl im Namen; Erschöpfung Stand→Filter; leere Zustände; Lade-/Fehlerzustände; Ansage Anzahl; **kein Gesamtbetrag**), Fuß-Test (Anforderung geändert → Begründung in Commit), E2E inkl. axe hell/dunkel, 360 px, Tippziele ≥ 44 px.
- **C:** API-Schicht ruft genau `/api/orders/search`, Begriff nur im Body; Entprellen; vertauschte Antworten; Filterzahlen folgen der Suche; „Keine Bestellung zu …“ nur in der App; Leeren → Fokus + Ansage; ohne Verbindung bleibt die Liste; `location` unverändert; `console`-Spion; E2E Suffix-Treffer, Request-Listener, axe „ohne Treffer“.
- **D1:** Reihenfolge `seq`; `voice`→`voice`, `user:<uuid>`→`staff`, UUID nie in Antwort; nur Grund-Code; `amended`/`acknowledged` erscheinen; 404 identisch; **Zwei-Tenant** Kern + Route; Log ohne Personendaten.
- **D2:** Felder/Stand; Verlauf mit Uhrzeit (Zeitzone Tenant); Erschöpfung Verlaufstexte; Verlauf-Fehler isoliert; offen → `/?order=…` und Übersicht zeigt Blatt; erledigt → Hinweis; Zurück-Taste schließt, Fokus zurück auf Zeile; URL nur UUID; E2E storniert mit Grund in Stand und Verlauf, offen → Übersicht, axe mit Blatt.

### Wächter je Scheibe

A: `tenant-isolation-guard`, `database-reviewer` (EXPLAIN + Messung ~400 Bestellungen/Tag + 1 Jahr Verlauf, kein Seq Scan), `security-reviewer`, `compliance-guard`, `type-design-analyzer`, `silent-failure-hunter`, `code-reviewer` · B/C/D2: `react-reviewer`, `a11y-architect`, `silent-failure-hunter`, `compliance-guard`, `code-reviewer` (+ `security-reviewer` bei C) · D1: wie A ohne Messung.

### Personendaten (jede Scheibe)

Suchbegriff nur im POST-Body, nie in Query/Pfad/`history.state`; Server loggt weder Body noch URL (Test); 400er ohne Echo; `contact_phone` verlässt den Kern nur im Detail wie bisher, **nie** in Tagesliste oder Suchantwort; Verlauf ohne Beschäftigten-IDs und ohne Payload außer Grund-Code; App schreibt den Begriff in keinen `console`-Aufruf/Toast; keine dauerhafte Speicherung der Liste auf dem Gerät; Testdaten erfunden (`+49 30 23125 xxx`).

### Risiken

- > 500 Bestellungen/Tag → Suche nur unter den neuesten 500 (`truncated` sichtbar); für den Piloten irrelevant, benannt.
- Erste Pfad-Navigation in der App: Personenwechsel/Abmelden von `/heute`, zwei `popstate`-Hörer (Shell + OrdersView) früh testen.
- Uhr der Sitzung veraltet über die Tagesgrenze → Antwort trägt eigenes `business_date`.
- Q52 keine Drossel auf Lesewegen (Entprellen begrenzt); Q63 Service-Worker-Cache vor Vorführung leeren; E2E/Demo/Seed/DB-Tests teilen eine DB — nie parallel.
- Fehlende E.164-Normalisierung bleibt eine eigene Lücke (umgangen, nicht gelöst) → als Rest/Frage führen.
- Handy: Filter + Suche füllen fast den ersten Bildschirm (Befund AP-044).

### Fragen an Sirat — Bau-Vorgabe gilt, bis er anders entscheidet

| # | Frage | Vorgabe | Umstellbar durch |
|---|---|---|---|
| F1 | Was zählt zu „Heute“? | heute angelegt ∪ heute beendet; **nicht** offene vom Vortag, nicht spätere Tage | eine Bedingung in `readDayOrders` |
| F2 | Verlauf mit Namen der Bearbeiter? | nein, nur Art (KI / Mitarbeiter / System) — Beschäftigtendaten, Q10/A5 | optionales Feld im Schema |
| F3 | Was wird durchsucht? | Nummer, Name, Straße+Hausnummer+Ortsteil (lokal); Rufnummern-Ende ab 3 Ziffern (Server); nicht PLZ/Etage/Notiz | reine Funktionen |
| F4 | Kopf „Geschäftstag seit 17:00“? | weglassen, Datum wie Übersicht (keine Datenquelle für die Uhrzeit) | Text |
| F5 | Fuß in der Übersicht mit Zahl „alle X von heute“? | ohne X | Text |
| F6 | Name/Adresse auch bei erledigten/stornierten in der Liste? | ja (Rückfrage braucht sie) | Spalte |
| F7 | Hinweis „stornieren kann nur noch der Inhaber“ auch für den Inhaber? | ja, beide Rollen gleich, ohne Aktion (Storno aus Endzustand = AP-071) | Text je Rolle |
| F8 | Lädt „Heute“ von selbst neu? | wie Übersicht: Öffnen, Knopf, Rückkehr in den Tab; kein Polling (AP-067) | gleiche Stelle wie AP-067 |
| F9 | Vorbestellung für morgen? | zählt zum Tag der Annahme — so setzt es `createOrder` heute (`businessDateFor(now, …)`); eine Wunschzeit gibt es im Schema noch nicht (Q69-Nähe) | wenn eine Wunschzeit kommt: `business_date` aus ihr |
| F10 | ADR 0038 (Suche mit Personendaten nur im POST-Body) als [STACK] einführen? | Bau folgt dem Entwurf; Datei erst nach Sirats Ja | — |
| F11 | Volle Rufnummer im Inlandsformat („030 …“) soll „+49 30 …“ finden? | ja — Vorgabe: bei ≥ 7 Ziffern führende „00“/„0“ abschneiden, letzte 15 Ziffern senden; kurze Endungen unverändert (`phoneSuffixOf`); echte Normalisierung ist Q70 | eine Regel in `day-search.ts` |
| F12 | Hinweistext im Blatt je Endzustand (F7 konkret)? | Vorgabe: geliefert/übergeben → Prototyp-Satz („… stornieren kann jetzt nur noch der Inhaber, bis zum Tagesabschluss“); storniert → „Storniert. An dieser Bestellung ist nichts mehr zu ändern.“; nicht abgeholt/zugestellt → „Beendet ohne Übergabe. An dieser Bestellung ist nichts mehr zu ändern.“ (aus `ended_unpaid` storniert laut Kern niemand, `cancel-right.ts`; ein Storno aus Endzuständen wäre AP-071) | drei Texte in `TodaySheet.tsx` |

### Annahmen

Beide Rollen lesen „Heute“ gleich (AP-065) · Filter/Anzahlen rechnet die App über die Serverliste (Darstellung, Regel 5 unberührt; Stand und Beträge vom Server) · keine neue Abhängigkeit, kein externer Dienst, keine Migration (Vorbehalt `database-reviewer`) · Oberflächen-Zustandstypen ohne Zod · Q69 ändert nichts am Plan.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner` + `architect`, 2026-10-22); **keine Freigabe: Sirat hat am 2026-10-22 angesagt, ohne Zusage zu bauen** — Abkürzung, Risiko benannt; Fragen F1–F10 mit Vorgaben
- [x] 2 · Testen zuerst — **A:** 54 Tests (`phone-suffix.test.ts` 7, `schemas/day-orders.test.ts` 20, `core/day-orders.db.test.ts` 17, `api/orders-day.db.test.ts` 9, `logger-no-pii` +1) rot gegen fehlende Module und gegen Stubs (54/54), bestehende grün — 2026-10-22 ✔ · **B:** 125 Tests (API 11, view-url 6, Filter 10, TodayView 28+21+18, Shell 14, App 7, Fuß 3, NavBar +7) + `e2e/heute.spec.ts` (9), rot gegen fehlende Module, 116/125 rot gegen Stubs, Erfüllbarkeit mit Wegwerf-Umsetzung belegt — 2026-10-22 ✔ · **C:** 79 Tests (`api/orders-search.test.ts` 15, `today/day-search.test.ts` 25, `today/TodayView.search.test.tsx` 39) + 6 E2E-Fälle, 54/54 rot gegen fehlende Module, 60 rot gegen Stubs (19 Abgrenzungsfälle grün, zuvor rot) — 2026-10-22 ✔ · **D1:** 56 Tests (`schemas/order-history.test.ts` 29, `core/order-history.db.test.ts` 13, `api/orders-history.db.test.ts` 6, `api/orders-search-throttle.db.test.ts` 6, `logger-no-pii` +2) rot gegen fehlende Module und Stubs — 2026-10-22 ✔ · **D2:** 108 Tests (`api/orders-history.test.ts` 17, `today/history-labels.test.ts` 16, `today/TodaySheet.test.tsx` 39, `today/TodayView.sheet.test.tsx` 21, `Shell.today-sheet.test.tsx` 7, `search-states` +8) + 9 E2E-Fälle; rot gegen fehlende Module, 98/108 rot gegen Stubs (10 Abgrenzungsfälle) — 2026-10-22 ✔
- [x] 3 · Bauen — **A:** 54/54 grün, `pnpm check` grün (1.432 Unit, 1.027 DB), `pnpm demo` Abschnitt 22 grün; neu `core/day-orders.ts` (137), `phone-suffix-search.ts` (46), `order-list-rows.ts` (135, aus `order-reads.ts` ausgelagert: 504 → 395), `schemas/http/day-reads.ts` (42), `demo/demo-day.ts` (300); Abweichung: Typ-Änderung `web-staff/api/orders.ts` (`OverviewListView`), Suche trifft nur Listen-Einträge — 2026-10-22 ✔ · **B:** 125/125 + E2E 39/39 grün, `pnpm check` grün (1.550 Unit, 1.039 DB); neu `today/` (TodayView 132, TodayTable 159, use-day-orders 103, DayFilterBar 78, day-filters 56, DayNotes 36), `view-url.ts`; Shell/NavBar/App/OverviewNotes/styles angepasst; Seed-Option `earlierDayOrder`; 8 Altfälle wegen geänderter Anforderung (Heute = Link, Fuß = Link) minimal angepasst — 2026-10-22 ✔ · **C:** 79/79 + E2E 50/50 grün, `pnpm check` grün (1.663 Unit, 1.039 DB); neu `day-search.ts` (67), `use-day-search.ts` (122), `DaySearchField.tsx` (59), `SearchNotes.tsx` (62), `DayBody.tsx` (56); `DaySearchApi` in `api/orders.ts`; Shell/App reichen `daySearchApi` durch — 2026-10-22 ✔ · **D1:** 56/56 grün, `pnpm demo` 23 grün; neu `schemas/http/history-reads.ts` (70), `core/order-history.ts` (113), Route `GET /orders/:id/history`, Such-Drossel 30/min (`searchThrottle`, ADR 0036 D2), `demo-history.ts` (142), `demo-fixtures.ts` (77); ein Testaufbau-Fehler (doppelte Bestellnummer) vom `tdd-guide` korrigiert — 2026-10-22 ✔ · **D2:** 108/108 + E2E 64/64 grün, `pnpm check` grün (1.836 Unit, 1.073 DB); D2.0 `orders/detail-content.tsx` (142; `OrderDetailSheet` 546 → 412), neu `today/TodaySheet.tsx` (291), `HistoryList.tsx` (44), `history-labels.ts` (61), `use-today-sheet.ts` (89); `Shell`/`App` reichen `orderHistoryApi` durch; 429 als `rate_limited` — 2026-10-22 ✔
- [x] 4 · Prüfen — **A:** sieben Prüfer ohne Vorwissen (`code-reviewer`, `tenant-isolation-guard`, `database-reviewer` mit EXPLAIN-Messung ~400 Bestellungen/Tag + 1 Jahr Verlauf, `security-reviewer`, `compliance-guard`, `type-design-analyzer`, `silent-failure-hunter`), Blocker: keine; 20 Befunde behoben (u. a. Suche trifft auch `incomplete` + `truncated`; `invalid_list_row`/`open_with_end_event` statt 500 bzw. stillem Überschreiben; Suchgrenze von der Route; tote Doppelregel entfernt; F-Verweise + Trace-Muster; Tenant-Bindung der Joins; doppelter Join weg); drei Nachchecks sauber, Nachmessung schneller (Liste −24 % Buffers, Suche 4,2 ms) — 2026-10-22 ✔ · **B:** fünf Prüfer ohne Vorwissen (`code-reviewer`, `react-reviewer`, `a11y-architect`, `silent-failure-hunter`, `compliance-guard`); **ein Blocker** (`a11y-architect`: gewählter Filter nur über Farbe erkennbar, ~1,2:1 — Ursache im Design-System) lokal behoben (Häkchen + fett + Ink-Rahmen 11–17:1, Design-System-Folgeauftrag); 26 weitere Befunde behoben (u. a. gescheitertes Neuladen hält die Liste, Fokus nach „Erneut versuchen“, „Lädt …“ + Ansage, Zurück-Taste auf Anmeldeseite, „Vortag“ nur für den Vortag, Doppelansage, Spaltenbreiten, forced-colors); zwei Nachchecks sauber — 2026-10-22 ✔ · **C:** sechs Prüfer ohne Vorwissen (`code-reviewer`, `react-reviewer`, `a11y-architect`, `security-reviewer`, `silent-failure-hunter`, `compliance-guard`), kein Blocker; ~30 Befunde behoben (u. a. Inlandsformat „030 …“/„(0)“ findet „+49 30 …“ (F11), Suche wiederholt sich nach Neuladen, Ansage entprellt und mit Hinweisen, veraltete Antwort bei A→B→A, `redirect: 'error'` für alle POSTs, Ziffern-Regel aus `@fluvo/schemas`); zwei Nachchecks sauber — 2026-10-22 ✔ · **D1:** sieben Prüfer ohne Vorwissen (`code-reviewer`, `tenant-isolation-guard`, `database-reviewer` mit EXPLAIN 0,04 ms, `security-reviewer`, `compliance-guard`, `type-design-analyzer`, `silent-failure-hunter`), kein Blocker; 13 Befunde behoben (u. a. `omitted` + `skipped`/`degraded` statt stillem Auslassen, Drossel je Gerät + Deckel je Mandant 300/min + `Retry-After`, gemeinsamer `throttlePreHandler`, Verlauf-Schema als diskriminierte Union, Erschöpfungstest der Positivliste, `actorKindOf` im Schema-Paket); zwei Nachchecks sauber — 2026-10-22 ✔ · **D2:** fünf Prüfer ohne Vorwissen (`code-reviewer`, `react-reviewer`, `a11y-architect`, `silent-failure-hunter`, `compliance-guard`); **ein Blocker** (`silent-failure-hunter`: nach Ablauf der 429-Wartezeit „Keine Bestellung“ ohne Suche) behoben (Wiederholung nach Ablauf); ~30 weitere Befunde behoben (Fokus-Einschluss als gemeinsames `focus-trap.ts` auch fürs Übersichtsblatt, Fokus-Übergabe beim Neuladen via Dialog-Prüfung, Schließen über `history.state`, Wächter-Regex enger + Erschöpfung zurück, Hinweistext je Endzustand (F12), leerer Verlauf = „bitte melden“, forced-colors-Rand im Baustein, `Retry-After` 1…300); drei Nachchecks + Mini-Runde sauber — 2026-10-22 ✔
- [x] 5 · Verifizieren — **A:** `pnpm check` grün von Jarvis selbst (1.427 Unit, 1.039 DB), `pnpm demo` 22 grün, `pnpm audit --prod` ohne Befund, keine Geheimnisse, alte Tests nur ergänzt (+179/−0), keine Migration — 2026-10-22 ✔ · **B:** `pnpm check` grün von Jarvis selbst (1.584 Unit, 1.039 DB), `pnpm test:e2e` 44/44 (14 Heute-Fälle inkl. axe hell/dunkel, Fehlerfläche, Tastatur, 320/360 px, Tippziele 52 px), `pnpm audit --prod` ohne Befund, kein `console`, alte Tests nur wegen geänderter Anforderung angepasst (Heute/Fuß = Link) — 2026-10-22 ✔ · **C:** auf `main`-Basis: `pnpm check` grün von Jarvis selbst (1.697 Unit, 1.039 DB), `pnpm test:e2e` 55/55 (20 Heute-Fälle inkl. Request-Mitschnitt: Begriff in keiner URL, nicht in Speicher/`history.state`), `pnpm audit --prod`: **1 low in `fastify` 5.12.2–5.12.5 (GHSA-389g-gv7q-r4x8), nicht aus dieser Scheibe — Aktualisierung auf ≥ 5.12.6 nur auf Ansage** — 2026-10-22 ✔ · **D1:** `pnpm check` grün von Jarvis selbst (1.458 Unit, 1.073 DB), `pnpm demo` 23 grün, alte Tests nur ergänzt (+114/−0), Audit: nur der bekannte fastify-low — 2026-10-22 ✔ · **D2:** `pnpm check` grün von Jarvis selbst (1.863 Unit, 1.073 DB), `pnpm test:e2e` 74/74 (38 Heute-Fälle), alte Tests nur ergänzt (+639/−2: ein Testname, Wächter enger), kein `console` — 2026-10-22 ✔
- [x] 6 · Vorführen und Sichern — **A:** Vorführung (`pnpm demo` 22) von Sirat abgenommen 2026-10-22, Commit/PR angesagt (PR #16) ✔ · **B:** Vorführung am Rechner (http://localhost:4178/heute, hell/dunkel/360 px) von Sirat abgenommen 2026-10-22, Commit/PR angesagt (PR #19) ✔ · **C:** Vorführung der Suche am Rechner von Sirat abgenommen 2026-10-22, Commit/PR angesagt (PR #20) ✔ · **D1:** Vorführung (`pnpm demo` 23) von Sirat abgenommen 2026-10-22, Commit/PR angesagt (PR #21) ✔ · **D2:** Vorführung des Detailblatts am Rechner von Sirat abgenommen 2026-10-23, Commit/PR angesagt (PR #22) ✔ — alle PRs gemergt (`main` = be87d3e). **Sichern** 2026-10-23 (`doc-updater`): AP, Epic AP-060, Übersicht, Roadmap, offene Fragen (Q72-Ergänzung, Q73 neu, Q52/Q63-Ergänzungen), ADR 0038 (vorgeschlagen), Nachträge ADR 0034/0036, Datenwörterbuch, FA-16, `entwicklung.md`, Skills `fluvo-offline-pwa`, `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-accessibility`, `fluvo-compliance` ✔ · `docs/code-uebersicht.md` zieht `code-erklaerer` im selben `/handoff` nach (nicht Teil dieser Nachführung)

## Braucht von Sirat

- ~~Freigabe des Plans~~ — Sirat hat am 2026-10-22 angesagt, ohne Freigabe zu bauen. Offene Fachfragen werden einzeln gestellt.

## Reste und Folgearbeit (aus den Prüfungen, nicht Teil dieser Scheibe)

- **Q70 (neu):** Rufnummern nicht E.164-normalisiert — vor der Privacy-Scheibe entscheiden (`compliance-guard`, AP-072 A).
- **Q43-Nachtrag:** Tagesgrenze in der Umstellungsstunde liefert falsche Tageszuordnung (`database-reviewer`, gemessen) — Validierung ablehnen lassen.
- **Q52-Nachtrag:** Suche ohne Drossel; rollengebundene Suche, sobald Rollen ohne Rufnummern-Recht kommen (`security-reviewer`).
- **Typ-Design (W1, `type-design-analyzer`):** `DayOrderListItem`/`DoneOrderListItem`/`OrderDetail` lassen Status × Endzeit × Grund statisch zu, nur die Laufzeit (Refinements) schließt sie aus → Umbau auf diskriminierte Union aus vier Varianten (offen · geliefert/übergeben · storniert · nicht abgeholt), betrifft auch bestehende Lesewege → eigene kleine Scheibe durch `architect`, nicht in AP-072.
- **Kern-Doppelregel K3:** `CANCEL_REASONS`/`UNPAID_REASONS` + `reasonMismatch` im Kern wiederholen `refineEndState` im Schema → eine reine Funktion `endStateProblem()` aus `packages/schemas` für beide (mit W1 erledigt).
- **DB-Hinweis:** Planer schätzt für die äußere Ebene `rows=1` statt ~400 (OR-Filter über `lateral`); heute folgenlos, bei Wachstum erneut messen.
- **Design-System (Scheibe B, `a11y-architect` B1/W6):** „gewählt“ in `.seg`/`.chips`/`.piece` und „aktuelle Ansicht“ in der Leiste (`bausteine.css`) sind nur über eine minimal hellere Fläche erkennbar (~1,1–1,25:1; WCAG 1.4.11/1.4.1). Auf „Heute“ lokal behoben (Häkchen + fett + Rahmen ≥ 3:1). **Folgeauftrag an das Design-System „fluvo Fokus“:** Zustand „gewählt/aktuell“ ohne Farbe kennzeichnen, dunklere Sky-Stufe im hellen Thema, neue Paare in `kontrast.mjs` — Sirats Entscheidung (ADR 0032).
- **Lade-Logik doppelt** (`today/use-day-orders.ts` ≈ `OrdersView`-Laden): gemeinsamer Hook `useListLoader` als eigene kleine Scheibe (wie AP-074), sobald AP-067 das Laden der Übersicht ohnehin anfasst.
- **Q71 (neu):** AI Act Art. 50 — Kennzeichnung „· KI“ gegenüber Personal/auf Bons (Anwaltsfrage, niedrig).
- **Wortlaut-Frage an Sirat:** `ended_unpaid` erscheint als „Nicht abgeholt oder nicht zugestellt“ (Übersicht), „Nicht abgeholt oder zugestellt“ (Filter) und „Beendet ohne Übergabe“ (Grund „sonstiges“, Prototyp) — einen Wortlaut festlegen.
- **Handy-Kopf (vorbestehend, nicht Scheibe B):** Die drei „Bald“-Knöpfe „Lieferung · Abholung · Mitnehmen“ im Kopf überlappen bei 360 px (auch in der Übersicht) — gehört zur Scheibe „Neue Bestellung“.
- ~~**D2 muss (aus D1-Prüfung):**~~ **in D2 erledigt** (Zustand `rate_limited` mit Wartezeit aus `Retry-After`, Hinweis „Verlauf unvollständig“, Schlüssel je Eintrag) — ursprünglich: 429 der Rufnummern-Suche als eigenen Zustand zeigen („Suche nach Rufnummer kurz gebremst, in einer Minute erneut“, `Retry-After` beachten; lokale Treffer bleiben) — heute macht `failureFor` daraus `error`; `omitted` des Verlaufs als Hinweis „Verlauf unvollständig: n Einträge“ anzeigen; Verlaufseinträge brauchen einen stabilen React-Schlüssel (Index ist bei reiner Anfüge-Liste tragbar).
- **Q72 (neu):** keine Obergrenze für Geräte/Sitzungen je Restaurant → Dienstverweigerung über den globalen Drossel-Deckel möglich; D1 zieht Deckel je Mandant ein (`tenant-isolation-guard`, `security-reviewer`).
- **Q10-Nachtrag:** Verlauf mit Akteur-Art und Uhrzeit als mögliche Beschäftigtenkontrolle — Anwaltsfrage (`compliance-guard`).
- **Typ-Design D1:** Verlauf-Schema als diskriminierte Union umgesetzt (W1 aus A für den neuen Leseweg); die Regel „Grund passt zur Art“ steht in Listen/Detail weiterhin doppelt (`refineEndState`, `reasonMismatch`) → mit der Union-Scheibe für die Listen zusammenlegen; `tenant_end_reason:<uuid>` wird im Verlauf wie in Listen/Detail ausgelassen.
- **Wackeltest behoben (in D1):** `logger-no-pii.db.test.ts` strich vor der Prüfung nur `time`, nicht `responseTime` — die Antwortdauer kann zufällig die Test-PIN „4242“ enthalten (CI von PR #20 einmal rot, 2026-10-22). Helfer `withoutTime` entfernt jetzt beide Felder; Erwartungen unverändert.
- **Übersichtsblatt nachziehen (aus D2-Prüfung, nicht Teil von D2):** `OrderDetailSheet.tsx` prüft „offen“ dreimal fest gegen `'received'` statt `OPEN_STATES` (bricht beim nächsten offenen Zustand); `<aside role="dialog">` → `<div role="dialog">`; Fokus-Einschluss kommt mit D2 als gemeinsames `focus-trap.ts` auch dorthin. → kleine Scheibe „Dialog-Rahmen `SheetFrame`“ (Schleier, Escape nur bei `top`, Fokus, Einschluss, `inert`) für beide Blätter + gemeinsamer Adress-Hook (`?order=` öffnen/schließen/`popstate`) — `react-reviewer`/`code-reviewer` D2.
- **Kleine Reste:** `session-reads.ts` prüft `timezone` nur als String (keine IANA-Prüfung wie `tenant.ts`) → kaputte Zeitzone würde beim Rendern werfen; alte Verlaufseinträge der vorigen Person bleiben nach Sitzungswechsel im Browser-Verlauf (gleicher Mandant, nur IDs); Vorleser-Durchgang (NVDA/VoiceOver), 200 % Zoom und Graustufen am echten Tablet nur von Hand — vor der Pilot-Vorführung.

## Ergebnis

**Fertig (geprüft) am 2026-10-23.** Die Annahme hat einen zweiten Reiter „Heute“ mit allen Bestellungen des Geschäftstags (heute angelegt ∪ heute beendet, F1), Anzahlen-Filter, Art-Filter, Suche und Detailblatt mit Verlauf. Keine Tagessumme für die Annahme (Sirat 2026-10-19, AP-044). Gebaut in fünf Scheiben, je Scheibe Phasen 2–6:

| Scheibe | PR | Inhalt | Wichtigste Befunde der Prüfung |
|---|---|---|---|
| A | #16 | Server: `GET /api/orders?view=day`, `POST /api/orders/search { phone_suffix }` → `{ order_ids, truncated }`; Kern `day-orders.ts`, `phone-suffix-search.ts`, `order-list-rows.ts` (aus `order-reads.ts` ausgelagert); Demo 22 | Suche trifft auch `incomplete` und beachtet `truncated`; unmögliche Zeilen als `invalid_list_row`/`open_with_end_event` statt 500 oder stillem Überschreiben; Joins zusätzlich an `tenant_id` gebunden; EXPLAIN bei ~400 Bestellungen/Tag + 1 Jahr Verlauf ohne Seq Scan, Suche 4,2 ms |
| — | #17 | Wackeltest `logger-no-pii`: `responseTime` konnte die Test-PIN enthalten, Helfer entfernt jetzt beide Zeitfelder | — |
| B | #19 | App: Reiter „Heute“ mit Pfad-Navigation `/` ↔ `/heute` ohne Router, Tabelle, Filter, Laden per Knopf und Tab-Rückkehr (kein Polling, F8), Fuß der Übersicht verweist auf „Heute“ | **Blocker** „gewählter Filter nur über Farbe“ (~1,2:1) lokal behoben (Häkchen + fett + Rahmen ≥ 3:1), Folgeauftrag ans Design-System; gescheitertes Neuladen hält die Liste; Fokus und Ansage nach „Erneut versuchen“ |
| C | #20 | App: Suche lokal (Nummer, Name, Straße/Hausnummer/Ortsteil) plus entprellte Server-Suche nach dem Rufnummern-Ende (ab 3 Ziffern, POST-Body) | Inlandsformat „030 …“/„(0)“ findet „+49 30 …“ (F11); Suche wiederholt sich nach Neuladen; Ansage entprellt, mit Hinweisen; veraltete Antwort bei A → B → A verworfen; `redirect: 'error'` für alle POSTs |
| D1 | #21 | Server: `GET /api/orders/:id/history` (Positivliste der Ereignisse, Akteur nur als Art, `omitted`); Such-Drossel dreistufig; Demo 23 | `omitted` + Log statt stillem Auslassen; Drossel je Gerät + Deckel je Mandant + `Retry-After`; gemeinsamer `throttlePreHandler`; Verlauf als diskriminierte Union mit Erschöpfungstest; EXPLAIN 0,04 ms |
| D2 | #22 | App: `TodaySheet` (Dialog, `?order=<uuid>` auf `/heute`, Zurück-Taste schließt), Verlauf mit Uhrzeit, „In der Übersicht bearbeiten“, Hinweistext je Endzustand (F12); `detail-content.tsx` gemeinsam mit dem Übersichtsblatt | **Blocker** „nach Ablauf der 429-Wartezeit ‚Keine Bestellung‘ ohne Suche“ behoben (Wiederholung nach Ablauf); gemeinsames `focus-trap.ts` auch fürs Übersichtsblatt; Fokus-Übergabe beim Neuladen nur ohne offenen Dialog; leerer Verlauf = „bitte melden“ |

**Zahlen (Stand D2, von Jarvis selbst ausgeführt):** `pnpm check` grün mit 1.863 Unit- und 1.073 DB-Tests; `pnpm test:e2e` 74/74, davon 38 Heute-Fälle; `pnpm demo` 22 und 23 grün; alte Tests nur ergänzt oder wegen geänderter Anforderung angepasst (B: „Heute“ und Fuß sind jetzt Links). Keine Migration, keine neue Abhängigkeit, kein externer Dienst. `pnpm audit --prod`: ein bekannter Low-Befund in `fastify` 5.12.2–5.12.5 (GHSA-389g-gv7q-r4x8), nicht aus diesem AP — Aktualisierung nur auf Ansage.

**Entscheidungen und Fragen:** Bau ohne Planfreigabe auf Sirats Ansage (2026-10-22); F1–F12 gelten als Bau-Vorgaben, bis Sirat anders entscheidet. Technischer Rahmen der Suche als [ADR 0038](../decisions/0038-suche-mit-personendaten-nur-post-body.md) **vorgeschlagen** (wartet auf Sirats Ja, F10); Drossel als Nachtrag zu [ADR 0036](../decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md), Pfad-Navigation als Nachtrag zu [ADR 0034](../decisions/0034-werkzeugkette-web-staff-importregel-oberflaechen.md). Neue Fragen Q70, Q71, Q72; Ergänzungen Q10, Q43, Q52.

**Reste:** wie oben unter „Reste und Folgearbeit“ gelistet; in diesem AP erledigt sind nur „D2 muss“ und der Wackeltest, alles andere bleibt offen (u. a. Typ-Design W1 als diskriminierte Union, Design-System-Folgeauftrag „gewählt ohne Farbe“, Wortlaut `ended_unpaid`, `useListLoader`, Dialog-Rahmen `SheetFrame` für beide Blätter, Hand-Prüfung am Tablet).

**Mini-Retrospektive:** Die Abkürzung „ohne Planfreigabe“ hat getragen, weil jede offene Fachfrage eine umstellbare Vorgabe bekam (F1–F12); zwei Blocker (Farbe als einziges Merkmal, stille Leere nach 429) fanden erst die Prüfer ohne Vorwissen. Der Service-Worker-Cache musste vor Vorführungen zweimal geleert werden (Q63) — die Update-Strategie ist vor der Tablet-Vorführung beim Piloten fällig.
