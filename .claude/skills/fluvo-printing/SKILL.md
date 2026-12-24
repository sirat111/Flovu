---
name: fluvo-printing
description: Bon-Druck in flovu — Star CloudPRNT (Drucker fragt den Server ab), Druckaufträge als Warteschlange in print_jobs, Bon-Layout als reine Funktion, Nachdruck, lokaler Rückfall bei Internetausfall. Laden bei jeder Arbeit in packages/modules/printing.
---

# Bon-Druck

Keine Software im Laden: Der Drucker fragt den flovu-Server in kurzen Abständen nach Aufträgen (Star CloudPRNT). **Protokolldetails in der aktuellen Star-Dokumentation nachschlagen**, nicht aus dem Gedächtnis. Maßgeblich: ADR 0056 Punkt 6, ADR 0058, ADR 0039.

Wo der Code liegt: Modul `packages/modules/printing` (Auslöser `handlers.ts`, Warteschlange `print-queue.ts`, Layout `receipt-layout.ts`, Adapter `print-provider.ts`/`starprnt.ts`), Tabelle `packages/db/src/schema/print-jobs.ts` (Migration 0037), Werte in `packages/schemas/src/print-job.ts`, Route `apps/api/src/routes/cloudprnt.ts`, Nachdruck-Route `apps/api/src/routes/order-reprint.ts`.

## Wann ein Auftrag entsteht

Das Modul meldet sich am Ereignis-Verteiler an (`registerPrintingModule`) und hört auf diese Ereignisse:

- **`order.created` → `queueInitialPrintJobs`:** Erstdruck (`bon_type = 'initial'`, `triggered_by = 'ack'`), aber **nur wenn die Bestellung quittiert ist** (`orders.acknowledged`). Quittiert angelegt wird heute die Handanlage am Tablet (ADR 0010). Entschieden wird am Merkmal `acknowledged`, nie am Kanal (Regel 3).
- **`order.acknowledged` → `queueAcknowledgedPrintJobs`:** Erstdruck einer **nicht quittiert angelegten** Bestellung (so legt die Telefon-KI an), sobald die Annahme sie quittiert. Derselbe Weg und derselbe Schlüssel wie beim Anlegen: Hat `order.created` schon gedruckt, entsteht nichts Neues.
- **`order.printed_unacknowledged` → `queueUnacknowledgedPrintJobs`:** Notdruck (FA-06 2a, `triggered_by = 'timeout'`), wenn 2 Minuten niemand quittiert hat. Der Takt `print_timeout` (`unacknowledged-print-timer.ts`, alle 5 s) findet Fälliges bis 60 Minuten nach Eingang und lässt den Kern-Befehl `recordUnacknowledgedPrint` das Ereignis schreiben. Ohne aktiven Drucker entsteht kein Ereignis, sondern eine Meldung je Vorfall; je Serverlauf einmal loggt der Takt, wie viele schon zu alt sind (`unacknowledged_print_expired`).
  Scheitert eine Bestellung, steht ihre Kennung einmal im Log (`unacknowledged_print_failed`); Meldeart `server.print_unacknowledged_skipped`. „Unquittiert gedruckt“ zeigt die offene Liste erst nach der Bestätigung des Druckers (`readPrintedUnacknowledged`).
  Alle Erstdrucke prüfen zuerst, ob schon ein Erstdruck lebt oder auf Papier ist, gleich für welches Exemplar; sonst käme nach einem Artwechsel ein zweiter Satz. Ein Exemplar, das an einem widerrufenen Drucker wartet, weicht, sobald ein aktiver da ist, auch wenn das andere schon gedruckt ist; der Ersatz trägt den Schlüssel `initial:<order_id>:<copy>:<device_id>`. Quittiert niemand, legt der Takt ihn nach (`ordersMissingFirstPrint`, `placeMissingFirstPrints`), bis 60 Minuten nach Eingang.
  Für alle Erstdruck-Auslöser gilt dieselbe Ende-Regel: Ist die Bestellung beim Zustellen schon storniert oder beendet, entsteht nichts.
- **`order.reprinted` → `queueReprintJob`:** Nachdruck eines Exemplars (`bon_type = 'reprint'`, `triggered_by = 'manual'`), ausgelöst von „Ausdrucken“ im Detailblatt von „Heute“ über den Kern-Befehl `requestReprint`. Entfällt der Nachdruck (Bestellung storniert, kein aktiver Drucker, für das Exemplar ist schon ein Auftrag offen), schreibt das Modul eine Warnzeile und wirft nicht.
- **`order.changed_bon_requested` → `queueChangedBonJobs`:** geänderter Bon je Exemplar (`bon_type = 'changed'`, FA-06 4e, FA-11), auf Wunsch des Personals. Entfällt er mangels aktivem Drucker, erfährt es der Server über `onChangedBonSkipped`.
- **`order.amended` → `followOrderType`:** Artwechsel vor dem ersten Druck (ADR 0008): wartende Exemplare der alten Art werden zurückgezogen, fehlende der neuen angelegt. Ist schon etwas auf Papier, druckt nichts von selbst.
- **`order.cancelled`, `order.delivered`, `order.handed_over`, `order.ended_unpaid` → `withdrawUnwantedPrintJobs`:** Rückzug beim Ende der Bestellung: Was noch wartet und die Bestellung nicht mehr will, wird `withdrawn`; was abgeholt oder gedruckt ist, bleibt. Einen Auftrag, den gerade ein Abholen hält, überspringt der Handler; das Abholen sieht das Ende und zieht ihn selbst zurück.

**Will die Bestellung den Bon noch?** Eine Regel in `paper-rule.ts`, einmal als Code (`orderWantsBon`) und einmal als SQL (`wantedByOrder`), beide nur zusammen ändern: Ein Storno bekommt keinen Bon (ADR 0009). Eine beendete Bestellung bekommt nur noch einen bewusst angeforderten Nachdruck, jeder andere Bon ließe die Küche etwas schon Übergebenes kochen (Sirat, 2026-12-24). Rückzug, Abfrage, Abholen und Bestätigen („nochmal“) halten sich daran.

Exemplare je Bestellart (`printCopiesFor`, ADR 0008): Lieferung `station` + `fahrer_kunde`, Abholung und Mitnehmen `single`. Ziel ist immer **der älteste nicht widerrufene Drucker** des Restaurants. Ohne Drucker entsteht kein Auftrag, die Zustellung gilt trotzdem als erledigt.

## Zustände eines Auftrags

`status` in `print_jobs`: `queued` → `fetched` → `printed` | `failed`, dazu `withdrawn`.

- `queued`: wartet. `fetched`: vom Drucker abgeholt, noch nicht bestätigt. Beide gelten als **offen**.
- `printed`: der Drucker hat mit 2xx bestätigt; erst das zählt als gedruckt.
- `failed`: der Drucker meldete einen Fehler, oder der Auftrag ließ sich nicht rendern (`job_unreadable`, `bon_type_not_supported`, `order_unreadable`, `render_failed`) — dann zusätzlich Meldung `server.print_job_unprintable` an den Fehler-Meldeweg (ADR 0060).
- `withdrawn`: zurückgezogen, druckt nie. Gesetzt beim Ende der Bestellung (`withdrawUnwantedPrintJobs`, dazu beim Abholen und wenn der Drucker danach „Papier leer“ meldet), beim Artwechsel vor dem ersten Druck und wenn ein Nachdruck oder geänderter Bon einen alten offenen Auftrag des Exemplars ablöst.

Herkunft steht getrennt in `triggered_by`: `ack`, `timeout` (Notdruck), `manual`.

## Ablauf mit dem Drucker (alles auf `/api/cloudprnt`)

1. **POST (Abfrage):** Der Server antwortet `jobReady`, den Medientyp und als `jobToken` die ID des Auftrags, der als Nächstes dran ist (`nextOpenPrintJob`). Aus dem Status-Body merkt er Lebenszeichen und Zustand des Druckers (`recordPrinterPoll`); daraus liest die Annahme den Druckzustand (`readPrintingStatus`).
2. **GET (Abholen):** Der Auftrag aus `token` wird gesperrt, ohne `token` der nächste offene: zuerst ein schon abgeholter, unbestätigter (Stromausfall), sonst der älteste, Station vor Fahrer/Kunde. Ist der genannte nicht mehr offen: 404, nie der Bon eines anderen Auftrags. Der Bon entsteht erst jetzt aus dem heutigen Stand von Bestellung und Restaurant. Status → `fetched`.
3. **DELETE (Bestätigen):** Der Adapter liest den Statuscode an der Zahl: 2xx → `printed`, 4xx (Papier leer, Deckel offen) → wieder `queued`, sonst → `failed`. Mit `token` gilt das nur für genau diesen Auftrag, ohne für den am längsten abgeholten. Antwort immer 200.

**Auftragskennung:** Star sieht vor, dass der Drucker `jobToken` als `token` in der Query von GET und DELETE zurückgibt; am echten Gerät ist das ungeprüft (Reste in AP-271). Deshalb bleibt ein Gerät ohne `token` voll bedient, und ein unlesbarer Wert zählt wie keiner (Warnzeile `cloudprnt.job_token_unreadable`, ohne den Wert). Die Kennung ist kein Ausweis: Sie wirkt nur für Aufträge des ausgewiesenen Druckers.

Ein abgeholter, unbestätigter Auftrag wird beim nächsten Abholen erneut ausgegeben (Logzeile `cloudprnt.job_refetched`). Der Bon sagt es: Balken „GEÄNDERT“, wenn die Bestellung seit dem Anlegen des Auftrags geändert wurde (neue Fassung, Zeit, Notiz oder nachgetragene Adresse), sonst „NACHDRUCK“, darunter „Vielleicht schon um HH:MM gedruckt“. Ab dem Anlegen, nicht ab dem letzten Abholen: Nach mehreren verlorenen Bestätigungen kann in der Küche noch der älteste Bon liegen. Ein festes Zeitlimit dafür gibt es nicht. `GET /cloudprnt-setting.json` an der Wurzel antwortet 404.

## Regeln

- **Idempotenz:** eindeutig ist `print_jobs_tenant_idempotency_uq (tenant_id, idempotency_key)`. Schlüssel beim Erstdruck `initial:<order_id>:<copy>` (unabhängig vom Auslöser), beim Nachdruck `reprint:<event_id>`. Ein doppelt zugestelltes Ereignis erzeugt keinen zweiten Auftrag.
- **Ein offener Auftrag je Exemplar:** Teil-Index `print_jobs_open_copy_uq (tenant_id, order_id, copy_label) where status in ('queued','fetched')`, über alle Drucker. Ein Nachdruck geht erst, wenn das Exemplar nicht mehr offen ist.
- **Nur Kennungen:** `print_jobs` speichert keinen gerenderten Bon und keine Personendaten; geloggt werden nur Ereignis und IDs (Regel 8). Geändert werden nur Status, `fetched_at`, `confirmed_at`; gelöscht wird nie.
- **Geräte:** Jeder Drucker steht in `devices` (`kind = 'printer'`), angelegt per `pnpm printer:register` (Betreiber), widerrufbar auf der Inhaber-Seite „Mitarbeiter und Geräte“. Er weist sich bei jeder Anfrage per HTTP Basic aus (Geräte-ID : Schlüssel, nie in der URL); der Schlüssel gilt bis zum Widerruf (ADR 0058). Abfrage, Abholen und Bestätigen binden an `tenant_id` **und** `device_id`; nur was ein Exemplar über alle Drucker betrifft (offener Auftrag, erster Druck), bindet an `tenant_id`, Bestellung und Exemplar.
- **Abfrage-Last:** Abfrage und Abholen sind mehrstufig gebremst (je Quelle, je Paar aus Quelle und Geräte-ID, je Drucker); jede Ablehnung sieht gleich aus.
- **Adapter:** Der Drucker steht hinter `PrintProvider` (Regel 10); heute gibt es nur `starCloudPrnt` (`application/vnd.star.starprnt`).

## Bon-Inhalt

`renderReceipt(input) → ReceiptLine[]` ist eine reine Funktion (Bestelldetail, Restaurant-Profil, Exemplar rein; Zeilen raus), `encodeStarPrnt` macht daraus Druckerbefehle. Inhalt heute: Logo, Bestellnummer und Bestellart groß, bei Lieferung „Exemplar … · n von 2“, beim Nachdruck Balken „NACHDRUCK“ mit Zeiten, beim erneuten Abholen „NACHDRUCK“ oder „GEÄNDERT“ mit „Vielleicht schon um HH:MM gedruckt“, beim Notdruck Balken „NICHT QUITTIERT“ (entfällt, wenn vor dem Abholen quittiert wurde), Vorbestellung, Zielzeit (ohne bestätigte Zeit die von der Telefon-KI vorgelesene als „ca. N Min (KI)“, sonst „Ohne Zeitangabe“; ADR 0070), Eingang mit Kanal, Positionen mit Wahlgruppen, Extras, Weglassungen, Notizen, Angeboten und Kombis, Liefergebühr, Gesamtpreis von Hand, GESAMT, Zone, Name, Adresse, „ADRESSE NACHTRAGEN“, Telefon und Notiz des Kunden, Fuß mit Restaurant-Daten, Schnitt. 80 mm, 48 Zeichen je Zeile, Codepage 1252.

Nicht auf dem Bon: Zahlart, QR-Code für den Fahrer (Fahrer-Teil zurückgestellt, ADR 0008), fiskalische Angaben (Modul `fiscal` gibt es noch nicht; das Layout lässt Platz für einen angefügten Block). Der geänderte Bon trägt den Balken „GEÄNDERT“ und die Unterschiede zur vorigen Fassung.

## Noch nicht gebaut

- Wahl zwischen mehreren Druckern (Küche/Theke), 58 mm, lokaler Druck ohne Internet (Q8).

## Rückfall ohne Internet

CloudPRNT braucht den Server. Rückfall heute: handgeschriebener Zettel, Nachdruck nach Netz-Rückkehr (FA-14, ADR 0039). Das Referenzgerät TSP143IV-UE kann laut Star-Tabelle **kein WebPRNT über LAN**, nur über USB mit Android; lokaler Druck ist offen (Q8). Modelle mit WebPRNT über LAN haben die Hürde HTTPS-Seite → lokale HTTP-Adresse (Mixed Content / Private Network Access).

## Am Gerät belegt (TSP143IV-UE, 2026-11-05)

- Star Micronics Cloud: Der Testausdruck zeigt „Service und Receipt Upload ENABLE“. Laut Sirat landen Bon-Inhalte dort nicht; Digital Journal zeigte nur Anzahl und Länge der Drucke (Q87 erledigt).
- Format `application/vnd.star.starprnt` druckt Umlaute und € mit Codepage 1252 (`ESC GS t 32`); 48 Zeichen je Zeile bei 80 mm.
- `statusCode` über die Zahl auswerten (`410` Papier leer, `420` Deckel offen). Im Fehlerzustand holt der Drucker nichts ab und holt den wartenden Auftrag danach von selbst.
- Nach Stromausfall holt er einen unbestätigten Auftrag erneut (damals ohne `jobToken` in der Abfrage). Beim Start fragt er zusätzlich `/cloudprnt-setting.json` ab; eine 404 genügt.
