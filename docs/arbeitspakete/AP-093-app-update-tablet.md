# AP-093 · Neue App-Fassung kommt aufs Tablet

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Auftrag Sirat (2026-11-05, aus Q63)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-05: Kette ohne weitere Freigabe (AP-060, Bau-Kette)
- **Phase:** —
- **Rang:** 2.8931 — Risiko: Ein dauerhaft laufendes Tablet bliebe auf der alten Fassung; Sirat: dringend vor dem Piloten (Q63); kleinstes Paket, danach kommt jede neue Fassung von selbst an
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich, dass eine neue App-Fassung beim laufenden Tablet ankommt, ohne eine laufende Annahme zu stören, damit der Pilot nicht tagelang mit einer alten Fassung arbeitet.

Eine neue Fassung bleibt heute wartend, bis die installierte App ganz geschlossen wird. Ob die aktive Fassung die neue ist, sieht man nirgends.

**Vorführung:** Neue Fassung bereitstellen, während das Tablet offen ist: Die Übernahme läuft nach der gewählten Strategie, eine offene Eingabe bleibt erhalten, die Fassung ist sichtbar.

## Einordnung

- **Berührt:** ADR 0034, ADR 0042 · [OFFEN] Q63, Q75
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Vite 8 (AP-091)

## Abnahmekriterien

- [ ] Eine neue Fassung wird auf dem Tablet übernommen, ohne dass jemand die App wegwischen muss.
- [ ] Offene oder gesperrte Eingaben (ADR 0042) werden nicht überfahren; ein Test belegt das.
- [ ] Die aktive Fassung ist sichtbar.
- [ ] Am Pilot-Tablet in der installierten App geprüft.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, Skill `fluvo-offline-pwa` | Plan |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `react-reviewer`, `silent-failure-hunter` | Prüfung ohne Vorwissen |

## Schritte

Folgt in Phase 1 (`planner`).

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Strategie (Q63): Jarvis nimmt für die Kette „automatisch übernehmen, sobald keine Eingabe offen ist“; bei der Vorführung bestätigen oder ändern. Der Test am Pilot-Tablet braucht Sirat.

## Ergebnis

—
