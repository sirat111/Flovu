# AP-002 · Bon-Druck: Gerätetest Star TSP143IV über CloudPRNT

- **Status:** freigegeben
- **Angelegt:** 2026-09-18 · **Zuletzt geändert:** 2026-10-26
- **Herkunft:** Vorschlag Jarvis; am 2026-10-06 umgebaut nach dem Pilot-Befund (Auftrag Sirat)
- **Roadmap-Schritt:** R2
- **Entsteht Code?** nein (Entscheidungsvorlage; ein Prototyp der Android-Hülle bräuchte eine eigene Code-Ansage)
- **Phase:** —
- **Rang:** 5 — Risiko: CloudPRNT und lokaler Rückfall (Q8) sind noch nie am echten Gerät geprüft; Druck ist Voraussetzung für den Pilot-Betrieb
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

> **Entschieden am 2026-10-26 ([ADR 0039](../decisions/0039-druckweg-star-tsp143iv-cloudprnt.md)).** Sirat hat einen **Star TSP143IV** (USB-C + LAN, CloudPRNT) bestellt; der Druck am Android-Handgerät ist verworfen. Die Entscheidungsvorlage (Wege a–c, `/council`) entfällt. Übrig bleibt der **Gerätetest nach Lieferung** — siehe Abnahmekriterien unten.
>
> **Umgebaut am 2026-10-06.** Befund aus dem Pilot-Termin (AP-001, Stufe 4): Am Tresen steht ein Android-POS-Handgerät (4G, Android 13/8.1, eingebauter 58-mm-Thermodrucker, Scanner, NFC), kein Netzwerk-Bondrucker. Sirats Idee: **Die Annahme-App läuft auf diesem Gerät; die Annahme quittiert per Zeitknopf und das Gerät druckt sofort selbst** — kein Server-Abruf (CloudPRNT), kein Webhook. Favorit, aber noch nicht entschieden.

## Ziel

> Als Annahme-Kraft will ich auf dem Gerät, auf dem ich eine Bestellung bestätige, sofort den Bon drucken — auch ohne Internet —, damit ich kein zweites Gerät brauche und der Bon nie ausbleibt.

Eine Entscheidungsvorlage, wie fluvo beim Piloten (und künftig bei ähnlichen Restaurants) druckt, plus ein kurzer Test am echten Gerät. Danach entscheidet Sirat, ADR folgt.

## Einordnung

- **Berührt:** [FEST] Offline-First für Küche und Bon; fluvo verkauft keine Hardware · [STACK] Star CloudPRNT, PWA als Annahme-Oberfläche · [OFFEN] Q8 (lokaler Druck ohne Internet) · ADR 0019 (anpassbar je Restaurant: Druckweg als Einstellung?)
- **Business Brain:** `Zero-Hardware-Start` (A21), `@Hardware & Onboarding`
- **Nicht Teil dieses Pakets:** Bon-Layout, TSE-Block, Modul `printing` bauen

## Abnahmekriterien

- [x] Druckweg entschieden: Star TSP143IV über CloudPRNT, Android-Handgerät verworfen (Sirat 2026-10-26, ADR 0039) — _ersetzt die frühere Entscheidungsvorlage (Wege a–c, `/council`)_
- [ ] Gerät im Netz: LAN, CloudPRNT-Server-URL im Drucker eingetragen, Abfrage-Intervall notiert; das Gerät fragt unseren Testserver ab (Wegwerf-Testskript nur auf Ansage — siehe Testprotokoll)
- [ ] Testbon gedruckt: Umlaute, €-Zeichen, QR, 80 mm und 58 mm, Autocutter, Druckzeit vom Auftrag bis Papier
- [ ] Q8 am Gerät geprüft: kann die PWA ohne Internet lokal drucken (WebPRNT / TLS auf dem Drucker / Private Network Access)? Ergebnis als Antwort auf Q8
- [ ] Für den Piloten geklärt: Netzwerkdose/Router und Steckdose in Kabelreichweite des Tresens
- [ ] Ergebnis im AP, Folgen für Skill `fluvo-printing` und FA-06 benannt; Planung des Moduls `printing` als eigenes AP

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | jarvis | Test am Gerät mit Sirat begleiten, Testprotokoll führen |
| 2 | fluvo-printing, fluvo-offline-pwa (Skills) | bekannte Hürden Druck/PWA, CloudPRNT-Protokoll nachschlagen |
| 3 | silent-failure-hunter | Abfrage-Ausfälle und Nachdruck gegenlesen, bevor das Modul geplant wird |
| 4 | doc-updater | Q8, Roadmap R2, Skill `fluvo-printing` nachziehen |

## Schritte

1. ~~Druckermodell auswählen~~ — Star TSP143IV bestellt (2026-10-26). Testaufbau nach Lieferung beschreiben.
2. Wegwerf-Testskript für die CloudPRNT-Abfrage — nur nach ausdrücklicher Ansage von Sirat (dann „Entsteht Code?" anpassen).
3. Tests am Gerät, Auswertung, Q8 beantworten, Modul-AP anlegen.

## Braucht von Sirat

- Das bestellte Gerät (Star TSP143IV) nach Lieferung; Vorarbeit: [testprotokoll-AP-002-bondruck.md](testprotokoll-AP-002-bondruck.md)
- Ansage, ob ein Wegwerf-Testskript geschrieben werden darf
- Antwort, ob beim Piloten ein Netzwerkkabel am Tresen möglich ist

## Ergebnis

- **2026-10-26 — Druckweg entschieden** ([ADR 0039](../decisions/0039-druckweg-star-tsp143iv-cloudprnt.md)): Star TSP143IV über CloudPRNT; Druck am Android-Handgerät verworfen. Grundlage: Produktseite (USB-C + LAN, CloudPRNT, 58/80 mm, Autocutter, ~250 €) gegen Briefing §4, Skill `fluvo-printing` und ADR 0008 (zwei Bons). Nicht über `/council`, sondern direkte Entscheidung Sirats durch Kauf.
- **2026-11-04 — Modul `printing` als [AP-087](AP-087-druck-modul.md) vorgeschlagen.** Von hier braucht es zusätzlich die Antwort, wie sich der Drucker beim Server ausweist (Token nicht in der URL).
- Gerätetest: _steht aus, bis das Gerät da ist._
