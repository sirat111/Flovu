# Zielarchitektur flovu

> **Status:** freigegeben (Sirat, 2026-12-10, [ADR 0073](../decisions/0073-zielarchitektur-fuer-agenten.md)), Stufe [STACK]. Freigegeben ist das Ziel, nicht der Umbau: Jeder Punkt, der bestehenden Code bewegt, braucht ein eigenes Arbeitspaket und, wo er eine Regel einführt, ein ADR.

**Maßstab:** flovu wird von Agenten gebaut. Die Architektur ist gut, wenn ein Agent für eine Aufgabe wenige Dateien lesen muss, das Muster sofort findet und ein Verstoß maschinell auffällt. Den heutigen Stand und die Abweichungen zeigt [ist.md](ist.md).

Produktentscheidungen stehen im [Briefing](../briefing.md), die zehn Regeln in `CLAUDE.md`, Regeln zu Tests, Sicherheit und Typen in `.claude/rules/`. Diese Datei wiederholt sie nicht; sie legt die Form des Codes fest.

## Die zwei Grundmuster

**Anfrage:** Route prüft die Eingabe → öffnet die Transaktion des Tenants (`withTenant`) → ruft **einen** Befehl oder Leseweg → bildet das Ergebnis über `apps/api/src/http-result.ts` auf HTTP ab.

**Takt:** Schleife in `apps/api/src/*-loop.ts` → Durchlauf (`*-pass.ts`) im Kern oder Modul → je Tenant eine eigene Transaktion → Handler.

Alles, was im Server geschieht, ist eines von beiden.

## Was bleibt

| # | Punkt | Erfüllt, wenn |
|---|---|---|
| Z1 | **Modularer Monolith**, eine Datenbank, ein Deployment (Regel 1) | ein Server-Prozess; `apps/backup` bleibt der einzige zweite |
| Z2 | **Abhängigkeitsrichtung** `apps/api` → `modules` → `core` → `db` → `schemas`; Oberflächen nur → `schemas` | `pnpm depcruise` grün |
| Z3 | **Kern schreibt SQL selbst**, keine Persistenz-Ports ([ADR 0020](../decisions/0020-abhaengigkeitsrichtung-core-db.md)); Adapter nur für austauschbare Anbieter (Regel 10) | Anbieter-SDKs nur im Adapter-Ordner ihres Moduls |
| Z4 | **Befehle bekommen `tx` herein.** Selbst öffnen dürfen nur zwei Arten: Einstiege, die den Tenant erst aus einem Token ermitteln (Anmeldung, Einladung, Gerät), und Durchläufe | `withTenant` im Kern nur in `identity/` und in `*-pass.ts` |
| Z5 | **Routen sind dünn** und rufen genau einen Befehl — des Kerns oder eines Moduls. Brauchen Kern und Modul dieselbe Transaktion, setzt ein Befehl des Moduls sie zusammen, nicht die Route | keine Route ruft zwei schreibende Befehle; kein SQL in `apps/api/src/routes` |
| Z6 | **Oberfläche rechnet nicht.** Beträge, Rechte, Zustände kommen vom Server; nur `apps/web-staff/src/api` spricht mit dem Netz | `connect-src 'self'`; kein `fetch` außerhalb von `src/api` |
| Z7 | **Zwei Türen zur Datenbank:** `withTenant` für alles je Restaurant, der Betreiber-Zugang `packages/db/src/operator` nur für Betreiber-Code ([ADR 0069](../decisions/0069-betreiber-bereich-abrechnung-und-provision.md)) | die `operator-*`-Regeln in `.dependency-cruiser.cjs` grün |
| Z8 | **Skripte sind kein Laufzeitcode.** `apps/api/demo`, `ops`, `seed` und `tools/` dürfen den Wartungs-Eingang nutzen, `src/` nie | `no-maintenance-in-runtime`, `no-tools-in-runtime` grün |

## Was sich ändern soll

### Z9 · Kern in Fachordnern

`packages/core/src` bekommt Ordner je Fachgebiet, jeder mit eigener `index.ts`; die Paket-`index.ts` reicht nur durch.

| Ordner | Inhalt |
|---|---|
| `orders/` | anlegen, weiterschalten, stornieren, Lesewege, Zustandsübergänge |
| `order-changes/` | ändern, Fassungen, Nachdruck, geänderter Bon |
| `quotes/` | Rechnung einer Bestellung: Preise, Vorschau, Prüfungen im Gespräch, abgelegte Rechnung zum Anruf |
| `menu/` | Karte pflegen und lesen, Varianten, Auswahlgruppen |
| `offers/` | Angebote und Kombis der Karte |
| `delivery/` | Zonen, Adressen, Straßenvorschläge |
| `opening-hours/` | Öffnungszeiten und Öffnungszustand |
| `business-day/` | Tagesabschluss, Schicht, Abrechnung |
| `customers/` | gemerkte Kunden, Auskunft, Löschung, Aufbewahrung |
| `identity/` | Anmeldung, Sitzungen, Geräte, Einladungen, Personal |
| `dispatch/` | Ereignis-Verteiler, Anmeldung der Module, Durchläufe |
| `import/` | Einrichtung eines Restaurants aus Vorlagen |
| `shared/` | Uhr, IDs, Geld, Textvergleich, SQL-Helfer |

- Ein Fachordner importiert `shared/` und die `index.ts` anderer Fachordner, nie deren innere Dateien.
- Tests ziehen mit: `packages/core/test/<ordner>/`, gleiche Namen wie heute.
- Die Zuordnung jeder einzelnen Datei entscheidet das Arbeitspaket des Ordners. Wird ein Ordner größer als Z12 erlaubt, wird er geteilt.

**Erfüllt, wenn** in `packages/core/src` außer `index.ts` keine Datei mehr flach liegt.

### Z10 · Reine Rechenkerne sind am Namen erkennbar

Dateien, die nur rechnen oder prüfen, enden auf `.rule.ts` und dürfen `@fluvo/db` nicht importieren; eine Regel in `.dependency-cruiser.cjs` erzwingt das. Alle anderen Dateien behalten ihre Namen (`-commands`, `-reads`, Verb-Dateien). Umbenannt wird beim Umzug nach Z9, nicht in einem eigenen Schritt.

**Erfüllt, wenn** die Regel existiert und jede Kern-Datei ohne DB-Import so heißt.

### Z11 · Module: Kriterium und Lesezugriff

- **Ein Modul entsteht nur**, wenn mindestens eines gilt: eigener Anbieter-Adapter, eigene Tabellen mit eigenem Lebenszyklus, oder getrennt freischaltbar. Sonst ist es ein Fachordner im Kern. Danach bleiben manuelle Annahme und Datenschutz im Kern statt als Module `intake` und `privacy` (ADR 0073).
- **Ein Modul liest Kern-Tabellen über Lesewege des Kerns**, nicht per eigenem SQL; eigene Tabellen liest und schreibt es selbst.

**Erfüllt, wenn** kein Modul SQL auf Tabellen des Kerns enthält. Maschinell ist das noch nicht prüfbar; bis dahin prüft es der `database-reviewer`.

### Z12 · Größenbremse

- Neue Quelldateien: höchstens 400 Zeilen. Bestehende Ausreißer werden wie beim Funktions-Limit eingefroren (`tools/lint-limits`) und dürfen nur schrumpfen.
- Ein Ordner: höchstens 25 Quelldateien ohne Tests.
- Sammeldateien reichen nur durch und enthalten keine Definitionen.
- `apps/api/src/app.ts` verdrahtet nur; Drossel- und Routen-Konfiguration liegen in eigenen Dateien.

**Erfüllt, wenn** die Datei-Regel im Lint läuft und die eingefrorene Liste leer ist.

### Z13 · Oberfläche in Fachordnern

Jeder Ordner unter `apps/web-staff/src` ist eine Seite oder ein Belang und hält Z12 ein. `owner/` wird nach Seiten geteilt (`offers/`, `combos/`, `menu/`, `zones/`, `hours/`, `staff/`, `customers/`, `closing/`, `log/`, `shell/`). Zuerst werden die größten Dateien zerlegt (`new-order/order-draft.ts`, `App.tsx`, `amend/AmendPage.tsx`), dann wird verschoben.

### Z14 · SQL im Kern ist typgebunden

Zeilentypen kommen aus dem Drizzle-Schema, nicht von Hand. Eine umbenannte Spalte fällt dann bei `tsc` auf. Der Weg ist offen und braucht vor dem Bau ein ADR mit einer Probe an einem Fachordner.

### Z15 · Kontext für Agenten

- Jeder Baustein hat eine `CLAUDE.md` mit höchstens 40 Zeilen: Zweck, das eine Muster, Verbote, Testbefehl.
- Eine `SKILL.md` hat höchstens 8 KB; Einzelthemen liegen in Referenzdateien.
- Ableitbares wird erzeugt und geprüft statt geschrieben: Bausteine heute (`pnpm gen:architektur`), später Routentabelle und Befehlsverzeichnis; Verweise in Skills prüft dasselbe Werkzeug.
- Was sich maschinell prüfen lässt, steht in `.dependency-cruiser.cjs`, im Lint oder in einem Hook, nicht nur in Prosa.

## Bewusst nicht Ziel

- **Persistenz-Ports.** Verworfen in ADR 0020.
- **Microservices, Nachrichtenbus, zweiter Datenspeicher.** Regel 1.
- **OpenAPI.** Erst, wenn ein fremder Abnehmer der API dazukommt; dann aus den Zod-Schemas erzeugt.
- **Alle Kern-Dateien nach Rolle umbenennen.** Nur reine Dateien bekommen eine Endung (Z10).

## Reihenfolge

1. Z15: reine Doku.
2. Z12 für neue Dateien: eine Lint-Regel.
3. `app.ts` und die größten Oberflächen-Dateien zerlegen.
4. Z10 als Regel, dann Z9 je Fachordner; Verschieben nie zusammen mit Verhaltensänderung.
5. Z13, Z11.
6. Z14 zuletzt.
