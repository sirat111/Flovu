# K3 · Zustandsmodell der Bestellung (Piloten-Durchstich)

**Status:** abgenommen (2026-10-06, Kreuzverhör Runde 56, Sirat) — **mit zwei ausdrücklichen Vorbehalten:** Q3 (fiskalische Behandlung von Storno und `ended_unpaid`, Steuerberaterin) und FA-01 9b „Rückruf nötig" (außerhalb der Durchstich-Spur, ADR 0014). Beide bleiben offen, **blockieren AP-017…AP-022 aber nicht**. Historie: Gegenlesen `architect` 2026-09-23 eingearbeitet; Q13 entschieden (ADR 0015); Rest-Unterpunkte 1 und 2 sowie `ended_unpaid` als eigenes Ende entschieden (Runde 53, 2026-09-23); Tagesabschluss blockiert bei offenen Bestellungen entschieden (Runde 55, Q31, 2026-09-23); Durchgang mit Sirat (Runden 52–55); Kreuzverhör Runde 56 (2026-10-06) eingearbeitet. **Nachtrag Runde 57 (2026-10-06, Kreuzverhör K5):** Punkt 3 des Pflichtgrund-Sonderfalls präzisiert — die feste Grundliste gilt für jedes Restaurant (Literal-Union), zusätzlich eigene Gründe je Restaurant (`tenant_end_reasons`, ausblenden statt löschen); im Ereignis steht ein **Code**, nie Freitext (Leitlinie „anpassbar je Restaurant", ADR [0019](../decisions/0019-anpassbar-je-restaurant.md)). Übrige Runde-56-Inhalte unverändert.

**Zweck:** Festlegen, welche Zustände eine Bestellung im **Piloten** durchläuft, wer welchen Übergang auslöst, was er bewirkt und wie Storno, Doppelklick, Notdruck und „Rückruf nötig" abgebildet werden. Maßgeblich ist die **Übergangstabelle**; weicht sie vom Diagramm ab, ist das ein Befund.

> **Berührt [FEST 2] / Briefing §5.3 — nicht still überschrieben.** Die feste Kette lautet `Eingegangen → In Küche → Fertig → Unterwegs → Geliefert → Abgerechnet` mit Storno als eigenem Pfad. Der Piloten-Schnitt (ADR 0006/0008/0010/0013) benutzt davon nur eine **Teilmenge** und ergänzt zwei Enden (Tresen-Übergabe, Ende ohne Bezahlung). Der reduzierte Weg ist **entschieden** ([ENTSCHIEDEN Sirat 2026-09-23], **ADR 0015**, Runden 52–53), gilt aber nur für den Piloten; die **Änderung von Briefing §5.3 bleibt Sirats Sache** und ist offen. Die vollen Zustände bleiben im Datenmodell (K5) vorgesehen.

## Zustandsdiagramm (Pilot)

```mermaid
stateDiagram-v2
    direction LR
    [*] --> received : order.created
    received --> delivered : order.delivered
    received --> handed_over : order.handed_over
    received --> ended_unpaid : order.ended_unpaid
    received --> cancelled : order.cancelled
    delivered --> cancelled : order.cancelled
    handed_over --> cancelled : order.cancelled
    delivered --> [*]
    handed_over --> [*]
    ended_unpaid --> [*]
    cancelled --> [*]

    note right of received
      Merkmale (kein Zustand):
      quittiert / unquittiert [KI, ADR 0010],
      Bestellart, Vorbestellung + Wunschzeit,
      Test, Notiz, Zahlung.
      order.amended = neues Ereignis, kein Statuswechsel.
    end note
```

**Legende / Zustände im Piloten**

| Zustand (Code / Deutsch) | Bedeutung | Terminal? |
|---|---|---|
| `received` / Eingegangen | Bestellung ist angelegt (Startzustand jeder Bestellung, jeder Bestellart). Küchen-Status werden im Piloten **nicht** gesetzt, die Bestellung bleibt hier bis zum Endübergang. | nein |
| `delivered` / Geliefert | Lieferung: die Annahme hat „geliefert" gedrückt (kein Fahrer, keine Zahlart im System, ADR 0008). | ja |
| `handed_over` / Übergeben und bezahlt | Abholung/Mitnehmen: am Tresen übergeben **und** bezahlt (bar/Gutschein, FA-15). | ja |
| `ended_unpaid` / Ohne Bezahlung beendet | Nie abgeholt/nie kassiert: **eigenes** Ende mit Pflichtgrund durch Annahme oder Inhaber (FA-15/FA-16), getrennt vom Storno-Pfad, mit eigenem Ereignis `order.ended_unpaid` — damit Schwund und Storno getrennt auswertbar sind ([ENTSCHIEDEN Sirat 2026-09-23], Runde 53). Die **fiskalische** Behandlung bleibt offen (Q3, Steuerberaterin). | ja |
| `cancelled` / Storniert | Storno als eigener, protokollierter Pfad, mit Grund und Akteur (FA-11). | ja |

**Erst mit dem Fahrer-Teil / später (nicht Teil dieses Modells, ADR 0008; Q13):**
`in_kitchen` / In Küche und `ready` / Fertig — im Piloten **nicht von Hand gesetzt** (keine Küchen-Status); `out_for_delivery` / Unterwegs — **kein Fahrer** im Piloten; `settled` / Abgerechnet — im Piloten **kein** Bestellstatus: **`delivered` ist im Piloten das Ende einer Lieferung, es folgt kein „Abgerechnet"** ([ENTSCHIEDEN Sirat 2026-09-23], Runde 53). Die Geldabrechnung der Lieferungen läuft im Piloten **auf Papier** (ADR 0008) und ändert keinen Bestellstatus; die Tresen-Abrechnung ist ein Aggregat je Mitarbeiter (FA-16). `settled` wird **später mit der Fahrer-App** zwischen `delivered` und dem Ende eingeschoben (ADR 0015 Punkt 4).

**Zukunftssicherheit — Vorgabe für K5/Code.** Das spätere Einschieben der FEST-Zustände (`in_kitchen`/`ready`/`out_for_delivery`/`settled`) **zwischen** `received` und den heutigen Enden ist unkritisch, weil das Event-Log **Tatsachen** protokolliert, nicht den Graphen: historische `order_events` bleiben gültig, egal wie die Übergangstabelle später aussieht ([FEST 7], kein Daten-Rückbau). Damit das trägt, gelten drei Vorgaben:

- **`OrderStatus` als String-Literal-Union aus dem Zod-Schema plus Textspalte** (ggf. mit CHECK-Constraint, per neuer Migration ersetzbar) — **kein** Postgres-`ENUM`-Typ (schwer erweiter- und umsortierbar; deckt sich mit `typescript.md` „keine enums").
- **„offen" vs. „terminal" nicht an einzelne Statuswerte binden.** Nicht `status = 'received'` als „offen" verdrahten, sonst brechen Monitoring/Listen beim Einschieben neuer Zustände. Stattdessen **abgeleitete Mengen** `OPEN_STATES` / `TERMINAL_STATES` an **einer** Stelle im Kern definieren.
- **Ereignisnamen bleiben bedeutungsstabil** (`order.delivered` heißt „Lieferung abgeschlossen" — bleibt gültig, auch wenn später `out_for_delivery → delivered` davorsteht); jedes Übergangs-Event trägt `from`/`to` im Payload, damit der Trail bei wachsender Tabelle lesbar bleibt.

## Übergangstabelle

| Von → Nach | Auslöser (wer) | Bedingung | Ereignis (K6 vorläufig) | Nebenwirkung | Quelle |
|---|---|---|---|---|---|
| — → `received` | KI/System (FA-01) **oder** Annahme von Hand (FA-05) | KI: ausdrückliche Bestätigung des Anrufers. Hand: Anlegen. Vorher Prüfung Entitlements → Öffnungszeit → Speisekarte → Liefergebiet → Mindestbestellwert; Preise/Texte eingefroren | `order.created` (actor `voice` \| user) | KI: **kein** Sofort-Bon, Annahme-Gerät **signalisiert**. Hand: gilt als **direkt quittiert** → Bon sofort | Briefing §5.3/§5.4, FA-01, FA-05 |
| `received` → `delivered` | Annahme | Bestellart **Lieferung**; die Annahme weiß, dass geliefert wurde | `order.delivered` (actor user) | **Keine** Zahlart, **kein** Bar-Eingang erfasst (Papier, ADR 0008) | ADR 0008 (Runde 26), FA-06, Q13 |
| `received` → `handed_over` | Annahme (angemeldete kassierende Person) | Bestellart **Abholung/Mitnehmen**; am Tresen übergeben; Zahlung ist erfasst (Mitnehmen bereits bei Anlage, Abholung spätestens bei Übergabe) | `order.handed_over` (actor user) | Bareinnahme fließt in den Abschluss je Mitarbeiter (FA-16), **nicht** in einen Fahrer-Kassensturz | FA-15, FA-16 |
| `received` → `ended_unpaid` | Annahme (mit Pflichtgrund) **oder** Inhaber | Bon gedruckt, nie kassiert/übergeben (z. B. nie abgeholt) **oder** eine **Lieferung, die zurückkommt (nicht zustellbar)** — Schwund, **kein** Storno, **kein** neuer Zustand (Runde 56); **oder** am Tagesende bewusst ohne Bezahlung beendet (FA-16); **Grund Pflicht** (feste Kategorie, siehe unten); per Definition **ohne** erfasste Zahlung | `order.ended_unpaid` (**Kategorie**, actor = Mitarbeiter-ID, kein Name) | Sichtbar in der Liste offener/nicht kassierter Bestellungen (FA-16); protokolliert im Inhaber-Log; **eigenes** Ende getrennt vom Storno (Schwund ≠ Annullierung); der eigene Weg für „nicht zustellbar" entsteht erst mit der Fahrer-App (ADR 0008) | FA-15 (2a), FA-16 (3a), ADR 0010, ADR 0015; Runde 53/56; fiskalisch Q3 |
| `received` → `cancelled` | Annahme, **solange keine Zahlung erfasst**; sonst **nur Inhaber** | Storno; **Grund Pflicht** (feste Kategorie, siehe unten); Küche organisatorisch abgeklärt (kein Küchen-Status im System). Achtung: ein bezahltes **Mitnehmen** ist `paid` bereits in `received` (FA-15 1a) → Storno = Storno **nach** Zahlung → **nur Inhaber** | `order.cancelled` (**Kategorie**, actor = Mitarbeiter-ID) | **Kein** Storno-Bon, **keine** eigene Anzeige; sichtbar in Übersicht/Log; Küche per Zuruf | FA-11, FA-15 (4c), ADR 0007/0009/0010/0011 |
| `delivered` / `handed_over` → `cancelled` | **nur Inhaber** | Storno **aus einem Endzustand** (unabhängig davon, ob eine Zahlung erfasst wurde — bei `delivered` gibt es im Piloten keine, ADR 0008); **nur bis zum Tagesabschluss des Fälligkeitstags** (Runde 56) — danach ist der Tag zu, die Bestellung bleibt; Grund Pflicht (Kategorie, nur Inhaber: „Reklamation"); fiskalische Behandlung **offen** | `order.cancelled` (Kategorie, actor = Inhaber-ID) | Wie oben; spätere Kulanz läuft außerhalb des Systems, später als eigener Vorgang „Erstattung" (kein Storno); Erstattung/Signatur/DSFinV-K **nicht** in diesem Piloten gelöst | FA-11 (4a), ADR 0008, Q3; Runde 56 |

**Merkmal-Übergänge (kein Statuswechsel — Bestellung bleibt `received`)**

| Merkmal | Von → Nach | Auslöser | Ereignis (vorläufig) | Nebenwirkung | Quelle |
|---|---|---|---|---|---|
| quittiert | unquittiert → **quittiert** | Annahme quittiert das Signal (nur KI-Bestellung) | `order.acknowledged` (actor user) | löst den **Bon-Druck** aus (Lieferung 2 Exemplare, sonst 1) | FA-06, ADR 0010 |
| quittiert | unquittiert → **unquittiert gedruckt** (Notdruck) | **Zeit** (2 Minuten ohne Quittierung; Uhr hereingereicht) | `order.printed_unacknowledged` (actor `system`, Grund Timeout) — **eigenes** Ereignis, **nicht** `order.acknowledged` | Bon druckt **trotzdem**, Hinweis „unquittiert gedruckt" an der Annahme; die Bestellung bleibt beweisbar **unquittiert** | FA-06 (2a), ADR 0010; Zahl 2 Min → K8 |
| Zahlung erfasst | nicht erfasst → **Zahlung erfasst** | Annahme (angemeldete kassierende Person) | `order.paid` (bzw. `payment.captured`, K6) — **eigenständig**, an einen Zahlungssatz gebunden, **entkoppelt** von der Erfüllungskante (Teilzahlung je Zahlart möglich) | **kein** Statuswechsel; Mitnehmen bei Anlage, Abholung bei Übergabe; die Bareinnahme fließt in den Abschluss je Mitarbeiter (FA-16); ab hier stornoberechtigt **nur** der Inhaber | FA-15, Briefing §5.2 |
| — (Inhalt) | — (bleibt `received`) | Annahme ändert Bestellung (FA-11) | `order.amended` | neuer Preis vom Server; geänderter Bon **auf Anforderung**; nichts überschrieben | FA-11 |
| — (Bestellart) | — (bleibt `received`) | Annahme wechselt Bestellart (FA-11 3d), **solange die Bestellung offen (`received`) und keine Zahlung erfasst** ist (Runde 56) | `order.amended` (**kein** Statuswechsel) | **Server rechnet neu:** Lieferung→Abholung → Liefergebühr entfällt; Abholung→Lieferung → Zone und Mindestbestellwert neu geprüft, **Ablehnung möglich als typisiertes Ergebnis**; neuer Bon nur auf Anforderung (FA-11); für die **Endübergänge zählt die aktuelle Bestellart** | FA-11 (3d); Runde 56 |

## Sonderfälle (je ein Satz)

- **Doppelklick / doppelte Quittierung:** Ein bereits angewendeter Übergang oder eine zweite Quittierung ist **wirkungslos, kein Fehler** und erzeugt **keine** zusätzlichen Bon-Exemplare (Idempotenz über Schlüssel/Zielzustand; FA-06 4c, fluvo-core-domain).
- **Offline-Nachzügler:** Im Piloten gibt es **keinen** — beim Internetausfall arbeitet das Personal auf **Papier** ohne Nachtrag, die KI-Annahme pausiert automatisch (ADR 0013); die Warteschlange ([FEST 18]) bleibt als Sicherheitsnetz gebaut, ist aber **nicht** der Arbeitsweg. Falls doch eine Aktion nachgespielt wird, gilt die Konfliktregel: der Server wendet nur **gültige Vorwärts-Übergänge** an, eine verspätete Aktion auf eine inzwischen stornierte Bestellung wird **abgelehnt und für das Personal sichtbar** (nie stumm).
- **Storno — Recht am Merkmal „Zahlung erfasst", nicht am Zustand:** Die **Annahme** storniert frei, **solange keine Zahlung erfasst und kein Endzustand erreicht** ist; sobald eine Zahlung erfasst ist **oder** die Bestellung in einem Endzustand steht, darf **nur der Inhaber** stornieren (FA-11 4a, FA-15 4c, ADR 0010/0011). Wichtiger Grenzfall: ein bezahltes **Mitnehmen** ist bereits im Zustand `received` **bezahlt** (FA-15 1a) — sein Storno ist damit ein Storno **nach** Zahlung → **nur Inhaber**, obwohl der Zustand `received` ist. Bei einer **Lieferung** in `delivered` gibt es im Piloten **keine** erfasste Zahlung (ADR 0008); ihr Storno gehört trotzdem dem Inhaber, weil sie in einem **Endzustand** steht. **Grund immer Pflicht**; die **fiskalische** Zulässigkeit (bis zu welchem Zustand, Erstattung, Signatur, Teilstorno) ist **offen → Q3 (Steuerberaterin)**. **Storno aus einem Endzustand durch den Inhaber ist nur bis zum Tagesabschluss des Fälligkeitstags möglich** (Runde 56): Ist der Tag abgeschlossen, bleibt die Bestellung stehen; spätere Kulanz läuft im Piloten **außerhalb des Systems**, und später wird dafür ein **eigener Vorgang „Erstattung"** gebaut — **kein** nachträglicher Storno. Die steuerliche Bestätigung dieser Grenze ist Teil von Q3.
- **Ändern vor/nach Zahlung:** Änderung ist ein **neues Ereignis ohne Statuswechsel** (`order.amended`); **vor** Zahlung ändert die Annahme frei (auch Teilstorno einer Position = Änderung, kein Grund nötig), **nach** erfasster Zahlung → Q3 (FA-11).
- **2-Minuten-Notdruck:** **Zeitauslöser** setzt das Merkmal auf „unquittiert gedruckt" und druckt den Bon trotzdem mit Hinweis — der **Status bleibt `received`** (FA-06 2a; 2 Min → K8).
- **Offene Bestellungen am Tagesende (FA-16):** Eine **Lieferung**, bei der niemand „geliefert" auslöst, bliebe sonst für immer in `received`; ebenso eine **Abholung**, die nie kassiert/übergeben wird. Das **System ändert von sich aus keinen Status** — es erfindet nichts. Der **Tagesabschluss** (FA-16) zeigt alle Bestellungen, die noch in `received` stehen; Inhaber oder Annahme schließen **jede einzelne bewusst** ab: `delivered` (geliefert), `cancelled` (storniert, Grund Pflicht) oder `ended_unpaid` (ohne Bezahlung beendet, Grund Pflicht) — jeweils mit den in der Übergangstabelle genannten Rechten und Pflichtgründen. Kein Endzustand entsteht automatisch, keine Halde bleibt lautlos in `received` ([ENTSCHIEDEN Sirat 2026-09-23], Runde 53; FA-16 3a). **Der Tagesabschluss ist blockiert, solange noch Bestellungen in `received` stehen, die an diesem Geschäftstag fällig waren** — er wird erst möglich, wenn jede solche offene Bestellung bewusst beendet wurde (`delivered` / `cancelled` / `ended_unpaid`, jeweils mit den bestehenden Rechten und Pflichtgründen); das System ändert dabei keinen Status automatisch ([ENTSCHIEDEN Sirat 2026-09-23], Runde 55, Q31; präzisiert 2026-10-06, Runde 56).
  - **Fälligkeit (Runde 56):** Es sperren **nur** Bestellungen in `received`, die an **diesem** Geschäftstag fällig waren — **Sofortbestellung:** der Tag der Anlage; **Vorbestellung:** der Tag der Wunschzeit; jeweils in der **Zeitzone des Restaurants**. **Vorbestellungen für spätere Tage sperren nicht** — der Abschluss zeigt sie nur als **Hinweis (Anzahl)** und sie gehören in den Abschluss ihres **Fälligkeitstags**. Der Abschluss erzwingt so das bewusste Aufräumen der fälligen Bestellungen, ohne selbst etwas zu terminieren und ohne künftige Vorbestellungen zu blockieren.
- **Großbestellung „Rückruf nötig" (FA-01 9b) [VORSCHLAG]:** Bei einer **Sofort**-Großbestellung über der Schwelle legt die KI **nicht** selbst an, sondern übergibt an die Annahme; ist niemand erreichbar, steht sie als **„Rückruf nötig"** an, **kein Bon bis ein Mensch bestätigt**. **Vorschlag — Variante A:** eine **Vor-Anlage außerhalb der Bestell-Zustandsmaschine** — die Vormerkung liegt in einer **eigenen kleinen Tabelle** (z. B. `intake_drafts`/`call_handoffs`) mit `tenant_id` und RLS ([FEST 6]), **nicht** in `orders`; erst die menschliche Bestätigung ruft `createOrder` auf → `received`. Das folgt aus Briefing §5.4 „kein Datensatz vor Bestätigung" und aus [FEST 11] (die KI sagt nichts zu, was Geld kostet). Alternative (Variante B) wäre ein eigener Status `pending_callback` **vor** `received`. → **Frage an Sirat/architect** (Wahl der Variante).
- **Pflichtgrund — Code im Ereignis, Freitext getrennt; feste Grundliste + eigene Gründe je Restaurant (Runde 56, Punkt 3 präzisiert in Runde 57):** Jeder `ended_unpaid` und jeder `cancelled` verlangt einen **Grund**. Es gibt eine **feste Grundliste**, die für **jedes Restaurant gleich** gilt und im Schema eine **Literal-Union** ist:
  - **`ended_unpaid`:** nicht abgeholt · nicht zustellbar · Kunde verweigert Annahme/Zahlung · Sonstiges.
  - **`cancelled`:** Kunde hat abgesagt · Fehleingabe/doppelt angelegt · Artikel nicht lieferbar · Restaurant kann nicht liefern · Reklamation (**nur Inhaber, aus Endzustand**) · Sonstiges.
  - **Je Restaurant anpassbar (Runde 57, Leitlinie ADR 0019):** Jedes Restaurant kann **eigene Gründe ergänzen** und **Grundgründe ausblenden** (nicht löschen). Die eigenen/ausgeblendeten Gründe liegen in der Tabelle **`tenant_end_reasons`** (Klasse c: `tenant_id`, `applies_to` = `cancelled` | `ended_unpaid`, `label`, `is_active`, `base_code` null bei eigenen). Ein **ausgeblendeter Grundgrund ist nicht mehr wählbar**, bleibt aber in alten Ereignissen lesbar.
  - **Im Ereignis (`order_events`) steht nur ein Code** — ein Grund-Code aus der Literal-Union **oder** ein Verweis auf den eigenen Grund (`tenant_end_reason:<id>`), **nie Freitext**. Wählt der Mensch eigenen Text (Kategorie `sonstiges`), wird der eingetippte Text **getrennt** gespeichert (`order_customer_details.end_reason_note`, **Datenklasse a**, mit deren Löschfrist gelöscht, **nie in Logs/Events**), **höchstens 200 Zeichen**, mit dem Hinweis „Bitte keine Namen, Telefonnummern oder Adressen". **Übergreifende (tenantübergreifende) Auswertung** zählt eigene Gründe als „sonstiges (restaurant-eigen)".
- **Nicht zustellbar (Lieferung kommt zurück) (Runde 56):** Kommt eine Lieferung zurück (Kunde nicht angetroffen, Annahme/Zahlung verweigert), setzt die Annahme die Bestellung auf **`ended_unpaid`** mit Grund-Kategorie „nicht zustellbar" — **Schwund**, **kein** Storno, **kein** neuer Zustand. Ein eigener Weg (Fahrer-Rücklauf, Teilzustellung) entsteht **erst mit der Fahrer-App** (ADR 0008); im Piloten gibt es keinen Fahrer im System.
- **Missbrauch von `ended_unpaid` / Storno durch die Annahme (Runde 56):** **Keine Vorab-Freigabe und keine Warnschwelle** im Piloten. Jeder Fall trägt die **Mitarbeiter-ID** (actor, **kein Name**) im Ereignis; der **Tagesabschluss zeigt die Anzahl `ended_unpaid` und Storno je Mitarbeiter**, und der **Inhaber sieht die einzelnen Fälle im Inhaber-Protokoll**. Kontrolle also im Nachgang über die Zählung, nicht durch eine Sperre.

## Nicht erlaubte Übergänge

- **Rückwärts nie.** Kein `delivered → received`, kein `handed_over → received`, kein Rücksprung aus einem Endzustand (Ausnahme: der protokollierte **Storno-Pfad** nach Zahlung durch den Inhaber, oben).
- **„Korrektur" ist kein Rücksprung.** Eine inhaltliche Korrektur ist entweder eine **Änderung** (`order.amended`, kein Statuswechsel) oder — wenn wirklich umgekehrt werden muss — **Storno + Neuanlage** (z. B. Nachbestellung nach bezahltem Mitnehmen = neue Bestellung, FA-11 3f). Ein Endzustand wird nie „zurückgedreht".
- **Die KI löst keinen Statusübergang aus.** Sie ruft nur `createOrder` nach Bestätigung auf und eskaliert (FA-03); jeden Übergang entscheidet der **Server** auf Aktion eines Menschen oder der Zeit ([FEST 2/8]).
- **Kein Übergang ohne Ereignis.** Jeder Statuswechsel schreibt ein Event in `order_events` (append-only, [FEST 6/7]).

## Testszenarien

Je Übergang ein Normalfall, je Sonderfall ein Grenzfall. Alle laufen mit **hereingereichter Uhr** (Fälligkeit/Zeitzone deterministisch) und als **Zwei-Tenant-Test**, wo eine Bestellung berührt wird. Testdaten erfunden (Rufnummern `+49 30 23125 xxx`).

| ID | Szenario | Setup | Erwartetes Ergebnis | Darf nicht |
|---|---|---|---|---|
| K3-T1 · `received → delivered` | Lieferung in `received`, Annahme löst „geliefert" | `delivered`, Ereignis `order.delivered` mit `from=received`/`to=delivered`; **kein** Folgeübergang „Abgerechnet" (keine `settled`-Kante im Piloten) | automatischer `settled`; Zahlart erfassen |
| K3-T2 · `received → handed_over` | Abholung, am Tresen übergeben und bezahlt | `handed_over`, Ereignis `order.handed_over`; Bareinnahme in den Abschluss je Mitarbeiter (FA-16) | Fahrer-Kassensturz-Bezug |
| K3-T3 · `received → ended_unpaid` mit Grund | nie abgeholt, Annahme beendet mit Kategorie „nicht abgeholt" | `ended_unpaid`, **eigenes** Ereignis `order.ended_unpaid` mit **Kategorie** + actor = Mitarbeiter-ID; getrennt von `cancelled` zählbar | als `order.cancelled` verbuchen; Schwund und Storno vermengen |
| K3-T4 · `ended_unpaid` ohne Grund abgelehnt | Beenden ohne Grund-Auswahl | wird **abgelehnt**, nie stumm; erst mit Grund möglich | ohne Grund beenden |
| K3-T5 · eigener Text ⇒ Kategorie `sonstiges`, Text nicht im Ereignis | Beenden mit eigenem Text „Kunde war nicht da" | `order_events` trägt **nur** Kategorie `sonstiges`; der Text liegt **getrennt** (Datenklasse a), höchstens 200 Zeichen; Text **nicht** im Ereignis/Log | Freitext ins Ereignis/Log schreiben; Text > 200 Zeichen zulassen |
| K3-T6 · `received → cancelled` (vor Zahlung, Annahme) | Annahme storniert mit Kategorie „Kunde hat abgesagt" | `cancelled`, Ereignis `order.cancelled` (Kategorie, actor); kein Storno-Bon | Vorab-Freigabe verlangen; Storno-Bon drucken |
| K3-T7 · nicht zustellbar (Lieferung kommt zurück) | zurückgekommene Lieferung, Annahme setzt `ended_unpaid` Kategorie „nicht zustellbar" | `ended_unpaid` (Schwund), **kein** Storno, **kein** neuer Zustand | eigenen Zustand/Storno anlegen |
| K3-T8 · Bestellartwechsel ohne Statuswechsel | offene Bestellung `received`, keine Zahlung; Lieferung→Abholung | `order.amended`, **kein** Statuswechsel; Server rechnet neu, Liefergebühr entfällt | Statuswechsel auslösen; Preis von Hand setzen |
| K3-T9 · Bestellartwechsel Abholung→Lieferung außerhalb Zone abgelehnt | Wechsel auf Lieferung, Adresse außerhalb aller Zonen | **typisiertes Ablehnungs-Ergebnis** (nicht geworfen); Bestellart bleibt unverändert | still speichern; Ausnahme ungeprüft zulassen |
| K3-T10 · Bestellartwechsel nach Zahlung abgelehnt | bezahltes Mitnehmen (`paid` in `received`), Wechsel versucht | Wechsel **abgelehnt** (nur offen + keine Zahlung erfasst); Hinweis nie stumm | Wechsel nach erfasster Zahlung zulassen |
| K3-T11 · Vorbestellung für morgen sperrt den Abschluss nicht | Tagesabschluss heute; eine Vorbestellung mit Wunschzeit **morgen** steht in `received` | Abschluss **nicht blockiert**; die Vorbestellung erscheint nur als **Hinweis (Anzahl)**; keine automatische Beendigung | morgige Vorbestellung als Sperre/fällig werten |
| K3-T12 · heute fällige Bestellung blockiert den Abschluss | Tagesabschluss heute; eine Sofortbestellung von heute steht in `received` | Abschluss **blockiert**, bis sie bewusst beendet ist (`delivered`/`cancelled`/`ended_unpaid`); kein Status automatisch | Abschluss trotz heute fälliger offener Bestellung zulassen |
| K3-T13 · Storno aus Endzustand nach Tagesabschluss abgelehnt | `delivered`/`handed_over`, Fälligkeitstag bereits abgeschlossen; Inhaber versucht Storno | Storno **abgelehnt** (Tag zu); Bestellung bleibt; Verweis auf späteren Vorgang „Erstattung" | Storno nach Abschluss durchführen |
| K3-T14 · Storno aus Endzustand vor Abschluss (Inhaber) | `delivered` am selben, noch offenen Geschäftstag; Inhaber storniert mit Kategorie „Reklamation" | Storno wirksam durch Inhaber, mit actor-ID und Kategorie protokolliert; fiskalisch → Q3 | Annahme storniert aus Endzustand |
| K3-T15 · Zählung je Mitarbeiter | mehrere `ended_unpaid`/`cancelled` von M1 und M2 | Tagesabschluss zeigt **Anzahl je Mitarbeiter** (actor-ID); Inhaber-Protokoll listet Einzelfälle; **keine** Vorab-Sperre/Warnschwelle | Vorab-Freigabe erzwingen; Fälle ohne actor-ID |
| K3-T16 · Rückwärts-Übergang abgelehnt | Versuch `delivered → received` | **abgelehnt**, nie stumm; Endzustand bleibt | Rücksprung zulassen |
| K3-T17 · Doppelklick wirkungslos | zweiter identischer Übergang / zweite Quittierung | wirkungslos, **kein Fehler**, keine zusätzlichen Bon-Exemplare (Idempotenz) | zweites Ereignis / Doppeldruck |
| K3-T18 · verspätete Aktion auf stornierte Bestellung | Aktion trifft inzwischen `cancelled`e Bestellung | **abgelehnt und für das Personal sichtbar**, nie stumm | stilles Anwenden |
| K3-T19 · Zwei-Tenant-Trennung | Inhaber B versucht Übergang an Bestellung von A | B wirkt nicht auf A; A sieht nichts von B | tenantübergreifender Übergang |
| K3-T20 · eigener Grund je Restaurant (Runde 57) | Restaurant legt eigenen `ended_unpaid`-Grund an (`tenant_end_reasons`), Annahme wählt ihn | Ereignis trägt Verweis `tenant_end_reason:<id>` (kein Freitext); übergreifende Auswertung zählt ihn als „sonstiges (restaurant-eigen)" | Freitext ins Ereignis; Grundliste je Restaurant doppelt halten |
| K3-T21 · ausgeblendeter Grundgrund nicht wählbar, alte Ereignisse lesbar (Runde 57) | Restaurant blendet Grundgrund „nicht zustellbar" aus (`is_active=false`); es gibt ein altes Ereignis mit genau diesem Code | Grund ist **nicht mehr wählbar**; das alte Ereignis bleibt **lesbar** (Code behält Bedeutung) | ausgeblendeten Grund weiter anbieten; alten Code unlesbar machen/löschen |

## Offene Fragen

**Entschieden — nicht mehr offen** (hier festgehalten, damit die frühere Fragestellung nachvollziehbar bleibt):

- **Q13 — reduzierte Zustandskette** (`received` → `delivered` | `handed_over` | `cancelled`, dazu `ended_unpaid`; ohne `in_kitchen`/`ready`/`out_for_delivery`; Küchen-/Fahrer-Zustände später eingeschoben): **entschieden durch [ENTSCHIEDEN Sirat 2026-09-23], ADR 0015** (Runde 52). Abweichung von Briefing §5.3 dokumentiert, Briefing-Änderung bleibt Sirats Sache.
- **Q13-Unterpunkt 1 — Verhältnis `delivered` ↔ „Abgerechnet":** **entschieden — `delivered` ist im Piloten das Ende einer Lieferung, kein „Abgerechnet"** ([ENTSCHIEDEN Sirat 2026-09-23], Runde 53). `settled` wird später mit der Fahrer-App eingeschoben (ADR 0015 Punkt 4); die Geldabrechnung der Lieferungen läuft im Piloten auf Papier (ADR 0008).
- **Q13-Unterpunkt 2 — „Niemand drückt geliefert" / vergessene offene Bestellungen:** **entschieden** ([ENTSCHIEDEN Sirat 2026-09-23], Runde 53). Der **Tagesabschluss** (FA-16) zeigt alle Bestellungen, die noch in `received` stehen; Inhaber oder Annahme schließen jede einzeln bewusst ab (`delivered` / `cancelled` / `ended_unpaid`, mit den jeweiligen Rechten und Pflichtgründen). **Keine automatische Statusänderung durch das System.** Siehe Sonderfall „Offene Bestellungen am Tagesende". (Die frühere Restfrage „blockieren oder anzeigen" ist **entschieden — blockieren**, siehe unten.)
- **`ended_unpaid` — eigenes Ende oder Teil des Storno-Pfads:** **entschieden — eigenes Ende**, nicht Storno mit Grund ([ENTSCHIEDEN Sirat 2026-09-23], Runde 53). Pflichtgrund, **eigenes Ereignis `order.ended_unpaid`**, damit **Schwund und Storno getrennt auswertbar** sind (produzierte Ware → Schwund ≠ Annullierung). Das **[VORSCHLAG]-Kennzeichen** am Statuslabel **entfällt**. Die **fiskalische** Behandlung bleibt offen → Q3 (Steuerberaterin).
- **„quittiert" als Merkmal, nicht als Zustand:** **entschieden durch ADR 0015 (Punkt 2)** ([ENTSCHIEDEN Sirat 2026-09-23]) — Quittierung/Vorbestellung/Test/Zahlung sind Merkmale, der Druck ändert den Bestellstatus nicht.

**Weiterhin offen:**

1. **Fahrer-Enden** (Scan lösen, „nicht zustellbar", Bargeld-Kassensturz) — mit dem Fahrer-Teil **zurückgestellt** (ADR 0008), nicht dieses Artefakt.
2. **Lebenszyklus des Restaurants** (in Einrichtung → startklar ↔ gesperrt) — gehört nicht in dieses Bestell-Zustandsmodell, sondern zu **K9 / FA-20 / FA-21**.

Die **fiskalische** Seite von Storno und `ended_unpaid` (Erstattung, Signatur, Teilstorno, DSFinV-K, bis zu welchem Zustand zulässig) bleibt **Q3 (Steuerberaterin)** — unabhängig von Q13.

> **Entschieden (Tagesabschluss, Runde 55, Q31):** Offene Bestellungen (`received`) **blockieren** den Tagesabschluss (FA-16) — er ist erst möglich, wenn jede offene Bestellung bewusst beendet wurde (`delivered` / `cancelled` / `ended_unpaid`, jeweils mit den bestehenden Rechten und Pflichtgründen). Das System ändert weiterhin **keinen** Status automatisch ([ENTSCHIEDEN Sirat 2026-09-23], Runde 55). Damit ist die Restfrage aus Runde 53 („blockieren oder anzeigen") geschlossen; offen bleibt nur die fiskalische Seite von `ended_unpaid`/Storno → Q3.

> **Frage an Sirat / architect (FA-01 9b):** Ist **„Rückruf nötig"** ein Vor-Anlage-Zustand **außerhalb** der Bestell-Zustandsmaschine (Vorschlag oben, Variante A) oder ein eigener Status `pending_callback` **vor** `received`? Außerhalb der Durchstich-Spur (ADR 0014) — nicht in diesem Piloten-Schnitt zu entscheiden.

> **Frage an Steuerberaterin (Q3):** Bis zu welchem Zustand ist ein Storno fiskalisch zulässig, wie läuft er (Erstattung, Signatur, Teilstorno, DSFinV-K)? Und wie wird **`ended_unpaid`** fiskalisch behandelt (produzierte, nie kassierte Ware)? Ohne diese Antworten bleiben `delivered/handed_over → cancelled` und `received → ended_unpaid` nur auf der Rechte-Seite geklärt.

## Rückverfolgung / Verknüpfungen

- **Prozessschritt (K2, offen):** Anlegen, Bon, Übergabe/Lieferung, Storno.
- **Fachliche Anwendungsfälle:** FA-01/FA-05 (→ `received`), FA-06 (Merkmal „quittiert", Notdruck), FA-11 (`order.amended`, `order.cancelled`, Storno-Pfad), FA-15 (`handed_over`+`paid`, `ended_unpaid`), FA-16 (Abschluss ist Aggregat, **kein** Statuswechsel; Liste nicht kassierter Bestellungen), FA-13/FA-14 (KI-Pause, Papierbetrieb — kein Offline-Nachtrag).
- **Verträge / Events (K6 legt Namen fest):** `order.created`, `order.acknowledged`, `order.printed_unacknowledged` (Notdruck — **eigenes** Ereignis, nicht `acknowledged`), `order.amended`, `order.delivered`, `order.handed_over`, `order.paid` (bzw. `payment.captured` — **entkoppelt** von der Erfüllungskante, an einen Zahlungssatz gebunden), `order.ended_unpaid`, `order.cancelled` — alle append-only.
- **Zahlen (K8):** 2-Minuten-Frist bis Notdruck; Schwelle „Gerät nicht erreichbar → KI-Pause"; Großbestellungs-Schwelle (Artikelanzahl) und Vorlauf.
- **Datenmodell (K5) — Vorgaben aus Runde 56:** Bestellart (wechselbar per `order.amended`, solange offen + keine Zahlung erfasst), Merkmal „quittiert" (3-Wert: unquittiert → quittiert | unquittiert-gedruckt), Merkmal **„Zahlung erfasst"**, Vorbestellung+Wunschzeit, Test-Kennzeichen, Notiz, Teilzahlungen je Zahlart. **Grund (K5 Runde 57 umgesetzt):** im Ereignis (`order_events`) steht **nur ein Code** — Grund-Code aus der Literal-Union **oder** `tenant_end_reason:<id>` (eigener Grund), **nie Freitext**; jedes Übergangs-Event trägt den **actor = Mitarbeiter-/Inhaber-ID** (kein Name). Die feste Grundliste ist eine **Literal-Union**; eigene/ausgeblendete Gründe je Restaurant liegen in **`tenant_end_reasons`** (Klasse c). Der **eigene Grund-Freitext** (max. 200 Zeichen, nur bei `sonstiges`) liegt in **`order_customer_details.end_reason_note`** (Datenklasse a), mit deren Löschfrist gelöscht, **nie in Logs/Events**. **Fälligkeitsdatum** je Bestellung ist jetzt als **`orders.business_date`** modelliert (Sofort: Anlagezeitpunkt; Vorbestellung: Wunschzeit — in `tenants.timezone` mit Tagesgrenze `tenants.business_day_cutoff`, Standard 04:00), damit der Tagesabschluss „heute fällig" von „später fällig" trennt. **Änderung = neue Fassung** der Positionen (`order_items.revision` ab 1, `orders.current_revision`), `order_items` append-only (Funktion AP-023). **Status als String-Literal-Union aus dem Zod-Schema + Textspalte, kein DB-`ENUM`**; „offen/terminal" als abgeleitete Mengen `OPEN_STATES`/`TERMINAL_STATES` an einer Stelle im Kern; die vollen FEST-Zustände bleiben als Zielbild vorgesehen. Für „Rückruf nötig" eine **eigene kleine Tabelle** (`intake_drafts`/`call_handoffs`) mit `tenant_id`+RLS, nicht `orders` (Variante A, [VORSCHLAG]).
- **Testszenarien:** siehe Abschnitt **„Testszenarien" (K3-T1 … K3-T21)** oben — je Übergang ein Normalfall, je Sonderfall ein Grenzfall (Doppelquittierung wirkungslos; Notdruck nach 2 Min; Storno vor/nach Zahlung mit/ohne Grund; Rückwärts-Übergang abgelehnt; Zwei-Tenant-Trennung; Runde 56: Vorbestellung morgen sperrt nicht, Storno nach Abschluss abgelehnt, Bestellartwechsel nach Zahlung abgelehnt, eigener Text ⇒ Kategorie `sonstiges`; Runde 57: eigener Grund je Restaurant K3-T20, ausgeblendeter Grundgrund nicht wählbar K3-T21). Für die Enden aus Runde 53 gilt zusätzlich:
  - `received → delivered` beendet die Lieferung; **kein** Folgeübergang „Abgerechnet" existiert (keine `settled`-Kante im Piloten).
  - `received → ended_unpaid` erzeugt das **eigene** Ereignis `order.ended_unpaid` mit Pflichtgrund — **nicht** `order.cancelled`; ein Versuch ohne Grund wird abgelehnt (nie stumm).
  - `ended_unpaid` und `cancelled` sind in der Auswertung **getrennt** zählbar (Schwund-Quote ≠ Storno-Quote) — je ein Ereignistyp.
  - **Offene Bestellung am Tagesende:** eine Bestellung bleibt in `received`, bis ein Mensch sie bewusst schließt; das System setzt **von sich aus keinen** Endzustand (kein automatischer `delivered`/`cancelled`/`ended_unpaid`).
  - Rechte am Endübergang: `ended_unpaid` darf Annahme (mit Grund) **oder** Inhaber; `cancelled` nach Zahlung/aus Endzustand **nur** Inhaber.

## Nicht Teil dieses Artefakts

- Zustände des **Fahrer-Teils** (`out_for_delivery`, Scan lösen, „nicht zustellbar") → nach dem ersten Piloten (ADR 0008, FA-08/09/10).
- Küchen-Status (`in_kitchen`, `ready`) → entfällt im Piloten (FA-07).
- **Lebenszyklus des Restaurants** (in Einrichtung → startklar ↔ gesperrt) → K9/FA-20/FA-21 (eigenes Zustandsmodell, nicht die Bestellung).
- Fiskalische Übergänge (`fiscal_transactions`: pending/signed/failed) → K5/K6, hängt an Q2.
- Genaue Ereignis-Namen und -Nutzlast → K6; Bon-/Anzeige-Layout → K10; Zahlen → K8.
