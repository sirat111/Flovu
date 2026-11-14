# AP-131 · Prüfkette härten: Zeitlimits, Abdeckung, Größenbremse

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-12 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Vorschlag Jarvis (Qualitätsaudit AP-130, Workstream WS-02)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-12 (Wellen des Verbesserungsplans ohne Einzelfreigabe)
- **Phase:** Sichern
- **Rang:** 3.61 — Notwendigkeit: Sicherheitsnetz vor allen weiteren Workstreams des Verbesserungsplans
- **Epic:** —
- **In Arbeit seit:** 2026-11-12 · **Fertig am:** 2026-11-13

## Ziel

> Als Gründer will ich, dass `pnpm check` auch unter Last verlässlich ist, die Testabdeckung regelmäßig gemessen wird und übergroße Funktionen nicht weiter wachsen, damit die folgenden Verbesserungen auf einem tragfähigen Netz stehen.

Nur Konfiguration der Werkzeuge, kein Produktcode.

**Vorführung:** `pnpm check` grün; `pnpm test:coverage` zeigt Zahlen für Backend und Tablet-App; eine absichtlich zu große Funktion lässt `pnpm lint` scheitern.

## Einordnung

- **Berührt:** [STACK] Qualitätswerkzeuge (ADR 0028) — keine neue Abhängigkeit · [OFFEN] Q34 (Abdeckung über alle Testprojekte)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Zerlegen der großen Komponenten (WS-11), Tests in der CI parallelisieren, Lint-Cache (verworfen: typbasierte Regeln können mit Cache veraltete Ergebnisse liefern)

## Abnahmekriterien

- [x] Alle drei Testprojekte haben ein höheres Zeitlimit (20 s Test, 30 s Hook; auch `unit`, weil dort die Grenzregel-Gegenproben kippten); kein Test wurde geändert oder übersprungen
- [x] `pnpm test:coverage` misst alle drei Testprojekte über Backend und Tablet-App und hat Schwellen knapp unter dem gemessenen Stand
- [x] ESLint begrenzt Komplexität und Funktionslänge im Quellcode; die heutigen Ausreißer sind je Datei auf ihrem Wert eingefroren
- [x] Ein Test belegt die Gegenprobe: eine neue zu große oder zu verzweigte Funktion wird gemeldet
- [x] `pnpm check` grün (2026-11-13: 8019 Unit-/Oberflächen-Tests, 3293 DB-Tests, 661 s)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Plan (aus dem Audit) |
| 2 | Umsetzer-Agent | Gegenprobe-Test zuerst, dann Konfiguration |
| 3 | `code-reviewer` | Prüfung ohne Vorwissen |
| 4 | Jarvis | `pnpm check` |

## Schritte

1. Gegenprobe-Test für die Größenbremse schreiben (rot).
2. ESLint-Regeln mit eingefrorenen Ausreißern.
3. Zeitlimits und Abdeckungs-Konfiguration in `vitest.config.ts`, Skript `test:coverage`.
4. Abdeckung einmal messen, Schwellen setzen, `docs/entwicklung.md` nachziehen, Q34 schließen.

## Arbeitszyklus

- [x] 1 · Planen — Plan aus dem Audit (WS-02); Sirat hat die Wellen am 2026-11-12 ohne Einzelfreigabe angesagt
- [x] 2 · Testen zuerst — `tools/lint-limits/lint-limits.test.mjs`, 4 von 14 Fällen rot, weil die Regeln fehlten
- [x] 3 · Bauen — 14 von 14 grün, Lint mit eingefrorener Liste ohne Meldung
- [x] 4 · Prüfen — `code-reviewer` ohne Vorwissen, Blocker: keine
- [x] 5 · Verifizieren — `pnpm check` grün; keine neue Abhängigkeit, kein Produktcode berührt
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- Vorführung bestätigen und PR mergen.

## Ergebnis

Stand 2026-11-13, von Sirat bei der Vorführung bestätigt.

- **Entstanden:** `tools/lint-limits/` (Grenzen, eingefrorene Liste, Mess-Skript, Gegenprobe-Test), Anpassungen in `eslint.config.mjs`, `vitest.config.ts`, `package.json` (`test:coverage`), `docs/entwicklung.md`; Q34 erledigt.
- **Größenbremse:** Komplexität 20, Funktionslänge 150 Zeilen; 62 Dateien eingefroren, Werte dürfen nur sinken.
- **Abdeckung, erstmals über alle Testprojekte:** Zeilen 95,46 % · Zweige 88,74 % · Funktionen 96,28 % · Anweisungen 93,46 %. Schwellen: 94 / 87 / 95 / 92.
- **Bewusste Grenzen:** Schwellen gelten für die Gesamtsumme, nicht je Bereich (schwächste Bereiche: `apps/web-staff/src/outage` 82,75 %, `amend` 84,52 % Zeilen). Lint-Cache verworfen. Die Schwellen sind nach dem Eintragen noch nicht in einem eigenen Abdeckungslauf geprüft.
- **Folge:** Zerlegen der großen Komponenten (WS-11 des Verbesserungsplans) senkt die eingefrorenen Werte.
