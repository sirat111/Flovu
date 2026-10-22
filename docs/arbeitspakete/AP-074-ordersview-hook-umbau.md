# AP-074 · Übersicht entflechten: Befehlslogik aus `OrdersView.tsx` in einen Hook

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-21 · **Zuletzt geändert:** 2026-10-22
- **Herkunft:** Vorschlag Jarvis (Lehre aus AP-068), Auftrag Sirat 2026-10-21
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-21; Bau nach Freigabe des Plans
- **Phase:** fertig
- **Rang:** 2.85 — Notwendigkeit: `OrdersView.tsx` ist mit ~900 Zeilen (Komponente ~590) zu dicht; drei Prüf-Runden in AP-068 fanden Fehler genau in der Verflechtung von Befehlen, Ebenen, Neuladen und Fokus. AP-073 (Zeitwahl) und AP-067 (Live-Meldung) bauen in dieselbe Datei — vorher entflechten (Sirat 2026-10-21)
- **Epic:** AP-060
- **In Arbeit seit:** 2026-10-21 · **Fertig am:** 2026-10-22

## Ziel

> Als Jarvis (und jeder Prüfer) will ich die Befehlslogik der Übersicht in einem eigenen, testbaren Hook haben, damit die nächsten Scheiben (Zeitwahl, Live-Meldung) sie erweitern können, ohne eine 900-Zeilen-Komponente zu lesen — und ohne dass sich das Verhalten ändert.

Reiner Umbau (Refactoring): **kein neues Verhalten, keine neue Oberfläche, keine Textänderung.** Die Komponente `OrdersView` behält Laden, Blatt, Ebenen und Darstellung; die Befehls-Seite (Busy-Zustand/Sperre, Idempotenz-Schlüssel, `runCommand`, `finish`, Fehler-Hinweise, Toast, Neuladen nach Befehl, Fokus-Ziel) wandert in `useOrderCommands` (Name laut Prüfer-Vorschlag; endgültig im Plan). Alle 565 bestehenden Oberflächentests und 30 E2E-Tests bleiben unverändert und grün — sie sind die Abnahme.

**Vorführung:** Für Sirat ist nichts Neues zu sehen — die Vorführung ist der grüne Lauf von `pnpm check` und `pnpm test:e2e` ohne Änderung an einem Test, plus ein Blick auf die Zeilenzahlen vorher/nachher.

## Einordnung

- **Berührt:** [FEST] nichts fachlich (keine Regel, kein Zustand, keine Daten) · [STACK] React/Vite PWA (ADR 0034) · Skills `fluvo-offline-pwa` (Befehlsmuster), `fluvo-accessibility` (Fokus/Live-Regionen unverändert) · Befund `code-reviewer`/`react-reviewer` aus AP-068 („Hook fällig, nicht weiter aufschieben; AP-067 nicht in diese Datei“)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** jede Verhaltensänderung (auch kleine Textkorrekturen), Zeitwahl (AP-073), Live-Meldung (AP-067), Vorleser-Ansage neuer Bestellungen, Umbau von `OrderDetailSheet`/`NowBar`/`OrderColumns` (nur ihre Props dürfen sich ändern, wenn der Hook es verlangt), Textfrage Du/Sie

## Abnahmekriterien

- [x] Kein bestehender Test wurde geändert, gelöscht oder übersprungen (`git diff -- '*.test.*'` leer); `pnpm check` und `pnpm test:e2e` grün — 1.316 alte Tests unverändert + 89 neue Hook-Tests = 1.405 Unit/Oberfläche, 1.000 DB, 30/30 E2E (Jarvis selbst ausgeführt, 2026-10-21).
- [x] `OrdersView.tsx` enthält keine Befehlslogik mehr (grep auf `runCommand|busyRef|ackKeyRef`: 0 Treffer); Komponente 298 Zeilen, Datei 402; Hooks 296 / 58 / 53 Zeilen — alle ≤ 300 (geprüft).
- [x] Hooks eigenständig getestet: 11 Lock-Tests + 78 Befehls-Hook-Tests (Sperre, eigene Ebene, Neuladen je Ergebnis, Schlüssel-Regeln, Quittier-Fehler-Sichtbarkeit, Fokus-Ziele, Fokus und Stand der Liste); alle waren rot gegen leere Stubs; Verhalten über die Hook-Schnittstelle (geprüft).
- [x] Keine Änderung an Texten, ARIA, Fokus-Reihenfolge, Live-Regionen — E2E 30/30 inkl. axe hell/dunkel; beide Prüfer haben das DOM gegen `main` verglichen (geprüft).
- [x] `/review` durch `code-reviewer` + `react-reviewer` ohne Blocker (1 Sollte, 7 Kann — alle behoben, Nachcheck ohne neue Befunde); Zeilen vorher/nachher: `OrdersView.tsx` 915 → 402 (Komponente 298); neu `use-order-commands.ts` 296, `use-command-lock.ts` 58, `use-command-focus.ts` 53, `layer-requests.ts` 49, `OverviewNotes.tsx` 204; `end-actions.ts` 143, `needs-ack.ts` 29 (geprüft).

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Schnitt des Hooks, Reihenfolge der Schritte, was Prop wird |
| 2 | `tdd-guide` | Hook-Tests zusätzlich (rot gegen den noch nicht vorhandenen Hook) |
| 3 | Umsetzung (Skill `fluvo-offline-pwa`) | Umbau in kleinen Schritten, nach jedem Schritt grün |
| 4 | `code-reviewer`, `react-reviewer` | Prüfung ohne Vorwissen; `a11y-architect` nur, falls Props an Bausteinen geändert wurden |

## Schritte

1. Plan, Freigabe. 2. Hook-Tests zuerst. 3. Umbau in Schritten (Schlüssel/Sperre → runCommand/finish → Hinweise/Toast → Fokus). 4. `/review`, `/verify`, `/handoff`.

## Plan (Phase 1, 2026-10-21) — `planner`

**Schnitt (Empfehlung: zwei Hooks, weil einer ~350 Zeilen würde):**
- `orders/use-command-lock.ts` (~70 Zeilen): Sperre und Toast — `busyRef`/`pending`, `lock`, `acquire/release/isBusy`, `showBusy`, `showToast`, `dismissToast`. Allgemein, ohne Ebenen prüfbar.
- `orders/use-order-commands.ts` (≤ 260 Zeilen, nutzt den Lock): **die Ebene `layer` komplett** (alle Schreiber sind Befehlslogik; die View stellt sie nur dar), `stale`, `ackFailure`, Idempotenz-Schlüssel, `runCommand`, `finish` je Ursprung, `failLayer`, `acknowledge*`, `confirmAdvance/End`, `open*/closeLayer`, Fokus-Refs und die zwei Fokus-Effekte. Eingaben: API, `openSheetId` (Hook spiegelt in eigenen Ref — nach `await` nur daraus lesen), `orders`/`listPhase`, `closeSheetAfterCommand`, `reloadAfterCommand` (= `startReload(false, true)`), `onExpired`, zwei Refs. Ausgaben: Zustand + stabile Handler.
- Reine Verschiebungen: Hinweis-Bausteine (`DoneFoot`, `StaleNote`, `AcknowledgeFailureNote`, `ListNotes`, `IncompleteNote`) nach `orders/OverviewNotes.tsx` (~120 Zeilen); Typen `StaleCommand`/`StaleNotice`/`AcknowledgeFailure`/`CommandOrigin` und Text-Bausteine nach `end-actions.ts`; Sichtbarkeits-Regel des Quittier-Fehlers als reiner Helfer.
- **Bleibt in `OrdersView`:** Laden (Reducer, `fetchOpen`, `startReload`, Sichtbarkeit), Blatt-Auswahl/URL/popstate, `covered`, Fehlerüberschrift-Fokus, Hinweise-Ansage, JSX. `useOpenOrders` kommt erst mit AP-067 (ändert das Laden).
- **Zielgrößen:** Komponente ~280–300 Zeilen, Datei ~400 (mit Reducer/Laden), Hooks ≤ 260 / ~70. Notfalls dritter Hook `useCommandFocus` (~45).

**Wichtigster Befund:** Die Reihenfolge der Effekte trägt das Verhalten (Blatt zu → Ebene zu → Abdeckung → Spalten-Fokus → Fehlerüberschrift). Der Hook wird **nach** dem Effekt „Blatt zu“ aufgerufen, sonst setzt bei gleichzeitigem Schließen ein anderer den Fokus zuletzt.

**Schritte** (ein Zweig von `main`, ein Commit je Schritt, nach jedem Schritt `pnpm check` + OrdersView-Tests grün; kein Text, keine ARIA-Angabe, keine Klasse ändert sich):

| # | Inhalt | Fertig, wenn |
|---|---|---|
| T | Hook-Tests zuerst (`tdd-guide`): `use-command-lock.test.ts` (zweites `acquire` scheitert, `release` räumt nur den Warte-Toast, `showBusy` zweimal hörbar); `use-order-commands.test.tsx` mit `renderHook` + Deferred-API und schlanker Host-Komponente für den Fokus: Busy-Sperre, eigene Ebene (Blatt wechselt während des Befehls per `rerender`), überholendes Neuladen je Ergebnis (ok/conflict/not_found einmal; unklar auf Ebene einmal, Ebene bleibt; bad_request/forbidden keins; session_expired → `onExpired`; nach Unmount nichts), Schlüssel-Regeln (gleich nach unklar, neu nach bad_request/forbidden/ok/conflict, nur ein Platz), Quittier-Fehler-Sichtbarkeit (`sheetId`, `sheetReloadKey`), Fokus-Ziele | rot, weil Module fehlen — zusätzlich einmal gegen leere Stubs, damit die Prüfungen selbst rot sind |
| S1 | Hinweis-Bausteine → `OverviewNotes.tsx`; Typen/Textbausteine → `end-actions.ts` | 565 Tests grün, Datei ~115 Zeilen kürzer |
| S2 | `useCommandLock`; `runCommand` nutzt `acquire/release/showToast` | Lock-Tests grün, kein `busyRef` in der View |
| S3 | `useOrderCommands` (größter, mechanischer Diff ~600 Zeilen); Fokus-Refs vorerst als Eingabe | Hook-Tests Sperre/Ebene/Neuladen/Schlüssel grün; kein `runCommand`/`ackKeyRef` in der View |
| S4 | Fokus in den Hook; Hook-Aufruf direkt nach dem Effekt „Blatt zu“ | Fokus-Tests + `acknowledge-flow` Fokus-Tests grün |
| S5 | Sichtbarkeits-Helfer, Kopfkommentar aufteilen, Zeilenzahlen ins AP | `pnpm check`, `pnpm test:e2e` 30/30, Zahlen eingetragen |

**Risiken:** veraltete Werte nach `await` (nur Refs lesen; keine `useCallback` mit unvollständigen Abhängigkeiten) · Reihenfolge in `finish`/`runCommand` (`triggerRef = null` **vor** `closeSheet`; Fokus-Refs vor `setLayer`; kein zusätzliches `await` zwischen Ergebnis und `finish`) · Fokus-Effekt muss an `[listPhase, orders]` hängen, nicht nur `listPhase` · `eslint-plugin-react-hooks` 7 Compiler-Regeln (Refs mit Endung `Ref`, kein `.current` im Render, `lock` aus `pending` ableiten) · Tests hängen an `.scrim`, `.lane--ack h2`, `data-ack-id`, `tabindex=-1` — Markup unverändert · `OrderDetailSheet` behält stilles Nachladen und `onAcknowledgeSlotChange` (beim Abbau `false` → Ref im Hook) · Props der Bausteine bleiben unverändert · `Toast.onDone` löscht weiter jeden Toast — nicht „reparieren“.

**Schätzung:** 1,5–2 Sitzungen (Tests 0,5 · S1–S5 1 · Review/Verify 0,5), ein PR mit 5–6 Commits. `renderHook` ist in `@testing-library/react` enthalten — keine neue Abhängigkeit.

**Annahmen:** „≤ 300“ gilt für die Komponente, nicht die Datei (~400 mit Reducer/Laden) · die Ebene gehört dem Hook · neue Testdateien zählen nicht als „geänderte Tests“ · Oberflächen-Zustandstypen brauchen kein Zod-Schema (heute auch nicht).

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-10-21 (Komponente ≤ 300 bei Datei ~400; zwei Hooks)
- [x] 2 · Testen zuerst — 87 Hook-Tests (`use-command-lock.test.ts` 11, `use-order-commands.test.tsx` 76) geschrieben, rot gegen fehlendes Modul **und** gegen leere Stubs (87/87); bestehende Übersichts-Tests unverändert grün (2026-10-21, `tdd-guide`)
- [x] 3 · Bauen — Umbau in S1–S5, `pnpm check` grün (1.403 Unit/Oberfläche, 1.000 DB), kein bestehender Test geändert; Abweichungen: zwei Zusatzdateien `use-command-focus.ts` (51) und `layer-requests.ts` (49, wegen Import-Zyklus), `use-order-commands.ts` 294 statt ≤ 260, `OverviewNotes.tsx` 204 statt ~120 (2026-10-21)
- [x] 4 · Prüfen — `code-reviewer` + `react-reviewer` ohne Vorwissen, Blocker: keine. Gemeinsamer Hauptbefund: Spiegeln der Eingaben in Refs per `useEffect` ließ ein Fenster nach nicht-diskreten Commits (→ `useLayoutEffect`); dazu Typen enger (`FailedStatus`, `Pick<OpenOrderListItem>`, `Layer | null`), Kommentare, zwei tote Exports, zwei Zusatztests. Nachcheck `react-reviewer`: alles korrekt, nichts Neues (2026-10-21)
- [x] 5 · Verifizieren — `pnpm check` grün (von Jarvis selbst: 1.405 Unit/Oberfläche, 1.000 DB), `pnpm test:e2e` 30/30, `pnpm audit --prod` ohne Befund, keine Geheimnisse/Personendaten in neuen Dateien; kein DB-/Routen-/Log-Code berührt → `security-reviewer`, `tenant-isolation-guard`, `compliance-guard` nicht nötig (2026-10-21)
- [x] 6 · Vorführen und Sichern — Vorführung von Sirat abgenommen 2026-10-22 (grüner Lauf, Zeilen 915 → 402; App am 22.10. zusätzlich am Rechner gezeigt); **PR #15 gemergt** (`main` = 1bc36a3). Sichern: Skill `fluvo-offline-pwa` und `code-uebersicht.md` werden mit `/handoff` am Sitzungsende nachgezogen

## Braucht von Sirat

- **Frage 1:** Reicht „Komponente ≤ 300 Zeilen“ bei einer Datei von ~400 (Laden bleibt bis AP-067 drin)? Empfehlung: ja.
- **Frage 2:** Zwei Hooks (`useCommandLock` + `useOrderCommands`) statt einem? Empfehlung: ja (Größe, Sperre getrennt prüfbar).
- ~~Freigabe des Plans~~ — **erteilt 2026-10-21**, beide Fragen mit ja. Zweig `chore/ap-074-ordersview-hooks` von `main`, sobald PR #14 gemergt ist.

## Ergebnis

- `OrdersView.tsx` 915 → 402 Zeilen (Komponente 298); Befehlslogik in `use-order-commands.ts` (296), `use-command-lock.ts` (58), `use-command-focus.ts` (53); reine Verschiebungen `OverviewNotes.tsx` (204), `layer-requests.ts` (49), `end-actions.ts`, `needs-ack.ts`. 89 neue Hook-Tests, kein bestehender Test geändert; `pnpm check` 1.405 + 1.000 DB, E2E 30/30, Audit sauber. PR #15 gemergt 2026-10-22.
- Hauptbefund der Prüfung (beide Prüfer unabhängig): Spiegeln der Eingaben in Refs per `useEffect` ließ ein Fenster nach nicht-diskreten Commits → `useLayoutEffect`. Lehre für den Skill: Latest-Ref-Muster mit `useLayoutEffect`, Handler stabil über Refs.
- **Reste (nicht Teil des Umbaus, als Fragen führen):** (1) Rückfrage-Ebene behält nach `bad_request` denselben Idempotenz-Schlüssel, Quittieren erneuert ihn — Ungereimtheit; (2) `session_expired` nach Abbau der Ansicht löst kein `onExpired` aus; (3) Rufnummern nicht E.164-normalisiert (`contact_phone` Freitext) — Skill `fluvo-compliance` verlangt es, Suche in AP-072 umgeht es per Ziffernvergleich.
- Wackeltest `App.anmelden.test.tsx` separat untersucht (eigene Sitzung): Test-Problem, kein App-Fehler; Korrektur liegt uncommittet auf eigenem Zweig.
