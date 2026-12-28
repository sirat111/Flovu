# AP-266 · Prüfung überlanger Rufnummern beschleunigt

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Vorschlag Jarvis (Fund der Sicherheitsprüfung zu AP-262)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.954143 — Nutzen: ungültige Eingaben sofort ablehnen
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-28

## Ziel

> Als Betreiber will ich, dass der Server eine unsinnig lange Rufnummer sofort ablehnt, damit eine Prüfung nie unnötig Zeit kostet.

Zu lange Nummern lehnte der Server schon immer ab. Jetzt wächst die Dauer dieser Prüfung nur noch mit der Länge der Eingabe. Welche Nummern gelten, bleibt gleich.

**Vorführung** (nur bei Code): nichts zu sehen, gültige und ungültige Nummern verhalten sich wie bisher.

## Einordnung

- **Berührt:** nichts
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** andere Regeln für Rufnummern.

## Abnahmekriterien

- [x] Eine Eingabe mit 100.000 Zeichen wird für beide Rufnummern des Restaurants ohne spürbare Wartezeit abgelehnt.
- [x] Alte und neue Regel entscheiden gleich: alle 2.396.745 Texte bis sieben Zeichen aus den vorkommenden Zeichenarten verglichen, kein Unterschied.
- [x] `pnpm check` grün.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `code-reviewer` | Gilt wirklich noch dieselbe Regel, und ist sie jetzt schnell? |

## Schritte

1. Je ein Test für beide Nummern, der eine überlange Eingabe schickt.
2. Muster so fassen, dass jeder Text auf höchstens eine Weise passt.

## Arbeitszyklus

- [x] 1 · Planen — Freigabe des Programms am 2026-12-23
- [x] 2 · Testen zuerst — beide Tests rot: über der Zeitgrenze
- [x] 3 · Bauen — 105 Tests der beiden Dateien grün, beide neuen in wenigen Millisekunden
- [x] 4 · Prüfen — `code-reviewer` ohne Vorwissen: keine Blocker; am ganzen Schema mit 200.000 Zeichen höchstens 4 ms
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün: 22.160 Tests und 8.552 Datenbank-Tests
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-28 bestätigt; nichts vorzuführen, Beleg sind die grünen Prüfungen bei GitHub

## Braucht von Sirat

- Nichts mehr.
