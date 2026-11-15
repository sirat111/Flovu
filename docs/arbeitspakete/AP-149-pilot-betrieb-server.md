# AP-149 · Pilot-Betrieb: Server, Domain, Auslieferung, Sicherung

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-14
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 2.938 — Notwendigkeit: ohne Server im Internet erreicht der Drucker im Restaurant das System nicht
- **Epic:** —
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-14

## Ziel

> Als Betreiber will ich wissen, wo und wie fluvo für den Piloten läuft, damit Tablet und Drucker im Restaurant ein System erreichen, das gesichert ist und nach einem Absturz von selbst wieder startet.

Am Ende steht eine Entscheidungsvorlage für Sirat und, nach seiner Entscheidung, ein ADR samt Folge-Paketen für die Einrichtung. Die Folge-Pakete stehen als Epic [AP-151](AP-151-pilot-betrieb-einrichten.md) bereit (vorgeschlagen, 2026-11-14). Dieses Paket richtet nichts ein und berührt kein Konto.

## Einordnung

- **Berührt:** [STACK] Briefing §4 Hosting (Hetzner Deutschland, Docker, Coolify oder Kamal, tägliche getestete Sicherungen) · [ADR 0035](../decisions/0035-betriebsschale-auslieferung-https-csp-logger.md) (Status „vorgeschlagen“) · [OFFEN] Q87 (Sicherung), Q52 (Fehler-Sichtbarkeit und Härtung vor dem Internet-Betrieb) · Befunde E5-01, E5-03, E5-04 und E4-01 (Limit am Netzrand) aus dem [Qualitätsaudit](../quality/AUDIT-2026-11-12.md), Workstream WS-07 des [Verbesserungsplans](../quality/PLAN-2026-11-12.md)
- **Business Brain:** Herkunft der Architektur (`@Technische Architektur`); keine Annahme mit Status berührt
- **Nicht Teil dieses Pakets:** Konto anlegen, Server mieten, Domain kaufen, etwas ausliefern; Löschfristen (Q10, Anwalt); Fehlerüberwachung durch einen neuen Dienst (Q52, eigene Entscheidung)

## Abnahmekriterien

- [x] Entscheidungsvorlage liegt unter `docs/decisions/` als ADR-Entwurf (Status „vorgeschlagen“) und nennt je Frage zwei bis drei Wege mit Folgen in Alltagssprache
- [x] Behandelt sind: Ort des Servers, Datenbank auf demselben Server oder als verwalteter Dienst, Auslieferung (Coolify oder Kamal), Domain und Zertifikat für Tablet und Drucker, Geheimnisse je Umgebung, Sicherung mit Rückspiel-Prüfung und zweitem Ort (Q87), Neustart und Sonde auf `/api/health`, Limit am Netzrand
- [x] Jeder neue externe Dienst ist als Unterauftragsverarbeiter benannt und steht als Frage in `docs/open-questions.md`
- [x] Die Vorlage hält beide Antworten zu Q87 offen (Ort und Rhythmus als Einstellung)
- [x] Gegengelesen durch `security-reviewer` und `compliance-guard`
- [x] Sirat hat entschieden; Folge-Pakete für die Einrichtung sind angelegt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Entwurf der Vorlage aus Briefing, ADR 0035, Audit und Betriebsdoku |
| 2 | `security-reviewer`, `compliance-guard` | Gegenlesen |
| 3 | Jarvis | Fragen an Sirat in Alltagssprache, Folge-Pakete |

## Schritte

1. Stand lesen: Briefing §4, ADR 0035, `docs/entwicklung.md` (Betrieb, Pilot-Datenbank), Q87, Q52, Audit E5.
2. Vorlage als ADR-Entwurf schreiben.
3. Gegenlesen, Lücken schließen.
4. Sirat vorlegen, Entscheidung festhalten, Folge-Pakete anlegen.

## Braucht von Sirat

- Entscheidung zu den Fragen der Vorlage (angefragt, sobald sie vorliegt).
- Später, außerhalb dieses Pakets: Konto beim Hoster und eine Domain; der Hoster gehört als Unterauftragsverarbeiter auf die Liste für den Anwalt.

## Ergebnis

[ADR 0059](../decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md), angenommen von Sirat am 2026-11-14 (alle elf Empfehlungen). Gegengelesen von `security-reviewer` und `compliance-guard`; ihre Befunde stehen in der ADR und als Abnahmekriterien in AP-152 bis AP-159 und AP-088. Die Einarbeitung wurde nicht erneut gegengelesen. Folge-Pakete: Epic [AP-151](AP-151-pilot-betrieb-einrichten.md). Offen: Anbieter für Sicherungsspeicher und Wächter, Rhythmus (Q87), Domain (Q60), Fragen an Anwalt und Steuerberaterin (Q87, Q90), Zertifikat am Drucker testen.
