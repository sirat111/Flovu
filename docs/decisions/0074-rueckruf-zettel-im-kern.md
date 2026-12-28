# 0074 · Rückruf-Zettel im Kern und Einwilligung am Telefon

- **Status:** angenommen (Sirat, 2026-12-14); die Frist aus B1 bestätigt noch der Anwalt
- **Datum:** 2026-12-12
- **Stufe:** [STACK] — innerhalb von [FEST] Regel 2 (Modulgrenze), 3 (ein Eingang), 5 (Gehirn vs. Hände), 6 (Mandantentrennung), 7 (Event-Log), 8 (keine Personendaten in Logs). Nachtrag zu [ADR 0066](0066-kundeneintrag-und-loeschweg.md), löst den Punkt „Abgrenzung“ aus [ADR 0070](0070-angebot-mit-nummer.md) ein. **Keine [FEST]-Entscheidung wird neu verhandelt.**
- **Entschieden von:** Sirat, 2026-12-14, B1 bis B7 wie empfohlen; Entwurf `architect` (AP-221, Epic AP-192, Scheibe V5)

## Anlass

Kommt die Telefon-KI nicht weiter, stellt sie an einen Menschen durch und ist danach nicht mehr im Anruf. Nimmt dort niemand ab, ginge das Anliegen verloren (Q4, FA-03). Das Studio hat dafür den Rückruf-Zettel entschieden (E6, E14, E22; K13, K26). Dieselbe Scheibe bringt die Einwilligung „merken“ am Telefon (K20). Die gemerkte Adresse ohne Adressfelder (K21) regelt B5.

## A · Steht schon fest, wird in AP-221 gebaut

Grundlage: Studio-Entscheidungen von Sirat (2026-12-02/04) und die bestehenden ADRs. Was dieser Entwurf daran genauer macht, ist mit *(Präzisierung)* markiert.

1. **Tabelle `callback_tickets` im Kern**, kanalneutral wie das Angebot.
   - Genau ein Zettel je Gespräch (`conversation_ref` eindeutig je Restaurant), ohne Fremdschlüssel auf `voice_calls`: Der Kern kennt keine Kanäle.
   - Inhalt: Grund aus fester Liste (kein Freitext), Rückrufnummer mit Suchschlüssel, Entwurf, Bestellung, Anlage, „erledigt“.
   - Der Entwurf trägt nur Bestellart, Positionen als Kennungen, Name und Adresse; nie Notizen, nie die Rufnummer. Weil Sonderwünsche („ohne Nüsse“) damit fehlen, sagt die Anzeige das immer dazu. Schickte die KI mehr, als am Zettel steht (unbekanntes Gericht, unlesbare Nummer), hält `incomplete` das fest. *(Präzisierung)*
   - Klasse a ([ADR 0016](0016-drei-datenklassen.md)), `tenant_id`, RLS mit FORCE, Policies je Befehl, Zwei-Tenant-Test. Einmal erledigt bleibt erledigt.
   - Der Zettel ist keine Bestellung und steht außerhalb der Zustandsmaschine (FA-01, E14).
2. **Drei Kern-Befehle.**
   - `openCallbackTicket`: idempotent je Gespräch; eine Wiederholung liefert denselben Zettel und trägt höchstens eine fehlende Nummer nach (B6).
   - `attachOrderToCallbackTicket`: Entsteht im selben Gespräch noch eine Bestellung, kommt sie in derselben Transaktion auf den Zettel, und der Entwurf wird geleert.
   - `resolveCallbackTicket`: nur ein Mensch. Der Befehl prüft die Akteur-Art, kein Webhook und keine KI schließt einen Zettel (K26).
   - Entwurf: gültiges Angebot, sonst Entwurf der KI, sonst jüngstes Angebot. Ein ungültig gemachtes Angebot ist überholt, deshalb geht der Entwurf der KI ihm vor. *(Präzisierung zu F6, dort „jüngstes Angebot, sonst Entwurf“)* Was die KI nicht nennt, bleibt aus dem jüngsten Angebot; eine Adresse gilt immer als Ganzes. Ein gültiges Angebot ergänzt sie nur um den Namen; nennt sie anderes, trägt der Zettel `incomplete`.
   - Gibt es schon eine Bestellung, hängt kein Entwurf an. Kennungen prüft der Kern gegen die Karte; Unbekanntes fällt weg.
3. **Funktion `escalate_to_human`** im Modul `voice`.
   - Tolerante Argumente: Ein unbekannter Grund wird `other`, Unlesbares fällt weg, der Zettel entsteht trotzdem.
   - Die Nummer des signierten Anrufs hat Vorrang vor der genannten. Eine genannte Nummer dient nur dem Rückruf und dem Löschweg, nie der Stammgast-Suche. Gespeichert wird nur eine wählbare Nummer: Ziffern und übliche Zeichen, 6 bis 17 Ziffern, kein Wort, keine Uhrzeit dahinter. *(Präzisierung)*
   - Der Suchschlüssel folgt der Regel des Restaurants mit Ortsvorwahl (ADR 0066 Nachtrag 2026-12-11). Setzt der Betreiber die Vorwahl, stellt derselbe Schritt auch die Zettel um, offene wie erledigte. Die eigene Nummer des Restaurants ist keine Rückrufnummer (Q104); dann gilt die genannte. *(Präzisierung)*
   - Ist der Ausgang unklar, antwortet der Server 503; Retell wiederholt einmal. Scheitert auch das, wird ohne Zettel durchgestellt (E22).
   - Auch nach dem Gesprächsende legt der Aufruf den Zettel noch an.
   - Antwort: nur `has_callback_number` „ja“ oder „nein“, kein Satz.
   - In derselben Transaktion setzt das Modul `voice_calls.outcome = 'escalated'`, wenn keine Bestellung am Anruf hängt. Eine spätere Bestellung macht daraus `ordered`; das Gesprächsende ändert `escalated` nicht.
4. **Löschweg über `eraseCustomerData`.**
   - „Alles zu dieser Rufnummer“ nimmt Zettel mit dieser Nummer und Zettel an den betroffenen Bestellungen mit, „Kundendaten dieser Bestellung“ die Zettel an ihr. Steht die Nummer nur am Zettel (der Anrufer unterdrückte sie und nannte sie erst bei der Übergabe), führt er zur Bestellung desselben Gesprächs; Auskunft und Löschung nehmen sie mit. „Nur den Kundeneintrag“ lässt Zettel stehen.
   - Gibt es zur Nummer nur einen Zettel, ist das ein Treffer, nicht `not_found`. Ob er offen ist, hindert die Löschung nicht.
   - Neue Zielart `callback_ticket` im Löschregister, im Schema, im Sicherungs-Container und im Nachholen (`replayErasures`). `readCustomerData` nennt die Zettel.
   - Nachweis der Löschung ist der Registereintrag. `customer_data.erased` entsteht für einen Zettel nicht: Es hängt an einer Bestellung und zeigt dort „Kundendaten gelöscht“ an. *(Abweichung von ADR 0066 Abschnitt 4, nur für den Zettel)*
5. **Einwilligung am Telefon (K20), Nachtrag zu ADR 0066 Abschnitt 1.**
   - `create_order` nimmt `remember_customer` und `consent_text_version`. Ob eine Nummer übermittelt wurde, weiß nur das Modul `voice`; es gibt ein „Ja“ nur dann an den Kern weiter.
   - Gemerkt wird nur bei genau „ja“, bekannter Fassung und Lieferung. „Nein“ wird als Nein festgehalten. „Unklar“, leer oder unbekannte Fassung gelten als nicht gefragt: kein Eintrag und kein Ereignis, denn ein Nein wäre kein wahrer Nachweis. *(Präzisierung)*
   - Fassungs-Register im Schema: 1 = Frage der Annahme, 2 = Frage am Telefon (S6). Eine Fassung wird nie umgedeutet; neuer Wortlaut, neue Zahl.
   - Die Fassung ist Eingabe, der Kern verzweigt nicht nach Kanal (Regel 3). Die Route der Annahme nimmt das Feld nicht an; ohne Angabe gilt 1.
   - Fehlt oder misslingt die Angabe, bleibt die Bestellung gültig. Eine Wiederholung ändert die erste Antwort nicht.

## B · Entschieden von Sirat am 2026-12-14

Es gilt jeweils die Empfehlung: B1 Option b (7 Tage nach „erledigt“, spätestens 30 Tage nach Anlage), B2 nein, B3 nein, B4 nein, B5 Option b (Merkmal), B6 ja, B7 nein. Alles ist gebaut (AP-221).

**B1 · Löschfrist des Zettels** (Q10, Frist bestätigt der Anwalt). Ein Zettel ohne Nummer und ohne Bestellung kann trotzdem Name und Adresse tragen. Dasselbe gilt, wenn ein Mensch den Zettel erledigt und im selben Gespräch danach noch eine Bestellung entsteht: Sie kommt nicht mehr auf den Zettel, sein Entwurf bleibt. Solche Zettel findet weder die Rufnummer noch die Bestellnummer, nur eine Frist löscht sie. Sie muss an `callback_tickets` selbst hängen und jeden Zettel treffen, auch einen mit Bestellung; die heutige Durchsicht sieht nur Bestellungen mit Kundendaten. **Die Durchsicht ist deshalb Pflicht vor dem ersten echten Zettel.** Folge: Nannte der Anrufer seine Nummer nur für den Rückruf, führt allein der Zettel von ihr zur Bestellung. Ist er gelöscht (oder war er schon erledigt, als die Bestellung entstand), findet die Nummer deren Kundendaten nicht mehr, nur noch die Bestellnummer und deren eigene Frist. Empfehlung: So lassen und die Nummer nicht an die Bestellung kopieren; offen beim Anwalt.

| Option | Dafür | Dagegen |
|---|---|---|
| a) sofort bei „erledigt“, spätestens 7 Tage nach Anlage | am sparsamsten | ein Fehltipp löscht den Zettel |
| **b) 7 Tage nach „erledigt“, spätestens 30 Tage nach Anlage (Empfehlung)** | Rückfragen und Fehltipps bleiben klärbar | Daten liegen einige Tage länger |
| c) wie Kundendaten in Bestellungen (bis 24 Monate) | keine eigene Regel | für einen Rückruf nicht zu begründen |

Die Obergrenze trifft auch offene Zettel. FA-03 verlangt, dass ein Zettel nicht lautlos verschwindet: Die Durchsicht meldet deshalb die Zahl gelöschter offener Zettel. Sie löscht über `eraseCustomerData`.

**B2 · Speichern, wer „erledigt“ getippt hat?** Empfehlung: **nein**, nur der Zeitpunkt. Dagegen spricht, dass der Inhaber einen Fehltipp niemandem zuordnen kann. Eine bestehende Regel verletzt das nicht: „Wer, was, wann“ (ADR 0007) und die Ereignispflicht (Briefing) gelten für Bestellungen. Mit Person entstünden Beschäftigtendaten mit eigener Frist (ADR 0016 Punkt 1).

**B3 · Öffnen und Erledigen als Ereignis im Event-Log?** Empfehlung: **nein.** Der Zettel ist kein Beleg; seine Spur bliebe sonst zehn Jahre. Folge für „sofort auf dem Tablet“ (K13): Die App hat heute keinen Live-Kanal, auch nicht für Bestellungen; sie lädt beim Öffnen und bei eigenen Aktionen (AP-067).

- Bis AP-067 fragt die Annahme offene Zettel im Takt ab, wie heute den Druckstatus (alle 30 s). „Sofort“ heißt dann: spätestens nach 30 s.
- AP-067 darf nicht allein am Event-Log hängen, sonst bleiben Zettel dort unsichtbar. Das Signal trägt keinen Inhalt, nur „neu laden“.

**B4 · Erledigten Zettel wieder öffnen?** Empfehlung: **nein.** Das hält die Frist eindeutig und die Regel in der Datenbank erzwingbar. Gegen Fehltipps hilft bei B1 Option b die Liste der zuletzt erledigten Zettel.

**B5 · Gemerkte Adresse am Telefon: Kennung oder Merkmal?** (K21, Studio E21) Das Studio sieht eine pseudonyme `address_ref` je Anruf vor. Sie hätte heute keinen Nutzer: `get_customer_by_phone`, `quote_order` und das Gesprächsende ändern gerade andere Scheiben.

| Option | Dafür | Dagegen |
|---|---|---|
| a) `address_ref`: eigene Tabelle mit Ablauf, die KI reicht die Kennung an `quote_order` weiter | wie im Studio beschrieben | Tabelle, Ablauf und Löschweg nur für einen Wert, den der Server schon kennt; die KI kann ihn verwechseln |
| **b) Merkmal „gemerkte Adresse verwenden“ an `quote_order`; der Server schlägt sie über die übermittelte Nummer selbst nach (Empfehlung)** | keine Tabelle, keine Kennung, gleicher Datenschutz: Die KI bekommt die Adressfelder nie | weicht vom Wortlaut des Studios ab |

In beiden Fällen gilt: Adresse nur bei `delivery`, vorgelesen wird die Straße ohne Hausnummer (E25).

**B6 · Darf ein zweiter Aufruf eine fehlende Rückrufnummer nachtragen?** Heute ändert eine Wiederholung nichts; die Logzeile sagt `ticket_repeated`. Nennt der Anrufer seine Nummer erst nach dem ersten Aufruf, fehlt sie am Zettel. Empfehlung: **ja**, einmal und nur, solange keine Nummer am offenen Zettel steht; zu bauen vor V5.6.

**B7 · Darf ein „Ja“ am Telefon eine schon gemerkte, andere Adresse ersetzen?** Eine Anrufernummer lässt sich fälschen. Wer mit der Nummer eines Stammgasts bestellt und „ja“ sagt, ersetzt dessen Adresse. ADR 0066 erlaubt das Auffrischen für die Annahme, wo ein Mensch zuhört. Empfehlung: **nein**, am Telefon nur neu anlegen oder dieselbe Adresse auffrischen; zu bauen, bevor die Vorlage die Frage stellt.

**Offen beim Anwalt (Q10):** Frist aus B1 · Ist schon der Grund `allergy` ein Gesundheitsdatum, oder eine weggelassene Zutat im Entwurf? · Rechtsgrundlage für Anrufer, die nie bestellt haben · Muss die Auskunft die gewünschten Gerichte nennen? · Vorlesen der Straße trotz möglicher gefälschter Anrufernummer (E25) · Einwilligung am Telefon mit Nachweis ohne Audio (K20).

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Zettel im Kern (gewählt)** | WhatsApp nutzt dasselbe; Löschweg und Annahme greifen darauf zu | der Kern trägt eine Tabelle mehr |
| Zettel im Modul `voice` | Kern bleibt kleiner | `eraseCustomerData` im Kern erreichte ihn nicht (Regel 2) |
| Unfertige Bestellung in `orders` | keine neue Tabelle | Bestellung ohne Ja; widerspricht FA-01 und E14 |
| Nur Aufräumen wie beim Angebot (ADR 0070, Weg a) | kein Register | der Zettel lebt Tage, ein Löschantrag trifft ihn |

## Sperren und Löschen

- **Reihenfolge Telefon:** Anruf-Zeile → Gespräch → (beim Anlegen) Tagesabschluss → Rufnummern-Regel (`tenants`, nur lesend) → Kundeneintrag und Bestellung → Zettel.
- **Reihenfolge Löschweg:** Rufnummern-Regel (nur per Rufnummer) → Kundeneintrag → Bestellungen → Zettel, Bestellungen nach Kennung sortiert. Beide sperren den Zettel zuletzt. `resolveCallbackTicket` sperrt nur den Zettel.
- **Ortsvorwahl setzen:** `tenants` → Kundeneinträge → Kundendaten der Bestellungen → Zettel. Gegen die tägliche Durchsicht, die mehrere Bestellungen je Transaktion löscht, kann es sich selten verklemmen; PostgreSQL rollt dann eine Seite ganz zurück, beide sind wiederholbar.
- Kommt während „Alles zu dieser Rufnummer“ eine Bestellung auf den Zettel, bricht die Löschung ganz ab. Die Route wiederholt sie einmal, ebenso nach einer Verklemmung; scheitert auch das, antwortet sie 503, und nichts ist gelöscht.
- `openCallbackTicket` liest unter der Gesprächssperre, ob es schon einen Zettel gibt, und trägt dann höchstens die fehlende Nummer nach.
- Der Verweis des Zettels auf `orders` löscht nichts mit: Bestellungen werden nie gelöscht. Auf `customers` verweist der Zettel nicht.
- Alle Fremdschlüssel sind `NOT VALID` wie in den Migrationen 0056 und 0058 (Prüfung unter FORCE RLS).

## Ausrollen: Löschregister und Sicherungs-Container

Der Sicherungs-Container prüft `target_kind` gegen eine feste Liste. Trifft eine ältere Fassung auf `callback_ticket`, scheitert der ganze Lauf: Ab da kommt **kein** Registereintrag mehr zum zweiten Ort, für kein Restaurant. Verloren geht nichts, solange der Server lebt; der Stau-Alarm meldet es, und eine neue Fassung holt nach. Im Ernstfall brechen ältere `register-decrypt` und `register-apply` ganz ab.

1. Zuerst eine Fassung ausliefern, in der Programm, Betreiber-Image und Sicherungs-Container die neue Zielart kennen (AP-221).
2. Erst wenn der Register-Takt dort gesund meldet, schaltet eine spätere Fassung `escalate_to_human` in der Retell-Vorlage frei. Vorher gibt es keinen Zettel, also keinen neuen Eintrag.
3. Ab dem ersten Zettel nicht mehr auf eine Fassung vor AP-221 zurückrollen: Deren „Alles zu dieser Rufnummer löschen“ kennt ihn nicht und meldete trotzdem Erfolg. Geht es nicht anders, werden Löschanträge aus dieser Zeit nach dem Vorrollen wiederholt. Der Rückroll tauscht alle drei Images; die Betriebs-Anleitung nennt das.

## Prüfliste

Monolith: eine Tabelle, kein neuer Dienst. Modulgrenze: `voice` ruft nur Kern-Befehle. Ein Eingang: Der Zettel legt keine Bestellung an; „in Annahme übernehmen“ läuft über `createOrder`. Deterministisch: Die KI nennt nur Grund und Entwurf, der Server prüft. Adapter: Retell-Eigenes bleibt dort. `tenant_id` und RLS: ja. Internetausfall: Küche und Bon unberührt. Neue Teile: eine Tabelle, eine Funktion, eine Zielart, später eine Frist-Regel.

## Folgen

- Nachgezogen: ADR 0060, 0066 und 0070, Datenwörterbuch, Q4 und Q10, FA-03, Betriebs-Anleitung zum Rückroll. Mit V5.6 nachzuziehen: ADR 0007 (Vorlese-Stufe), ADR 0069 (Messvorgabe: `escalated` wird gesetzt), Studio F6 (Reihenfolge des Entwurfs), E21 und S18 (Merkmal statt `address_ref`, Wortlaut).
- Vor dem ersten echten Zettel stehen: Anzeige am Tablet, Auskunft und Löschen im Inhaber-Bereich samt Datei (beides gebaut am 2026-12-14), Ausrollen Schritt 1 und 2. Bis dahin hält nur die Vorlage die Funktion zurück: Ihre Prüfliste kennt `escalate_to_human` jetzt als bekannte Funktion, ein Test vergleicht die angebotenen Namen genau.
- Mit V5.6 zu prüfen: der Entwurf in der Form von `quote_order` (das Studio schickt ihn als Text, den verwirft der Server).
- **Nachgezogen am 2026-12-28 (Server):**
  - Eigene Drossel für `escalate_to_human`: 6 je Anruf und Minute, 120 je Restaurant. Verbrauchte Prüfungen nehmen dem Gast den Zettel nicht, und umgekehrt.
  - Scheitert im selben Anruf auch der zweite Versuch, geht `server.voice_ticket_lost` hinaus, je Anruf einmal ([ADR 0060](0060-fehler-meldeweg-ohne-sentry.md)).
  - Ist der Zettel des Gesprächs schon erledigt, antwortet der Server `has_callback_number = nein`: Auf der offenen Liste sieht ihn niemand, die KI darf keinen Rückruf zusagen. Einen zweiten Zettel gibt es nicht (Sirat, 2026-12-28).
  - Ein unlesbarer Aufruf bekommt weiter 200 mit `hand_to_human` ohne `has_callback_number`. Das genügt: Die KI stellt dann ohne Rückruf-Versprechen durch.

## Wann neu bewerten

- Der Anwalt nennt eine andere Frist oder wertet `allergy` als Gesundheitsdatum.
- Ein Kanal braucht mehr als einen Zettel je Gespräch.
- Im Piloten bleiben Zettel liegen oder werden versehentlich erledigt.

## Nachtrag 2026-12-14 · Umsetzung von B1, B5, B6 und B7

- **B1:** Die Frist steht in `packages/schemas/src/callback-ticket.ts`, für jedes Restaurant gleich. Die Durchsicht löscht je Zettel über `eraseCustomerData` (`expired_ticket`, kein Weg für Menschen) und prüft die Frist noch einmal in der Anweisung. War ein Zettel noch offen, meldet sie `retention_open_tickets_erased` mit Restaurant und Anzahl.
- **B5:** `get_customer_by_phone` antwortet mit einem Satz, der nur die Straße nennt. `quote_order` nimmt `use_remembered_address`. Es zählt nur bei Lieferung und nur, wenn die KI selbst keine Adresse nennt; eine genannte Adresse geht vor. Der Server schlägt über die übermittelte Nummer nach, und auch die Zusammenfassung nennt nur die Straße. Das Angebot hält fest, dass die Adresse gemerkt war (`delivery_address_remembered`), und der Zettel übernimmt das Merkmal: Wer zurückruft, fragt die Adresse ab und liest sie nicht vor. Steht im Feld „Straße“ eine Zahl, die kein Datum ist, nennt der Satz gar keine Straße. Passt der gemerkte Ortsteil zu keiner Zone mehr, fragt die KI nach der Adresse.
- **B6:** Migration 0064 gibt der Laufzeitrolle das Recht auf `callback_phone`; der Trigger lässt genau einen Wert am offenen Zettel zu. Sonst ändert die Wiederholung nichts.
- **B7:** `createOrder` kennt die Eingabe `keep_known_address`; der Kern verzweigt nicht nach Kanal. Widerspricht ein Teil der Adresse dem Eintrag, bleibt er ganz unverändert, auch seine Frist, und die Bestellung verweist nicht auf ihn. Das „Ja“ steht trotzdem im Nachweis, ohne Kundeneintrag. Bei derselben Adresse frischt es den Eintrag auf und zieht höchstens den Ortsteil nach, nie Name oder Etage. Grenze: „Hauptstr.“ und „Hauptstraße“ gelten als verschieden; dann bleibt der Eintrag, wie er ist.
- **Lesen und Erledigen:** `GET /api/callback-tickets` (die neuesten 200 offenen, der am längsten wartende zuerst, ältere gezählt; dazu bis zu 20 in den letzten 7 Tagen erledigte) und `POST /api/callback-tickets/:id/resolve`, beide für Annahme und Inhaber.
- **Zweite Übergabe nach „erledigt“:** Der Anruf behält seinen einen, schon erledigten Zettel; auf der offenen Liste steht nichts. Die Meldung trägt dann `ticket_already_resolved`. Ob stattdessen ein neuer Zettel entstehen soll, ist offen (AP-221, Frage 4).
- **Restrisiko bei gefälschter Nummer:** Wer mit der Nummer eines Gastes anruft (auch ein Mitbewerber), erfährt, dass es eine gemerkte Adresse gibt, und die Straße; Gebühr und Mindestbestellwert grenzen die Zone ein. Gehört zur Anwaltsfrage E25 (Q10).
- **Zurückrollen:** Eine ältere Fassung liest Angebote mit `delivery_address_remembered` nicht. Zuerst die Retell-Vorlage zurücknehmen, dann zehn Minuten warten, bis die Angebote abgelaufen sind.
- **Fragen an den Anwalt (Q10):** Muss die Auskunft die am Rückruf gewünschten Gerichte nennen (heute nur ihre Zahl, offen gesagt)? Genügt die Auskunftsdatei ohne Speicherdauer, Zweck, Empfänger und Herkunft (Art. 15 Abs. 1 DSGVO)? Grund „Allergie“ oder weggelassene Zutat als Gesundheitsdatum? Rechtsgrundlage bei Anrufern ohne Bestellung? Darf die KI die Straße nennen, obwohl eine Nummer gefälscht sein kann? Genügt ein „Ja“ im Nachweis, wenn wegen einer anderen gemerkten Adresse nichts gespeichert wird, und muss der Anrufer das erfahren? Genügt die Suche über die Bestellnummer, wenn die nur für den Rückruf genannte Nummer mit dem Zettel gelöscht ist?
