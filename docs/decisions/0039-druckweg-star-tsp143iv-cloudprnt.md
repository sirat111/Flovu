# 0039 · Druckweg: Star TSP143IV über CloudPRNT — Druck am Android-Handgerät verworfen

- **Status:** entschieden
- **Datum:** 2026-10-26
- **Stufe:** [STACK] bestätigt — Bon-Druck über **Star CloudPRNT** bleibt der Druckweg (Briefing §4 „Bon-Druck“). Berührt [OFFEN] Q8 (lokaler Druck ohne Internet) und [AP-002](../arbeitspakete/AP-002-drucker-test.md). Keine [FEST]-Entscheidung wird neu verhandelt.
- **Entschieden von:** Sirat, 2026-10-26 (Gerät bestellt). Vorlage: Jarvis, Bewertung der Produktseite gegen Briefing, AP-002 und Skill `fluvo-printing`.

## Anlass

Seit dem Pilot-Termin vom 2026-09-25 stand im Raum, dass der Bon nicht über einen Star-Netzwerkdrucker, sondern über das **Android-Handgerät des Piloten** (eingebauter 58-mm-Drucker) gedruckt wird. AP-002 sollte dafür drei Wege bewerten (Android-Hülle mit Hersteller-SDK · zusätzlicher Star-Drucker · Web-App über Android-Druckdienst). Sirat hat die Frage am 2026-10-26 durch den Kauf eines **Star TSP143IV** (Variante USB-C + LAN, CloudPRNT, 58/80 mm, Autocutter) entschieden.

## Entscheidung

1. **fluvo druckt über Star CloudPRNT.** Der Drucker fragt den fluvo-Server ab; keine Software im Laden. Das entspricht dem Briefing und dem Skill `fluvo-printing`.
2. **Referenzgerät ist der Star TSP143IV (USB-C + LAN).** Entwicklung, Tests und die erste Pilot-Installation laufen gegen dieses Modell. Andere CloudPRNT-Geräte von Star (mC-Print2/3, auch mit WLAN/Bluetooth) gelten als gleichwertig, sobald sie das Protokoll sprechen — das Modul `printing` bindet sich an das Protokoll, nicht an das Modell.
3. **Der Weg „Druck am Android-Handgerät“ ist verworfen.** Keine Android-Hülle, kein Hersteller-SDK, kein Druck über den Android-Druckdienst. Das Handgerät des Piloten kann als Anzeige-Gerät (PWA) weiter dienen; gedruckt wird am Star.
4. **Papierbreite 80 mm** als Standard für Küchen- und Fahrerbon (ADR 0008: zwei Bons je Lieferung). 58 mm bleibt möglich, ist aber nicht das Layout-Ziel.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Star TSP143IV über CloudPRNT (gewählt)** | exakt der [STACK]-Weg; keine Software im Laden; LAN-Kabel robuster als WLAN; 80 mm für zwei Bons; günstigstes Star-Modell mit CloudPRNT; Modul `printing` auf andere Restaurants übertragbar | zusätzliches Gerät am Tresen (Strom, Netzwerkkabel) — widerspricht dem Zero-Hardware-Start (A21) für den Piloten; kein WLAN/Bluetooth am IV-Modell |
| Annahme-App auf dem Android-Handgerät, Druck über Hersteller-SDK | kein zweites Gerät; Druck auch ohne Internet | eigene Android-Hülle (neuer [STACK]-Bestandteil), Bindung an einen Gerätehersteller, 58 mm, schwer auf andere Restaurants übertragbar, Pflege eines zweiten Auslieferungswegs |
| Web-App druckt über Android-Druckdienst/Bluetooth | keine Hülle | unzuverlässig je Gerät und Android-Version, kein definiertes Layout, kein Notdruck nach Frist steuerbar |

## Prüfung gegen die zehn Regeln

| Regel | Betroffen durch | Ergebnis |
|---|---|---|
| 1 Modularer Monolith | CloudPRNT-Abfrage ist eine Route im Fastify-Server, Warteschlange in Postgres | eingehalten |
| 6 Mandantentrennung | Drucker meldet sich mit einem Geräte-Token, gebunden an Tenant | beim Bau prüfen (Zwei-Tenant-Test Pflicht) |
| 8 Keine Personendaten in Logs/URLs | Bon-Inhalt läuft im Antwort-Body, nie in der URL; Logs nur Auftrags-IDs | beim Bau prüfen |
| 10 Anbieter hinter Adaptern | `PrintProvider`-Adapter; CloudPRNT ist der erste | eingehalten |

## Folgen

- **AP-002** wird umgewidmet: Die Entscheidungsvorlage entfällt; übrig bleibt der **Gerätetest** nach Lieferung (Testprotokoll liegt bereit) — Netzwerkeinrichtung, Abfrage-Intervall, Testbon mit Umlauten und €, Druckzeit, und die Offline-Frage (Q8: kann das IV-Modell lokal aus der PWA drucken — WebPRNT, TLS, Private Network Access?).
- **Q8** bleibt offen, ist aber wieder auf den ursprünglichen Fall zurückgestellt (separater LAN-Drucker). Der Rückfall bei Internetausfall bleibt wie entschieden: handgeschriebener Zettel, Nachdruck nach Netz-Rückkehr (FA-14, 2a).
- **Roadmap R2** zeigt wieder den Star-Weg. Der Hinweis im Briefing (§7 „Inzwischen entschieden“) wird auf diesen ADR gesetzt.
- **Beim Piloten** braucht es eine Netzwerkdose oder einen Router in Kabelreichweite des Tresens und eine Steckdose — vor der Installation klären.
- **Business Brain:** Annahme A21 (Zero-Hardware-Start) gilt für den Piloten nicht mehr vollständig — ein Drucker (~250 €) wird gestellt oder gekauft. Nachtrag im Vault durch Sirat.
- **Modul `printing`** wird als eigenes AP geplant (Phase 1 nach Lieferung des Geräts); nicht vor dem 29.10. erreichbar.
