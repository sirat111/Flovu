# AP-281 · App startet schneller

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-25 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Vorschlag Jarvis (Audit Dezember 2026)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.954196 — Nutzen: das Tablet ist nach Einrichten und Update schneller bereit, und eine Grenze hält das fest
- **Epic:** —
- **In Arbeit seit:** 2026-12-25 · **Fertig am:** 2026-12-27

## Ziel

> Als Annahme-Kraft will ich, dass die App auf dem Tablet beim ersten Start und nach jedem Update schnell bereit ist, damit ich bei schwachem WLAN nicht warte, während das Telefon klingelt.

Der Server liefert die App heute unverdichtet aus, und jede Seite steckt in einer einzigen großen Datei.

**Vorführung:** Sirat öffnet die App mit langsamem WLAN (im Browser gedrosselt) vorher und nachher. Danach fehlt eine Teil-Datei wie nach einer Auslieferung: Die App sagt es und lädt sich selbst neu; eine offene Eingabe bleibt stehen.

## Einordnung

- **Berührt:** [STACK] ADR 0035 (Auslieferung der App) — Nachtrag; ADR 0013 und 0076 bleiben unverändert gültig; kein [FEST]
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Betreiber-App, neue Hauptversion von Vite, Umbau von `app.ts`, Cache-Vorgabe `no-store`

## Festgelegt

1. **Verdichtet wird beim Bau**, nicht im Türsteher und nicht im Lauf: Neben jeder JS-, CSS- und HTML-Datei liegen eine `.br`- und eine `.gz`-Fassung, und der vorhandene statische Weg liefert sie aus. So kann eine Antwort der API oder die Live-Leitung gar nicht verdichtet oder gepuffert werden, und `deploy/` bleibt unberührt.
2. **Eine fehlende Datei unter `/assets/` ist 404**, nie die Startseite als Ersatz. Sonst könnte ein Tablet mitten in einer Auslieferung HTML als Programmteil abspeichern.
3. **„Neue Bestellung“ und „Ändern“ in einem eigenen Teil**, der nach dem ersten Zeichnen im Hintergrund lädt und im Vorab-Paket bleibt. Ist er da, öffnen beide Seiten im selben Zug wie bisher, auch ohne Verbindung.
4. **Fehlt ein Teil,** sagt es die Seite, nennt den Weg auf Papier, bietet „Erneut versuchen“ an und fragt sofort nach einer neuen Fassung. Ist eine da und nichts offen, übernimmt die App sie ohne die übliche Ruhefrist. Offene Eingaben halten das Neuladen weiter auf.
5. **Größengrenze** im Bau-Test der App (`pnpm test`, also in jeder Prüfkette), gemessen mit gzip: 275 kB für die Startdatei.
6. **Der Inhaber-Bereich bleibt im Vorab-Paket.** Verdichtet kostet er dort rund 100 kB im Hintergrund. Ohne ihn lüde er bei jedem Öffnen neu, weil der Server jede Datei als „nicht merken“ ausliefert (`no-store`), und ohne Verbindung gar nicht.

## Abnahmekriterien

- [x] JS, CSS und HTML kommen verdichtet an; Schriften, API-Antworten und Live-Leitung nie — geprüft: `static-compression.test.ts`, `live-stream-routes.db.test.ts`; Gegenprobe mit eingebautem Verdichter war rot
- [x] Startdatei unter 300 kB verdichtet; eine Prüfung wird rot, wenn sie darüber wächst — geprüft: 265 kB, Grenze 275 kB
- [x] „Neue Bestellung“ und „Ändern“ gehen ohne spürbare Wartezeit auf, auch bei Ausfall des Servers — geprüft im Browser: schon vor der Anmeldung geladen, öffnet ohne Netz
- [x] Fehlt eine Teil-Datei nach einer Auslieferung: Meldung oder sauberes Neuladen, nie eine weiße Seite, nie verlorenes Getipptes — geprüft: `e2e/teil-datei-fehlt.spec.ts`
- [x] App-Update unverändert — geprüft: `e2e/app-fassung.spec.ts` grün
- [x] Vorher-Nachher-Werte mit demselben Verfahren gemessen — siehe unten
- [x] `pnpm check:throwaway` grün; Prüfer ohne Vorwissen ohne Blocker — geprüft

## Messung

Eigenes Messgerüst gegen den gebauten Stand: Chromium, Prozessor 6-fach gebremst, 150 ms Laufzeit, je 7 Läufe, alter und neuer Stand im Wechsel, Median. „Bereit“ heißt: Der erste bedienbare Bildschirm steht.

| Fall | Vorher | Nachher |
|---|---|---|
| Einrichten, 1,6 Mbit/s | 7,19 s | 2,39 s |
| Angemeldet, 1,6 Mbit/s | 7,22 s | 2,43 s |
| Einrichten, 10 Mbit/s | 2,16 s | 1,38 s |
| Angemeldet, 10 Mbit/s | 2,19 s | 1,42 s |
| Übertragen, bis bereit | 1.237 kB | 335 kB |
| Übertragen samt Vorab-Paket | 2.966 kB | 795 kB |
| Startdatei, roh / gzip | 1.091 / 320 kB | 913 / 265 kB |

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, Skills `fluvo-offline-pwa`, `fluvo-testlauf` | Messung, Tests, Umbau |
| 2 | `code-reviewer`, `react-reviewer` | Umbau der App, ohne Vorwissen |
| 3 | `security-reviewer`, `silent-failure-hunter` | Verdichtung und Nachladen, ohne Vorwissen |
| 4 | `a11y-architect` | Meldung „Teil fehlt“ und Zwischenstände |

## Schritte

1. Auslieferung: Tests rot, dann Verdichtung beim Bau und `preCompressed` am statischen Weg, dazu 404 unter `/assets/`.
2. Nachladen: Lader mit eigenem Zustand, Fehleransicht, Übernahme einer neuen Fassung ohne Ruhefrist.
3. Größengrenze im Bau-Test.
4. Nachmessen, prüfen lassen, Browser-Tests, volle Kette.

## Arbeitszyklus

- [x] 1 · Planen — Freigabe des Programms durch Sirat am 2026-12-23
- [x] 2 · Testen zuerst — Auslieferung, Nachladen, Übernahme einer neuen Fassung und Größengrenze zuerst rot
- [x] 3 · Bauen — gezielte Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — fünf Prüfer ohne Vorwissen. Blocker gefunden und behoben: Die Image-Prüfung wies die verdichteten Dateien ab; im Inhaber-Bereich lief die Fehleransicht ohne Service Worker in eine Schleife
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-25: 23.317 Unit- und Oberflächen-Tests, 8.602 DB-Tests, 841 s; `pnpm audit --prod`, `check:proxy`, `check:server` grün; Images app und ops gebaut und geprüft; betroffene Browser-Tests grün. Abweichung: Abdeckung nicht gemessen
- [x] 6 · Vorführen und Sichern — von Sirat am 2026-12-27 ohne Vorführung abgeschlossen; nicht geprüft: echtes Tablet

## Braucht von Sirat

- Merge ansehen und freigeben (Stufe „hoch“: Auslieferung und Prüfregeln)

## Ergebnis

- **Auslieferung:** `apps/web-staff/vite.config.ts` legt neben jede Textdatei eine Brotli- und eine Gzip-Fassung, `apps/api/src/app.ts` liefert sie aus und antwortet unter `/assets/` mit 404 statt der Startseite. Nachtrag in [ADR 0035](../decisions/0035-betriebsschale-auslieferung-https-csp-logger.md) (vorgeschlagen).
- **Nachladen:** `apps/web-staff/src/late/`. Fehlt ein Teil, sagt es die Seite und holt eine neue Fassung ohne Ruhefrist, nie über Offenes hinweg.
- **Größengrenze:** `apps/web-staff/test/start-budget.ts`, geprüft am Bau. Nicht unter `tools/`, weil ein App-Test nichts außerhalb der App einbinden darf.
- **Update nebenbei gehärtet:** Mehrfach gescheiterte Installationen einer neuen Fassung zeigen jetzt „klemmt“, statt still zu bleiben.

**Reste**

- Inhaber-Bereich aus dem Vorab-Paket nehmen: lohnt erst, wenn der Server Dateien mit Prüfsumme im Namen dauerhaft merken lässt (ändert `no-store` in ADR 0035).
- Betreiber-App ebenso verdichten.
- Lädt sich die App wegen eines fehlenden Teils selbst neu, erklärt es danach kein Satz.
- `App.owner-area.test.tsx` („führt nach abgelaufener Sitzung beim Speichern …“) war einmal rot, danach in über zehn Läufen grün. Ursache offen.
- Ungeprüft: echtes Tablet und Vorleser (TalkBack).
