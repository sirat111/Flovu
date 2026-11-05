# Übergabe 2026-11-05 · AP-049 Doku entschlackt

## Offen / blockiert

- **Warten auf Sirat:** PR #78 mergen (bringt die gekürzte Doku und diesen Abschluss nach `main`), E2E in der CI (Q86), Dependabot-Warnungen im Repo einschalten, Sentry (AP-089), Zeitpunkt Vite 8 (AP-091), Code-Ansage für AP-088, AP-089, AP-090.
- **Ungeprüft:** Viele offene Fragen wurden beim Gegenlesen nur stichprobenartig verglichen (Liste in AP-049). Die Doku hat Sirat nicht ausdrücklich gesichtet. Die ersten Dependabot-Läufe sind gestartet, ihr Ergebnis ist nicht gesehen; prüfen, ob die `overrides` aus `pnpm-workspace.yaml` erhalten bleiben.
- **Lokal, nicht im Repo:** Audit-Bericht unter `docs/audits/2026-11-02/`, per `.git/info/exclude` ausgeblendet. `vorlauf-einzelagent/` darin ist unbenutzt und kann weg.

## Nächster Schritt

Prüfen, ob `docs/roadmap.md` auf `main` rund 500 Wörter hat; sonst ist #78 noch nicht gemergt. Danach von oben in der AP-Übersicht weiter (AP-075, AP-073, AP-084); Dependabot-Vorschläge ansehen.

## Entscheidungen

Noch kein ADR. Neue Form: Verlauf gehört in Git, `pnpm check:docs` prüft die Wortgrenzen, Übergaben tragen nur noch diese vier Abschnitte. Das ändert den Ablauf; ein kurzer ADR ist Sirat vorgeschlagen, seine Antwort steht aus.

## Retrospektive

- **Gut:** Der Vergleich alt gegen neu hat die Kürzung abgesichert; der neue Test schloss eine echte Lücke bei den Extras.
- **Gebremst:** Agenten ohne Bash konnten ihre Wortzahlen nicht messen. Ein Agent meldete Überschriften als identisch, obwohl Anführungszeichen abwichen.
- **Ändern:** Agenten-Meldungen zu Zahlen immer selbst nachmessen. Gestapelte PRs vermeiden: Ein Merge in den falschen Zweig sieht auf GitHub wie Erfolg aus. WIP eingehalten: AP-049 baut, AP-079 klärt.
