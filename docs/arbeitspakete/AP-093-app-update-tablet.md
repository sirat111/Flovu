# AP-093 · Neue App-Fassung kommt aufs Tablet

- **Status:** freigegeben (gebaut und verifiziert; Vorführung und Test am Pilot-Tablet gesammelt nach der Kette)
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Auftrag Sirat (2026-11-05, aus Q63)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-05: Kette ohne weitere Freigabe (AP-060, Bau-Kette)
- **Phase:** Sichern
- **Rang:** 2.8931 — Risiko: Ein dauerhaft laufendes Tablet bliebe auf der alten Fassung; Sirat: dringend vor dem Piloten (Q63); kleinstes Paket, danach kommt jede neue Fassung von selbst an
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-05 · **Fertig am:** —

## Ziel

> Als Betreiber will ich, dass eine neue App-Fassung beim laufenden Tablet ankommt, ohne eine laufende Annahme zu stören, damit der Pilot nicht tagelang mit einer alten Fassung arbeitet.

Eine neue Fassung bleibt heute wartend, bis die installierte App ganz geschlossen wird. Ob die aktive Fassung die neue ist, sieht man nirgends.

**Vorführung:** Neue Fassung bereitstellen, während das Tablet offen ist: Die Übernahme läuft nach der gewählten Strategie, eine offene Eingabe bleibt erhalten, die Fassung ist sichtbar.

## Einordnung

- **Berührt:** ADR 0034, ADR 0042 · [OFFEN] Q63, Q75
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Vite 8 (AP-091)

## Abnahmekriterien

- [x] Eine neue Fassung wird auf dem Tablet übernommen, ohne dass jemand die App wegwischen muss (e2e gegen den gebauten Server; am Gerät noch offen).
- [x] Offene oder gesperrte Eingaben (ADR 0042) werden nicht überfahren; ein Test belegt das.
- [x] Die aktive Fassung ist sichtbar (nicht auf der Anmeldeseite und im Modus „Tastatur offen“).
- [ ] Am Pilot-Tablet in der installierten App geprüft.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün (beides erfüllt); Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, Skill `fluvo-offline-pwa` | Plan |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `react-reviewer`, `silent-failure-hunter` | Prüfung ohne Vorwissen |

## Schritte

Plan von `planner` (2026-11-05), keine neue Abhängigkeit, ein PR: Fassungskennung beim Bauen gesetzt; Update-Baustein mit Takt von außen; Einbau in die App; e2e und `docs/entwicklung.md`.

## Arbeitszyklus

- [x] 1 · Planen — Plan von `planner`; Sirat 2026-11-05: Kette ohne weitere Freigabe
- [x] 2 · Testen zuerst — gegen leere Rümpfe 61 von 114 rot, Nacharbeit 28 von 33 am richtigen Grund; Negativ-Tests per Mutation belegt (57 von 57). e2e-Fälle entstanden nach der Umsetzung, mit abgeklemmter Einbindung 5 von 6 rot
- [x] 3 · Bauen — Tests grün; offene Arbeit als ausdrückliches Signal (`work-holds.tsx`), nicht als DOM-Abfrage
- [x] 4 · Prüfen — `code-reviewer` (zweimal), `react-reviewer`, `a11y-architect`, `silent-failure-hunter` ohne Vorwissen; Blocker: keine. Behoben: Festhängen nur in der Konsole; Übernahme ohne Zeitlimit; Neuladen ohne Ankündigung; „klemmt“ und „lädt gleich neu“ zugleich
- [x] 5 · Verifizieren — `pnpm check` grün (5372 Unit/Web, 1845 DB), `pnpm test:e2e` zuletzt voll 520 grün, danach nach der letzten Korrektur `e2e/app-fassung.spec.ts` 13 grün; `pnpm audit --prod` ohne Funde; `security-reviewer` ohne Blocker und Muss
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Bei der Vorführung am Pilot-Tablet bestätigen oder ändern:

- Strategie: automatisch, sobald nichts offen ist und 30 Sekunden niemand das Tablet berührt hat. Die Ruhefrist ist eine Ergänzung von Jarvis' Team: Ohne sie käme das Neuladen in den nächsten Tipp.
- `/neu` hält immer. Ein Tablet, das dauerhaft auf dieser Seite steht, übernimmt erst, wenn jemand sie verlässt.
- Texte: „Die App lädt gleich neu.“ und „Aktualisierung klemmt, bitte melden.“

## Ergebnis

Stand 2026-11-05: gebaut und verifiziert. Update-Baustein unter `apps/web-staff/src/pwa/`.

**Nur am Tablet prüfbar:** Übernahme in der installierten App über HTTPS; Takt bei ausgeschaltetem Display; TalkBack: wird die Ankündigung gesprochen, zählt Erkunden per Berührung als Berührung. Vorher einmalig: Ein Tablet mit einer Fassung ohne diesen Code bekommt die erste neue Fassung nur nach einmaligem Wegwischen.

**Offen:**

- Scheitert die Installation einer neuen Fassung, gelingt `update()` trotzdem, und die App bleibt still auf der alten Fassung. Eigener Zähler wäre eine kleine Scheibe.
- WCAG 2.2.1: Das Neuladen wird angekündigt, lässt sich im Lesemodus eines Vorlesers aber nicht verlängern. Ob das reicht, zeigt das Gerät.
- „Die App lädt gleich neu.“ steht auch während fortlaufender Bedienung da; jede Berührung schiebt es auf.
- Die Kennung ist der kurze Git-SHA; vor Internet-Betrieb mit `FLUVO_APP_VERSION` auf eine neutrale Nummer setzen, falls das Repo nicht privat bleibt.
- `FLUVO_APP_VERSION` wirkt nur in der Build-Umgebung, nicht aus `.env`.
- Punkt 1 aus AP-090 (alter Stand gegen neuen Server) bleibt, das Fenster ist jetzt kürzer.
