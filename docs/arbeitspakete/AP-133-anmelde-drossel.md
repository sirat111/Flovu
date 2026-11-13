# AP-133 · Anmelde-Drossel gegen Flut mit unbekannten Geräte-Codes

- **Status:** freigegeben
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Vorschlag Jarvis (Qualitätsaudit AP-130, Workstream WS-05, Befunde E4-01 und E4-06)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-12 (Wellen des Verbesserungsplans ohne Einzelfreigabe)
- **Phase:** Planen
- **Rang:** 3.63 — Risiko: eine anonyme Flut sperrt heute die Anmeldung aller Restaurants
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich, dass Anmeldeversuche mit unbekannten Geräte-Codes die Anmeldung bekannter Geräte nicht blockieren und abgelehnte Betreiber-Schlüssel auffallen, damit ein Angreifer ohne Zugang den Betrieb nicht stören kann.

**Vorführung:** Test: 10 000 Versuche mit unbekannten Codes, danach meldet sich ein bekanntes Gerät normal an.

## Einordnung

- **Berührt:** [FEST] Regel 8 (keine Personendaten in Logs) · ADR 0025 (Drossel der Anmeldung), `.claude/rules/security.md` (öffentliche Endpunkte haben Rate-Limits)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Limit am Netzrand und `trustProxy` (erst mit dem Internet-Betrieb, ADR 0035), ansteigende PIN-Sperre

## Abnahmekriterien

- [ ] Versuche mit unbekannten Geräte-Codes verbrauchen das Budget bekannter Geräte nicht
- [ ] Ein abgelehnter Betreiber-Schlüssel wird gedrosselt und erzeugt eine personenfreie Warnzeile, höchstens eine je Fenster
- [ ] Bestehende Drossel-Tests bleiben unverändert grün
- [ ] `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Umsetzer-Agent im TDD-Ablauf, Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst, dann Code |
| 2 | `code-reviewer`, `security-reviewer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |
| 3 | Jarvis | `pnpm check` |

## Schritte

1. Tests schreiben (rot).
2. Umsetzen, bis sie grün sind.
3. Prüfen, verifizieren, Pull Request.

## Arbeitszyklus

- [x] 1 · Planen — Plan aus dem Audit (WS-05, Befunde E4-01 und E4-06); Sirat hat die Wellen am 2026-11-12 ohne Einzelfreigabe angesagt
- [ ] 2 · Testen zuerst —
- [ ] 3 · Bauen —
- [ ] 4 · Prüfen —
- [ ] 5 · Verifizieren —
- [ ] 6 · Vorführen und Sichern —

## Braucht von Sirat

- Vorführung bestätigen und PR mergen.

## Ergebnis

—
