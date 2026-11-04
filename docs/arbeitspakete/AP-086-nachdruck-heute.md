# AP-086 · Nachdruck aus „Heute“: Bon einer Bestellung erneut ausdrucken

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-04 · **Zuletzt geändert:** 2026-11-04
- **Herkunft:** Auftrag Sirat (2026-11-04)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Ansage steht aus (Epic AP-060)
- **Phase:** —
- **Rang:** 2.95 — Nutzen: Ein verlorener oder unleserlicher Bon lässt sich ersetzen; hängt am Druck-Modul, das noch fehlt
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich auf der Seite „Heute“ eine Bestellung erneut ausdrucken können, damit ein verlorener oder unleserlicher Bon sofort ersetzt ist.

Auf „Heute“ bekommt eine Bestellung im Detailblatt einen sichtbaren Knopf zum Ausdrucken, nicht in der Übersicht (Sirat, 2026-11-04). Der Nachdruck ist in [FA-06](../konzept/anwendungsfaelle/FA-06-bon-druck.md) schon vorgesehen (Ablauf 4d): eine ausdrückliche, protokollierte Aktion des Personals, je Exemplar. Das Blatt auf „Heute“ ist bisher reines Lesen; der Knopf ist dort die erste Aktion und ändert nichts an der Bestellung.

**Vorführung:** Auf „Heute“ eine Bestellung wählen, „Drucken“ tippen, der Bon kommt aus dem echten Drucker; der Verlauf nennt den Nachdruck.

## Einordnung

- **Berührt:** [STACK] [ADR 0039](../decisions/0039-druckweg-star-tsp143iv-cloudprnt.md) (Star CloudPRNT, Druck am Android-Gerät verworfen), [ADR 0008](../decisions/0008-fahrer-teil-spaeter-zwei-bons.md) (zwei Exemplare bei Lieferung) · Regel 7 (Nachdruck als Ereignis), Regel 8 (Bon-Auftrag ohne Personendaten) · FA-06 4d, Datenwörterbuch `print_jobs` (`bon_type = reprint`) · [OFFEN] Q8
- **Business Brain:** —
- **Voraussetzung:** [AP-087](AP-087-druck-modul.md), das Druck-Modul (`packages/modules/printing`, Vorschlag); AP-002 ist nur der Gerätetest und wartet auf den Drucker.
- **Nicht Teil dieses Pakets:** Erstdruck und Notdruck (Druck-Modul), „Fahrer-Bon neu drucken?“ nach einer Adressänderung (FA-11), Knopf in der Übersicht

## Abnahmekriterien

- [ ] „Heute“ zeigt je Bestellung im Detailblatt einen sichtbaren Knopf zum Ausdrucken, nach Prototyp; bedienbar mit Tastatur und Vorleser
- [ ] Der Nachdruck legt genau einen Druckauftrag `reprint` an und schreibt ein Ereignis mit Akteur und Zeit, ohne Personendaten; der Verlauf nennt ihn
- [ ] Lieferung: Es lässt sich wählen, welches Exemplar; nicht automatisch beide (FA-06-T9)
- [ ] Doppeltipp erzeugt keinen zweiten Auftrag; Ausfall oder Drucker-Störung nennt den Grund und bleibt sichtbar, auch wenn das Blatt zu ist (FA-06 4a)
- [ ] Gesperrt mit Grund, nie stumm: nicht quittierte KI-Bestellung (FA-06), stornierte Bestellung (ADR 0009), keine Verbindung
- [ ] Beim Druckstand bleiben Fokus und Rollposition im Blatt stehen; Vorleser-Durchgang von Hand
- [ ] Zwei-Tenant-Test; `pnpm check` und e2e grün; am echten Star TSP143IV geprüft

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skill `fluvo-printing`, `planner` | Einordnung nach dem Druck-Modul |
| 2 | Prototyp `annahme-heute` | Sirat sieht den Knopf vor dem Bau |
| 3 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `tenant-isolation-guard`, `compliance-guard`, `silent-failure-hunter` | Prüfen ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

1. Knopf im Prototyp zeigen (erledigt, siehe Ergebnis).
2. Sirat entscheidet den Weg (siehe unten).
3. Bau nach dem Druck-Modul ([AP-087](AP-087-druck-modul.md), Scheiben S4 und S6).

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

**Stand 2026-11-04, Sirat:** Es soll die Option zum Ausdrucken geben. Der Star TSP143IV ist bestellt und noch nicht da. Kein Browser-Druck als Zwischenlösung ausdrücklich beauftragt; es bleibt beim echten Bon nach ADR 0039.

**Entschieden, Sirat 2026-11-04:** Der Knopf erscheint in der App erst mit dem Druck-Modul ([AP-087](AP-087-druck-modul.md)), nicht vorher gesperrt. Bis dahin gibt es ihn nur im Prototyp.

**Noch zu entscheiden (angefragt 2026-11-04):**

1. Sirat bestätigt den Prototyp oder nennt Befunde.
2. Stornierte Bestellung: gesperrt, weil die Küche den Bon für eine offene Bestellung halten könnte. Empfehlung Jarvis: so lassen. Das ist eine Ableitung aus ADR 0009, keine Entscheidung von Sirat.
3. Soll der Bon das Wort „NACHDRUCK“ tragen, damit die Küche nicht doppelt kocht? Empfehlung Jarvis: ja. Steht als F8 in [AP-087](AP-087-druck-modul.md).

## Ergebnis

**Prototyp, Stand 2026-11-04 (noch nicht von Sirat bestätigt):** `docs/konzept/oberflaechen/prototyp/annahme-heute/`, Zustände „Drucken · …“ in der Leiste oben.

- Der Knopf sitzt im Detailblatt direkt unter dem Stand und über dem Verlauf: auf dem Tablet ohne Rollen sichtbar, und die neue Zeile im Verlauf steht gleich darunter. Keine Knöpfe in der Zeile; bei 360 px ist dort kein Platz.
- Lieferung: zwei Knöpfe „Station drucken“ und „Fahrer/Kunde drucken“. Abholung und Mitnehmen: „Bon drucken“. Antippen druckt sofort, ohne Rückfrage.
- Zustände: läuft (Knopf gesperrt, Doppeltipp ohne Wirkung), gedruckt (vom Drucker bestätigt), Störung „Papier leer“ und „Drucker antwortet nicht“ mit Ausweg, gesperrt mit Grund.
- Störung bleibt bei geschlossenem Blatt als Hinweis oben auf der Seite stehen, mit „Ansehen“.
- Verlauf: `Nachdruck Station angefordert`, dann `gedruckt` oder `nicht gedruckt, Papier leer`, je mit Person und Zeit. Für den Bau heißt das zwei Ereignisse, im Verlauf eine Zeile.

**Geprüft:** im Browser bei 1280 × 800 und 360 px (dazu 320 px), hell und dunkel: kein waagerechtes Rollen, Knöpfe 52 px, keine Konsolenfehler; Abläufe Doppeltipp, Störung, erneuter Versuch, Escape; `kontrast.mjs` grün. `a11y-architect` hat den Code gelesen: zwei Blocker und acht von neun Empfehlungen eingearbeitet (Blatt wird beim Druckstand nicht neu gezeichnet, Alarm wird vor jeder Meldung geleert). Die neunte bleibt eine Prüfung von Hand: Sagt VoiceOver auf dem iPad Meldungen außerhalb des Blatts an?

**Nicht geprüft:** Vorleser (NVDA, VoiceOver), 200 % Zoom, Tablet. Offener Auftrag ans Design-System: Gesperrte Knöpfe unterscheiden sich außer in der Schriftfarbe nicht (`bausteine.css`, alle Oberflächen), im Prototyp nur für das Kontrastdesign lokal ausgeglichen.
