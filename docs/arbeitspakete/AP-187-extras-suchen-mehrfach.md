# AP-187 · Extras suchen und mehrere auf einmal ankreuzen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-22 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat (Rückmeldung aus dem Pilot)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-22 („kannst schon anfangen“, eigener Worktree)
- **Phase:** Sichern
- **Rang:** 2.955 — Nutzen: mehrere Extras am Telefon ohne wiederholtes Öffnen der Liste; Rückmeldung aus dem Pilot
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-22 · **Fertig am:** 2026-11-27

## Ziel

> Als Annahme will ich im Positionsblatt nach Extras suchen und mehrere nacheinander ankreuzen, damit ich „mit Salami, Pilzen und extra Käse“ in einem Zug aufnehme.

Heute ist die Extra-Auswahl eine Aufklappliste ohne Suche: Nach jeder Wahl schließt sie, für jedes weitere Extra öffnet die Annahme sie erneut und sucht von vorn. Danach bleibt die Liste offen, hat ein Suchfeld, und jedes Extra ist ein Kästchen zum An- und Abhaken.

**Vorführung:** Sirat öffnet am Tablet eine Pizza, tippt in die Suche, hakt drei Extras nacheinander an, ohne dass die Liste schließt, hakt eins wieder ab und sieht Zettel und Preis dazu passend — beim Anlegen und beim Ändern einer Bestellung.

## Einordnung

- **Berührt:** Regel 5 (Aufpreise nur zur Anzeige, Summe vom Server), ADR 0032 (Design-System), ADR 0040 (Vorschau = Speichern), WCAG 2.2 AA · kein [FEST]/[STACK]/[OFFEN] betroffen
- **Business Brain:** — (beim Sitzungsstart nicht erreichbar; Herkunft ist Sirats Festlegung im Pilot)
- **Nicht Teil dieses Pakets:** Extras-Pflege im Inhaber-Bereich; Extras in der Kombi-Auswahl; Änderungen an Server, Schema oder Preisen; Obergrenze von 10 Extras je Position

## Abnahmekriterien

- [x] Die Extras sind eine aufklappbare Liste im Aussehen des „Ohne“-Felds: zugeklappt nennt sie die Auswahl, aufgeklappt bleibt sie offen, bis die Annahme sie zuklappt (Sirat nach der ersten Vorführung, 2026-11-25)
- [x] Das Feld selbst ist die Suche: Ein Tipp darauf klappt die Liste auf, der Cursor steht in derselben Zeile, bei jeder Zahl von Extras; die Liste zeigt beim Tippen nur passende Extras, bei leerer Suche alle (Sirat nach der zweiten Vorführung, 2026-11-25)
- [x] Jedes Extra ist ein Kästchen mit Name und Aufpreis der gewählten Größe; An- und Abhaken wirkt sofort, die Liste bleibt offen und die Suche erhalten
- [x] Gewählte Extras bleiben sichtbar und abwählbar, auch wenn die Suche sie gerade nicht trifft
- [x] Bei 10 Extras lassen sich keine weiteren anhaken; der Grund steht da und wird angesagt
- [x] Ein Extra, das nicht mehr auf der Karte steht oder für die Größe keinen Preis hat, steht weiter markiert zum Abwählen da
- [x] „Alle“ bei mehreren Stücken: Ein Haken gilt für jedes Stück; ein gemischter Stand ist als solcher erkennbar
- [x] Gilt gleich beim Anlegen und beim Ändern einer Bestellung sowie für Teile einer Kombi
- [x] Bedienbar mit Finger und Tastatur; Tipp-Schutz der Blätter bleibt; axe ohne Befund
- [ ] Die Bildschirmtastatur verdeckt die Treffer nicht — nicht geprüft, nur am Tablet prüfbar; braucht Sirat
- [x] Prototyp `annahme-bestellung/` zeigt denselben Stand; `pnpm check` grün (zweimal, eine benannte Abweichung von Sirat akzeptiert)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-design-system`, `fluvo-accessibility` | Entwurf im Prototyp, Baustein wählen oder ergänzen |
| 2 | `planner` | Schritte von PR-Größe |
| 3 | `tdd-guide` + Skill `fluvo-offline-pwa` | Tests zuerst, dann Umsetzung im Positionsblatt |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfen ohne Vorwissen |
| 5 | `e2e-runner` | Ablauf am Tablet-Format |

## Schritte

Entwurf steht im Prototyp `annahme-bestellung/` (Positionsblatt) samt neuem Baustein `.checks`/`.check` in `bausteine.css`; `a11y-architect` hat ihn gegengelesen, Fokus-Lücke und Kontrastpaar sind behoben. Plan vom `planner` (2026-11-22), je Schritt ein PR, nur `apps/web-staff`:

1. Kästchen-Liste statt ×-Liste und Aufklappliste: jedes Extra `role="checkbox"`, An- und Abhaken über die bestehenden `onAddOption`/`onRemoveOption`; Grenze von 10 mit sichtbarem Grund; „nicht mehr auf der Karte“ und „kein Preis“ bleiben abhakbar; `closed-select.ts` bleibt für „Ohne“.
2. Suchfeld ab 7 Extras, Filter am Wortanfang (`normalizeSearchText`), „Schon gewählt“, Trefferzeile als Statusmeldung mit kurzer Ruhezeit; Fokus nach dem Abhaken einer verschwindenden Zeile auf der Überschrift.
3. „Alle“: gemischter Stand je Extra („bei n von m Stücken“), ein Tipp gleicht alle an; an der Grenze bleibt es bei alles oder nichts wie heute.

Nach zwei Vorführungen geändert (Sirat, 2026-11-25): kein eigenes Suchfeld ab 7 Extras, sondern das Feld selbst ist die Suche — siehe Abnahmekriterien 1 und 2.

Je Schritt Tests zuerst. Sieben Testdateien bedienen heute die Aufklappliste und ändern sich mit der Anforderung (position-sheet, pieces, tap-guard, announcements, removals, AmendPage.combo, Shell.sheet-history). Danach: Baustein im Claude-Design-System „flovu Fokus“ nachziehen, Prüfen, Verifizieren, Vorführung.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-22 („Ja, bau los“)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: `NewOrderPage.extras-search.test.tsx` neu, sechs bestehende Testdateien umgestellt; je Fassung zuerst rot (zuletzt 17 Fälle für das Feld als Suche)
- [x] 3 · Bauen — Feld selbst als Suche, bei jeder Zahl von Extras; Tests der Annahme, des Änderns und der Blatt-Historie grün (1417)
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `react-reviewer`, `a11y-architect` (ohne Vorwissen, je Fassung erneut), Blocker: keine; behoben: Abschnitt „Extras“ stand nach dem Stückwechsel doppelt; Aufklappen war für Vorleser stumm
- [x] 5 · Verifizieren — `security-reviewer` ohne Befund, `pnpm audit --prod` ohne Befund, Abdeckungsmessung nicht gelaufen (braucht die Umgebungsdatei); kein Pflicht-Testbereich berührt · die neun Ende-zu-Ende-Dateien zur Extras-Auswahl 148 von 148 grün (2026-11-26) · `pnpm check:throwaway` in drei Läufen nie ganz grün, jedes Mal an anderen, unberührten Tests (Standards je grün): 2026-11-26 Unit 4 rot, DB nicht gelaufen · 2026-11-27 Unit 13004 grün, DB 4771 grün und 3 Zeitüberschreiter (`printing-cloudprnt-throttle`, `streets-search-throttle`) · 2026-11-27 Unit 2 rot (`OwnerOffers.answers`, `onboard-pack-run`), DB nicht gelaufen · Vergleich: `OwnerOffers.answers` einzeln mit und ohne das Paket je 3 von 3 grün, also lastabhängig · zusammen mit AP-188 am 2026-11-27 zweimal ganz grün (Unit 13010, DB 4774), ein dritter Lauf rot nur an `OwnerOffers.answers`; diese eine Abweichung von Sirat akzeptiert am 2026-11-27 („Ja, PRs öffnen“)
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-27 („Passt so“, Feld als Suche in der echten App); `/handoff`, Doku nachgezogen

## Braucht von Sirat

- Freigabe und Code-Ansage: erteilt 2026-11-22. Plan freigegeben 2026-11-22.
- Soll „Ohne“ (Zutaten weglassen) dieselbe Bedienung bekommen? Der Baustein ist heute gleich gebaut (angefragt 2026-11-22).
- Wie viele Extras hat ein Gericht im Pilot ungefähr? Davon hängt ab, ob die Liste im Blatt steht oder ein eigenes Blatt braucht (angefragt 2026-11-22).

## Ergebnis

**Entstanden:** `apps/web-staff/src/new-order/ExtrasSection.tsx` (Feld als Suche mit Kästchen), eingebunden in `PositionSheet.tsx` für Anlegen, Ändern und Kombi-Teile; Baustein `.checks`/`.check` in `bausteine.css`; Prototyp `annahme-bestellung/` auf demselben Stand; Testhelfer `extras-list.test-support.ts` und `e2e/extras-liste.ts`. Kein ADR, keine Änderung an Server, Schema oder Preisen.

**Geprüft:** Tests der Annahme, des Änderns und der Blatt-Historie; neun Ende-zu-Ende-Dateien (148 von 148); `pnpm check:throwaway` zweimal grün; drei Prüfer ohne Vorwissen und `security-reviewer` ohne Blocker; Vorführung in der echten App.

**Nicht geprüft:** Bildschirmtastatur vor den Treffern, Ansage durch Vorleser und Fokus-Umriss im Sonnenlicht — nur am Tablet prüfbar. Abdeckungsmessung nicht gelaufen.

**Offen:**

- „0 Extras“ in der Trefferzeile, wenn nur gestrichene Extras am Gericht hängen
- Escape bei leerer Suche schließt das ganze Blatt
- Abschnitt und Kästchen-Gruppe heißen beide „Extras“; gesperrtes Kästchen ohne eigene Regel für das Windows-Kontrastdesign
- Baustein `.checks`/`.check` im Claude-Design-System „flovu Fokus“ nachziehen
- Fragen an Sirat unter „Braucht von Sirat“ sind unbeantwortet

**Folge-Pakete:** AP-188 (Prüfkette verlässlich); Ende-zu-Ende-Tests, die auch im Ausgangsstand rot sind, als eigenes Paket.
