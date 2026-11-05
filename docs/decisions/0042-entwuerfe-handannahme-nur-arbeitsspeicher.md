# 0042 · Entwürfe der Handannahme liegen nur im Arbeitsspeicher und leben höchstens einen Geschäftstag (AP-070)

- **Status:** angenommen
- **Datum:** 2026-10-28
- **Stufe:** [STACK] — konkretisiert [FEST] Regel 8 (keine Personendaten an falschen Orten) für offene Eingaben am geteilten Tablet. Baut auf ADR [0013](0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md) (keine Offline-Warteschlange im Piloten) auf. **Keine [FEST]-Entscheidung wird neu verhandelt.**
- **Entschieden von:** Sirat, 2026-10-27/28 (Personenwechsel, Geschäftstag, höchstens 3 Eingaben — F5); Jarvis nach Sirats Vorgaben (Leeren beim Neu-Einrichten, letzte 3 Ziffern). Einzelheiten in [AP-070](../arbeitspakete/AP-070-handannahme-oberflaeche.md), Abschnitt „Entscheidungen“.
- **Nachtrag:** Der Lese-Stand für den Internetausfall ist ein getrenntes **Nur-Lese**-Merkmal (ADR 0051) ohne Name/Rufnummer; die **Entwürfe** der Handannahme liegen davon unberührt weiter nur im Arbeitsspeicher.

## Anlass

Die Seite „Neue Bestellung“ führt jede angefangene Bestellung als eigenen Entwurf. Ab Teil B stehen darin Name, Rufnummer und Notiz, ab Teil D die Adresse. Das Tablet ist geteilt: Wer nach „Person wechseln“ angemeldet ist, sieht die Entwürfe der vorherigen Person. Zu entscheiden war, wo Entwürfe liegen, wie lange sie leben und wie viele es gleichzeitig gibt. Offen bleibt nur die Ablage auf dem Gerät über ein Neuladen hinaus (Q75 in [open-questions.md](../open-questions.md)).

## Entscheidung

1. **Nur Arbeitsspeicher auf App-Ebene.** Entwürfe liegen nie in `localStorage`, IndexedDB, `history.state` oder der URL. Ein Neuladen, ein Absturz des Browsers oder eine neue App-Fassung verwirft sie (bis Q75 anders entschieden ist).
2. **Lebensdauer.** Entwürfe überstehen Seitenwechsel, „Person wechseln“ und neue Anmeldung. Beim Neu-Einrichten des Geräts werden sie geleert, am Ende des Geschäftstags verworfen. Gesperrte Entwürfe (unklarer Ausgang beim Anlegen, ADR [0043](0043-genau-einmal-anlegen-tablet-app.md)) verschwinden nur durch bewusstes „Eingabe verwerfen“.
3. **Höchstens 3 parallele Eingaben** je Tablet, als Umschalter im Kopf.
4. **Nach dem Anlegen** behält der Entwurf von der Rufnummer nur die letzten 3 Ziffern (zur Unterscheidung im Umschalter); Name, Notiz und übrige Kundenangaben werden verworfen.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Arbeitsspeicher, Geschäftstag als Obergrenze (gewählt)** | keine Personendaten dauerhaft auf dem Gerät; nichts zu verschlüsseln oder zu löschen | Neuladen oder Absturz verliert einen angefangenen Zettel |
| Ablage auf dem Gerät (IndexedDB) | übersteht Neuladen und neue Fassung | Personendaten dauerhaft auf geteiltem Tablet; Ablauf, Löschung, Verschlüsselung, Verarbeitungsverzeichnis nötig → Q75 |
| Leeren bei Personenwechsel | weniger Sichtbarkeit fremder Kundenangaben | Übergabe mitten im Anruf verliert die Bestellung |
| Eine Eingabe je Tablet | einfacher | eine festhängende Bestellung blockiert den nächsten Anrufer (F5) |

## Folgen

- Gebaut in `apps/web-staff/src/new-order/` (Entwurfsspeicher mit genau einem Besitzer); eine Ablage auf dem Gerät ließe sich dort additiv einhängen.
- **Bekanntes Restrisiko:** Beendet das Betriebssystem die App im Hintergrund, ist auch ein gesperrter Entwurf weg; Schutz ist dann nur „erst in der Übersicht prüfen“. Der Wechsel des Geschäftstags wird erst bei der nächsten Sitzungsabfrage (Start, Anmeldung, Fokus) bemerkt.
- **Rechtlich offen (Q10):** Ob die unbegrenzte Haltedauer gesperrter Entwürfe mit Kundenangaben mit der Speicherbegrenzung vereinbar ist → Anwalt.
- Neue App-Fassungen verwerfen Entwürfe; deshalb hängt die Übernahme-Strategie (Q63) mit dieser Entscheidung zusammen.

## Wann neu bewerten

- Wenn Q75 (Ablage auf dem Gerät) oder Q63 (Übernahme neuer Fassungen) entschieden wird.
- Wenn der Anwalt die Haltedauer gesperrter Entwürfe beanstandet (Q10).
- Wenn im Betrieb mehr als 3 parallele Eingaben gebraucht werden.
