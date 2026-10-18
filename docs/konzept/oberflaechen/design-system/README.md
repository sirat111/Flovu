# fluvo Design-System „Fokus“

Verbindlich für alle Oberflächen ([ADR 0032](../../../decisions/0032-design-system-fokus.md)).

**Das Design-System selbst** (Markenbuch, Regeln, Bausteine mit Live-Vorschau, Referenz-Screen Annahme, Logos) liegt als Claude-Design-System **„fluvo Fokus“**:
https://claude.ai/artifact/1xDfTzK2AfAH4zvLPDxBCa (privat, nur Sirat und freigegebene Personen).

**In diesem Ordner** liegt nur, was der Code braucht:

| Datei | Zweck |
|---|---|
| [tokens.css](tokens.css) | Werte hell und dunkel als CSS-Variablen. Diese Datei bindet der Produktcode ein (`apps/web-staff`, später `apps/site`). |
| [pruefung/kontrast.mjs](pruefung/kontrast.mjs) | Prüft alle erlaubten Farbpaare in beiden Themen gegen WCAG AA. `node docs/konzept/oberflaechen/design-system/pruefung/kontrast.mjs` |

**Regel für Änderungen:** Ein Wert ändert sich immer an beiden Stellen, in `tokens.css` hier und in `project/tokens.json` des Artifacts, und erst nach Sirats Ja. Danach `kontrast.mjs` laufen lassen.

**Für Agenten:** Skill `fluvo-design-system` laden. Er sagt, welche Dateien aus dem Artifact zu lesen sind (Artifact-Werkzeug, `action: "read"`).

Der frühere lokale Stand (Markenbuch, Bausteine-CSS, Übersichtsseite, Referenz-Screen, Browser-Prüfung) liegt im Archiv: [docs/archiv/design-system-fokus-lokal/](../../../archiv/design-system-fokus-lokal/).
