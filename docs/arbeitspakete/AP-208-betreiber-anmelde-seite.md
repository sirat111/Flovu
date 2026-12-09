# AP-208 · Betreiber-Bereich S2b: Anmelde-Seite und App-Hülle

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-09 · **Zuletzt geändert:** 2026-12-09
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** Planen
- **Rang:** 5.54 — Risiko: die Auslieferung greift in den Weg ein, über den das Tablet im Restaurant seine Seite bekommt
- **Epic:** AP-205
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich mich im Browser anmelden und abmelden, damit ich den Bereich ohne Terminal benutzen kann.

Danach gibt es die App `apps/web-operator` mit Anmelde-Seite und leerer Hülle nach der Anmeldung. Dasselbe Programm liefert je nach Rechnername die Restaurant-App oder die Betreiber-App aus.

**Vorführung:** Sirat öffnet lokal die Betreiber-Adresse, meldet sich an, sieht die leere Hülle, meldet sich ab. Unter der Restaurant-Adresse erscheint weiter die Annahme, unverändert.

## Einordnung

- **Berührt:** [FEST] Regel 8 · [STACK] ADR 0070 (Entwurf), ADR 0032 (Design-System) · [OFFEN] nichts
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Server-Einrichtung (AP-209), Kundenliste, Startseite mit Kacheln, Passwort ändern über die Oberfläche (gibt es nicht)

## Abnahmekriterien

- [ ] Entwurf der Anmelde-Seite liegt im Prototyp, hell und dunkel, und Sirat hat ihn gesehen, bevor Phase 2 beginnt
- [ ] Anmelden mit Name, Passwort und Code in einem Schritt; eine einzige Fehlermeldung für alle Fälle
- [ ] Abmelden beendet die Sitzung auf dem Server; abgelaufene Sitzung führt zur Anmelde-Seite
- [ ] Test: Unter dem Betreiber-Rechnernamen wird nur die Betreiber-App ausgeliefert, unter jedem anderen nur die Restaurant-App
- [ ] Test: Die Annahme am Tablet lädt und arbeitet unverändert
- [ ] Die Seite baut nur auf Bausteinen und Werten des Design-Systems auf; Kontrastprüfung und axe ohne Befund
- [ ] Mit Tastatur allein bedienbar; Fehlermeldung wird vorgelesen
- [ ] Nichts von Passwort, Code oder Sitzung landet im Browser-Speicher oder in einer URL
- [ ] `pnpm check` grün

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
2. App-Gerüst `apps/web-operator`.
3. Anmelde-Seite und Hülle gegen die Routen aus AP-207.
4. Auslieferung je Rechnername im selben Programm, eigene Sicherheits-Kopfzeilen.
5. Ende-zu-Ende-Test: anmelden, abmelden, Tablet-Weg unverändert.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Blick auf den Entwurf der Anmelde-Seite, dann Freigabe mit Code-Ansage — nach AP-207

## Ergebnis

Offen.
