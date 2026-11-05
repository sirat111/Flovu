# Übergabe 2026-10-21 · Quittieren (AP-068) — Server und App, Abschluss AP-066

Sitzung: Jarvis mit Sirat (21.10., lang) · `main` auf `4bc80dd` (PR #13) · Zweig `feat/ap-068-quittieren-app` mit **PR #14 offen** (CI lief beim Schreiben) · Vorgänger: [2026-10-21-ap063-ap065-anmeldung-uebersicht.md](2026-10-21-ap063-ap065-anmeldung-uebersicht.md)

## Erledigt

**Geprüft (Befehle ausgeführt, Ergebnis gesehen)**

- **PR #11** (AP-066 Übersicht-Oberfläche) und **PR #12** (Doku-Abschluss AP-066) **auf `main`**, beide auf Sirats Ansage gemergt; AP-066 `fertig (geprüft)`.
- **[AP-068](../../arbeitspakete/AP-068-quittieren.md) Quittieren fertig (geprüft)** — Vorführung von Sirat abgenommen.
  - **Server (PR #13 auf `main`):** Merkmal `orders.acknowledged` (kein Zustand, ADR 0010/0015), Kern-Befehl `acknowledgeOrder` (nur offene Bestellungen, idempotent, Zwei-Tenant, kanalblind), Ereignis `order.acknowledged` (Payload leer), Route `POST /api/orders/:id/acknowledge` (ungültige ID → 404 wie fremd/unbekannt), Migration `0016` (nur `UPDATE (acknowledged)`), `createOrder` nimmt `acknowledged` von der Eingangsschicht — **Hand-Bestellungen gelten als direkt quittiert**; `order.created` trägt das Merkmal; Demo Abschnitt 21.
  - **App (PR #14):** Spalte „Quittieren“ als erste von drei, Jetzt-Leiste mit echtem Knopf und „Eingang“-Vorlese-Zusatz, Blatt mit Quittieren als Haupt-Aktion („Quittiert · Bon noch nicht gedruckt“), ein Tipp ohne Rückfrage; eine Regelstelle `needs-ack.ts`; Busy-Zustand je Bestellung, Befehle wirken nur auf ihre eigene Ebene, Neuladen nach jedem Befehl (überholend), ehrliche Texte bei unklarem Ausgang mit Neuladen von Liste und Blatt, Fokus nach Zeilen-Quittieren auf den nächsten Knopf, `scroll-padding-top` für die klebende Leiste; AP-066-Reste erledigt (Toast „war bereits …“, 403 ohne „Erneut versuchen“, eine Live-Region je Befehl, gemeinsames `api/http.ts`). **Altlast behoben:** das Zeitlimit der App galt nur bis zu den Antwort-Kopfzeilen, nicht fürs Lesen des Bodys (auch Anmeldung) — mit der neuen Sperre hätte das alle Knöpfe blockieren können.
  - Letzter Stand: `pnpm check` grün (**1.316 Unit/Oberfläche, 1.000 DB** + 11 übersprungen), `pnpm test:e2e` **30/30**, `pnpm demo` grün, `pnpm audit --prod` ohne Befund. Server: sechs Prüfer; App: fünf Prüfer plus drei Nachcheck-Runden — keine Blocker.
- **Doku nachgezogen:** ADR 0010/0021/0022 (Nachträge), K3 (Z. 71/167, K3-T17 gebaut), FA-05/FA-06, Datenwörterbuch, Epic AP-060 (Scheibe 8 fertig, L40/N2-03/N3-01), `entwicklung.md` (Demo 21 Abschnitte, Vorführ-Hinweise), Skills `fluvo-core-domain` und `fluvo-offline-pwa`, `code-uebersicht.md`, Roadmap, **Q68** (DB-seitiger Rückwärts-Schutz der Projektionsspalten), **Q69** (Bestellnummern fortlaufend vs. täglich ab 1).
- **Neue APs:** [AP-073](../../arbeitspakete/AP-073-zeitwahl-quittieren.md) Zeitwahl beim Quittieren (`vorgeschlagen`, Rang 2.9 — bei der Vorführung vermisst) · [AP-074](../../arbeitspakete/AP-074-ordersview-hook-umbau.md) Hook-Umbau `OrdersView.tsx` (`freigegeben`, Rang 2.85, Plan steht, Code angesagt).

**Ungeprüft**

- **PR #14 nicht gemergt**, CI lief beim Schreiben. Merge auf Sirats Ansage.
- Händischer Vorleser-Durchgang (NVDA/VoiceOver), 200 % Zoom, Slow-3G-Rückmeldung, `kontrast.mjs`-Lauf — bewusst offen (AP-068 Reste).
- Wackeltest `App.anmelden.test.tsx` (1 von 3 `pnpm check`-Läufen unter Last) — nicht untersucht.
- AP-074 und die README-Zeile dazu sind **uncommittet** auf dem App-Zweig (siehe Nächster Schritt).

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| Quittieren ohne Zeitwahl im Piloten; `confirmed_minutes` später als optionales Feld im selben Ereignis | Sirat 21.10. (Frage 1) | 0010 Nachtrag; K3/FA-06 Nachträge |
| Hand-Bestellung = direkt quittiert, gesetzt von der Eingangsschicht; Kern bleibt kanalblind | Sirat 21.10. (Frage 2) | 0010 Nachtrag |
| Ein Tipp ohne Rückfrage; Server sperrt Storno bei unquittierter Bestellung nicht; `http.ts` nur wenn klein | Sirat 21.10. (Fragen 3–5) | — (AP-068) |
| `acknowledged` bleibt Ja/Nein; „unquittiert gedruckt“ wird unabhängiges Merkmal/Ereignis | `architect`, Sirat 21.10. | 0010 Nachtrag |
| Grant `UPDATE (acknowledged)` (Migration 0016) | — | 0022 Nachtrag |
| Alle Review-Befunde beheben statt nur die drei großen | Sirat 21.10. | — |
| AP-073 (Zeitwahl) vor AP-072; AP-074 (Hook-Umbau) vor AP-073 | Sirat 21.10. | — |
| AP-074-Plan: Komponente ≤ 300 bei Datei ~400; zwei Hooks | Sirat 21.10. | — |
| Merges von PR #12/#13 durch Jarvis — **einmalige Ansage**, Regel (Sirat merged) unverändert | Sirat 21.10. | — |

## Geänderte Dateien (die wichtigsten)

- Server: `packages/core/src/acknowledge-order.ts`, `create-order.ts`; `packages/schemas/src/acknowledge-order.ts`, `create-order.ts`, `order-event.ts`, `http/route-bodies.ts`; `packages/db/migrations/0016_order_acknowledged_grant.sql`; `apps/api/src/routes/orders.ts`; `apps/api/demo/demo.ts`; `apps/api/seed/run-seed.ts`
- App: `apps/web-staff/src/api/http.ts` (neu), `api/orders.ts`, `api/auth.ts`; `orders/needs-ack.ts` (neu), `OrdersView.tsx` (915 Zeilen → AP-074), `OrderColumns.tsx`, `NowBar.tsx`, `OrderDetailSheet.tsx`, `end-actions.ts`, `ConfirmAdvanceDialog.tsx`, `styles.css`; `e2e/uebersicht.spec.ts`
- Doku: AP-066, AP-068, AP-073, AP-074, AP-060, README; ADR 0010/0021/0022; K3; FA-05/06; Datenwörterbuch; `open-questions.md` (Q68, Q69); `roadmap.md`; `entwicklung.md`; `code-uebersicht.md`; Skills `fluvo-core-domain`, `fluvo-offline-pwa`

## Offen / blockiert

- **PR #14** wartet auf grüne CI und Sirats Merge.
- **AP-074** wartet auf den Merge (Zweig `chore/ap-074-ordersview-hooks` von `main`).
- **AP-073** braucht vor der Planung Sirats Antworten: Zeitraster (Vorschlag 30 · 45 · 60 + „andere“; Abholung kürzer?), Vorauswahl ohne KI-Zeit (Zonenwert oder je Bestellart), Hand-Bestellung mit Zeit hier oder bei AP-069/070.
- **Q69** (Bestellnummern) und die Textfrage **Du/Sie** („Das darfst du nicht.“ duzt, Rest unpersönlich) — Produktentscheidungen Sirat.
- **Q63** (Service Worker hält alte Fassung) hat die Vorführung erneut gestört — vor jeder Vorführung Cache leeren; Lösung steht aus.
- **WIP-Stand:** `in Arbeit` nur AP-046 (Klär-Platz); Bau-Platz frei für AP-074. Epics AP-015/AP-060/AP-038 zählen nicht.

## Nächster Schritt

1. `git status` auf `feat/ap-068-quittieren-app`: AP-074-Datei und README-Zeile mit `docs(os): open AP-074 …` committen und pushen (gehört zu PR #14) — **nur auf Ansage**.
2. Sobald PR #14 gemergt: `git checkout main && git pull --ff-only`, Zweig löschen, `git checkout -b chore/ap-074-ordersview-hooks`.
3. AP-074 Phase 2: `tdd-guide` nach dem Plan im AP (Abschnitt „Plan“, Zeile T): `use-command-lock.test.ts` und `use-order-commands.test.tsx` (`renderHook`, Deferred-API, Host-Komponente für den Fokus); rot, weil die Module fehlen — zusätzlich gegen leere Stubs laufen lassen.
4. Phase 3 in fünf Commits S1–S5 (Hinweise → `OverviewNotes.tsx`; `useCommandLock`; `useOrderCommands`; Fokus; Helfer + Zeilenzahlen), nach jedem Schritt `pnpm check` + OrdersView-Tests grün; **kein Test ändern**, kein Text/ARIA/Klasse ändern; Hook nach dem Effekt „Blatt zu“ aufrufen.
5. `/review` (`code-reviewer`, `react-reviewer`), `/verify`, Zeilenzahlen ins AP, PR.
6. Danach AP-073: Sirats drei Antworten einholen, dann `planner` + `architect`.

## Retrospektive (ADR 0018)

- **Gut:** Tests zuerst hat in jeder Runde Rot-Nachweise geliefert; sechs bzw. fünf unabhängige Prüfer fanden übereinstimmend dieselben drei Verhaltensfehler — die Übereinstimmung macht die Befunde belastbar. Die Vorführung mit echten Zusatzdaten hat sofort zwei Produktfragen (Zeitwahl, Nummern) hervorgebracht.
- **Gebremst:** Drei Prüf-Runden an derselben 900-Zeilen-Datei; ein unsichtbares Steuerzeichen in einem Test-Regex; der Service-Worker-Cache (Q63) bei der Vorführung; ein Altfehler (Zeitlimit) wurde erst durch die neue Sperre gravierend.
- **Ändern:** (1) Vor dem Bau einer Scheibe die Zieldatei auf Größe prüfen — ab ~400 Zeilen zuerst entflechten (AP-074 ist die Folge). (2) Abweichungen vom Prototyp in der Vorführung **aktiv zeigen**, nicht nur im AP notieren. (3) Vorschlag als kleiner ADR: **Dateigrößen-Wächter in `pnpm check`** (z. B. Komponenten ≤ 300 Zeilen, Warnung ab 400) — Sirat entscheidet.
- **WIP-Limit:** eingehalten (1 AP `in Arbeit`, 1 `freigegeben`). **Zeitbox:** keine Konzeptrunden heute.
