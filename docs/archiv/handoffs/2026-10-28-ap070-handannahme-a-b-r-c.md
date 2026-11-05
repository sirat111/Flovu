# Übergabe 2026-10-27/28 · AP-070 Bestellung von Hand (Teile Name, 0, A, B, R, C)

## Erledigt

**Geprüft** (Arbeitszyklus je Teil: Tests zuerst rot → grün, Prüfer ohne Vorwissen bis keine Blocker offen, `pnpm check` im eigenen Lauf grün, Vorführung im Browser):

- **Kern-Änderung „Name nur Hinweis“ (Q62) + Teil 0 Testdaten** — gemergt ([PR #29](https://github.com/siratjan/Fluvo/pull/29)); Doku dazu gemergt ([PR #30](https://github.com/siratjan/Fluvo/pull/30)).
  - `createOrder` lehnt fehlenden Namen nie ab; Vorschau liefert `contact_name_expected` (`expectsContactName`).
  - `pnpm seed`: 3 Zonen, Ort mit Ortsteil, doppelter Ortsname, „Lin…“-Straßen, Artikel 23 mit Extras, Artikel 24 „aus“.
- **Teil A + B** — [PR #32](https://github.com/siratjan/Fluvo/pull/32), CI grün, **wartet auf Sirats Merge**.
  - Seite `/neu`: Karte, Zettel, Summe nur vom Server.
  - Zwei Schritte wie Prototyp (Artikel mit Rufnummer im Zettel / Kunde mit Name, Zahlung, Notiz).
  - Anlegen genau einmal (Sperre + identischer Body), Bestätigung mit Server-Summe.
  - Entwürfe im Arbeitsspeicher (Personenwechsel ja, Geschäftstag-Ende nein, Neu-Einrichten nein).
- **Teil R** — [PR #33](https://github.com/siratjan/Fluvo/pull/33), gestapelt auf #32 (Basis `feat/ap-070-a-new-order-page`), **wartet auf Merge nach #32**.
  - Bis zu 3 parallele Eingaben mit Kopfleiste („Abholung · 1 Artikel · …711“).
  - Ungeklärte Eingabe hervorgehoben und blockiert nicht; volles Tablet bleibt in der Übersicht.
- **Teil C** — fertig, geprüft, vorgeführt (Suche „23“ → groß → extra Käse → Summe 13,00 € vom Server). **Nicht committet**, Zweig `feat/ap-070-c-search-extras` (auf R aufbauend).
  - `pnpm check` grün: 2680 Unit/Web, 1232 DB, 11 übersprungen wie bisher. `npx playwright test` 118/118.
- **Nebenbei:** Wackelnder Einladungs-Test (PIN „4242“) in eigener Sitzung repariert — liegt **uncommittet** auf `fix/redeem-invitation-pin-leak-check` in jener Sitzung.

**Ungeprüft:**
- Vorleser-Durchgang (NVDA/VoiceOver), 200 % Zoom und echtes Tablet für alle Teile.
- Pfeiltasten in der Extras-Auswahl nur in jsdom geprüft, nicht im echten Browser.
- Doku-Nachzug dieser Sitzung (Roadmap, offene Fragen, ADRs, Code-Übersicht) von `doc-updater`/`code-erklaerer` geschrieben, nicht von einem zweiten Agenten gegengelesen.

## Entscheidungen

Alle mit Datum in [AP-070](../../arbeitspakete/AP-070-handannahme-oberflaeche.md) (Abschnitt vor „Braucht von Sirat“); neue ADRs [0042](../../decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md) (Entwürfe nur im Arbeitsspeicher, ein Geschäftstag), [0043](../../decisions/0043-genau-einmal-anlegen-tablet-app.md) (genau einmal anlegen), [0044](../../decisions/0044-prototyp-abgleich-in-jeder-oberflaechen-pruefung.md) (Prototyp-Abgleich, vorgeschlagen).

- **Sirat:**
  - F1: „Name Pflicht“ = Hinweis, keine Sperre (Q62; ADR 0040 Nachtrag).
  - F5: mehrere Eingaben parallel (max. 3).
  - Entwürfe überstehen Personenwechsel und Anmeldung, nur im Arbeitsspeicher.
  - Höchstens bis Ende Geschäftstag (gesperrte nur durch bewusstes Verwerfen).
  - Teil R vor C.
  - Kopfknopf in der Übersicht öffnet immer eine neue Eingabe.
  - „Eingabe verwerfen“ für jede offene Eingabe schon ab R.
  - Kunde als eigener Schritt 2 wie im Prototyp.
- **Jarvis (nach Prototyp bzw. Prüfbefunden):**
  - Nach unklarem Ausgang gilt keine Ablehnung beim Wiederholen als sicher.
  - Nach dem Anlegen bleiben nur die letzten 3 Ziffern der Rufnummer.
  - Umschalter 52 px.
  - Neue Scheibe **C2** (Stücke einzeln, Größe ändern).
  - Feste Tablet-Höhe und `kb-open` → Teil E.
- **ADR-Vorschlag (Status „vorgeschlagen“):** Prototyp-Abgleich als fester Teil jeder Prüfrunde für Oberflächen — wartet auf Sirats Ja.

## Geänderte Dateien (die wichtigsten)

- `apps/web-staff/src/new-order/`:
  - Seite, Zettel, Karte: `NewOrderPage.tsx`, `OrderTicket.tsx`, `MenuPanel.tsx`
  - Kundenangaben und Bestätigung: `CustomerFields.tsx`, `ConfirmSheet.tsx`, `OrderConfirmation.tsx`
  - Eingaben und Kopfleiste: `DraftsBar.tsx`, `draft-label.ts`
  - Suche und Positionsblatt: `ItemSearch.tsx`, `PositionSheet.tsx`
  - Modell und Hooks: `order-draft.ts`, `use-drafts-store.ts`, `use-create-order.ts`, `use-order-preview.ts`, `use-menu-search.ts`, `submission-signal.ts`
- `apps/web-staff/src/Shell.tsx`, `App.tsx`, `ErrorBoundary.tsx`, `main.tsx`, `api/new-order.ts`, `api/http.ts`, `styles.css`, `icons.tsx`
- `packages/core/src/create-order.ts`, `preview-order.ts`, `contact-name-rule.ts`
- `packages/schemas/src/create-order.ts`, `http/order-preview.ts`, `http/create-order-receipt.ts`, `http/invalid-input.ts`
- `apps/api/seed/run-seed.ts`
- E2E: `e2e/neue-bestellung.spec.ts`, `e2e/mehrere-eingaben.spec.ts`, `e2e/suche-extras.spec.ts`
- Skills: `.claude/skills/fluvo-offline-pwa`, `fluvo-accessibility`
- Doku: `docs/arbeitspakete/AP-070-…`, `AP-060-…`, `docs/open-questions.md` (Q62, Q75, Q76 …), `docs/roadmap.md`

## Offen / blockiert

- **PR #32 und #33:** warten auf Sirats Merge (erst #32, dann #33).
- **Teil C:** wartet auf Sirats Commit-Ansage, dann PR (Basis `feat/ap-070-r-parallel-drafts`, nach Merge von #33 auf `main`).
- **Reihenfolge C2 vs. D:** Sirat entscheidet. Empfehlung Jarvis: **D zuerst**, denn ohne D kann die Tablet-Annahme keine Lieferung anlegen.
- **Q63 (neue App-Fassung auf dauerlaufendem Tablet):** **dringend vor dem Piloten.** Bei der Vorführung lief der Browser noch mit der Vortagsfassung aus dem Service Worker.
- **Rechtsfragen für den Anwalt:**
  - Q10: unbegrenzte Haltedauer gesperrter Entwürfe mit Kundenangaben.
  - Q75: Ablage auf dem Gerät.
- **Fehlender Leseweg:** erledigte Bestellung vom Vortag ist in der Annahme nicht auffindbar (neue offene Frage Q77).
- **Wackelnde Tests unter Last:** `App.today`, `App.errors`, `App.overview`, `App.anmelden` — einzeln grün, im Gesamtlauf gelegentlich rot. Eigene Scheibe nötig.
- **Fix-Zweig Einladungs-Test:** `fix/redeem-invitation-pin-leak-check` wartet auf Commit-Ansage in seiner Sitzung.
- **AP-048** (Sicherheits-Updates zod u. a., 1 Fund „hoch“): Ansage steht aus — vor echtem Pilotbetrieb erledigen.
- **Markteintritts-Termin:** offen, das frühere Datum ist gestrichen (Sirat 2026-10-30). Mit A/B steht Abholung/Mitnehmen; Lieferung (D), Druck und Q63 fehlen.

## Nächster Schritt

1. Sirat fragen:
   - **Teil C committen?** Wenn ja: auf Zweig `feat/ap-070-c-search-extras` `pnpm check` laufen lassen, Code und Doku getrennt committen (`.claude/launch.json` **nicht** mitnehmen), PR gegen `feat/ap-070-r-parallel-drafts`.
   - **C2 oder D zuerst?**
2. **Für D1** (Lieferung mit Ortswahl, Plan-Zeile „D1“ in AP-070): neuer Zweig von C.
   - `tdd-guide` Phase 2 mit folgendem Auftrag:
     - Prototyp `docs/konzept/oberflaechen/prototyp/annahme-bestellung/` Schritt 2 Lieferung (`zoneBox`, Ortswahl, „Kunde und Adresse“) als Vorlage.
     - Server-Lesewege `GET /api/delivery-places`, `POST /api/streets/search`, Vorschau mit Ort (AP-069).
     - Beträge erst mit Ort („Summe nach Ortswahl“, T1 = (c)).
     - Zone, Gebühr, Mindestwert/Fehlbetrag, Lieferzeit, Ablehnungen ohne Summe.
     - Kein „Anderer Ort“ (F3: Hinweis „Nicht im Liefergebiet — als Abholung aufnehmen?“).
     - Adresse ist Pflicht im Schema.
   - Danach Prüfrunde wie gehabt: code, react, a11y **mit Prototyp-Abgleich**, silent-failure, compliance (Adresse = Personendatum).

## Retrospektive (ADR 0018)

- **Gut:**
  - Unabhängige Prüfer haben vor jeder Vorführung echte Fehler gefunden: falsche Summe beim Umschalten, Wege zu Doppelbestellungen, Fokusverlust.
  - Tests-zuerst hat jede Nachbesserung abgesichert.
  - Kleine PRs je Teil.
- **Gebremst:**
  - Viele Nachbesserungsrunden je Teil (B: 4 Runden).
  - Eine Prototyp-Abweichung (Kunde im Zettel statt eigener Schritt) fiel erst Sirat bei der Vorführung auf.
  - Teil A wurde nicht vor Beginn von B committet.
  - Gelegentlich wackelnde Tests unter Last.
- **Ändern:**
  - Prototyp-Abgleich gehört schon in den Auftrag für Phase 2/3 und in jede Prüfrunde (ADR-Vorschlag liegt vor).
  - Jeden Teil vor dem nächsten committen (auf Ansage).
  - Wackelnde Tests als eigene Scheibe.
- **WIP-Limit:** eingehalten. In Arbeit sind AP-070 (Bau) und AP-046 (Klär); Epics zählen nicht.
- **Zeitbox Konzept:** In dieser Sitzung lief kein Konzeptstück über 3 Runden.
