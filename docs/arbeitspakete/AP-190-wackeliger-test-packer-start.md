# AP-190 · Wackeliger Test des Packers reparieren

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-27 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Vorschlag Jarvis
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-27
- **Phase:** Vorführen und Sichern
- **Rang:** 2.9495 — Notwendigkeit: der Test macht `pnpm check` auf Sirats Rechner rot, danach laufen die Datenbank-Tests nicht mehr; blockiert den Commit von AP-086
- **Epic:** —
- **In Arbeit seit:** 2026-11-27 · **Fertig am:** 2026-12-28

## Ziel

> Als Entwickler-Team wollen wir, dass `pnpm check` nur rot wird, wenn wirklich etwas kaputt ist, damit die Prüfkette vor jedem Commit verlässlich bleibt.

`apps/api/test/onboard-pack-run.test.ts` („ends with 1 and its own message when the reader of the pipe is gone“) läuft in der vollen Prüfkette in seine Zeitgrenze von 20 Sekunden, am 2026-11-27 in vier von sechs Läufen. Allein gestartet ist er grün. Die Ursache wird gefunden und behoben, ohne die Erwartung des Tests abzuschwächen.

**Vorführung:** `pnpm check:throwaway` läuft auf Sirats Rechner grün durch.

## Einordnung

- **Berührt:** nichts
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** andere Zeitüberschreitungen unter Last (Lint-Grenzen, Pilot-Schutz), Startzeit der übrigen Betreiber-Skripte

## Abnahmekriterien

- [x] Die Ursache ist benannt und belegt (mit Stelle im Code und Messung)
- [x] Die Erwartung des Tests ist nicht abgeschwächt, kein Test gelöscht oder übersprungen
- [x] Ein Test belegt die unnötig geladene Datenbank zuerst rot
- [x] `pnpm check:throwaway` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Ursache messen, beheben (vier Dateien, wenige Zeilen) |
| 2 | `code-reviewer` | Prüfen ohne Vorwissen |

## Schritte

1. Messen, ob der Test hängt oder nur langsam ist.
2. Start des Packers verbilligen, Zeitgrenze des einen Tests passend setzen.
3. Prüfen, Prüfkette.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-27 („Ja, reparieren“)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: der Packer lud `@fluvo/db` und `@fluvo/db/maintenance`
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen (beide Dateien: 19 grün)
- [x] 4 · Prüfen — `/review` durch `code-reviewer` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (13117 Tests, 4881 Datenbank-Tests); kein Schreibweg, keine Personendaten berührt
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-28 bestätigt; nichts vorzuführen, Beleg ist die grüne Prüfkette

## Braucht von Sirat

Nichts.

## Ergebnis

**Stand 2026-11-27 (committet 2026-11-27, #269):** Der Test hängt nicht, er ist langsam. Er startet den Packer als eigenen Prozess, und dessen Start kostet reine Rechenzeit: allein 1,7 Sekunden, unter künstlicher Volllast 47 Sekunden, bei immer richtigem Ergebnis. Mehr als die Hälfte davon entfiel auf das Datenbank-Paket, das der Packer über `ops-process.ts` mitlud, obwohl er keine Datenbank braucht. Jetzt liegen die Ausgabe-Hilfen in `apps/api/ops/ops-output.ts` ohne weitere Pakete; der Packer startet allein in 1,1 Sekunden. Die eigene Zeitgrenze des Tests (60 Sekunden) und das Beenden eines hängenden Packers kommen aus AP-188 auf `main`; beides ergänzt sich.

**Geprüft:** `code-reviewer` ohne Blocker; `pnpm check:throwaway` grün, ein voller Lauf. **Nicht geprüft:** Warum der Test erst am 2026-11-27 so oft kippte, ist nicht belegt; mehrere volle Läufe hintereinander. **Hinweise der Prüfung:** Der Test zur Datenbank erkennt nur Importe mit einfachen Anführungszeichen im Ordner `ops`, kein nachträgliches Laden. **Stand:** gemergt am 2026-11-30 (Flovu#269), in Produktion. Die Prüfkette lief am 2026-12-02 dreimal hintereinander grün.
