# Übergabe 2026-11-06 · Bau-Kette abgeschlossen

## Offen / blockiert

- **Warten auf Sirat:** Antwort zu AP-075 (öffnet man eine Position, zieht das Blatt gleiche Gerichte als Stücke zusammen; so gebaut), Sentry (AP-089), Mail-Dienst, Anwaltsfragen zum Offline-Stand (Q10), PR #70 (Ränge AP-086/087), Dependabot-PR #83 (rot). Ohne Ansage bleiben AP-067, 080, 086, 087, 088, 089, 091.
- **Ungeprüft:** AP-093 am Pilot-Tablet in der installierten App ist nicht festgehalten, nur „am Tablet vorgeführt“. AP-075: Vorleser von Hand offen.
- **Lokal, nicht im Repo:** Der Vorführ-Server läuft aus `.claude/worktrees/w-demo` (detached auf `main`, Port 8443); `demo-app` in `.claude/launch.json` setzt dafür `FLUVO_APP_VERSION=vorfuehrung-2`. Die Kopien `w-ap-071` und `w-ap-094` haben nichts Ungepushtes und können weg.

## Nächster Schritt

AP-090 (Kleinbefunde, Punkt 9 der Kette in AP-060) in einer frischen Kopie von `origin/main` mit eigener Test-DB und eigenem `FLUVO_E2E_PORT`. Dazu gehören neu die drei Tests in `e2e/zeitwahl.spec.ts`, die zwischen etwa 03:20 und 04:00 Uhr über die Tagesgrenze rutschen, und die Wackler `e2e/heute.spec.ts:917` und `e2e/hoehe-tablet-pilot.spec.ts:782`. Die Kette erlaubt Bau, PR und Merge ohne weitere Freigabe; Merge mit Merge-Commit.

## Entscheidungen

- [ADR 0050](../decisions/0050-anmeldung-bereichswahl-geraeteeinrichtung.md) Anmeldung und Bereichswahl, [ADR 0051](../decisions/0051-offline-lesestand-annahme-indexeddb.md) Offline-Lesestand.
- Sirat 2026-11-05: Offline-Liste mit Gerichten und Notizen, ohne Name; Vorbestellung mit Datum und Uhrzeit; Ausnahme vom WIP-Limit und Merge durch Jarvis nur für diese Kette (in AP-060 vermerkt).

## Retrospektive

- **Gut:** Parallele Kopien mit eigener DB und eigenem Port; das Zusammenführen in fester Reihenfolge mit vollem Lauf je Schritt fand zwei echte Lücken (fehlendes Zeitfeld in einer Testvorlage, Offline-Stand bei Ablauf im Inhaberbereich).
- **Gebremst:** E2E-Tests, die an der Uhrzeit hingen; GitHub-Fehler 500 beim Mergen; das Nutzungslimit mitten im Bau; #89 versehentlich gesquasht.
- **Ändern:** Tests messen an Zeitwerten des Servers, nie an der Wanduhr. Merge-Reihenfolge und Migrationsnummern vor dem Start paralleler Wellen festlegen. WIP: Ausnahme genehmigt, jetzt kein AP mehr in Arbeit.
