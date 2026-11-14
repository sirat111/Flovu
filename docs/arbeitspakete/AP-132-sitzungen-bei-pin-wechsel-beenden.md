# AP-132 · Sitzungen bei PIN-Wechsel und Inhaber-Reset beenden

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-13 · **Zuletzt geändert:** 2026-11-13
- **Herkunft:** Vorschlag Jarvis (Qualitätsaudit AP-130, Workstream WS-04, Befund E4-03)
- **Roadmap-Schritt:** 1
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-12 (Wellen des Verbesserungsplans ohne Einzelfreigabe)
- **Phase:** Sichern
- **Rang:** 3.62 — Risiko: eine gekaperte Sitzung überlebt heute den Reset um bis zu 24 Stunden
- **Epic:** —
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** 2026-11-13

## Ziel

> Als Inhaber will ich, dass nach dem Neusetzen eines PINs und nach einem Inhaber-Reset alle laufenden Sitzungen der betroffenen Person sofort enden, damit ein übernommener Zugang wirklich zurückgeholt ist.

**Vorführung:** Test und `pnpm demo`: Nach dem Neusetzen des PINs wird eine vorher gültige Sitzung abgelehnt.

## Einordnung

- **Berührt:** [FEST] Regel 6 (Mandantentrennung, Zwei-Tenant-Test) · ADR 0025 (Sitzung, Gerät, PIN), ADR 0026 (Inhaber-Einladung und Reset)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Widerruf der übrigen Geräte beim Inhaber-Reset (Frage an Sirat), ansteigende PIN-Sperre (E4-02, in ADR 0025 verworfen)

## Abnahmekriterien

- [x] Nach `setStaffPin` ist jede zuvor offene Sitzung der Person ungültig
- [x] Nach dem Einlösen einer Reset-Einladung sind alle zuvor offenen Sitzungen des Inhabers ungültig
- [x] Sitzungen anderer Personen und anderer Restaurants bleiben unberührt (Zwei-Tenant-Test)
- [x] Das Beenden steht mit Grund im Sitzungs-Datensatz; kein `DELETE`
- [x] Eine Anmeldung mit dem alten PIN genau während des Wechsels hinterlässt keine gültige Sitzung (nach der Sicherheitsprüfung ergänzt)
- [x] `pnpm check` grün (2026-11-13: 8005 Unit-/Oberflächen-Tests, 3309 DB-Tests)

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
- [x] 2 · Testen zuerst — 13 neue Tests, 10 rot (altes Cookie weiter angenommen); nach der Sicherheitsprüfung 3 weitere zum Wettlauf, alle 3 rot
- [x] 3 · Bauen — alle neuen Tests grün, kein bestehender Test geändert, `pnpm demo` grün
- [x] 4 · Prüfen — `code-reviewer`, `security-reviewer`, `tenant-isolation-guard` ohne Vorwissen; Befund Wettlauf → zurück nach 2 und 3; Nachprüfung `security-reviewer`: Blocker keine
- [x] 5 · Verifizieren — `pnpm check` grün nach der Nacharbeit; keine neue Abhängigkeit
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am Tablet bestätigt am 2026-11-13

## Braucht von Sirat

- Vorführung bestätigen und PR mergen.
- Entscheidung: Sollen beim Inhaber-Reset auch die übrigen Geräte widerrufen und fremd angelegte Annahme-Personen deaktiviert werden? Heute bleibt beides bestehen (angefragt 2026-11-13).

## Ergebnis

Stand 2026-11-13, von Sirat bei der Vorführung bestätigt.

- **Entstanden:** Helfer `packages/core/src/end-user-sessions.ts`, Aufrufe in `set-staff-pin.ts` und `redeem-invitation.ts`, Zeilensperre `FOR SHARE` in `sign-in.ts`, Migration 0038 (vierter Beendigungsgrund `pin_reset`), vier neue Testdateien, Nachtrag in ADR 0025.
- **Geprüft:** Tests zuerst rot, dann grün; drei Prüfer ohne Blocker; `pnpm check` grün.
- **Nicht geprüft:** Was die Tablet-App zeigt, wenn eine laufende Sitzung mitten in der Arbeit endet. `pnpm demo` lief vor der Nacharbeit an `sign-in.ts`, danach nicht erneut. Der Snapshot der Migration ist von Hand abgeleitet, `pnpm db:generate` nicht gegengeprüft.
- **Restrisiko:** Mit mehreren registrierten Geräten ließe sich ein PIN-Wechsel durch überlappende Anmeldungen bis zum Sperr-Zeitlimit verzögern; er scheitert dann laut und ist wiederholbar.
- **Offen:** Demo-Schritt für den neuen Fall; die Frage oben.
