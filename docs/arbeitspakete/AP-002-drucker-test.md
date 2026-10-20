# AP-002 · Druck auf dem Annahme-Gerät: Entscheidungsvorlage und Gerätetest

- **Status:** freigegeben
- **Angelegt:** 2026-09-18 · **Zuletzt geändert:** 2026-10-20
- **Herkunft:** Vorschlag Jarvis; am 2026-10-06 umgebaut nach dem Pilot-Befund (Auftrag Sirat)
- **Roadmap-Schritt:** R2
- **Entsteht Code?** nein (Entscheidungsvorlage; ein Prototyp der Android-Hülle bräuchte eine eigene Code-Ansage)
- **Phase:** —
- **Rang:** 5 — Risiko: Der Pilot hat **keinen Star-Netzwerkdrucker**, sondern ein Android-Handgerät mit eingebautem 58-mm-Drucker — kippt den [STACK]-Druckweg CloudPRNT
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

> **Umgebaut am 2026-10-06.** Befund aus dem Pilot-Termin (AP-001, Stufe 4): Am Tresen steht ein Android-POS-Handgerät (4G, Android 13/8.1, eingebauter 58-mm-Thermodrucker, Scanner, NFC), kein Netzwerk-Bondrucker. Sirats Idee: **Die Annahme-App läuft auf diesem Gerät; die Annahme quittiert per Zeitknopf und das Gerät druckt sofort selbst** — kein Server-Abruf (CloudPRNT), kein Webhook. Favorit, aber noch nicht entschieden.

## Ziel

> Als Annahme-Kraft will ich auf dem Gerät, auf dem ich eine Bestellung bestätige, sofort den Bon drucken — auch ohne Internet —, damit ich kein zweites Gerät brauche und der Bon nie ausbleibt.

Eine Entscheidungsvorlage, wie fluvo beim Piloten (und künftig bei ähnlichen Restaurants) druckt, plus ein kurzer Test am echten Gerät. Danach entscheidet Sirat, ADR folgt.

## Einordnung

- **Berührt:** [FEST] Offline-First für Küche und Bon; fluvo verkauft keine Hardware · [STACK] Star CloudPRNT, PWA als Annahme-Oberfläche · [OFFEN] Q8 (lokaler Druck ohne Internet) · ADR 0019 (anpassbar je Restaurant: Druckweg als Einstellung?)
- **Business Brain:** `Zero-Hardware-Start` (A21), `@Hardware & Onboarding`
- **Nicht Teil dieses Pakets:** Bon-Layout, TSE-Block, Modul `printing` bauen

## Abnahmekriterien

- [ ] Genaues Gerätemodell und Hersteller bekannt (von Sirat), Druck-Schnittstelle des Herstellers recherchiert (SDK, Android-Druckdienst, ESC/POS über Bluetooth/intern)
- [ ] Drei Wege bewertet (Aufwand, Offline, Notdruck nach Frist, Zwei Exemplare bei Lieferung auf 58 mm, Wartung, Übertragbarkeit auf andere Restaurants): **a)** Annahme-App auf dem Gerät mit dünner Android-Hülle, Druck über Hersteller-SDK · **b)** zusätzlicher Star-Drucker mit CloudPRNT (Hardware-Kauf) · **c)** Web-App druckt über Android-Druckdienst/Bluetooth ohne Hülle
- [ ] Prüfen, ob der Notdruck nach Frist (FA-06) und das Quittieren per Zeitknopf (Runde 58) auf dem Gerät tragen
- [ ] Kurzer Gerätetest (wenn möglich): Testbon aus einer Web-Seite bzw. einer Test-App, Umlaute und €-Zeichen, Druckzeit
- [ ] `/council` zur Wahl, Sirat entscheidet, ADR-Entwurf durch `architect`; Q8 beantwortet; Folgen für FA-06, Briefing [STACK] und Skill `fluvo-printing` benannt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | jarvis | Gerätedaten von Sirat holen, Test am Gerät begleiten |
| 2 | fluvo-printing, fluvo-offline-pwa (Skills) | bekannte Hürden Druck/PWA |
| 3 | architect | Wege bewerten, [STACK]-Folge (Android-Hülle), ADR-Entwurf |
| 4 | /council | vier unabhängige Stimmen vor Sirats Entscheidung |
| 5 | doc-updater | Q8, Roadmap R2, Skill `fluvo-printing` nachziehen |

## Schritte

1. Druckermodell auswählen, Testaufbau beschreiben.
2. Wegwerf-Testskript für die CloudPRNT-Abfrage — nur nach ausdrücklicher Ansage von Sirat (dann „Entsteht Code?" anpassen).
3. Tests am Gerät, Auswertung, ADR-Entwurf.

## Braucht von Sirat

- Einen Star-Drucker nur, falls der Favorit (Druck direkt am Android-Handgerät) verworfen wird. Vorarbeit zum Star-Weg (CloudPRNT/WebPRNT): [testprotokoll-AP-002-bondruck.md](testprotokoll-AP-002-bondruck.md)
- Ansage, ob ein Wegwerf-Testskript geschrieben werden darf

## Ergebnis

_Noch offen._
