# 0043 · Genau einmal anlegen aus der Tablet-App: Schlüssel je Entwurf und Versuch, Sperre nach unklarem Ausgang (AP-070)

- **Status:** angenommen
- **Datum:** 2026-10-28
- **Stufe:** [STACK] — konkretisiert [FEST] Regel 3 (ein Eingang `createOrder`) und Regel 7 (Event-Log nur anfügen) für das Anlegen von Hand. **Keine [FEST]-Entscheidung wird neu verhandelt.**
- **Entschieden von:** Sirat (Plan von AP-070 freigegeben 2026-10-27); Einzelregeln Jarvis nach Prüfung von Teil B, 2026-10-28. Einzelheiten in [AP-070](../arbeitspakete/AP-070-handannahme-oberflaeche.md).

## Anlass

`POST /api/orders` ist über einen Idempotenz-Schlüssel abgesichert. Beim Replay gibt `createOrder` aber das frühere Ergebnis zurück, **ohne den Body zu vergleichen**. Sendet die App nach einem Netzabbruch einen geänderten Entwurf mit demselben Schlüssel, erhält sie die alte Bestellung als Erfolg; sendet sie ihn mit neuem Schlüssel, entsteht womöglich eine zweite. Beides darf am Tresen nicht passieren.

## Entscheidung

1. **Ein Schlüssel je Entwurf und Versuch.** Jeder Entwurf hat seinen eigenen Schlüssel und seine eigene Sperre.
2. **Unklarer Ausgang sperrt.** Jede Antwort, die nicht sicher verstanden ist (Netzabbruch, Zeitüberschreitung, 5xx, unbekannte Antwort, abgelaufene Sitzung), sperrt den Entwurf. Er ist dann nicht mehr änderbar und wird nur mit **identischem Body und gleichem Schlüssel** wiederholt („Erneut versuchen“).
3. **Ablehnung ist nur beim ersten Senden sicher.** Nach einer sicheren Ablehnung beim ersten Senden darf geändert werden, das nächste Senden bekommt einen neuen Schlüssel. Nach einem unklaren Ausgang gilt keine Ablehnung mehr als sicher; ein dauerhafter 403 oder fremder 4xx bleibt gesperrt.
4. **Einziger Ausweg** aus der Sperre ist „Eingabe verwerfen“ mit Rückfrage, die auf „erst in der Übersicht prüfen“ hinweist.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Sperre nach unklarem Ausgang (gewählt)** | genau eine Bestellung ohne Kern-Änderung | Bedienung muss bei Störung warten oder bewusst verwerfen |
| Server vergleicht den Body beim Replay | schützt jeden Kanal | Kern-Änderung mit Tests und Migration; später möglich, ersetzt die Sperre nicht sofort |
| Neuer Schlüssel bei jedem Versuch | einfach | Doppelte Bestellung nach verlorener Antwort |

## Folgen

- Gebaut in `apps/web-staff/src/new-order/` und `apps/web-staff/src/api/new-order.ts`; e2e mit verlorener Antwort belegt genau eine Bestellung.
- Wird eine wegen abgelaufener Sitzung gesperrte Eingabe nach Personenwechsel von einer anderen Person gesendet, ist diese der Akteur im Event-Log.
- Eine gesperrte Eingabe ist auch außerhalb von `/neu` als dauerhafter Hinweis sichtbar.
- Um eine gesperrte Eingabe vom Vortag zu prüfen, fehlt ein Leseweg für erledigte Bestellungen vom Vortag (Q77).
- Die Regel „neuer Schlüssel nach sicherer Ablehnung, gleicher nach unklarem Ausgang“ sollte auch für die Befehle der Übersicht gelten (Q73).

## Wann neu bewerten

- Wenn `createOrder` beim Replay den Body prüft (dann kann die Sperre gelockert werden).
- Wenn eine Offline-Warteschlange kommt (ADR 0013 neu bewertet).
