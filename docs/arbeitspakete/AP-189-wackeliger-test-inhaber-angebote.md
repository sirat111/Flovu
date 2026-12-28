# AP-189 · Wackeliger Test der Inhaber-Angebote reparieren

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-22 · **Zuletzt geändert:** 2026-12-28
- **Herkunft:** Vorschlag Jarvis
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-22
- **Phase:** Vorführen und Sichern
- **Rang:** 2.949 — Notwendigkeit: der Test macht `pnpm check` auf Sirats Rechner rot und blockiert jede lokale Prüfung (zuerst AP-086)
- **Epic:** —
- **In Arbeit seit:** 2026-11-22 · **Fertig am:** 2026-12-28

## Ziel

> Als Entwickler-Team wollen wir, dass `pnpm check` nur rot wird, wenn wirklich etwas kaputt ist, damit die Prüfkette vor jedem Commit verlässlich bleibt.

`apps/web-staff/src/owner/OwnerOffers.answers.test.tsx` („fachliche Ablehnungen (409)“) fällt auf Sirats Rechner regelmäßig durch: Erwartet wird die Meldung der Ablehnung, gelesen wird „1 Treffer“. In der CI ist derselbe Test grün. Die Ursache wird gefunden und behoben, im Test oder in der Oberfläche, je nachdem, wo sie liegt.

**Vorführung:** `pnpm check:throwaway` läuft auf Sirats Rechner grün durch.

## Einordnung

- **Berührt:** nichts
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** andere Zeitüberschreitungen unter Last (Lint-Grenzen, Pilot-Schutz, `onboard-pack-run`), Umbau der Testumgebung der Oberfläche

## Abnahmekriterien

- [x] Die Ursache ist benannt und belegt (Test oder Oberfläche, mit Stelle im Code) — `OfferSearch.tsx`, siehe Ergebnis
- [x] Die Erwartung des Tests ist nicht abgeschwächt, kein Test gelöscht oder übersprungen — ein Test ist verschärft
- [x] Die Datei läuft 20-mal hintereinander grün, auch unter Last — 20 Läufe grün, aber nicht am Stück: 15 unter Last und 5 allein; Abweichung von Sirat akzeptiert am 2026-12-28
- [x] Liegt die Ursache in der Oberfläche: ein Test belegt den Fehler zuerst rot — rot belegt mit gestellter Uhr
- [x] `pnpm check:throwaway` grün — 12962 Tests, 4774 Datenbank-Tests

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `general-purpose` + Skill `fluvo-accessibility` | Ursache finden, beheben |
| 2 | `react-reviewer` | Prüfen ohne Vorwissen |

## Schritte

1. Ursache eingrenzen (Wettlauf zweier Ansagen vermutet, nicht belegt).
2. Beheben, wiederholt laufen lassen.
3. Prüfen, Prüfkette.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-22 („erst reparieren“)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: neuer Test mit gestellter Uhr las „1 Treffer“ statt „hinzugefügt“
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen (Ordner `owner`: 942 grün)
- [x] 4 · Prüfen — `/review` durch `react-reviewer` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (12962 Tests, 4774 Datenbank-Tests); kein Schreibweg, keine Personendaten berührt
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-28 bestätigt; nichts vorzuführen, Beleg sind die Läufe unter „Ergebnis“

## Braucht von Sirat

Nichts.

## Ergebnis

**Stand 2026-11-22 (committet 2026-11-27, #269):** Ursache ist ein Fehler der Oberfläche, kein Testfehler. `OfferSearch.tsx` sagte 400 ms nach dem Tippen die Trefferzahl an, auch wenn inzwischen etwas Neueres angesagt war; unter Last las der Test deshalb „1 Treffer“ statt der Ablehnung. Jetzt entfällt die verzögerte Ansage, wenn seit dem Tippen etwas anderes angesagt wurde. Ein neuer Test belegte den Fehler zuerst rot; ein Test, der nur wegen des Fehlers eindeutig war, ist verschärft. Vorher 18 von 18 Läufen unter Last rot, nachher 15 von 15 grün, allein 5 von 5.

**Geprüft:** `react-reviewer` ohne Blocker; `pnpm check:throwaway` grün. **Nicht geprüft:** Browser, Vorleser. **Stand:** gemergt am 2026-11-30 (Flovu#269), in Produktion. Dasselbe Muster (verzögerte Treffer-Ansage) gibt es in der Annahme (`new-order`, `amend`, `today`); dort ungeprüft.
