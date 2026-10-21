# AP-066 · Übersicht (Oberfläche): Spalten, Erledigt heute, Detail, Kopf

- **Status:** in Arbeit
- **Angelegt:** 2026-10-21 · **Zuletzt geändert:** 2026-10-21
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-19 (Epic AP-060, je Scheibe nach Planfreigabe); Bau erst nach Freigabe des Plans
- **Phase:** Verifizieren
- **Rang:** 2.7 — Notwendigkeit: erste Seite der Annahme mit echten Bestelldaten; ohne sie bleibt die Anmeldung eine leere Hülle, und die Live-Meldung (AP-067) hat keinen Ort
- **Epic:** AP-060
- **In Arbeit seit:** 2026-10-21 · **Fertig am:** —

## Ziel

> Als Aushilfe an der Annahme will ich nach dem Anmelden die offenen Bestellungen meines Restaurants in Spalten, die heute erledigten in einer Liste und jede Bestellung im Detail sehen, damit ich weiß, was gerade zu tun ist, ohne jemanden zu fragen.

Die Annahme-App bekommt ihre zweite echte Seite nach den Prototypen `docs/konzept/oberflaechen/prototyp/annahme-uebersicht/` und `annahme-heute/` auf dem Design-System „Fokus“ (ADR 0032), gespeist aus den Lesewegen von AP-065 (`GET /api/orders?view=open|done`, `GET /api/orders/:id`). Kopf mit Restaurant, Geschäftstag und angemeldeter Person; Spalten nach Zustand; „Erledigt heute“ mit Endzustand und Grund; Detail mit Positionen, Artikelnummer, Notizen, Adresse, Liefergebühr mit Zone und Summen. Noch ohne Live-Meldung (AP-067) und ohne Quittieren (AP-068) — die Seite lädt beim Öffnen und auf Knopfdruck neu.

**Vorführung:** Am Tablet (oder im Browser über HTTPS) nach dem Anmelden: die Übersicht zeigt die Testbestellungen in Spalten mit Nummer, Art, Kanal, Name, Summe, Adresszeile; Wechsel auf „Erledigt heute“ mit Endzustand und Grund; eine Bestellung antippen → Detail mit Positionen und Adresse; eine „unvollständige“ Bestellung ist als solche erkennbar; leere Listen zeigen einen verständlichen Hinweis; ohne Verbindung erscheint ein Hinweis statt einer leeren Seite.

## Einordnung

- **Berührt:** [FEST] Regel 4 (Zustände nur vom Server), Regel 5 (Beträge nur vom Server, die App rechnet nichts), Regel 8 (keine Personendaten in URLs und Logs) · ADR 0010 (Quittieren später), ADR 0025 (Rollen), ADR 0032 (Design-System „Fokus“), ADR 0033 (ohne Geldfluss), ADR 0034 (Werkzeugkette `web-staff`), ADR 0035 (same-origin, CSP), ADR 0037 (Sitzung, Zod `jitless`) · Skills `fluvo-design-system`, `fluvo-accessibility`, `fluvo-offline-pwa` · [OFFEN] Q52 (Fehler-Sichtbarkeit), Q53 (Tablet-Modell), Q63 (App-Aktualisierung auf Dauer-Geräten)
- **Business Brain:** —
- **Lücken aus AP-060:** L30–L35 (Oberflächen-Seite der Lesewege), L36 (Kopf), N4-02 (Grund bei Storno sichtbar); offene Reste aus AP-065: „unvollständig“ und „gekürzt“ sichtbar machen, Log je unvollständiger Bestellung nur einmal und niedriger, bei Kürzung die neuesten behalten
- **Abweichung vom Prototyp, die Sirat entscheiden muss (aus AP-060):** Die Jetzt-Leiste zeigt kein zugesagtes Uhrzeit-Ziel (`confirmed_minutes` ist nicht Teil des Epics), sondern das vom Server gerechnete Alter der Bestellung — oder sie bleibt bis AP-067 ganz weg.
- **Nicht Teil dieses Pakets:** Live-Meldung und Ton (AP-067), Quittieren und Restzeit-Balken (AP-068), Bestellung von Hand (AP-069/070), Ändern und Stornieren (AP-071), zugesagte Uhrzeit (L37), Druck (AP-002), Offline-Betrieb (ADR 0013), Küche/Fahrer/Inhaber-Ansichten

## Abnahmekriterien

- [ ] Nach dem Anmelden zeigt die Übersicht alle offenen Bestellungen des Restaurants in Spalten nach Zustand, je mit Nummer, Art, Kanal, Eingang, Name, Summe und Adresszeile — alle Werte vom Server, die App rechnet und entscheidet nichts.
- [ ] „Erledigt heute“ zeigt die heute beendeten Bestellungen mit Endzustand, Endzeit und Grund (als lesbarer Text aus dem Grund-Code).
- [ ] Eine Bestellung lässt sich öffnen: Detail mit Positionen (Menge, Name, Variante, Extras, Artikelnummer, Notiz), Kunde mit Adresse, Etage, Telefon und Bestellnotiz, Liefergebühr mit Zonenname, Summen.
- [ ] Kopf mit Restaurantname, Geschäftstag und angemeldeter Person; Navigationsleiste je Rolle.
- [ ] Zustände sichtbar und verständlich: Laden, leer, „unvollständig“ je Bestellung, „gekürzt“ bei mehr als 500, Sitzung abgelaufen, keine Verbindung, Serverfehler, Zeitlimit — nichts hängt stumm (Lehre aus AP-064).
- [ ] Neu laden auf Knopfdruck; kein Dauer-Polling (das kommt mit AP-067 als Live-Kanal).
- [ ] Keine Personendaten in URLs, Logs oder Fehlermeldungen; Bestell-ID in der Adresse ist erlaubt, Name/Telefon/Adresse nicht.
- [ ] Barrierefreiheit nach WCAG 2.2 AA: Tastatur, Fokus, Überschriften, Tippziele, Zustände nicht nur über Farbe; axe ohne Verstöße im Ende-zu-Ende-Test, hell und dunkel, 360 px ohne seitliches Scrollen.
- [x] Server: Log je unvollständiger Bestellung gedrosselt; bei Kürzung die neuesten Bestellungen behalten (offene Reste aus AP-065) — geprüft 2026-10-21 (Tests, vier Prüfer, `pnpm check`).
- [ ] `pnpm check` und `pnpm test:e2e` grün; Vorführung mit Sirat bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan; Abweichung Jetzt-Leiste, Routing innerhalb der App, Umgang mit „unvollständig“ |
| 2 | `tdd-guide` | Tests zuerst (Komponenten, API-Schicht, Ende-zu-Ende mit axe) |
| 3 | `react-reviewer`, `a11y-architect` | Oberfläche, Barrierefreiheit |
| 4 | `silent-failure-hunter`, `security-reviewer`, `compliance-guard` | Fehlerwege, Personendaten in der Anzeige |
| 5 | `code-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Plan mit `planner` und `architect`, Sirats Freigabe.
2. Tests zuerst, dann bauen im TDD-Ablauf.
3. `/review`, `/verify`, Vorführung am Gerät, `/handoff`.

## Plan (Phase 1, 2026-10-21)

Erstellt von `planner`, geprüft von `architect`: kein [FEST]-Verstoß, keine [STACK]-Abweichung, kein Router (keine neue Abhängigkeit). Befund `architect`: Im Piloten gibt es nur **einen** offenen Zustand (`received`, K3) — die Spalten sind deshalb nach **Bestellart** geschnitten, nicht nach Zustand; die „Quittieren“-Spalte des Prototyps gehört zu AP-068. Alles Zeit- und Urteilsabhängige aus dem Prototyp (`overdueMin`, `needsAck`, zugesagte Zeit, Restzeit-Balken) bleibt draußen. Befund `planner`: `SessionInfo` trägt schon `restaurant.name`, `timezone`, `business_day`, `server_time` — der Kopf braucht keinen Serverumbau.

| Schritt | Inhalt | Tests (zuerst rot) |
|---|---|---|
| S1 | API-Schicht `apps/web-staff/src/api/orders.ts`: `listOrders(view)`, `getOrderDetail(id)`; same-origin `fetch` mit Zeitlimit wie `auth.ts`; Antworten mit den Schemas aus `@fluvo/schemas` (`jitless`) geprüft; typisiertes Ergebnis je Status (`ok` · 400 · 401 · 404 nur Detail · `network` · `timeout` · `error`), nichts geworfen | `api/orders.test.ts`: Parsen und Zuordnung je Fall, kaputte Antwort → `error` |
| S2 | Server-Rest A: Log je unvollständiger Bestellung nur einmal je `order_id` (begrenzte Merkmenge) und als `warn` statt `error`, weiter personenfrei (`apps/api/src/routes/orders.ts`) | API-Test: zwei Abrufe loggen einmal; `logger-no-pii` grün |
| S3 | Server-Rest B: bei >500 offenen die **neuesten** behalten (innen `desc limit`, außen weiter „älteste zuerst“) in `packages/core/src/order-reads.ts`; K3/FA-16 nachziehen | DB-Test N/N+1, `truncated`, Ordnung stabil, Zwei-Tenant-Test grün |
| S4 | `Shell` aus `App.tsx` nach `src/Shell.tsx`; Kopf mit Restaurantname, Geschäftstag (in `timezone`), Person „seit“; Navigationsleiste je Rolle; Übersicht gemountet, `onSessionExpired` → Anmeldung. Anmeldefluss unberührt | Komponententests Kopf; 401 der Übersicht → „Sitzung abgelaufen“ |
| S5 | Offene Bestellungen (`view=open`) in zwei Spalten nach Bestellart; Zeile: Nummer, Art, Kanal, Eingang (in `timezone`), Name, Summe, Adresszeile; Vortag markiert (`business_date` ≠ heute); unquittierte KI-Bestellung markiert, ohne Aktion; `incomplete` als „Bitte ansehen“ ohne Personendaten; Banner bei `truncated` | Komponententests Spalten, Felder, leer, Marken, Banner; Zustand nicht nur über Farbe |
| S6 | „Erledigt heute“ (`view=done`) als Umschalter in der Übersicht: Endzustand als Wort, Endzeit, Grund als deutscher Text aus `reason_code` (eine Zuordnung, erschöpfend aus der Schema-Union) — ohne Suche/Filter/Verlauf (AP-044) | Komponententests; Erschöpfungstest der Grund-Labels; leer |
| S7 | Detail-Blatt (`role="dialog"`, modal, Hintergrund `inert`, Escape, Fokus geführt): `GET /api/orders/:id` → Positionen mit Artikelnummer und Notiz, Kunde mit Adresse und Etage, Telefon, Bestellnotiz, Liefergebühr mit Zone, Summen; Auswahl in der URL nur als `?order=<uuid>` über `history`/`popstate`; Laden, Serverfehler, 404, Zeitlimit | Komponententests Felder und Zustände, Fokus hin und zurück, nur UUID in der URL |
| S8 | Zustände und Neu laden: Laden, leer, unvollständig/gekürzt, Sitzung abgelaufen, keine Verbindung, Serverfehler, Zeitlimit — jede Fläche mit Überschrift und „Erneut versuchen“; Laden beim Öffnen, Knopf, `visibilitychange` (nur wenn kein Abruf läuft); kein Dauer-Polling | Komponententests je Zustand; kein ewiger Spinner |
| S9 | Ende-zu-Ende `e2e/uebersicht.spec.ts` gegen echten Server mit `pnpm seed`: anmelden → Spalten → Erledigt heute → Detail → unvollständig sichtbar → leer/keine Verbindung; axe hell/dunkel; 360 px ohne seitliches Scrollen. Seed/Demo um fehlende Fälle ergänzen (unvollständig, leer) | E2E rot bis gebaut, axe ohne Verstöße |

Reihenfolge: S2/S3 als eigener Server-PR zuerst (Wächter `database-reviewer`, `tenant-isolation-guard`); dann S1 → S4 → S5 → S7 als vorführbare Grundform; S6, S8, S9 vervollständigen.

**Neu:** `apps/web-staff/src/api/orders.ts`, `src/Shell.tsx`, `src/orders/` (`OrdersView.tsx`, `OrderColumns.tsx`, `DoneList.tsx`, `OrderDetailSheet.tsx`, `reason-labels.ts`, Zeit-/Format-Helfer) je mit Tests, `e2e/uebersicht.spec.ts`. **Geändert:** `App.tsx`, `NavBar.tsx`, `styles.css` (Prototyp-`screen.css` auf Tokens übertragen), `apps/api/src/routes/orders.ts`, `packages/core/src/order-reads.ts`, Seed/Demo.

**Risiken:** `App.tsx` (1111 Zeilen) mischt Anmeldung und Hülle — Übersicht hineinbauen gefährdet den Anmeldefluss (Minderung: S4 trennt); Log-Merkmenge darf nicht unbegrenzt wachsen; Grund-Labels sind eine zweite Wahrheit (Minderung: Erschöpfungstest); 360-px-Überlauf und Tippziele früh prüfen (Lehre AP-064).

**Wächter Phase 4:** `react-reviewer`, `a11y-architect`, `silent-failure-hunter`, `security-reviewer`, `compliance-guard`, `code-reviewer`; für S2/S3 `database-reviewer`, `tenant-isolation-guard`.

**Entscheidungen Sirat (freigegeben 2026-10-21, alle wie empfohlen):** (1) Jetzt-Leiste in dieser Scheibe weglassen (bis AP-067) oder Alter je Zeile „seit X Min“ mit `server_now` in der Listenantwort; (2) zwei Spalten nach Bestellart, Quittieren-Spalte erst AP-068; (3) Neu laden Knopf + `visibilitychange`; (4) Server-Reste S2/S3 in diesem AP als eigener erster PR; (5) „Erledigt heute“ ohne Suche/Filter; (6) Grund-Texte als app-lokale erschöpfende Zuordnung.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, geprüft von `architect`), **Sirat hat freigegeben** am 2026-10-21 mit allen Empfehlungen: (1) Jetzt-Leiste weglassen bis AP-067, (2) zwei Spalten nach Bestellart, (3) Neu laden Knopf + `visibilitychange`, (4) Server-Reste S2/S3 als eigener erster PR, (5) „Erledigt heute“ ohne Suche/Filter, (6) Grund-Texte app-lokal mit Erschöpfungstest
- [ ] 2 · Testen zuerst — **Server-Teil S2/S3** (2026-10-21, `tdd-guide`, von Jarvis nachgeprüft): 7 rot aus dem richtigen Grund (Log zweimal statt einmal, Stufe 50 statt 40, älteste statt neueste behalten), 2 Schutztests grün, 1 Unit-Datei lädt nicht (Helfer `seen-once` fehlt — gewollt); neu `apps/api/test/orders-incomplete-log.db.test.ts`, `seen-once.test.ts`, `packages/core/test/order-reads-open-limit.db.test.ts`; `readTodayOrders` nimmt das Limit schon als Parameter, kein Umbau für die Testbarkeit nötig. Oberflächen-Teil folgt
- [ ] 3 · Bauen — **Server-Teil S2/S3** (2026-10-21, `tdd-guide`): Tests grün, `pnpm check` laut Agent grün (844 Unit, 960 DB + 11 übersprungen); neu `apps/api/src/seen-once.ts` (Merkmenge mit Kappung 5000), `routes/orders.ts` (`warn`, einmal je ID), `order-reads.ts` (innen neueste zuerst mit `id` als letztem Kriterium, außen älteste zuerst); zusätzlicher Gleichstand-Test vorher rot. Hinweis: Dateien per Skript bearbeitet, Schreib-Hooks liefen nicht mit — abgefangen durch `pnpm check`. Oberflächen-Teil folgt
- [ ] 4 · Prüfen — **Server-Teil** (2026-10-21) ohne Vorwissen durch `code-reviewer`, `database-reviewer` (EXPLAIN: beide Indizes greifen je nach Verteilung, 0,05–0,9 ms, kein Seq Scan; Sortierung jetzt total), `tenant-isolation-guard` (kein Leck, Zwei-Tenant-Test diskriminiert echt), `silent-failure-hunter`: **Blocker keine.** Wichtig (`silent-failure-hunter`): `warn` für Datenbrüche, die nie vorkommen dürften — im Detail führt derselbe Bruch zu 500; `truncated` wird nie geloggt. Hinweise: Merkmengen-Schlüssel an Tenant binden; Kommentar nennt nur einen Index; „Decision A/C/D“-Labels im Kommentar grenzwertig. Entscheidung Sirat 2026-10-21: Merkmenge an Tenant binden, Kürzung einmal je Tenant und View als `warn` loggen, `warn` bleibt (keine Fehlermeldung an einen Dienst, Q52; die App zeigt „unvollständig“ und „gekürzt“). **Zurück nach 2/3**, dann **Nachcheck** `code-reviewer` + `silent-failure-hunter`: Blocker keine, Wichtig keine; Obergrenze jetzt `ORDER_LIST_LIMIT` im Kern, in Tests über `buildApp({ orderListLimit })`. Stehen gelassen (Hinweise): Obergrenze nicht auf ≥ 1 geprüft (reine Bau-Option, nie von außen); Problemart nicht im Merk-Schlüssel; Merkmenge für beide Zwecke geteilt; Zwei-Tenant-Test der Merkmenge ist Schutztest (UUIDs global eindeutig)
- [ ] 5 · Verifizieren — **Server-Teil** 2026-10-21 (von Jarvis selbst): `pnpm check` grün (844 Unit, 964 DB + 11 übersprungen, Prozess-Spuren 0), `pnpm audit --prod` ohne Befund, Diff ohne Geheimnisse; keine Migration, keine neue Abhängigkeit. Oberflächen-Teil folgt
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- ~~Freigabe des Plans und die sechs Entscheidungen~~ — **freigegeben von Sirat am 2026-10-21** mit allen Empfehlungen.

## Ergebnis

Wird beim Abschluss ausgefüllt.
