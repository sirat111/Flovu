# 0054 · Größen gehören der Kategorie, der Preis bleibt am Gericht (AP-113)

- **Status:** angenommen
- **Stufe:** [STACK] — ändert FA-12 („Größen je Artikel“). Respektiert [FEST] Regel 5 (Preise sind deterministischer Code), Regel 6 (neue Tabelle mit `tenant_id`, RLS mit FORCE), Regel 7 (Event-Log nur anfügen) und Regel 9 (eine Speisekarte). Kein neues bewegliches Teil.
- **Datum:** 2026-11-10
- **Entschieden von:** Sirat am 2026-11-10 (Vorführung Inhaberbereich; Plan des `architect`)

## Anlass

Heute hat jedes Gericht eigene Größen (`menu_item_variants`), angelegt nur beim Neuanlegen. Eine neue Größe („Party“) für alle Pizzen geht nicht.

## Entscheidung

1. **Größen gehören der Kategorie:** Tabelle `menu_category_sizes` (Name nur dort, eindeutig je Kategorie ohne Groß/klein unter den aktiven, eigene Reihenfolge; „Standard“ ist als Name gesperrt, so heißt der Einheitspreis). Entfernen heißt archivieren. Die Datenbank bindet Preis und Größe an denselben Tenant; dass die Größe zur Kategorie des Gerichts gehört, prüft der Kern.
2. **Preis bleibt am Gericht:** `menu_item_variants` ist das Paar Gericht × Größe mit dem Preis (`size_id`). Die Varianten-ID ändert sich nie; Aufpreise der Extras (`menu_option_variant_prices`) und eingefrorene Bestellungen bleiben gültig. Entfernen eines Preises heißt archivieren, ein erneut gesetzter Preis holt dieselbe Zeile zurück.
3. **Einheitspreis oder Größenpreise, nie beides:** Ein Gericht ohne Größen hat genau eine Variante ohne `size_id` (Name „Standard“). Auch in einer Kategorie mit Größen darf ein Gericht seinen Einheitspreis behalten.
4. **Neue Größe ohne Preis ist nicht bestellbar:** Eine neue Größe legt keine Preise an; die Annahme bietet sie erst an, wenn das Gericht dafür einen Preis hat.
5. **Extras:** Wer einen Größenpreis setzt, setzt die Aufpreise aller aktiven Extras für diese Größe mit, sonst `price_missing`. Ebenso lässt sich ein entferntes Extra nicht zurückholen, solange ihm für eine aktive Größe der Aufpreis fehlt.
6. **Nie ohne Preis auf der Karte:** Entfernen einer Größe oder eines Preises, das ein Gericht auf der Karte ohne Preis ließe, wird abgelehnt. Zum Ausblenden gibt es „von der Karte nehmen“. Ein von der Karte genommenes Gericht darf seinen letzten Preis verlieren; es lässt sich dann erst wieder zurückholen, wenn es einen Preis hat.
7. **Verschieben in eine andere Kategorie** ist für ein Gericht mit Größenpreisen gesperrt (`sizes_differ`); Umhängen ist ein eigener Schritt (AP-113b).
8. **Übernahme (Migration 0031):** Gerichte mit genau einer Variante „Standard“ bleiben Einheitspreis. Sonst werden gleichnamige Größen einer Kategorie (gleicher getrimmter Name) zu einer Kategorie-Größe; Reihenfolge nach kleinster `sort_order`, dann Name. Namen, die sich nur in Groß/klein unterscheiden, gleichnamige Größen an einem Gericht, Einheitspreis mit Größen gemischt und Namen, die nur fast „Standard“ heißen, brechen die Migration mit Meldung ab — geraten wird nicht.
9. **Bestellungen bleiben eingefroren:** Positionen tragen Größenname und Preis als Kopie; Umbenennen oder Entfernen ändert sie nicht.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Größe an der Kategorie, Preis an der Variante (gewählt)** | Varianten-ID und Aufpreise bleiben; neue Größe gilt für alle Gerichte | Migration mit Übernahme; zwei Tabellen statt einer |
| Größen weiter je Gericht, „für alle übernehmen“ als Komfort | keine Migration | Namen laufen auseinander; KI und Annahme sehen keine gemeinsame Größe |
| Preis an der Kategorie-Größe | einfache Pflege | Pizza Salami und Margherita kosten in derselben Größe Verschiedenes |

## Folgen

- **Nachzuziehen (nicht hier):** FA-12, Datenwörterbuch, ER-Modell.
- Neue Ereignisse `menu_category_size.*` und `menu_item.price_removed`; `menu_item.price_changed` kennt `from: null` (Preis neu gesetzt).
- Ein von der Karte genommenes Gericht ohne Preis lässt sich nicht zurückholen, bis es wieder einen bekommt (Komfort in AP-113b).

## Wann neu bewerten

- Wenn ein Restaurant Größen braucht, die nur für einzelne Gerichte gelten (dann Größe je Gericht zusätzlich).

## Nachtrag 2026-11-11 · Umhängen, Umwandeln, Bepreisen (AP-113b)

- **Status des Nachtrags:** vorgeschlagen (architect); fachlicher Inhalt von Sirat am 2026-11-11 entschieden
- **Stufe:** [STACK] — ersetzt Punkt 7, präzisiert Punkt 1 und 2. Respektiert [FEST] Regel 5, 6, 7 und 9. Kein neues bewegliches Teil; eine neue Migration.

1. **Umhängen:** Ein Gericht mit Größenpreisen wechselt die Kategorie. Aktive Preise, deren Größe in der Zielkategorie ein gleichnamiges Gegenstück hat (ohne Groß/klein), wandern mit: `size_id` wird umgesetzt, Varianten-ID und Aufpreise der Extras bleiben. Preise ohne Gegenstück werden archiviert, aber nur, wenn die Eingabe genau diese Varianten als bestätigt nennt (`dropped_variant_ids`); weicht die Menge vom Stand unter der Sperre ab, `confirmation_stale`. Hat die Zielkategorie keine aktive Größe, `sizes_differ`. Bliebe ein Gericht auf der Karte ohne Preis, `last_price`; ein von der Karte genommenes darf alle verlieren. Archivierte Preise bleiben, wo sie sind. Ein Gericht mit Einheitspreis wechselt wie bisher.
2. **Umwandeln:** Der Einheitspreis wird Preis einer aktiven Größe der eigenen Kategorie. Dieselbe Zeile bekommt `size_id`, ihr Name wird leer; ID, Preis und Aufpreise bleiben.
3. **Bepreisen:** Ein von der Karte genommenes Gericht ohne Preis bekommt einen Größenpreis oder, wie beim Anlegen, einen Einheitspreis; danach lässt es sich zurückholen.
4. **Eindeutig nur unter den aktiven:** Je Gericht und Größe gibt es höchstens eine aktive Zeile (Teil-Index `WHERE archived_at IS NULL` statt Unique über alle). Ein gesetzter Preis nimmt die aktive Zeile, sonst die zuletzt archivierte dieser Größe, erst sonst eine neue. Der Einheitspreis bleibt höchstens eine Zeile je Gericht, auch archiviert. Gelöscht wird weiter nichts.
5. **Sperrreihenfolge:** Karte → Kategorien nach ID → Gericht → Extras → Varianten nach ID → Aufpreise. Umhängen sperrt Quell- und Zielkategorie geteilt, dann das Gericht, und prüft, dass es noch in der Quellkategorie steht (sonst `not_found`). Einzige Ausnahme bleibt `restoreMenuOption` (Extra → Gericht, geteilt).
6. **Ereignisse, nur IDs:** Umhängen bleibt `menu_item.details_changed`, bei Kategoriewechsel immer mit `variants_moved` (`variant_id`, `size_from`, `size_to`) und `variants_archived`. Umwandeln ist `menu_item.price_size_assigned` (`item_id`, `variant_id`, `size_from: null`, `size_to`). Bepreisen bleibt `menu_item.price_changed` mit `from: null`. Ältere Ereignisse ohne die neuen Felder heißen „nichts gewandert“; das stimmt, weil bis hierher kein Gericht mit Größenpreisen die Kategorie wechseln konnte.
7. **Lesewege prüfen mit:** Karte und Bestellung nehmen einen Größenpreis nur an, wenn die Größe zur Kategorie des Gerichts gehört; sonst fehlt das Gericht auf der Karte, und die Position ist `not_found`.
8. **Rechte:** `fluvo_app` darf an `menu_item_variants` zusätzlich `size_id` und `name` ändern (Name, weil Größe und Name sich ausschließen).

**Folgen:** Das Inhaber-Protokoll zeigt Größennamen nach heutigem Stand (ADR 0052). Nach dem Umwandeln steht bei älteren Preisänderungen dieser Variante der Größenname statt „Standard“; die Herkunft steht in `size_from: null`. Beim Kategoriewechsel zeigt das Protokoll die weggefallenen Größen.
