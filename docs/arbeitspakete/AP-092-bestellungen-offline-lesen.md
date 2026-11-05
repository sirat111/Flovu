# AP-092 · Laufende Bestellungen bei Internetausfall lesen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Auftrag Sirat (2026-11-05, aus der Lücke L18 in AP-060)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-05: Kette ohne weitere Freigabe (AP-060, Bau-Kette)
- **Phase:** —
- **Rang:** 2.955 — Risiko: Fällt das Internet aus, sollen laufende Bestellungen abrufbar bleiben (ADR 0013, Mindestanforderung Sirat)
- **Epic:** — (außerhalb von AP-060 geschnitten)
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich bei Internetausfall die laufenden Bestellungen weiter sehen, auch nach einem Neustart der App, damit die Küche weiterarbeiten kann, während neue Bestellungen auf Papier laufen.

Heute bleibt die Liste stehen, solange die App offen ist. Dauerhaft auf dem Gerät gespeichert wird nichts, der Service Worker hält nur die App-Hülle. Das geht nur mit einer Personendaten-Entscheidung: Name und Adresse lägen dann auf einem geteilten Tablet.

**Vorführung:** Tablet vom Netz nehmen, App ganz schließen und neu öffnen: Die laufenden Bestellungen sind da, mit Stand und Uhrzeit. Aktionen sind gesperrt und nennen den Grund.

## Einordnung

- **Berührt:** [FEST] Regel 8 · [STACK] ADR 0013 (Papier statt Warteschlange), ADR 0042 · [OFFEN] Q10, Q55, Q75
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Offline-Warteschlange und Nachspielen von Aktionen (ADR 0013: nicht der Arbeitsweg im Piloten; ob sie vor dem Piloten gebaut werden muss, klärt der Plan), Anlegen ohne Netz, Offline-Anmeldung, automatische KI-Pause (KI-Modul)

## Abnahmekriterien

- [ ] Laufende Bestellungen sind ohne Netz abrufbar, auch nach einem Neustart der App, und der Stand ist als „Stand von …“ erkennbar.
- [ ] Was auf dem Gerät liegt, ist begrenzt und wird beim Abmelden, Neu-Einrichten und zum Ende des Geschäftstags gelöscht; `compliance-guard` ohne Blocker.
- [ ] Beträge kommen auch offline nur aus dem letzten Server-Stand; das Tablet rechnet nichts.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect`, Skill `fluvo-offline-pwa` | Plan, was aufs Gerät darf |
| 2 | `compliance-guard` | Personendaten auf dem Gerät |
| 3 | `tdd-guide` | Tests zuerst |
| 4 | `code-reviewer`, `react-reviewer`, `silent-failure-hunter`, `security-reviewer` | Prüfung ohne Vorwissen |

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

Nichts vor dem Bau. Die Anwaltsfrage zu Personendaten auf dem Gerät läuft mit Q10: Bis zur Antwort so wenig wie möglich aufs Gerät, Stand als Vorbehalt im Ergebnis nennen.

## Ergebnis

—
