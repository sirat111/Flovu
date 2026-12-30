# AP-002 · Bon-Druck: Gerätetest Star TSP143IV über CloudPRNT

- **Status:** in Arbeit
- **Angelegt:** 2026-09-18 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Vorschlag Jarvis; am 2026-10-06 umgebaut nach dem Pilot-Befund (Auftrag Sirat)
- **Roadmap-Schritt:** R2
- **Entsteht Code?** ja — nur Wegwerf-Testserver unter `tools/risikotests/ap-002/`, nicht im Produkt (Ansage Sirat 2026-11-05)
- **Phase:** —
- **Rang:** 5 — Risiko: Druck ohne Internet (Q8) ist nie am echten Gerät geprüft; der Pilot hängt nicht daran
- **Epic:** —
- **In Arbeit seit:** 2026-11-05 · **Fertig am:** —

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
- [x] Gerät im Netz: LAN, CloudPRNT-Server-URL im Drucker eingetragen, Abfrage-Intervall notiert; das Gerät fragt unseren Testserver ab (Wegwerf-Testskript nur auf Ansage — siehe Testprotokoll) — _geprüft 2026-11-05, Abstand gemessen rund 5,05 s_
- [ ] Testbon gedruckt: Umlaute, €-Zeichen, QR, 80 mm und 58 mm, Autocutter, Druckzeit vom Auftrag bis Papier — _alles geprüft außer 58 mm und Stoppen bis Papier fertig (Server misst bis Bestätigung)_
- [ ] Q8 am Gerät geprüft: kann die PWA ohne Internet lokal drucken (WebPRNT / TLS auf dem Drucker / Private Network Access)? Ergebnis als Antwort auf Q8
- [x] Für den Piloten geklärt: Netzwerkdose/Router und Steckdose in Kabelreichweite des Tresens — _laut Sirat möglich, 2026-11-05_
- [x] Ergebnis im AP, Folgen für Skill `fluvo-printing` und FA-06 benannt; Planung des Moduls `printing` als eigenes AP — Skill nennt die Befunde am Gerät, FA-06 die Warnung und Q8; Modul: [AP-087](AP-087-druck-modul.md)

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

- Entscheidung, ob 58 mm und der Druck ohne Internet (Q8) in diesem Paket bleiben. Der Pilot druckt auf 80 mm, und bei Internetausfall gilt der Zettel ([ADR 0013](../decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md)).
- Bleiben sie: Zeit am Drucker mit einer 58-mm-Rolle und einem Android-Gerät am USB-Anschluss. Protokoll: [testprotokoll-AP-002-bondruck.md](testprotokoll-AP-002-bondruck.md)

## Ergebnis

- **2026-10-26 — Druckweg entschieden** ([ADR 0039](../decisions/0039-druckweg-star-tsp143iv-cloudprnt.md)): Star TSP143IV über CloudPRNT; Druck am Android-Handgerät verworfen. Grundlage: Produktseite (USB-C + LAN, CloudPRNT, 58/80 mm, Autocutter, ~250 €) gegen Briefing §4, Skill `fluvo-printing` und ADR 0008 (zwei Bons). Nicht über `/council`, sondern direkte Entscheidung Sirats durch Kauf.
- **2026-11-04 — Modul `printing` als [AP-087](AP-087-druck-modul.md) vorgeschlagen.** Von hier braucht es zusätzlich die Antwort, wie sich der Drucker beim Server ausweist (Token nicht in der URL).
- **2026-11-05 — Gerät eingerichtet:** Am Router per LAN, Weboberfläche erreichbar, Passwort geändert, Status „Ready“. CloudPRNT ist vorhanden, Abfrage-Abstand ab Werk 5 s.
- **2026-11-05 — Befund WebPRNT:** Laut [Star-Tabelle](https://star-m.jp/products/s_print/sdk/webprnt/manual/en/_interfaceTable.htm) kein WebPRNT über LAN beim TSP143IV-UE, nur über USB mit Android; die Weboberfläche zeigt auch keinen Menüpunkt dazu. Spaltenzuordnung der Tabelle aus der Reihenfolge abgeleitet, am Gerät nicht ausprobiert. Folge siehe Q8.
- **2026-11-05 — Testserver:** `tools/risikotests/ap-002/cloudprnt-testserver.mjs`, gegen simulierten und echten Drucker gelaufen.
- **2026-11-05 — Erster Testbon am Gerät:** Abfrage, Abholung und Bestätigung funktionieren (StarPRNT-Format). Foto von Bon 1: Umlaute, ß, €, Fettdruck, doppelte Schriftgröße, 48 Zeichen je Zeile und Schnitt in Ordnung, QR sauber gedruckt.
  - QR mit dem Handy gelesen (Sirat).
  - Zeit vom Bereitstellen bis zur Bestätigung ohne Störung: 3,28 s · 3,43 s · 6,40 s (drei Messungen, Abfrage-Abstand 5 s). Bis Papier fertig nicht von Hand gestoppt.
  - Bon 1 (17,33 s): Direkt davor fragte der Drucker `/cloudprnt-setting.json` ab, was sonst nur nach einem Neustart vorkam. Vermutlich also ein Neustart, Ursache nicht belegt. Die Antwort 404 stört den Druck nicht.
- **2026-11-05 — Fehlerfälle am Gerät (je einmal, Verhalten laut Server-Protokoll und Sirats Beobachtung):**
  - **Papier leer und Deckel offen:** Der Drucker meldet `410 Out of paper` bzw. `420 Cover Open` und holt in dieser Zeit nichts ab. Sobald der Status wieder `200` ist, holt und druckt er den wartenden Bon. Statuswechsel meldet er sofort, nicht erst beim nächsten Abstand.
  - **Strom weg nach dem Abholen, vor der Bestätigung:** Nach dem Neustart holt er denselben Auftrag erneut, druckt und bestätigt. Es kam genau ein Bon (Sirat). Fällt der Strom erst nach dem Druck und vor der Bestätigung aus, ist ein Doppeldruck weiter möglich (nicht getestet).
  - **Server weg:** Der Drucker fragt nach dem Neustart des Servers von selbst wieder ab und druckt normal. Kurze Pause, nicht die vollen 60 s. Ein echter Internetausfall am Router ist nicht getestet.
- **Folge für das Modul `printing`:** Warnung „Bon nicht gedruckt“ ist baubar, Status über die Zahl am Anfang des `statusCode` auswerten (der Text ist laut Star nur zur Protokollierung). Abholen zählt nicht als gedruckt, erst die Bestätigung. Ein abgeholter Auftrag bleibt bis dahin abrufbar. Der Pfad `cloudprnt-setting.json` kommt beim Start und braucht nur eine 404.
- **2026-11-05 — Befund Datenschutz:** Der Testausdruck zeigt „Star Micronics Cloud: Service ENABLE, Receipt Upload ENABLE“. Laut Star bietet der Dienst digitalisierte Bondaten und Fernkonfiguration; ob ohne Konto und Registrierung etwas übertragen wird und ob das der Werkszustand ist, sagt das Handbuch nicht. Die Weboberfläche zeigt ohne Konto nur „Connect your printer“ und hat keinen Schalter; auch in der Star-Konfigurationsspezifikation fand sich keiner. Bisher liefen nur erfundene Testdaten. Vor echten Bons muss geklärt sein, ob etwas übertragen wird (Anfrage an Star).
- **2026-11-05 — Gerätedaten:** Modell TSP143IV-UE, Firmware 3.4 (laut Star Device Monitor). Der Drucker ist testweise mit einem Star-Konto verbunden.
- **2026-11-05 — Q87 erledigt (Sirat):** Bon-Inhalte landen nicht in der Star-Cloud, das Thema ist für fluvo irrelevant. Digital Journal zeigte nur Anzahl und Länge der Drucke.
- Offen: 58 mm nicht getestet, Druck über USB mit Android nicht getestet (Q8).
