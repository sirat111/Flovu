# flovu

KI-gestützte Bestell- und Betriebsplattform (Cloud-SaaS) für kleine Liefer-Restaurants im DACH-Raum. Die KI nimmt Telefonbestellungen an, ein deterministischer Kern führt jede Bestellung durch Anruf → Küche → Fahrer → Abrechnung. *Reibungslos — vom Anruf bis zum Kunden.* GitHub: https://github.com/sirat111/Flovu

Dieses Repo enthält den Code (`apps/`, `packages/`) und das **Agentic Operating System**, mit dem KI-Agenten flovu bauen. Du redest immer mit **Jarvis**, dem Generalagenten: Claude Code in diesem Ordner öffnen (die Sitzung startet als Jarvis), sagen, was ansteht — er legt ein Arbeitspaket an, wählt Agenten, lässt prüfen und berichtet. Code entsteht nur, wenn du es für ein Paket ausdrücklich ansagst.

## Starten

```bash
pnpm install
cp .env.example .env   # .env anlegen und Werte eintragen — siehe docs/entwicklung.md Abschnitt 2 (db:up braucht die Datei)
pnpm db:up        # lokale PostgreSQL per docker compose
pnpm check        # ganze Prüfkette: typecheck, lint, check:traces, check:docs, depcruise, format:check, test, test:db
pnpm demo         # Vorführung des Gesamtablaufs (setzt die lokale Test-DB zurück, DB muss laufen)
```

`pnpm check` bündelt die Einzelbefehle (`pnpm typecheck`, `pnpm lint`, `pnpm check:traces`, `pnpm check:docs`, `pnpm depcruise`, `pnpm format:check`, `pnpm test`, `pnpm test:db` gegen echtes PostgreSQL als `fluvo_app` mit RLS). Genau dieses `pnpm check` läuft auch in der GitHub-CI (`.github/workflows/ci.yml`) — bei Pull Requests, die kein Entwurf sind, und von Hand (Actions → CI → Run workflow); nach dem Merge auf `main` läuft kein eigener Durchlauf mehr.

Lokale Übersicht (Board, Live, Team, Betrieb): `node tools/cockpit/server.mjs` → http://localhost:4777. Entwicklungsdetails in [docs/entwicklung.md](docs/entwicklung.md).

## Wo was liegt

| Ort | Inhalt |
|---|---|
| [CLAUDE.md](CLAUDE.md) | Die zehn Regeln, Verbindlichkeitsstufen und der Arbeitsablauf — maßgeblich für Regeln und Ablauf |
| [docs/briefing.md](docs/briefing.md) | Umsetzungs-Briefing, Quelle der Wahrheit |
| [docs/roadmap.md](docs/roadmap.md) | Stufen und Status |
| [docs/arbeitspakete/](docs/arbeitspakete/README.md) | Arbeitspakete mit Status und Ergebnis |
| [docs/open-questions.md](docs/open-questions.md) | Offene Fragen |
| [docs/decisions/](docs/decisions/) | Entscheidungen (ADRs), eine Datei je Entscheidung |
| [docs/konzept/](docs/konzept/README.md) | Konzept-Artefakte K1–K11 |
| [docs/betrieb-notfallplan.md](docs/betrieb-notfallplan.md) | Notfallplan für den Betrieb: was bei einer Störung zu tun ist, Ernstfall-Weg verlinkt |
| `.claude/` | Agenten, Skills, Hooks, Regeln, Befehle |
| `apps/`, `packages/` | Code (Struktur siehe Briefing §5.1) |

Herkunft des Operating System: angelehnt an [affaan-m/ECC](https://github.com/affaan-m/ECC) (MIT), Inhalte für flovu neu geschrieben — siehe [ADR 0001](docs/decisions/0001-agentic-operating-system.md).
