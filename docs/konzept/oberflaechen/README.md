# K10 · Oberflächen

**Grundlage:** das Design-System „Fokus“ — Claude-Design-System „fluvo Fokus“ (https://claude.ai/artifact/1xDfTzK2AfAH4zvLPDxBCa), Werte für den Code in [design-system/tokens.css](design-system/tokens.css) ([Übersicht](design-system/README.md)), gewählt von Sirat am 2026-10-18 ([ADR 0032](../../decisions/0032-design-system-fokus.md)). Alle Oberflächen werden aus seinen Tokens und Bausteinen gebaut.

| Screen | Stand |
|---|---|
| Annahme · Default View (Bestellübersicht) | im [Prototyp](prototyp/index.html) fertig (`prototyp/annahme-uebersicht/`), auch als Karte „AnnahmeUebersicht“ im Artifact |
| Annahme · Bestellung von Hand | als Nächstes ([AP-039](../../arbeitspakete/AP-039-prototyp-bestellung-von-hand.md)) |
| alle weiteren Seiten | Liste und Stand in [AP-038](../../arbeitspakete/AP-038-prototyp-oberflaechen.md) |

Das frühere Design liegt archiviert unter [docs/archiv/design-2026-10/](../../archiv/design-2026-10/) (ADR 0031) und ist nicht maßgeblich.

## Nachtrag 2026-10-21 (AP-066 — Übersicht als Oberfläche)

Die Übersicht der Annahme ist als Oberfläche gebaut (`apps/web-staff`, nach dem Prototyp `prototyp/annahme-uebersicht/`). Gegenüber dem Prototyp bewusst geändert:

- Der Toast **„Rückgängig"** nach einem Statuswechsel war ein **Konzeptfehler** — ein Endzustand ist nach K3 nicht umkehrbar („Endzustände werden nie zurückgedreht"). In der App ersetzt eine **Rückfrage vor dem Statuswechsel** („Bestellung 0412 als geliefert beenden?") das Rückgängigmachen danach.
- Die **Jetzt-Leiste** zeigt bis zur zugesagten Zeit (L37, nicht im Epic AP-060) die **Eingangszeit groß** statt der zugesagten Uhrzeit; kein Restzeit-Balken (Druck fehlt), „Quittieren" erst mit AP-068.
- Der **Personenwechsel über die Leiste** (im Prototyp `state=wechsel`) ist umgesetzt.
- **Hell/Dunkel** liegt **nicht im Kopf**, sondern in den Einstellungen (Sirat 2026-10-18, ADR 0032-Nachtrag); der für den Vergleich gebaute Kopf-Umschalter wurde entfernt.
- **Quittieren** (Spalte und vollständige Jetzt-Leiste) folgt mit **AP-068**, die eigene **Heute-Seite** mit **AP-072** (nach AP-044); der Umschalter „Erledigt heute" aus dem ersten Plan ist zurückgebaut.
