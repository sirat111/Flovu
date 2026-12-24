# AP-133 · Anmelde-Drossel gegen Flut mit unbekannten Geräte-Codes

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Vorschlag Jarvis (Qualitätsaudit AP-130, Workstream WS-05, Befunde E4-01 und E4-06)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-12 (Wellen des Verbesserungsplans ohne Einzelfreigabe)
- **Phase:** Sichern
- **Rang:** 3.63 — Risiko: eine anonyme Flut sperrt heute die Anmeldung aller Restaurants
- **Epic:** —
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-13

## Ziel

> Als Betreiber will ich, dass Anmeldeversuche mit unbekannten Geräte-Codes die Anmeldung bekannter Geräte nicht blockieren und abgelehnte Betreiber-Schlüssel auffallen, damit ein Angreifer ohne Zugang den Betrieb nicht stören kann.

**Vorführung:** Test: 10 000 Versuche mit unbekannten Codes, danach meldet sich ein bekanntes Gerät normal an.

## Einordnung

- **Berührt:** [FEST] Regel 8 (keine Personendaten in Logs) · ADR 0025 (Drossel der Anmeldung), `.claude/rules/security.md` (öffentliche Endpunkte haben Rate-Limits)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Limit am Netzrand und `trustProxy` (erst mit dem Internet-Betrieb, ADR 0035), ansteigende PIN-Sperre

## Abnahmekriterien

- [x] Versuche mit unbekannten Geräte-Codes verbrauchen das Budget bekannter Geräte nicht
- [x] Ein abgelehnter Betreiber-Schlüssel wird gedrosselt und erzeugt eine personenfreie Warnzeile, höchstens eine je Fenster
- [x] Bestehende Drossel-Tests bleiben unverändert grün
- [x] IPv6-Adressen zählen je /64 (nach der Sicherheitsprüfung ergänzt)
- [x] `pnpm check` grün (2026-11-13)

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
- [x] 2 · Testen zuerst — Entwurf durch `architect` ([entwurf-AP-133-anmelde-drossel.md](entwurf-AP-133-anmelde-drossel.md)); 24 neue Tests, 22 rot (6000 von 10 000 Flut-Versuchen erreichten die Datenbank); 8 weitere zur IPv6-Zählung, alle rot
- [x] 3 · Bauen — alle neuen Tests grün, kein bestehender Test geändert
- [x] 4 · Prüfen — `code-reviewer` und `security-reviewer` ohne Vorwissen, Blocker: keine; Hinweis IPv6 → zurück nach 2 und 3
- [x] 5 · Verifizieren — `pnpm check` grün nach der Nacharbeit; vier Ende-zu-Ende-Specs rund um die Anmeldung (124 Fälle) grün, kein Treffer an der neuen Grenze
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- Vorführung bestätigen und PR mergen.
- Werte bestätigen oder ändern: 120 je Minute und Quell-Adresse für die Anmelde-Wege, 10 je Minute für abgelehnte Betreiber-Schlüssel (angefragt 2026-11-13).

## Ergebnis

Stand 2026-11-13, von Sirat bei der Vorführung bestätigt.

- **Entstanden:** Zähler je Quell-Adresse in `apps/api/src/throttle.ts` (auch von `/health` genutzt), Stufe vor `/auth/login`, `/auth/people`, `/invitations/redeem`, Drossel und Warnzeile für abgelehnte Betreiber-Schlüssel, vier neue Testdateien, Nachtrag in ADR 0036.
- **Geprüft:** Tests zuerst rot, dann grün; zwei Prüfer ohne Blocker; `pnpm check` grün; vier Ende-zu-Ende-Specs grün.
- **Nicht geprüft:** der ganze Ende-zu-Ende-Lauf (rund 500 Fälle, alle von einer Adresse); die IPv6-Zählung über HTTP (nur als Unit-Test); ob die Tablet-App den Hinweis zur Wartezeit auswertet.
- **Restrisiko:** verteilte Flut aus rund 50 Quellen oder einem großen IPv6-Präfix; gemeinsame Adresse hinter NAT oder Proxy teilt sich das Budget. Abhilfe ist das Limit am Netzrand (ADR 0035).
- **Nebenbefund:** Im Server-Log des Ende-zu-Ende-Laufs steht mehrfach `dispatch_pass_failed` mit „Tabelle fehlt“, vermutlich während der Seed das Schema neu aufbaut. Ursache nicht untersucht; gehört zu WS-08.
