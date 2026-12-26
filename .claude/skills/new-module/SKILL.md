---
name: new-module
description: Legt ein neues flovu-Modul unter packages/modules regelkonform an — Paketgerüst, erlaubte Abhängigkeiten, Anbindung über Kern-Events, Entitlement, Tests. Verwenden, wenn ein Modul erstmals angelegt wird.
---

# Neues Modul anlegen

Module sind Sichten auf den Kern. Sie hängen nur von `core`, `schemas` und `db` ab — nie voneinander.

## Vorab klären

1. Steht das Modul im Briefing (§3)? Wenn nicht: `architect` einschalten, Sirat fragen.
2. Gehört die Logik wirklich ins Modul? Alles, was Bestellstatus, Preise, Kassendaten oder Entitlements betrifft, gehört in den Kern.
3. Spricht es mit einem externen Anbieter? Dann zuerst das Adapter-Interface entwerfen.

## Gerüst

```
packages/modules/<name>/
├── package.json          name: @fluvo/module-<name>
├── tsconfig.json         erweitert die Basis-Konfiguration
├── src/
│   ├── index.ts          einzige öffentliche Schnittstelle: register<Name>Module(ctx)
│   ├── handlers.ts       Reaktionen auf Kern-Events
│   └── providers/        Adapter für externe Anbieter (falls nötig)
└── test/                 *.test.ts und *.db.test.ts
```

`package.json` — Abhängigkeiten ausschließlich:

```json
{
  "dependencies": {
    "@fluvo/core": "workspace:*",
    "@fluvo/schemas": "workspace:*",
    "@fluvo/db": "workspace:*"
  }
}
```

Dazu nur externe Bibliotheken, die das Modul selbst braucht (z. B. das SDK seines Anbieters). Ein Eintrag `@fluvo/module-*` ist verboten; der Hook und dependency-cruiser lehnen ihn ab.

## Anbindung

Vorbild ist das gebaute Druck-Modul: [`packages/modules/printing/src/index.ts`](../../../packages/modules/printing/src/index.ts). Der `ModuleContext` (`packages/core/src/event-registry.ts`) kennt genau zwei Wege:

- `ctx.events.on(<Ereignis>, handler)`: Der Handler bekommt die Transaktion des Restaurants und das Ereignis (ADR 0056).
- `ctx.timers.every(<Takt>)`: wiederkehrende Arbeit je Restaurant.

Angemeldet wird das Modul an einer Stelle, `createModuleRegistry` in `apps/api/src/modules.ts`, unter seinem Schlüssel (`<NAME>_MODULE_KEY`). Routen meldet kein Modul an: Sie liegen in `apps/api/src/routes/` und rufen das Modul auf, Vorbild `cloudprnt.ts`.

- Lesen: über Abfragen des Kerns bzw. `withTenant`.
- Ändern: ausschließlich über Kern-Befehle (`advanceOrder`, …). Ein Modul schreibt nie direkt in `orders` oder `order_events`.
- Eigene Tabellen des Moduls: mit `tenant_id` und RLS (Skill `fluvo-multi-tenant`), Migration in `packages/db`.
- Braucht Modul A etwas von Modul B: Das ist ein Zeichen, dass die Information in den Kern gehört oder als Kern-Event fehlt.
- Entitlement: Für jeden Handler fragt der Verteiler des Kerns `hasEntitlement(tx, tenantId, moduleKey)` (`packages/core/src/entitlement.ts`, heute immer `true`, ADR 0056 Punkt 7), für eine Route und einen Takt fragt niemand: Dort prüft das Modul bzw. die Route selbst. Ohne Freischaltung: Route antwortet 404, Handler und Takt tun nichts.
- Event-Handler sind idempotent — Events können nach einem Absturz erneut zugestellt werden.

## Tests

- Handler mit Kern-Events gegen echtes PostgreSQL.
- Zwei-Tenant-Test für jede Route.
- Entitlement aus → Modul wirkungslos.
- Anbieter über den Adapter durch ein Testdoppel ersetzt.

## Abschluss

`pnpm depcruise` grün, Modul in `apps/api` registriert, `docs/roadmap.md` aktualisiert.
