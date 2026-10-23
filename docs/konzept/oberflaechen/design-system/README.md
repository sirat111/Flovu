# fluvo Design-System „Fokus“

Verbindlich für alle Oberflächen ([ADR 0032](../../../decisions/0032-design-system-fokus.md)).

**Das Design-System selbst** (Markenbuch, Regeln, Bausteine mit Live-Vorschau, Referenz-Screen Annahme, Logos) liegt als Claude-Design-System **„fluvo Fokus“**:
https://claude.ai/artifact/1xDfTzK2AfAH4zvLPDxBCa (privat, nur Sirat und freigegebene Personen).

**In diesem Ordner** liegt nur, was der Code braucht:

| Datei | Zweck |
|---|---|
| [tokens.css](tokens.css) | Werte hell und dunkel als CSS-Variablen. Diese Datei bindet der Produktcode ein (`apps/web-staff`, später `apps/site`). |
| [bausteine.css](bausteine.css) | Bausteine als CSS (Knopf, Jetzt-Leiste mit Zeitwahl, Spalte, Zeile, Seitenblatt; seit 18.10. auch die Eingabe von Hand: Suche, Bestellzettel, Formular, Positionsblatt, Eingangs-Leiste, Bestätigung), gleicher Inhalt wie `components/bundle.css` im Artifact (Q58, 18.10.). Prototyp und spätere App binden sie ein. |
| [pruefung/kontrast.mjs](pruefung/kontrast.mjs) | Prüft alle erlaubten Farbpaare in beiden Themen gegen WCAG AA. `node docs/konzept/oberflaechen/design-system/pruefung/kontrast.mjs` |

**Regel für Änderungen:** Ein Wert oder Baustein ändert sich immer an beiden Stellen, in `tokens.css`/`bausteine.css` hier und in `project/tokens.json`/`components/bundle.css` des Artifacts, und erst nach Sirats Ja. Danach `kontrast.mjs` laufen lassen.

**Offener Punkt (aus AP-072, 2026-10-22, wartet auf Sirats Entscheidung):** Der Zustand „gewählt“ in `.seg`, `.chips`, `.piece` und „aktuelle Ansicht“ in der Navigationsleiste ist in `bausteine.css` nur über eine minimal hellere Fläche erkennbar (etwa 1,1–1,25:1, WCAG 1.4.1/1.4.11). Die App gleicht das auf „Heute“ lokal aus (Häkchen, fett, Rahmen ≥ 3:1). Vorschlag für den Baustein: „gewählt/aktuell“ zusätzlich ohne Farbe kennzeichnen, dunklere Sky-Stufe im hellen Thema, neue Paare in `kontrast.mjs`. Nichts davon ist in `tokens.css`/`bausteine.css` geändert.

**Für Agenten:** Skill `fluvo-design-system` laden. Er sagt, welche Dateien aus dem Artifact zu lesen sind (Artifact-Werkzeug, `action: "read"`).

Der **Prototyp** aller Oberflächen liegt in [../prototyp/](../prototyp/index.html) (AP-038, Startbefehl „prototyp“).

Der frühere lokale Stand (Markenbuch, Bausteine-CSS, Übersichtsseite, Referenz-Screen, Browser-Prüfung) liegt im Archiv: [docs/archiv/design-system-fokus-lokal/](../../../archiv/design-system-fokus-lokal/).
