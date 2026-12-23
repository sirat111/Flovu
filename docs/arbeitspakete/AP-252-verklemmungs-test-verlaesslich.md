# AP-252 · Verklemmungs-Test des Umbaus: kein zufälliges Rot mehr

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-23 · **Zuletzt geändert:** 2026-12-23
- **Herkunft:** Vorschlag Jarvis (Fund im Image-Lauf 51311085238 auf `main`)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — Auftrag vom 2026-12-23 (nur Testcode, kein Produktcode)
- **Phase:** —
- **Rang:** 2.95414 — Notwendigkeit: zufälliges Rot hält den Merge-Wächter auf und verhindert auf `main` das Bauen der Images (ADR 0018)
- **Epic:** —
- **In Arbeit seit:** 2026-12-23 · **Fertig am:** 2026-12-23

## Ziel

> Als Sirat will ich, dass der Test zur Verklemmung beim Datenbank-Umbau nur dann rot wird, wenn der Umbau sich falsch verhält, damit grüne Pull Requests von selbst durchlaufen und nach dem Merge ein Image entsteht.

Eine Verklemmung heißt: Zwei Sitzungen warten gegenseitig aufeinander, und die Datenbank bricht eine davon ab. Der Test will den Fall sehen, in dem es den Umbau trifft. Bisher entschied die Geschwindigkeit des Rechners, wen es trifft.

**Vorführung:** Sirat sieht drei Läufe: alter Test mit künstlicher Verzögerung (rot), neuer Test mit derselben Verzögerung (grün), neuer Test mit absichtlich falschem Umbau-Läufer (rot).

## Einordnung

- **Berührt:** Testregeln (`.claude/rules/testing.md`: keine Abhängigkeit von der Uhrzeit, kein roter Test wird passend gemacht) · kein [FEST]/[STACK]/[OFFEN] betroffen
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets:** das Verhalten des Umbau-Läufers; Tests mit festen Zeitobergrenzen (siehe Ergebnis)

**Ursache.** PostgreSQL prüft je Wartevorgang genau einmal auf eine Verklemmung, eine Sekunde (`deadlock_timeout`) nach Beginn des Wartens; wer den geschlossenen Kreis findet, bricht sich selbst ab. Im alten Test wartete der Umbau zuerst. Griff die zweite Sitzung erst nach mehr als einer Sekunde zu, war die Prüfung des Umbaus schon ohne Befund vorbei. Dann fand die zweite Sitzung den Kreis, wurde abgebrochen, und der Umbau lief durch.

**Weg.** Die Reihenfolge ist umgedreht: Der Umbau schließt den Kreis als Letzter. Seine Testmigration wartet zwischen den beiden Tabellen an einer dritten, dem Tor. Es öffnet erst, wenn die zweite Sitzung laut Uhr der Datenbank drei Prüffristen lang gewartet hat; ihre einzige Prüfung ist dann vorbei. Verworfen: `deadlock_timeout` der zweiten Sitzung hochsetzen — das darf nur ein Superuser; den Test wiederholen, bis es passt — verdeckt die Ursache.

## Abnahmekriterien

- [x] Ursache nachgestellt: alter Test mit 1,5 s Verzögerung vor dem Zugriff der zweiten Sitzung rot, mit derselben Meldung und demselben 40P01 wie in der CI
- [x] Neuer Test mit derselben Verzögerung grün; ebenso mit 3 bis 4 s Pause vor jedem Schritt
- [x] Aussage erhalten: 40P01 wird wie die Sperrfrist gemeldet, nichts ist angewendet. Gegenprobe: Behandelt der Läufer 40P01 nicht mehr so, wird der Test rot
- [x] Nach Tests mit derselben Annahme gesucht
- [x] Kein Produktcode geändert; nichts übersprungen, gelockert oder bloß wiederholt
- [x] `pnpm check:throwaway` grün am 2026-12-23
- [x] CI grün am 2026-12-23, gemergt mit [Flovu#379](https://github.com/sirat111/Flovu/pull/379)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, Skill `fluvo-testlauf` | Ursache nachstellen, Ablauf umbauen; wenige Zeilen Testcode |
| 2 | `code-reviewer`, `database-reviewer` (ohne Vorwissen) | gleiche Aussage wie vorher? Sperrlogik richtig? |

## Schritte

1. Alten Test mit Verzögerung rot zeigen.
2. Ablauf umdrehen, mit derselben Verzögerung grün zeigen, Gegenprobe.
3. Tests mit derselben Annahme suchen.
4. Prüfen lassen, dann einmal `pnpm check:throwaway` hinter der Wartehilfe.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag mit Ziel und Abnahmekriterien vom 2026-12-23
- [x] 2 · Testen zuerst — alter Test mit Verzögerung rot: `expected { ok: true, applied: 2 } to deeply equal { ok: false, error: 'lock_timeout' }`
- [x] 3 · Bauen — neuer Ablauf grün, ganze Testdatei grün (89 Tests)
- [x] 4 · Prüfen — `code-reviewer` und `database-reviewer` ohne Vorwissen, Blocker: keine; zwei Hinweise umgesetzt (sauberes Aufräumen nach einem Abbruch, größerer Abstand vor dem Öffnen des Tors)
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (21.176 Unit- und Oberflächen-, 8.503 Datenbank-Tests); keine Abhängigkeit geändert; `pnpm audit` und Abdeckungslauf nicht gefahren
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-23; keine eigene Übergabe-Notiz, Skills unverändert

## Braucht von Sirat

- Commit, Push und Pull Request — angesagt 2026-12-23
- Vorführung — bestätigt 2026-12-23

## Ergebnis

Geändert sind `packages/db/test/migrate-database.db.test.ts` und die Testmigration `packages/db/__fixtures__/migrator/deadlock/0001_alter_both.sql`.

**Suche nach derselben Annahme:** kein weiterer Test hängt davon ab, welche Sitzung PostgreSQL bei einer Verklemmung abbricht. Vier Tests im Kern (`combo-`, `menu-item-move-`, `offer-commands-` und `offer-maintenance-concurrency`) prüfen das Gegenteil, nämlich dass keine entsteht; dort ist gleich, wen es träfe.

**Restrisiko:** Der Test wird nur noch dann zu Unrecht rot, wenn der Datenbank-Prozess der zweiten Sitzung nach Ablauf seiner Frist weitere zwei Sekunden stillsteht, während alles andere weiterläuft, oder wenn der Testaufbau länger als 25 Sekunden braucht. Ganz ausschließen ließe sich das Erste nur mit Superuser-Rechten.

**Nicht geändert, andere Annahme:** Drei Tests verlangen eine feste Höchstdauer und könnten auf einem sehr langsamen Rechner rot werden: zwei in derselben Datei (Sperrfrist, unter 5 s) und einer in `apps/api/test/live-stream-routes.db.test.ts` (unter 3 s). Rot aus diesem Grund ist bisher nicht beobachtet.
