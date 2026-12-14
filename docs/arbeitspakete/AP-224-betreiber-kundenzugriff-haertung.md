# AP-224 · Betreiber-Bereich: Zugriff auf den Kundenbetrieb härten (S3)

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-14 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 5.63 — Risiko: ein gekapertes Betreiber-Konto erreicht jedes Restaurant
- **Epic:** AP-205
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich einen Zugriff sichtbar beenden können und sicher sein, dass er auch bei Störungen endet, damit ein gekapertes Konto wenig Schaden anrichtet.

Baut auf [AP-222](AP-222-betreiber-kundenzugriff.md) und [AP-223](AP-223-betreiber-kundenzugriff-schreiben.md) auf. Die erneute Code-Abfrage und „ein Restaurant gleichzeitig“ liegen schon in AP-222.

**Vorführung** (nur bei Code): `pnpm serve:betreiber:throwaway`, hineingehen, „Verlassen“ drücken; Sirat landet auf der Kundenseite und sieht das Ende in beiden Protokollen.

## Einordnung

- **Berührt:** [FEST] Regel 6 · [STACK] ADR 0075, ADR 0071 · [OFFEN] Q116, Q112
- **Business Brain:** wie AP-222
- **Nicht Teil dieses Pakets:** mehrere Betreiber-Konten oder mehrere Programm-Instanzen (ADR 0075 „Wann neu bewerten“)

## Abnahmekriterien

- [ ] „Verlassen“ beendet den Zugriff, schreibt das Ende in beide Protokolle und führt zurück auf die Kundenseite
- [ ] Verhalten beim Notweg des Betreiber-Zugangs (ADR 0071) ist festgelegt und getestet
- [ ] Jedes Ende ohne Zutun (Ablauf, Neustart) hinterlässt einen Protokoll-Eintrag oder ist als Lücke benannt
- [ ] Läuft die Betreiber-Sitzung von selbst ab, endet auch der Zugriff im Restaurant (heute lebt er bis zu seinem eigenen Ablauf weiter)
- [ ] `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect` | Schritte, Verhalten beim Notweg |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `code-reviewer`, `security-reviewer`, `silent-failure-hunter`, `react-reviewer`, `a11y-architect` | Prüfen |

## Schritte

1. „Verlassen“ in der Restaurant-App.
2. Notweg und Ende ohne Zutun.
3. Meldung an den Wächter bei Auffälligkeit, falls Sirat sie will.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Planfreigabe und Code-Ansage, sobald AP-223 fertig ist.

## Ergebnis

Offen.
