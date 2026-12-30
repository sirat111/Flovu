# AP-086 · Nachdruck aus „Heute“: Bon einer Bestellung erneut ausdrucken

- **Status:** in Arbeit
- **Angelegt:** 2026-11-04 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat (2026-11-04)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-22 (vorgezogen)
- **Phase:** Sichern
- **Rang:** 2.95 — Nutzen: Ein verlorener oder unleserlicher Bon lässt sich ersetzen
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-22 · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich auf der Seite „Heute“ eine Bestellung erneut ausdrucken können, damit ein verlorener oder unleserlicher Bon sofort ersetzt ist.

Auf „Heute“ bekommt eine Bestellung im Detailblatt einen sichtbaren Knopf zum Ausdrucken, nicht in der Übersicht (Sirat, 2026-11-04). Der Nachdruck ist in [FA-06](../konzept/anwendungsfaelle/FA-06-bon-druck.md) schon vorgesehen (Ablauf 4d): eine ausdrückliche, protokollierte Aktion des Personals, je Exemplar. Das Blatt auf „Heute“ ist bisher reines Lesen; der Knopf ist dort die erste Aktion und ändert nichts an der Bestellung.

**Vorführung:** Auf „Heute“ eine Bestellung wählen, „Drucken“ tippen, der Bon kommt aus dem echten Drucker; der Verlauf nennt den Nachdruck.

## Einordnung

- **Berührt:** [STACK] [ADR 0039](../decisions/0039-druckweg-star-tsp143iv-cloudprnt.md) (Star CloudPRNT, Druck am Android-Gerät verworfen), [ADR 0008](../decisions/0008-fahrer-teil-spaeter-zwei-bons.md) (zwei Exemplare bei Lieferung) · Regel 7 (Nachdruck als Ereignis), Regel 8 (Bon-Auftrag ohne Personendaten) · FA-06 4d, Datenwörterbuch `print_jobs` (`bon_type = reprint`) · [OFFEN] Q8
- **Business Brain:** —
- **Voraussetzung:** [AP-087](AP-087-druck-modul.md), das Druck-Modul (`packages/modules/printing`), gebaut; AP-002 ist nur der Gerätetest.
- **Nicht Teil dieses Pakets:** Erstdruck und Notdruck (Druck-Modul), „Fahrer-Bon neu drucken?“ nach einer Adressänderung (FA-11), Knopf in der Übersicht

## Abnahmekriterien

- [ ] „Heute“ zeigt je Bestellung im Detailblatt einen sichtbaren Knopf zum Ausdrucken, nach Prototyp; bedienbar mit Tastatur und Vorleser — geprüft: Knopf und Tastatur (`TodaySheet.print.test.tsx`), vorgeführt 2026-11-27; nicht geprüft: Vorleser
- [ ] Der Nachdruck legt genau einen Druckauftrag `reprint` an und schreibt ein Ereignis mit Akteur und Zeit, ohne Personendaten; der Verlauf nennt ihn — Auftrag und Ereignis geprüft; der Verlauf nennt den Nachdruck noch nicht (S6, wartet auf Q10)
- [x] Lieferung: Es lässt sich wählen, welches Exemplar; nicht automatisch beide (FA-06-T9)
- [x] Doppeltipp erzeugt keinen zweiten Auftrag; Ausfall oder Drucker-Störung nennt den Grund und bleibt sichtbar, auch wenn das Blatt zu ist (FA-06 4a) — `printing-order-reprinted.db.test.ts`, `TodayView.printing.test.tsx`; Störungsanzeige vorgeführt 2026-12-02 (AP-087 Scheibe A)
- [x] Der Bon trägt „NACHDRUCK” (Sirat 2026-11-04)
- [x] Gesperrt mit Grund, nie stumm: nicht quittierte KI-Bestellung (FA-06), stornierte Bestellung (ADR 0009), keine Verbindung
- [ ] Beim Druckstand bleiben Fokus und Rollposition im Blatt stehen; Vorleser-Durchgang von Hand — der Durchgang fehlt
- [ ] Zwei-Tenant-Test; `pnpm check` und e2e grün; am echten Star TSP143IV geprüft — Zwei-Tenant-Test und Ketten grün; die Probe am Drucker fehlt (S7)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skill `fluvo-printing`, `planner` | Einordnung nach dem Druck-Modul |
| 2 | Prototyp `annahme-heute` | Sirat sieht den Knopf vor dem Bau |
| 3 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant` | Tests zuerst |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `tenant-isolation-guard`, `compliance-guard`, `silent-failure-hunter` | Prüfen ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

1. Knopf im Prototyp zeigen (erledigt, von Sirat bestätigt).
2. Sirat entscheidet den Weg (erledigt, siehe unten).
3. Bau in Scheiben (Plan `planner` 2026-11-22, Freigabe offen):
   - **S1** Bon-Layout „NACHDRUCK“ (`modules/printing`); heute weist die Warteschlange jeden Nicht-Erstdruck ab.
   - **S2** Ereignis `order.reprinted`, Kern-Befehl für den Nachdruck, Modul legt den Auftrag an (`schemas`, `core`, `modules/printing`).
   - **S3** Route `POST /orders/:id/reprint` (`apps/api`).
   - **S4** Knöpfe im Detailblatt von „Heute“ (`apps/web-staff`).
   - **S5** Druckzustand und Störungsanzeige in „Heute“ — gebaut als AP-087 Scheibe A, von Sirat am 2026-12-02 bestätigt.
   - **S6** Nachdruck im Verlauf mit Person — berührt Q10, braucht `architect` und Sirats Entscheidung.
   - **S7** Probe am echten Star TSP143IV.
   - Keine Migration erwartet; `database-reviewer` bestätigt das in S2.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-22 (S1 bis S4)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: je Scheibe S1 bis S4 (siehe „Ergebnis“)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen (S1 bis S4)
- [x] 4 · Prüfen — `/review` je Scheibe durch `code-reviewer` und die Wächter aus der Team-Tabelle, S4 dazu `react-reviewer` und `a11y-architect` (ohne Vorwissen), Blocker: keine offen
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-11-27 (13117 Tests, 4881 Datenbank-Tests); committet 2026-11-27, Pull Request 269 von Sirat gemergt am 2026-11-30; Probe am Gerät steht aus (S7)
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung von S4 am 2026-11-27 bestätigt („Passt so"), S5 am 2026-12-02 (AP-087 Scheibe A); offen: S6 und S7

## Braucht von Sirat

**Offen, Stand 2026-12-30:** Probe am echten Star TSP143IV (S7), am besten zusammen mit AP-159 im Restaurant · Durchgang mit einem Vorleser · Name im Verlauf (S6, Q10) · Frage 2 unten.

**Stand 2026-11-04, Sirat:** Es soll die Option zum Ausdrucken geben. Kein Browser-Druck als Zwischenlösung ausdrücklich beauftragt; es bleibt beim echten Bon nach ADR 0039.

**Entschieden, Sirat 2026-11-04:**

1. Der Knopf erscheint in der App erst mit dem Druck-Modul ([AP-087](AP-087-druck-modul.md)), nicht vorher gesperrt. Bis dahin gibt es ihn nur im Prototyp.
2. Der Prototyp ist bestätigt, ohne Befunde.
3. Eine stornierte Bestellung lässt sich nicht drucken, der Knopf ist gesperrt und nennt den Grund.
4. Der Nachdruck-Bon trägt das Wort „NACHDRUCK“, damit die Küche nicht doppelt kocht.

**Ansage für den Bau, Sirat 2026-11-22:** vorgezogen, weil im Piloten ein verlorener Bon sonst nicht zu ersetzen ist. Das WIP-Limit ist damit überschritten (vorgeführte Pakete warten noch auf ihren Abschluss); von Sirat so angesagt.

**Plan freigegeben, Sirat 2026-11-22:** S1 bis S4, Zweig `feat/ap-086-nachdruck`. Dazu entschieden:

1. Der Verlauf zeigt den Nachdruck zunächst ohne Namen der Person; der Name folgt mit Q10 (S6).
2. Die Störungsanzeige (S5) wird als AP-087 S7 gebaut, nach S4. Bis dahin meldet die App nur „angefordert“.
3. Solange ein Auftrag desselben Exemplars offen ist, wird der Nachdruck mit Grund abgelehnt.

**Ansage Sirat 2026-11-23:** S3 und S4 ohne Zwischenfreigabe durcharbeiten. Commit und Push bleiben auf ausdrückliche Ansage; fachliche Entscheidungen bleiben bei Sirat.

**Offen, Entscheidung Sirat (noch nicht vorgelegt):**

1. (aus S2, 2026-11-23) Soll ein Storno noch nicht gedruckte Bons zurückziehen? Heute zieht ein Storno einen schon wartenden Auftrag nicht zurück; betrifft auch den Erstdruck (Lesart F5 der Bon-Inhalte). Vorschlag: ja, als eigenes Stück in AP-087. **Beantwortet 2026-12-02:** ja, als AP-087 Scheibe B (Storno zieht wartende Bons zurück; schon geholte nicht).
2. (aus S4, 2026-11-26) Soll der in der App nach einem unklaren Ausgang gemerkte Tipp (Schlüssel je Bestellung und Exemplar) nach wenigen Minuten ablaufen? Heute läuft er nie ab; ein später bewusst gewollter Nachdruck kann dadurch einmal ohne Bon bleiben. Vorschlag: ja.

## Ergebnis

**S1 · Bon „NACHDRUCK“, Stand 2026-11-22 (committet 2026-11-27, #269):** Ein Auftrag `reprint` wird gerendert, der Bon trägt den Balken „NACHDRUCK“ weiß auf schwarz im Kopf; `changed` bleibt abgewiesen. Tests waren rot (Balken fehlte), Druck-Paket jetzt 203 von 203 grün; `code-reviewer` ohne Blocker. Zwei Datenbank-Tests der Abholroute sind an die neue Anforderung angepasst, ein neuer kam dazu. `pnpm check:throwaway` grün (zusammen mit AP-189). Offen: Zeitzeile „Nachdruck … · Erstdruck …“ aus dem Bon-Muster fehlt (Entscheidung Sirat); zwei Balken untereinander bei Vorbestellung am Gerät ansehen.

**S2a · Kern-Befehl, Stand 2026-11-22 (committet 2026-11-27, #269):** `requestReprint` hängt idempotent `order.reprinted` an (Payload nur das Exemplar) und lehnt mit Grund ab: storniert, nicht quittiert, Exemplar passt nicht, nicht gefunden, Schlüssel anders wiederverwendet. Keine Migration. 22 neue Datenbank-Tests waren rot und sind grün, samt Zwei-Tenant-Test. **Offen:** Ein voller Lauf nach der letzten Korrektur am Personendaten-Tor steht aus; der Akteur ist nicht auf Personen beschränkt; nach dem Notdruck (AP-087 S5) muss „nicht quittiert“ neu betrachtet werden.

**S2b · Druck-Modul, Stand 2026-11-23 (committet 2026-11-27, #269):** Auf `order.reprinted` entsteht genau ein Auftrag `reprint` für das gewählte Exemplar, auch bei doppelter Zustellung; ist für das Exemplar noch ein Auftrag offen, entfällt er mit Warnzeile, ohne Fehler (Architekt, im Rahmen von ADR 0056). `hasOpenCopyJob` steht für die Route bereit. Der Bon trägt „Nachdruck HH:MM · Erstdruck HH:MM“, ohne bestätigten Erstdruck nur die Nachdruck-Zeit. Tests waren rot (13 Unit, 11 Datenbank) und sind grün; `pnpm check:throwaway` grün für S2a und S2b (12999 Tests, 4818 Datenbank-Tests). **Offen:** Wächter-Prüfung läuft; Storno zwischen Tipp und Zustellung wird nicht geprüft; „Erstdruck“ kann die Zeit eines früheren Nachdrucks sein, wenn der Erstdruck nie bestätigt wurde; die Warnzeile geht auf stderr, nicht in den Server-Logger.

**S2 · Prüfung, Stand 2026-11-23 (committet 2026-11-27, #269):** `code-reviewer`, `database-reviewer` (keine Migration bestätigt), `tenant-isolation-guard`, `compliance-guard`, `type-design-analyzer` ohne Blocker. `silent-failure-hunter` fand zwei: Nachdruck ohne aktiven Drucker verschwand spurlos; ein beim Abholen unbrauchbarer Auftrag stand nur im Log. Behoben: Warnzeile mit Grund (`no_printer`, `order_cancelled`, `open_copy_job`), `hasActivePrinter` für die Route, Meldung `server.print_job_unprintable` im Meldeweg (alle Bon-Arten), stiller No-op bei erneuter Zustellung. `pnpm check:throwaway` grün (13004 Tests, 4828 Datenbank-Tests); Nachprüfung durch `silent-failure-hunter` und `code-reviewer` ohne Blocker. Ein Auftrag, den der Drucker nie abholt, bleibt bis zur Störungsanzeige (S5) unbemerkt. **Offen:** Storno, während ein Auftrag schon wartet, zieht ihn nicht zurück (betrifft auch den Erstdruck, Lesart F5 in den Bon-Inhalten, Entscheidung Sirat); Index für die Erstdruck-Abfrage erst bei Bedarf; neue Fehlerart `server.print_job_unprintable` in der Betriebsanleitung noch nachzuziehen (ADR 0060 nachgezogen am 2026-11-30). Für S3: eigene Eingabeform ohne Akteur, Akteur und Restaurant aus der Sitzung.

**S3 · Route, Stand 2026-11-25 (committet 2026-11-27, #269):** `POST /api/orders/:id/reprint` nimmt nur Exemplar und Schlüssel an; Person und Restaurant kommen aus der Sitzung. Sie lehnt vorab mit Grund ab (kein Drucker, Exemplar in Arbeit) und reicht die Gründe des Befehls durch; die Wiederholung mit gleichem Schlüssel bekommt dieselbe Antwort „angefordert“. Drossel 60 je Minute und Gerät. Tests waren rot (Route als Rumpf) und sind grün, samt Zwei-Tenant-Test; `pnpm check:throwaway` grün (13020 Tests, 4876 Datenbank-Tests). `code-reviewer`, `security-reviewer`, `tenant-isolation-guard` ohne Blocker. Nachgebessert: Die Abfrage „Tipp schon protokolliert?“ liegt im Kern (`isReprintRequested`); zwei gleichzeitige Anfragen mit gleichem Schlüssel antworten 409 `request_in_progress` mit `Retry-After` statt Serverfehler; Test für unbekannte ID ohne Drucker. Danach `pnpm check:throwaway` grün (13020 Tests, 4879 Datenbank-Tests), Nachprüfung durch `code-reviewer` ohne Blocker. **Offen:** Wiederkehrende Schlüssel-Konflikte werden nicht gezählt oder gemeldet (anders als bei den Angeboten); für die Drossel fehlt der Rot-Beleg aus einem vollen Lauf.

**S4 · Knöpfe, Stand 2026-11-26 (committet 2026-11-27, #269):** Abschnitt „Ausdrucken“ im Detailblatt zwischen Stand und Verlauf: Lieferung „Station drucken“ und „Fahrer/Kunde drucken“, sonst „Bon drucken“. Gesperrt mit Grund (keine Verbindung, storniert, nicht quittiert schon vorab); während der Anfrage nur dieser Knopf gesperrt; die App meldet „angefordert“, nie „gedruckt“. Ablehnungen des Servers sichtbar und angesagt. Nach unklarem Ausgang bleibt der Schlüssel je Bestellung und Exemplar erhalten, auch über das Schließen des Blatts, solange „Heute“ offen ist; der Text nennt den Ausgang unklar. Tests waren rot und sind grün; `code-reviewer`, `react-reviewer`, `a11y-architect` ohne Blocker; `pnpm check:throwaway` grün (13115 Tests, 4879 Datenbank-Tests). **Nicht geprüft:** Vorleser, echtes Tablet, 200 % Zoom, Kontrastdesign, e2e; axe ist in der Tablet-App nicht eingerichtet. **Offen:** Der Verlauf zeigt Nachdrucke nicht (S6); bei 429 sperrt der Knopf nicht für die Wartezeit; ein behaltener Schlüssel läuft nie ab, ein später bewusst gewollter Nachdruck kann dadurch einmal ohne Bon bleiben (Frage an Sirat); drei Test-Erwartungen wurden auf den neuen Wortlaut umgestellt (im Commit begründen).

**Vorführung vorbereitet, Stand 2026-11-27 (committet 2026-11-27, #269):** `pnpm serve:printer:throwaway` startet die App mit Wegwerf-Datenbank, Testdaten und einem angemeldeten Drucker ohne Gerät (`pnpm seed --printer`); die Testdaten geben ihre Ereignisse vorher weiter, sonst wartet für jede Bestellung ein Erstdruck und jeder Nachdruck wird abgelehnt. Im Browser von Jarvis durchgeklickt: erster Tipp „Station angefordert“ (Server 200), späterer Tipp „wartet schon auf den Drucker“ (409), stornierte Bestellung gesperrt mit Grund. **Sirat hat die Vorführung von S4 am 2026-11-27 bestätigt** („Passt so“). **Beobachtet:** Ein zweiter Tipp innerhalb etwa einer Sekunde meldet noch einmal „angefordert“, weil der Auftrag des ersten erst mit der nächsten Weitergabe entsteht; ein zweiter Bon entsteht nicht (das Druck-Modul verwirft ihn mit Warnzeile), im Protokoll stehen aber zwei Wünsche. **Nicht geprüft:** die zwei neuen Datenbank-Tests waren nicht einzeln rot zu sehen (kein Einzellauf ohne Umgebungsdatei). `pnpm seed` im Hauptordner bricht ab, solange Sirats Umgebungsdatei alte Namen `FLUVO_…` trägt (`pnpm env:rename .env`); `serve:throwaway` ist davon betroffen, der neue Befehl nicht.

**Prototyp, von Sirat bestätigt am 2026-11-04:** `docs/konzept/oberflaechen/prototyp/annahme-heute/`, Zustände „Drucken · …“ in der Leiste oben.

- Der Knopf sitzt im Detailblatt direkt unter dem Stand und über dem Verlauf: auf dem Tablet ohne Rollen sichtbar, und die neue Zeile im Verlauf steht gleich darunter. Keine Knöpfe in der Zeile; bei 360 px ist dort kein Platz.
- Lieferung: zwei Knöpfe „Station drucken“ und „Fahrer/Kunde drucken“. Abholung und Mitnehmen: „Bon drucken“. Antippen druckt sofort, ohne Rückfrage.
- Zustände: läuft (Knopf gesperrt, Doppeltipp ohne Wirkung), gedruckt (vom Drucker bestätigt), Störung „Papier leer“ und „Drucker antwortet nicht“ mit Ausweg, gesperrt mit Grund.
- Störung bleibt bei geschlossenem Blatt als Hinweis oben auf der Seite stehen, mit „Ansehen“.
- Verlauf: `Nachdruck Station angefordert`, dann `gedruckt` oder `nicht gedruckt, Papier leer`, je mit Person und Zeit. Für den Bau heißt das zwei Ereignisse, im Verlauf eine Zeile.

**Geprüft:** im Browser bei 1280 × 800 und 360 px (dazu 320 px), hell und dunkel: kein waagerechtes Rollen, Knöpfe 52 px, keine Konsolenfehler; Abläufe Doppeltipp, Störung, erneuter Versuch, Escape; `kontrast.mjs` grün. `a11y-architect` hat den Code gelesen: zwei Blocker und acht von neun Empfehlungen eingearbeitet (Blatt wird beim Druckstand nicht neu gezeichnet, Alarm wird vor jeder Meldung geleert). Die neunte bleibt eine Prüfung von Hand: Sagt VoiceOver auf dem iPad Meldungen außerhalb des Blatts an?

**Nicht geprüft:** Vorleser (NVDA, VoiceOver), 200 % Zoom, Tablet. Offener Auftrag ans Design-System: Gesperrte Knöpfe unterscheiden sich außer in der Schriftfarbe nicht (`bausteine.css`, alle Oberflächen), im Prototyp nur für das Kontrastdesign lokal ausgeglichen.
