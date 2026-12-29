# AP-283 · Telefon-KI: geprüfte Fassung und Ausfall-Meldung

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-25 · **Zuletzt geändert:** 2026-12-29
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Vorführen und Sichern
- **Rang:** 2.93969 — Risiko: Ohne feste Fassung und schnelle Ausfall-Meldung hört der erste echte Gast womöglich etwas Ungeprüftes, oder die KI schweigt einen Abend lang unbemerkt
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-25 · **Fertig am:** 2026-12-29

## Ziel

> Als Betreiber will ich, dass jeder Gast genau die geprüfte Fassung der Telefon-KI hört und ein Ausfall mich in Minuten erreicht, damit ich echte Anrufe zulassen kann.

Der Server nennt je Anruf Agent und Fassung, kennt den Weg zurück zur vorigen Fassung, meldet einen Ausfall des Anbieters in höchstens 30 Minuten und nimmt nach dem Tagesabschluss keine Bestellung mehr an.

**Vorführung:** An der Attrappe: Fassung 2 veröffentlichen, Anruf bekommt Fassung 2; mit einem Befehl zurück auf Fassung 1, der nächste Anruf bekommt Fassung 1. Dazu der Satz im Abschluss-Dialog.

## Einordnung

- **Berührt:** [STACK] Telefon-Anbieter hinter Adapter (ADR 0067, 0068), Meldeweg (ADR 0060) · [OFFEN] Q4, Q15, Q83, Q121, Q122 bleiben offen
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Ablauf, Texte und Prüfliste der Vorlage, Vorlesen und Gericht-/Adressprüfung (AP-284); feste Fassung an der Rufnummer selbst (AP-203); jeder Zugriff auf das echte Konto beim Anbieter

## Abnahmekriterien

- [x] Die Antwort vor dem Abheben nennt Agent und zuletzt geprüfte, veröffentlichte Fassung, auch bei neuerem Entwurf oder abgebrochenem Abgleich; ohne solche Fassung nimmt der Notfall-Agent an, und es kommt eine Meldung
- [x] Ein Befehl stellt die vorige veröffentlichte Fassung wieder her; danach geht nichts von selbst live
- [x] Ein Ausfall des Anbieters meldet sich in höchstens 30 Minuten, ein einzelner Aussetzer nicht
- [x] Nach dem Tagesabschluss gilt das Restaurant vor dem Abheben und in der Öffnungs-Auskunft als geschlossen; der Abschluss-Dialog sagt es
- [x] Ein Anruf-Ende ohne Zeit gibt seinen Platz in der Flut-Bremse frei
- [x] Eine zu langsame Entscheidung hinterlässt eine Logzeile und eine Meldung
- [x] Gescheiterte Anrufe, die nur der Anbieter kennt, werden gezählt und einmal je Lauf gemeldet
- [x] Vor dem Abheben gehen nur Angaben hinaus, die die Vorlage benutzt
- [x] Unbekannte Zusatztexte beim Anbieter fallen bei der Gegenprobe auf
- [x] Zwei-Tenant-Tests für jede neue Abfrage; volle Prüfkette grün; Prüfer ohne Blocker

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-voice`, `fluvo-multi-tenant`, `fluvo-testlauf` | Regeln beim Bauen |
| 2 | `code-reviewer`, `silent-failure-hunter`, `tenant-isolation-guard`, `database-reviewer`, `compliance-guard` | Prüfen ohne Vorwissen |

## Schritte

1. Veröffentlichte Fassungen merken (Migration), Fassung je Rolle lesen, in Entscheidung und Antwort nennen.
2. Befehl `pnpm voice:restore-agent`; danach veröffentlicht nur ein Mensch, mit eigener Ansage.
3. Probe beim Anbieter alle fünf Minuten mit eigener Ausfall-Regel und Meldung.
4. Abgeschlossener Geschäftstag zählt in der Öffnungs-Auskunft des Kerns wie geschlossen; Satz im Dialog.
5. Die fünf kleinen Lücken.
6. Nachträge in ADR 0068, 0067 und 0060, Notfallplan, Skill.

## Arbeitszyklus

- [x] 1 · Planen — Ziel, Umfang und Grenzen im Auftrag; Sirat hat das Programm am 2026-12-23 freigegeben
- [x] 2 · Testen zuerst — je Punkt rot belegt, auch für die Korrekturen aus der Prüfung; Ausnahme: das Lesen von `rolled_back` erst unter der Zeilensperre (Rennen im Mikrosekundenbereich, nicht nachgestellt)
- [x] 3 · Bauen — gezielte Tests grün
- [x] 4 · Prüfen — fünf Prüfer ohne Vorwissen, offene Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün auf `main` 4ea2cea1: 23.273 und 8.671 Tests. Der Lauf davor hatte einen roten Test außerhalb dieses Pakets (`App.owner-area.test.tsx`, offener Verlaufsschritt); allein dreimal grün, die Korrektur liegt bei AP-279. Nach dem Einmischen von `main` 42ff60aa nur Typen, Regeln und 1.886 betroffene Tests, alle grün. Abdeckung nicht eigens gemessen
- [x] 6 · Vorführen und Sichern — von Sirat am 2026-12-29 ohne Vorführung abgeschlossen; nicht geprüft: echtes Gespräch bei Retell, die Testanrufe laufen gesammelt in AP-192 (V7)

## Braucht von Sirat

- Die Vorführung.
- Einen Testanruf, bevor echte Gäste anrufen (Ergebnis, „Ungeprüft“).

## Ergebnis

- **Feste Fassung:** Die Antwort vor dem Abheben nennt Agent und veröffentlichte Version (`override_agent_version`). Ohne veröffentlichte Version nimmt der Notfall-Agent an, gemeldet als `agent_unpublished` bzw. `agent_missing`. Die Logzeile `voice.call_inbound` nennt die Version.
- **Rückweg:** `pnpm voice:restore-agent --tenant <ID>` geht eine veröffentlichte Version des Bestell-Agenten zurück (Tabelle `voice_agent_publications`, Migration 0074). Danach geht nichts von selbst live, und `voice:publish-agent` ersetzt sie nur mit `--replace-restored`.
- **Ausfall:** Probe alle 5 Minuten, Meldung nach 10 bis 15 Minuten (`server.voice_provider_down`), Erinnerung alle 6 Stunden. Ein einzelner Aussetzer und Drosselung melden nichts.
- **Tagesabschluss:** zählt für Telefon und Öffnungs-Auskunft wie geschlossen; der Abschluss-Dialog sagt es.
- **Kleine Lücken:** alle fünf geschlossen (Abnahmekriterien 5 bis 9).
- **Doku:** Nachträge in ADR 0060, 0064, 0067, 0068 (angenommen, Sirat 2026-12-25), Notfallplan Fall K, `entwicklung.md`, Datenwörterbuch, Skill.

**Prüfer ohne Vorwissen** (`code-reviewer`, `silent-failure-hunter`, `compliance-guard`, `database-reviewer`, `tenant-isolation-guard`): kein Fehler, der sperrt; ein fehlender Zwei-Restaurant-Test ergänzt, die wichtigen Befunde behoben.

### Ungeprüft, braucht einen Testanruf

1. **Fassung:** Die Doku von Retell sagt nicht, welche Version ohne `override_agent_version` gilt und was bei einer unbekannten geschieht. Klärung: Version 1 veröffentlichen, einen neueren Entwurf abgleichen, ohne ihn zu veröffentlichen, anrufen und in der Anrufliste `agent_version` ablesen. Erwartet: 1.
2. **Rückweg am echten Konto:** nach `voice:restore-agent` noch einmal anrufen; erwartet ist die frühere Version.
3. **Gegenprobe und Ausfall-Probe** liefen nur an der Attrappe. Schreibt Retell in ein flovu unbekanntes Feld von sich aus mehrere Wörter, sperrt die Gegenprobe das Veröffentlichen (`verify_mismatch`, ohne den Namen des Felds).

### Reste

- Fassung fest an der Rufnummer selbst, für den Fall, dass flovu nicht antwortet (AP-203).
- Ob Retell in der Anrufliste auch Anrufe ohne Beginn führt oder zu gescheiterten eine Dauer nennt, ist offen; solche Minuten fehlen dann.
- Der Ausfall-Wächter sieht die Verwaltung von Retell, nicht die Leitung (Notfallplan Fall K).
- `retell-ai/flow/bestellung/funktionen.md` nennt noch die früheren Variablen vor dem Abheben.
- Migrationsnummer 0074 gehört diesem Paket; AP-282 und AP-269 erzeugen ihre danach neu.
- Ein künftiger Löschweg für Restaurants muss `voice_agent_publications` vor `voice_agent_syncs` leeren.
