# AP-089 · Fehler im Betrieb sichtbar machen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-05 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Vorschlag Jarvis (Audit 2026-11-02, Q52)
- **Roadmap-Schritt:** vor dem ersten Internet-Betrieb
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 3.51 — Risiko: Serverfehler bleiben im Betrieb unbemerkt; gleiche Auslösebedingung wie AP-076
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich erfahren, wenn beim Piloten etwas schiefgeht, damit ich es vor dem Restaurant weiß.

## Einordnung

- **Berührt:** [FEST] Regel 8 (keine Personendaten in Logs) · [OFFEN] Q52
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Drossel über mehrere Instanzen (ADR 0036, erst bei Mehr-Instanz-Betrieb)

## Abnahmekriterien

- [ ] Sirats Entscheidung zu Q52 steht (Sentry EU oder eigene Lösung) und ist als ADR festgehalten
- [ ] Ein Serverfehler erreicht den gewählten Weg, nur mit IDs, ohne Personendaten; Test belegt das
- [ ] Der 500er-Weg des Fehler-Handlers ist getestet
- [ ] Lesewege der Übersicht sind gedrosselt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Entscheidungsvorlage Q52, ADR |
| 2 | `tdd-guide` | Tests zuerst |
| 3 | `security-reviewer` + `silent-failure-hunter` + `compliance-guard` | Prüfung |

## Braucht von Sirat

Sentry ja/nein/wann (neuer Unterauftragsverarbeiter); Code-Ansage.

## Ergebnis

Wird beim Abschluss ausgefüllt.
