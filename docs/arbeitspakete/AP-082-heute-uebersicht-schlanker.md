# AP-082 · Heute und Übersicht schlanker: weniger Text, Symbole

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-03 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Befund Sirat beim Prototyp-Vergleich (2026-11-03) und systematischer Abgleich
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-03: Abgleich-Pakete ohne weitere Freigabe bauen, committen, PR
- **Phase:** 6 abgeschlossen · PR #63
- **Rang:** 2.892 — Nutzen: Seiten auf einen Blick lesbar; abgeschnittener Text ist ein sichtbarer Fehler
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-03 · **Fertig am:** 2026-11-04

## Ziel

> Als Annahme-Kraft will ich Heute und Übersicht auf einen Blick erfassen, damit ich im Stress nicht lesen muss.

Auf „Heute“ ist „11 Bestellungen, neueste zuerst“ am Rand abgeschnitten (Verdacht: Tabelle mit runden Ecken schneidet die Beschriftung, am Browser bestätigen). Dazu weniger Text, dafür Symbole, nach dem Muster aus AP-079. Erst im Prototyp zeigen, dann bauen.

**Vorführung:** Prototyp-Stand ansehen, dann Heute und Übersicht am Tablet: nichts abgeschnitten, weniger Text, alles Wichtige bleibt als Wort für Vorleser erreichbar.

## Einordnung

- **Berührt:** [STACK] ADR 0032, ADR 0044 · Skill `fluvo-design-system`
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Live-Meldung (AP-067), Tagesabschluss-Hinweis

## Abnahmekriterien

- [x] Der Text über der Tabelle auf „Heute“ ist vollständig lesbar, mit Test.
- [x] Zeilen und Kopf tragen weniger Text; Symbole haben einen zugänglichen Namen und ersetzen kein Wort, das nur so erkennbar wäre.
- [x] Aus dem Abgleich mit erledigt: Spaltenreihenfolge der Übersicht wie im Prototyp, Leerzustand „Alles im Fluss“, Verlauf oben im Blatt auf „Heute“, Ort statt nur PLZ, Stornieren-Blatt nennt Adresse, Name und Summe.
- [ ] Neu laden gemäß Sirats Entscheidung (siehe „Braucht von Sirat“). — der Knopf steht weiter da; eine Entscheidung ist nicht festgehalten, die Annahme lädt seit AP-067 auch von selbst nach; braucht Sirat
- [x] Blatt auf „Heute“ zeigt offline kein folgenloses „Erneut versuchen“ (wie die Übersicht).
- [x] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt. — Fotovergleich „Heute“ und Übersicht, Übergabe 2026-11-04; Abweichung im Ergebnis
- [x] `pnpm check` grün, `pnpm test:e2e` grün; Sirat hat die Vorführung bestätigt. — siehe Phase 5 und 6

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Plan |
| 2 | Skills `fluvo-design-system`, `fluvo-accessibility` | Bausteine, Barrierefreiheit |
| 3 | `tdd-guide` | Tests zuerst, Umsetzung |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Folgt in Phase 1 (`planner`).

## Arbeitszyklus

- [x] 1 · Planen — Punkte aus dem Prototyp-Abgleich festgelegt; Sirat 2026-11-03: Abgleich-Pakete ohne weitere Freigabe bauen
- [x] 2 · Testen zuerst — Tests zuerst rot, zuletzt die Ansage des Leerzustands (`expected [ '', '', '', '' ] to include 'Alles im Fluss…'`)
- [x] 3 · Bauen — Tests grün. Abgeschnittene Beschriftung kam von `overflow: hidden` samt runden Ecken an der Tabelle; jetzt sitzen die Ecken an den Zellen
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `a11y-architect`, `compliance-guard` ohne Vorwissen, Blocker: keine, Muss: keine. Übernommen: Leerzustand wird angesagt, ohne den Fokus zu nehmen; drei kleine Vereinheitlichungen
- [x] 5 · Verifizieren — `pnpm check` grün (4293 Unit/Web, 1423 DB), `pnpm test:e2e` 436 grün, `pnpm audit --prod` ohne Funde, `security-reviewer` ohne Blocker und Muss; Abdeckung 54 % nur Unit-Projekt, kein Maß für diese Scheibe; keine Pflicht-Testbereiche berührt
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung am 2026-11-04 am Tablet gemacht und ist einverstanden

## Braucht von Sirat

Angefragt 2026-11-03: **Neu laden.** Sirat will den Knopf auf der Übersicht entfernen, früher war er seine Entscheidung (AP-066), im Prototyp gibt es ihn nicht. Ohne Knopf und ohne AP-067 lädt die Liste nur beim Öffnen, nach eigenen Befehlen, bei Rückkehr in den Tab und nach einem Ausfall neu. Eine Bestellung von einem anderen Gerät erschiene dann erst später.

## Ergebnis

Stand 2026-11-03: gebaut und verifiziert; vorgeführt am 2026-11-04.

**Für die Vorführung, Entscheidung bei Sirat:**

- „Neu laden“ bleibt, bis Sirat entschieden hat. Empfehlung von Jarvis: Knopf entfernen, Liste lädt alle 30 Sekunden still neu, auch auf „Heute“.
- In der Spalte „Quittieren“ steht die Bestellart wie im Prototyp nur für Vorleser. Sehende können Lieferung und Abholung dort nicht unterscheiden, ohne das Blatt zu öffnen.
- Im Detail steht der Ort statt der PLZ, sobald ein Ortsteil vorliegt, wie im Prototyp.

**Benannte Abweichung:** Die Symbole gibt es nur in der App; der Prototyp wurde nicht nachgezogen, obwohl das Paket „erst im Prototyp zeigen“ vorsah.

**Am Gerät offen:**

- Vorleser: Ansage des Leerzustands, auch nach einem Ausfall (dann hört man die Rückkehr und den Satz nacheinander), Tabelle als Tabelle, Suchfeld-Beschreibung.
- Kontrast im Sonnenlicht, Windows-Kontrastdesign, 200 % Zoom, Graustufen.
- Am Handy (360 px) prüfen, ob die untere Leiste die letzte Filterzeile verdeckt; war schon vorher so.

**Bleibt bei einem späteren Reporting zu beachten:** Das Storno-Blatt zeigt Adresse oder Name. Kommt je ein Fehler-Reporting mit Bildschirminhalt, muss diese Zeile maskiert werden.
