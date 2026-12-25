# AP-286 · Sicherung meldet ehrlich, Updates geprüft

- **Status:** in Arbeit
- **Angelegt:** 2026-12-25 · **Zuletzt geändert:** 2026-12-25
- **Herkunft:** Vorschlag Jarvis (offener Rest aus AP-261, dazu zwei Vorschläge von Dependabot)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.939785 — Risiko: Eine Meldung, die beim Wächter niemand zählt, gilt als angekommen, und der Ausfall der Sicherung bliebe still
- **Epic:** —
- **In Arbeit seit:** 2026-12-25 · **Fertig am:** —

## Ziel

> Als Betreiber will ich, dass ein Lebenszeichen nur zählt, wenn es wirklich angekommen ist, und dass neue Fassungen von Türsteher und Datenbank geprüft vor mir liegen, damit ich Grün glauben und mit einem Ja oder Nein entscheiden kann.

Der Wächter von außen antwortet auch auf eine Meldung an einen gelöschten Eintrag mit „alles gut“ (Status 200). Sicherung, Löschregister und Plattenwarnung lesen künftig die Antwort und halten es im Protokoll fest, wenn die Meldung nicht gezählt wurde. Dazu kam beim Prüfen derselbe Fehler an anderer Stelle: Der Befehl für den Wechsel vom Wegwerf- zum echten Zertifikat konnte Erfolg melden, bevor das echte da war.

**Vorführung:** Test mit erfundener Adresse: Antwortet der Wächter „OK (not found)“, steht im Protokoll der Sicherung `heartbeat_failed` mit dem Eintrag und dem Grund `not_counted`, und die Sicherung selbst gelingt trotzdem.

## Einordnung

- **Berührt:** [STACK] Lebenszeichen der Sicherung (ADR 0062 D5, Nachtrag vorgeschlagen) · [STACK] Türsteher und Datenbank (ADR 0017, ADR 0061), nur geprüft, nicht geändert · [OFFEN] nichts
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets:** die beiden Updates selbst einspielen; der Versand im Server (AP-261); eine Wiederholung gescheiterter Lebenszeichen; der Notfallplan

## Abnahmekriterien

- [x] Sicherung und Löschregister: Nur ein 2xx mit genau „OK“ zählt; gelöschter Eintrag, zu viele Rufe, leere Antwort, Fehler, Umleitung und keine Verbindung stehen als `heartbeat_failed` im Protokoll, ohne Adresse und ohne den Text der Antwort
- [x] Eine nicht gezählte Meldung bricht die Sicherung nie ab und ändert ihr Ergebnis nicht
- [x] Plattenwarnung: dieselbe Regel; das Skript endet mit Fehler und nennt den Grund ohne Adresse
- [x] Keine weitere Stelle in `deploy/` oder `.github/`, die Lebenszeichen sendet und die Antwort nicht prüft
- [x] `temporary-certificate.sh remove` meldet Erfolg erst, wenn unter dem Restaurant-Namen ein Zertifikat der Zertifikatsstelle gezeigt wird; ein dauerhaftes Ersatz-Zertifikat endet nach der Obergrenze mit derselben Meldung wie bisher, ohne zweiten Neustart
- [x] `pnpm check:deploy` grün (13 Schritte), und mit dem alten Skript rot am neuen Schritt „Ersatz-Zertifikat“
- [x] Flovu#407 (Türsteher) und Flovu#406 (Datenbank): je eine Empfehlung mit Grund und Rückweg
- [x] `pnpm check:throwaway` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skill `fluvo-testlauf` | Testläufe auf dem geteilten Rechner |
| 2 | Jarvis | Tests, Bau, Probe mit der Datenbank |
| 3 | `code-reviewer`, `silent-failure-hunter`, `security-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Tests für die Antworten des Wächters, dann `apps/backup/src/heartbeat.ts` und `deploy/server/host/disk-watch.sh`.
2. Hinweise des Herstellers zu Traefik 3.8 gegen die Einstellungen in `deploy/` lesen.
3. PostGIS 3.6 an einer Wegwerf-Datenbank mit erfundenen Daten proben: Wechsel, Rückweg, Sicherung samt Probe.
4. Ursache der zufällig roten Auslieferungs-Prüfung messen, dann Tests und `deploy/server/temporary-certificate.sh`.
5. Prüfer, volle Kette.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag mit Abnahmekriterien, **Sirat hat freigegeben** am 2026-12-23 (Verbesserungsprogramm)
- [x] 2 · Testen zuerst — 26 Fälle rot, weil „OK (not found)“ und eine leere Antwort als angekommen galten; für das Zertifikat 2 Fälle rot, weil ein Ersatz-Zertifikat als echtes durchging
- [x] 3 · Bauen — die betroffenen Dateien grün; Plattenwarnung zusätzlich mit echtem `curl` in einem Wegwerf-Container geprüft
- [x] 4 · Prüfen — `code-reviewer`, `silent-failure-hunter`, `security-reviewer` ohne Vorwissen, keine Blocker; behoben: Protokoll nennt den Eintrag, abgerissene Antwort getestet, Obergrenze für Wiederholungen, Anleitung für das neue Skript. Zertifikats-Änderung eigens geprüft (`code-reviewer`, `security-reviewer`), keine Blocker; ergänzt: `check:deploy` verlangt die Liste vertrauter Stellen im Image des Türstehers
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-25 (23.520 Tests ohne, 8.602 mit Datenbank), `pnpm check:deploy` grün. Nicht gelaufen: voller Ende-zu-Ende-Lauf, `check:restore`, `check:image`. Ungeprüft: echter Wächter, echter Server, echte Zertifikatsstelle
- [ ] 6 · Vorführen und Sichern — …

## Braucht von Sirat

- **Flovu#407 (Türsteher):** ablehnen? Empfehlung unten: nicht nehmen.
- **Flovu#406 (Datenbank):** offen lassen, bis ein eigenes Paket den Umstieg vorbereitet? Empfehlung unten: warten.
- **ADR 0062, Nachtrag 2026-12-25:** Ja zur Regel „nur ein echtes OK zählt“.
- **Vor dem Mergen:** Ja zur Änderung an `temporary-certificate.sh`; das Skript gehört zur Auslieferung und wird nur im Ernstfall gebraucht.
- **Nach dem Ausliefern:** `disk-watch.sh` neu auf den Server legen, der Deploy tut das nicht. Befehle in `docs/entwicklung.md`, „Ausliefern und zurückrollen“, Schritt 3. Erst mit gleicher Prüfsumme heißt „Platte in Ordnung …“, dass die Meldung gezählt wurde; die alte Fassung zeigt dieselbe Zeile.

## Ergebnis

**Lebenszeichen.** Sicherung, Löschregister und Plattenwarnung lesen die Antwort des Wächters; es zählt nur ein echtes „OK“ (`apps/backup/src/watcher-answer.ts`, `deploy/server/host/disk-watch.sh`, [ADR 0062](../decisions/0062-sicherung-zugang-ort-zeitplan.md) D5). In `deploy/` und `.github/` sendet sonst nichts Lebenszeichen.

**Wechsel zum echten Zertifikat.** Gleich nach dem Start nimmt der Türsteher manchmal für etwa 0,2 Sekunden Anfragen mit einem Ersatz-Zertifikat an und reicht sie schon ans Programm durch. `temporary-certificate.sh remove` sah nur die Antwort und konnte deshalb zu früh „Fertig“ melden. Jetzt prüft dieselbe Abfrage auch das Zertifikat: Aussteller aus der Vertrauensliste im Image des Türstehers, richtiger Name. Das erklärt die zufällig roten Läufe von `check:deploy`; die Probe stellt den Fall jetzt dauerhaft nach.

- **Andere Skripte:** `deploy.sh`, `rollback.sh` und `recreate-proxy.sh` prüfen das Zertifikat bewusst nicht. Eine Antwort kommt auch in diesen 0,2 Sekunden vom echten Programm, die Aussage „antwortet“ stimmt also; ein Schaden entsteht aus dem Startfenster nicht. Unabhängig davon sagen sie nichts über das Zertifikat: Ist es abgelaufen oder liegt nach einem Ernstfall noch das Wegwerf-Zertifikat, melden sie trotzdem „Fertig“ (Rest unten).
- **Erneuern im Betrieb:** kein Aussetzer in 8 geprobten Erneuerungen; das alte Zertifikat gilt, bis das neue da ist.

### Türsteher: Traefik 3.7.23 → 3.8.2 (Flovu#407) — **nicht nehmen**

- **Grund:** 3.8.2 ist älter als die eingetragene 3.7.23. Ihr fehlen drei Sicherheitskorrekturen, die 3.7.23 schon hat; sie kamen für die neue Reihe erst mit 3.8.3. Wir nutzen die betroffenen Funktionen nicht, aber ein Schritt zurück bringt nichts.
- **Stattdessen:** auf den nächsten Vorschlag ab 3.8.3 warten und den nehmen. Er kommt von selbst.
- **Unsere Einstellungen** passen ohne Änderung: Zertifikate, Weiterleitung, Grenzen, Kopfzeilen, Namensprüfung.
- **Gemessen** mit 3.7.23, 3.8.2 und 3.8.3: Die Live-Meldung kommt 90 Sekunden lang ohne Verzögerung durch (9 von 9 Ereignissen, höchstens 1 ms). Je 25 Starts mit 3.7.23 und 3.8.2 an der nachgebauten Zertifikatsstelle: Sobald ein echtes Zertifikat da war, gab es in keiner Fassung einen Aussetzer; das Ersatz-Zertifikat kurz nach dem Start zeigte 3.7.23 in 4, 3.8.2 in 11 Starts.
- **Nach dem Ausliefern ansehen:** Zertifikat beider Namen, Live-Meldung einige Minuten offen, Drucker und Tablet, Wochen später die Erneuerung des Zertifikats.
- **Rückweg:** altes Image in `compose.yml` eintragen, `recreate-proxy.sh`. Die gespeicherten Zertifikate passen für beide.

### Datenbank: PostGIS 3.5 → 3.6 (Flovu#406) — **warten**, eigenes Paket im Wartungsfenster

- **Warum rot:** Der Vorschlag ändert zwei von fünf Stellen; das ist bekannt und Absicht. Der zweite rote Lauf scheiterte nicht an der Datenbank, sondern am zu frühen „Fertig“ beim Zertifikat; dieses Paket behebt es.
- **Was sich wirklich ändert:** nicht nur die Karten-Erweiterung, sondern das Betriebssystem darunter. Der Bau des Sicherungs-Images scheitert, bis die Fassung von `age` angepasst ist (geprobt: `1.2.1-1+b5`; mit der alten Fassung Verschlossenes geht damit auf).
- **Größtes Risiko:** Der Deploy stellt die Datenbank beim Schritt „Sichern“ um, also **bevor** gesichert ist, und der Rückroll stellt sie nicht zurück. Deshalb vorher von Hand sichern oder `deploy.sh` ändern.
- **Danach nötig, als Datenbank-Verwalter:** `ALTER EXTENSION postgis UPDATE`, `REINDEX DATABASE`, `ALTER DATABASE … REFRESH COLLATION VERSION`. Der Umbau-Läufer darf das nicht. Rechte bleiben gleich.
- **Geprobt mit erfundenen Daten:** Wechsel, alle 168 Indizes heil, Sicherung und Rückspielen in jede Richtung, 108 Datenbank-Tests grün.
- **Rückweg:** altes Image auf denselben Daten startet und arbeitet, danach erneut `REINDEX`. Das geht so leicht, weil keine Tabelle die Karten-Erweiterung benutzt.

### Offene Reste

- Folge-Paket „Datenbank-Image erneuern“: fünf Stellen, `age`, Sicherung vor dem Wechsel, Schritte danach.
- Ein gelöschter Eintrag beim Wächter fällt nur im Protokoll auf; beim Register steht dann jede Minute eine Zeile. Ein regelmäßiger Blick darauf gehört in den Notfallplan. Dort, Fall B, gilt „wieder grün“ außerdem nur, wenn nach `run_succeeded` kein `heartbeat_failed` steht.
- `deploy.sh` sagt „Sicherung fertig.“, auch wenn der Wächter die Meldung nicht gezählt hat. Eine Warnzeile dort wäre klein und nützlich.
- Folge-Paket, klein: `deploy.sh` warnt am Ende, wenn noch das Wegwerf-Zertifikat liegt oder das gezeigte Zertifikat nicht vertrauenswürdig ist. Nur warnen, nicht zurückrollen, denn beim ersten Start im Ernstfall ist das Wegwerf-Zertifikat richtig.
- Ein gescheitertes Lebenszeichen der Sicherung wird nicht wiederholt.
- Im Server gilt eine leere Antwort des Wächters weiter als gezählt (AP-261, dort Absicht).
