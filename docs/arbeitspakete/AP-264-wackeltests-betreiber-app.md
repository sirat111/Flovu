# AP-264 · Zwei Tests der Betreiber-App ohne zufälliges Rot

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Vorschlag Jarvis (ein Test fiel in einem großen Lauf einmal durch)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — nur Tests; von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.954142 — Notwendigkeit: zufälliges Rot hält fertige Arbeit auf und stumpft ab
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-28

## Ziel

> Als Betreiber will ich, dass ein roter Test immer einen echten Fehler meldet, damit ich Rot ernst nehme und nichts Fertiges liegen bleibt.

React führt Effekte erst nach dem Zeichnen aus. Zwei Tests warteten auf den sichtbaren Text und prüften dann sofort etwas, das erst der Effekt oder die Antwort des Servers bringt: den Fokus auf der Meldung und die Ansage neuer Preise.

Dazu ein Browser-Test der Restaurant-App („Neustart ohne Netz und ohne Stand“): Er löschte den gespeicherten Stand, während die App noch lief. Kam ihre nächste Kopie erst danach an, war der Stand wieder da. Jetzt wird beim Neustart gelöscht, vor dem ersten Skript der App.

**Vorführung** (nur bei Code): nichts zu sehen, die App ändert sich nicht.

## Einordnung

- **Berührt:** nichts
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Änderungen an der App.

## Abnahmekriterien

- [x] Mit künstlich verzögerten Effekten (15, 40 und 120 ms) bestehen alle Tests der Betreiber-App; vorher fielen genau diese zwei durch.
- [x] Dieselbe Probe über alle Tests der Restaurant-App: kein weiterer Fall.
- [x] Keine Erwartung ist schwächer geworden. Eine war zu lasch (sie bestand auch ohne Fokuswechsel) und ist jetzt genau.
- [x] `pnpm check` grün.
- [x] Browser-Test mit erzwungen später Antwort: vorher rot, jetzt grün.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `code-reviewer` | Prüfen die Tests noch dasselbe Verhalten? |

## Schritte

1. Effekte in einer Wegwerf-Kopie künstlich verzögern und alle betroffenen Tests finden.
2. Die Tests auf das warten lassen, was sie prüfen.

## Arbeitszyklus

- [x] 1 · Planen — Freigabe des Programms am 2026-12-23
- [x] 2 · Testen zuerst — beide Tests mit verzögerten Effekten rot
- [x] 3 · Bauen — 424 Tests der Betreiber-App grün, mit und ohne Verzögerung
- [x] 4 · Prüfen — `code-reviewer` ohne Vorwissen: keine Blocker, keine Erwartung schwächer
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün: 22.104 Tests und 8.552 Datenbank-Tests
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-28 bestätigt; nichts vorzuführen, Beleg sind die grünen Prüfungen bei GitHub

## Braucht von Sirat

- Nichts mehr.
