# AP-060 · Annahme als echte App (apps/web-staff)

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-19 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (Durchstich-Stufe 3, Bauschritt 2 „Manuelle Annahme")
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-19 (je Scheibe erst nach Sirats Freigabe des Plans, Phase 1)
- **Phase:** —
- **Rang:** 2 — Notwendigkeit: erste echte Oberfläche am echten Backend; ohne sie keine Vorführung beim Piloten
- **Epic:** —
- **In Arbeit seit:** 2026-10-19 · **Fertig am:** 2026-12-08

## Ziel

> Als Aushilfe am Tresen melde ich mich am Tablet an, sehe die offenen Bestellungen mit echten Daten, nehme eine Bestellung von Hand auf, ändere oder storniere sie – und eine neue KI-Bestellung erscheint ohne Neuladen oben in der Jetzt-Leiste.

Danach gibt es `apps/web-staff` als React-+-Vite-PWA, die vom echten Fastify-Server ausgeliefert wird und nur über dessen Routen arbeitet. Vorlage für Aussehen und Verhalten ist der abgenommene Prototyp unter `docs/konzept/oberflaechen/prototyp/` (Übersicht, Bestellung von Hand, Anmelden mit Navigationsleiste, Ändern/Stornieren) auf dem Design-System „Fokus" (ADR 0032).

**Vorführung** (Epic): Sirat öffnet am Tablet eine HTTPS-Adresse im lokalen Netz, meldet sich an (Person antippen, PIN), sieht die Übersicht mit erfundenen Testdaten, nimmt eine Bestellung von Hand auf, ändert sie, storniert eine andere — und eine über ein Vorführ-Kommando eingespielte KI-Bestellung erscheint ohne Neuladen oben in der Jetzt-Leiste. Jede Scheibe hat zusätzlich ihre eigene kleine Vorführung.

## Einordnung

- **Berührt:** [FEST] Regeln 2 (Modulgrenze), 3 (ein Eingang `createOrder`), 4 (Zustandsmaschine), 5 (Beträge nur vom Server), 6 (RLS + `withTenant`), 7 (Event-Log nur anfügen), 8 (keine Personendaten in Logs/URLs), 9 (eine Speisekarte) · [STACK] React + Vite als PWA, Live-Updates per WebSocket, Fastify als dauerhafter Server, pg-boss für Jobs (Briefing §4) · ADR 0010 (Quittieren, Restzeit), 0013 (Internetausfall: Papier), 0018 (Kanban), 0022 (Fassungen, Spalten-Grants), 0025 (Cookie `SameSite=Strict`, nur same-origin), 0028 (`pnpm check`), 0032 (Design-System „Fokus"), 0033 (fluvo kassiert nicht) · [OFFEN] Q2, Q8 (Druck), Q50, Q53 (Tablet-Modell), Q62 (Name weich)
- **Roadmap:** Stufe 3 heißt dort „Annahme minimal + Bon-Druck, hängt an R2". Dieses Epic öffnet Stufe 3 **ohne Bon-Druck**; der Druck bleibt bei AP-002 (R2) und folgt als eigene Scheibe.
- **Business Brain:** für den Schnitt nicht gebraucht; nichts daraus in Code oder Doku.
- **Nicht Teil dieses Epics:**
  - Bon-Druck, geänderter Bon, Zwangsdruck nach 2 Minuten (nach AP-002; Druckweg Star TSP143IV über CloudPRNT, ADR 0039 — das Android-Handgerät ist verworfen)
  - Offline-Teil nach ADR 0013 (laufende Bestellungen offline abrufbar, Aktionssperre mit Grund, Offline-Anmeldung) — eigene Scheibe danach
  - Inhaber-Oberfläche „Mitarbeiter und Geräte"; für die Vorführung wird das Tablet über die Testdaten eingerichtet
  - Zugesagte Uhrzeit je Bestellung (`confirmed_minutes`) und ihr Umstellen
  - Zusatzregeln der Handannahme: Name weich mit „Trotzdem anlegen" (Q62; *Name seit 2026-10-27 als Hinweis entschieden und in AP-070*), Gesamtpreis von Hand, „ohne X, dafür Y", Großbestellung, Annahmestopp, „trotzdem liefern", „unter Mindestwert trotzdem", Ortsvorwahl, Testbestellung, gemerkte Kunden, restauranteigene Storno-Gründe
  - Kontakt (Name, Telefon) ändern — bewusst unveränderlich (ADR 0006)
  - Härtung vor dem ersten Betrieb im Internet: Rate-Limit öffentlicher Routen, TLS zur Datenbank (Q32), Fehler-Sichtbarkeit (Q52), Geräte-Erreichbarkeit
  - Küche, Fahrer, Inhaber-Ansichten

## Abnahmekriterien

- [x] `apps/web-staff` läuft in `pnpm check` grün mit, inklusive `.tsx`, DOM-Typen, Lint für React und Barrierefreiheit sowie einem Ende-zu-Ende- und axe-Lauf gegen den echten Server. — in jeder GitHub-Kette (`ci.yml`); Ende-zu-Ende und axe in `e2e.yml`, wöchentlich und bei passenden Pull Requests
- [x] `apps/web-staff` importiert nur `@fluvo/schemas`, nie `@fluvo/core` oder `@fluvo/db` — von dependency-cruiser erzwungen und mit Negativtest belegt. — `module-boundary.test.ts`; der Negativtest nennt nur `@fluvo/core`, für `@fluvo/db` greift dieselbe Regel
- [x] Jede neue Route, jeder neue Live-Kanal und jede neue Abfrage hat einen Zwei-Tenant-Test gegen echtes Postgres als Rolle `fluvo_app`. — je Scheibe, z. B. `orders-reads`, `menu-routes`, `delivery-routes` und `live-stream-routes` (`.db.test.ts`)
- [x] Kein Personendatum (Name, Rufnummer, Adresse, Freitext) steht in Logs, Fehlermeldungen, URLs oder Live-Meldungen; Beträge, Summen, Status, Liefergebiet und Zeiten kommen nur vom Server. — `logger-no-pii.db.test.ts`, `live-stream-routes.db.test.ts`, `orders-preview.db.test.ts`
- [x] `tokens.css` und `bausteine.css` sind die einzige Quelle für Farben und Bausteine im Code, nicht abgeschrieben; Nunito lädt ohne fremden Server. — `design-system.test.ts`, `fonts.test.ts`
- [x] Das Tablet erreicht den Server über HTTPS: Sitzungs-Cookie wird gesetzt, Service Worker registriert. — am Tablet angemeldet und bestellt 2026-11-17 (AP-156); Service Worker in `e2e/shell.spec.ts`
- [ ] Sirat hat die Epic-Vorführung auf dem Tablet gegen den echten Server mit Testdaten bestätigt. — nicht festgehalten: nur die einzelnen Scheiben sind bestätigt, nicht der ganze Ablauf am Tablet samt KI-Bestellung ohne Neuladen; braucht Sirat

## Scheiben

Reihenfolge nach Prüfung durch `planner`, `architect` und einen Vollständigkeits-Kritiker (2026-10-19). Höchstens eine Scheibe ist gleichzeitig im Bau (ADR 0018). Die Nummern AP-060 bis AP-079 sind für dieses Epic reserviert, weil parallel Prototyp-APs ab AP-043 entstehen.

| # | AP | Titel | Größe | Baut auf | Vorführung |
|---|---|---|---|---|---|
| 1 | [AP-040](AP-040-kassieren-stilllegen.md) | Kassieren stilllegen (ADR 0033) — **fertig (geprüft) 2026-10-19**, Commit `6cadb9f` | S | — | `pnpm demo` Schritt 14: Kassier-Routen abgelehnt, Abholung ohne Geld übergeben, Tagesabschluss ohne Mitarbeiter-Abschluss — von Sirat bestätigt |
| 2a | [AP-061](AP-061-web-staff-geruest.md) | App-Gerüst, Werkzeuge, Design-System eingebunden — **fertig (geprüft) 2026-10-19**, Commit `c07f520` | M | — | gestylte, leere fluvo-Shell im Browser, hell und dunkel; `pnpm check` grün mit erstem React-Test |
| 2b | [AP-062](AP-062-betriebsschale-testdaten.md) | Betriebsschale: Server, HTTPS fürs Tablet, Testdaten, Ende-zu-Ende-Tests | M | 2a | Tablet öffnet die HTTPS-Adresse und sieht die Shell vom echten Server; Testdaten-Kommando |
| 3 | AP-063 (reserviert) | Anmelde-Leseweg: Personen je Gerät, „wer ist angemeldet" | M | 1 | `pnpm demo`: Personen nur des eigenen Restaurants, unbekanntes Gerät abgewiesen |
| 4 | AP-064 (reserviert) | Anmelden (Oberfläche) mit Navigationsleiste | M | 2a, 2b, 3 | am Tablet anmelden, falsche PIN, Sperre, fremdes Gerät, abmelden |
| 5 | AP-065 (reserviert) | Übersicht-Leseweg: offene und erledigte Bestellungen, Detail | L | — | `pnpm demo`: Listen offen/erledigt mit echten Feldern, fremdes Restaurant taucht nie auf |
| 6 | [AP-066](AP-066-uebersicht-oberflaeche.md) | Übersicht (Oberfläche): Spalten, Detail, Kopf — inkl. Statuswechsel, Storno/„Nie abgeholt" (aus 11 vorgezogen), Personenwechsel | L | 2a, 2b, 4, 5 | am Tablet Bestellungen in Spalten, Statuswechsel mit Rückfrage, Blatt mit Storno/„Nie abgeholt", Detail mit Positionen und Adresse |
| 7 | [AP-067](AP-067-live-meldung.md) | Live-Meldung neuer und geänderter Bestellungen, Jetzt-Leiste — kommt mit dem KI-Modul (Sirat 2026-11-05) | L | 5, 6 | KI-Bestellung erscheint ohne Neuladen oben, mit Ton; zweites Tablet zieht mit |
| 8 | [AP-068](AP-068-quittieren.md) | Quittieren (Merkmal, nicht Zustand) — vorgezogen vor 7 (Sirat 2026-10-21) — **fertig (geprüft) 2026-10-21**, Server PR #13 auf `main`, App-Teil als PR eingereicht; Vorführung ohne zweites Tablet (kommt mit 7) | M | 5, 6 | Quittieren nimmt die Bestellung aus der Spalte, auf beiden Tablets |
| 9 | [AP-069](AP-069-handannahme-leseweg.md) | Leseweg Bestellung von Hand: Karte, Suche, Straßen, Orte, Vorschau — **fertig (geprüft) 2026-10-27**, vier Teil-Scheiben C, D, A, B, PRs #25, #26, #27, #28 gemergt | L | — | `pnpm demo` Abschnitte 24–26: Karte, Treffer, Orte, Straßenvorschläge, Liefergebiet und Summe vom Server — von Sirat je Teil-Scheibe bestätigt |
| 10 | [AP-070](AP-070-handannahme-oberflaeche.md) | Bestellung von Hand (Oberfläche) gegen `createOrder` — **in Arbeit**; Teil A (Seite „Neue Bestellung“ ohne Anlegen) von Sirat am 2026-10-28 angenommen, Anlegen ab Teil B | L | 2a, 2b, 4, 6, 9 | Lieferung von Hand aufnehmen, Summe live, anlegen |
| 11 | [AP-071](AP-071-bestellung-aendern.md) | Angelegte Bestellung ändern, reine Adressänderung; Storno steht schon, Nachdruck-Entscheidung kommt mit dem Druck — **fertig (geprüft) 2026-11-06**, PR #87 | M | 6, 10 | Gericht tauschen, Summe vom Server, Verlauf zeigt die Änderung |
| 12 | [AP-072](AP-072-heute-seite.md) | Heute: alle Bestellungen des Tages (Seite nach AP-044) — ersetzt den Umschalter „Erledigt heute" aus 6 — **fertig (geprüft) 2026-10-23**, fünf Teil-Scheiben A–D2, PRs #16, #19, #20, #21, #22 gemergt | M | 5, 6 | am Rechner die Heute-Seite mit allen Bestellungen des Tages, Suche nach Rufnummern-Ende, Detailblatt mit Verlauf — von Sirat je Teil-Scheibe abgenommen |
| 8b | [AP-074](AP-074-ordersview-hook-umbau.md) | Übersicht entflechten: Befehlslogik aus `OrdersView.tsx` in Hooks (reiner Umbau, eingeschoben 2026-10-21) — **fertig (geprüft) 2026-10-22**, PR #15 | S | 6, 8 | grüner Lauf ohne geänderten Test, `OrdersView.tsx` 915 → 402 Zeilen |
| 8c | [AP-073](AP-073-zeitwahl-handbestellung.md) | Zeitwahl in der Bestellung von Hand: Dauer oder Vorbestellung (neu zugeschnitten 2026-11-05, KI-Teil später) — **fertig (geprüft) 2026-11-06**, PR #90 | M | 10 | Dauer wählen oder Vorbestellung anlegen, Fälligkeit vom Server |
| 13 | [AP-085](AP-085-restaurant-anmeldung-bereichswahl.md) | Restaurant-Anmeldung, Bereichswahl, Logo-Weg (Auftrag Sirat 2026-11-05) — **fertig (geprüft) 2026-11-06**, PR #89 | L | 4 | Restaurant anmelden, Bereich wählen, Logo führt zurück |
| 14 | [AP-093](AP-093-app-update-tablet.md) | Neue App-Fassung kommt aufs Tablet (Q63) — **fertig (geprüft) 2026-11-06**, PR #86 | S | 2a | neue Fassung übernommen, offene Eingabe bleibt |

### Stand der Lieferungen (2026-10-27)

Fertig (geprüft) und gemergt sind 18 Lieferungen; 1–8 sind AP-040, AP-061, AP-062, AP-063, AP-064, AP-065, AP-066, AP-068 (je eigene AP-Datei). Seit dem letzten Stand dazugekommen:

| Lieferung | AP / PR | Ein Satz |
|---|---|---|
| 9 | [AP-074](AP-074-ordersview-hook-umbau.md) · PR #15 · 2026-10-22 | Befehlslogik der Übersicht in `use-order-commands`/`use-command-lock`/`use-command-focus` verschoben, ohne einen Test zu ändern; Handler sind über Refs referenzstabil. |
| 10 | [AP-072](AP-072-heute-seite.md) A · PR #16 · 2026-10-22 | Server-Lesewege Tagesliste (`GET /api/orders?view=day`) und Suche nach dem Rufnummern-Ende (`POST /api/orders/search`, Antwort nur IDs). |
| 11 | AP-072 B · PR #19 · 2026-10-22 | Reiter „Heute“ in der App mit Pfad `/heute`, Tabelle, Anzahlen- und Art-Filter. |
| 12 | AP-072 C · PR #20 · 2026-10-22 | Suche nach Nummer, Name, Straße in der App, Rufnummern-Ende entprellt am Server. |
| 13 | AP-072 D1 · PR #21 · 2026-10-22 | Server-Leseweg Verlauf einer Bestellung (`GET /api/orders/:id/history`, Akteur nur als Art) und dreistufige Such-Drossel. |
| 14 | AP-072 D2 · PR #22 · 2026-10-23 | Detailblatt auf „Heute“ mit Verlauf; offene Bestellungen gehen per „In der Übersicht bearbeiten“ in die Übersicht. |
| 15 | [AP-069](AP-069-handannahme-leseweg.md) C · PR #25 · 2026-10-26 | Eine Rechnung `quoteOrder` + Urteil `createOrderVerdict` für Anlegen und Vorschau ([ADR 0040](../decisions/0040-quoteorder-eine-rechnung.md)). |
| 16 | AP-069 D · PR #26 · 2026-10-26 | Vorschau `POST /api/orders/preview`: Zone, Gebühr, Mindestwert, Lieferzeit und Summe vom Server, Ablehnungen als Ergebnis, gedrosselt. |
| 17 | AP-069 A · PR #27 · 2026-10-26 | Speisekarte zum Bestellen `GET /api/menu` und Artikelsuche `POST /api/menu/search`; Fehlpflege fällt einzeln als Pflege-Hinweis heraus. |
| 18 | AP-069 B · PR #28 · vorgeführt 2026-10-26 | Orte des Liefergebiets `GET /api/delivery-places` (Name abgeleitet) und Straßenvorschläge `POST /api/streets/search` (Präfix nur im Body, ADR 0038). |

**Bau-Kette (Sirat 2026-11-05):** Die Pakete laufen nacheinander ohne weitere Freigabe, je Paket alle Prüfungen, Commit, Push, PR gegen `main`. Jeder Zweig baut auf dem vorherigen auf. Vorführungen werden gesammelt, bis dahin bleibt das Paket „freigegeben (gebaut, PR …)“. Sirat merged.

| # | AP | Bauzeit (Schätzung) | Wichtig |
|---|---|---|---|
| 1 | [AP-093](AP-093-app-update-tablet.md) App-Fassung aufs Tablet | 1–2 Std | vor dem Piloten |
| 2 | [AP-071](AP-071-bestellung-aendern.md) Bestellung ändern | 3–5 Std | vor dem Piloten |
| 3 | [AP-075](AP-075-positionen-bearbeiten.md) „Ohne“ | 3–5 Std | hoch |
| 4 | [AP-073](AP-073-zeitwahl-handbestellung.md) Zeitwahl | 5–7 Std | vor dem Piloten |
| 5 | [AP-085](AP-085-restaurant-anmeldung-bereichswahl.md) Anmeldung, Wahl, Logo | 5–7 Std | vor dem Piloten |
| 6 | [AP-094](AP-094-inhaber-zutaten-ausgleich.md) Inhaber: Zutaten | 4–6 Std | hoch |
| 7 | [AP-092](AP-092-bestellungen-offline-lesen.md) Offline lesen | 3–5 Std | vor dem Piloten |
| 8 | [AP-076](AP-076-db-verbindung-verwerfen.md) Datenbank-Verbindungen | 1–2 Std | vor dem Internet-Betrieb |
| 9 | [AP-090](AP-090-kleinbefunde-pruefung.md) Kleinbefunde | 2–3 Std | vor dem Internet-Betrieb |

Grundlage: Abstand der Commits vom 3./4. November, eine Scheibe von PR-Größe brauchte rund 1–2 Stunden. Die Kette hält an bei: rotem Wächter-Blocker, [FEST]-Berührung, neuer Abhängigkeit oder neuem externen Dienst.

**Stand 2026-11-06:** 1–8 fertig (geprüft), PRs #85–#92, von Sirat gesammelt vorgeführt am 2026-11-06. Abweichend vom WIP-Limit liefen bis zu vier Pakete gleichzeitig in eigenen Kopien, und Jarvis hat die grünen PRs selbst gemergt (Sirat 2026-11-05: „Du mergst“); die Ausnahme gilt nur für diese Kette. Offen ist 9.

**Mit dem KI-Modul, vorher nicht beachten:** AP-067 Live-Meldung und das Druck-Modul (AP-087, Vorschlag in PR #70) samt AP-086 Nachdruck; damit wartet auch der KI-Teil des Ziel-Satzes und der Epic-Vorführung oben. Offline-Lesen ist AP-092. **Pilot-Vorführung durchgeführt** (Angabe Sirat 2026-10-26; Stand: Anmeldung, Übersicht, Quittieren, Heute). Rückmeldungen des Piloten werden als Fragen oder APs aufgenommen, sobald Sirat sie mitteilt. Nächste Vorführung beim Piloten nach der Bestellung von Hand (AP-070; die Lesewege aus AP-069 stehen seit 2026-10-27). Vorher klären: Q63 (Service-Worker-Update), Q64 (zweites Gerät im WLAN), Q53 (reales Gerät), Q69 (Bestellnummern), Vorleser-Durchgang und 200 % Zoom am Tablet.

**Was gegenüber Sirats Vorschlag anders ist und warum:**

- **Scheibe 3 des Vorschlags (Gerüst + Anmelden + Übersicht) ist in fünf geteilt** (2a, 2b, 4, 5, 6): Sie bündelte drei vorführbare Dinge plus die ganze Werkzeug- und Betriebsgrundlage. Getrennt ist jede Scheibe in wenigen Tagen fertig und für sich vorführbar.
- **Backend-Lesewege kommen als eigene Scheiben vor ihrer Oberfläche** (3, 5, 9): Erst steht der Vertrag mit Zwei-Tenant-Tests, dann baut die Oberfläche darauf. Diese drei Scheiben führt `pnpm demo` vor, die Tablet-Sicht folgt in der nächsten Scheibe.
- **HTTPS fürs Tablet, Testdaten und Ende-zu-Ende-Tests sind ausdrücklich Arbeit in 2b**: Das Sitzungs-Cookie ist `Secure` (`apps/api/src/routes/auth.ts:14`) und Service Worker brauchen HTTPS; ohne das funktioniert keine Tablet-Vorführung. Heute gibt es außerdem keinen laufenden Server (kein `.listen()`), nur `app.inject()` in Tests.
- **Quittieren ist eine eigene Scheibe nach der Live-Meldung** und wird als Merkmal gebaut, nicht als neuer Zustand: Zwei Status für denselben Schritt widersprächen Regel 4. Der Bon-Druck beim Quittieren fehlt, solange AP-002 offen ist. **[Überholt 2026-10-21]:** Die Reihenfolge gilt nicht mehr — Quittieren wurde auf Sirats Ansage **vor** die Live-Meldung gezogen (Scheibe 8 vor 7, [AP-068](AP-068-quittieren.md)). Merkmal statt Zustand und „ohne Bon-Druck" gelten weiter.
- **Die KI-Bestellung für die Vorführung entsteht über `createOrder` mit Kanal `voice`** aus einem kleinen Vorführ-Kommando, nicht durch direktes Schreiben in die Datenbank. So läuft die ganze Kette mit Positionen, Ereignis und Live-Meldung, ohne neue Voice-Route.
- **Die Jetzt-Leiste zeigt das vom Server gerechnete Alter der Bestellung** statt der zugesagten Uhrzeit, weil `confirmed_minutes` nicht Teil des Epics ist. Das ist eine bewusste Abweichung vom Prototyp (ADR 0032, Nachtrag) und wird in Scheibe 6 vorgelegt.

## Lückenliste Backend ↔ Seiten

Gebildet aus den Prototyp-Seiten, AP-039, AP-041, AP-042 und dem Code; jede Zeile von einem zweiten Agenten im Code gegengeprüft (69 bestätigt oder korrigiert, 11 Zeilen aus der Gegenprüfung ergänzt, IDs `N…`). Stand 2026-10-19: **51 fehlen, 18 teilweise, 11 vorhanden.** Jede fehlende oder teilweise Lücke ist genau einer Scheibe zugeordnet oder begründet außerhalb des Epics.

| ID | Seite | Was die Seite braucht | Backend heute | Stand | Scheibe |
|---|---|---|---|---|---|
| L01 | Querschnitt | Abholung/Mitnehmen ohne Geld beenden; keine Kassier-/Schicht-Oberfläche. Die App darf die Kassier-Routen nicht mehr als lebende Funktion ansprechen. | Routen /orders/:id/collect, /shifts, /shifts/:id/settle, /settlements/:id/confirm existieren und funktionieren noch; Übergabe ohne Geld über advanceOrder (received→handed_over) ist schon … | teilweise | 1 · AP-040 |
| L02 | Querschnitt | Die PWA muss ausgeliefert und der Server betrieben werden (lauschender Prozess, Port, Env-Prüfung), damit Sirat am Tablet durchklicken kann. | buildApp() baut nur die Fastify-Instanz, kein .listen(), kein createServer, kein @fastify/static; betrieben nur über app.inject() in Tests/Demo. | fehlt | 2b · AP-062 |
| L03 | Querschnitt | PWA same-origin zum Backend, Cookie geht mit; fremde Herkünfte blockiert. | CORS von Hand und eng: Standard leere Allowlist (same-origin), nur gelistete Origins gespiegelt mit Allow-Credentials+Vary; Methoden POST/GET/OPTIONS, Header nur Content-Type. | vorhanden | 2b · AP-062 |
| L04 | Querschnitt | Session-Cookie am Tablet, bleibt über Reload, auch im LAN. | fluvo_session HttpOnly/Secure/SameSite=strict/path=/, unsigniert (Token selbst 256 Bit, serverseitig als Hash), kein maxAge (Browser-Session); Serverfrist 24 h. | teilweise | 2b · AP-062 |
| L05 | Querschnitt | Schutz zustandsändernder POSTs (createOrder, amend, cancel, Quittieren). | Kein expliziter CSRF-Schutz (kein Token, keine Origin-Prüfung); SameSite=strict fängt die meisten Fälle ab. | teilweise | 4 · AP-064 |
| L06 | Querschnitt | XSS-/Injection-Härtung der Browser-App vor dem ersten Release. | Keine Content-Security-Policy; gesetzt sind nur nosniff, X-Frame-Options:DENY, Referrer-Policy:no-referrer, Cache-Control:no-store. | fehlt | 2b · AP-062 |
| L07 | Querschnitt | Öffentliche Endpunkte (Login, /invitations/redeem) gegen Missbrauch gedrosselt. | Nur Konto-/Geräte-Sperre (5 Versuche/5 min) am Login; kein IP-Rate-Limit, entgegen security.md. | teilweise | nicht im Epic: Härtung vor Betrieb |
| L08 | Querschnitt | Einheitliche, personenfreie Fehlerantworten zum Anzeigen (400/401/403/404/409/423), ohne Request-Echo. | Zentrale Übersetzung in http-result.ts; 423=Sperre, 409=fachliche Ablehnung mit Codes/IDs, 401 generisch; keine Antwort spiegelt Request-Inhalt. | vorhanden | 4 · AP-064 |
| L09 | Querschnitt | Client erzeugt idempotency_key für createOrder/amend, hält ihn bei Wiederholung stabil; changed:false als Erfolg behandeln. | idempotency_key im Body (nicht Header), Pflicht bei createOrder/amendOrder, optional bei advance/cancel; Format eng/personenfrei. | vorhanden | vorhanden, genutzt in 10 · AP-070 |
| L10 | Querschnitt | Dauerhafter Geräte-Bezug nach dem Login (für Personenliste je Gerät und 'Gerät nicht eingerichtet'). | Gerät weist sich nur beim Login über device_token im Body aus; danach trägt der Browser nur das Session-Cookie (serverseitig an device_id gebunden), kein dauerhafter Geräte-Header/-Cookie. | teilweise | 2b · AP-062 |
| L11 | Querschnitt | Zwei Restaurants mit Karte/Artikel/Straßen/Personen+PIN/Gerät und echten Bestellungen (auch Kanal voice) zum Durchklicken. | Seed-Helfer und Demo-Lauf vorhanden: resetDatabase, seedTenant, seedMenuTree, seedOrderableItem, seedUser/seedDevice, importStreets; Testdaten erfunden/gekennzeichnet. | teilweise | 2b · AP-062 |
| L12 | Querschnitt | React+Vite-App muss in pnpm check mitlaufen (typecheck/lint/depcruise/format/test/test:db). | tsconfig schließt nur apps/**/*.ts ein, lib ES2022 ohne DOM, types:[node]; eslint matcht nur *.ts(m/c)ts, keine React-/jsx-a11y-Regeln; depcruise hat keine apps/*-Regel und Extensions ohne … | fehlt | 2a · AP-061 |
| L13 | Querschnitt | React, Vite-Build, PWA-Grundgerüst, Komponenten-/E2E-/a11y-Tests. | react/react-dom = 0 Treffer im Lockfile; @vitejs/plugin-react, vite-plugin-pwa, @testing-library/react, jsdom/happy-dom, @playwright/test, axe-core/jsx-a11y fehlen; Vite nur transitiv über … | fehlt | 2a · AP-061 |
| L14 | Querschnitt | Schrift Nunito ohne externen Abruf (DSGVO), self-hosted. | Keine Font-Dateien im Repo/Build; Design-System fordert selbst gehostetes Nunito. | fehlt | 2a · AP-061 |
| L15 | Querschnitt | tokens.css und bausteine.css aus docs/konzept/oberflaechen/design-system direkt einbinden, nicht abschreiben (eine Quelle der Wahrheit). | Einbindeweg nicht entschieden; Vite beschränkt fs-Serving auf die Projektwurzel (server.fs.allow); docs/** ist aus Lint/Format ausgenommen. | fehlt | 2a · AP-061 |
| L16 | Querschnitt | apps/web-staff darf @fluvo/schemas (Zod/Typen), aber nicht @fluvo/core/@fluvo/db importieren (core zieht pg). | Keine depcruise-Regel schränkt Importe von apps/* ein; Regel ist nur fachlich/technisch (core→db→pg) begründet, nicht codiert. | fehlt | 2a · AP-061 |
| L17 | Querschnitt | Bon-Druck vom Annahme-Gerät (Quittieren→Bon, Handannahme sofort, geänderter Bon). | Kein Druckweg gebaut; modules/printing nicht vorhanden; Prototyp zeigt Druck nur als Toast. Druckweg entschieden: Star TSP143IV über CloudPRNT (ADR 0039), noch nicht gebaut. | fehlt | nicht im Epic: Druck (nach AP-002) |
| L18 | Querschnitt | Verhalten bei Internetausfall: laufende Bestellungen abrufbar, neue Annahme auf Papier. | ADR 0013 stellt die Offline-Warteschlange zurück (Papier-Betrieb); Service Worker/IndexedDB/Outbox nicht gebaut; Skill fluvo-offline-pwa ist für den Piloten teils überholt (Q55). | fehlt | nicht im Epic: Offline (ADR 0013) |
| L19 | Querschnitt | Sicherer Betrieb vor dem ersten nicht-lokalen Einsatz (DB-TLS, Fehler-Sichtbarkeit). | TLS zur DB und Sentry offen; neue Unterauftragsverarbeiter/Abhängigkeiten. | fehlt | nicht im Epic: Härtung vor Betrieb |
| L20 | Anmelden und Gerät | Person + PIN anmelden, Erfolg liefert Rolle und offene Schicht + Session-Cookie. | POST /auth/login mit {device_token,user_id,pin}; signIn prüft Gerät→Tenant, PIN gegen Hash, eröffnet Schicht, setzt HttpOnly-Cookie; eine aktive Sitzung je Gerät. | vorhanden | 4 · AP-064 |
| L21 | Anmelden und Gerät | Abmelden/Person wechseln. | POST /auth/logout löscht Cookie immer, beendet Sitzung (end_reason=signed_out); 204. | vorhanden | 4 · AP-064 |
| L22 | Anmelden und Gerät | Sperre nach 5 Fehlversuchen anzeigen (ohne Uhrzeit), 'PIN stimmt nicht' ohne Restversuche; Hinweis bei abgelaufener Sitzung (max 24 h). | MAX_FAILED_ATTEMPTS=5 / 5 min je (Tenant,Gerät) und (Tenant,Person); falsche PIN und unbekanntes Gerät beide 401 generisch; Sperre 423; Sitzungsdeckel 24 h → 401. | vorhanden | 4 · AP-064 |
| L23 | Anmelden und Gerät | Startbildschirm 'Wer arbeitet jetzt?' mit antippbaren Personen (Name, Rolle) für das registrierte Gerät. | Keine Leseroute 'aktive Personen je Tenant/Gerät'; staff-admin.ts hat nur POST /users etc.; signIn verlangt bereits eine user_id. | fehlt | 3 · AP-063 |
| L24 | Anmelden und Gerät | Nach Reload wissen, wer angemeldet ist (Name, Rolle, offene Schicht, seit-Zeit). | Keine Introspektions-Route; Rolle/shift_id kommen heute nur als Login-Antwort; Cookie ist HttpOnly, Client sieht es nicht. | fehlt | 3 · AP-063 |
| L25 | Anmelden und Gerät | Ganzseitiger Hinweis 'Dieses Tablet ist nicht als Annahme-Gerät eingerichtet'. | Am Login bewusst in generisches 401 verschmolzen (device_unknown=invalid_credentials); die eigene Meldung entsteht nur, wenn die (fehlende) Personenliste das Gerät ablehnt. | fehlt | 4 · AP-064 |
| L26 | Anmelden und Gerät | Inhaber richtet das Tablet als Annahme-Gerät ein (unter 'Mitarbeiter und Geräte'). | POST /devices und /devices/:id/revoke existieren (owner-Gate), aber keine Inhaber-Oberfläche/-Fluss; Geräte entstehen bisher über Betreiber-Bootstrap. | teilweise | nicht im Epic: Inhaber · Geräte |
| L27 | Anmelden und Gerät | Offline anmelden (PIN ohne Server). | Bewusst nicht im Piloten: Offline-Anmeldung ruht (Q11/ADR 0013); Client erkennt Verbindung selbst und sperrt Tasten mit Grund. | fehlt | nicht im Epic: Offline (ADR 0013) |
| L28 | Navigation | Untere Navigationsleiste mit den je Rolle/Entitlement sichtbaren Ansichten (heute nur 'Bestellungen'). | Keine Leseroute, welche Ansichten je Rolle sichtbar sind; Prototyp hat die Liste hartkodiert und zeigt keine erfundenen Ansichten. | teilweise | 4 · AP-064 |
| L29 | Navigation | Angemeldete Person im Kopf/Nav (Symbol, Name für Vorleser/Tooltip, 'seit'-Zeit). | Fehlt; gleiche Lücke wie L24 (Cookie HttpOnly, Client sieht Person nicht). | fehlt | 4 · AP-064 |
| L30 | Übersicht | Liste der offenen Bestellungen des Geschäftstags für Jetzt-Leiste und Spalten (Nummer, Art, Kanal, acknowledged, created_at, Name, Summe, Adresszeile, Zone/Zeit). | Keine Lese-/Listenroute; OrderSchema flach; nur schreibende POST-Routen + /health. Indizes (tenant,status) und (tenant,business_date) vorhanden. | erledigt (AP-065/066) | 5 · AP-065 |
| L31 | Übersicht | Liste 'Erledigt heute' (terminale Bestellungen: Nummer, Status, Grund bei Storno, Summe, Endzeit). | Keine Leseroute; Terminalzustände (delivered, handed_over, ended_unpaid, cancelled) stehen fest, aber kein Lesepfad. | erledigt (AP-065/066) | 5 · AP-065 |
| L32 | Übersicht | Eine Bestellung im Detail: Kopf + Positionen der aktuellen Fassung + Positionsnotizen + Kundendetails (inkl. Adresse) + Wellen-Status. | Kein GET /orders/:id; intern wird nur beim Ändern gelesen (amend-order.ts:74). Daten liegen in orders/order_revisions/order_items/order_item_notes/order_customer_details bereit. | erledigt (AP-065/066) | 5 · AP-065 |
| L33 | Übersicht | Lieferadresse (Straße, Hausnummer, PLZ/Ort, Ortsteil, Etage) in Jetzt-Leiste, Zeile und Detail. | delivery_*-Spalten existieren in order_customer_details, aber OrderCustomerDetailsSchema führt sie bewusst nicht ('kein Lesepfad für die Adresse'). SELECT-Grant auf die Tabelle vorhanden. | erledigt (AP-065/066) | 5 · AP-065 |
| L34 | Übersicht | Im Detail je Position: Artikel-Nummer und Positionsnotiz. | OrderItemSchema hat quantity/Name/Variante/options/line_total, aber kein item_number und keine note; Notiz liegt in eigener Tabelle order_item_notes; item_number ist in order_items nicht … | erledigt (AP-065/066) | 5 · AP-065 |
| L35 | Übersicht | In der Summe die Liefergebühr mit Zonenname und die Gesamtsumme getrennt. | orders trägt delivery_zone_id/delivery_fee_cents, delivery_zones.name mit SELECT-Grant; OrderSchema führt aber nur subtotal_cents/total_cents, keine Zone/Gebühr. | erledigt (AP-065/066) | 5 · AP-065 |
| L36 | Übersicht | Kopf: Restaurantname, Geschäftstag und Server-/Tenant-Zeit. | business_date liegt in OrderSchema; Tenant-Name und eine verlässliche Server-Zeit haben keinen Lesepfad. | erledigt (AP-063/066) | 3 · AP-063 |
| L37 | Übersicht | Zugesagte Uhrzeit je Bestellung anzeigen (große Zeit in der Jetzt-Leiste) und im Detail umstellen (nur heute). | Kein confirmed_minutes-Feld; Prototyp rechnet Fälligkeit aus created_at + Zonenzeit im Client. | fehlt | nicht im Epic: zugesagte Zeit |
| L38 | Live und Quittieren | Neue KI-Bestellung erscheint ohne Neuladen oben in der Jetzt-Leiste (mit Ton/Live-Region). | Kein Live-Kanal (kein WebSocket, kein SSE); Prototyp simuliert den Live-Eingang gar nicht (statische Liste). | fehlt | 7 · AP-067 |
| L39 | Live und Quittieren | Quelle der Live-Ereignisse (neue/aktualisierte Bestellung) zuverlässig je Tenant. | Outbox event_dispatch (Tabelle, RLS, Grants) vorhanden, aber kein Producer in appendOrderEvent und kein Consumer/Poller; einzige Insert-Stelle ist der Test-Seed. | teilweise | 7 · AP-067 |
| L40 | Live und Quittieren | KI-Bestellung quittieren (löst Bon aus); 'unquittiert gedruckt' nachträglich quittieren. | orders.acknowledged existiert (Default false, im Lese-Schema), aber kein Kern-Befehl/keine Route setzt es, kein Ereignis order.acknowledged, und kein UPDATE-Grant auf acknowledged. | vorhanden (AP-068) — Bon und nachträgliches Quittieren nach „unquittiert gedruckt" kommen mit dem Druck | 8 · AP-068 |
| L41 | Live und Quittieren | Restzeit bis Zwangsdruck (Balken) und Zwangsdruck nach 2 Minuten mit Hinweis 'unquittiert gedruckt'. | Keine serverseitige Druckfrist/Deadline; Prototyp besitzt die Uhr und die 120-s-Frist im Client; Druck nur als Toast. | fehlt | nicht im Epic: Druck (nach AP-002) |
| L42 | Bestellung von Hand | Bestellung von Hand anlegen (Lieferung/Abholung/Mitnehmen), ein Eingang; liefert Nummer oder typisierten Fehlercode. | POST /orders ruft createOrder (channel='manual' serverseitig); Status received, Preise/Texte eingefroren; typisierte Ablehnungen (item_unavailable, outside_delivery_area, … | vorhanden | vorhanden, genutzt in 10 · AP-070 |
| L43 | Bestellung von Hand | Speisekarte zum Bestellen: Kategorien → Artikel → Varianten/Preise → Extras/Aufpreise. | Nur listMenuForOrdering (id/name/available), ohne Preise/Varianten/Kategorien/Extras; die reicheren Daten (menu_* Tabellen) haben keinen Lesepfad zur Oberfläche. | vorhanden (AP-069: `GET /api/menu`, ohne Allergene) | 9 · AP-069 |
| L44 | Bestellung von Hand | Artikel per Nummer oder Name suchen (Autocomplete). | Kern findMenuItemSuggestions existiert, aber keine HTTP-Route; nur über Kern-Befehl in der Demo nutzbar. | vorhanden (AP-069: `POST /api/menu/search`) | 9 · AP-069 |
| L45 | Bestellung von Hand | Straßenvorschläge (ab 2 Zeichen, nur PLZ der eigenen Zonen) + ODbL-Hinweis. | Kern findStreetSuggestions existiert, aber keine HTTP-Route. | vorhanden (AP-069: `POST /api/streets/search`; ODbL-Hinweis als Konstante, Anzeige mit AP-070) | 9 · AP-069 |
| L46 | Bestellung von Hand | Liefergebiet live (Zone, Gebühr, Mindestwert, Lieferzeit) VOR dem Absenden anzeigen. | Keine Vorab-Route; createOrder prüft Zone/Gebühr/Mindestwert/Öffnung erst beim Anlegen (resolveDeliveryTerms intern). | vorhanden (AP-069: `POST /api/orders/preview`) | 9 · AP-069 |
| L47 | Bestellung von Hand | Vorschau-Rechnung für den Bestellzettel (Warenwert, Liefergebühr, Gesamtsumme) VOR dem Absenden — der Prototyp rechnet das heute im Client. | createOrder rechnet Preise/Summen/Gebühr erst beim Anlegen und friert sie ein; keine Vorschau-Route. Regel 5: Beträge nur vom Server. | vorhanden (AP-069: `POST /api/orders/preview`, eine Rechnung mit `createOrder`, ADR 0040) | 9 · AP-069 |
| L48 | Bestellung von Hand | Name/Adresse weich: fehlende Felder nennen, 'Trotzdem anlegen' möglich. | createOrder verlangt heute name_required (Lieferung/Abholung) und delivery_address bei Lieferung; 'trotzdem ohne' nicht möglich. **Nachtrag 2026-10-27 (AP-070 F1, Sirat):** Name ist Hinweis, keine Sperre — `name_required` entfällt, die Vorschau liefert `contact_name_expected`; Anzeige des Hinweises mit AP-070. Lieferadresse bei Lieferung bleibt Pflicht. | teilweise (Name im Kern umgesetzt; Adresse bleibt Pflicht) | Name: AP-070; Adresse: nicht im Epic |
| L49 | Bestellung von Hand | Zugesagte Zeit bei der Anlage wählen (Raster je Restaurant, Zonenwert vorausgewählt); KI gibt ihre genannte Zeit mit. | Kein confirmed_minutes-Feld und keine Raster-Einstellung; KI-Weg gibt keine Zeit mit. | fehlt | nicht im Epic: zugesagte Zeit |
| L50 | Bestellung von Hand | Gemerkte Kunden über Rufnummer finden (Antippen füllt Name/Adresse) und 'Adresse/Kunde merken?' mit Einwilligung. | Kein Kundeneintrag, keine Suche nach Rufnummer, kein Einwilligungs-Nachweis (Weg B, FA-02/ADR 0007). | fehlt | nicht im Epic: spätere Zusatzregel |
| L51 | Bestellung von Hand | Gesamtpreis von Hand (Endbetrag + Grund aus Liste, Freitext bei Sonstiges) auf Bestellebene. | Keine Preis-Ausnahme auf Bestellebene mit Grund/Rolle/Event-Log; Beträge kommen sonst nur vom Server. | fehlt | nicht im Epic: spätere Zusatzregel |
| L52 | Bestellung von Hand | 'Ohne X, dafür Y' mit Preisausgleich je Position. | Keine Zutatenliste je Gericht (nur Allergene), keine Ausgleichsregel in der Preisrechnung; heute nur als Notiz möglich. | fehlt | nicht im Epic: spätere Zusatzregel |
| L53 | Bestellung von Hand | Hinweis bei Großbestellung (über Schwelle), sperrt nicht. | Keine large_order_threshold je Restaurant. | fehlt | nicht im Epic: spätere Zusatzregel |
| L54 | Bestellung von Hand | Außerhalb der Öffnungszeit sperrt auch bei Abholung/Mitnehmen. | resolveDeliveryTerms prüft die Öffnungszeit heute nur bei Lieferung; Abholung/Mitnehmen gehen durch. | teilweise | 10 · AP-070 |
| L55 | Bestellung von Hand | Annahmestopp (FA-23) warnt und ist protokolliert übersteuerbar. | Kein Annahmestopp und kein protokolliertes Übersteuern; 'KI an/aus, Annahmestopp' als 'Backend fehlt' markiert. | fehlt | nicht im Epic: spätere Zusatzregel |
| L56 | Bestellung von Hand | Ausnahme 'trotzdem liefern' außerhalb des Liefergebiets (Gebühr/Zeit von Hand, protokolliert). | createOrder lehnt mit outside_delivery_area ab; kein Ausnahmepfad (Q48). | fehlt | nicht im Epic: spätere Zusatzregel |
| L57 | Bestellung von Hand | Ausnahme 'unter Mindestbestellwert trotzdem anlegen' (mit Protokoll). | createOrder lehnt mit below_minimum_order ab; Eingang mit Protokolleintrag nicht gebaut (anders als amendOrder, das nur warnt). | fehlt | nicht im Epic: spätere Zusatzregel |
| L58 | Bestellung von Hand | Rufnummer ohne Ortsvorwahl eingeben; Server speichert die volle Nummer. | contact_phone ist freier Text; keine Ortsvorwahl-Normalisierung je Restaurant. | fehlt | nicht im Epic: spätere Zusatzregel |
| L59 | Bestellung von Hand | Testbestellung beim Onboarding anlegen (is_test). | is_test ist Lese-Feld, aber über createOrder nicht setzbar (Q44). | fehlt | nicht im Epic: spätere Zusatzregel |
| L60 | Bestellung von Hand | Verhalten, wenn der Geschäftstag schon geschlossen ist. | Offen (Ablehnung vs. nächster Tag vs. Wieder-Öffnen); nicht entschieden. | fehlt | nicht im Epic: spätere Zusatzregel |
| L61 | Bestellung von Hand | Pflicht-Quellenhinweis '© OpenStreetMap-Mitwirkende' unter dem Adressfeld. | Straßenliste stammt aus OSM (ODbL, ADR 0029); Hinweis ist Darstellungssache der Oberfläche. | vorhanden | 10 · AP-070 |
| L62 | Ändern | Bestellung ändern (Positionen, Bestellartwechsel); legt neue Fassung an, Status bleibt received. | POST /orders/:id/amend ruft amendOrder (Fassungen append-only); nimmt items und order_type-Wechsel; Warnung below_minimum_order statt Sperre. | vorhanden | vorhanden, genutzt in 11 · AP-071 |
| L63 | Ändern | Reine Adressänderung bei bestehender Lieferung (ohne Bestellartwechsel) (T33/FA-11 3d). | amendOrder nimmt delivery_address nur beim Wechsel zu delivery (Union); eine Adresse ohne Lieferwechsel wird abgewiesen. | vorhanden (AP-071: per Test belegt) | 11 · AP-071 |
| L64 | Ändern | Kontakt, Notiz und zugesagte Zeit einer Bestellung ändern. | amendOrder ändert nur Positionen und Bestellart (FA-11 T14); Kontakt/Notiz/Zeit nicht. | Notiz vorhanden (AP-071), Kontakt bleibt unveränderlich, Zeit in AP-073 | 11 · AP-071 |
| L65 | Ändern | Pflicht-Hinweis 'Fahrer-Bon neu drucken?' bei gedrucktem Liefer-Bon mit geändertem Betrag und/oder Adresse; Entscheidung protokollieren. | Kern recordReprintDecision existiert (Ereignis order.reprint_decision, printed|driver_informed), aber keine HTTP-Route; das Ereignis trägt nur from/to_total_cents, der Auslöser 'Adresse' … | teilweise | Druck-Modul (AP-087) |
| L66 | Ändern | Geänderter Bon ('GEÄNDERT'), bei Lieferung zwei Exemplare (Küche + Fahrer). | Kein Druckweg/Bon-Layout; Prototyp zeigt nur Text. | fehlt | nicht im Epic: Druck (nach AP-002) |
| L67 | Stornieren | Bestellung stornieren über ein Seitenblatt (kein Storno-Bon); Storno-Pfad received→cancelled. | POST /orders/:id/cancel ruft cancelOrder (eigener protokollierter Pfad, personenfreies Ereignis); Rolle-Gate nur für Storno aus Endzustand (owner). | vorhanden | vorhanden, genutzt in 11 · AP-071 |
| L68 | Stornieren | Grund aus fester Liste (Pflicht), Freitext nur bei 'Sonstiges' (≤200, getrennt gespeichert, nie im Ereignis). | CancelReasonSchema (kunde_abgesagt, fehleingabe, …, sonstiges) vorhanden; Freitext in order_customer_details.end_reason_note (Klasse a), UPDATE-Grant vorhanden. | vorhanden | vorhanden, genutzt in 11 · AP-071 |
| L69 | Stornieren | Restaurant-eigene Storno-/End-Gründe (FA-11 T28). | Nur die feste CancelReasonSchema-Liste; keine tenant-eigenen Gründe (tenant_end_reasons). | fehlt | nicht im Epic: spätere Zusatzregel |
| N1-01 | Anmelden und Gerät | Die Vor-Login-Personenliste (L23) muss drei Ausgänge liefern, um die Zustände der Anmeldeseite zu steuern: (a) gültiges Gerät + aktive Personen → Liste; (b) gültiges Gerät + null aktive … | Es gibt die Route noch gar nicht; resolveDeviceByToken liefert nur null-oder-Gerät (keine Personenliste, keine Unterscheidung 'leer' vs 'Gerät abgelehnt'). | fehlt | 3 · AP-063 |
| N1-02 | Querschnitt | Rate-Limit auf den öffentlichen/vor-Sitzung-Endpunkten, die diese Seiten brauchen: POST /auth/login und die neue, unauthentifizierte Personenliste-Route (L23), die anhand des Geräte-Tokens … | Kein Rate-Limit vorhanden (keine @fastify/rate-limit o. Ä.); app.ts registriert nur Security-Header, Auth-Plugin und Routen. Login stützt sich allein auf den auth_attempts-Sperrzähler je … | fehlt | 3 · AP-063 |
| N1-03 | Anmelden und Gerät | Konsistente Quelle für 'angemeldet seit' und klares Schicht-Verhalten der Anmeldung im Einklang mit ADR 0033 (die Annahme-Seite arbeitet 'ohne Schicht'). | signIn ruft bei jeder Anmeldung beginShift auf (sign-in.ts:198) und gibt shift_id zurück — obwohl ADR 0033 Punkt 6 sagt, staff_shifts stehe 'ungenutzt', und FA-19 'Schicht ruht'. Die … | teilweise | 3 · AP-063 |
| N1-04 | Anmelden und Gerät | Signal der Geräte-Erreichbarkeit (letzte Meldung), damit ADR 0013 (Server merkt offline-Gerät → KI-Pause) und eine etwaige 'Gerät online'-Anzeige überhaupt eine Datengrundlage haben. | devices.last_seen_at existiert und ist als aktualisierbar gewährt, wird aber von keinem Produktionscode geschrieben (nur in Testseeds gesetzt). | fehlt | nicht im Epic: Härtung vor Betrieb |
| N2-01 | Live und Quittieren | Bon-Druck als Folge des Quittierens (L40), sofort beim Anlegen einer Hand-Bestellung und beim 2-Min-Zwangsdruck (L41). Die Seite stößt nur die Aktion an; der Druck läuft im Backend (Star … | Kein Druck-Modul und keine Druckauftrags-Warteschlange. packages/modules enthält nur test/ und __fixtures__ (kein printing); keine Druck-Tabelle/Spalte in packages/db/src/schema; … | fehlt | nicht im Epic: Druck (nach AP-002) |
| N2-02 | Übersicht | Angemeldete Person im Kopf, im Leerzustand und in der unteren Navigationsleiste: Anzeigename, Rolle und 'angemeldet seit' (Uhrzeit). | Keine Session-Leseroute (kein GET /me; gar keine GET-Route). Der Prototyp nimmt die Person aus sessionStorage bzw. Beispieldaten. | fehlt | 3 · AP-063 |
| N2-03 | Live und Quittieren | Der Server entscheidet, welche Bestellung quittiert werden muss ('Quittieren'-Spalte / Jetzt-Leiste): unquittierte KI-Bestellung = needs-ack, Hand-Bestellung gilt als direkt quittiert (ADR … | Die needs-ack-Logik lebt nur im Client (needsAck = channel==='voice' && !acknowledged). createOrder setzt acknowledged kanalunabhängig immer auf false und verzweigt bewusst nie nach … | vorhanden (AP-068) | 8 · AP-068 |
| N3-01 | Bestellung von Hand | Von Hand angelegte Bestellung gilt als direkt quittiert: der Bon druckt sofort beim Anlegen ('Anlegen · Bon drucken'), ohne Quittier-Schritt, und sie erscheint nicht als unquittiert in der … | createOrder setzt acknowledged für alle Kanäle fest auf false (create-order.ts:143); kein Eingabe-Schalter für 'direkt quittiert' und kein Druck-Auslöser beim Anlegen. Der Kern darf nicht … | teilweise — Merkmal vorhanden (AP-068: manuelle Route legt quittiert an), Bon-Hälfte offen (Druck nach AP-002) | 10 · AP-070 |
| N3-02 | Bestellung von Hand | Adressfeld als Auswahlliste der festen 'Orte' des Liefergebiets (je ein delivery_zone_area: PLZ + Ortsteil) mit Anzeigename, plus 'Anderer Ort' (Freitext) für die Ausnahme; die Seite … | Kein Leseweg/keine Route, die die delivery_zone_areas eines Tenants als wählbare Orte liefert; delivery_zone_areas hat kein Namensfeld (nur postal_code + district, district nullable) — ein … | vorhanden (AP-069: `GET /api/delivery-places`, Anzeigename abgeleitet, keine Migration); „Anderer Ort“ (Freitext) ist nicht Teil von AP-069 | 9 · AP-069 |
| N4-01 | Querschnitt | Eine neue KI-Bestellung (Kanal voice) erscheint ohne Neuladen oben in der Jetzt-Leiste (Kernziel des Epics). | Kein Server→Client-Push: kein WebSocket/SSE/event-stream im Code, kein @fastify/websocket im Lockfile; und noch kein GET-Leseweg zum Pollen (orders.ts hat nur POST-Routen). Das … | fehlt | 7 · AP-067 |
| N4-02 | Stornieren | In der 'Erledigt'-Liste je stornierte Bestellung den Grund anzeigen ('Storniert (Grund)'). | Der Storno-Grund (reason_code) liegt nur im Event-Log; der Freitext in order_customer_details.end_reason_note. Der Bestellkopf (orders) trägt kein Grund-Feld, und es gibt keinen Leseweg, … | erledigt (AP-065/066) | 5 · AP-065 |

## Neue Abhängigkeiten (brauchen Sirats Ja)

| Scheibe | Abhängigkeit | Wofür |
|---|---|---|
| 2a | `react`, `react-dom`, `vite`, `@vitejs/plugin-react`, `vite-plugin-pwa` | App und PWA-Grundgerüst ([STACK] React + Vite) |
| 2a | `@testing-library/react`, `jsdom` | Komponententests in Vitest |
| 2a | `eslint-plugin-react`, `eslint-plugin-react-hooks`, `eslint-plugin-jsx-a11y` | Lint für React und Barrierefreiheit |
| 2a | Schriftdateien Nunito (SIL Open Font License) im Repo | Markenschrift ohne Abruf bei Google (Datenschutz) |
| 2b | `@fastify/static` | Server liefert die App selbst aus (same-origin, ADR 0025) |
| 2b | `@playwright/test`, `@axe-core/playwright` | Ende-zu-Ende-Tests und Barrierefreiheit im echten Browser |
| 2b | Werkzeug `mkcert` (kein npm-Paket, nur auf dem Entwicklungsrechner) | lokales HTTPS-Zertifikat, dem das Tablet vertraut |
| 7 | `@fastify/websocket` | Live-Meldung ([STACK] WebSocket) |

Kein neuer externer Dienst, kein neuer Unterauftragsverarbeiter.

## Entscheidungen, die als ADR festgehalten werden

- Werkzeuge für `apps/web-staff` im Monorepo und Importregel für Apps (Ergänzung zu ADR 0017, 0020, 0028) — Scheibe 2a
- Auslieferung der PWA: same-origin über `@fastify/static`, HTTPS fürs Tablet, Content-Security-Policy (verschränkt mit ADR 0025; CSRF ist dort schon entschieden) — Scheibe 2b
- Lese-Vertrag der Annahme: personenfreie Lese-Routen, `/me`, zusammengesetzte Lese-Formen — Scheiben 3, 5, 9
- Artikelnummer als eingefrorene Spalte in `order_items` (Migration) — Scheibe 5
- Live-Meldung: Weg der Ereignisse (Postgres `LISTEN/NOTIFY` umgeht RLS, deshalb Filter je Sitzung in der Anwendung) und Kanal — Scheibe 7, vorher `/council`
- Quittieren als Merkmal mit Ereignis `order.acknowledged` und Spalten-Grant (Ergänzung zu ADR 0010, 0022) — Scheibe 8
- Nachdruck-Entscheidung mit Auslöser „Adresse" und reine Adressänderung (FA-11 T33) — Scheibe 11

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Epic führen, Scheiben schneiden, Ergebnisse prüfen, mit Sirat sprechen |
| 2 | `planner`, bei [FEST]/[STACK]-Berührung `architect` | Plan je Scheibe (Phase 1) |
| 3 | `tdd-guide` | Tests zuerst je Scheibe |
| 4 | `code-reviewer` + Wächter je Scheibe (`tenant-isolation-guard`, `security-reviewer`, `database-reviewer`, `silent-failure-hunter`, `compliance-guard`, `type-design-analyzer`; bei Oberflächen `react-reviewer`, `a11y-architect`) | Prüfung ohne Vorwissen |
| 5 | `e2e-runner` | Ende-zu-Ende-Tests gegen den echten Server ab Scheibe 4 |
| 6 | Skills `fluvo-design-system`, `fluvo-multi-tenant`, `fluvo-offline-pwa`, `fluvo-accessibility`, `fluvo-core-domain` | Fachwissen beim Bauen |
| 7 | Sirat | Freigabe je Plan, Vorführung je Scheibe |

## Schritte

1. Scheiben in der Reihenfolge oben, jede im vollen Arbeitszyklus (Planen → Sirats Freigabe → Tests zuerst → Bauen → Prüfen → Verifizieren → Vorführen und Sichern).
2. Die reservierten APs (AP-063 bis AP-071) werden angelegt, sobald die vorherige Scheibe im Bau ist; ihr Inhalt steht im Schnitt dieses Epics.
3. Nach Scheibe 6 und nach Scheibe 11 schlägt Jarvis vor, dem Piloten einen Stand zu zeigen (ADR 0018).

## Braucht von Sirat

**Entschieden von Sirat am 2026-10-19:** Schnitt und Reihenfolge bestätigt; neue Abhängigkeiten für 2a und 2b freigegeben; Design-System direkt aus `docs/` einbinden; HTTPS mit `mkcert`. Die ursprünglichen Fragen:

- Schnitt und Reihenfolge bestätigen, inklusive: Druck und Offline außerhalb des Epics, Quittieren ohne Bon-Druck, KI-Bestellung der Vorführung über ein Kommando mit `createOrder` (Kanal `voice`).
- Neue Abhängigkeiten für 2a und 2b freigeben (Tabelle oben).
- Einbindung des Design-Systems: direkt aus `docs/konzept/oberflaechen/design-system/` (wie angesagt) oder als eigenes Workspace-Paket (Empfehlung der Agenten). Empfehlung Jarvis: direkt.
- HTTPS fürs Tablet: lokales Zertifikat mit `mkcert` (einmal am Tablet als vertrauenswürdig installieren) oder Reverse-Proxy mit echter Domain. Empfehlung: `mkcert`.

Später, je Scheibe (mit Empfehlung, keine Antwort jetzt nötig):

- Scheibe 2b/4: Soll die Anmeldung das Schließen des Browsers überleben (dauerhaftes Cookie bis 24 h)? Empfehlung: ja.
- Scheibe 6: Jetzt-Leiste mit Bestellalter statt zugesagter Uhrzeit? Empfehlung: ja, zugesagte Zeit als eigene Scheibe.
- Scheibe 7: WebSocket (Briefing, neue Abhängigkeit) oder Server-Sent Events (Abweichung vom Briefing)? Empfehlung: WebSocket.
- Scheibe 9: Orte des Liefergebiets aus Zonenname und PLZ ableiten statt neues Namensfeld? Empfehlung: ableiten.
- Scheibe 10: Name bleibt Pflicht (wie heute) und Öffnungszeit sperrt auch Abholung und Mitnehmen? Empfehlung: ja und ja. *(Name entschieden 2026-10-27, AP-070 F1: „Pflicht“ heißt Hinweis, keine Sperre.)*

## Ergebnis

Von Sirat am 2026-12-08 als fertig abgeschlossen. Die Annahme läuft produktiv unter app.flovu.de; alle gebauten Scheiben sind einzeln vorgeführt und gemergt. Die Abnahmekriterien oben wurden beim Abschluss nicht einzeln neu geprüft; das ist am 2026-12-30 nachgeholt.

**Offene Reste, als eigene Pakete weitergeführt:** AP-067 (Live-Meldung, inzwischen fertig), AP-096 (Zurück-Taste), AP-097 (doppelte Helfer).
