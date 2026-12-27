# Git

Zentrales Repo ist https://github.com/sirat111/Flovu (`origin`), Hauptzweig `main`; Code, Doku und Agenten-Anweisungen liegen dort. Technik und Störfälle: `docs/entwicklung.md` Abschnitt 3.

**Das Repo ist öffentlich.** Alles, was eingecheckt, gepusht oder in Pull Requests, Issues und Kommentaren geschrieben wird, kann jeder lesen, auch rückwirkend, und es lässt sich nicht zurückholen.

- Vor jedem Push prüfen, dass nichts Vertrauliches mitgeht: keine Geheimnisse, keine Kundendaten, nichts aus dem Business Brain (keine Geschäftszahlen, Preise, Provisionssätze oder Kalkulationen, kein Name und kein Ort des Piloten), auch nicht in Commit-Nachrichten, PR-Texten und Issues. Geschäftliches nur als Verweis auf die Vault-Seite. Im Zweifel Sirat vorher fragen.
- Nicht ins Repo: `.env*`, Schlüssel, Datenbank-Dumps, echte Kundendaten, Audiodateien, `node_modules`, Build-Ausgaben.

**Einchecken**

- **Commit und Push nur, wenn Sirat es ansagt**, frühestens nach Phase 4, beim ersten Push samt `security-reviewer`; Kurzprüfung, betroffene Tests grün (ADR 0028).
- Nie direkt auf `main`: ein Zweig je Aufgabe (`feat/ap-030-kurztitel`, `chore/…`, `fix/…`, `docs/…`).
- Kleine Commits, ein Thema, Nachricht auf **Englisch**: `<typ>(<bereich>): <was>`. Typen `feat`, `fix`, `test`, `refactor`, `docs`, `chore`; Bereich = Paket oder Modul (`core`, `voice`, `db`, `web-staff`, `os`).
- Migrationen nie ändern, sobald sie eingecheckt sind: neue Migration schreiben.
- Einchecken und Hochladen sind zwei Befehle: Vor jedem Push prüft ein Hook (`pnpm check:quick`), was hochgeladen wird. Bei „Hochladen angehalten“ beheben, einchecken, hochladen; Fehlalarm Sirat melden. Er ersetzt `pnpm check` nicht.
- **Nie Hooks umgehen** (`--no-verify`), nie `push --force` auf geteilte Zweige, keine Historie umschreiben ohne Ansage, keine ungesicherte Arbeit verwerfen.
- Den Stash-Stapel teilen sich alle Arbeitsordner: den eigenen Eintrag mit `git stash apply <SHA>` holen, nie mit `pop`.

**Bis `main`:** Zweig pushen → Pull Request per `gh` → CI grün → Merge. Danach lokales `main` nachziehen und den Zweig löschen, sobald er vollständig in `main` ist. Reine Doku möglichst im ohnehin anstehenden Code-PR mitnehmen.

- **Merge-Wächter:** Nach `gh pr create` und `gh pr ready` mergt ein Hook den Pull Request von selbst, sobald alle Prüfungen grün sind und der Prüf-Nachweis vollständig ist. Deshalb erst öffnen, wenn er gemergt werden darf, sonst als Entwurf (`--draft`): Den mergt er nie, meldet aber Rot und Grün. Mergen heißt nicht ausliefern.
- **Nur Sirat mergt Stufe „hoch“:** Bereiche in `.claude/hooks/lib/high-risk-paths.json` (neuer Code dort gehört hinein), geänderte Skripte oder neue Pakete in einer `package.json`, abgeschaltete Prüfungen, geschwächte Tests, dazu offene Fragen, die verschwinden oder als beantwortet gelten, und neue Sätze, die seine Entscheidung behaupten.
- **Prüf-Nachweis:** `node tools/review-proof/cli.mjs plan` nennt die nötigen Prüfer und Wächter. Ihr Ergebnis kommt gleich nach dem Öffnen als Kommentar an den Pull Request (`/review`). Reine Doku und Dependabot brauchen keinen.
- **Hauptordner** (erste Zeile von `git worktree list`): Hooks, Agenten, Skills, Befehle und Einstellungen laden alle Sitzungen von dort. Deshalb bleibt dort `main` ausgecheckt, gearbeitet wird in Arbeitsordnern. Steht „ACHTUNG: Hauptordner“ im Start-Text, ließ er sich nicht nachziehen und kann veraltet sein: Sirat melden, dort nichts selbst umstellen, verwerfen oder beiseitelegen.
