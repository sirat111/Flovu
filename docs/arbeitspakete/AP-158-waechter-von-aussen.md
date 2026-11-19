# AP-158 · Wächter von außen und Notfallplan

- **Status:** blockiert
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-11-19
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-18 (Plattenwarnung, Probe-Meldung)
- **Phase:** —
- **Rang:** 2.9397 — Risiko: ein Ausfall im Abendgeschäft fällt sonst zuerst dem Restaurant auf
- **Epic:** AP-151
- **In Arbeit seit:** 2026-11-18 · **Fertig am:** —

## Ziel

> Als Betreiber will ich binnen Minuten erfahren, wenn fluvo nicht erreichbar ist, und wissen, was dann zu tun ist, damit das Restaurant nicht auf mich warten muss.

Ein Dienst außerhalb des Servers ruft regelmäßig `/api/health` auf und benachrichtigt Sirat. Dazu ein kurzer Notfallplan: was Sirat prüft, was das Restaurant tut (Papier, ADR 0013), wann zurückgerollt wird.

## Einordnung

- **Berührt:** [ADR 0013](../decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md) · [OFFEN] Q52 · Überwachungsdienst ist ein neuer Unterauftragsverarbeiter (nur Erreichbarkeit, keine Personendaten)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Bau des Meldewegs für Fehler ([AP-089](AP-089-fehler-sichtbarkeit.md)); der Wächter stellt dessen Nachrichten zu (ADR 0060)
- **Mitzunehmen aus AP-089 und AP-154:** Zustellung echter Meldungen und Vorführung auf dem Testserver; fester Rechnername des Wächters in der Prüfung der Adresse; Warnzeile, wenn im Internet-Betrieb nur „Protokoll“ eingestellt ist; Warnzeilen `proxy.rejected_socket` und `proxy.unreadable_sender` auf die Meldeliste
- **Mitzunehmen aus AP-157:** Lebenszeichen „lebt“/„gescheitert“ der Sicherung an den Wächter anschließen (gebaut, am Ersatz geprüft)

## Abnahmekriterien

- [x] Ein absichtlich gestoppter Testserver führt zu einer Nachricht an Sirat; Dauer bis zur Nachricht gemessen — laut Sirat 2026-11-18: App angehalten, updown.io meldet nach etwa 2 Minuten
- [x] Ablaufendes Zertifikat und voller Datenträger werden vor dem Ausfall gemeldet — Zertifikat: Warnung bei updown.io eingeschaltet (nicht auslösbar, nicht geprüft); Datenträger: Plattenwarnung stündlich, auf dem Testserver mit abgesenkter Schwelle ausgelöst (Sirat 2026-11-18)
- [x] Eine Probe-Meldung der App kommt beim Wächter an (Zustellung aus AP-089) — Testserver 2026-11-18: zwei Proben nacheinander, beide als Nachricht angekommen, Wächter jeweils wieder scharf (Sirat)
- [x] Der Notfallplan steht auf einer Seite in Alltagssprache und ist einmal durchgespielt — Sirat 2026-11-18 auf dem Testserver: Fall A (App angehalten) und Fall B (Sicherung gescheitert) nach Plan behoben; Fund: Platzhalter unklar → Befehle jetzt fertig zum Kopieren
- [x] Der Dienst steht als Frage in `docs/open-questions.md` und auf der Liste für den Anwalt — Q90
- [x] Meldungen von Sicherung und Lebenszeichen enthalten nur Status und Zeit; Fehlernachrichten tragen nur technische Kennungen ohne Restaurant- oder Personenbezug (ADR 0060), nie Texte oder Programmausgaben; der Notfallplan deckt auch Datenpanne und Einbruch: Restaurant informieren, Zugänge widerrufen, Stand vor dem Einbruch (ADR 0059)
- [ ] Gewählter Dienst: nimmt Text mit einer Meldung an und leitet ihn weiter; je Signal eine eigene Melde-Adresse; Sitz und Verarbeitung des Dienstes in der EU; Push-Zustellung aufs Handy über Apple (APNs) bzw. Google (FCM) zulässig, Inhalt nur nach ADR 0060 (Sirat 2026-11-17); Aufbewahrungsfrist bekannt; AVV-Frage geklärt (Q90)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, `planner` | Notfallplan, Plan für den Code-Teil |
| 2 | `tdd-guide` | Tests zuerst (Meldeweg, Host-Skript nach dem Muster von `tools/deploy-check`) |
| 3 | `code-reviewer`, `security-reviewer`, `silent-failure-hunter`, `compliance-guard` | Prüfen — Melde-Adressen sind Geheimnisse |

## Schritte

Plan `planner` 2026-11-18. Alles in `apps/api`, `packages/schemas`, `deploy/`, `tools/`; keine neue Abhängigkeit, kein neuer Dienst.

1. **Probe-Meldung:** Befehl im laufenden App-Container (`docker compose exec app …`) schickt über den echten Versandweg eine erkennbare Test-Meldung (`message: 'probe'`) und sagt „angenommen“ oder „nicht angenommen“; Adresse nie in der Ausgabe.
2. **Plattenwarnung:** Host-Skript mit systemd-Timer (stündlich, als `flovu`), eingerichtet über `setup-host.sh`; meldet Füllstand aller echten Dateisysteme in Prozent an eine eigene Prüfung `platte-…`, über 85 % (einstellbar) an `/fail`; Ping-Adresse in `/srv/flovu/secrets/disk-watch.env`.
3. **Wieder scharf:** nach jeder angenommenen Fehlermeldung schickt die App gleich einen Erfolgs-Ping an dieselbe Prüfung, damit der nächste Fehler wieder meldet (Sirat 2026-11-18: App macht es selbst).
4. **Warnzeile und fester Rechnername:** Warnzeile beim Start, wenn im Internet-Betrieb nur „Protokoll“ eingestellt ist; Melde-Adresse nur zum Rechnernamen von Healthchecks.io.
5. **Türsteher-Warnungen melden:** `proxy.rejected_socket` und `proxy.unreadable_sender` gehen gedrosselt auch an den Wächter, ohne Absender-Adresse.

**Vorführung:** Probe-Meldung kommt aufs Handy; Plattenwarnung mit kurz abgesenkter Schwelle löst aus und erholt sich; zwei Fehlermeldungen nacheinander kommen beide an.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-18 (alle fünf Schritte; je Schritt Pull Request, Mergen bei Sirat)
- [x] 2 · Testen zuerst — je Schritt zuerst rot: Probe (Einstieg fehlte, `probe` nicht im Schema), Platte (Skript fehlte; jede Schutzmaßnahme gezielt verfälscht → rot), Feinschliff (Reset, Rechnernamen, Startwarnungen, Türsteher)
- [x] 3 · Bauen — alle Schritte grün, keine Hook-Blockade
- [x] 4 · Prüfen — je Schritt code-reviewer, security-reviewer, silent-failure-hunter (Probe zusätzlich type-design-analyzer), ohne Vorwissen; Blocker: keine; Befunde eingearbeitet und nachgeprüft
- [x] 5 · Verifizieren — `pnpm check:throwaway` je Schritt grün, `pnpm check:deploy` grün (Platte), `pnpm audit --prod` ohne Funde; Abweichung: `pnpm test:coverage` findet im Arbeitsordner keine Tests (Werkzeug), Meldeweg gezielt gemessen. PRs #211 (gemergt), #212, #214
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-18 (Testserver, Fassung `4ff4170`: Probe zweimal, Plattenwarnung aus- und zurückgelöst, keine Startwarnungen); PRs #211, #212, #214, #215 gemergt

## Braucht von Sirat

- Erledigt 2026-11-17 — Dienste gewählt: **Healthchecks.io** (Lettland, Server in Deutschland) für Lebenszeichen der Sicherung, Plattenfüllstand und Fehlernachrichten aus AP-089 (Text im POST-Body, je Signal eine eigene Melde-Adresse); **updown.io** (Frankreich, DPA vorhanden) für `/api/health` und Zertifikatsablauf. Verworfen: eigener Uptime Kuma (zweiter Server, Pflegeaufwand). Festgehalten in [ADR 0059](../decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md), Nachtrag 2026-11-17.
- Erledigt 2026-11-18: Konten bei beiden, Prüfungen `sicherung-test` und `fehler-test` (Healthchecks.io) und `/api/health` (updown.io, jede Minute). Offen: Eintrag in die Liste für Anwalt und Verarbeitungsverzeichnis (Q90).
- AVV mit Healthchecks.io offen (kein DPA veröffentlicht). Sirat 2026-11-17: für den Testserver vorerst ohne AVV, weil dort nur Testdaten liegen und Wächter-Nachrichten nur Status und technische Kennungen tragen. **Vor [AP-159](AP-159-produktions-start.md) zwingend:** AVV mit Healthchecks.io oder Bestätigung des Anwalts, dass ohne Personendaten keiner nötig ist.
- Erledigt 2026-11-17 („Push erlauben“): Handy-Push über Apple bzw. Google ist zulässig, weil Wächter-Nachrichten nach ADR 0060 nur Status, Zeit und technische Kennungen ohne Restaurant- oder Personenbezug tragen; das Kriterium ist angepasst.

## Ergebnis

**Testserver (2026-11-18):** Ping-Adressen per Zwischenablage gesetzt (`FLOVU_BACKUP_HEARTBEAT_URL`, `…_FAIL_URL`, `FLOVU_ERROR_REPORT_MODE=watcher`, `FLOVU_ERROR_REPORT_URL` auf `/fail`). Absichtlich gescheiterte Sicherung (falsches Probe-Passwort für einen Lauf) → Nachricht nach wenigen Sekunden; angehaltene App → updown.io nach etwa 2 Minuten (beides laut Sirat).

**Fund:** Healthchecks.io meldet nur den Wechsel auf „gestört“. Nach der ersten Fehlermeldung der App kommen weitere still an, bis jemand die Prüfung mit einem Ping ohne `/fail` wieder scharf stellt — Lösung im Plan dieses Pakets, bis dahin Schritt im Notfallplan.

**Code (2026-11-18):** Probe-Meldung (#211), Plattenwarnung (#212), Wieder-scharf-Stellen, fester Wächter-Rechner, Startwarnungen und Türsteher-Warnungen (#214). Notfallplan: [betrieb-notfallplan.md](../betrieb-notfallplan.md), gegengelesen von `compliance-guard` (ein Blocker behoben: Rückspielen nie über eine Agenten-Sitzung).

**Folge-Punkt:** Die Wächter-Nachricht (`WatcherMessageSchema`) lässt unmögliche Kombinationen zu (z. B. Probe mit Fehlerart); besser eine Unterscheidung je `message`. Bestand schon vor diesem Paket, berührt ADR 0060 — eigenes Paket.

**Offen bis „fertig“:** AVV mit Healthchecks.io oder Bestätigung des Anwalts (Q90, vor AP-159).

**Blockiert seit 2026-11-19:** Code, Vorführung und Notfallplan sind fertig; es fehlt nur der AVV mit Healthchecks.io oder die Bestätigung des Anwalts, dass keiner nötig ist (Q90).
