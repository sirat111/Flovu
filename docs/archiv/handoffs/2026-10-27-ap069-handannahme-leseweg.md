# Übergabe 2026-10-26/27 · AP-069 Leseweg Bestellung von Hand

## Erledigt

**Geprüft** (Arbeitszyklus je Teil-Scheibe, Prüfer ohne Vorwissen, `pnpm check` grün im eigenen Lauf, Vorführung von Sirat bestätigt, gemergt):

- **AP-069 komplett**, vier Teil-Scheiben nacheinander:
  - **C** gemeinsame Rechnung `quoteOrder` + `createOrderVerdict` in `packages/core`, `createOrder` darauf umgestellt — [PR #25](https://github.com/siratjan/Fluvo/pull/25)
  - **D** Vorschau `POST /api/orders/preview` (Nur-Lese-Transaktion, eigene Drossel, eine Definition aller Formen als Zod-Schema) — [PR #26](https://github.com/siratjan/Fluvo/pull/26)
  - **A** Speisekarte `GET /api/menu` + Artikelsuche `POST /api/menu/search`; Fehlpflege fällt einzeln mit Pflege-Hinweis heraus — [PR #27](https://github.com/siratjan/Fluvo/pull/27)
  - **B** Orte `GET /api/delivery-places` + Straßenvorschläge `POST /api/streets/search` (abgeleitete, eindeutige Ortsnamen; Zonen ohne Gebühr als Pflege-Hinweis) — [PR #28](https://github.com/siratjan/Fluvo/pull/28)
  - `pnpm demo` zeigt alles in den Abschnitten 24–26. Letzter Stand: 2014 Unit-Tests, 1212 DB-Tests grün, 11 übersprungen (stillgelegte Kassier-Routen).
- **Doku/Entscheidungen** — [PR #24](https://github.com/siratjan/Fluvo/pull/24): ADR 0039 Druckweg, ADR 0038 angenommen, AP-002 auf Gerätetest reduziert, AP-069 angelegt.
- **AP-048** angelegt (Sicherheits-Updates `zod`, `fast-uri`, `fastify`).
- **Pilot-Vorführung** durchgeführt (Angabe Sirat, Stand Anmeldung/Übersicht/Quittieren/Heute) — in AP-060 vermerkt.

**Ungeprüft / in dieser Sitzung nur angestoßen:**

- Abschluss-Doku auf Zweig `docs/ap-069-abschluss` (AP-069 `fertig (geprüft)`, Roadmap, offene Fragen, Code-Übersicht) — von `doc-updater` und `code-erklaerer` geschrieben, **nicht committet**.
- Plan für AP-070 (Oberfläche) — `planner` läuft, noch nicht geprüft, nicht freigegeben.

## Entscheidungen

- **ADR 0038** angenommen: Suchbegriffe mit Personenbezug nur im POST-Body ([0038](../../decisions/0038-suche-mit-personendaten-nur-post-body.md)).
- **ADR 0039**: Druckweg Star TSP143IV über CloudPRNT, Android-Handgerät verworfen ([0039](../../decisions/0039-druckweg-star-tsp143iv-cloudprnt.md)).
- **ADR 0040** angenommen: `quoteOrder`/`createOrderVerdict` sind die eine Rechnung für Anlegen und Vorschau; flache, nach Bestellart getrennte Form; Vorschau nur Hinweis ([0040](../../decisions/0040-quoteorder-eine-rechnung.md)).
- Produktentscheidungen Sirat (in AP-069 festgehalten): Ortsname abgeleitet, jeder mehrfache Name mit PLZ · Allergene nicht in der Karte der Annahme · „geschlossen“ bleibt Ablehnung ohne Zone · Fehlpflege kippt Karte/Orte nie, Einträge fallen einzeln mit Grund heraus · Orte in Zonen ohne Gebühr/Mindestwert sind Pflege-Hinweis · kaputte Größe nimmt den ganzen Artikel weg · Reihenfolge der Teil-Scheiben C → D → A → B.

## Geänderte Dateien (die wichtigsten)

- `packages/core/src/order-quote.ts`, `preview-order.ts`, `ordering-menu.ts`, `delivery-places.ts`, `create-order.ts`, `delivery-terms.ts`, `order-lines.ts`, `zone-assignment.ts`
- `packages/schemas/src/http/order-preview.ts`, `menu-reads.ts`, `delivery-reads.ts`, `read-shared.ts`; `street.ts` (`OPENSTREETMAP_ATTRIBUTION`)
- `apps/api/src/routes/orders.ts`, `menu.ts`, `delivery.ts`, `maintenance-notes.ts`, `throttle.ts` (`KeyedThrottle`), `app.ts`
- `apps/api/demo/demo-ordering.ts`, `demo-menu.ts`, `demo-delivery.ts`
- `docs/decisions/0038`, `0039`, `0040`; `docs/arbeitspakete/AP-069`, `AP-048`, `AP-002`, `AP-060`

## Offen / blockiert

- **Doku-Zweig `docs/ap-069-abschluss`**: wartet auf Sirats Commit-Ansage, dann PR.
- **AP-070** (Oberfläche Bestellung von Hand): Plan in Arbeit, wartet auf Sirats Freigabe.
- **AP-048** Sicherheits-Updates: wartet auf Ansage (Abhängigkeiten ändern). `pnpm audit --prod`: 10 Funde, 1 hoch (`zod`) — vor Internet-Betrieb schließen.
- **Prüfregeln in DB und beim Anlegen** (leere Namen, negative Variantenpreise, ungültige Artikelnummern, Nicht-RFC-IDs, leerer Zonenname, Lieferung ohne Zone): Karte lässt aus, was `createOrder` noch annimmt — eigene Migration, neue offene Frage **Q74**.
- **ADR 0041** (Lesewege: Fehlpflege einzeln aussortieren) — Entwurf, wartet auf Sirats Ja.
- **Code-Übersicht** ist rund doppelt so lang wie vorgesehen (≈ 6.300 statt ≈ 3.000 Wörter) — Kürzung als eigene kleine Aufgabe.
- **Wackeliger Test** `apps/web-staff/src/App.errors.test.tsx` („bleibt angemeldet, wenn die Sitzungsprüfung bei Rückkehr ans Tablet wirft“); alter Zweig `fix/anmelden-flaky-test` ungemergt.
- **AP-046** (Prototyp Tagesabschluss) steht seit 2026-10-19 ohne Bewegung auf `in Arbeit`.
- **AP-002** Gerätetest: wartet auf Lieferung des Druckers.

## Nächster Schritt

1. Sirat: Commit-Ansage für `docs/ap-069-abschluss` → `git add docs && git commit` (Typ `docs(os)`), Push, PR, nach grüner CI mergt Sirat.
2. **AP-070** ist angelegt ([AP-070](../../arbeitspakete/AP-070-handannahme-oberflaeche.md), Status `vorgeschlagen`, Phase Planen): Plan von `planner`, gegengeprüft von `architect`, Anpassungen eingearbeitet (Teil 0 Testdaten zuerst; Lieferbeträge erst nach Ortswahl; Netzabbruch/401 schon in Teil B; Replay prüft den Body nicht → Entwurf nach unklarem Ausgang sperren). **Wartet auf Sirat:** Freigabe des Plans und Antworten F1–F8 (Empfehlungen stehen im AP unter „Braucht von Sirat“). Danach: Skill `fluvo-offline-pwa` angleichen (keine „vorläufige Summe“, Papier im Piloten, Entwurf flüchtig), AP-060-Druckziel auf ADR 0039 ziehen, dann Teil 0 auf Zweig `feat/ap-070-…` von `main`.
3. Prüfer mit DB-Tests nie parallel zu `pnpm check` laufen lassen (Deadlock beim Global-Setup); Prüfern „keine DB-Tests ausführen“ mitgeben.

## Retrospektive (ADR 0018)

- **Was lief gut:** Vier Teil-Scheiben nacheinander, jede mit eigener Vorführung — keine gestapelten PRs, Konflikte nur einmal (A gegen D) und sofort aufgelöst. Prüfer ohne Vorwissen fanden in jeder Scheibe echte Lücken (unvollständige Liefersumme, Typen, die verbotene Zustände beim Erzeugen zuließen, drei Wege, auf denen ein einziger kaputter Eintrag die Karte lahmlegt). WIP-Limit eingehalten: Bau-Platz AP-069, Klär-Platz AP-046 (ohne Bewegung). Kein Konzeptstück, Zeitbox nicht berührt.
- **Was hat gebremst:** Viele Nachbesserungsrunden je Scheibe (bis zu drei), weil jede Nachprüfung noch einen Randfall fand. Parallele DB-Testläufe der Prüfer mit dem eigenen `pnpm check` erzeugten einen Deadlock und einmal ein rotes Ergebnis ohne Codebezug. Ein wackeliger Oberflächen-Test machte `pnpm check` einmal rot.
- **Was ändern wir:** **ADR 0041 (Entwurf, wartet auf Sirats Ja)** „Fehlpflege kippt keinen Leseweg“ — Einzelprüfung jedes Eintrags, `incomplete` mit Grund, entprellte Warnung je Tenant, IDs in Lese-Schemas nur auf Format; nach Annahme als Bauvorgabe in die Skills `fluvo-core-domain`/`fluvo-multi-tenant`, damit künftige Lesewege es von Anfang an mitbringen statt in Nachbesserungen. Außerdem in den Prüfer-Aufträgen immer „keine DB-Tests“, `pnpm check` nur von Jarvis.
