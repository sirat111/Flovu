# AP-260 · Vertragsformular: keine alten Preise im Augenblick der neuen Preisliste

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Vorschlag Jarvis (gefunden beim Suchen eines Wackeltests)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-24
- **Phase:** Vorführen und Sichern
- **Rang:** 2.954166 — Risiko: ein Vertrag könnte mit den Preisen der alten Preisliste angelegt werden
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-28

## Ziel

> Als Betreiber will ich, dass ein Vertrag immer die Preise der Preisliste bekommt, die zu seinem Tag gehört, damit kein Kunde einen falschen Preis im Vertrag stehen hat.

Ein anderes „Gültig ab“ lädt die Preisliste dieses Tages. Zwischen ihrer Ankunft und dem Zeichnen lag ein Augenblick, in dem ein Klick noch den alten Stand traf: Ein angehaktes Modul schrieb die alten Preise über die neuen, und „Fassung anlegen“ schickte die alten Preise für den neuen Tag ab. Der Hinweis nannte dabei schon die neue Preisliste.

**Vorführung** (nur bei Code): Das Formular verhält sich sichtbar wie vorher; der Fehler lag in wenigen Tausendstelsekunden und lässt sich von Hand nicht vorführen. Beleg sind die beiden Tests.

## Einordnung

- **Berührt:** nichts Festes; Preise bestätigt weiter der Betreiber im Formular.
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** andere Formulare. Durchgesehen: Die Preisliste der Betreiber-App zeigt den Stand eines Tages nur an und rechnet nicht damit weiter.

## Abnahmekriterien

- [x] Ein Modul, das im Augenblick der Ankunft angehakt wird, bekommt den Preis der neuen Preisliste; die übrigen Preise bleiben die neuen.
- [x] „Fassung anlegen“ im selben Augenblick schickt für den neuen Tag nie die Preise der alten Liste.
- [x] Beide Tests waren auf dem alten Code rot, ohne feste Wartezeit.
- [x] `pnpm check` grün.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `code-reviewer` | Fehler, Regeln, Einfachheit |
| 2 | `react-reviewer` | Zeichnen, Fokus, Ansagen |

## Schritte

1. Zwei Tests, die genau zwischen Antwort und Zeichnen klicken.
2. Die Antwort sofort zeichnen (`flushSync` in `use-contract-form.ts`).

## Arbeitszyklus

- [x] 1 · Planen — Sirat hat freigegeben am 2026-12-24
- [x] 2 · Testen zuerst — beide Tests rot: `11,11` statt `12,12` im Feld, `1111` statt `1212` im gesendeten Vertrag
- [x] 3 · Bauen — alle 60 Tests des Formulars grün
- [x] 4 · Prüfen — `code-reviewer` und `react-reviewer`, beide ohne Vorwissen: keine Blocker
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün: 21.871 Tests und 8.538 Datenbank-Tests
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-28 bestätigt; nichts vorzuführen, Beleg sind die grünen Prüfungen bei GitHub

## Braucht von Sirat

- Nichts mehr.
