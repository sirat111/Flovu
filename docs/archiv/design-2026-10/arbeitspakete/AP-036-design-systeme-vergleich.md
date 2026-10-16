# AP-036 · Drei Design-Systeme im Vergleich: fluvo, Impeccable, UI UX Pro Max

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-16 · **Zuletzt geändert:** 2026-10-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** K10
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 4.17 — Risiko: klärt vor der ersten Oberflächen-Scheibe, ob das bestehende Design-System (AP-028/AP-031) die besten Entwürfe liefert
- **Epic:** —
- **In Arbeit seit:** 2026-10-16 · **Fertig am:** 2026-10-16

## Ziel

> Als Gründer will ich drei Design-Systeme mit derselben Aufgabe gegeneinander testen, damit ich mit dem System in die erste Oberfläche gehe, das nachweislich die besten Ergebnisse liefert.

Neben dem bestehenden System **A (fluvo, AP-028/AP-031)** entstehen zwei eigenständige Systeme, die je einer offenen Quelle möglichst getreu folgen: **B nach Impeccable** (Paul Bakaus, Apache-2.0) und **C nach UI UX Pro Max** (nextlevelbuilder, MIT). Dann erstellt `ui-designer` mit jedem System denselben Screen, und Sirat vergleicht die Ergebnisse, ohne zu wissen, welches System welchen Entwurf erzeugt hat.

## Einordnung

- **Berührt:** [FEST] ohne Schulung bedienbar, BYOD/PWA · ADR 0027 (Design-Framework) — A bleibt bis zur Entscheidung gültig · K10
- **Für alle drei gleich (nicht Teil des Vergleichs):** WCAG 2.2 AA, Ziele ≥ 48 px, alle Zustände (leer, laden, offline, abgelehnt, Fehler), hell und dunkel, Fachverhalten aus K1 (FA-05, FA-12, FA-17), keine Beträge aus dem Client
- **Business Brain:** `@Branding fluvo` (Logo, Markenfarbe) — nur gelesen
- **Nicht Teil dieses Pakets:** Code, `tokens.css`, Änderungen an System A, Website-Screens, Fahrer/Küche

## Abnahmekriterien

- [x] System B liegt im Impeccable-Format vor (`PRODUCT.md`, `DESIGN.md`, `design.json`, Surface Brief Annahme): Tokens hell/dunkel mit Kontrastnachweis, Verbotskatalog, Prüfverfahren
- [x] System C liegt im UI-UX-Pro-Max-Format vor (`MASTER.md` + Seiten-Override Annahme): Stil, Palette, Schrift, UX-Regeln, Prüfliste vor Auslieferung, mit Fundstelle in den Quelldaten
- [x] Herkunft und Lizenz je System vermerkt (Apache-2.0 bzw. MIT), nichts wörtlich in langen Passagen übernommen
- [x] Ein Test-Auftrag steht fest (Screen, Fälle, Bewertungsbogen) und ist für alle drei Systeme wortgleich
- [x] Je System ein Entwurf des Test-Screens als Artboard, jeweils von einem frischen `ui-designer` ohne Kenntnis der anderen Systeme
- [x] Je Entwurf eine Prüfung durch `a11y-architect` und eine unabhängige Kritik nach demselben Bogen
- [x] Blindvergleich mit Sirat (Entwürfe als X/Y/Z), Ergebnis und Entscheidung festgehalten; bei Wechsel ADR-Nachtrag zu 0027

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + Auswertungen der beiden Repos | Quelle für B und C, Test-Auftrag und Bewertungsbogen |
| 2 | `ui-designer` (zweimal, frisch) | System B und System C schreiben, je nur mit seiner Quelle |
| 3 | `a11y-architect` | Kontraste und Ziele von B und C nachrechnen, bevor getestet wird |
| 4 | `ui-designer` (dreimal, frisch) | denselben Test-Screen je System entwerfen, ohne Wissen über die anderen |
| 5 | `a11y-architect` + unabhängiger Kritiker | jeden Entwurf nach demselben Bogen prüfen |
| 6 | Jarvis mit Sirat | Blindvergleich, Entscheidung; `architect` (ADR) und `doc-updater` bei Wechsel |

## Schritte

1. Ablage `docs/konzept/oberflaechen/varianten/b-impeccable/` und `c-uiuxpromax/`, je mit `HERKUNFT.md` (Quelle, Version, Lizenz).
2. System B und C schreiben lassen (parallel), danach Kontrastprüfung.
3. Test-Auftrag festlegen: Vorschlag „Bestellung von Hand aufnehmen" (Annahme-Handgerät, Touch-Dichte) mit festen Fällen: Standard, Pflichtwahl fehlt, außerhalb Liefergebiet, offline, dunkel.
4. Drei Entwürfe erzeugen, prüfen, als X/Y/Z mischen.
5. Blindvergleich mit Sirat, Ergebnis sichern.

## Braucht von Sirat

- ~~Freigabe~~ — erteilt 2026-10-16 (Auftrag Sirat).
- ~~System C rein getreu oder mit Hebel?~~ — **mit Hebel** (Profil Kiosk/Logistik fürs Personal), Sirat 2026-10-16.
- ~~Test-Screen?~~ — **Bestellung von Hand aufnehmen**, Sirat 2026-10-16.

**Abweichung Team (Jarvis, 2026-10-16):** Statt `ui-designer` arbeiten neutrale Agenten (`general-purpose`), weil `ui-designer` die Regeln von System A fest eingebaut hat und den Vergleich verfälschen würde. Die Entwurfsaufträge sind für alle drei Systeme wortgleich, nur die Systemquelle wechselt.

## Ergebnis

**Ergebnis 2026-10-16:** System B (Impeccable) wird Basis, A Archiv, C eingestellt; Annahme auf Tablet; neuer Entwurfsablauf → **ADR 0030** (Nachtrag in 0027), weiter in **AP-012**.

**Verlauf:**
- System B und C geschrieben; `a11y-architect`: beide ohne Blocker, alle Kontraste nachgerechnet.
- Drei Entwürfe nach `varianten/test-auftrag.md`, je von einem frischen Agenten nur mit seinem System; Schriften eingebettet; gemischt als X/Y/Z.
- Blind-Kritik (`varianten/kritik-blind-2026-10-16.md`): **Y 33/40 · X 30/40 · Z 30/40**; alle 9 Zustände in allen drei, fachlich richtig.
- Blind-Barrierefreiheit: alle drei Note 4, keine Blocker; X nutzt Attrappen statt echter Eingabefelder, Z ein Kleintext bei 4,3:1.
- **Runde 2 Tablet (Auftrag Sirat 2026-10-16):** Gerät Android-Tablet 11 Zoll (Beispiel Galaxy Tab A9+), 1280 × 800 quer; Auftrag `varianten/test-auftrag-tablet.md`. Je System ein frischer Agent, Ausgangspunkt sein eigener Handgerät-Entwurf; gleiche X/Y/Z-Zuordnung. Alle drei mit 9 Artboards, Schriften eingebettet; ein Befund: in einem Entwurf ragt der Hauptknopf auf einem Artboard 3 px über den Rand (nicht korrigiert, um keinen Entwurf zu bevorzugen). Tablet-Entwürfe noch nicht von Kritiker/`a11y-architect` geprüft.
- **Sirats Wertung 2026-10-16:** **X vor Y vor Z**. Auflösung: **X = System B (Impeccable)**, Y = System A (fluvo bisher), Z = System C (UI UX Pro Max). Blind-Kritik dagegen: Y 33 · X 30 · Z 30.
- **Sirats Urteil:** als Design „erst mal okay", aber allen fehlt Vibe, Geschmack, Modernität, zu trocken.
- **Sirats Entscheidung Gerät:** Tablet statt Handgerät für die Annahme (→ Q53).
- **Folgearbeit:** Skills `fluvo-ui-design`/`fluvo-design-system`, Agent `ui-designer` und `/design` verweisen noch auf System A und sind vor der ersten AP-012-Runde auf B umzustellen; Druckweg mit Tablet neu klären (AP-002, Q53).
- **Neuer Ablauf (Sirat):** Wireframes Seite für Seite im Design-Werkzeug, beginnend mit der ersten Seite mit allen Bereichen; Sirat gibt je Seite einen ausdrücklichen Prompt, Jarvis liefert **drei Vorschläge**, Sirat wählt einen.

Arbeitsmaterial (nicht im Repo): Auswertungen der beiden Repos im Scratchpad der Sitzung vom 2026-10-16 (`auswertung-impeccable.md`, `auswertung-uiuxpromax.md`).
