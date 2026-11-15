# AP-089 · Fehler im Betrieb sichtbar machen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-15
- **Herkunft:** Vorschlag Jarvis (Audit 2026-11-02, Q52)
- **Roadmap-Schritt:** 3 (vor dem Pilot, erster Schritt)
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 3.51 — Risiko: Fehler in Server und Tablet-App bleiben im Betrieb unbemerkt; Voraussetzung für den Start beim Piloten (AP-159)
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich erfahren, wenn beim Piloten etwas schiefgeht, damit ich es vor dem Restaurant weiß.

Server und Tablet-App melden Fehler über einen eigenen, einfachen Weg statt über Sentry (Sirat 2026-11-15, [ADR 0060](../decisions/0060-fehler-meldeweg-ohne-sentry.md)). Hinaus geht nur eine feste Liste personenfreier Felder; die Nachricht an Sirat läuft über den Wächter aus ADR 0059. Der Meldepunkt ist eine austauschbare Anschlussstelle, an die später ein Dienst wie Sentry angesteckt werden kann.

**Vorführung:** Sirat löst auf dem Testserver absichtlich einen Serverfehler und einen Fehler in der Tablet-App aus und bekommt je eine Nachricht ohne Personendaten.

## Einordnung

- **Berührt:** Regel 8 (keine Personendaten in Logs und Meldungen) · Regel 10 (Anschlussstelle) · [STACK] Briefing §4 Monitoring — Abweichung entschieden in ADR 0060 · [OFFEN] Q52 und Q76 (Sentry-Teil beantwortet), Q10 (Aufbewahrung), Q90 (kein neuer Dienstleister) · ADR 0059 Frage 9 (Wächter) und Frage 11 (Agenten ohne Zugang zur Produktion)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Drossel der Lesewege der Übersicht (gehört zu den Bremsen in [AP-154](AP-154-hinter-dem-tuersteher.md)) · Drossel über mehrere Instanzen (ADR 0036) · Einrichtung des Wächter-Dienstes ([AP-158](AP-158-waechter-von-aussen.md))

## Abnahmekriterien

- [x] Sirats Entscheidung steht und ist als ADR festgehalten (eigener Weg, ADR 0060)
- [ ] Ein unerwarteter Serverfehler erreicht den Meldeweg nur mit den Feldern der festen Liste, ohne Personendaten; ein Test belegt das mit einem Kontrollwert
- [ ] Der 500er-Weg des Fehler-Handlers ist getestet
- [ ] Die Tablet-App meldet Schema-Brüche und unerwartete Fehler personenfrei an den Endpunkt des Servers; der Endpunkt verlangt ein angemeldetes Gerät, prüft die Eingabe streng, ist gedrosselt und nimmt keinen Freitext an (Q76)
- [ ] Gleiche Fehler werden gebündelt: eine Fehlerserie erzeugt keine Nachrichtenflut
- [ ] Fällt der Meldeweg selbst aus, läuft der eigentliche Vorgang weiter, und der Fehler steht im Protokoll
- [ ] Eine Nachricht enthält nur technische Kennungen ohne Restaurant- oder Personenbezug und eine Meldungs-Kennung; Tenant-, Bestell-, Ereignis- und Geräte-ID stehen nur im Protokoll auf dem Server und sind über die Meldungs-Kennung zu finden (Sirat 2026-11-15, ADR 0060 Abschnitt 8, Weg b)
- [ ] Vom Gerät gehen nur Werte aus festen Listen hinaus (Fehlertyp, Fassung), nie freie Zeichenketten; die Obergrenzen für Meldungen von Server und Geräten sind getrennt; nach einem unbehandelten Fehler endet der Prozess weiterhin (ADR 0060 Abschnitte 2 bis 5)
- [ ] Zwei-Tenant-Test für den neuen Endpunkt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan aus ADR 0060 |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | Umsetzung | Meldepunkt, Endpunkt, Anbindung der Tablet-App |
| 4 | `code-reviewer`, `react-reviewer`, `security-reviewer`, `silent-failure-hunter`, `compliance-guard`, `tenant-isolation-guard` | Prüfung |

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage und Freigabe des Plans.
- Für die Vorführung auf dem Testserver: den Wächter-Dienst (AP-158).

## Ergebnis

—
