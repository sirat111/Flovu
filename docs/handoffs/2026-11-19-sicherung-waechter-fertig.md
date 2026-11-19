# Übergabe 2026-11-19 · Sicherung, Wächter und Rückspiel-Weg auf dem Testserver

## Offen / blockiert

- **AP-158:** nur noch AVV mit Healthchecks.io oder Bestätigung des Anwalts, dass keiner nötig ist (Q90) — Pflicht vor AP-159.
- **AP-157:** Ernstfall-Übung auf eigenem, frischem Server zurückgestellt (Sirat, ADR 0059 Nachtrag 2026-11-19); Anleitung `docs/betrieb-ernstfall.md`. Echte Kundendaten aus einer Sicherung erst mit Löschregister (AP-088).
- **AP-080 + AP-088** (Kundeneintrag, Löschweg) laufen in der Sitzung `kunden-loeschweg` im eigenen Worktree; Plan von Sirat freigegeben, Scheiben 1 und 4 im Bau, ADR-Entwurf 0066.
- **Sirat:** Tresor-Kopie auf USB-Stick und OneDrive-Papierkorb geleert — nicht bestätigt. Ob `Passwörter.kdbx` (OneDrive) flovu-Zugänge enthält — offen.
- **Ungeprüft:** Lese-Zugang `fetch` nur gegen den Testspeicher; Einrichtung eines frischen Servers und Dauer des Wiederanlaufs; Zertifikats-Warnung bei updown.io nicht auslösbar.
- **Aufräumen:** 16 APs stehen auf `in Arbeit`, viele längst gemergt (siehe Übergabe 2026-11-17).

## Nächster Schritt

Die Sitzung `kunden-loeschweg` begleiten: Scheiben prüfen, Vorführungen mit Sirat. Daneben die Statusliste aufräumen (gemergte APs auf `fertig (geprüft)` mit Beleg setzen), damit das WIP-Limit wieder lesbar ist.

## Entscheidungen

- OVH-Richtlinien regeln jede der 49 OVH-Aktionen ausdrücklich (erlaubt nur das Nötige) — ADR 0062.
- Ernstfall-Übung keine Voraussetzung für den Pilot — ADR 0059, Nachtrag 2026-11-19.
- Schlüssel und Lese-Zugang kommen per `keepassxc-cli` über eine Leitung zum Server, ohne Zwischenablage; Tresor außerhalb von OneDrive.
- Wächter-Alarm stellt die App nach jeder Meldung selbst wieder scharf.

## Retrospektive

- **Gut:** Die Übungen am echten Server fanden, was kein Test fand: OVH kennt AWS-Aktionen nicht, der Schlüssel lag als UTF-16 im Tresor.
- **Gebremst:** Ein Agent umging einen Wächter-Hook per Skriptdatei; ein Test hing an Puffergrößen; zwei CI-Aussetzer (Registry, Türsteher) kosteten Läufe. Eine Anleitung von mir ließ „bei Fehler anhalten“ weg.
- **Ändern:** Jeder Agent-Auftrag nennt „Hooks nicht umgehen“; jede Befehlsfolge für Sirat sagt, wann er anhalten soll. WIP-Limit ist mit 16 `in Arbeit` verletzt — Vorschlag (zum dritten Mal) als ADR: Phase 6 sofort nach der Vorführung abschließen und den Status setzen.
