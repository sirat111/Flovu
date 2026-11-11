---
name: fluvo-printing
description: Bon-Druck in fluvo — Star CloudPRNT (Drucker fragt den Server ab), Druckaufträge als Warteschlange, Bon-Layout mit QR für den Fahrer, lokaler Rückfall bei Internetausfall. Laden bei jeder Arbeit in packages/modules/printing.
---

# Bon-Druck

Keine Software im Laden: Der Drucker fragt den fluvo-Server in kurzen Abständen nach Aufträgen (Star CloudPRNT). **Protokolldetails in der aktuellen Star-Dokumentation nachschlagen**, nicht aus dem Gedächtnis.

## Ablauf

1. Event `order.created` (und ggf. `order.cancelled`) → Modul `printing` legt einen Eintrag in `print_jobs` an (Tenant, Gerät, Bestellung, Status `pending`). Kein direkter Druckaufruf.
2. Der Drucker fragt ab (POST mit Gerätestatus). Liegt ein Auftrag vor, meldet der Server „Auftrag bereit".
3. Der Drucker holt den Auftrag (GET) im ausgehandelten Format.
4. Der Drucker bestätigt (DELETE bzw. Erfolgs-/Fehlercode) → Status `printed` oder `failed`.

Erst die Bestätigung in Schritt 4 zählt als gedruckt. Ein abgeholter, aber nicht bestätigter Auftrag wird nach Zeitlimit erneut angeboten.

## Regeln

- **Idempotenz:** je Bestellung und Bon-Art genau ein Auftrag (`unique (tenant_id, order_id, kind)`). Ein doppelt verarbeitetes Event erzeugt keinen zweiten Bon. Nachdruck ist eine ausdrückliche Aktion des Personals und wird als solche protokolliert.
- **Sichtbarkeit:** Ein Auftrag, der nach N Sekunden nicht bestätigt ist, erscheint in der Annahme als Warnung („Bon nicht gedruckt — erneut drucken"). Druckerstatus (Papier leer, Deckel offen, offline) aus der Abfrage auswerten und anzeigen.
- **Geräte:** Jeder Drucker ist in `devices` registriert und authentifiziert. Er bekommt nur Aufträge seines Tenants. Mehrere Drucker je Tenant (Küche/Theke) einplanen.
- **Abfrage-Last:** Der Abfrage-Endpunkt wird sehr oft aufgerufen — eine indexierte Abfrage, keine schwere Logik, keine Personendaten im Log.

## Bon-Inhalt

Bestellnummer groß, Uhrzeit, Kanal, Positionen mit Optionen, Hinweise, Summe und Zahlart (bar/online bezahlt), Lieferadresse, Telefonnummer des Kunden nur wenn für den Fahrer nötig.

**QR-Code:** URL der Fahrer-PWA mit Bestell-ID und Token. Der Token ist zufällig, an Tenant und Bestellung gebunden, gültig bis „Geliefert". Er enthält keine Personendaten und steht nicht in Logs.

Fiskalische Pflichtangaben (TSE-Signatur, Seriennummer, Zeitstempel bzw. QR nach DSFinV-K) kommen vom Modul `fiscal` — Layout so bauen, dass dieser Block angefügt werden kann. Wann genau signiert wird: [OFFEN].

Das Layout ist eine reine Funktion `renderReceipt(order, options) → Druckdaten` — ohne Drucker testbar, mit Schnappschuss-Tests. Bonbreite (58/80 mm) und Zeichensatz (Umlaute, €) je Gerät berücksichtigen.

## Rückfall ohne Internet

CloudPRNT braucht den Server. Rückfall heute: handgeschriebener Zettel, Nachdruck nach Netz-Rückkehr (FA-14, ADR 0039). Das Referenzgerät TSP143IV-UE kann laut Star-Tabelle **kein WebPRNT über LAN**, nur über USB mit Android; lokaler Druck ist offen (Q8). Modelle mit WebPRNT über LAN haben die Hürde HTTPS-Seite → lokale HTTP-Adresse (Mixed Content / Private Network Access).

## Am Gerät belegt (TSP143IV-UE, 2026-11-05)

- Star Micronics Cloud: Der Testausdruck zeigt „Service und Receipt Upload ENABLE“. Laut Sirat landen Bon-Inhalte dort nicht; Digital Journal zeigte nur Anzahl und Länge der Drucke (Q87 erledigt).
- Format `application/vnd.star.starprnt` druckt Umlaute und € mit Codepage 1252 (`ESC GS t 32`); 48 Zeichen je Zeile bei 80 mm.
- `statusCode` über die Zahl auswerten (`410` Papier leer, `420` Deckel offen). Im Fehlerzustand holt der Drucker nichts ab und holt den wartenden Auftrag danach von selbst.
- Nach Stromausfall holt er einen unbestätigten Auftrag erneut. Beim Start fragt er zusätzlich `/cloudprnt-setting.json` ab; eine 404 genügt.

Im Rückfall gedruckte Bons tragen einen Hinweis, wenn die TSE-Signatur noch aussteht.
