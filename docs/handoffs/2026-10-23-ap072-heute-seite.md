# Übergabe 2026-10-23 · Heute-Seite (AP-072, fünf Scheiben) und Hook-Umbau (AP-074)

Sitzung: Jarvis mit Sirat (21.–23.10., sehr lang, über zwei Tagesgrenzen) · `main` auf `be87d3e` (PR #22) · keine offenen Zweige dieser Arbeit · Vorgänger: [2026-10-21-ap068-quittieren.md](2026-10-21-ap068-quittieren.md)

## Erledigt

**Geprüft (Befehle von Jarvis selbst ausgeführt, Ergebnis gesehen)**

- **[AP-074](../arbeitspakete/AP-074-ordersview-hook-umbau.md) fertig (geprüft)** — PR #15 auf `main`. `OrdersView.tsx` 915 → 402 Zeilen; Befehlslogik in `use-order-commands.ts`, `use-command-lock.ts`, `use-command-focus.ts`; 89 neue Hook-Tests, kein bestehender Test geändert. Hauptbefund zweier unabhängiger Prüfer: Spiegeln der Eingaben in Refs per `useEffect` ließ ein Fenster nach nicht-diskreten Commits → `useLayoutEffect` (Latest-Ref-Muster). Vorführung = grüner Lauf + Zeilenzahlen, von Sirat abgenommen.
- **[AP-072](../arbeitspakete/AP-072-heute-seite.md) fertig (geprüft)** — fünf Scheiben, je mit vollem Arbeitszyklus (Tests zuerst → Bauen → 5–7 Prüfer ohne Vorwissen → Nachchecks → `pnpm check` + E2E bei Jarvis → Vorführung von Sirat):
  - **A Server** (PR #16): `GET /api/orders?view=day` (heute angelegt ∪ heute beendet; `incomplete` mit neuen Problemarten `invalid_list_row`, `open_with_end_event`; Zeilen roh gebaut, per `safeParse` geprüft — eine kaputte Zeile kippt nicht mehr die Liste), `POST /api/orders/search { phone_suffix }` → nur IDs + `truncated` (Rufnummer verlässt den Kern nie; Suche trifft auch `incomplete`). EXPLAIN unter RLS: Liste ~3 ms, Suche ~4 ms bei 400 Bestellungen/Tag + 1 Jahr Verlauf, keine Migration. Demo 22.
  - **B Reiter „Heute“** (PR #19; #18 war in den schon gemergten Server-Zweig gelaufen, siehe Retrospektive): Pfad `/heute` ohne Router, Liste mit Filtern (Stand/Art, Anzahl im Namen, Live-Ansage), „Vortag“, Hinweise; **a11y-Blocker** (gewählter Filter nur über Farbe, ~1,2:1 — Ursache im Design-System) lokal behoben (Häkchen + fett + Ink-Rahmen 11–17:1); gescheitertes Neuladen hält die Liste („Stand von HH:MM“).
  - **C Suche** (PR #20): Nummer/Name/Straße sofort lokal; Ziffern (3–15, Inlandsformat „030 …“, „(0)“, „0049“ toleriert — F11) nach 300 ms per POST-Body, nie in der URL (E2E-Mitschnitt aller Anfragen); Suche wiederholt sich nach Neuladen; Ansage entprellt mit Hinweisen; `redirect: 'error'` für alle POSTs.
  - **D1 Server** (PR #21): `GET /api/orders/:id/history` (Positivliste, Akteur nur als Art, Grund nur als Code, `omitted` + Warnzeile mit Feldpfaden, diskriminierte Union + Erschöpfungstest); Such-Drossel dreistufig Gerät 30/min → Mandant 300/min → global, Schlüssel `tenantId:deviceId`, `Retry-After`, gemeinsamer `throttlePreHandler` (ADR 0036 D2). Demo 23. EXPLAIN ≈ 0,04 ms.
  - **D2 Detailblatt** (PR #22): Zeile antippen → Dialog mit Stand, Verlauf, Positionen, Kunde; „In der Übersicht bearbeiten“ → `/?order=<uuid>` mit Fokus auf dem Übersichtsblatt; Hinweistext je Endzustand (F12; aus `ended_unpaid` storniert laut Kern niemand); gemeinsamer `focus-trap.ts` (jetzt auch im Übersichtsblatt); kein h1-Fokus, solange ein Dialog den Fokus hält; Schließen über `history.state`; 429 der Suche als `rate_limited` mit automatischer Wiederholung nach Ablauf (**Blocker** `silent-failure-hunter`: vorher „Keine Bestellung“ ohne Suche).
  - Letzter Stand auf `main`: `pnpm check` grün (**1.863 Unit/Oberfläche, 1.073 DB** + 11 übersprungen), `pnpm test:e2e` **74/74** (38 Heute-Fälle: axe hell/dunkel inkl. Fehlerzustände und offenem Blatt, Tastatur-Kreis, 320/360 px, forced-colors, Neuladen mit Fokus, Doppeltipp), `pnpm demo` grün (23 Abschnitte).
- **Wackeltest-Fix** `App.anmelden.test.tsx` (PR #17, eigene Sitzung): Test-Problem (prüfte den Personenlisten-Abruf vor Reacts Effekt), 4 Zeilen, keine Erwartung gelockert. Zweiter Wackeltest `logger-no-pii` (Antwortdauer enthielt zufällig die Test-PIN „4242“) im Helfer gehärtet (mit D1).
- Doku: Q70 (E.164), Q71 (AI Act Art. 50 — Kennzeichnung „· KI“), Q72 (Geräte-Obergrenze je Mandant), Nachträge Q10 (Verlauf als Beschäftigtenkontrolle — Anwalt), Q43 (Tagesgrenze in der Umstellungsstunde), Q52 (Drossel); AP-072 mit F1–F12 (Bau-Vorgaben, weil Sirat „ohne Zusage“ angesagt hat) und Reste-Liste.

**Ungeprüft**

- `pnpm audit --prod`: **1 low in `fastify` 5.12.2–5.12.5** (GHSA-389g-gv7q-r4x8), unabhängig von unserer Arbeit; Aktualisierung auf ≥ 5.12.6 nur auf Ansage (`chore`-PR).
- Vorleser-Durchgang (NVDA/VoiceOver), 200 % Zoom am Tablet, Windows-Kontrastdesign, Graustufen — nur von Hand; vor der Pilot-Vorführung.
- `App.overview` „?order= bei abgelaufener Sitzung“ wackelte einmal unter Last (einzeln grün) — nicht untersucht.
- Die Nachführung von Roadmap, ADRs (0038 neu als Entwurf, Nachträge 0034/0036), Konzept (Datenwörterbuch: Lesewege), Skills und `code-uebersicht.md` durch `doc-updater`/`code-erklaerer` — stichprobenartig von Jarvis gegengelesen, nicht von einem zweiten Agenten.
- **Beim Handoff gefunden und behoben (Code, uncommittet):** `tools/process-traces` prüfte **keine `.tsx`-Dateien** (Muster ohne `tsx`/`jsx`) — alle React-Komponenten und -Tests liefen bisher ungeprüft; nach der Erweiterung eine einzige alte Spur in `App.errors.test.tsx` (Kommentar „Review, von Sirat freigegeben“) entfernt; `check:traces` grün, Prettier grün, 21 Tool-Tests grün. Gehört in den nächsten `chore`-Commit.

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| AP-072 ohne Planfreigabe bauen („planen und loslegen, ohne meine Zusage“); offene Fachfragen als Bau-Vorgaben F1–F12 im AP | Sirat 22.10. | — (Abkürzung im AP vermerkt) |
| Suche: Tagesliste ohne Begriff, Nummer/Name/Straße lokal, nur Rufnummern-Ende per POST-Body → IDs | Jarvis (J-Entscheidung, Architekt vs. Planer) | 0038 (Entwurf, wartet auf Sirats Ja) |
| Verlauf als eigene Route, nicht als Feld im Detail | Jarvis | — |
| „Heute“ = heute angelegt ∪ heute beendet; offene vom Vortag bleiben in der Übersicht (F1) | Jarvis (Vorgabe) | — |
| Such-Drossel dreistufig, Schlüssel je Gerät | `security-reviewer`/`tenant-isolation-guard` 22.10. | 0036 Nachtrag |
| Hinweistext je Endzustand im Blatt (F12); kein Storno-Versprechen aus `ended_unpaid` | Jarvis nach Kern (`cancel-right.ts`) | — |
| Alle Review-Befunde beheben, nicht nur die großen | Sirat 21.10. (fortgeführt) | — |
| Auto-Fix für PRs #15–#22 | Sirat 21.10. (#15), Folge-PRs analog | — |

## Geänderte Dateien (die wichtigsten)

- Server: `packages/core/src/{day-orders,phone-suffix-search,order-history,order-list-rows}.ts`, `packages/schemas/src/http/{day-reads,history-reads}.ts`, `packages/schemas/src/{actor,order-end-reason}.ts`, `apps/api/src/{routes/orders,throttle,app}.ts`, `apps/api/demo/demo-{day,history,fixtures}.ts`, `apps/api/seed/run-seed.ts`
- App: `apps/web-staff/src/today/*` (21 Dateien), `orders/{OrdersView,OverviewNotes,use-order-commands,use-command-lock,use-command-focus,layer-requests,detail-content}.tsx|ts`, `{Shell,NavBar,App}.tsx`, `{view-url,link-click,focus-trap}.ts`, `api/orders.ts`, `styles.css`, `docs/konzept/oberflaechen/design-system/bausteine.css` (nur forced-colors-Regel für `.sheet`)
- Tests: `e2e/heute.spec.ts` (29), ~370 neue Unit/DB-Tests; `tools/process-traces` erkennt `F<n>`

## Offen / blockiert

- **ADR 0038** (Suche nur per POST-Body) — wartet auf Sirats Ja.
- **`fastify`-Aktualisierung** (low) — wartet auf Ansage.
- **Design-System-Folgeauftrag** „gewählt/aktuell ohne Farbe“ für `.seg`/`.chips`/`.piece` und Leiste (ADR 0032, Tokens = Sirat); forced-colors-Rand auch ins Claude-Design-System „fluvo Fokus“ (Q58).
- **Wortlaut** „nicht abgeholt“ (drei Varianten) — Sirat.
- **Reste aus AP-072** (im AP): Übersichtsblatt nachziehen (`OPEN_STATES` statt `'received'` ×3, `<div role="dialog">`), `SheetFrame` + gemeinsamer Adress-Hook für beide Blätter, gemeinsamer Lade-Hook (`useListLoader`), Typ-Union für Listen/Detail (W1), K3-Regel „Grund passt zur Art“ dreifach.
- **Business Brain (nur gelesen, `log.md` 22.10.):** Eintrag vom 22.10. zu MVP-Zuschnitt („Basis-System“), einem **nahen Markteintritt-Termin** und einem geänderten Preismodell für KI-Kanäle — das Repo (Roadmap, Briefing) kennt diesen Stand **nicht**; Zahlen und Termin stehen bewusst nur im Vault. Vor dem nächsten AP mit Sirat abgleichen: Was heißt „Basis-System“ für die Baureihenfolge (AP-073, AP-067, AP-002 Druck), und was bedeutet der Termin für die Pilot-Vorführung?

## Nächster Schritt

1. Sirat: ADR 0038 ja/nein; `fastify`-Bump ja/nein; Widerspruch Business Brain ↔ Roadmap klären (siehe oben).
2. **Pilot-Vorführung** (ADR 0018, nach 7 Code-Scheiben fällig): Stand zeigen — Anmeldung, Übersicht, Quittieren, Heute, Suche, Blatt. Vorbereitung: `pnpm db:up`, `pnpm seed`, Service-Worker-Cache leeren (Q63), Adresse mit `#token=` aus der Seed-Ausgabe. Fragen mitnehmen: Wortlaut „nicht abgeholt“, Zeitwahl (AP-073), Tablets je Restaurant (Q72), Bestellnummern (Q69).
3. Danach nächstes Code-AP nach Rang: **AP-073** Zeitwahl beim Quittieren (Plan steht aus) — Bau-Platz ist frei; Klär-Platz: AP-046 pausieren oder AP-002 (Druck am Android-Handgerät, kann die Druck-Architektur kippen) vorziehen.

## Retrospektive (ADR 0018)

- **Was lief gut:** Der Zyklus mit 5–7 Prüfern ohne Vorwissen hat in jeder Scheibe echte Betriebsfehler vor der Vorführung gefunden (Suche übersah „Bitte ansehen“-Belege; „Keine Bestellung“ nach abgelaufener Bremse; Inlandsnummer fand nichts; eine kaputte Zeile kippte die ganze Liste). „Alle Befunde beheben“ kostete je Scheibe eine Runde, lieferte aber jedes Mal einen sauberen Nachcheck. Bau-Vorgaben F1–F12 statt Rückfragen hielten das Tempo, ohne zu raten.
- **Was hat gebremst:** **Gestapelte PRs.** #18 wurde 33 s nach #16 gemergt und landete im alten Basis-Zweig statt in `main` (B musste als #19 neu geöffnet werden); danach dreimal Doku-Konflikte, weil die AP-Datei auf jedem Zweig weitergeschrieben wurde und Doku-Commits per Cherry-pick mitreisten. Dazu der Service-Worker-Cache (Q63) zweimal, und der Vorführ-Server teilt Port und DB mit E2E/DB-Tests — jeder Prüflauf nahm Sirat die Testdaten weg. WIP-Limit eingehalten (Bau-Platz AP-074 → AP-072, Klär-Platz AP-046 ohne Bewegung); Zeitbox für Konzeptstücke nicht berührt (kein Konzeptstück in dieser Sitzung).
- **Was ändern wir (Vorschlag als ADR):** **„Scheiben nacheinander, nie gestapelt“** — eine Scheibe wird erst begonnen, wenn die vorige auf `main` ist (oder bewusst als ein PR gebündelt); AP-Status-Zeile und Reste nur im jeweils aktiven Zweig fortschreiben, Doku-Konflikte grundsätzlich mit der neueren Fassung lösen; Vorführ-Server nur zwischen Prüfläufen, nie parallel (Hinweis in `entwicklung.md`); Auto-Fix je PR direkt beim Öffnen einschalten (Ansage einmalig je AP). → `architect` schreibt den ADR, wenn Sirat zustimmt.
