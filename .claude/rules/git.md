# Git

- **Zentrales Repo:** https://github.com/siratjan/Fluvo.git (`origin`), Hauptzweig `main`. Aller Code, die Doku und das Operating System liegen dort.
- Vor jedem Push prüfen, dass nichts Vertrauliches mitgeht — keine Geheimnisse, keine Kundendaten, nichts aus dem Business Brain (keine Geschäftszahlen, kein Name des Piloten; auch nicht in Commit-Nachrichten, PR-Texten, Issues). Ist das Repo öffentlich oder unklar, ob es privat ist: Sirat vor dem ersten Push fragen.
- Commit und Push nur, wenn Sirat es ansagt. Nie direkt auf `main` arbeiten, sobald Code existiert — Zweig je Aufgabe (`feat/ap-030-kurztitel`, `chore/…`, `fix/…`, `docs/…`). Commit frühestens nach Phase 5 des Arbeitszyklus.
- **Ablauf bis `main`:** Zweig pushen → Pull Request per `gh` → die CI führt `pnpm check` gegen eine echte Datenbank aus → erst bei grüner CI Sirat ums Mergen bitten. **Gemergt wird von Sirat**, kein Auto-Merge ohne seine Ansage. Danach lokales `main` nachziehen und den Zweig löschen, vorher prüfen, dass er vollständig in `main` ist.
- Kleine Commits, ein Thema. Format: `<typ>(<bereich>): <was>` — Typen `feat`, `fix`, `test`, `refactor`, `docs`, `chore`; Bereich = Paket oder Modul (`core`, `voice`, `db`, `web-staff`, `os`). Nachricht auf Deutsch oder Englisch, aber einheitlich je Repo: **Englisch**.
- Vor dem Commit: `pnpm check` grün (ADR 0028); `code-reviewer` gelaufen.
- Nie Hooks umgehen (`--no-verify`), nie `push --force` auf geteilte Zweige, keine Historie umschreiben ohne Ansage.
- Migrationen werden nie nachträglich geändert, sobald sie eingecheckt sind — neue Migration schreiben.
- Nicht ins Repo: `.env*`, Schlüssel, Datenbank-Dumps, echte Kundendaten, Audiodateien, `node_modules`, Build-Ausgaben.
