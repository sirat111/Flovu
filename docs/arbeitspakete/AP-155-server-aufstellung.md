# AP-155 · Aufstellung für den Server und Datenbank im Betrieb

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-11-14
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 2.9394 — Notwendigkeit: beschreibt, was auf dem Server läuft und wie es verbunden ist
- **Epic:** AP-151
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich eine einzige Beschreibung dessen, was auf dem Server läuft, damit Test- und Produktions-Server gleich aufgebaut sind und nach einem Absturz von selbst wieder starten.

Drei Container: Proxy, fluvo-Programm, Datenbank. Nur der Proxy ist von außen erreichbar. Die Datenbank bekommt die zwei Zugänge (Betrieb, Umbauten) wie lokal.

**Vorführung:** Sirat sieht auf dem Testserver alle drei Container laufen; nach einem erzwungenen Neustart des Servers sind sie ohne Zutun wieder da.

## Einordnung

- **Berührt:** Regel 1 · Regel 6 (Laufzeitrolle `fluvo_app`, Umbauten nur mit der Migrator-Rolle) · [OFFEN] Q32 (Verschlüsselung zur Datenbank), Q66 (Umbauten sperren Schreibzugriffe) · Entscheidung aus AP-149 (Datenbank auf demselben Server oder verwaltet)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Deploy-Ablauf (AP-156), Sicherung (AP-157)

## Abnahmekriterien

- [ ] Datenbank und fluvo-Programm sind von außen nicht erreichbar (von außen geprüft)
- [ ] Das Programm läuft mit der Laufzeitrolle, nie mit Eigentümer- oder Migrator-Rolle
- [ ] Geheimnisse liegen nur in Dateien auf dem Server, mit engen Rechten, nicht im Repo
- [ ] Q32 ist entschieden und umgesetzt: TLS zur Datenbank oder begründeter Verzicht bei rein internem Netz, gegengelesen vom `security-reviewer`
- [ ] Q66 hat einen festgelegten Weg (Wartungsfenster oder Index ohne Sperre)
- [ ] Alle Container starten nach Absturz und Neustart des Servers von selbst
- [ ] Zwei Netze, der Türsteher hängt nie im Datenbank-Netz; Geheimnisse je Container, das Programm kennt weder Superuser- noch Umbau-Zugang; Superuser nur im Datenbank-Container selbst (ADR 0059)
- [ ] Container ohne Root, mit geringsten Rechten und Speichergrenzen, ohne Zugriff auf Docker; die CI prüft, dass nur der Türsteher Ports öffnet; Docker-Protokolle begrenzt
- [ ] Betreiber-Befehle laufen im kurzlebigen Container auf dem Server (Code-Änderung an der Schranke der Betreiber-Skripte, mit Tests); Betreiber-Schlüssel in Produktion ungesetzt
- [ ] Protokolle des Programm-Containers verfallen zusätzlich nach Zeit (Frist nach Q10, Einstellung); Docker begrenzt sie sonst nur nach Größe (ADR 0060 Abschnitt 7)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Q32, Q66 vorbereiten |
| 2 | Umsetzung | Aufstellung, Rollen-Einrichtung |
| 3 | `database-reviewer`, `security-reviewer`, `tenant-isolation-guard` | Prüfen |

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Code-Ansage; Entscheidung zu Q32 und Q66 nach Vorlage.

## Ergebnis

—
