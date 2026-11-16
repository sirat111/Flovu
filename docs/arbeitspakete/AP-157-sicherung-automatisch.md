# AP-157 · Sicherung automatisch, verschlüsselt, zweiter Ort, Alarm

- **Status:** freigegeben
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-11-14
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-15
- **Phase:** Planen
- **Rang:** 2.9396 — Risiko: die Bestellungen gibt es nur einmal; heute wird nur von Hand und auf dasselbe Laufwerk gesichert
- **Epic:** AP-151
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich, dass die Datenbank ohne mein Zutun gesichert, an einen zweiten Ort gebracht und nachts probeweise zurückgespielt wird, damit ein Ausfall des Servers keine Bestellungen kostet.

Baut auf `pnpm db:backup` und `pnpm db:restore-check` (AP-117) auf: Zeitplan, Verschlüsselung, Hochladen, Aufräumen alter Stände, Nachricht bei Fehlschlag. Am Ende wird der Ernstfall einmal geübt.

**Vorführung:** Sirat sieht eine Sicherung am zweiten Ort, löst absichtlich einen Fehlschlag aus und bekommt die Nachricht; die Ernstfall-Übung läuft mit Stoppuhr.

## Einordnung

- **Berührt:** Regel 7 und GoBD (Ereignis-Protokoll) · Regel 8 (Sicherungen enthalten Personendaten: verschlüsselt, nie im Log) · [OFFEN] Q87 (Rhythmus: Steuerberaterin; Ort: Sirat), Q10 (Löschfristen gelten auch für Sicherungen) · zweiter Ort ist ein neuer Unterauftragsverarbeiter · Audit-Befunde E5
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** laufende Mitschrift der Datenbank (Verlust nur Minuten) — erst, wenn Q87 es verlangt

## Abnahmekriterien

- [ ] Rhythmus und Ort sind Einstellungen, nicht fest verdrahtet (Q87 bleibt offen haltbar)
- [ ] Jede Sicherung verlässt den Server nur verschlüsselt; der Schlüssel liegt zusätzlich außerhalb des Servers bei Sirat
- [ ] Die nächtliche Rückspiel-Probe läuft gegen eine leere Datenbank und prüft den Inhalt, nicht nur die Datei
- [ ] Fehlschlag von Sicherung oder Probe erzeugt eine Nachricht an Sirat; ausbleibende Läufe fallen ebenfalls auf
- [ ] Alte Stände werden nach einer einstellbaren Frist entfernt
- [ ] Ernstfall geübt: neuer Server, letzte Sicherung, App läuft; Dauer und möglicher Datenverlust stehen im Ergebnis
- [ ] Speicher mit Versionen und Sperre gegen Überschreiben; der Server darf nur neu anlegen; Sperrdauer unter der Frist aus Q10 (ADR 0059)
- [ ] Abzug aus eigenem Container ohne Zugriff auf Docker; Klartext nur flüchtig; Rückspiel-Probe nie auf dem Testserver; Öffnungsschlüssel an zwei Orten, geöffnet wird nur auf dem Ziel-Server
- [ ] Löschregister am zweiten Ort; nach einem Rückspielen: System-Ereignis mit der Lücke, Nummernsprung, Vorfall-Protokoll (Q87)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | Umsetzung | Zeitplan, Verschlüsselung, Alarm |
| 4 | `silent-failure-hunter`, `compliance-guard`, `security-reviewer`, `database-reviewer` | Prüfen |

## Schritte

Plan des `planner` vom 2026-11-15, von Sirat freigegeben am 2026-11-15 samt `age`, S3-Bibliothek, Hook-Erweiterung und Startwerten der Fristen; der `architect` klärt in ADR 0062 Zugang des Abzugs, Ort des Codes und Zeitplan.

- **S0** Wächter-Hook kennt die neuen Dateinamen verschlüsselter Sicherungen (`.claude/hooks/lib.mjs`).
- **S1** Gerüst `apps/backup` mit reinen Teilen: Einstellungen, Namen, Zeitplan-Rechnung, Fristen-Regel.
- **S2** Verschlüsselter Abzug in einen Ordner: nur lesende Rolle `fluvo_backup`, Verschließen im Datenstrom, nie Klartext auf der Platte; `pnpm check:backup` mit Wegwerf-Containern.
- **S3** Rückspiel-Probe in eine zweite Wegwerf-Instanz im Arbeitsspeicher, prüft Inhalt und Rechte (Vorführung 1, lokal).
- **S4** Lebenszeichen und Fehlschlag-Meldung als Anschlussstelle.
- **S5** Ablage am zweiten Ort (S3-artiger Speicher): nur neu anlegen, Prüfung der Speicher-Einstellungen.
- **S6** Zeitplan im Container, versäumte Läufe nachholen (Vorführung 2).
- **S7** Einbindung in die Server-Aufstellung (wartet auf AP-155).
- **S8** Rückspielen im Ernstfall und Ernstfall-Übung (Vorführung 3; wartet auf AP-152, AP-155, Anbieter).
- **S9** Schritte nach einem Rückspielen (gesperrt bis `architect`, Q69, Q87) — Vorschlag: eigenes Paket.

Jetzt baubar: S0 bis S6. Neue Abhängigkeiten zur Entscheidung: Programm `age` zum Verschließen, S3-Bibliothek zum Hochladen. Das Löschregister gehört ganz zu AP-088.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-15; offen: ADR 0062
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage; zweiter Sicherungsort samt AVV; Antwort der Steuerberaterin zum Rhythmus (Q87); Weg für die Alarm-Nachricht.

## Ergebnis

—
