# AP-254 · Sofort-Paket: strengerer Merge-Wächter und ein Test ohne zufälliges Rot

- **Status:** in Arbeit
- **Angelegt:** 2026-12-23 · **Zuletzt geändert:** 2026-12-24
- **Herkunft:** Auftrag Sirat (Audit Dezember, Etappe 1)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Vorführen und Sichern
- **Rang:** 2.95496 — Risiko: Änderungen an Geld, Daten und Anmeldung gelangen ungesehen nach `main`
- **Epic:** —
- **In Arbeit seit:** 2026-12-23 · **Fertig am:** —

## Ziel

> Als Gründer will ich heikle Änderungen vor dem Merge selbst sehen und mich auf ein Rot der Prüfkette verlassen können, damit das Mergen ohne mich sicher bleibt.

**Vorführung:** Der Pull Request dieses Pakets: Er ist selbst Stufe „hoch“, der Wächter lässt ihn liegen und nennt den Grund.

## Einordnung

- **Berührt:** `.claude/rules/git.md`, Merge-Wächter (AP-251)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** der TypeScript-Lader des Servers, andere Tests mit Zeitgrenze, `pnpm demo` ohne Umgebungsdatei

## Abnahmekriterien

- [x] Der Wächter mergt Änderungen der Stufe „hoch“ nie und nennt Bereich und Datei
- [x] Er hält auch bei gelöschten, übersprungenen oder insgesamt weniger Tests und Erwartungen an, bei abgeschalteten Prüfungen im Code und bei geänderten Skripten oder neuen Paketen
- [x] Es gilt immer auch die Liste auf `main`: Ein Zweig kann sie nicht für sich selbst lockern, auch nicht mit einem eigenen Wächter
- [x] Kein Eintrag der Liste zeigt ins Leere (Test)
- [x] Reine Doku und gewöhnliche Änderungen mergt er weiter von selbst
- [x] `pnpm seed` und `pnpm demo` prüfen die Datenbank, bevor sie die Anwendung laden

## Arbeitszyklus

- [x] 1 · Planen — Freigabe durch Sirat am 2026-12-23
- [x] 2 · Testen zuerst — `high-risk.test.mjs`, `pr-merge.test.mjs` und `destructive-scripts-pilot-guard.test.ts` waren rot
- [x] 3 · Bauen — Tests grün, Abbruch nach 0,09 statt 2,6 Sekunden
- [x] 4 · Prüfen — drei Prüfer ohne Vorwissen; zwei Blocker (Testlisten mit `it.each`, eine Anmelde-Datei) behoben
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün; an zehn echten Pull Requests lesend erprobt; `pnpm demo` und `pnpm seed` an einer Wegwerf-Datenbank grün
- [ ] 6 · Vorführen und Sichern

## Braucht von Sirat

- Pull Request ansehen und mergen (Stufe „hoch“)
- Danach den Hauptordner auf `main` bringen, sonst läuft dort weiter der alte Wächter

## Ergebnis

**Ursache des zufälligen Rots:** Der Test startet Vorführung und Testdaten sechsmal als eigenes Programm. Jedes lud erst die ganze Anwendung und prüfte dann die Datenbank. Auf dem ausgelasteten Rechner dauerte das länger als die Grenze von 60 Sekunden. Der Schutz steht jetzt am Anfang.

**Grenze des Wächters:** Er schützt vor Versehen, nicht vor Absicht. Gemessen an den Merges vom 9. bis 22. Dezember wären 50 von 69 liegen geblieben, weil viele Pakete mehrere heikle Bereiche zugleich anfassen; kleinere Pakete senken den Anteil.
