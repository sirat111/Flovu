# Übergabe 2026-10-19 · Annahme als echte App gestartet, AP-040 „Kassieren stilllegen" fertig

Sitzung: Jarvis mit Sirat (19.10.) · Zweig `feat/annahme-app` im Worktree `C:\Users\sirat\Projekte\fluvo-annahme`, abgezweigt von `docs/design-archiv` (`33b8b6e`) · Commit `6cadb9f` (Code), Doku-Commit folgt · nichts gepusht · Vorgänger: [2026-10-18-design-system-fokus.md](2026-10-18-design-system-fokus.md)

Der Worktree ist nötig, weil im Haupt-Checkout `C:\Users\sirat\Projekte\fluvo` parallel eine andere Sitzung Prototyp-Seiten baut (AP-043 bis AP-046, `docs/konzept/oberflaechen/`). Die lokale `.env` wurde in den Worktree kopiert (von Git ignoriert).

## Erledigt

**Geprüft (Befehle ausgeführt, Dateien gelesen)**

- **Sirats Ansage (19.10.):** Die Annahme wird als echte App gebaut; Produktionscode je Arbeitspaket nach Freigabe des Plans.
- **Epic [AP-060](../../arbeitspakete/AP-060-annahme-app.md)** mit Schnitt in elf Scheiben und einer **Lückenliste Backend ↔ Seiten** (80 Zeilen: 51 fehlen, 18 teilweise, 11 vorhanden). Erarbeitet mit sechs Lesern, `planner`, `architect` und einem Vollständigkeits-Kritiker; jede Lücke von einem zweiten Agenten im Code gegengeprüft. AP-Nummern AP-060 bis AP-079 für dieses Epic reserviert.
- **[AP-061](../../arbeitspakete/AP-061-web-staff-geruest.md)** (App-Gerüst, Werkzeuge, Design-System) und **[AP-062](../../arbeitspakete/AP-062-betriebsschale-testdaten.md)** (laufender Server, HTTPS fürs Tablet, Testdaten, Ende-zu-Ende-Tests) als `vorgeschlagen` angelegt.
- **[AP-040](../../arbeitspakete/AP-040-kassieren-stilllegen.md) fertig (geprüft)** im vollen Arbeitszyklus: Plan freigegeben → Tests zuerst (acht rot aus dem richtigen Grund) → gebaut → sieben Prüfer ohne Vorwissen ohne Blocker → `/verify` grün (Typen, Lint, Modulgrenzen, Format, 620 Unit-, 878 DB-Tests, 11 ruhend, Audit) → Vorführung `pnpm demo` von Sirat bestätigt → Commit `6cadb9f`.
  - Vier Kassier-, Schicht- und Abschluss-Routen nicht mehr registriert (404); Dateien bleiben als „STILLGELEGT".
  - `closeBusinessDay` prüft nur noch „keine fällige Bestellung offen".
  - Übergabe ohne Geld über `advanceOrder`; `pnpm demo` Schritt 14 „fluvo kassiert nicht".
- **Doku nachgezogen:** ADR 0033/0023 Nachträge (gegengelesen von `architect`), offene Fragen Q2, Q3, A5, K3, FA-19, Skill `fluvo-fiscal`, `docs/code-uebersicht.md`, Roadmap (eigener Abschnitt „Stufe 3"), AP-Übersicht (eigene Zeilen).
- **Befund beim Gegenlesen korrigiert:** Es entsteht **nicht** eine Schicht je Anmeldung, sondern **je Person genau eine**, die dauerhaft offen bleibt (`beginShift` gibt die offene Schicht wieder zurück). In allen Nachträgen berichtigt.
- Merkhilfe: Agenten laufen auf Sirats Wunsch mit `claude-opus-4-8` (Memory angelegt).

**Ungeprüft**

- Die Doku-Nachträge außerhalb der ADRs (offene Fragen, K3, FA-19, Code-Übersicht) hat kein zweiter Agent gegengelesen; die Korrektur zur Schicht habe ich selbst überall nachgezogen.
- Der Haupt-Checkout und die parallele Sitzung wurden nicht angefasst; ob sich die AP-Übersicht beim späteren Zusammenführen sauber verbinden lässt, ist offen (beide Seiten ergänzen Zeilen).

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| Annahme-App wird gebaut, Code je AP nach Planfreigabe | Sirat 19.10. | — (Ansage, in AP-060) |
| AP-040 Plan freigegeben, Vorführung bestätigt, committen | Sirat 19.10. | 0033 (Nachtrag) |
| Stilllegen per Abmelden der Routen (404), Dateien bleiben; Ergebnis-Schema auf `open_due_orders` getrimmt | Jarvis, Annahme im Plan, unwidersprochen | 0033 (Nachtrag) |
| Schichteröffnung beim Anmelden bleibt, nur ADR-Wortlaut präzisiert | Empfehlung Jarvis, Sirat hat nicht widersprochen | 0033, 0023 (Nachträge) |
| Agenten-Modell `claude-opus-4-8` | Sirat 19.10. | — (Memory) |

## Geänderte Dateien (die wichtigsten)

- Code (`6cadb9f`): `apps/api/src/app.ts`, `apps/api/src/routes/orders.ts`, `shifts.ts`, `settlements.ts`, `packages/core/src/close-business-day.ts`, `packages/schemas/src/close-business-day.ts`, `apps/api/demo/demo.ts`, Tests unter `apps/api/test/` und `packages/*/test/`
- Nach dem Code-Commit: `packages/schemas/src/http/route-bodies.ts` (nur Kommentare „stillgelegt")
- Doku: `docs/arbeitspakete/AP-040…`, `AP-060…`, `AP-061…`, `AP-062…`, `README.md`; `docs/roadmap.md`; `docs/open-questions.md`; `docs/decisions/0033…`, `0023…`; `docs/konzept/modelle/zustand-bestellung.md`; `docs/konzept/anwendungsfaelle/FA-19…`; `docs/code-uebersicht.md`; `.claude/skills/fluvo-fiscal/SKILL.md`

## Offen / blockiert

- **AP-061 und AP-062 warten auf Sirat** (angefragt 19.10.): Schnitt und Reihenfolge bestätigen; neue Abhängigkeiten freigeben (React, Vite, PWA-Plugin, Testbibliotheken, Lint-Plugins, `@fastify/static`, Playwright mit axe, Nunito-Dateien); Design-System direkt aus `docs/` einbinden (Empfehlung) oder als Workspace-Paket; HTTPS fürs Tablet mit `mkcert` (Empfehlung) oder Reverse-Proxy.
- **Q2** (Steuerberaterin): geldfreier Tagesabschluss im GoBD-Trail, DSFinV-K ohne Zahlart. **A5** (Anwalt): Zweck und Frist der dauerhaft offenen Schicht je Person. Beide blockieren den Piloten, nicht die App.
- **Werkzeug-Lücke:** `pnpm check` findet ungenutzte Importe und verwaiste Dateien nicht; Vorschlag: eigenes Querschnitts-AP (Ergänzung zu ADR 0028).
- Zweig `feat/annahme-app` ist nicht gepusht; `docs/design-archiv` ist im Haupt-Checkout weiter in Arbeit.

## Nächster Schritt

1. Sirats Antworten zu den vier Punkten oben einholen (stehen auch in AP-060 und AP-061/062 unter „Braucht von Sirat").
2. Danach im Worktree `C:\Users\sirat\Projekte\fluvo-annahme` (Zweig `feat/annahme-app`) `/plan` für **AP-061** mit `planner` und `architect`: `apps/web-staff` als React-+-Vite-App, Werkzeugkette für `.tsx` in `pnpm check` (tsconfig mit DOM, ESLint React und jsx-a11y, Vitest mit jsdom, dependency-cruiser-Regel „Apps nur `@fluvo/schemas`" mit Negativtest), `tokens.css` und `bausteine.css` aus `docs/konzept/oberflaechen/design-system/` einbinden (nicht kopieren, Ordner nicht ändern), Nunito lokal. Werkzeug-ADR mit `architect`. Plan Sirat zur Freigabe vorlegen; erst dann Tests zuerst.
3. AP-061 auf `in Arbeit` setzen, sobald Sirat freigibt (Bau-Platz ist frei).

## Retrospektive (ADR 0018)

- **Gut:** Die gegengeprüfte Lückenliste und der Test-zuerst-Ablauf haben getragen; die unabhängigen Prüfer haben eine echte Ungenauigkeit gefunden (eine Schicht je Person statt je Anmeldung), bevor sie zum Anwalt ging.
- **Gebremst:** Der zweimalige Modellwechsel hat die erste Auswertung zweimal neu gestartet; ein Nutzungslimit hat Phase 3 unterbrochen; `pnpm check` fängt tote Reste nicht, das musste ein Prüfer übernehmen.
- **Ändern:** Modellvorgabe ist jetzt als Memory festgehalten. Ein Querschnitts-AP für die Werkzeug-Lücke wird vorgeschlagen. WIP-Limit eingehalten (ein Bau-AP in Arbeit, parallel AP-046 der anderen Sitzung); kein Konzeptstück hat die Zeitbox überschritten. Keine Ablaufänderung, die einen ADR bräuchte.
