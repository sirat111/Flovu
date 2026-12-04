# AP-198 · Qualitätsaudit Dezember: Qualitätsziele und Proben an der laufenden Software

- **Status:** in Arbeit
- **Angelegt:** 2026-12-02 · **Zuletzt geändert:** 2026-12-02
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** —
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 2.9 — Risiko: Produktion läuft mit echten Daten, wurde aber nie von außen angegriffen, unter Last gesetzt oder am Gerät geprüft
- **Epic:** —
- **In Arbeit seit:** 2026-12-02 · **Fertig am:** —

## Ziel

> Als Gründer will ich die Software an zehn Qualitätszielen gemessen sehen, und zwar durch Ausprobieren statt nur durch Lesen, damit ich weiß, was im Abendbetrieb des Piloten wirklich hält.

Vorgänger: [AP-130](AP-130-qualitaetsaudit.md) (2026-11-12, nur lesend). Neu sind die Qualitätsziele als Maßstab und die Proben an der laufenden Software. Ergebnis sind Ausgangsmessung, Bericht und Verbesserungsplan. Umgesetzt wird hier nichts.

## Qualitätsziele und Proben

Rangfolge der Ziele 1 bis 9 von Sirat bestätigt am 2026-12-02, Ziel 10 von ihm ergänzt (Priorität 2 ist Vorschlag). Den Zielwert für Ziel 3 hat Sirat festgelegt. Die übrigen Zielwerte sind Vorschläge von Jarvis und gelten als Arbeitsgrundlage, bis Sirat sie bestätigt oder ändert. Zum Rauchtest gegen die Produktion liegt kein Ja vor; er läuft nicht.

| # | Qualitätsziel | Prio | Proben | Zielwert (Vorschlag) |
|---|---|---|---|---|
| 1 | Korrektheit von Bestellung und Geld | 1 | Regression, Abnahme-Durchgang der Hauptabläufe mit einer Karte in Pilot-Größe | kein Abnahme-Fall mit falscher Position, Summe oder falschem Status |
| 2 | Mandantentrennung und Sicherheit | 1 | Angriffsproben auf Anmeldung, PIN, Sitzungen, Restaurant-Grenzen | kein Zugriff über die Restaurant-Grenze, kein Befund Hoch oder Kritisch |
| 3 | Zuverlässigkeit im Abendbetrieb | 1 | Rauchtest, Ausfallproben (Datenbank, Drucker, Netz), Rückspielen | Ausfall nach höchstens 5 Minuten bemerkt, nach höchstens 60 Minuten behoben (Sirat 2026-12-02) |
| 4 | Rechtssicherheit und Nachvollziehbarkeit | 1 | Löschweg ganz durchspielen, Protokolle auf Personendaten durchsuchen | keine Personendaten in Protokollen, Löschung vollständig belegt |
| 5 | Bedienbarkeit unter Stress | 2 | freies Durchklicken im Browser, Beobachtung beim Piloten mit Zeitmessung | offen: erst messen, dann Zielzeit je Bestellung festlegen |
| 6 | Verträglichkeit mit den echten Geräten | 2 | Geräte-Liste: Tablet, Bondrucker, zweiter Browser, App-Update, 200 % Zoom | jeder Punkt der Liste bestanden oder als Befund geführt |
| 7 | Änderbarkeit ohne Rückschritte | 2 | Wackel-Messung, Laufzeit der Prüfkette, Struktur und Lesbarkeit | drei Läufe der Prüfkette in Folge grün |
| 8 | Geschwindigkeit und Lastfestigkeit | 3 | Antwortzeiten messen, kleine nachgestellte Stoßzeit | offen: erst messen, dann Grenze festlegen |
| 9 | Barrierefreiheit | 3 | axe-Tests, Vorleser und Tastatur von Hand | keine Verletzung von WCAG 2.2 AA in den Hauptabläufen |
| 10 | Doku-Qualität: Die Doku stimmt mit dem Code überein, ist auffindbar und schlank | 2 | Stichprobe von mindestens 30 Aussagen am Code geprüft, Betriebs- und Ernstfall-Anleitungen ganz, Inventar mit Masse und Doppelungen, Vergleich mit dem Audit 2026-11-02 | keine falsche Aussage in Betriebs- und Ernstfall-Anleitungen, höchstens 2 falsche in der Stichprobe, `pnpm check:docs` grün |

## Einordnung

- **Berührt:** nichts ([FEST]-Regeln sind Prüfmaßstab, nicht Gegenstand)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Umsetzung der Befunde (je Befund ein eigenes Paket mit Sirats Ansage) · dauerhafte neue Tests im Repo, etwa ein Rauchtest nach jeder Auslieferung (Folge-Paket) · Gesprächsqualität der Telefon-KI (noch nicht gebaut) · A/B-Tests · großer Lasttest · die Arbeitsweise selbst (zuletzt im Audit 2026-11-02) · die ausgeschriebenen Anforderungen mit Zahlen ([AP-010](AP-010-nfa.md); die Zielwerte von hier fließen dort ein)

## Abnahmekriterien

- [x] Sirat hat die Zielwerte der Ziele 1 bis 7 und 10 bestätigt oder geändert (bestätigt am 2026-12-02, dazu den Vorschlag für Ziel 8)
- [x] Ausgangsmessung liegt unter [baseline-2026-12-02.md](../quality/baseline-2026-12-02.md)
- [x] Bericht unter [AUDIT-2026-12-02.md](../quality/AUDIT-2026-12-02.md): je Qualitätsziel Urteil gegen den Zielwert, Befunde mit Beleg, Vergleich mit 2026-11-12
- [x] Jede Probe der Tabelle ist gelaufen oder mit Grund als „nicht geprüft“ geführt
- [x] Angriffs-, Last- und Ausfallproben liefen nur gegen eine Wegwerf-Kopie, nicht gegen die Produktion
- [x] Befunde der Schwere Hoch und Kritisch sind von einem frischen Agenten gegengeprüft
- [ ] Prüflisten für Gerät und Pilot-Beobachtung liegen vor; Sirats Ergebnisse sind im Bericht nachgetragen oder als offen geführt
- [ ] Verbesserungsplan unter [PLAN-2026-12-02.md](../quality/PLAN-2026-12-02.md) ; Sirat hat am 2026-12-02 entschieden (Antworten im Plan), welche Befunde Arbeitspakete werden

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + Skill `quality-audit` | Ausgangsmessung, Steuerung, Bericht, Plan |
| 2 | Prüfer nach `quality-auditor` | Lese-Prüfung je Qualitätsziel, nur seit 2026-11-12 Neues voll, Rest als Nachverfolgung |
| 3 | `security-reviewer` + `tenant-isolation-guard` | Angriffsproben gegen die Wegwerf-Kopie |
| 4 | `silent-failure-hunter` | Ausfallproben und Rückspielen |
| 5 | `e2e-runner` + `a11y-architect` | Abnahme-Durchgang, freies Durchklicken, Messung der Antwortzeiten, Barrierefreiheit |
| 6 | Prüfer nach `quality-auditor` (Dimension Doku) | Doku gegen Code, Anleitungen, Inventar |
| 7 | Gegenprüfer nach `quality-verifier` | schwere Befunde bestätigen oder widerlegen |

## Schritte

1. Zielwerte mit Sirat festlegen.
2. Ausgangsmessung: Prüfkette dreimal, Abdeckung, Schwachstellen in Abhängigkeiten, Umfang. Datenbank-Tests laufen zentral und nie neben anderen Proben.
3. Lese-Prüfung parallel. Schwerpunkt ist, was seit dem letzten Audit dazukam: Betrieb und Sicherung, Druck-Modul, Angebote, Löschweg.
4. Proben nacheinander an einer Wegwerf-Kopie: Abnahme, Angriff, Ausfall, Stoßzeit, freies Durchklicken.
5. Rauchtest der Produktion, nur lesend und nur mit Sirats Ja.
6. Prüflisten für Gerät und Pilot an Sirat; Ergebnisse nachtragen.
7. Gegenprüfung, Bericht, Plan, Vorlage bei Sirat.

## Braucht von Sirat

Angefragt am 2026-12-02.

1. Freigegeben von Sirat am 2026-12-02, Gearbeitet wird im eigenen Arbeitsordner auf dem Zweig `docs/ap-198-qualitaetsaudit`, geprüft wird der Stand des Hauptzweigs vom 2026-12-02.
2. Zielwert für Ziel 3 beantwortet am 2026-12-02 (5 und 60 Minuten). Offen: Bestätigung der übrigen Zielwerte und des Vorschlags für Ziel 8.
3. Rauchtest gegen die Produktion: Ja am 2026-12-02, nur lesend und außerhalb der Öffnungszeit. Offen: die Uhrzeit.
4. Zeit am echten Tablet und Drucker für die Geräte-Liste, und ein Termin beim Piloten für die Beobachtung. Beide Listen stehen im Bericht. Termin laut Sirat vorerst offen.
5. Test-Browser nachladen: Ja am 2026-12-02, erledigt.
6. Die sieben Entscheidungen im Plan: beantwortet am 2026-12-02 bis auf den Termin.

## Ergebnis

Stand 2026-12-02, Paket noch offen. Drei Ziele verfehlt (1, 3, 10), zwei erreicht (2, 7), eines erreicht, soweit geprüft (4), drei nicht belegt (5, 6, 9), eines gemessen ohne Grenze (8). Vier Befunde der Schwere Hoch, keiner kritisch: Druckerausfall unbemerkt, kein Bon nach Änderung, Serververlust über 60 Minuten, Ernstfall-Anleitung fehlerhaft. Nicht gelaufen: Rauchtest Produktion, Geräte-Liste, Pilot-Beobachtung, Ende-zu-Ende und axe, Rückspielen, Löschweg zur Laufzeit. Umgesetzt wurde nichts.
