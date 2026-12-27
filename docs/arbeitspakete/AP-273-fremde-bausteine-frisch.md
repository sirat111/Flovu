# AP-273 · Fremde Bausteine frisch halten

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Vorschlag Jarvis (Audit Dezember 2026)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm)
- **Phase:** Sichern
- **Rang:** 2.95498 — Risiko: Türsteher, Datenbank und Node veralten, ohne dass es jemand merkt
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-27

## Ziel

> Als Betreiber will ich, dass neue Fassungen von Türsteher, Datenbank und Node von selbst als Vorschlag erscheinen, damit nichts still veraltet.

Bisher prüft der wöchentliche Vorschlagsdienst (Dependabot) nur Pakete und GitHub-Abläufe. Dazu entsteht eine neue Migration künftig ohne Zugangsdaten.

**Vorführung** (nur bei Code): `pnpm db:generate` in einem Ordner ohne Umgebungsdatei meldet „nichts zu tun“. Die Vorschläge selbst zeigen sich erst nach dem Merge.

## Einordnung

- **Berührt:** nichts — die Images bleiben mit Tag und Digest festgeschrieben (ADR 0059, ADR 0061)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Fassungen selbst anheben, Einstellungen auf github.com, Betriebssystem des Servers

## Was Dependabot liest

Geprüft am 2026-12-24 an der Doku von GitHub und am Quellcode von Dependabot.

| Stelle | Ergebnis | Beleg |
|---|---|---|
| `Dockerfile` mit `ARG NODE_IMAGE=…` und `FROM ${NODE_IMAGE}` | Wird übersprungen. Die Auflösung kam erst am 2026-12-22 dazu und hängt an einem Versuchsschalter von GitHub. Deshalb steht das Image jetzt wörtlich in `FROM` | [Quellcode](https://github.com/dependabot/dependabot-core/blob/main/docker/lib/dependabot/docker/global_arg_expansion.rb) |
| `docker-compose.yml`, `deploy/server/compose.yml` | Werden gelesen, aber nur mit dem eigenen Eintrag `docker-compose` | [Doku: `package-ecosystem`](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference#package-ecosystem-) · [Dateinamen](https://github.com/dependabot/dependabot-core/blob/main/docker/lib/dependabot/docker_compose/file_fetcher.rb) |
| `image:` in `.github/workflows` | Wird nicht gelesen | [Quellcode](https://github.com/dependabot/dependabot-core/blob/main/github_actions/lib/dependabot/github_actions/file_parser.rb) |
| Wartezeit | Für beide Einträge möglich, nur als eine Zahl für alle Sprünge | [Doku: `cooldown`](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference#cooldown-) |
| Große Sprünge auslassen | `ignore` mit `version-update:semver-major` | [Doku: `ignore`](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference#ignore--) |
| Gemeinsamer Vorschlag über `docker` und `docker-compose` | Möglich, aber dann bekommen nicht genannte Images gar keinen Vorschlag. Deshalb nicht benutzt | [Doku](https://docs.github.com/en/code-security/concepts/supply-chain-security/multi-ecosystem-updates) · [Quellcode](https://github.com/dependabot/dependabot-core/blob/main/updater/lib/dependabot/updater/operations/group_update_all_versions.rb) |

## Festgelegt

1. **Node** steht mit voller Fassung im `Dockerfile`. So nennt der Vorschlag eine lesbare Nummer, und er hängt nicht daran, ob GitHub reine Digest-Wechsel vorschlägt. Das Image selbst ist dasselbe wie vorher.
2. **Türsteher:** Die einzige Stelle ist `deploy/server/compose.yml`; die Prüfwerkzeuge lesen sie dort. Ein Vorschlag ist damit vollständig.
3. **Datenbank:** Vorschläge kommen für beide Compose-Dateien in einem Pull Request. `Dockerfile` und zwei CI-Abläufe zieht man von Hand nach; bis dahin ist der Test rot und nennt jede Stelle. Das ist Absicht: Ein anderer PostGIS-Tag kann ein anderes Betriebssystem unter den Datenbestand bringen und ist eigene Arbeit (`docs/entwicklung.md`, „Fremde Images erneuern“).

## Abnahmekriterien

Prüfbar formuliert. Jedes wird am Ende einzeln abgehakt.

- [x] `.github/dependabot.yml` deckt `Dockerfile` und beide Compose-Dateien ab: Wartezeit, Obergrenze, keine großen Sprünge bei Node und PostgreSQL
- [x] Jedes fremde Image steht an einer Stelle, die Dependabot liest; ein Test hält das fest
- [x] Ein Vorschlag für Türsteher oder Node ändert eine einzige Stelle, und alle Prüfungen folgen ihr
- [x] Ein Vorschlag für die Datenbank wird rot und nennt jede Stelle, die noch fehlt
- [x] `pnpm db:generate` endet ohne Umgebungsdatei mit 0 und schreibt bei unverändertem Schema nichts; `migrate` verlangt die Zugangsdaten weiter
- [x] `pnpm check:server`, `pnpm check:proxy` und `pnpm check:throwaway` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Regeln an Doku und Quellcode belegen, Tests, Bau |
| 2 | `code-reviewer`, `security-reviewer` | Prüfung ohne Vorwissen |
| 3 | `database-reviewer` | Teil mit den Migrationen |

## Schritte

1. Tests: Abdeckung durch Dependabot, lesbare Form, Gleichstand der Fassungen, `generate` ohne Umgebung.
2. `Dockerfile`, Prüfwerkzeuge und `dependabot.yml` umstellen.
3. Eigene Einstellungsdatei für `generate`.

## Arbeitszyklus

- [x] 1 · Planen — Freigabe des Programms am 2026-12-23
- [x] 2 · Testen zuerst — rot belegt (290 Fälle, alle aus fehlender Umstellung)
- [x] 3 · Bauen
- [x] 4 · Prüfen — `code-reviewer`, `security-reviewer`, `database-reviewer`: keine Blocker
- [x] 5 · Verifizieren — `check:throwaway`, `check:server`, `check:proxy`, `pnpm audit --prod` grün
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-27 bestätigt; nichts vorzuführen, Beleg sind die grünen Prüfungen bei GitHub

## Braucht von Sirat

- Nichts.

## Ergebnis

Gebaut am 2026-12-24, noch nicht gemergt.

- **Vorschläge:** `.github/dependabot.yml` hat zwei neue Einträge, `docker` (Node) und `docker-compose` (Türsteher, Datenbank).
- **Eine Stelle:** `tools/pin-check` liest die Fassungen aus `Dockerfile` und Compose-Dateien; `check:proxy`, `check:server` und `check:image` nehmen sie von dort. Die feste Traefik-Fassung im Prüfwerkzeug ist weg.
- **Migration:** `pnpm db:generate` hat eine eigene Einstellungsdatei ohne Zugangsdaten.
- **Geprüft:** Einheitstests 22 456 grün, DB-Tests 8 552 grün. Alle drei Ziele des `Dockerfile` bauen, mit derselben Node-Fassung wie vorher; `check:image` für `backup` grün.
- **Nicht hier geprüft:** `check:server-stack`, `check:deploy` und `check:image` für `app` und `ops`; sie laufen am Pull Request. `pnpm test:coverage` braucht eine Umgebungsdatei; keine gemessene Datei ist geändert.

Offen, zeigt sich erst nach dem Merge:

- Öffnet Dependabot wirklich je einen Vorschlag für Türsteher, Node und Datenbank, sobald es eine neue Fassung gibt? Nachsehen unter Insights → Dependency graph → Dependabot, am Montag nach dem Merge.
- Ein Vorschlag für die Datenbank kommt voraussichtlich bald und ist absichtlich rot. Offen lassen, bis der Wechsel als eigenes Paket geplant ist.
- `tools/deploy-check/stack.mjs` nennt in einer Fehlermeldung noch `POSTGIS_IMAGE`. Die Zeile entfällt mit [AP-191](AP-191-ernstfall-weg-luecken.md) (Flovu#398) und blieb deshalb unberührt.
