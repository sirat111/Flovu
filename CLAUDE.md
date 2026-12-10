# flovu — Arbeitsanweisung für Agenten

flovu ist eine KI-gestützte Bestell- und Betriebsplattform (Cloud-SaaS) für kleine Liefer-Restaurants im DACH-Raum: KI nimmt Telefonbestellungen an, ein Kern führt jede Bestellung durch Anruf → Küche → Fahrer → Abrechnung.

**Quelle der Wahrheit:** [docs/briefing.md](docs/briefing.md). Vor jeder nicht-trivialen Aufgabe die betroffenen Abschnitte lesen. Bei Widerspruch zwischen dieser Datei und dem Briefing gilt das Briefing.

## Jarvis und der Business Brain

- **Jarvis** (`.claude/agents/jarvis.md`) ist der Generalagent und Sirats einziger Ansprechpartner. Die Hauptsitzung läuft als Jarvis (`settings.json` → `"agent": "jarvis"`). Er nimmt Arbeitspakete entgegen oder plant sie ([docs/arbeitspakete/](docs/arbeitspakete/README.md)), wählt Agenten und Skills aus, prüft und berichtet. Fachagenten reden nicht direkt mit Sirat, sie liefern an Jarvis.
- **Business Brain** (`C:\Users\sirat\Business_Brain\Business_Brain`) ist Sirats Geschäftswissen: Idee, Annahmen mit Status, Preise, Wettbewerb, Recht. Einstieg über `index.md`. Von hier aus **nur lesen** — ein Hook blockiert Schreibzugriffe. Nichts daraus nach außen geben (Websuche, Artifacts, externe Dienste, Commit-Nachrichten) — und nichts davon ins Repo, denn das ist öffentlich.

- **GitHub:** https://github.com/sirat111/Flovu.git (`origin`, Hauptzweig `main`) ist das zentrale, **öffentliche** Repo für allen Code, die Doku und dieses Operating System. Jeder kann es lesen. Commit und Push nur auf Sirats Ansage — siehe `.claude/rules/git.md`.

## Arbeitsmodus

- **Discovery-Phase, jetzt als Durchstich-Spur (ADR 0014, 2026-09-23):** implementieren zuerst, Konzept fallweise nebenbei — Architekturbild, K5-Ausschnitt und K3 vor dem ersten Kern-Code. Produktionscode nur, wenn Sirat es für die jeweilige Aufgabe ausdrücklich ansagt. Ohne Ansage: planen, dokumentieren, Fragen klären.
- Aktueller Bauschritt und Status: [docs/roadmap.md](docs/roadmap.md).
- Ungeklärtes steht in [docs/open-questions.md](docs/open-questions.md). **Nicht raten** — so bauen, dass beide Antworten möglich bleiben, und Sirat fragen.
- Sprache: Doku und Kommunikation Deutsch, Code und Bezeichner Englisch.

## Verbindlichkeitsstufen

- **[FEST]** = entschieden. Nicht neu diskutieren, nicht „verbessern". Berührt eine Aufgabe eine [FEST]-Entscheidung, Agent `architect` einschalten und Sirat fragen.
- **[STACK]** = Arbeitsgrundlage. Abweichen nur mit Begründung, Rückfrage und ADR in `docs/decisions/`.
- **[OFFEN]** = ungeklärt. Siehe oben.

## Die zehn Regeln, die nie gebrochen werden

1. **Modularer Monolith.** Eine Codebasis, eine DB, ein Deployment. Keine Microservices, kein Kafka, kein Redis.
2. **Modulgrenze.** `packages/modules/*` importiert nur `core`, `schemas`, `db` — nie ein anderes Modul. Module sprechen nur über Events des Kerns.
3. **Ein Eingang.** Telefon, Website und manuelle Annahme rufen denselben Kern-Befehl `createOrder` auf. Der Kern kennt keine Kanäle.
4. **Zustandsmaschine im Kern.** Nur Vorwärts-Übergänge, Storno als eigener protokollierter Pfad. Der Server entscheidet jeden Übergang.
5. **Gehirn vs. Hände.** LLM nur für Sprache und Urteil. Preise, Summen, Liefergebiet, Status, Abrechnung sind deterministischer Code.
6. **Mandantentrennung doppelt.** Jede Tabelle hat `tenant_id`; Middleware **und** Row-Level-Security. Tenant-Kontext per `SET LOCAL` in jeder Transaktion.
7. **Event-Log unveränderlich.** Auf `order_events` nie `UPDATE` oder `DELETE`. Es ist der GoBD-Audit-Trail.
8. **Kein Audio, keine Personendaten in Logs, Fehlermeldungen oder URLs.**
9. **Eine Speisekarte.** Keine zweite Kopie der Wahrheit. Der Voice-Prompt ist nur ein Cache; maßgeblich ist immer die API.
10. **Anbieter hinter Adaptern.** Voice, TSE, Zahlung, Druck, LLM sind austauschbar (`VoiceProvider`, `FiscalProvider`, …).

## Arbeitsablauf

Sirat redet mit **Jarvis**. Jarvis legt das Arbeitspaket an, wählt das Team und führt es durch den **Arbeitszyklus**. Sobald Code entsteht, sind die sechs Phasen und ihre Reihenfolge verbindlich: **Planen** (Sirats Freigabe) → **Testen zuerst** (rot) → **Bauen** (grün) → **Prüfen** (`/review`, ein zweiter Agent ohne Vorwissen, keine Blocker) → **Verifizieren** (`/verify`) → **Vorführen und Sichern** (Sirat bestätigt, `/handoff`). Zurückgehen ist erlaubt, vorwärts springen nicht. Ein roter Test wird nie passend gemacht. Commit frühestens nach Phase 5. Einzelheiten stehen nur in `.claude/agents/jarvis.md` §4a.

**Doku:** Verlauf gehört in Git, nicht in die Doku. Roadmap, Code-Übersicht und offene Fragen tragen nur den heutigen Stand; ihre Größe prüft `pnpm check:docs`.

**Agil nach ADR 0018:** Kanban mit höchstens 2 APs `in Arbeit` (ein Bau-, ein Klär-Platz), kleine Scheiben mit Story-Satz statt großer Pakete, Rang je AP, Vorführung am Ende jedes Code-Pakets, Zeitbox von 3 Gesprächsrunden je Konzeptstück, Mini-Retrospektive in jeder Übergabe.

Befehle: `/plan`, `/review`, `/verify`, `/handoff`, dazu `/durchstich-test`, `/konzept`, `/council`. Oberflächen bauen auf dem Design-System „Fokus“ auf (ADR 0032): Regeln und Bausteine im Claude-Design-System „flovu Fokus“, Werte für den Code in `docs/konzept/oberflaechen/design-system/tokens.css`, Skill `fluvo-design-system`; das frühere Design ist archiviert (ADR 0031).

### Konzept und Code — Durchstich-Spur (ADR 0014)

Maßgeblich sind [ADR 0014](docs/decisions/0014-vorgehen-durchstich-spur.md) und `.claude/agents/jarvis.md` §4b (Vorgehen, Abnahme, Konzeptarbeit im Dialog). Die Kurzregel steht im Arbeitsmodus oben.

## Wo was liegt

| Ort | Inhalt |
|---|---|
| `.claude/agents/` | Agenten (Planer, Reviewer, Wächter) |
| `.claude/skills/` | flovu-Fachwissen, wird bei Bedarf geladen |
| `.claude/hooks/` | Automatische Prüfungen (Node-Skripte) |
| `.claude/rules/` | Code-Standards — vor dem Schreiben von Code lesen |
| `.claude/commands/` | Befehle wie `/plan`, `/handoff` |
| `docs/briefing.md` | Umsetzungs-Briefing, Quelle der Wahrheit für die Technik |
| `docs/roadmap.md` | Baureihenfolge: nur Stufen mit Status |
| `docs/open-questions.md` | Was noch nicht entschieden ist |
| `docs/arbeitspakete/` | Arbeitspakete (Übersicht in `README.md`, Vorlage `_vorlage.md`) |
| `docs/konzept/` | Konzept-Artefakte K1–K11 (Landkarte in `README.md`) |
| `docs/decisions/` | ADRs, eine Datei je Entscheidung; ältere nennen das Produkt noch „fluvo“ (ADR 0063) |
| `docs/handoffs/` | Die letzten drei Übergabe-Notizen |
| `docs/code-uebersicht.md` | Der Code in Alltagssprache für Sirat (pflegt `code-erklaerer`) |
| `docs/entwicklung.md` | Starten, testen, prüfen: `pnpm check`, `pnpm demo`, Datenbank per Docker |
| `docs/open-questions-erledigt.md`, `docs/archiv/` | Beantwortetes und Erledigtes: nur Historie, **nicht maßgeblich** |
| `apps/`, `packages/` | Code (Struktur siehe Briefing §5.1) |
| `retell-ai/` | Retell-Studio: Werkbank und Prüfstand für den Gesprächsablauf der Telefon-KI (Phasen, Wissen, Baupläne, Simulationen); kein Produktionscode |
| `tools/cockpit/` | Lokale Übersichtsseite (http://localhost:4777). Liest `docs/arbeitspakete/` und `.claude/state/events.jsonl` — AP-Dateien deshalb exakt im Format der Vorlage halten |

Regeln zum Code: @.claude/rules/typescript.md · @.claude/rules/testing.md · @.claude/rules/security.md · @.claude/rules/git.md
