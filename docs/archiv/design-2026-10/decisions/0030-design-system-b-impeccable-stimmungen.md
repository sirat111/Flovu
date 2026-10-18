# 0030 · Design-System B (Impeccable) als Basis, Entwurf in drei Stimmungen, Annahme-Gerät Tablet

- **Status:** archiviert 2026-10-16 (ADR 0031, Neuanfang von null)
- **Datum:** 2026-10-16
- **Stufe:** [STACK] (ergänzt ADR 0027 und löst dessen gestalterische Basis — System A — als maßgeblich ab; berührt keine [FEST]-Entscheidung neu: BYOD/PWA [FEST 17] und „bedienbar ohne Schulung" bleiben gewahrt, das Annahme-Gerät wechselt nur vom Handgerät zum Tablet)
- **Entschieden von:** Sirat (2026-10-16, aus AP-036 `docs/arbeitspakete/AP-036-design-systeme-vergleich.md`)

## Anlass

AP-036 hat drei Design-Systeme im Blindvergleich an derselben Aufgabe („Bestellung von Hand aufnehmen", Handgerät und Tablet) geprüft. Es brauchte eine Entscheidung, welches System die weiteren Oberflächen-Entwürfe trägt.

## Entscheidung

- **System B nach Impeccable** (`docs/konzept/oberflaechen/varianten/b-impeccable/`, Apache-2.0) wird die Basis für alle weiteren Oberflächen-Entwürfe. **System A** (`docs/konzept/oberflaechen/design-system.md`, ADR 0027/AP-028/AP-031) bleibt als Archiv/Referenz, ist für neue Entwürfe nicht mehr maßgeblich. **System C** (UI UX Pro Max) wird nicht weiterverfolgt.
- **Grundlage, beides festgehalten:** Sirats Rangfolge B vor A vor C; die unabhängige Blind-Kritik sah A knapp vorn (A 33/40 vs. B 30/40). Barrierefreiheit: alle drei ohne Blocker.
- **Neuer Entwurfsablauf:** Wireframes Seite für Seite auf der Design-Leinwand (Claude Design), beginnend mit der ersten Seite mit allen Bereichen. Sirat gibt je Seite einen ausdrücklichen Prompt; Jarvis liefert **drei Vorschläge in drei verschiedenen Stimmungen** (gleicher Ablauf, gleiche Regeln, verschiedene Looks), Sirat wählt einen; das Gewählte fließt in System B zurück. Grund: allen drei Systemen fehlt noch „Vibe, Geschmack, Modernität".
- **Annahme-Gerät: Android-Tablet ~11 Zoll quer** (≈1280×800 CSS-px) statt Handgerät; Modell beim Piloten offen (Q53).
- **Für alle Stimmungen fest:** WCAG 2.2 AA, Tippziele ≥ 48 px, Zustände Farbe+Text+Symbol, alle Zustände inkl. offline/abgelehnt, hell+dunkel, Beträge vom Server, keine neuen Abhängigkeiten ohne Rückfrage.

## Prüfung gegen [FEST]

Keine [FEST]-Regel wird gebrochen. BYOD [FEST 17] und „bedienbar ohne Schulung" bleiben gewahrt — ein Android-Tablet ist weiterhin BYOD; größere Fläche erleichtert die schulungsfreie Bedienung. Der Gerätewechsel berührt jedoch den **Druckweg aus AP-002** (Handgerät mit eingebautem Drucker): neu zu klären (Q53).

## Folgen (Folgearbeit — hier nicht geändert)

- Skills `fluvo-ui-design` und `fluvo-design-system`, Agent `ui-designer`, Befehl `/design` verweisen auf System A und sind auf System B + Drei-Stimmungen-Ablauf umzustellen.
- Druckweg AP-002 (Handgerät mit Drucker) ist wegen des Tablet-Geräts neu zu klären; Q53 (Pilot-Gerätemodell) offen.
- `doc-updater` zieht Briefing und `open-questions.md` nach.
