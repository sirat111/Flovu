# AP-092 · Laufende Bestellungen bei Internetausfall lesen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-06
- **Herkunft:** Auftrag Sirat (2026-11-05, aus der Lücke L18 in AP-060)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-05: Kette ohne weitere Freigabe (AP-060, Bau-Kette)
- **Phase:** Sichern
- **Rang:** 2.955 — Risiko: Fällt das Internet aus, sollen laufende Bestellungen abrufbar bleiben (ADR 0013, Mindestanforderung Sirat)
- **Epic:** — (außerhalb von AP-060 geschnitten)
- **In Arbeit seit:** 2026-11-05 · **Fertig am:** 2026-11-06

## Ziel

> Als Annahme-Kraft will ich bei Internetausfall die laufenden Bestellungen weiter sehen, auch nach einem Neustart der App, damit die Küche weiterarbeiten kann, während neue Bestellungen auf Papier laufen.

Heute bleibt die Liste stehen, solange die App offen ist. Dauerhaft auf dem Gerät gespeichert wird nichts, der Service Worker hält nur die App-Hülle. Das geht nur mit einer Personendaten-Entscheidung: Name und Adresse lägen dann auf einem geteilten Tablet.

**Vorführung:** Tablet vom Netz nehmen, App ganz schließen und neu öffnen: Die laufenden Bestellungen sind da, mit Stand und Uhrzeit. Aktionen sind gesperrt und nennen den Grund.

## Einordnung

- **Berührt:** [FEST] Regel 8 · [STACK] ADR 0013 (Papier statt Warteschlange), ADR 0042 · [OFFEN] Q10, Q55, Q75
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Offline-Warteschlange und Nachspielen von Aktionen (ADR 0013: nicht der Arbeitsweg im Piloten; ob sie vor dem Piloten gebaut werden muss, klärt der Plan), Anlegen ohne Netz, Offline-Anmeldung, automatische KI-Pause (KI-Modul)

## Abnahmekriterien

- [x] Laufende Bestellungen sind ohne Netz abrufbar, auch nach einem Neustart der App, und der Stand ist als „Stand von …“ erkennbar.
- [x] Was auf dem Gerät liegt, ist begrenzt und wird beim Abmelden, Neu-Einrichten und zum Ende des Geschäftstags gelöscht; `compliance-guard` ohne Blocker.
- [x] Beträge kommen auch offline nur aus dem letzten Server-Stand; das Tablet rechnet nichts.
- [x] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt (2026-11-06).

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect`, Skill `fluvo-offline-pwa` | Plan, was aufs Gerät darf |
| 2 | `compliance-guard` | Personendaten auf dem Gerät |
| 3 | `tdd-guide` | Tests zuerst |
| 4 | `code-reviewer`, `react-reviewer`, `silent-failure-hunter`, `security-reviewer` | Prüfung ohne Vorwissen |

## Schritte

Datenform und Projektion → Ablage mit Gültigkeitsprüfung → Schreiben und Löschen verdrahten → Nur-Lese-Ansicht nach Neustart → Ende-zu-Ende-Test mit Service Worker.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, Freigabe Sirat 2026-11-05 für die Kette; mit Gerichten und Notizen, ohne Name (Sirat 2026-11-05)
- [x] 2 · Testen zuerst — Schema, Kern, Route, Client und App rot vor dem Code; E2E danach, per Entfernen der Verdrahtung belegt
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `silent-failure-hunter`, `tenant-isolation-guard`, `compliance-guard`, `security-reviewer` (ohne Vorwissen), Blocker: keine; gescheitertes Löschen jetzt neustartfest, Tenant im Stand, Randfall „Keine Verbindung“ bei Netz behoben
- [x] 5 · Verifizieren — `pnpm check` grün (6185 Unit/Web, 2220 DB), `pnpm test:e2e` 607 grün, CI grün (#92), `pnpm audit --prod` ohne Funde
- [x] 6 · Vorführen und Sichern — Sirat hat es am 2026-11-06 gesehen, ohne Einwand

## Braucht von Sirat

Nur die gesammelte Vorführung. Die Anwaltsfragen zum Stand auf dem Gerät stehen in Q10.

## Ergebnis

Stand 2026-11-05: gebaut und verifiziert (ADR 0051). Ein Datensatz in IndexedDB mit den offenen Bestellungen: Nummer, Art, Zeit, Betrag vom Server, Adresse ohne PLZ und Stockwerk, Gerichte mit Extras und „ohne“, Bestell- und Positionsnotizen. Kein Name, keine Rufnummer. Leseweg `GET /api/orders/outage-snapshot`. Nach Neustart ohne Netz eine Nur-Lese-Ansicht mit „Stand von HH:MM“, alle Aktionen gesperrt.

**Vorbehalt:** Anwaltsfragen in Q10 (Ablage auf dem geteilten Tablet, Freitext und „ohne Nüsse“, Löschen bei Zugriff, keine App-Verschlüsselung, Anzeige ohne Sitzungsprüfung).

**Offen:**

- Fallen beide Speicher des Tablets gleichzeitig nur kurz aus, kann ein alter Stand innerhalb seiner Fristen wieder erscheinen.
- Fehler beim Sichern sieht nur das Personal; Sentry fehlt noch (AP-089).
- Ein abgelaufener Datensatz liegt bis zum nächsten Öffnen der App noch auf dem Gerät, wird aber nicht mehr gezeigt.
- Echte Ablage nur im Ende-zu-Ende-Test belegt, die Einheitstests nutzen einen Doppelgänger.
