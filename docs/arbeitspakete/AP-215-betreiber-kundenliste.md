# AP-215 · Betreiber-Bereich S3c: Kundenliste und Kopf der Kundenseite

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-10 · **Zuletzt geändert:** 2026-12-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-10 für Schritt 1 (Schema und Server) und Schritt 2 (Oberfläche)
- **Phase:** Sichern
- **Rang:** 5.59 — Notwendigkeit: Vertrag (S3d) und Rechnungsdaten-Block (S4b) hängen sich an die Kundenseite
- **Epic:** AP-205
- **In Arbeit seit:** 2026-12-10 · **Fertig am:** 2026-12-16

## Ziel

> Als Betreiber will ich alle Restaurants als Kundenliste sehen und je Kunde eine Seite öffnen, damit Vertrag und Rechnungsdaten dort später einen festen Platz haben.

Liest nur das Verzeichnis der Restaurants aus AP-212. Keine Datenbank-Änderung.

**Vorführung:** `pnpm serve:betreiber:throwaway`, anmelden. Sirat sieht zwei erfundene Restaurants und einen Eintrag mit geleertem Namen (ein unvollständiger Eintrag lässt sich ohne Eingriff in die Datenbank nicht vorführen). Ein Klick öffnet die Kundenseite mit Kopf; Neuladen und Zurück funktionieren.

## Einordnung

- **Berührt:** [FEST] Regel 6, Regel 8 · [STACK] ADR 0069 (Verzeichnis), ADR 0071, ADR 0032 · [OFFEN] Q98 (Name gilt vorsichtshalber als Personendatum)
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets:** Status, Marge, Suche, Vertrag, Rechnungsdaten, Übersicht, Migration, Seitenleiste (AP-213)

## Abnahmekriterien

- [x] Wege ohne Sitzung antworten 401; unbekannte oder ungültige Kennung ergibt 404 ohne Name und ohne Eingabe in der Antwort
- [x] Zwei-Restaurant-Test gegen echtes PostgreSQL mit `fluvo_operator`: beide erscheinen, die Seite von A zeigt nie den Namen von B
- [x] Geleerter Name und unvollständiger Eintrag sind sichtbar, ohne Fehler-Optik
- [x] Der Name steht nie im Log, in der Adresse oder im Titel des Browser-Fensters
- [x] Die Kundenseite hat eine Blockliste, in die sich spätere Scheiben mit je einer Zeile einhängen
- [x] Kein Browser-Speicher; die App importiert nur den schmalen Unter-Export der Schemas
- [x] Browser-Test: Liste, Kundenseite, Neuladen, Zurück; axe hell und dunkel ohne Befund
- [x] `pnpm check:throwaway` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide`, Skills `fluvo-multi-tenant`, `fluvo-design-system`, `fluvo-accessibility` | Tests zuerst, Bausteine |
| 2 | `code-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard` | Server |
| 3 | `react-reviewer`, `a11y-architect` | Oberfläche |
| 4 | `e2e-runner` | Browser-Test |

## Schritte

1. Schema und Server: zwei lesende Wege im Bereich Kunden, Tests mit zwei Restaurants.
2. Oberfläche: Liste, Kundenseite, Kopf, Blockliste in der Bereichsdatei aus AP-213.
3. Browser-Test, Vorführung.

Vor der Vorführung prüfen, ob die Testdaten Zeilen im Verzeichnis anlegen.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-10 (Schritt 1, dann Schritt 2)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Schritt 1, 11 von 25 Datenbank-Tests rot (Wege fehlten), Schema-Test rot (Datei fehlte); Schritt 2, Oberflächen-Tests rot (Seiten fehlten)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen (Schritt 1 und 2)
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard` (ohne Vorwissen), Blocker: keine (Schritt 1); Schritt 2 durch `code-reviewer`, `react-reviewer`, `a11y-architect`, `security-reviewer`, `compliance-guard`, Blocker: keine
- [x] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung — `pnpm check` grün nach dem Mischen mit main (2026-12-14), `pnpm audit --prod` ohne Fund; Abweichung: `test:coverage` im Arbeitsordner nicht lauffähig, Pflichtbereiche von Hand geprüft
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-14 (vorgezogen, Phase 5 danach abgeschlossen); `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Angefragt 2026-12-10. Ohne Antwort wird nach der Empfehlung gebaut.

- Design-System: entschieden 2026-12-10 — Baustein `Table` ergänzt (Repo und „flovu Fokus“); schmal braucht die Tabelle ausdrückliche Rollen im HTML; offen: Prüfung in Safari mit VoiceOver
- Spalten und Reihenfolge? Empfehlung: Name und „Kunde seit“, nach Name sortiert, unvollständige Einträge am Ende
- „Kunde seit“: Anlagedatum oder Vertragsbeginn? Empfehlung: jetzt das Anlagedatum, mit S3d der Vertragsbeginn
- Status und Marge im Kopf? Empfehlung: weglassen, bis es Vertrag und Abrechnung gibt
- Suche? Empfehlung: nicht in dieser Scheibe
- Zeitzone der Datumsanzeige? Empfehlung: Europe/Berlin
- Planfreigabe und Code-Ansage
- Startseite: beantwortet von Sirat am 2026-12-10 — nach der Anmeldung ist die Kundenliste die Startseite; die Tests der alten Startseite wurden darauf umgestellt

## Ergebnis

Eingecheckt am 2026-12-15, seit 2026-12-16 auf dem Produktions-Server.

**Schritt 1 (Schema und Server) gebaut und geprüft.** `GET /api/operator/customers` und `GET /api/operator/customers/:tenantId` lesen nur das Verzeichnis; Antwortformen in `@fluvo/schemas/operator-customers`. Gebaut nach den Empfehlungen: sortiert nach Name, geleerte Namen danach, unvollständige am Ende; Anlagedatum als UTC-Zeitpunkt.

- Geprüft: gezielte Tests (Schema, Wege gegen PostgreSQL als `fluvo_operator`), Typen, Lint der Dateien, Modulgrenzen, Format, Prozess-Spuren.
- `pnpm check:throwaway` als Ganzes: grün (2026-12-10).
- Offene Reste: der einzelne Kunde liest das ganze Verzeichnis (eigene Abfrage, sobald die Liste wächst); kein Test für den Fehlerfall der Datenbank auf diesen Wegen (Schutz kommt aus dem allgemeinen Logger); ob die Sortierung auch bei anderer Sortierfolge der Datenbank belegt ist, zeigt der Test nicht; Q98 um das lesende Einsehen der Kundenliste ergänzen.

**Schritt 2 und 3 (Oberfläche, Browser-Test) gebaut und geprüft.** Kundenliste unter `/kunden` als Startseite, Kundenseite unter `/kunden/<Kennung>` mit Stammdaten und Blockliste (`areas/customers/blocks.ts`); die Hülle kennt dafür Unterseiten eines Bereichs. Erfundene Kunden für Vorführung und Browser-Test legt `apps/api/demo/demo-operator-customers.ts` an, weil die Testdaten das Verzeichnis nicht füllen.

- Geprüft: Oberflächen-Tests der Betreiber-App, Browser-Tests Anmeldung und Kundenliste (axe hell und dunkel, 1280 und 390 px), Abgleich mit dem Prototyp, Typen, Lint, Modulgrenzen, Prozess-Spuren.
- `pnpm check:throwaway` als Ganzes nach Schritt 2: grün (2026-12-11).
- Nicht geprüft: Sicherheits-Durchgang und Abdeckung aus `/verify`; Vorleser-Durchgang (NVDA, VoiceOver), 200 % Zoom, Windows-Kontrastdesign.
- Offene Reste: Seitenleiste meldet auf der Kundenseite „aktuelle Seite“ (Baustein `SideNav` kennt nur diesen Zustand); Stammdaten ohne eigene Zwischenüberschrift; „Diesen Kunden gibt es nicht.“ wird nicht angesagt; ein unvollständiger Eintrag ist nur in den Oberflächen-Tests belegt; Q98 um den Lesezugriff ergänzen.
