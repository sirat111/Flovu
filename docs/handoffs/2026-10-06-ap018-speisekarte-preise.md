# Übergabe 2026-10-06 (2) · AP-018 gebaut und geprüft — wartet auf Sirats Bestätigung

Sitzung: Jarvis mit Sirat · Zweig `feat/ap-018-menu-pricing` (**uncommittet**) · `main` = `bade248` auf GitHub · Vorgänger: [2026-10-06-agil-kreuzverhoere-ap017.md](2026-10-06-agil-kreuzverhoere-ap017.md)

## Erledigt

**Geprüft (von Jarvis selbst nachgeprüft: Befehle ausgeführt)**
- **AP-017 committet und gepusht** (`bc62ea8`, `9f9dbf9`, `bade248`), per Fast-Forward in `main`; vorher Grep auf Pilotname/Geheimnisse.
- **KI-Modus entschieden** (Runde 66, FA-13): Annahme schaltet im Alltag um, Inhaber legt den Standard fest, Abweichung sichtbar, kein automatisches Zurückstellen.
- **AP-018 Phasen 1–5** (Speisekarte und Preisrechnung):
  - Plan (`planner` + `architect`), von Sirat freigegeben inkl. **ADR 0020** (core → db, nie umgekehrt), Steuersätze 19/7 %, Allergene als feste Liste der 14 LMIV-Allergene, Protokoll für Kartenänderungen ab sofort.
  - Tests zuerst (rot nachgeprüft), Bau, **vier Prüfrunden** (13 Prüfläufe). Echte Funde: Befehle meldeten bei fremder/unbekannter ID Erfolg und schrieben ins Protokoll (Blocker); doppelte/falsche Protokolleinträge bei gleichzeitigen Klicks (Blocker); `updateMenuItem` fehlte trotz Plan; keine Zod-Prüfung am Befehlseingang; fehlende Zwei-Tenant-Tests auf Befehlsebene. Alles behoben, je mit rotem Test zuerst. Letzte Runde 0 Blocker / 0 Sollte.
  - Phase 5: 226/226 Tests (125 unit, 101 db), Abdeckung über alle Tests 96 % Zeilen / 84 % Zweige, `pnpm audit` 0, depcruise grün, `security-reviewer` 0 Blocker (Warnkommentar „role/actor nie aus Client-Eingaben" umgesetzt). Nebenläufigkeits- und Sperr-Timeout-Tests mehrfach stabil grün.
  - Vorführung `pnpm demo:ap018` läuft (Rechnung, Preisänderung mit Protokoll, `not_found`, Archivieren/Wiederherstellen, Trennung A/B).

**Ungeprüft**
- Doku-Nachzug dieser Runde (`doc-updater`: Roadmap, offene Fragen, Skills, entwicklung.md, K5) und Code-Übersicht (`code-erklaerer`) nur per Agentenbericht.
- `.env.example`-Inhalt (Agenten dürfen ihn nicht lesen) — Sirat prüft vor dem nächsten Push.

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| KI-Modus: Annahme schaltet um, Inhaber legt Standard fest | Runde 66 | — (FA-13) |
| Kern darf das Datenbank-Paket nutzen, nie umgekehrt; Rechenkerne DB-frei; `tx`/`now`/`newId` hereingereicht | Sirat, Plan AP-018 | **0020** |
| Steuersätze `standard` 19 % / `reduced` 7 %; Allergene = 14 LMIV-Allergene; Kartenänderungen protokolliert | Sirat, Plan AP-018 | — |
| Rolle ≠ Audit-Akteur; Rechteprüfung über hereingereichte Rolle, keine Authentifizierung | architect | — (ADR 0020, Kommentar im Schema) |
| Steuer je Position half-up in Basispunkten, Ganzzahl; Grants SELECT/INSERT/UPDATE ohne DELETE; Migrations-Ledger über drizzle `migrate` | architect | — |
| Doppelte Aktion wirkungslos (`changed:false`), fremde ID = `not_found`, Zeilensperre + bedingte UPDATEs, unmögliche Zweige werfen, `lock_timeout` 5 s / `statement_timeout` 15 s | Jarvis (aus K3/FA-06, security.md) | — |
| Beim Anlegen nicht beide Preisquellen; keine → `price_missing` (FA-12) | Jarvis (Abweichung angenommen) | — |
| Direkte `tenant_id → tenants`-FKs bleiben (Tiefenverteidigung), als `NOT VALID` (empirisch begründet) | Jarvis | — |

## Geänderte Dateien (die wichtigsten, uncommittet auf `feat/ap-018-menu-pricing`)

- **Code:** `packages/schemas/src/{money,user-role,tax-rate,allergen,menu,menu-commands,order-event,index}.ts`; `packages/core/src/{price,menu-edit-role,variants,menu-item-commands,index}.ts`; `packages/db/src/{index,pool}.ts`, `packages/db/src/schema/{menus,menu-categories,menu-items,menu-item-variants,index}.ts`; `packages/db/migrations/0001_old_kulan_gath.sql` + `meta/`; `packages/db/demo/{ap017,ap018}.ts`; `packages/db/test/**`, `packages/core/test/**`, `packages/schemas/test/**`; `.dependency-cruiser.cjs`; `package.json`
- **Doku:** `docs/arbeitspakete/AP-018-…` (Plan, Zyklus, Befunde), `docs/decisions/0020-…`, FA-13 + Mitschrift (Runde 66), Übersicht, Roadmap/offene Fragen/Skills/entwicklung.md/K5 (doc-updater), `docs/code-uebersicht.md` (code-erklaerer)

## Offen / blockiert

- **Nachtrag (später am 2026-10-06):** Sirat hat die Vorführung bestätigt und die beiden Abweichungen akzeptiert; AP-018 auf `fertig (geprüft)`, Code und Doku auf Ansage committet und gepusht (siehe Journal).
- ~~**AP-018 Phase 6 wartet auf Sirat:**~~ (1) Akzeptanz zweier Abweichungen — keine Obergrenze für Menge/Preis (Grenze in AP-019 an der Bestellgrenze), Preis über int4 wirft statt `invalid_input`; (2) Bestätigung der Vorführung `pnpm demo:ap018`. Danach AP-018 auf `fertig (geprüft)`, Ergebnis-Abschnitt schreiben, Commit/Push auf Ansage.
- **Sirat:** Gerätemodell des Android-Druckers (AP-002), Telefonanbieter des Piloten, Steuerberaterin (S1 vor erstem Einsatz Pflicht; Q2, Q3), AP-001 Stufe 2 zu Hause, `.env.example` prüfen, Ordner `fluvo/` ggf. löschen.
- Folgen: Obergrenze Menge/Preis, gebrandetes `Cents`, Payload je Ereignistyp, `acknowledged`-Union, FK `order_id → orders` (alle AP-019); TLS (Q32), `fluvo_test` (Q33), Coverage-Skript (Q34).

## Nächster Schritt

1. Sirat fragen: Abweichungen akzeptiert, Vorführung bestätigt? Dann in `docs/arbeitspakete/AP-018-speisekarte-und-preisrechnung.md` Zyklus Punkt 6 abhaken, Status `fertig (geprüft)`, `Fertig am: <Datum>`, Abnahmekriterien abhaken, Abschnitt „Ergebnis" (Muster AP-017) schreiben, Übersicht neu sortieren.
2. Auf Ansage committen (Zweig `feat/ap-018-menu-pricing`, Englisch, z. B. `feat(core): add menu, variants, pricing and menu item commands (AP-018)` + `docs(os): …`), pushen, per Fast-Forward in `main`. Vorher Grep auf Pilotname/Geheimnisse.
3. Danach **AP-019 (createOrder Abholung)** in den Bau-Platz: Code-Ansage holen, `/plan` → `planner`. Checkliste aus AP-017 **und** AP-018 von Anfang an in den Plan (insb. bedingte UPDATEs/Sperren, `not_found` statt stiller Erfolg, Zwei-Tenant-Tests auf Befehlsebene, Zod am Befehlseingang, Obergrenzen für Menge/Preis, `acknowledged`-Union, FK `order_id → orders`).

## Retrospektive

- **Lief gut:** Die Prüfer ohne Vorwissen haben zwei echte Blocker gefunden (stiller Erfolg, Nebenläufigkeit), die alle Tests grün hatten passieren lassen; jeder Befund wurde zuerst als roter Test festgenagelt. WIP-Limit eingehalten (max. 2 in Arbeit: AP-018 Bau, Klär-Platz frei), keine Zeitbox überschritten.
- **Hat gebremst:** Vier Prüfrunden auch bei AP-018 — u. a. weil Phase 2 eine geplante Funktion (`updateMenuItem`) nicht mit Tests abdeckte und Nebenläufigkeit erst in Runde 2 geprüft wurde. Sehr lange Sitzung (Kontext zu 81 % gefüllt).
- **Ändern wir:** Vorschlag an Sirat (ADR, wenn gewünscht): **Phase 2 bekommt eine Abdeckungsprüfung gegen den Plan** — jeder Kern-Befehl aus „Umfang" braucht mindestens einen Test, bevor gebaut wird; **Nebenläufigkeit und „unbekannte/fremde ID" gehören ab sofort zur Pflicht-Checkliste jedes ändernden Befehls**; und nach jedem fertigen AP eine neue Sitzung starten statt weiterzuarbeiten.
