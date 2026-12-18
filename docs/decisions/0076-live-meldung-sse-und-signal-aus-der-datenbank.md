# 0076 · Live-Meldung über SSE und ein Signal aus der Datenbank

- **Status:** angenommen
- **Datum:** 2026-12-16
- **Stufe:** [STACK] — weicht ab vom Briefing §4 „Live-Updates per WebSocket". **Berührt die Auslegung von [FEST] Regel 6** (doppelte Mandantentrennung, siehe Punkt 3) und Regel 8 (kein Audio, siehe Punkt 5); keine [FEST]-Entscheidung wird neu verhandelt.
- **Entschieden von:** Sirat, 2026-12-16 („Ja, so bauen"), nach einem Rat mit vier Stimmen; Entwurf `architect` (AP-067).

## Anlass

Bisher gibt es keinen Live-Kanal: Die Annahme-App lädt beim Öffnen und bei eigenen Handlungen (ADR 0074 B3). Solange nur von Hand bestellt wird, fällt das kaum auf. Mit der Telefon-KI kommen Bestellungen von außen; eine darf nicht unbemerkt liegen bleiben, und beim Durchstellen soll der Rückruf-Zettel vor dem Klingeln am Tablet liegen (Studio E6). Das Briefing nennt WebSocket, aber für „neu laden" bringt eine Zwei-Wege-Leitung nichts.

## Entscheidung

1. **Grundlage ist eine Abfrage.** `GET /api/live/state` liefert ohne Personendaten eine undurchsichtige Kennung für den Stand der offenen Bestellungen, eine für die Rückruf-Zettel, die Zahl klingelnder Bestellungen und die Kennungen der offenen Zettel — immer eine frische Momentaufnahme. Takt 5 s, solange keine Leitung (Punkt 2) steht, sonst 30 s. Keine Änderungszeit als Grundlage: Dafür gibt es keine Spalte, und ein höchster Zeitstempel verpasst eine früher begonnene, später gespeicherte Änderung.
2. **Darüber liegt SSE** (Server-Sent Events, eine offene Einbahn-Leitung vom Server zum Tablet, `GET /api/live/stream`). Sie sagt nur „neu laden"; die App fragt dann Punkt 1 ab. Es gibt also nur einen Datenweg, und die Richtigkeit hängt nie an der Leitung.
3. **Signal aus der Datenbank.** `pg_notify` (eine Benachrichtigung aus Postgres) läuft in derselben Transaktion in `appendOrderEvent` (nur mit Bestellung) und in den Zettel-Befehlen des Kerns, dazu wenn der Drucker einen Notdruck bestätigt (Druck-Modul; steht nicht im Protokoll, geht aber in die Kennung der Bestellungen ein); die Nutzlast ist allein die Kennung des Restaurants. Es kommt erst nach dem Speichern an und verfällt beim Rückgängigmachen. Eine lauschende Verbindung je Serverprozess, in `packages/db`, außerhalb des Verbindungs-Pools; die Verteilung läuft im Arbeitsspeicher streng je Restaurant. **NOTIFY umgeht RLS** (die Zeilen-Sicherung der Datenbank): Die Trennung hängt deshalb allein an der Verteilung, darum ist ein Zwei-Tenant-Test Pflicht. Fällt diese Verbindung aus, schließt der Server alle Leitungen und nimmt keine an, bis sie wieder steht; die Tablets fragen so lange wieder alle 5 s. Er verbindet selbst neu und meldet den Ausfall (ADR 0060). Eine offene Leitung heißt damit immer: Signale kommen an. Der Outbox-Verteiler (der Takt, der Ereignisse an Module ausliefert) scheidet als Quelle aus: Er läuft vor dem Commit, nur für freigeschaltete Module, und kennt die Zettel nicht.
4. **Anmeldung.** Cookie-Sitzung wie überall, Herkunft geprüft, die Sitzung auf der offenen Leitung regelmäßig nachgeprüft, Obergrenzen je Gerät, je Restaurant und gesamt, Herzschlag unter 60 s, keine Verbindungszeiten je Gerät im Log (Beschäftigtendaten). Die Betreiber-Zugriffssitzung (ADR 0075) bekommt weder Leitung noch Ton.
5. **Ton.** Im Gerät erzeugt, keine Datei; das ist kein Audio im Sinne von Regel 8 (dort geht es um Aufzeichnungen). Er läuft, solange eine Bestellung nicht quittiert, nicht beendet und ohne Ereignis `order.printed_unacknowledged` ist (ADR 0010); ohne eingerichteten Drucker entsteht dieses Ereignis nie, dann läuft er bis zum Quittieren. Der Server entscheidet, was klingelt. Am Gerät lässt sich der Ton für eine Minute stumm schalten, ohne zu quittieren (WCAG 1.4.2); die Anzeige bleibt, eine weitere Bestellung klingelt sofort, ganz abschalten geht nicht. Geklingelt wird mit einem Dreiklang, den Sirat aus einer Hörprobe gewählt hat (Prototyp `annahme-toene`); solange er hörbar läuft, leuchtet „Quittieren“ in der Jetzt-Leiste, mit „1 Minute stumm“ endet auch das Leuchten (WCAG 2.2.2). Ein kurzer anderer Ton für neue Rückrufe, dazu ein Zähler an der Leiste (AP-221 Frage 6). Der Bildschirm bleibt an, solange die App vorn ist; bei gesperrtem Bildschirm ist Ton im Browser nicht verlässlich. Web-Push scheidet aus (neue Auftragsverarbeiter).

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **SSE über Abfrage, Signal per `pg_notify` (gewählt)** | ein Datenweg, selbstheilend, kein neues Paket | NOTIFY umgeht RLS — Trennung hängt an der Verteilung |
| WebSocket (Briefing) | eine Leitung für beide Richtungen | neues Paket, Herkunftsprüfung von Hand, kein Nutzen bei einer Einbahn |
| Nur Abfragen | am einfachsten, prüft die Anmeldung jedes Mal, heilt sich selbst | träger; stärkster Widerspruch im Rat — deshalb als Grundlage übernommen |
| Datenbank-Trigger | kein Code im Schreibweg | eine weitere bewegliche Stelle in der Datenbank |
| Signal im Prozess nach dem Commit | kein `pg_notify` | bricht still beim zweiten Prozess; jeder Schreibweg muss daran denken |

## Prüfliste

Monolith: eine Leitung, ein Takt, eine lauschende Verbindung im bestehenden Prozess; kein neuer Dienst, keine Migration, keine neue Abhängigkeit. Modulgrenze: Das Signal sitzt in `packages/db`, im Kern und an einer Stelle im Druck-Modul; kein Modul kennt ein anderes. Ein Eingang: unberührt, der Kanal legt nichts an. Deterministisch: Was klingelt, entscheidet der Server. Adapter: nicht berührt. `tenant_id` und RLS: Der Datenweg (Punkt 1) läuft über `withTenant` mit RLS; das Signal trägt nur die Restaurant-Kennung, die Trennung sichert die Verteilung plus Zwei-Tenant-Test. Internetausfall: Küche und Bon unberührt (Papier gilt). Neue Teile: zwei Wege, ein Takt, eine lauschende Verbindung — alle im Prozess.

## Folgen

- **Einfacher:** keine Zwei-Wege-Leitung, kein neues Paket; die App bleibt auch ohne Leitung richtig, weil der Datenweg die Abfrage ist.
- **Nachzuziehen:** Skill `fluvo-offline-pwa`; Briefing §4 (SSE statt WebSocket, auch in der Zeile „Küchenmanager“) nur auf Sirats Ansage.
- **Proxy gemessen (2026-12-16, lokal):** Die Traefik-Fassung des Servers hielt eine Leitung mit Herzschlag alle 25 s über HTTP/1.1 und HTTP/2 drei Minuten ohne Abriss; keine Zeitgrenze anzupassen. Am Server selbst nach der Auslieferung einmal nachsehen.
- Küche und Fahrer können später denselben Kanal nutzen; dann Obergrenzen und Routen-Muster erweitern.

## Wann neu bewerten

- Eine zweite Programm-Instanz: Das Signal erreicht sie, weil jede selbst an der Datenbank lauscht. Die Obergrenzen zählen aber je Prozess (wie die Drosseln).
- Ein Kanal braucht eine echte Rückrichtung (nicht nur „neu laden") — dann WebSocket neu prüfen.
- Die Abfrage wird zu träge oder zu häufig, oder der Proxy trennt die Leitung regelmäßig.
