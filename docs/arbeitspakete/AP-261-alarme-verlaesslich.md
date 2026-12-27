# AP-261 · Alarme, denen man glauben kann

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat (Audit Dezember, Welle 1, erste Scheibe von W1-5)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Vorführen und Sichern
- **Rang:** 2.93978 — Risiko: Ein Fehlalarm nach jedem Neustart gewöhnt den Alarm ab, und ein toter Fehlerkanal fällt niemandem auf (ADR 0018)
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-27

## Ziel

> Als Sirat will ich nur dann einen Alarm bekommen, wenn wirklich etwas kaputt ist, und auch dann einen, wenn der Alarmweg selbst ausfällt, damit ich mich auf Grün und Rot verlassen kann.

Die Sicherung meldet nach einem Neustart des Servers nicht mehr „gescheitert“, nur weil die Datenbank noch hochfährt. Eine Fehlermeldung bekommt einen zweiten Versuch, und ein tägliches Lebenszeichen zeigt von außen, dass der Fehlerkanal lebt.

**Vorführung:** Am Produktions-Server nach dem Ausliefern: Neustart des Sicherungs-Dienstes, die Prüfung `sicherung-…` bleibt grün; danach die neue Prüfung für das Lebenszeichen wird innerhalb von zwei Minuten grün.

## Einordnung

- **Berührt:** [STACK] Zeitplan und Lebenszeichen der Sicherung (ADR 0062 D5) · [STACK] Fehler-Meldeweg (ADR 0060 Abschnitt 6, dort war das Lebenszeichen schon vorgeschlagen) · [FEST] Regeln 8 und 10 eingehalten · [OFFEN] nichts beantwortet
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets:** Notfallplan, Ernstfall-Anleitung und `docs/entwicklung.md` (eigene Sitzung); neuer Anbieter; Alarm für Arbeitsspeicher, Rufnummer oder Domain

## Abnahmekriterien

- [x] Zehn Neustarts mit langsamer Datenbank: kein Fehlalarm, nach jedem Neustart „gut“
- [x] Datenbank bleibt dauerhaft weg: Alarm nach wenigen Minuten
- [x] Ein echter Fehlschlag der Sicherung alarmiert weiter; ein Neustart stellt ihn nicht auf „gut“
- [x] Toter Empfänger: Jede Meldung bekommt einen zweiten Versuch; bleibt sie liegen, bleibt das Lebenszeichen aus
- [x] Das Lebenszeichen geht an eine eigene Adresse und stellt nie die Prüfung der Fehlermeldungen um
- [x] Ohne die neue Einstellung kein Lebenszeichen und keine neue Pflicht
- [x] `pnpm check:throwaway` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-testlauf`, `fluvo-compliance` | Testläufe, keine Adressen oder Personendaten in Logs |
| 2 | `code-reviewer` | Fehler, Regeln, Tests |
| 3 | `silent-failure-hunter` | verschluckte Fehler, falsches Grün |
| 4 | `security-reviewer` | geheime Ping-Adressen, Prüfung der Einstellungen |

## Schritte

1. Sicherung: Tests für Neustarts, dann Warten beim Start und „gut“ bei frischer Sicherung.
2. Meldeweg: Tests mit totem Empfänger, dann zweiter Versuch und Lebenszeichen.
3. Einstellung in `set-secret.sh` und in den Namenslisten, Nachträge in ADR 0060 und 0062.
4. Prüfer nacheinander, volle Kette.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag mit Abnahmekriterien, **Sirat hat freigegeben** am 2026-12-23 (Verbesserungsprogramm des Audits)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 8 (Sicherung), 46 (Meldeweg), dazu je Nachbesserung aus den Prüfungen
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `silent-failure-hunter`, `security-reviewer` nacheinander (ohne Vorwissen), Blocker: einer (Name fehlte in einer Liste der Auslieferung), behoben; Nachbesserungen erneut gegengelesen, kein Blocker offen
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-24: 22.126 Tests ohne und 8.552 mit Datenbank
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-27 bestätigt; die Handgriffe nach dem Ausliefern bleiben offen (siehe „Braucht von Sirat“)

## Braucht von Sirat

- Entscheidung vor dem Merge (Stufe „hoch“).
- Nach dem Ausliefern, freiwillig: beim Wächter einen neuen Eintrag für das Lebenszeichen anlegen (Abstand 1 Tag, Nachfrist 6 Stunden), die neue Fassung von `set-secret.sh` auf den Server legen, die Adresse außerhalb der Öffnungszeiten setzen und nachsehen, dass der Eintrag einmal grün wird. Ein Eintrag, der nie einen Ruf bekam, gibt keinen Alarm.

## Ergebnis

**Was sich ändert**

- Nach einem Neustart wartet die Sicherung bis zu 5 Minuten auf Datenbank und Speicher. Ist die letzte Sicherung frisch und der letzte Lauf gelungen, meldet sie danach „gut“.
- Ein gescheiterter Lauf bleibt über Neustarts hinweg rot, bis eine Sicherung gelingt.
- Eine Fehlermeldung bekommt einen zweiten Versuch. Verlorenes steht mit Art und Anzahl im Protokoll und in der stündlichen Zahl der zurückgehaltenen Meldungen.
- Kommt der Ping nicht an, der den Wächter nach einer Meldung wieder scharf stellt, wird er nachgeholt. Bisher blieb der nächste Fehler dann still.
- Mit `FLOVU_ERROR_REPORT_HEARTBEAT_URL` geht täglich ein Lebenszeichen an einen eigenen Eintrag. Es bleibt aus, solange der Meldeweg nicht heil ist.
- Kam eine Meldung still an, weil der Wächter noch auf „gestört“ stand, zählt sie in der stündlichen Zahl mit.
- Der Versand erkennt, wenn der Wächter mit „OK“ antwortet, den Ruf aber nicht zählt (gelöschter Eintrag, zu viele Rufe). Am echten Dienst mit einer erfundenen Adresse nachgesehen.

**Bekannte Grenzen** stehen in den Nachträgen zu ADR 0060 und ADR 0062.

**Offene Reste**

- `.env.example` und `deploy/server/secrets.example/app.env` nennen die neue Einstellung noch nicht (Agenten dürfen diese Dateien nicht öffnen); `docs/entwicklung.md`, der Notfallplan und die Live-Tag-Anleitung auch nicht (eigene Sitzung).
- Sicherung, Löschregister und Plattenwarnung werten eine 200-Antwort des Wächters für einen gelöschten Eintrag weiter als angekommen (`apps/backup/src/heartbeat.ts`, `deploy/server/host/disk-watch.sh`).
- Das Hochladen der Sicherung hat keine Zeitgrenze.
- Die Reset-Adresse wird beim Start nicht darauf geprüft, ob sie zum Eintrag der Melde-Adresse gehört.
- Nicht geprüft: echter Neustart eines Servers mit Docker, echter Eintrag für das Lebenszeichen. `pnpm test:coverage` über das ganze Repo lief nicht (braucht eine Umgebungsdatei); für die geänderten Dateien gemessen: 97,6 % der Zeilen.
