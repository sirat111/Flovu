# Übergabe 2026-10-29/30 · AP-070 Bestellung von Hand (Teile D1b, D2, E-a, E-b1)

## Erledigt

**Geprüft** (Arbeitszyklus je Teil: Tests zuerst rot → grün, Prüfer ohne Vorwissen bis keine Blocker/Muss offen, `pnpm check` im eigenen Lauf grün, Browser-Tests grün):

- **D1b Mindestwert-Ausnahme** — gemergt ([PR #37](https://github.com/siratjan/Fluvo/pull/37)). Sirat hat ausprobiert und angenommen.
- **D2 Server: Ortsnamen-Schutz** — gemergt ([PR #38](https://github.com/siratjan/Fluvo/pull/38)). Kaputter Ortsname aus der Straßenliste → Rückfall „PLZ …“, erweiterte Zeichensperre.
- **D2 Oberfläche: Straßenvorschläge** — gemergt ([PR #39](https://github.com/siratjan/Fluvo/pull/39)). Combobox ab 2 Zeichen, Ort wird übernommen wenn eindeutig, Hinweise „bitte Ort wählen“ / „Ort prüfen“ / „Ort geändert auf …“, OSM-Hinweis als Fußzeile, Tipp-Schutz am Tablet. Drei Prüfrunden. Sirat am Gerät: „passt“.
- **E-a Test-Infrastruktur** — [PR #40](https://github.com/siratjan/Fluvo/pull/40) offen, CI grün, **wartet auf Sirats Merge**. `FLUVO_E2E_PORT`, Wackel-Test Anmeldung (Ursache belegt, `useLayoutEffect`), Seed rund um die Uhr offen, erfundene PLZ 99910.
- **E-b1 Kein Netz → auf Papier** — fertig, geprüft, verifiziert, **nicht committet**, Zweig `feat/ap-070-e-b1-offline` (auf E-a). Letzter Lauf: `pnpm check` grün (3343 Unit/Web, 1295 DB, 11 übersprungen), e2e 153/153 (`FLUVO_E2E_PORT=4179`), Audit unverändert (AP-048), keine Geheimnis-Dateien. Fünf Prüfrunden (Code, React, Barrierefreiheit, stille Fehler, Sicherheit, Mandantentrennung), letzte ohne Blocker/Muss.

**Ungeprüft:**
- E-b1 am echten Gerät nur teilweise: Sirat hat sich am Handy angemeldet und ist bei der Straßen-/Offline-Checkliste stehen geblieben (Wunsch Suchfeld-Fokus, Preis von Hand kamen dazwischen). Flugmodus-Test, „Server gestört“, Bildschirmtastatur über der Vorschlagsliste: offen.
- Vorleser (VoiceOver/NVDA), 200 % Zoom, Windows-Kontrastmodus: nur über Code-Prüfung und axe, nicht von Hand.
- Doku-Nachzug dieser Sitzung (`doc-updater`, `code-erklaerer`) nicht gegengelesen.

## Entscheidungen

Mit Datum in [AP-070](../../arbeitspakete/AP-070-handannahme-oberflaeche.md), [AP-077](../../arbeitspakete/AP-077-gesamtpreis-von-hand.md) und [Q62](../../open-questions.md); neue ADRs [0045](../../decisions/0045-verbindungs-und-stoerungserkennung-tablet-app.md) (Verbindungs- und Störungserkennung; Punkte 1–4 angenommen, technische Punkte 5–8 **vorgeschlagen**, Sirats Ja fehlt) und [0046](../../decisions/0046-gesamtpreis-von-hand.md) (Gesamtpreis von Hand); Nachträge an ADR 0013 und 0035.

- **Sirat:**
  - Offline keine Summe; nach Rückkehr Hinweis „schon auf Papier? verwerfen“ ohne Sperre.
  - Server gestört (5xx / Datenbank nicht erreichbar) = wie offline.
  - Übersicht zeigt offline die Papier-Meldung, „+ Neue Bestellung“ bleibt nutzbar (Prototyp-Abweichung, ADR 0044).
  - Gesamtpreis von Hand (Q62): jede Annahme-Kraft, keine Grenze, kein Grund, billiger und teurer; Mindestwert gilt gegen die bestellte Summe → AP-077.
  - Wunsch: Tipp auf Bestellart setzt Fokus direkt ins Suchfeld (Teil E, E-c2).
- **Jarvis (nach Prüfbefunden):**
  - `GET /api/health` prüft die Datenbank, gebündelt (eine Prüfung gleichzeitig, 1 s Merker), Bremse 120/min je IP ohne globalen Deckel, gebremst → gemerktes Ergebnis ≤ 15 s sonst 503.
  - Tablet zählt nur 200 + `{ok:true}` als erreichbar; Anmeldeportal und fremdes 429 = nicht erreichbar.
  - Pool: Verbindung holen höchstens 5 s, Client-Zeitlimit je Abfrage `statement_timeout` + 5 s, Keepalive 10 s, Fehler ruhender Verbindungen fangen.
  - Während „Verbindung wird geprüft“ bleibt eine fertige Summe stehen; online wird nicht regelmäßig geprüft.
  - OSM-Link nicht in der Tab-Folge (benannte Abweichung; Lizenzseite als Folgescheibe).

## Geänderte Dateien (die wichtigsten)

- Tablet: `apps/web-staff/src/new-order/StreetField.tsx`, `use-street-search.ts`, `use-box-tap.ts`, `outage-marks.ts`, `NewOrderPage.tsx`, `DeliveryFields.tsx`; `apps/web-staff/src/connectivity/*` (neu); `apps/web-staff/src/api/health.ts`, `http.ts`; `App.tsx`, `Shell.tsx`.
- Server: `apps/api/src/routes/health.ts` (neu), `apps/api/src/app.ts`; `packages/db/src/ping.ts` (neu), `pool.ts`; `packages/schemas/src/http/health.ts`, `delivery-reads.ts`; `packages/core/src/delivery-places.ts`.
- Tests/Werkzeug: `tools/e2e/e2e-port.ts`, `e2e/offline.spec.ts`, `e2e/lieferung.spec.ts`, `apps/api/seed/run-seed.ts`.
- Design-System: `docs/konzept/oberflaechen/design-system/bausteine.css` (aktive Vorschlagszeile `--color-info`), `pruefung/kontrast.mjs`.
- Doku: AP-070, neu AP-076, AP-077, `docs/arbeitspakete/README.md`, `docs/open-questions.md`, `docs/entwicklung.md`, `docs/betrieb-tablet-vorfuehrung.md`.
- Lokal, nie ins Repo: `.claude/launch.json` (eigene WLAN-Adresse, siehe `ipconfig`), Zertifikat in `C:\Users\sirat\.fluvo-certs`.

## Offen / blockiert

- **PR #40** (E-a): wartet auf Sirats Merge.
- **E-b1**: wartet auf Sirats Gerätetest (Flugmodus, Übersicht offline, „Server gestört“) und Ansage zum Commit; PR erst nach Merge von #40 (gestapelt).
- **AP-077 Gesamtpreis von Hand**: offen, ob die Liefergebühr im gesetzten Preis enthalten ist oder oben drauf kommt; Ansage für Code fehlt.
- **AP-076 DB-Verbindungen verwerfen**: vorgeschlagen, vor dem ersten Internet-Deployment nötig.
- **Vor dem Internet-Deployment** (ADR 0035): `trustProxy` eng auf Proxy-Adresse, Bremsschlüssel IPv6 /64.
- Bekannt für Teil E: Anmeldeseite zeigt bei Störung nur „Etwas ist schiefgelaufen“ statt Papier-Hinweis.
- Folgepunkte: Prototyp `render.js` ans Straßenfeld angleichen; Claude-Design-System `.sug__opt` auf `--color-info`; Lizenzseite „Lizenzen / Datenquellen“; Demo-Skript `apps/api/demo/*` noch mit PLZ 10115; gemeinsamer Such-Hook Artikel/Straßen; Q52/Q76 Fehlerüberwachung; Q57 ODbL beim Anwalt; Q10-Ergänzung.

## Nächster Schritt

1. `git status` auf `feat/ap-070-e-b1-offline` prüfen. Ist PR #40 gemergt: `main` nachziehen, in den E-b1-Zweig mergen.
2. Mit Sirat den Gerätetest E-b1 zu Ende führen (Checkliste in dieser Sitzung: Straßenvorschläge mit „Lin“, Mindestwert-Doppeltipp, Flugmodus an/aus auf `/neu` und in der Übersicht, optional „Datenbank aus“ für „Server gestört“). Vorher: Docker Desktop läuft? `pnpm db:up`; Server fürs Gerät per `preview_start serve-geraet` (`https://<WLAN-Adresse>:8443`); Geräte-Code steht im Log des Seeds (`serve-lokal` startet Seed neu → neuer Code).
3. Bei „passt“: `/verify` direkt vor dem Commit, E-b1 committen (ohne `.claude/launch.json`), pushen, PR gegen `main`.
4. Danach Teil E weiter nach Plan in AP-070: **E-b2** Fehlerwege und Ansagen (plus Anmeldeseite bei Störung) → E-e0 iPad-Vorprüfung → E-c1 Tipp-Schutz → **E-c2** Zurück-Geste, Pfeiltasten, **Fokus ins Suchfeld** → E-d1 feste Höhe und „Tastatur offen“ → E-d2 Zettel-Leiste → E-d3 Zoom/forced-colors → E-e Gerätedurchgang.

## Retrospektive

- **Gut:** Tests zuerst und unabhängige Prüfer haben echte Fehler gefunden, die sonst am Tresen aufgetaucht wären (Geister-Tipp, hängende „wird geprüft“, Datenbank-Ausfall als „online“, dauerhaft „gestört“ nach einer hängenden Verbindung); der eigene Blick im Browser fand den Breitenfehler der Vorschlagsliste, den kein Test sah.
- **Gebremst:** Zu viele Prüfrunden je Scheibe (E-b1: fünf), weil jede Runde neue Server-Tiefe aufmachte; DB-Tests und e2e liefen einmal gleichzeitig und kollidierten; Merge-Status von PRs mehrfach falsch angenommen.
- **Ändern:** Scheiben schärfer schneiden (Server-Härtung wie `/api/health` als eigene Scheibe statt in die Oberflächen-Scheibe); vor jeder Prüfrunde festlegen, welche Prüfer nötig sind; vor „gemergt“ immer `gh pr view` prüfen. WIP: AP-070 (Bau) und AP-046 (Klär, seit 2026-10-19 ohne Bewegung) — Limit 2 eingehalten, AP-046 mit Sirat klären (pausieren oder weiterführen). Keine Konzept-Zeitbox überschritten. Ablaufänderung als ADR-Vorschlag nicht nötig (nur Disziplin).
