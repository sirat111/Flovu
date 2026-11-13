# AP-132 · Sitzungen bei PIN-Wechsel und Inhaber-Reset beenden

- **Status:** in Arbeit
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Vorschlag Jarvis (Qualitätsaudit AP-130, Workstream WS-04, Befund E4-03)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-12 (Wellen des Verbesserungsplans ohne Einzelfreigabe)
- **Phase:** Testen zuerst
- **Rang:** 3.62 — Risiko: eine gekaperte Sitzung überlebt heute den Reset um bis zu 24 Stunden
- **Epic:** —
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** —

## Ziel

> Als Inhaber will ich, dass nach dem Neusetzen eines PINs und nach einem Inhaber-Reset alle laufenden Sitzungen der betroffenen Person sofort enden, damit ein übernommener Zugang wirklich zurückgeholt ist.

**Vorführung:** Test und `pnpm demo`: Nach dem Neusetzen des PINs wird eine vorher gültige Sitzung abgelehnt.

## Einordnung

- **Berührt:** [FEST] Regel 6 (Mandantentrennung, Zwei-Tenant-Test) · ADR 0025 (Sitzung, Gerät, PIN), ADR 0026 (Inhaber-Einladung und Reset)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Widerruf der übrigen Geräte beim Inhaber-Reset (Frage an Sirat), ansteigende PIN-Sperre (E4-02, in ADR 0025 verworfen)

## Abnahmekriterien

- [ ] Nach `setStaffPin` ist jede zuvor offene Sitzung der Person ungültig
- [ ] Nach dem Einlösen einer Reset-Einladung sind alle zuvor offenen Sitzungen des Inhabers ungültig
- [ ] Sitzungen anderer Personen und anderer Restaurants bleiben unberührt (Zwei-Tenant-Test)
- [ ] Das Beenden steht mit Grund im Sitzungs-Datensatz; kein `DELETE`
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

- [x] 1 · Planen — Plan aus dem Audit (WS-04, Befund E4-03); Sirat hat die Wellen am 2026-11-12 ohne Einzelfreigabe angesagt
- [ ] 2 · Testen zuerst —
- [ ] 3 · Bauen —
- [ ] 4 · Prüfen —
- [ ] 5 · Verifizieren —
- [ ] 6 · Vorführen und Sichern —

## Braucht von Sirat

- Vorführung bestätigen und PR mergen.

## Ergebnis

—
