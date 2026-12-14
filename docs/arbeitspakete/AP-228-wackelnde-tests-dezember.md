# AP-228 · Vier wackelnde Tests reparieren

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-14 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Vorschlag Jarvis (Funde aus AP-217 bis AP-221)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-12-14 (nur Testcode, sofern die Ursache nicht im Produktcode liegt)
- **Phase:** —
- **Rang:** 2.9541 — Notwendigkeit: zufälliges Rot hält jedes Paket auf und verdeckt echte Fehler
- **Epic:** —
- **In Arbeit seit:** 2026-12-14 · **Fertig am:** 2026-12-14

## Ziel

> Als Sirat will ich, dass Rot in der Prüfung immer „hier ist etwas kaputt“ heißt, damit kein echter Fehler als Zufall abgetan wird.

**Vorführung:** Die vier Tests laufen unter Last mehrfach hintereinander grün.

## Einordnung

- **Berührt:** ADR 0028 (eine Prüfkette), Testregeln
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** die Tests aus [AP-188](AP-188-pruefkette-verlaesslich.md)

| Test | Ursache | Korrektur im Test |
|---|---|---|
| `orders-preview.db.test.ts` | verbotene Postleitzahl stand zufällig in der Antwortdauer im Log (CI-Lauf 43965483913) | Suche über den vorhandenen Helfer `searchableFor` |
| `register-replay-restore.db.test.ts` | zählte auch Einträge anderer Testdateien im gemeinsamen Löschregister | vergleicht nur Einträge des eigenen Restaurants |
| `print-watch-pass.db.test.ts` | Dauer wächst mit der Zahl der Restaurants, bis 18,3 s bei 20 s Grenze | eigene Grenze 120 s für diesen einen Fall |
| `OrdersView.address.test.tsx`, zwei Fälle | wartete nicht auf `historySettled()` | wartet jetzt |

## Abnahmekriterien

- [x] Für jeden Test ist die Ursache belegt: Testfehler, zu knappe Zeitgrenze oder echter Fehler im Produktcode
- [x] Kein Test prüft danach weniger; eine geänderte Zeitgrenze ist am Test begründet
- [x] Liegt die Ursache im Produktcode, entscheidet Sirat über das weitere Vorgehen
- [x] Jeder Test läuft unter Last mehrfach grün; `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` | Ursachen messen, Tests reparieren |
| 2 | `silent-failure-hunter`, `code-reviewer` | echter Fehler oder Testfehler? prüft kein Test weniger? |

## Schritte

1. Jeden Test einzeln und unter Last wiederholen, Ursache belegen.
2. Reparieren, Gegenprobe, Pull Request.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-14
- [x] 2 · Testen zuerst — drei der vier mit echtem Rot nachgestellt, der Drucker-Test nur knapp unter der Grenze
- [x] 3 · Bauen — je 14 DB-Läufe grün, Oberfläche 0 von 900 rot
- [x] 4 · Prüfen — `code-reviewer` ohne Vorwissen, Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-14 (17.127 Unit-, 6.917 Datenbank-Tests); `pnpm audit --prod`: drei Meldungen (zwei mittel, eine niedrig), keine neue Abhängigkeit
- [x] 6 · Vorführen und Sichern — Sirat hat das Ergebnis am 2026-12-14 bestätigt; Doku nachgezogen

## Braucht von Sirat

Nur noch das Mergen.

## Ergebnis

Keine Ursache lag im Produktcode.

**Offen:** `voice-retell-escalation.db.test.ts` wackelt unter Last ebenfalls. Die Ursache ist am Code gelesen: Unbekannter Agent und Fristablauf teilen sich eine App mit 20 ms Frist. Die Datei gehört zum Rückruf-Zettel ([AP-221](AP-221-voice-rueckruf-zettel.md)) und wird dort geändert.
