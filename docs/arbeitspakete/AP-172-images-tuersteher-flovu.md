# AP-172 · Images, Türsteher und Repo-Name auf „flovu“

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-16 · **Zuletzt geändert:** 2026-11-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** Stufe 3 (vor dem Pilot-Start)
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.9396735 — Risiko: Image- und Dienstnamen stehen nach AP-159 auf dem Produktions-Server
- **Epic:** AP-166
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich, dass Pakete, Türsteher und Repo „flovu“ heißen, damit Auslieferung und Server keinen alten Namen mehr tragen.

Teil D, zweite Scheibe, nach [AP-170](AP-170-betriebsnamen-flovu.md). Was bleibt, steht dort in „Bleibt `fluvo`“.

**Vorführung:** Die CI baut `flovu-app`, `flovu-ops` und `flovu-backup`; der Testserver läuft damit hinter dem Türsteher; `tools/proxy-check` ist grün.

## Einordnung

- **Berührt:** [STACK] ADR 0059 (Images, Deploy, Zurückrollen), ADR 0061 (Türsteher), ADR 0062 (Sicherungs-Image) · AP-153, AP-155, AP-156, AP-157
- **Business Brain:** keine
- **Nicht Teil dieses Pakets:** Umgebungsvariablen (AP-170).

## Übergang und Risiken

| Was | Übergangsweg | Risiko |
|---|---|---|
| Images `ghcr.io/sirat111/fluvo-app`, `fluvo-ops`, dazu `fluvo-backup` (Ziel `backup` im Dockerfile, AP-157) | Neue Namen ab einem Commit (`.github/workflows/image-build.yml`, Deploy-Befehl, Server-Compose); alte Pakete bleiben liegen. Die neuen Pakete entstehen privat und hängen über ein Label am Repo — prüfen, ob der Abhol-Zugang des Servers sie lesen darf. | **Zurückrollen über die Grenze** braucht alten Image-Namen und alte Umgebungsdatei; der Deploy-Befehl lehnt es ab oder führt je Fassung eine eigene Datei (siehe AP-170). |
| Türsteher `deploy/proxy/dynamic/fluvo.yml`: Dateiname, Dienst und `serversTransport` `fluvo`, Ziel `http://fluvo:3000` (= Dienstname der App in der Server-Compose aus AP-155) | Alles in einem Commit, zusammen mit `tools/proxy-check` (Regex auf `serversTransport`, Netz-Alias `fluvo`). Der Deploy **löscht** die alte Datei in `dynamic/`. Der Türsteher lädt nicht selbst neu (`watch: false`), er muss neu starten. | Alte und neue Datei nebeneinander → doppelte Router; falscher Dienstname → 502 für alle Tablets. |
| `application_name` `fluvo-backup`, `fluvo-backup-probe`; Build-Cache-ID `fluvo-pnpm-store`, Mount-Pfad `/run/fluvo-tls` | Einfach umbenennen. | Nur Anzeige bzw. einmal kalter Cache; der Mount-Pfad muss mit der Server-Compose zusammen wechseln. |
| Repo `github.com/sirat111/Fluvo` → `Flovu` (ohne Code, Sirat) | Ganz am Ende; GitHub leitet alte Adressen um. `git remote set-url` in Hauptordner, Pilot-Klon, Server; 44 Links in der Doku. | Umleitung fällt weg, wenn je ein neues Repo „Fluvo“ entsteht; Rechte der Registry-Pakete danach prüfen. |

## Abnahmekriterien

- [ ] AP-170 fertig; kein offener Zweig ändert `deploy/`, `Dockerfile`, Workflows oder `tools/proxy-check`.
- [ ] Die CI baut und prüft `flovu-app`, `flovu-ops`, `flovu-backup`; der Server kann sie abholen.
- [ ] Türsteher-Datei, Dienst, Ziel und Netz-Alias umbenannt; `tools/proxy-check` grün; der Deploy entfernt die alte Datei.
- [ ] Der Deploy-Befehl lehnt ein Zurückrollen über die Umbenennung ab oder führt es mit der passenden Umgebungsdatei aus (Test).
- [ ] Repo umbenannt, `origin` überall umgestellt, Links in der Doku nachgezogen. — Stand 2026-11-30: Repo heißt `sirat111/Flovu` (Sirat); `origin` im Hauptordner, `CLAUDE.md`, `rules/git.md`, Jarvis und `README.md` umgestellt; offen: Pilot-Klon, Server, alte Links in der Doku (GitHub leitet um)
- [ ] `pnpm check` grün.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Reihenfolge Images → Türsteher → Repo |
| 2 | `tdd-guide` | Zurückrollen über die Grenze, Proxy-Prüfung |
| 3 | `security-reviewer` + `silent-failure-hunter` | Registry-Rechte, Türsteher |

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Repo auf GitHub umbenennen (sein Konto); Zugang des Servers zur Registry.

## Ergebnis

Wird beim Abschluss ausgefüllt.
