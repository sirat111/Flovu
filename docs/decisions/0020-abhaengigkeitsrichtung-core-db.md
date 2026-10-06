# 0020 · Abhängigkeitsrichtung core → db und Schichtregeln in dependency-cruiser

- **Status:** entschieden (Sirat, 2026-10-06, Freigabe des Plans AP-018)
- **Datum:** 2026-10-06
- **Stufe:** [STACK]
- **Entschieden von:** Sirat

## Anlass

Mit AP-018 entsteht der erste Fachcode in `packages/core` (Preisrechnung, Karten-Orchestrierung `createMenuItem`/`archiveMenuItem`). Der `planner` fragt: Darf `core` aus `@fluvo/db` (`withTenant`, `appendOrderEvent`, Typ `Tx`) importieren — also core → db — oder muss `core` rein bleiben und eine Anwendungsschicht die Persistenz übernehmen? Briefing §5.1 beschreibt die Pakete, legt die Richtung zwischen `core` und `db` aber nicht ausdrücklich fest; `.dependency-cruiser.cjs` sichert heute nur die Modulgrenze (Regel 2) und `no-direct-pg` (Regel 10) ab, nicht die Schichtung core/db.

## Entscheidung

`core` darf `@fluvo/schemas` und `@fluvo/db` importieren (Richtung **core → db**); `db` importiert **nie** `core`, `modules` oder `apps`. Reine Berechnungen (Preis/Steuer, Zustandsübergang, Karten-Invarianten) sind Funktionen ohne DB-Import (Eingabe → Ergebnis + Events). Orchestrierende Kern-Befehle (`createOrder`, `createMenuItem`, `archiveMenuItem`, …) leben in `core`, bekommen die Transaktion `tx` (und Uhr/ID-Erzeuger) **hereingereicht** und schreiben ausschließlich über `appendOrderEvent(tx, …)` bzw. das `tx`-Handle; `withTenant` ruft der Aufrufer (`apps/api`, Demo-/Seed-Skript). Drei neue `.dependency-cruiser.cjs`-Regeln sichern die Schichtung: `core-allowed-deps` (core nur → schemas, db, npm, Node), `db-allowed-deps` (db nur → schemas, npm, Node — nie aufwärts) und `no-circular`.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **core → db** (gewählt): Orchestrierung in core, `tx` hereingereicht | Geschäftslogik bleibt in `core` (Briefing-Grundregel 3); deckt sich mit Skill `fluvo-core-domain` (createOrder schreibt Events via `appendOrderEvent`); reine Rechenfunktionen bleiben DB-frei und testbar; azyklisch (core → db → schemas) | `core` hängt an der Persistenz-Fassade (akzeptabel: `db` ist Infrastruktur unter `core`) |
| Schreibhelfer in `db`, `core` völlig rein, Orchestrierung in `apps/api` | `core` 100 % rein | Verschiebt Domänen-Orchestrierung (Prüf-Reihenfolge, Events) in eine Oberfläche → Bruch von Briefing-Grundregel 3 „Geschäftslogik gehört in `packages/core`, nie in eine Oberfläche" |
| Eigenes Anwendungs-Paket zwischen core und db | Klare Schicht | Zusätzliches bewegliches Teil ohne Nutzen im Piloten (Solo-Gründer); dieselbe Orchestrierung ließe sich in `core` halten |

## Folgen

- **Einfacher:** Kern-Befehle liegen an einem Ort; reine Rechenkerne bleiben ohne DB testbar (Uhr/Zufall/`tx` hereingereicht, Regel `testing.md`).
- **Nachzuziehen:** drei depcruise-Regeln (`core-allowed-deps`, `db-allowed-deps`, `no-circular`); Gegenprobe-Fixture für einen verbotenen `db → core`-Import (Muster `module-boundary.test.ts`); Hinweis in Skill `fluvo-core-domain`, dass Kern-Befehle `tx` hereingereicht bekommen und `withTenant` beim Aufrufer liegt.
- **Grenze bleibt:** `modules/*` importieren weiterhin nur `core`, `schemas`, `db` (Regel 2 unverändert); der einzige DB-Weg bleibt `withTenant` (Regel 10, `no-direct-pg`).

## Wann neu bewerten

Wenn die Orchestrierung in `core` so groß wird, dass eine eigene Anwendungsschicht (eigenes Paket) nötig erscheint, oder wenn ein zweites Deployment/ein zweiter Prozess die Richtung bricht.
