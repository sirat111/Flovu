# AP-169 · Paketnamen und Code-Bezeichner `@fluvo/*` → `@flovu/*`

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-16 · **Zuletzt geändert:** 2026-11-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** Stufe 3
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.939674 — Nutzen: ein Name in Code und Produkt; nach außen ohne Wirkung, darum zuletzt
- **Epic:** AP-166
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Entwickler (Agent) will ich, dass Pakete und Bezeichner wie das Produkt heißen, damit niemand zwei Namen für dasselbe übersetzen muss.

Ein **mechanischer Großumbau**: Paketnamen, Importe und Kommentare wechseln auf „flovu“. Das Verhalten ändert sich nicht; die vorhandenen Tests beweisen das. Ob diese Scheibe überhaupt gebaut wird, entscheidet Sirat in ADR 0063 (Empfehlung: ja, aber zuletzt).

**Vorführung:** `pnpm check` und `pnpm demo` laufen unverändert durch; `git grep -i fluvo -- apps packages tools` zeigt nur noch die Namen, die nach ADR 0063 bleiben.

## Einordnung

- **Berührt:** Regel 2 (Modulgrenze über Paketnamen in `.dependency-cruiser.cjs` — muss weiter greifen) · Importregel „Pakete über ihren Namen“ · keine [FEST]-Entscheidung inhaltlich
- **Business Brain:** keine
- **Nicht Teil dieses Pakets:** gespeicherte Namen und Umgebungsvariablen (AP-170); sichtbare Texte (AP-167); eingecheckte Migrationen (nie).

## Umfang (aus dem Inventar)

- 2226 Treffer in 1056 Dateien: `@fluvo/*` in 8 `package.json`-Namen, Abhängigkeiten, rund 940 Dateien mit Importen, `tsconfig`-Pfade, `vitest`-/`vite`-Konfiguration, Alias `@fluvo-ds`, `.dependency-cruiser.cjs`, `pnpm-lock.yaml`, Wurzel-`package.json` (`"name": "fluvo"`, `--filter @fluvo/…`).
- Kommentare im Code (126) und Test- und Hilfstexte (265), z. B. Testnamen, erfundene Adressen wie `fluvo.example.invalid`.
- Hook-Wächter im selben Zug: Kennzeichen `fluvo-pii-ok:` (12 Stellen) und `fluvo-money-ok` (`.claude/hooks/post-edit-checks.mjs`), Modulgrenze `@fluvo/module-` (`.claude/hooks/pre-write-guard.mjs`). Sonst prüft der Hook nach dem Umbau still nichts mehr (Regel 2).
- Verweise auf `@fluvo/*` in `CLAUDE.md`, `.claude/rules`, `.claude/skills`, `.claude/launch.json`, `Dockerfile`, `docs/` ohne Teil E; Skill-Namen in Code-Kommentaren (rund 30 Dateien; Migrationen ausgenommen).

**Das Skript ersetzt nur Muster aus einer festen Liste** (`@fluvo/`, `@fluvo-ds`, `"name": "fluvo"`, die Kennzeichen, Skill-Namen), nie das nackte Wort: `fluvo` ist an vielen Stellen ein gespeicherter Name aus Teil D (`name: fluvo` in `docker-compose.yml` — geändert entsteht eine leere Datenbank —, `tools/db-guard`, Türsteher, `fluvo_pilot`). Kommentar-Fließtext wird einzeln geprüft.

## Abnahmekriterien

- [ ] Kein offener Zweig ändert Paketgrenzen, Hooks oder `pnpm-lock.yaml`; andere Zweige lassen nach dem Merge das Skript selbst laufen. Sirat hat das Fenster bestätigt.
- [ ] Die Umstellung ist ein Skript mit fester Muster-Liste, das im Pull Request liegt und wiederholbar läuft (ohne AP-Nummern im Code, `pnpm check:traces`); Handänderungen einzeln benannt.
- [ ] Jeder Name aus „Bleibt `fluvo`“ (AP-170) kommt genauso oft vor wie vorher (Zählskript).
- [ ] Probe für den Hook: ein absichtlich verbotener Modul-Import und ein Geldwert ohne Kennzeichen werden nach dem Umbau weiter gemeldet.
- [ ] `pnpm-lock.yaml` neu erzeugt (Abhängigkeits-Installation mit Ansage); keine neue oder geänderte Fremd-Abhängigkeit.
- [ ] Modulgrenzen-Prüfung schlägt bei einem absichtlich verbotenen Import weiterhin an (Probe, danach entfernt).
- [ ] `pnpm check` grün, `pnpm demo` läuft, Images bauen in der CI.
- [ ] Kein Treffer in `packages/db/migrations` geändert.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Skript-Umfang und Ausnahmen festlegen |
| 2 | `build-error-resolver` | Typen, Lint, Modulgrenzen nach dem Umbau |
| 3 | `code-reviewer` + `security-reviewer` | Skript, Diff-Stichproben, Hook-Wächter |

## Schritte

1. Ruhiges Fenster mit Sirat vereinbaren; Zweige, die Paketgrenzen, Hooks oder Lockfile ändern, gemergt oder geschlossen.
2. Umbenennungs-Skript schreiben, auf einer Kopie laufen lassen, Ausnahmen aus ADR 0063 eintragen.
3. Lauf, `pnpm install`, `pnpm check`; Pull Request; danach zweigt alles vom neuen `main` ab.

## Arbeitszyklus

Kein neues Verhalten: Phase 2 heißt hier „Probe, dass Modulgrenze und Prüfkette noch anschlagen“, nicht neue Tests.

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Probe für Modulgrenze und Hook-Kennzeichen, rot vor der Anpassung: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Entscheidung in ADR 0063, ob Teil C umbenannt wird.
- Ein Fenster ohne parallele Arbeit; Ansage für `pnpm install`.

## Ergebnis

Wird beim Abschluss ausgefüllt.
