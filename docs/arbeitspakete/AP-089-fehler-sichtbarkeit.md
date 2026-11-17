# AP-089 · Fehler im Betrieb sichtbar machen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-16
- **Herkunft:** Vorschlag Jarvis (Audit 2026-11-02, Q52)
- **Roadmap-Schritt:** 3 (vor dem Pilot, erster Schritt)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-15
- **Phase:** — (abgeschlossen)
- **Rang:** 3.51 — Risiko: Fehler in Server und Tablet-App bleiben im Betrieb unbemerkt; Voraussetzung für den Start beim Piloten (AP-159)
- **Epic:** —
- **In Arbeit seit:** 2026-11-16 · **Fertig am:** 2026-11-16

## Ziel

> Als Betreiber will ich erfahren, wenn beim Piloten etwas schiefgeht, damit ich es vor dem Restaurant weiß.

Server und Tablet-App melden Fehler über einen eigenen, einfachen Weg statt über Sentry (Sirat 2026-11-15, [ADR 0060](../decisions/0060-fehler-meldeweg-ohne-sentry.md)). Hinaus geht nur eine feste Liste personenfreier Felder; die Nachricht an Sirat läuft über den Wächter aus ADR 0059. Der Meldepunkt ist eine austauschbare Anschlussstelle, an die später ein Dienst wie Sentry angesteckt werden kann.

**Vorführung:** Sirat löst auf dem Testserver absichtlich einen Serverfehler und einen Fehler in der Tablet-App aus und bekommt je eine Nachricht ohne Personendaten. Vorab auf dem eigenen Rechner: `pnpm demo:meldeweg:throwaway` (Wegwerf-Datenbank, Wächter als lokaler Empfänger).

## Einordnung

- **Berührt:** Regel 8 (keine Personendaten in Logs und Meldungen) · Regel 10 (Anschlussstelle) · [STACK] Briefing §4 Monitoring — Abweichung entschieden in ADR 0060 · [OFFEN] Q52 und Q76 (Sentry-Teil beantwortet), Q10 (Aufbewahrung), Q90 (kein neuer Dienstleister) · ADR 0059 Frage 9 (Wächter) und Frage 11 (Agenten ohne Zugang zur Produktion)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Drossel der Lesewege der Übersicht (gehört zu den Bremsen in [AP-154](AP-154-hinter-dem-tuersteher.md)) · Drossel über mehrere Instanzen (ADR 0036) · Einrichtung des Wächter-Dienstes ([AP-158](AP-158-waechter-von-aussen.md))

## Abnahmekriterien

- [x] Sirats Entscheidung steht und ist als ADR festgehalten (eigener Weg, ADR 0060)
- [x] Ein unerwarteter Serverfehler erreicht den Meldeweg nur mit den Feldern der festen Liste, ohne Personendaten; ein Test belegt das mit einem Kontrollwert — geprüft (Kontrollwert in Meldung, Stack, Feldern, Query und Body)
- [x] Der 500er-Weg des Fehler-Handlers ist getestet — geprüft; 4xx wird nie gemeldet
- [x] Die Tablet-App meldet Schema-Brüche und unerwartete Fehler personenfrei an den Endpunkt des Servers; der Endpunkt verlangt ein angemeldetes Gerät, prüft die Eingabe streng, ist gedrosselt und nimmt keinen Freitext an (Q76) — geprüft in Tests; am echten Tablet nicht geprüft
- [x] Gleiche Fehler werden gebündelt: eine Fehlerserie erzeugt keine Nachrichtenflut — geprüft mit Fake-Empfänger; Startwerte am Testserver nicht geprüft
- [x] Fällt der Meldeweg selbst aus, läuft der eigentliche Vorgang weiter, und der Fehler steht im Protokoll — geprüft
- [x] Eine Nachricht enthält nur technische Kennungen ohne Restaurant- oder Personenbezug und eine Meldungs-Kennung; Tenant-, Bestell-, Ereignis- und Geräte-ID stehen nur im Protokoll auf dem Server und sind über die Meldungs-Kennung zu finden (Sirat 2026-11-15, ADR 0060 Abschnitt 8, Weg b) — geprüft mit Kontroll-IDs; Zustellung an einen echten Wächter nicht geprüft (Dienst noch nicht gewählt, AP-158)
- [x] Vom Gerät gehen nur Werte aus festen Listen hinaus (Fehlertyp, Fassung), nie freie Zeichenketten; die Obergrenzen für Meldungen von Server und Geräten sind getrennt; nach einem unbehandelten Fehler endet der Prozess weiterhin (ADR 0060 Abschnitte 2 bis 5) — geprüft
- [x] Zwei-Tenant-Test für den neuen Endpunkt — geprüft

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan aus ADR 0060 |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | Umsetzung | Meldepunkt, Endpunkt, Anbindung der Tablet-App |
| 4 | `code-reviewer`, `react-reviewer`, `security-reviewer`, `silent-failure-hunter`, `compliance-guard`, `tenant-isolation-guard` | Prüfung |

## Schritte

Plan des `planner` vom 2026-11-15 nach ADR 0060, von Sirat freigegeben am 2026-11-15 samt Startwerten. Vier Pull Requests, jeder für sich mergebar.

1. **Schemas, Meldepunkt „nur Protokoll“, Serverfehler:** `packages/schemas/src/error-report.ts` (Anschlussstelle und zwei Schemas), neu `apps/api/src/error-report/`; eingehängt an einer Stelle in `app.ts`, im Verteiler und in `server.ts` (Handler für unbehandelte Fehler, Prozess endet weiter); zwei Zeilen im `Dockerfile`, damit der Server seine Fassung kennt.
2. **Bündelung, Deckel, ausgehende Nachricht:** Betriebsarten `log` und `watcher`; Nachricht mit technischen Kennungen, Rückfall „nur Status und Zeit“ als Schalter; Versand ohne Umleitungen, Adresse nie im Log; getestet gegen einen nachgestellten Empfänger.
3. **Endpunkt `POST /api/client-errors`:** angemeldetes Gerät, eigene Drossel (zählt Meldungen), Größengrenze, feste Listen, Antwort ohne Inhalt, Zwei-Tenant-Test; Deckel für Logzeilen je Gerät.
4. **Tablet-App meldet:** eine Stelle `apps/web-staff/src/error-report/`, am Transport-Signal vorbei, selbst begrenzt, ohne Netz verworfen.

Die echte Nachricht auf Sirats Handy kommt erst mit AP-158. Alle Zahlen sind Startwerte und Einstellungen. Berührung mit AP-154: wenige Einzelzeilen in `app.ts` und `server.ts`, ein Kommentar in `auth.ts`; `throttle.ts` und `server-env.ts` bleiben unberührt.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-15
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Server 160 (Gerüst, fehlende Option/Route), Tablet 37 (Gerüst, dann fehlende Anbindung)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `react-reviewer`, `security-reviewer`, `compliance-guard`, `tenant-isolation-guard`, `silent-failure-hunter` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `/verify`: `pnpm check:throwaway` grün (9.219 Unit-/App-Tests, 3.579 DB-Tests), keine neue Abhängigkeit, `pnpm audit --prod` ohne Befund, keine Geheimnisse im Diff
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-16 („passt alles“; lokal mit `pnpm demo:meldeweg:throwaway`, Wächter als Attrappe); gemergt als #179; `/handoff` 2026-11-16

## Braucht von Sirat

- Erledigt: Code-Ansage und Plan (2026-11-15), Vorführung (2026-11-16).
- Für die Vorführung auf dem Testserver: den Wächter-Dienst — wandert nach [AP-158](AP-158-waechter-von-aussen.md).

## Ergebnis

Gebaut nach dem freigegebenen Plan, alle vier Schritte in einem Pull Request statt vier (Ansage der startenden Sitzung).

- **Schemas:** `packages/schemas/src/error-report.ts` — Anschlussstelle `ErrorReporter`, Eingangsform des Geräts, interne Meldung, Nachricht an den Wächter, feste Listen (Fehlerarten, Fehlertypen, Routen-Muster der App).
- **Server:** `apps/api/src/error-report/` — Meldepunkt, Logzeilen (Gerät gedeckelt), Umsetzung „nur Protokoll“ und „Wächter“ (Bündelung, Deckel je Quelle und Tenant, Bündel-Speicher je Quelle, Warteschlange, Versand ohne Umleitung), Umgebung, Prozess-Handler. Angebunden: 500er-Weg, ruhende DB-Verbindung, endgültig gescheiterte Zustellung, gescheiterter Durchlauf des Ereignis-Wegs, unbehandelte Prozessfehler. Endpunkt `POST /api/client-errors`. Dockerfile gibt dem Server seine Fassung.
- **Tablet-App:** `apps/web-staff/src/error-report/` — eine Meldestelle, angebunden an Schema-Bruch, Leserfehler, Fehlergrenze, Transport-Signal, Ausfall-Speicher, Inhaber-Bereich, Service Worker.
- **Einstellungen:** `FLUVO_ERROR_REPORT_MODE`, `_URL`, `_CONTENT`, `FLUVO_APP_VERSION`, `FLUVO_PREVIOUS_APP_VERSION` (in `docs/betrieb-tablet-vorfuehrung.md`). Ohne Einstellung „nur Protokoll“.
- **Prüffunde übernommen:** Bündel-Speicher je Quelle, strenge Prüfung der Nachricht vor dem Versand, SQLSTATE im Fingerabdruck, Sammelnachrichten beim Herunterfahren, gescheiterte Durchläufe melden. Ein Test verglich mit der geschwärzten Logzeile und wurde auf den echten Wert umgestellt. Serverfehler tragen keine Geräte-ID (nur Gerätemeldungen), damit die Zusicherung aus ADR 0036 sonst bestehen bleibt; der Test dazu wurde entsprechend enger gefasst.
- **Offen:** Vorführung und Zustellung an einen echten Wächter (AP-158); fester Rechnername des Wächters in der Prüfung der Adresse (AP-158); Startwerte am Testserver nachjustieren; Sammelnachrichten von Geräten zählen nur gegen den Deckel der Quelle, nicht je Tenant (ein Restaurant im Piloten); Warnzeile, wenn im Internet-Betrieb nur „Protokoll“ eingestellt ist (mit AP-158). Nachzuziehen laut ADR 0060: Verarbeitungsverzeichnis, Löschkonzept (AP-088), Verfall der Protokolle (AP-155), Nachtrag ADR 0059 Frage 9, ADR 0060 Abschnitt 5 (Fingerabdruck enthält auch den SQLSTATE), Fragen an den Anwalt (Q90, Q10, Q45).

**Abschluss 2026-11-16:** Gemergt als #179, lokal vorgeführt und von Sirat bestätigt. Die Vorführung auf dem Testserver mit echter Nachricht aufs Handy war nicht möglich (Wächter fehlt).

**Rest, wandert weiter:**
- Zustellung an einen echten Wächter, Vorführung auf dem Testserver, fester Rechnername des Wächters, Warnzeile bei „nur Protokoll“ im Internet-Betrieb → [AP-158](AP-158-waechter-von-aussen.md).
- Warnzeilen `proxy.rejected_socket` und `proxy.unreadable_sender` aus AP-154 auf die Meldeliste → [AP-158](AP-158-waechter-von-aussen.md).
- Startwerte (Bündel-Fenster, Deckel, Drossel) am Testserver nachstellen; Verfall der Protokolle → [AP-156](AP-156-deploy-befehl.md) mit dem ersten Deployment.
- Verarbeitungsverzeichnis und Löschkonzept → [AP-088](AP-088-loeschweg-betroffenenrechte.md); Fragen an den Anwalt → Q90, Q10, Q45.
- Nachträge ADR 0059 Frage 9 und ADR 0060 Abschnitt 5 (SQLSTATE im Fingerabdruck) → `doc-updater` mit der nächsten Doku-Runde.
