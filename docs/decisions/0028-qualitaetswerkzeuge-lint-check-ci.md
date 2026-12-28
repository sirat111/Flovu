# 0028 · Qualitätswerkzeuge: Lint, `pnpm check` und GitHub-CI

- **Status:** angenommen (Sirat, 2026-10-14)
- **Datum:** 2026-10-14
- **Stufe:** [STACK] (ergänzt die Werkzeug-Grundlagen aus ADR [0017](0017-werkzeug-grundlagen-monorepo.md); setzt den Tech-Stack Briefing §4 um, keine Stack-Änderung)
- **Entschieden von:** Sirat, 2026-10-14 (Freigabe des Stufe-B/C-Plans von AP-029)

## Anlass

Das Codebase-Audit (2026-10-13) fand die Technik solide, aber ohne automatisches Sicherheitsnetz unterhalb der Tests: kein Linter, keine gemeinsame Prüfkette, keine Prüfung bei GitHub. Ein versehentlich vergessenes `await` oder ein unbemerkter `any` fiel erst im Review auf, und jede/r führte die Prüfschritte (Typen, Grenzen, Format, Tests) von Hand und in eigener Reihenfolge aus. AP-029 (Stufe C) sollte dieses Netz einziehen, bevor weitere Scheiben darauf bauen. Die dafür nötigen Werkzeug-Entscheidungen werden hier festgehalten, weil sie alle folgenden Scheiben binden und sonst nur im Arbeitspaket verstreut stünden.

## Entscheidung

1. **typescript-eslint als neue Abhängigkeit mit gezielter Regelliste.** Aktiv sind nur Regeln, die echte Fehler finden: `no-floating-promises`, `no-misused-promises`, `await-thenable`, `no-explicit-any`, `consistent-type-assertions`. **Keine Stilregeln** — Formatierung macht weiterhin allein Prettier (ADR-Linie „Formatierung macht Prettier, nicht der Mensch und nicht der Agent").
2. **`as`-Cast bleibt erlaubt, nur mit Begründungs-Kommentar** — durchgesetzt als **Review-Pflicht, nicht als Lint-Fehler** (`consistent-type-assertions` erzwingt die Objekt-Form, verbietet den Cast aber nicht). Grund: Ein hartes Lint-Verbot hätte berechtigte Einzelfälle (Branding, geprüfte Schmalstellen) blockiert; die Begründung gehört in den Kommentar, die Angemessenheit prüft der Mensch.
3. **`pnpm check` als eine Prüfkette und Gate vor dem Commit.** Reihenfolge: `typecheck → lint → depcruise → format:check → test → test:db`. Was hier rot ist, geht nicht in einen Commit. Ersetzt die bisher einzeln und uneinheitlich ausgeführten Schritte.
4. **GitHub-CI führt `pnpm check` gegen PostGIS mit denselben Rollen wie lokal aus** (Laufzeitrolle `fluvo_app`, kein Eigentümer — sonst griffe RLS nicht, siehe `rules/testing.md`). Ausgelöst **bei Push auf `main` und bei Pull Requests**. Alle Actions sind **per Commit-SHA gepinnt** (nicht per Tag), damit ein verschobenes Tag keinen fremden Code in die CI zieht.
5. **HTTP-Feldnamen-Vereinheitlichung bewusst vertagt.** Das Angleichen der HTTP-Feldnamen (camelCase/snake_case, `role`/`role_of_caller`) ändert den Vertrag der Grenze und wird als **eigenes AP** geführt, nicht in AP-029 miterledigt.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Gezielte Lint-Regelliste + `pnpm check` + CI (gewählt)** | findet echte Fehler (vergessenes `await`, `any`) automatisch; eine Kette, eine Reihenfolge; CI prüft, was lokal grün sein muss | eine neue Abhängigkeit (typescript-eslint); CI braucht PostGIS und die Laufzeitrolle |
| ESLint mit Standard-/Stil-Regelsatz (empfohlene Presets) | breitere Abdeckung „out of the box" | Stilstreit mit Prettier; viel Rauschen ohne Fehlerwert; widerspricht „Formatierung macht Prettier" |
| `as` per Lint hart verbieten | erzwingt Typprüfung ausnahmslos | blockiert berechtigte Einzelfälle; Begründung lässt sich nicht maschinell bewerten → besser Review |
| CI ohne DB-Tests (nur Unit) | schneller, kein DB-Dienst in CI | der Kern-Code in `packages/db` (RLS, `withTenant`, Event-Writer) bliebe in der CI ungeprüft — genau die sensibelsten Stellen |
| Actions per Tag statt SHA pinnen | bequemer bei Updates | ein verschobenes Tag kann fremden Code einschleusen; nicht reproduzierbar |

## Folgen

- **`package.json`:** Skripte `lint`, `check`, `format:check`; neue devDependency typescript-eslint. **`eslint.config.mjs`** trägt die Regelliste und die Datei-Muster (Quellcode vs. Tests).
- **`.github/workflows/ci.yml`:** Dienst PostGIS (Image wie lokal, ADR 0017), Rollen-Setup `fluvo_app`, `pnpm check`; Trigger `push: main` und `pull_request`; Actions per SHA gepinnt.
- **Regeln angeglichen:** `rules/testing.md` und `rules/git.md` nennen als Vor-Commit-/Vor-„fertig"-Tor jetzt **`pnpm check` grün** statt der drei Einzelbefehle.
- **Folge-AP:** HTTP-Feldnamen vereinheitlichen (Vertragänderung, eigenes AP).

## Wann neu bewerten

- Wenn eine Lint-Regel mehr Rauschen als Fehler bringt (einzelne Regel abschalten mit Begründung) oder eine neue Regel echten Fehlerwert zeigt.
- Wenn `pnpm check` durch wachsende Testzahl zu langsam für ein Vor-Commit-Gate wird (dann DB-Tests ggf. nur in CI, nicht lokal im Gate).
- Wenn die CI-Umgebung (anderer Runner, anderes DB-Angebot) PostGIS oder die Rollen anders bereitstellen muss.
- Wenn TypeScript 7 / eine neue dependency-cruiser-Reihe ansteht (gemeinsam mit ADR 0017 Punkt 4).

## Nachtrag 2026-10-20 — Prosa-Wächter in der Kette

Der Audit vom 2026-10-19 fand die Prozess-Prosa, die AP-029 entfernt hatte, in neuer Arbeit wieder. Deshalb hängt `pnpm check` einen Schritt `check:traces` an (`tools/process-traces/cli.mjs`); Reihenfolge jetzt `typecheck → lint → check:traces → depcruise → format:check → test → test:db`. Er bricht ab bei AP-Nummern, Prüfrunden, Phasen, Nachbesserungen, Namen und Prüfer-Agenten in `apps/`, `packages/` und `tools/osm-streets/` (ohne Migrationen und Fixtures); Verweise auf ADR, Qn, FA/TU und Migrationen bleiben erlaubt (Regel in `rules/typescript.md`). Fehlalarme werden durch Umformulieren gelöst, nicht durch Abschalten. Sirat hat den Schritt am 2026-10-20 angesagt (AP-047).

## Nachtrag 2026-11-16 — Prüfung nach dem Merge läuft über den Lauf „Image“

Abweichend von Punkt 4 läuft `ci.yml` (`pnpm check`, `pnpm audit --prod`) nur noch bei Pull Requests und von Hand, nicht mehr von allein bei Push auf `main`. Nach jedem Merge mit Code auf `main` ruft der Lauf „Image“ (`.github/workflows/image.yml`) zuerst `ci.yml` auf und baut, prüft und lädt erst danach die Images hoch (ADR 0059 Frage 3); Merges nur mit Doku lösen nichts aus.

## Nachtrag 2026-12-25 — Billiges zuerst, beide Testgruppen, Kurzprüfung vor dem Hochladen

- **Status:** angenommen (Sirat, 2026-12-25)

Eine rote Kette zeigte bisher nur ihren ersten Fund, Billiges kam nach Teurem, und verbotene Inhalte prüften nur die Schreib-Sperren der Agenten, nicht was über die Befehlszeile entstand. Punkt 3 ändert sich so:

1. **Reihenfolge** von `pnpm check`: `check:docs → check:migrations → check:architektur → check:traces → depcruise → format:check → typecheck → lint → check:tests`. Keine Prüfung entfällt. `check:tests` fährt `test` und `test:db` nacheinander, beide bis zum Ende; rot, wenn eines rot ist. CI und `check:throwaway` rufen weiter dieselbe Kette auf.
2. **`pnpm check:quick`** prüft nur, was sich gegenüber `origin/main` geändert hat, ohne Tests, mit allen Funden auf einmal. Ein Hook startet ihn vor jedem `git push` eines Agenten. Das Tor vor „fertig“ und vor dem Commit bleibt `pnpm check`.
3. **Im Zweifel:** Stürzt die Kurzprüfung selbst ab, wird angehalten: Die Inhalte prüft danach niemand mehr, und das Repo ist öffentlich. Stürzt nur ein Werkzeug ab oder läuft die Zeit ab, wird gemeldet und durchgelassen: Diesen Teil prüft die CI, ohne die kein Merge geht.
4. **ESLint** prüft auch `tools/` und `.claude/` auf grobe Fehler. Typen und Format bleiben dort außen vor: Es wäre ein Umbau fast aller Dateien.

## Nachtrag 2026-12-25 — Prüf-Nachweis und offene Fragen vor dem Merge

- **Status:** angenommen (Sirat, 2026-12-25)

Grüne CI sagt nichts darüber, ob ein Prüfer die Änderung gesehen hat und ob eine festgehaltene Entscheidung wirklich von Sirat stammt. Der Merge-Wächter prüft deshalb zusätzlich:

1. **Prüf-Nachweis:** Er mergt nur, wenn alle nötigen Fachprüfer den Stand ohne Blocker gesehen haben. Die Zuordnung Datei → Prüfer steht nur in `.claude/hooks/lib/reviewers.json`.
2. **Ort: Kommentar am Pull Request**, geschrieben von `tools/review-proof`, gelesen nur vom Konto des Repos. Verworfen: der Text des Pull Requests (jede Bearbeitung überschreibt ihn), eine Datei im Zweig (jeder Eintrag wäre ein neuer Commit samt CI-Lauf) und ein Commit-Status (nicht sichtbar, was geprüft wurde). Der Kommentar ist öffentlich und nennt deshalb nur „keine Blocker“ oder „Blocker offen“.
3. **Frische:** Neu ist, was von `main` samt den geprüften Commits abweicht. Einmischen von `main` zählt nicht, ein von Hand gelöster Konflikt schon.
4. **Entscheidungen:** Verschwindet eine offene Frage, gilt sie als beantwortet oder behauptet eine neue Zeile eine Entscheidung von Sirat, zitiert der Wächter die Stelle und lässt liegen.

**Grenze:** Schutz vor Vergessen, nicht vor Absicht; alle Sitzungen teilen sich ein Konto. GitHub selbst erzwingt den Nachweis nicht, von Hand lässt sich weiter ohne ihn mergen.

## Nachtrag 2026-12-27 — Volle Kette auf GitHub, auf dem PC nur Betroffenes

- **Status:** angenommen (Sirat, 2026-12-27)
- **Entschieden hat Sirat:** die volle Kette läuft auf GitHub, auf dem PC laufen die Kurzprüfung und die betroffenen Tests. Die Ausnahme in Nr. 2 sowie Nr. 3 und 4 sind die Umsetzung (Vorschlag Jarvis). Nr. 5 ist eine Empfehlung; Sirat entscheidet sie mit dem Merge dieses Nachtrags. Den ersten Satz von Nr. 6 hat er am selben Tag entschieden, der Rest von Nr. 6 ist Umsetzung.

Die volle Kette braucht auf dem PC gut 15 Minuten und sperrt ihn so lange für alle anderen Sitzungen. GitHub fährt dieselbe Kette vor jedem Merge ohnehin. Punkt 3 und Nr. 2 im Nachtrag „Billiges zuerst, beide Testgruppen, Kurzprüfung vor dem Hochladen“ ändern sich so:

1. **Tor vor dem Einchecken und Hochladen:** `pnpm check:quick` und der neue Befehl `pnpm test:affected` auf dem PC, dazu die Prüfer. Vor dem ersten Hochladen eines Pakets mit Code läuft immer auch `security-reviewer`: Das Repo ist öffentlich, Hochgeladenes lässt sich nicht zurückholen. Bei Korrekturen genügen die Prüfer, die `plan` nennt; Schlüssel und andere verbotene Inhalte sucht der Hook vor jedem Push.
2. **Tor vor „fertig“ und vor dem Merge:** die volle Kette auf GitHub, grün auf genau diesem Stand. `main` ist dadurch geschützt wie bisher. Dieselbe Kette auf dem PC läuft nur, wenn GitHub gestört ist oder noch nicht hochgeladen werden darf. Für „fertig“ zählt sie dann gleich viel, für den Merge nicht. Verworfen: nur die Datenbank-Tests auf GitHub zu verlegen (oben unter „Wann neu bewerten“); auch der Rest belegt den PC über fünf Minuten.
3. **Auswahl:** ohne Datenbank, was laut Importen abhängt und im selben Paket liegt oder den Namen einer geänderten Einstellung nennt; mit Datenbank, was nach der geänderten Datei heißt. Für welche Server-Dateien es keinen solchen Test gibt, sagt der Befehl. Verworfen: alles, was laut Importen abhängt. An 16 früheren Änderungen gemessen war das bei jeder zweiten fast der ganze Bestand, weil über die Sammeldateien von `schemas` und `core` alles zusammenhängt und eine geänderte `package.json` alles startet.
4. **Rot meldet sich:** Der Merge-Wächter beobachtet auch Entwürfe und weckt die Sitzung bei Rot und bei Grün. Mergen tut er sie nie. Damit „grün“ stimmt, laufen Image, Türsteher und Server-Aufstellung jetzt auch bei Entwürfen statt erst nach der Freigabe.
5. **Abdeckung (Empfehlung):** nur noch wöchentlich auf GitHub, auf dem PC bei Verdacht auf eine Lücke. Der Lauf fährt alle Tests ein zweites Mal.
6. **Hochladen:** Die Freigabe eines Pakets umfasst das Einchecken und das Hochladen als Entwurf. Das gilt für Freigaben ab dem 2026-12-27, beginnend mit AP-302 und AP-303; bei älteren vorher fragen. Sonst müsste jede Sitzung einzeln nachfragen oder die volle Kette doch auf dem PC fahren.
   - Eingeschlossen: eigener Zweig, Korrekturen am Entwurf und der Prüf-Nachweis. Ein Wegwerf-Zweig zum Messen braucht eine Ansage.
   - Nicht eingeschlossen: den Entwurf freigeben, mergen, ausliefern. Dafür gelten die Regeln wie bisher.
   - Vorher fragen, wenn Sirat das Hochladen für das Paket ausgeschlossen hat, wenn unklar ist, ob etwas Vertrauliches mitgeht, oder wenn die Änderung eine Sicherheitslücke zeigt, die in Produktion noch offen ist: Das Repo ist öffentlich.
   - Ohne freigegebenes Paket bleibt es bei der Ansage im Einzelfall.

**Browser-Tests** bleiben vor „fertig“ Pflicht ([ADR 0035](0035-betriebsschale-auslieferung-https-csp-logger.md) Punkt 8).

**Preis:** Ein Fehler, der erst in einem fremden Paket auffällt, zeigt sich nach rund 20 Minuten statt nach 15 und nach dem Hochladen. Hochgeladen ist im öffentlichen Repo sichtbar, deshalb bleibt die Suche nach verbotenen Inhalten vor jedem Push.

**Neu bewerten,** wenn GitHub oft nach grünen betroffenen Tests rot wird: Dann ist die Auswahl zu eng.
