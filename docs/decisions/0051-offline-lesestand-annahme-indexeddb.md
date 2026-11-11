# 0051 · Offline-Lesestand der Annahme-App: ein lesender Datensatz in IndexedDB (AP-092)

- **Status:** angenommen, Vorbehalt Anwalt
- **Datum:** 2026-11-05
- **Stufe:** [STACK] — konkretisiert ADR [0013](0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md) (Papier statt Offline-Warteschlange) und hebt die „nur Arbeitsspeicher“-Linie von ADR [0042](0042-entwuerfe-handannahme-nur-arbeitsspeicher.md) **nur für den Lesestand** auf. Baut auf ADR [0045](0045-verbindungs-und-stoerungserkennung-tablet-app.md) (Ausfallerkennung), [0037](0037-anmelde-oberflaeche-geraetetoken-cookie-dauer-csrf.md) (Geräte-Token, 24-h-Sitzung) und [0050](0050-anmeldung-bereichswahl-geraeteeinrichtung.md) (eine Sitzung je Gerät, Bereichswahl) auf. **Keine [FEST]-Entscheidung wird neu verhandelt.**
- **Entschieden von:** Sirat am 2026-11-05 (Umfang: Name weg, Adresse ohne PLZ bleibt, Gerichte und Notizen dabei); technische Ausgestaltung durch `architect`. Einzelheiten in [AP-092](../arbeitspakete/AP-092-bestellungen-offline-lesen.md).

## Anlass

ADR 0013 bleibt: Beim Internetausfall arbeitet der Pilot auf Papier. ADR 0045 schaltet die Annahme offline auf Papier um. Die laufenden Bestellungen lagen aber bisher nur im Arbeitsspeicher der App — ein Neustart des Tablets oder der App ohne Netz verlor sie. Die Küche braucht die offenen Bestellungen auch nach einem Neustart ohne Netz, und fluvo druckt noch keinen Bon. Zu entscheiden war, was davon auf dem geteilten Tablet liegen darf und wie es wieder verschwindet.

## Entscheidung

1. **Ein lesender Datensatz in IndexedDB**, keine Warteschlange, kein Schreiben ohne Netz (ADR 0013 unberührt). Geschrieben wird er nur, wenn Netz da ist: nach jedem Laden der Übersicht und im Takt der Sitzungsprüfung ersetzt die App den alten Stand (`outage/outage-snapshots.ts`), ohne das Laden zu blockieren.
2. **Inhalt** (Form in `packages/schemas/src/http/outage-snapshot.ts`, Leseweg `packages/core/src/outage-orders.ts`): Nummer, Art, Zeit, Betrag und Merkmal „von Hand“ **wörtlich vom Server** (ADR 0048, Regel 5), Adresse **ohne PLZ und Stockwerk**, Gerichte mit Extras und „ohne“, Bestell- und Positionsnotizen der **aktuellen Fassung**, `tenant_id`. **Nicht drin:** Name, Rufnummer. Die Form ist strikt (`.strict()`): Name und Rufnummer werden gar nicht erst gelesen; Notizen sind Freitext und stehen nie in Logs, Meldungen oder Konsole (Regel 8). Ein kaputter Beleg kippt die Liste nicht, sondern steht personenfrei in `incomplete`.
3. **Keine App-Verschlüsselung.** Der Schlüssel läge auf demselben Gerät und brächte keinen Schutz; der Schutz liegt in sparsamem Inhalt und zuverlässigem Löschen.
4. **Bindung an das Gerät** über den SHA-256-Hash des Geräte-Codes und den Tenant (`outage/device-binding.ts`), nie der Code selbst. Verliert das Tablet den Code oder wird es neu eingerichtet, passt kein Stand mehr.
5. **Löschen** (`clear`) bei Abmelden, Neu-Einrichten, 401 und neuem Geschäftstag. **Verwerfen beim Lesen** (`stillValid` in `outage/snapshot-store.ts`), wenn der Stand älter als 16 h ist, der Geschäftstag des Servers endet oder seit der Anmeldung 24 h vergangen sind (ADR 0037). Die Grenzen messen mit der Geräteuhr: offline gibt es keine andere, zu früh zu löschen ist unkritisch.
6. **Neustartfester Merker „Löschen offen“** in `localStorage` (`outage/removal-marker.ts`): vor jedem Löschen gesetzt, erst nach Erfolg entfernt. Scheitert ein Löschen (auch vor einem Neustart), zeigt die App keinen Stand und holt das Löschen beim nächsten Zugriff nach; lässt sich der Merker nicht einmal setzen, wird ebenfalls nichts gezeigt.
7. **Kein Service-Worker-Cache für `/api`** (`pwa/pwa-config.ts`): nur die App-Hülle wird vorab gecacht, keine `runtimeCaching`-Regel, keine Outbox. Kommt das Netz zurück, gilt wieder die echte Sitzungsprüfung (ADR 0045); erst danach wird gezeigt oder gelöscht.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Ein lesender Datensatz in IndexedDB (gewählt)** | Küche liest offen Bestehendes nach Neustart; kein Schreibweg, kein Papier-Bruch | Personenbezug (Adresse, Freitext) auf geteiltem Tablet → Löschregeln, Anwaltsfrage |
| Nur Arbeitsspeicher (ADR 0042 unverändert) | nichts dauerhaft auf dem Gerät | Neustart ohne Netz verliert die laufenden Bestellungen |
| App-Verschlüsselung | wirkt nach Diebstahl schützend | Schlüssel läge am selben Gerät → kein echter Gewinn, mehr bewegliche Teile |
| Name/Rufnummer mit aufnehmen | vollständiger Bon-Ersatz | mehr Personendaten als nötig; Sirat: Name weg |

## Folgen

- Gebaut in `packages/schemas/src/http/outage-snapshot.ts`, `packages/core/src/outage-orders.ts`, `apps/api/src/routes/orders.ts` (`GET /orders/outage-snapshot`, beide Rollen lesen) und `apps/web-staff/src/outage/*` (Ablage, Merker, Bindung, Ansicht), Zustand `outage_snapshot` in `apps/web-staff/src/App.tsx`.
- **Rechtlich offen (Q10/Q75):** ob die Ablage mit Freitext und Adresse zulässig ist, Art. 9 bei „ohne Nüsse“, Löschung bei Zugriff, Anzeige ohne Server-Sitzungsprüfung → Anwalt.
- **Sonderfall:** Fallen IndexedDB und `localStorage`-Merker gleichzeitig kurz aus, kann ein Stand kurz ungelöscht liegen; `load` zeigt dann nichts, solange der Merker nicht schreibbar ist.
- Sentry fehlt noch: Fehler landen nur als Fehlername in der Browser-Konsole → AP-089.

## Wann neu bewerten

- Wenn der Anwalt die Ablage, den Freitext oder die Haltedauer beanstandet (Q10/Q75).
- Wenn fluvo einen gedruckten Bon bekommt (dann braucht die Küche den Stand evtl. nicht mehr).
- Wenn eine Offline-Warteschlange als Arbeitsweg kommt (ADR 0013 neu bewertet).
- Bezug: ADR 0013, 0037, 0042, 0045, 0050; Q10, Q75.
