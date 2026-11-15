# 0052 · Namen statt bloßer Kennung in der Tagesabschluss-Zählung (AP-100)

- **Status:** angenommen, Vorbehalt Anwalt
- **Stufe:** [STACK] — ändert die Festlegung „actor-ID, kein Name" aus FA-16 ([ENTSCHIEDEN Sirat 2026-10-06]). Respektiert Regel 8 (keine Personendaten in Logs) und [FEST 6] (Append-only): gespeichert wird weiter nur die ID.
- **Datum:** 2026-11-09
- **Entschieden von:** Sirat am 2026-11-09 („Mit Namen")

## Anlass

Im Inhaber-Tagesabschluss (FA-16, Schritt b) zeigt die Zählung „Storno und Nicht abgeholt je Person". FA-16 legte dafür „actor-ID, kein Name" fest. Eine reine Kennung kann der Inhaber beim Abschließen niemandem zuordnen — die Zählung hilft ihm so nicht.

## Entscheidung

Die Zählung zeigt den **Anzeigenamen des Mitarbeiters**, nicht nur die Kennung. **Gespeichert** wird unverändert nur die User-ID (`order_events.actor`, `business_day_closings.closed_by`); der Name wird beim **Lesen** live aus `users.display_name` gejoint, nur an die Rolle `owner` ausgeliefert und **nie geloggt** (Regel 8). Keine Vorab-Freigabe und keine Warnschwelle (unverändert).

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Name beim Lesen gejoint, nur für `owner` (gewählt)** | Inhaber kann zuordnen; kein neuer Personenbezug im Speicher/Log | Auswertung der Arbeit einzelner Beschäftigter → Anwaltsfrage |
| Nur actor-ID (bisher, FA-16) | keine neue Personendaten-Anzeige | Zählung unbrauchbar — niemand zuzuordnen |
| Name mitspeichern | spart den Join | zweite Kopie der Wahrheit, mehr Personendaten im Trail, bricht FEST 6/Regel 8 |

## Folgen

- Leseweg joint `users.display_name`; Ausgabe nur an `owner`, nie in Logs/Meldungen/URLs.
- FA-16 Zeile 94 und Szenario FA-16-T28 nachgezogen (Anzeigename, gespeichert bleibt die actor-ID).
- **Rechtlich offen:** Es ist eine Auswertung der Arbeit einzelner Beschäftigter — gehört in die Datenschutzinformation fürs Personal (Q10, A5, § 26 BDSG, ggf. § 87 Abs. 1 Nr. 6 BetrVG). Anwalt.

## Nachtrag 2026-11-09 · Inhaber-Protokoll

Sirat hat am 2026-11-09 („Ja, mit Namen") entschieden, dass auch das Inhaber-Protokoll (AP-105) bei jeder Pflege-Änderung den Anzeigenamen der Person zeigt, die sie vorgenommen hat — auf der Protokollseite und im Abschnitt „Was die Annahme geändert hat" der Übersicht. Es gelten dieselben Grenzen: gespeichert bleibt nur die User-ID im Event-Log, der Name wird beim Lesen live gejoint, nur an `owner` ausgeliefert und nie geloggt. Rechtlich ist es derselbe Punkt wie oben (Q10): Zuordnung von Handlungen zu einzelnen Beschäftigten.

## Nachtrag 2026-11-10 · Bestellungen im Protokoll und Lese-Ansicht

Sirat hat am 2026-11-10 entschieden: Im Inhaber-Protokoll und in der Lese-Ansicht einer Bestellung (`GET /api/owner-log/orders/:id`) steht der Name der Person nur bei Storno, Bestellung geändert, ohne Übergabe beendet und Anlage mit Gesamtpreis von Hand. Alle anderen Schritte des Verlaufs (quittiert, Zeit, Notiz, geliefert, übergeben …) zeigen nur Rolle oder Art („Annahme“, „Inhaber“, „KI“). Der Name kommt live aus `users`, wird nie gespeichert und nie geloggt; nur der Inhaber bekommt ihn. Rechtlich derselbe Punkt wie oben (Q10).

## Nachtrag 2026-11-15 · „Gesehen" bei unvollständigen Bestellungen

Sirat hat am 2026-11-15 entschieden: Der Inhaber kann einen Hinweis auf unvollständig gespeicherte, schon beendete Bestellungen mit „Gesehen" erledigen. Das schreibt je Bestellung ein neues Ereignis `order.incomplete_reviewed` in `order_events` (Payload leer, Akteur nur als User-ID). Im Inhaber-Protokoll erscheint dafür die Zeile „Unvollständige Bestellung N als gesehen markiert" mit dem Namen der Person — es gelten dieselben Grenzen wie bei den Arten mit Namen (Nachtrag 2026-11-10): Name live aus `users` gelesen, nur an `owner` ausgeliefert, gespeichert bleibt nur die ID, nie geloggt. Nur der Inhaber darf „Gesehen" tippen; die Annahme-Verlaufsanzeige zeigt das Ereignis nicht. Rechtlich derselbe Punkt wie oben (Q10).

## Wann neu bewerten

- Wenn der Anwalt die namentliche Zählung oder den Umfang beanstandet (Q10).
- Wenn die Zählung über den Inhaber hinaus (weitere Rollen) sichtbar werden soll.
