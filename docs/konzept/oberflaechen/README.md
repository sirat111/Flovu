# K10 · Oberflächen

**Grundlage:** das Design-System „Fokus“ — Claude-Design-System „flovu Fokus“ (https://claude.ai/artifact/1xDfTzK2AfAH4zvLPDxBCa), Werte für den Code in [design-system/tokens.css](design-system/tokens.css) ([Übersicht](design-system/README.md)), gewählt von Sirat am 2026-10-18 ([ADR 0032](../../decisions/0032-design-system-fokus.md)). Alle Oberflächen werden aus seinen Tokens und Bausteinen gebaut.

| Screen | Stand |
|---|---|
| Annahme · Default View (Bestellübersicht) | im [Prototyp](prototyp/index.html) fertig (`prototyp/annahme-uebersicht/`), auch als Karte „AnnahmeUebersicht“ im Artifact |
| Annahme · Bestellung von Hand | im [Prototyp](prototyp/index.html) fertig (`prototyp/annahme-bestellung/`, [AP-039](../../arbeitspakete/AP-039-prototyp-bestellung-von-hand.md)); als Oberfläche im Bau ([AP-070](../../arbeitspakete/AP-070-handannahme-oberflaeche.md)) — Abweichung siehe Nachtrag 2026-10-28 |
| Inhaber-Bereich (Übersicht, Tagesabschluss, Speisekarte, Lieferzonen, Öffnungszeiten, Mitarbeiter und Geräte, KI und Annahmestopp, Protokoll) | im [Prototyp](prototyp/index.html) gebaut, Durchsicht durch Sirat offen ([AP-079](../../arbeitspakete/AP-079-prototyp-inhaber-bereich.md), [AP-046](../../arbeitspakete/AP-046-prototyp-tagesabschluss.md)) |
| alle weiteren Seiten | Liste und Stand in [AP-038](../../arbeitspakete/AP-038-prototyp-oberflaechen.md) |

Das frühere Design liegt archiviert unter [docs/archiv/design-2026-10/](../../archiv/design-2026-10/) (ADR 0031) und ist nicht maßgeblich.

## Nachtrag 2026-10-21 (AP-066 — Übersicht als Oberfläche)

Die Übersicht der Annahme ist als Oberfläche gebaut (`apps/web-staff`, nach dem Prototyp `prototyp/annahme-uebersicht/`). Gegenüber dem Prototyp bewusst geändert:

- Der Toast **„Rückgängig"** nach einem Statuswechsel war ein **Konzeptfehler** — ein Endzustand ist nach K3 nicht umkehrbar („Endzustände werden nie zurückgedreht"). In der App ersetzt eine **Rückfrage vor dem Statuswechsel** („Bestellung 0412 als geliefert beenden?") das Rückgängigmachen danach.
- Die **Jetzt-Leiste** zeigt bis zur zugesagten Zeit (L37, nicht im Epic AP-060) die **Eingangszeit groß** statt der zugesagten Uhrzeit; kein Restzeit-Balken (Druck fehlt), „Quittieren" erst mit AP-068.
- Der **Personenwechsel über die Leiste** (im Prototyp `state=wechsel`) ist umgesetzt.
- **Hell/Dunkel** liegt **nicht im Kopf**, sondern in den Einstellungen (Sirat 2026-10-18, ADR 0032-Nachtrag); der für den Vergleich gebaute Kopf-Umschalter wurde entfernt.
- **Quittieren** (Spalte und vollständige Jetzt-Leiste) folgt mit **AP-068**, die eigene **Heute-Seite** mit **AP-072** (nach AP-044); der Umschalter „Erledigt heute" aus dem ersten Plan ist zurückgebaut.

## Nachtrag 2026-10-28 (AP-070 Teil A — Seite „Neue Bestellung“)

Der Prototyp `prototyp/annahme-bestellung/` **rechnet Beträge im Browser** (`render.js`: `totals()`, die untere Leiste, der Warenwert schon vor der Ortswahl). Das ist nur Anschauung und **nicht** die Vorlage fürs Verhalten: Im Produkt kommen Zeilensummen, Warenwert, Gebühr, Fehlbetrag und Summe **nur vom Server** (Regel 5; Vorschau `POST /api/orders/preview`, [ADR 0040](../../decisions/0040-quoteorder-eine-rechnung.md)). Ohne aktuelle Server-Antwort zeigt die App keinen Euro-Betrag als Summe; ohne Netz kommt der Hinweis „auf Papier aufnehmen“ ([ADR 0013](../../decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md), AP-070 Teil E). Der Prototyp bleibt unverändert.
