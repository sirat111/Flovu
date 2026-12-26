# flovu — Arbeitsanweisung für Agenten

flovu ist eine KI-gestützte Bestell- und Betriebsplattform (Cloud-SaaS) für kleine Liefer-Restaurants im DACH-Raum: KI nimmt Telefonbestellungen an, ein Kern führt jede Bestellung durch Anruf → Küche → Fahrer → Abrechnung.

**Quelle der Wahrheit:** [docs/briefing.md](docs/briefing.md). Vor jeder nicht-trivialen Aufgabe die betroffenen Abschnitte lesen. Widerspricht ihm diese Datei, gilt das Briefing.

- **Jarvis** ([.claude/agents/jarvis.md](.claude/agents/jarvis.md)) führt die Hauptsitzung und ist Sirats einziger Ansprechpartner. Fachagenten reden nicht mit Sirat, sie liefern an Jarvis.
- **Business Brain** (`C:\Users\sirat\Business_Brain\Business_Brain`, Einstieg `index.md`) ist Sirats Geschäftswissen. **Nur lesen**; ein Hook sperrt das Schreiben. Nichts daraus nach außen (Websuche, Artifacts, externe Dienste, Commit-Nachrichten) und nichts in dieses **öffentliche** Repo.

## Arbeitsmodus

- **Produktionscode nur, wenn Sirat ihn für die jeweilige Aufgabe ausdrücklich ansagt.** Sonst planen, dokumentieren, Fragen klären.
- **Offene Fragen** ([docs/open-questions.md](docs/open-questions.md)) entscheidet Sirat. Was von der Antwort abhängt (im Zweifel hängt es ab), wird **nicht gebaut**, auch nicht bei „du darfst das bauen“: Sirat fragen, mit Empfehlung. Der Rest darf entstehen.
- Gebaut wird als Durchstich-Spur ([ADR 0014](docs/decisions/0014-vorgehen-durchstich-spur.md)): Code zuerst, Konzept fallweise dazu.
- Sobald Code entsteht, sind sechs Phasen in dieser Reihenfolge verbindlich (`jarvis.md` §4a): **Planen** (Sirats Freigabe) → **Testen zuerst** (rot) → **Bauen** (grün) → **Prüfen** (`/review`, ohne Vorwissen) → **Verifizieren** (`/verify`) → **Vorführen und Sichern**. Zurückgehen ist erlaubt, vorwärts springen nicht. Ein roter Test wird nie passend gemacht.
- Verlauf gehört in Git, nicht in die Doku: Roadmap, Code-Übersicht und offene Fragen zeigen nur den heutigen Stand, `pnpm check:docs` begrenzt ihre Größe.
- Doku und Kommunikation Deutsch, Code und Bezeichner Englisch.

## Verbindlichkeitsstufen

- **[FEST]** = entschieden. Nicht neu diskutieren, nicht „verbessern“: Es ist im Vault geklärt, Code und Verträge bauen darauf auf, manches verlangt das Recht. Berührt eine Aufgabe eine [FEST]-Entscheidung: Agent `architect` und Sirat fragen.
- **[STACK]** = Arbeitsgrundlage. Abweichen nur mit Begründung, Rückfrage und ADR in `docs/decisions/`.
- **[OFFEN]** = ungeklärt, siehe oben.

## Die zehn Regeln, die nie gebrochen werden

1. **Modularer Monolith.** Eine Codebasis, eine DB, ein Deployment. Keine Microservices, kein Kafka, kein Redis.
2. **Modulgrenze.** `packages/modules/*` importiert nur `core`, `schemas`, `db`, nie ein anderes Modul. Module sprechen nur über Events des Kerns.
3. **Ein Eingang.** Telefon, Website und manuelle Annahme rufen denselben Kern-Befehl `createOrder` auf. Der Kern kennt keine Kanäle.
4. **Zustandsmaschine im Kern.** Nur Vorwärts-Übergänge, Storno als eigener protokollierter Pfad. Der Server entscheidet jeden Übergang.
5. **Gehirn vs. Hände.** LLM nur für Sprache und Urteil. Preise, Summen, Liefergebiet, Status, Abrechnung sind deterministischer Code.
6. **Mandantentrennung doppelt.** Jede Tabelle hat `tenant_id`; Middleware **und** Row-Level-Security. Tenant-Kontext per `SET LOCAL` in jeder Transaktion.
7. **Event-Log unveränderlich.** Auf `order_events` nie `UPDATE` oder `DELETE`: Es ist der GoBD-Audit-Trail.
8. **Kein Audio, keine Personendaten in Logs, Fehlermeldungen oder URLs.**
9. **Eine Speisekarte.** Keine zweite Kopie der Wahrheit. Der Voice-Prompt ist nur ein Cache; maßgeblich ist immer die API.
10. **Anbieter hinter Adaptern.** Voice, TSE, Zahlung, Druck, LLM sind austauschbar (`VoiceProvider`, `FiscalProvider`, …).

## Wo was liegt

| Ort | Inhalt |
|---|---|
| `apps/`, `packages/` | Code (Struktur: Briefing §5.1, Alltagssprache: `docs/code-uebersicht.md`) |
| `.claude/skills/` | flovu-Fachwissen, bei Bedarf laden |
| `docs/entwicklung.md` | Starten, testen, prüfen, mergen, ausliefern |
| `docs/roadmap.md`, `docs/arbeitspakete/` | Stufen mit Status; Arbeitspakete (`pnpm backlog`) |
| `docs/decisions/` | ADRs; ältere nennen das Produkt „fluvo“ (ADR 0063) |
| `docs/konzept/`, `docs/architektur/` | Konzept K1–K11; Ist (`ist.md`) und Ziel (`ziel.md`) |
| `docs/open-questions-erledigt.md`, `docs/archiv/` | Historie, **nicht maßgeblich** |
| `retell-ai/` | Werkbank für den Gesprächsablauf der Telefon-KI, kein Produktionscode |

Regeln zum Code: @.claude/rules/typescript.md · @.claude/rules/testing.md · @.claude/rules/security.md · @.claude/rules/git.md
