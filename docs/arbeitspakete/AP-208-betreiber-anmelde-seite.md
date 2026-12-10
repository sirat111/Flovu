# AP-208 · Betreiber-Bereich S2b: Anmelde-Seite und App-Hülle

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-09 · **Zuletzt geändert:** 2026-12-10
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-09
- **Phase:** Sichern
- **Rang:** 5.54 — Risiko: die Auslieferung greift in den Weg ein, über den das Tablet im Restaurant seine Seite bekommt
- **Epic:** AP-205
- **In Arbeit seit:** 2026-12-09 · **Fertig am:** 2026-12-10

## Ziel

> Als Betreiber will ich mich im Browser anmelden und abmelden, damit ich den Bereich ohne Terminal benutzen kann.

Danach gibt es die App `apps/web-operator` mit Anmelde-Seite und leerer Hülle nach der Anmeldung. Dasselbe Programm liefert je nach Rechnername die Restaurant-App oder die Betreiber-App aus.

**Vorführung:** Sirat öffnet lokal die Betreiber-Adresse, meldet sich an, sieht die leere Hülle, meldet sich ab. Unter der Restaurant-Adresse erscheint weiter die Annahme, unverändert.

## Einordnung

- **Berührt:** [FEST] Regel 8 · [STACK] ADR 0070 (Entwurf), ADR 0032 (Design-System) · [OFFEN] nichts
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Server-Einrichtung (AP-209), Kundenliste, Startseite mit Kacheln, Passwort ändern über die Oberfläche (gibt es nicht)

## Abnahmekriterien

- [x] Entwurf der Anmelde-Seite liegt im Prototyp, hell und dunkel, und Sirat hat ihn gesehen, bevor Phase 2 beginnt — `a11y-architect` ohne Blocker, Sirat hat ihn am 2026-12-09 bestätigt
- [x] Anmelden mit Name, Passwort und Code in einem Schritt; eine einzige Fehlermeldung für jede Absage der Angaben, eigene Meldungen nur für die Bremse je Herkunft (429) und für „Server nicht erreichbar“ (aus der Prüfung, Sirat sieht sie in der Vorführung) — geprüft: Komponententests, Browser-Test
- [x] Abmelden beendet die Sitzung auf dem Server; abgelaufene Sitzung führt zur Anmelde-Seite — geprüft: Browser-Test
- [x] Test: Unter dem Betreiber-Rechnernamen wird nur die Betreiber-App ausgeliefert, unter jedem anderen nur die Restaurant-App — geprüft, auch bei ausgeschaltetem Bereich und fehlender Betreiber-App
- [x] Test: Die Annahme am Tablet lädt und arbeitet unverändert — die Browser-Tests der Restaurant-App laufen mit eingeschaltetem Betreiber-Bereich — geprüft: ganze Reihe grün (662 Fälle, 2026-12-10)
- [x] Test: Unter dem Betreiber-Rechnernamen wird kein Service Worker ausgeliefert oder registriert — geprüft: Server-Test und Browser-Test
- [x] Test: Unverschlüsselte Herkunft gilt nur lokal (kein TLS, kein Türsteher, Name auf `localhost`, nicht Produktion); ADR 0070 hat den Nachtrag — geprüft
- [x] Das Programm-Image baut und enthält die Betreiber-App — geprüft: lokaler Bau, im Image liegen nur `index.html` und `assets/`; nicht geprüft: die volle Image-Prüfung mit Datenbank (läuft in der CI nach dem Merge)
- [x] Die Seite baut nur auf Bausteinen und Werten des Design-Systems auf; Kontrastprüfung und axe ohne Befund — geprüft: axe im Browser hell und dunkel, `a11y-architect` ohne Blocker
- [x] Mit Tastatur allein bedienbar; Fehlermeldung wird vorgelesen — geprüft: Browser-Test Tastatur, Ansage über Live-Region im Test; nicht geprüft: echter Screenreader
- [x] Nichts von Passwort, Code oder Sitzung landet im Browser-Speicher oder in einer URL — geprüft: Browser-Test
- [x] `pnpm check` grün — `pnpm check:throwaway` am 2026-12-09

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-design-system`, `fluvo-accessibility` | Entwurf im Prototyp |
| 2 | `a11y-architect` | Entwurf gegenlesen |
| 3 | `tdd-guide` | Tests zuerst: Auslieferung je Rechnername, Anmelde-Ablauf |
| 4 | Umsetzung | App-Hülle, Anmelde-Seite, Auslieferung |
| 5 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 6 | `security-reviewer`, `e2e-runner` | Sicherheits-Kopfzeilen, Ablauf als Ganzes |
| 7 | `doc-updater`, `code-erklaerer` | Doku, Code-Übersicht |

## Schritte

1. Entwurf der Anmelde-Seite im Prototyp, Sirat sieht ihn.
2. Auslieferung je Rechnername im selben Programm, eigene Sicherheits-Kopfzeilen; die bisherigen Auslieferungs-Tests laufen ein zweites Mal mit eingeschaltetem Bereich.
3. App-Gerüst `apps/web-operator` ohne Service Worker und ohne neue Abhängigkeit; Importregel zwischen den Apps; Dockerfile und Bildprüfung.
4. Anmelde-Seite, Hülle und Abmelden gegen die Routen aus AP-207.
5. Lokaler Weg `http://operator.localhost` und Ende-zu-Ende-Test: anmelden, abmelden, abgelaufene Sitzung, axe, Tastatur, Tablet-Weg unverändert.

## Arbeitszyklus

- [x] 1 · Planen — Plan vom `planner` liegt vor, Entwurf bestätigt, **Sirat hat freigegeben** am 2026-12-09
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Betreiber-App wird nicht ausgeliefert, Kopfzeilen und lokale Herkunft fehlen, Komponente `OperatorApp`, Einstiegsseite und Dockerfile-Teile fehlen (2026-12-09); der Browser-Test folgt mit dem lokalen Weg
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen (2026-12-09)
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `react-reviewer`, `a11y-architect`, `security-reviewer`, `tenant-isolation-guard`, `silent-failure-hunter` (ohne Vorwissen), Blocker: einer (ADR-Nachtrag fehlte), behoben; übrige Funde behoben (2026-12-09)
- [x] 5 · Verifizieren — `/verify`: Standards grün (`pnpm check:throwaway`) · Sicherheit ohne Blocker (`security-reviewer`, `tenant-isolation-guard`); `pnpm audit --prod` meldet die drei bekannten Meldungen, keine neue · Abdeckung: Auslieferung je Rechnername, lokale Herkunft, Anmelde-Ablauf, Browser-Reihe (2026-12-10)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-10; `/handoff`, Doku nachgezogen

## Braucht von Sirat

- Code-Ansage: erteilt 2026-12-09
- Entwurf bestätigt 2026-12-09
- Entschieden 2026-12-09: unverschlüsselt nur lokal; eigene Meldung nur für die Bremse je Herkunft; Dockerfile in diesem Paket; Browser-Tests der Restaurant-App immer mit eingeschaltetem Bereich
- Plan freigegeben 2026-12-09
- Im Hauptordner für die Browser-Tests: Betreiber-Zugang und die zwei Einstellungen aus AP-207 in der Umgebungsdatei

## Ergebnis

Es gibt die Browser-App `apps/web-operator`: anmelden mit Name, Passwort und Code, leere Hülle, abmelden; ohne Service Worker und ohne Browser-Speicher. `apps/api` liefert sie nur unter dem Betreiber-Rechnernamen aus, mit eigenen Sicherheits-Kopfzeilen, die Restaurant-App nur unter den anderen Namen; neue Einstellung `FLOVU_OPERATOR_STATIC_DIR`, lokal gilt `http://operator.localhost:<port>` (ADR 0070, Nachtrag 2026-12-09). Das Programm-Image enthält die App; die Browser-Tests der Restaurant-App laufen mit eingeschaltetem Bereich, dazu `e2e/betreiber-anmeldung.spec.ts`. Vorführung: `pnpm serve:betreiber:throwaway`.

Offen:

- Eine hart beendete Vorführung lässt die Wegwerf-Datenbank bis zum nächsten Lauf stehen.
- Unter dem Restaurant-Namen ist erratbar, ob eine Datei der Betreiber-App existiert (zufällige Namen, geringes Risiko).
- Echter Screenreader ungeprüft.
- Volle Image-Prüfung mit Datenbank erst in der CI.
- Browser-Tests mit eigener Umgebungsdatei ungeprüft.
- `pnpm audit --prod`: die drei bekannten Meldungen, keine neue.
- Die Meldung „Server nicht erreichbar“ kam zur abgestimmten einen Fehlermeldung hinzu; Sirat hat sie in der Vorführung gesehen.
- Folge: [AP-209](AP-209-betreiber-adresse-server.md) (eigene Adresse auf dem Server).
