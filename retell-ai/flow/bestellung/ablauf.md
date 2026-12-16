# Ablauf-Skizze · Bestell-KI (Vorlage „bestellung")

Phase 2 (PHASEN.md). **Skizze, kein Bauplan.** Noch keine Retell-API-Aufrufe. Ordner `bestellung` = Vorlage
für alle Restaurants (kein Pilot-Name). Ziel dieser Phase: Sirat kann den Ablauf in eigenen Worten
nacherzählen. **Nachgezogen am 2026-12-02 in Phase 4** um die Knoten aus `texte.md` §7 (V1–V14: Server-Hinweis,
Kombi-Hinweis, Merken?, Zusammenfassung neu, Zettel als globaler Knoten, Rückrufnummer-Prüfung) und auf Sirats
Entscheidungen vom selben Tag: **E6 geändert** (kalt durchstellen per SIP REFER, Hinweis vorher, kein Flüstersatz, V15)
und **E25** (gemerkte Adresse mit Straße ohne Hausnummer, V16). Die Grobstruktur aus dem Phase-2-Tor (fünf Schritte)
bleibt gleich. **Nachgezogen in Phase 5** (`leitplanken.md` §4): V17 (Ausgang zum Zettel auch bei Fehler oder
Zeitüberschreitung einer Prüfung), V18 (Notfall-Agent höchstens 2 min, ohne Werkzeuge), V19 (Prompt-Satz „eine
Bestellung je Anruf" nur bei Bedarf) und **E26** (gesperrte Nummern werden vor dem Abheben abgelehnt; Flut-Bremse
je Restaurant).

Jede Retell-Aussage ist mit einer Doku-Seite im Spiegel belegt (`retell-ai/doku/...`, Stand
`doku/_stand.txt` 2026-12-02, aktuell). Fachliche Aussagen mit FA (`docs/konzept/anwendungsfaelle/`), E
(`wissen/entscheidungen.md`), L (`wissen/erkenntnisse.md`).

Leitgedanke: **Die KI versteht und spricht, der Server rechnet und legt an** (Regel 5). Alles, was Preis,
Summe, Liefergebiet, Zone, Öffnungszeit, Verfügbarkeit oder das Anlegen betrifft, ist eine Server-Funktion;
die KI liest nur das Server-Ergebnis vor. Der einzige Weg zum Anlegen führt über ein **ausdrückliches Ja** zu
einer **vom Server gerechneten Zusammenfassung** (E7).

---

## 1. Bild (Mermaid)

Stand 2026-12-02 nach Phase 4: um die Knoten aus `texte.md` §7 (V1–V14) ergänzt. **2026-12-04 nach E29:** Die Aufnahme hat
nur noch F1; Adresse und gemerkte Adresse laufen in einem kleinen Liefer-Schritt (Extract + Subagent mit F2/F3), damit
E21 gebaut und nicht nur gebeten ist (Sparlauf G6, L9). Die Sätze S1–S28 stehen in
`texte.md`.

```mermaid
flowchart TD
    WH{{"Vor dem Abheben: Server fragen<br/>(Inbound-Webhook)"}}:::server
    WH -->|"Nummer gesperrt (E26) ODER KI aus<br/>ODER außerhalb Öffnungszeit"| REJECT([Gar nicht abheben]):::ende
    WH -->|"Tablet offline ODER Flut-Bremse (E26)"| NOTFALL(["Notfall-Agent: eigener kleiner Ablauf<br/>KI-Satz S16, dann kalt an die zweite Nummer<br/>ohne Werkzeuge, höchstens 2 min (V18)"]):::transfer
    WH -->|"KI an & offen<br/>(Öffnung, Bestellarten, Zahlung,<br/>Nummer übermittelt ja/nein, zweite Nummer)"| ANSAGE

    ANSAGE["KI-Ansage S1<br/>fester Satz, nicht unterbrechbar"]:::ansage
    ANSAGE -->|Always| AUFNAHME

    AUFNAHME["Bestellung aufnehmen (Subagent, F1)<br/>freie Reihenfolge; prüft Artikel live per Server;<br/>nur Fehlendes fragen; fragt keine Adresse"]:::ansage
    AUFNAHME -->|"Abholung: alles Nötige liegt vor"| RECHNE
    AUFNAHME -->|"Gerichte fertig, es wird geliefert"| LIEFER_X
    LIEFER_X["Bestellart erfassen (Extract)<br/>setzt order_type, geht fest an F3 (E29)"]:::split
    LIEFER_X --> LIEFERUNG
    LIEFERUNG["Lieferung (Subagent, F2 + F3)<br/>erst gemerkte Adresse, sonst Adresse prüfen;<br/>Name, falls er fehlt"]:::ansage
    LIEFERUNG -->|"Adresse geprüft, Name da"| RECHNE
    LIEFERUNG -->|"doch abholen"| AUFNAHME
    LIEFERUNG -->|"Prüfung sagt: an einen Menschen<br/>ODER Prüfung scheitert"| RUECK
    LIEFERUNG -.->|"Gast will nicht mehr"| ENDE_LEER
    AUFNAHME -->|"Prüfung sagt: an einen Menschen<br/>ODER Prüfung scheitert (V17)"| RUECK
    AUFNAHME -.->|"Gast will nicht mehr"| ENDE_LEER

    RECHNE["Angebot rechnen (Server)<br/>Wartesatz S7"]:::server
    RECHNE --> PRUEF

    PRUEF{Angebot geprüft}:::split
    PRUEF -->|"Server weg / Zeitlimit"| RUECK
    PRUEF -->|"an einen Menschen, mit Grund"| HINWEIS_UEB
    PRUEF -->|"Kombi wäre günstiger (einmal)"| KOMBI
    PRUEF -->|"gültig"| ZUSAMMEN
    PRUEF -->|"sonst: fehlt / passt nicht"| HINWEIS

    HINWEIS["Server-Hinweis S5<br/>Grund wörtlich"]:::ansage
    HINWEIS -->|Always| AUFNAHME
    HINWEIS_UEB["Server-Hinweis S5<br/>vor der Übergabe"]:::ansage
    HINWEIS_UEB -->|"Skip Response"| RUECK

    KOMBI["Kombi-Hinweis S4"]:::ansage
    KOMBI -->|"ja / nein (Kante merkt Antwort)"| RECHNE
    KOMBI -.->|"Gast will nicht mehr"| ENDE_LEER

    ZUSAMMEN["Zusammenfassung S2<br/>Server-Satz + &quot;Soll ich das so bestellen?&quot;"]:::ansage
    ZUSAMMEN -->|"ausdrückliches Ja"| MERKEN_PRUEF
    ZUSAMMEN -->|"ändern / ergänzen"| AUFNAHME
    ZUSAMMEN -.->|"Gast will nicht mehr"| ENDE_LEER

    MERKEN_PRUEF{"Lieferung, Nummer übermittelt,<br/>kein Eintrag gefunden?"}:::split
    MERKEN_PRUEF -->|ja| MERKEN
    MERKEN_PRUEF -->|sonst| ANLEGEN
    MERKEN["Merken? S6<br/>Einwilligung, fester Satz"]:::ansage
    MERKEN -->|"Gast antwortet"| MERKEN_ANTWORT
    MERKEN -.->|"Gast will nicht mehr"| ENDE_LEER
    MERKEN_ANTWORT["Antwort festhalten (Extract)<br/>nur klares Ja zählt"]:::split
    MERKEN_ANTWORT --> ANLEGEN

    ANLEGEN["Bestellung anlegen (Server)<br/>Wartesatz S8; idempotent"]:::server
    ANLEGEN --> ANLEGEN_PRUEF
    ANLEGEN_PRUEF{Anlegen geprüft}:::split
    ANLEGEN_PRUEF -->|"ok"| ABSCHLUSS
    ANLEGEN_PRUEF -->|"neu gerechnet"| ZUSAMMEN_NEU
    ANLEGEN_PRUEF -->|"fehlgeschlagen"| RUECK

    ZUSAMMEN_NEU["Zusammenfassung neu S3"]:::ansage
    ZUSAMMEN_NEU -->|"ausdrückliches Ja"| ANLEGEN
    ZUSAMMEN_NEU -->|"ändern / ergänzen"| AUFNAHME
    ZUSAMMEN_NEU -.->|"Gast will nicht mehr"| ENDE_LEER

    ABSCHLUSS([Abschluss S9]):::ende
    ENDE_LEER([Ende ohne Bestellung S10]):::ende

    RUECK["Rückruf-Zettel anlegen (Server)<br/>= GLOBALER Knoten &quot;Mensch gewünscht&quot; (eng)<br/>Wartesatz S11"]:::global
    RUECK -->|"angelegt"| NUMMER
    RUECK -->|"Server auch dafür weg (E22)"| TRANSFER_OHNE

    NUMMER{"Rückrufnummer<br/>auf dem Zettel?"}:::split
    NUMMER -->|ja| TRANSFER
    NUMMER -->|nein| TRANSFER_OHNE

    TRANSFER["Durchstellen mit Rückruf<br/>kalt, SIP REFER, zweite Nummer<br/>vorher S29: &quot;… ruft man Sie zurück&quot;"]:::transfer
    TRANSFER -->|"REFER angenommen"| UEBERGEBEN
    TRANSFER -.->|"Durchstellen startet nicht"| ENDE_RUECK

    TRANSFER_OHNE["Durchstellen ohne Rückruf<br/>kalt, SIP REFER, zweite Nummer<br/>vorher S30: &quot;… rufen Sie bitte später an&quot;"]:::transfer
    TRANSFER_OHNE -->|"REFER angenommen"| UEBERGEBEN
    TRANSFER_OHNE -.->|"Durchstellen startet nicht"| ENDE_TOT

    UEBERGEBEN(["KI verlässt den Anruf<br/>(klingelt beim Restaurant; Zettel bleibt offen)"]):::ende
    ENDE_RUECK([Ende S14: Durchstellen gescheitert,<br/>Rückruf]):::ende
    ENDE_TOT([Ende S15: Durchstellen gescheitert,<br/>bitte später anrufen]):::ende

    classDef ansage fill:#dbeafe,stroke:#1d4ed8,color:#0b2a6b;
    classDef server fill:#dcfce7,stroke:#15803d,color:#052e16;
    classDef split fill:#fef9c3,stroke:#a16207,color:#422006;
    classDef global fill:#fae8ff,stroke:#a21caf,color:#4a044e;
    classDef transfer fill:#ffedd5,stroke:#c2410c,color:#431407;
    classDef ende fill:#f1f5f9,stroke:#475569,color:#0f172a;
```

Farben/Formen: **blau** = KI spricht · **grün** = Server-Funktion · **gelb** = Verzweigung oder Extract (spricht nicht)
· **lila** = globaler Knoten · **orange** = Durchstellen ans Telefon (kalt) · **grau (abgerundet)** = Ende. Gepunktete Kante =
Abbruch („Gast will nicht mehr", L2) bzw. die vorbelegte Fehlschlag-Kante des Durchstell-Knotens. Der lila Knoten ist
zugleich der Funktionsknoten „Rückruf-Zettel anlegen": Funktionsknoten können global sein
(`doku/build/conversation-flow/function-node.md` §Node settings), so gibt es keinen eigenen Gesprächsknoten nur für
den Übergabe-Satz (V11). Er springt aus **jedem** Gesprächsknoten an, wenn seine eng gefasste Bedingung zutrifft
(`global-node.md`; L1), und wird zusätzlich über Kanten erreicht.

---

## 2. Knoten im Einzelnen

| Name | Retell-Knotentyp | Was passiert | Ausgänge (Bedingung → Ziel) | Beleg |
|---|---|---|---|---|
| **Vor dem Abheben** | Inbound-Webhook (Einstellung an der Nummer, kein Flow-Knoten) | Retell fragt unseren Server, **bevor** abgehoben wird. Der Server entscheidet KI an/aus und Öffnungszeit und setzt Variablen: Öffnung bis, Bestellarten jetzt, Zahlungssatz, „Nummer übermittelt ja/nein", zweite Nummer (`funktionen.md` §2). Restaurantname, Datenschutz-Sätze stehen als Standardwerte im Ablauf (`syncAgent`). | Nummer gesperrt (zuerst geprüft, E26) **oder** KI aus **oder** außerhalb Öffnungszeit → `reject: true` · Tablet offline **oder** Flut-Bremse → Notfall-Agent · sonst → Bestell-Agent nimmt ab. Die KI selbst sperrt nie (E26). | `doku/features/inbound-call-webhook.md` §Reject; E4; E5; E26; FA-18/FA-23; V1; `funktionen.md` §2 |
| **KI-Ansage** | conversation, **Static Sentence**, `interruption_sensitivity` 0 | S1, mit Datenschutz-Kurzhinweis S27, wenn eingeschaltet. | Always → Bestellung aufnehmen | `conversation-node.md`; `create-agent.md`; [FEST 14]; `texte.md` S1 |
| **Bestellung aufnehmen** | **subagent** mit F1 | Übernimmt, was der Gast in **beliebiger Reihenfolge** sagt, und **fragt nur Fehlendes**, in dieser Reihenfolge (Vorlage Version 6): ohne Gericht nur „Was möchten Sie bestellen?" → Gerichte → „Darf es sonst noch etwas sein?" → Abholung oder Lieferung nur, wenn offen → Name; Wunschzeit nur, wenn der Gast sie nennt. Als `size` gibt sie nur die Worte des Gastes zur Größe weiter, ohne das Gericht, und wählt nie eine Kennung; ohne Bestellart im Aufruf sagt der Server zum Gericht nur „…, notiert.", den Preis erst in der Zusammenfassung. Prüft Artikel live per Server und sagt dessen Satz `say` wörtlich; rechnet und rät nie. Fragt **keine Adresse** (E29). Vor der Zusammenfassung nur „notiert“ (E29, L10). Lehnt Rabatt und Ausnahmen ab und bietet erst auf Nachdruck an zu verbinden (V8). | Gleichung `check_next == hand_to_human` → Rückruf-Zettel (V10) · Gleichung `check_status == failure` → Rückruf-Zettel (V17) · „Abholung, alles Nötige liegt vor" → Angebot rechnen · „Gerichte fertig, es wird geliefert" → Bestellart erfassen · „Gast will nicht mehr" → Ende ohne Bestellung | `subagent-node.md`; `best-practices.md`; FA-01 Schritte 3/5/6/8; E13, E17, E18, E29; L2–L4, L9, L10; `texte.md` §3 |
| **Bestellart erfassen** (neu, E29) | **extract_dynamic_variables** | Setzt `order_type` (delivery / pickup / unclear) aus dem Gespräch. Der Wert geht als `const` an F3; das Modell im Liefer-Schritt kann ihn nicht setzen. | Else → Lieferung | `extract-dv-node.md`; `custom-function.md` (const); E21, E29 |
| **Lieferung** (neu, E29) | **subagent** mit F2, F3 | Bei übermittelter Nummer zuerst F3 (gemerkte Adresse, Satz S18 wörtlich); sonst die genannte Adresse mit F2 prüfen oder danach fragen; Name, falls er fehlt. F3 antwortet nur bei `order_type = delivery` (sonst `not_available_yet`, `funktionen.md` F3). | Gleichungen `hand_to_human` / `failure` → Rückruf-Zettel · „Adresse geprüft, Name da" → Angebot rechnen · „doch abholen" → Bestellung aufnehmen · „Gast will nicht mehr" → Ende | `subagent-node.md`; E16, E21, E25, E29; K21 |
| **Angebot rechnen (Server)** | **function**, Wait-for-completion, 4 s | F4: Summe, Gebühr, Mindestwert, Zone, Pflicht-Wahlen, Wunschpizza, Kombi-Zuordnung, Datum der Vorbestellung, Angebots-Nummer; einmal je Anruf der Kombi-Hinweis (E23). Wartesatz S7. | immer → Angebot geprüft | `function-node.md`; Regel 5; E7, E17, E18, E23, E24 |
| **Angebot geprüft** | **logic split** | Verzweigt nach `quote_status` und `quote_next`. | Fehler/Zeitlimit → Rückruf-Zettel · `hand_to_human` mit Satz → Server-Hinweis (Übergabe) · `offer_combo` → Kombi-Hinweis · `proceed` → Zusammenfassung · `retry_call` → einmal Angebot rechnen, dann Zettel · sonst → Server-Hinweis (zurück) | `logic-split-node.md`; `funktionen.md` F4 |
| **Server-Hinweis (zurück)** | conversation, Static Sentence `{{quote_say}}` | Liest den Grund des Servers wörtlich (Mindestwert, Gebiet, Wunschzeit geschlossen …). | Always → Bestellung aufnehmen | `texte.md` S5; V4 |
| **Server-Hinweis (Übergabe)** | conversation, Static Sentence `{{quote_say}}`, Skip Response | Grund vor der Übergabe (Vorbestellung weiter als eine Woche, Großbestellung). | Skip Response → Rückruf-Zettel | `conversation-node.md` §Skip Response; S5, S17, S19 |
| **Kombi-Hinweis** | conversation, Static Sentence | S4; der Gast entscheidet. | Ja → setzt `combo_accepted` → Angebot rechnen · Nein → setzt leer → Angebot rechnen · will nicht mehr → Ende | `transition-condition.md` §Set variables; E23; V3 |
| **Zusammenfassung** | conversation, Static Sentence | S2: Server-Satz plus Bestätigungsfrage. | **ausdrückliches Ja** → Merken-Prüfung · ändern → Bestellung aufnehmen · will nicht mehr → Ende | `conversation-node.md`; FA-01 Schritte 10/11; E7 |
| **Merken-Prüfung** | **logic split** | Nur bei Lieferung, übermittelter Nummer und ohne gefundenen Eintrag (Erstbestellung) wird gefragt. | ja → Merken? · sonst → Bestellung anlegen | FA-01 Schritt 12; ADR 0066 (bei Abholung kein „merken"); V5 |
| **Merken?** | conversation, Static Sentence (versioniert) | S6: Einwilligung für Name und Adresse zur Nummer. | Gast antwortet → Antwort festhalten · will nicht mehr → Ende | ADR 0007, 0066; Q10 |
| **Antwort festhalten** | extract_dynamic_variables | `remember_answer` = ja / nein / unklar; nur ein klares Ja zählt. | → Bestellung anlegen | `extract-dv-node.md`; ADR 0066 („nicht gefragt" = Nein) |
| **Bestellung anlegen (Server)** | **function**, 8 s, 1 Wiederholung | F5 über `createOrder` (Regel 3), nur mit gültiger Angebots-Nummer, idempotent; `const`: `quote_id`, `remember_answer`, Textversion von S6. Wartesatz S8. | → Anlegen geprüft | `function-node.md`; Regel 3; E7; FA-01 13a |
| **Anlegen geprüft** | **logic split** | | ok → Abschluss · `requote` → Zusammenfassung neu · sonst → Rückruf-Zettel | `logic-split-node.md`; `funktionen.md` F5 |
| **Zusammenfassung neu** | conversation, Static Sentence | S3: neuer Server-Satz nach einer Änderung kurz vor dem Anlegen. | Ja → Bestellung anlegen · ändern → Bestellung aufnehmen · will nicht mehr → Ende | V6 |
| **Abschluss** | **end**, Static Sentence | S9: „aufgenommen" plus Satz des Servers (Zeit, ggf. Nummer, T3). | — | `end-node.md`; FA-01 Schritt 14 |
| **Ende ohne Bestellung** | **end**, Static Sentence | S10, kein Datensatz. | — | `end-node.md`; FA-04; L2 |
| **Rückruf-Zettel anlegen** = **Mensch gewünscht (global)** | **function**, Global Node, 4 s, 1 Wiederholung, idempotent | F6 legt den Zettel mit dem bisher Aufgenommenen an (E14), **bevor** durchgestellt wird; Wartesatz S11. Globale Bedingung **eng** (V8): Gast will einen Menschen (ausdrücklich oder als Ja auf „Soll ich Sie verbinden?"), will eine aufgegebene Bestellung ändern, stornieren oder ihren Stand wissen, beschwert sich, oder ein Punkt bleibt nach zweimaligem Nachfragen unverständlich. Rabatt, Ausnahme und Allergie kommen über das Angebot zu verbinden hierher. | angelegt → Rückrufnummer? · gescheitert → Durchstellen ohne Rückruf (E22) | `function-node.md`; `global-node.md`; E6, E14, E22; L1; FA-03; V11 |
| **Rückrufnummer?** | **logic split** | `has_callback_number` aus F6, **vor** dem Durchstellen (V9). | ja → Durchstellen mit Rückruf · sonst → Durchstellen ohne Rückruf | `logic-split-node.md`; V9 |
| **Durchstellen mit Rückruf** | **call-transfer-node**, **kalt, SIP REFER** | Talk While Waiting S29 („Ich verbinde Sie jetzt mit dem Restaurant. Falls gerade niemand abnimmt, ruft man Sie zurück."), dann REFER an `{{transfer_number}}`, nie die umgeleitete Hauptnummer. Kein Flüstersatz. Danach ist die KI weg; ob jemand abnimmt, erfährt sie nicht. Nur am Telefon. | REFER angenommen → KI verlässt den Anruf · Fehlschlag-Kante (Durchstellen startet nicht) → Ende S14 | `call-transfer-node.md` §2, §5, §Rest of Node settings; `create-conversation-flow.md` `TransferOptionColdTransfer` (`cold_transfer_mode: sip_refer`), `TransferFailedEdge`; E6 geändert |
| **Durchstellen ohne Rückruf** | **call-transfer-node**, **kalt, SIP REFER** | wie oben, mit S30 („… Falls gerade niemand abnimmt, rufen Sie bitte später noch einmal an."). Für Zettel ohne Nummer und für F6 gescheitert (E22). | REFER angenommen → KI verlässt den Anruf · Fehlschlag-Kante → Ende S15 | wie oben; E22 |
| **KI verlässt den Anruf** | Ergebnis des REFER | Twilio stellt durch; Retell-Minuten enden. Der Zettel bleibt offen, bis ein Mensch ihn am Tablet erledigt. | — | `doku/accounts/billing-exceptions.md` („Retell's agent usage ends"); E14 |
| **Ende: Durchstellen gescheitert, Rückruf** | **end**, Static Sentence | S14; nur wenn das Durchstellen nicht startet und eine Rückrufnummer da ist. | — | E6; V9 |
| **Ende: Durchstellen gescheitert, später anrufen** | **end**, Static Sentence | S15; kein Rückruf-Versprechen. | — | E22; FA-01 13a |

Hinweise zu Querschnitt-Regeln:
- **Felder, die nicht vom Modell kommen dürfen** (Anrufernummer, Anruf-ID, Restaurant) liest der Server aus dem
  signierten `call`-Objekt jedes Funktionsaufrufs. `const` nur für `quote_id`, `combo_accepted`, `remember_answer` und
  die Textversion von S6 (`funktionen.md` §1).
- **Off-Topic / Manipulationsversuche:** im Aufnahme-Knoten „bei der Bestellung bleiben" plus Retells
  Eingangs-Schutzregel `platform_integrity_jailbreaking` (`doku/build/guardrails.md`). Fragen zu Datenschutz oder
  Aufzeichnung beantwortet die KI mit dem festen Satz S28, nicht als „anderes Thema".
- **Eine Bestellung je Anruf** sichert der Server (`already_ordered`, `leitplanken.md` S4). Ein eigener Satz im
  Prompt kommt nur dazu, wenn die Simulation zeigt, dass die KI zwei Bestellungen vermischt (V19, G12).
- **Jeder Gesprächsknoten hat den Ausgang „Gast will nicht mehr"** (L2). Ausnahmen: KI-Ansage und Server-Hinweis haben
  nur eine Always- oder Skip-Kante; der Abbruch wird im Zielknoten gefangen.

---

## 3. Beispielgespräch (quer durch den Ablauf)

> Vor dem Klingeln hat der Server bestätigt: KI an, geöffnet, Variablen gesetzt (Knoten **Vor dem Abheben**).
> Wortlaute aus `texte.md` (Stand Studio, Aufnahme wie Vorlage Version 6; noch offen: T2, T3).
> Reihenfolge der Aufnahme: Gerichte → „Darf es sonst noch etwas sein?" → Bestellart nur, wenn offen → Name →
> Zusammenfassung. Was der Gast früher sagt, wird ohne Nachfrage übernommen.

1. **KI** *(KI-Ansage, S1)*: „KI-Assistent von Pizzeria Testa. Was darf es sein?"
2. **Gast**: „Ja, hallo." — **KI**: „Was möchten Sie bestellen?" *(noch kein Gericht genannt: nur diese Frage)*
3. **Gast**: „Eine Pizza Funghi, bitte." *(Bestellung aufnehmen: `check_menu_item` mit `query`, ohne Größe und ohne
   Bestellart)*
4. **KI**: „Pizza Funghi, welche Größe?" *(Satz `say` des Servers, `size_unknown`, wörtlich; E17, S22)*
5. **Gast**: „Ja, dann nehm ich die große Pizza." *(die KI ruft `check_menu_item` erneut mit der `item_id` und als
   `size` nur „die große", ohne das Gericht; der Server ordnet die Größe zu)*
6. **KI**: „Pizza Funghi, groß, notiert. Darf es sonst noch etwas sein?" *(Satz des Servers wörtlich, danach die Frage
   aus dem Prompt. Kein Betrag: Der Aufruf trug keine Bestellart, darum nennt der Server den Preis erst in der
   Zusammenfassung. Mit Bestellart hieße es „Pizza Funghi, groß, kostet [Betrag].")*
7. **Gast**: „Nein, das ist alles." — **KI**: „Möchten Sie abholen, oder sollen wir liefern?" *(nur, weil die
   Bestellart noch offen ist)*
8. **Gast**: „Liefern, in die Teststraße 5." — **KI**: „Auf welchen Namen darf ich die Bestellung aufnehmen?" —
   **Gast**: „Testkund." *(→ Bestellart erfassen → Lieferung: Nummer übermittelt, F3 findet keinen Eintrag; der Server
   prüft die Adresse mit F2, die KI sagt seinen Satz wörtlich → Angebot rechnen, Wartesatz „Einen Moment, ich prüfe
   das kurz.")*
9. **KI** *(Zusammenfassung, S2)*: „Ich fasse zusammen: Eine große Pizza Funghi zur Lieferung in die Teststraße fünf.
   Zusammen [Betrag in Worten] mit Liefergebühr. Wir sind in etwa [Minuten] bei Ihnen. Bezahlt wird bar beim Fahrer.
   Soll ich das so bestellen?" *(erster Betrag im Gespräch)*
10. **Gast**: „Ja, bitte." *(ausdrückliches Ja → Merken-Prüfung: Lieferung, Nummer übermittelt, kein Eintrag)*
11. **KI** *(Merken?, S6)*: „Eine Frage noch: Sollen wir uns Ihren Namen und Ihre Adresse zu Ihrer Telefonnummer
   merken? Dann müssen Sie beim nächsten Mal nicht alles neu sagen. Das können Sie jederzeit beim Restaurant
   widerrufen." — **Gast**: „Nein danke." *(→ Bestellung anlegen, Wartesatz S8)*
12. **KI** *(Abschluss, S9)*: „Vielen Dank, Ihre Bestellung ist aufgenommen. Wir sind in etwa [Minuten] bei Ihnen. Auf
   Wiederhören!"

> Nennt der Gast die Bestellart gleich mit („Eine Pizza Funghi, groß, zum Abholen"), gibt die KI `order_type` mit, der
> Server nennt den Preis schon beim Gericht („Pizza Funghi, groß, kostet [Betrag].") und die Bestellart-Frage entfällt.

> Abzweig zur Übergabe (E6): Sagt der Gast an irgendeiner Stelle „Ich möchte bitte einen Menschen sprechen", oder
> sagt er Ja auf „Soll ich Sie mit dem Restaurant verbinden?" (etwa nach „Spuren kann ich leider nicht
> ausschließen"), springt der **globale Knoten** an: Der Server legt **zuerst** den **Rückruf-Zettel** an (E14),
> währenddessen sagt die KI „Einen Moment bitte." Hat der Zettel eine Rückrufnummer, sagt sie: „Ich verbinde Sie jetzt
> mit dem Restaurant. Falls gerade niemand abnimmt, ruft man Sie zurück." Ohne Rückrufnummer oder ohne Zettel (Server
> weg, E22): „… Falls gerade niemand abnimmt, rufen Sie bitte später noch einmal an." Dann stellt sie **kalt** an die
> zweite Nummer durch und ist weg (E6 geändert). Beim Restaurant klingelt es; der Mitarbeiter sieht den Zettel auf dem
> Tablet. Nimmt niemand ab, bleibt der Zettel offen. Nur wenn das Durchstellen gar nicht startet, sagt die KI noch:
> „Das Durchstellen hat leider nicht geklappt. …" (S14 bzw. S15).

---

## 4. Server-Funktionen (nur Namen + ein Satz; Details in `funktionen.md`)

| Name (Arbeitsname) | Ein Satz | Entspricht in FA-01 |
|---|---|---|
| **Anruf prüfen** (Inbound-Webhook) | Vor dem Abheben: gesperrte Nummer (E26), KI an/aus, Öffnungszeit, Tablet, Flut-Bremse; setzt Öffnung bis, Bestellarten jetzt, Zahlungssatz, „Nummer übermittelt ja/nein" und die zweite Nummer fürs Durchstellen (E6, V1); kann ablehnen. Die gemerkte Adresse kommt erst nach „liefern" über eine eigene Prüfung (E21, F3). | Vorbedingung; E4/E5/E6 |
| **Artikel prüfen** | Prüft Artikel/Variante/Verfügbarkeit und meldet die Pflicht-Wahlen; löst Kombi und Wunschpizza auf; Allergene nur als Satz („keine Angabe" bis Q17). | `check_menu_item` (+ Kombi E13, Wunschpizza E18) |
| **Lieferort prüfen** | Löst bekannten Ort oder Adresse auf, bestimmt Liefergebiet und Zone — kein Raten. | `resolve_delivery_place` / `validate_address` |
| **Stammgast** | Gibt nur einen Satz und eine Kennung der gemerkten Adresse zurück, nie den Namen; vorgelesen wird die Straße ohne Hausnummer (E25), je Restaurant einstellbar. | `get_customer_by_phone`, E21 |
| **Angebot rechnen** | Rechnet Summe, Gebühr, Mindestwert und Pflicht-Wahlen, rechnet das Datum einer Vorbestellung, meldet einmal eine günstigere Kombi, vergibt die Angebots-Nummer (Vorschau vor dem Ja). | Schritte 3b/7/9; E7/E17/E18/E23/E24 |
| **Bestellung anlegen** | Legt nach dem Ja über `createOrder` an, idempotent, nur mit gültiger Angebots-Nummer; nimmt die Antwort auf „Merken?" mit. | `create_order`, Schritte 12/13 |
| **Rückruf-Zettel anlegen** | Legt einen sichtbaren Rückruf-Zettel mit dem bisher Aufgenommenen und dem Grund an, idempotent; meldet, ob es eine Rückrufnummer gibt. | `escalate_to_human`, FA-03/E14 |

Was die KI **nicht** aufrufen kann, kann sie nicht zusagen: keine Funktion für Rabatt, Storno, Preisänderung
oder Ausnahme (L4, FA-01 „Darf nicht").

---

## 5. Designfragen an Sirat (höchstens drei)

**F1 — Übergabe an einen Menschen — ENTSCHIEDEN (E6, 2026-12-02, am selben Tag geändert).** Die KI legt zuerst
den Zettel an, sagt dann, was passiert, wenn niemand abnimmt (S29 mit Rückrufnummer, S30 ohne), und **stellt kalt
per SIP REFER an eine zweite Nummer** durch (`call-transfer-node.md` §5). Danach ist sie nicht mehr im Anruf; während
es klingelt, laufen keine KI-Minuten (`doku/accounts/billing-exceptions.md`). Nimmt niemand ab, bleibt der Zettel
offen. Die zweite Nummer kommt vom Server, **nie** die an uns umgeleitete Hauptnummer. Früher warm mit 20 s und
Flüstersatz, verworfen. Offen: die zweite Nummer je Restaurant (kommt beim Einrichten), SIP REFER im Twilio-Trunk
freischalten (`doku/deploy/twilio.md` §Common issues; `doku/deploy/custom-telephony.md` FAQ, Digest-Anmeldung).

**F2 — E20 und E22 — ENTSCHIEDEN (Sirat 2026-12-02).** Antwortet unser Server vor dem Abheben nicht, nimmt
nach drei Fehlversuchen der an der Nummer hinterlegte Agent ab (`doku/features/inbound-call-webhook.md`, FAQ).
Dort hängt deshalb fest ein **Notfall-Agent je Restaurant**, nie der Bestell-Agent (er liefe sonst auch nachts).
Der Notfall-Agent sagt den KI-Satz mit dem Hinweis „Falls gerade niemand abnimmt, rufen Sie bitte später noch einmal
an" und **stellt kalt per SIP REFER an die zweite Nummer durch** (S16). Fällt der Server erst mitten im Gespräch aus,
wird ebenfalls durchgestellt, auch ohne Zettel (Knoten „Durchstellen ohne Rückruf"). Das Restaurant ordnet der Server über die Agent-ID zu (Weg 1);
Einzelheiten in `funktionen.md` §2. Spannung zu E5 (nachts nicht rangehen) bleibt nur im Störfall.

**F3 — E21 — ENTSCHIEDEN (Sirat 2026-12-02).** Die gemerkte Adresse wird **erst angeboten, wenn der Gast
„liefern" sagt**, nur die Adresse, nie den Namen (AP-194). Sie kommt nicht mit der Anfrage vor dem Abheben,
sondern über die Prüfung „Stammgast" in der Aufnahme (`funktionen.md` F3). Offen bleibt die Anwaltsfrage aus
AP-193 (gefälschte Anrufernummer).

---

## 6. Was ich in der Doku nicht belegen konnte

- **Sprachwechsel mitten im Anruf (Deutsch → Englisch, FA-01 2b/T32).** Der Ablauf selbst ist
  sprachunabhängig (die Prompts steuern die Sprache); dass ein Cascading-Agent **automatisch während des
  Anrufs** von Deutsch auf Englisch umschaltet, habe ich in den gelesenen Doku-Seiten **nicht bestätigt**
  gefunden. *Prüfweg:* Seite zu Sprach-/Transkriptions-Einstellungen gezielt nachlesen (`doku/build/`), sonst
  Web-Call (Phase 8) bzw. Retell-Support. Bis dahin offen, ob EN ein eigener Agent/eine eigene Einstellung
  braucht — eine Frage für Phase 7 (Stimme/Einstellungen), nicht für die Ablauf-Skizze.
- **Idempotenz in der Simulation:** Die Anruf-ID ist dort immer `playground` (L7, belegt), also brauchen
  „Anlegen" und „Rückruf-Zettel" im Test eine eigene Kennung — das ist eine Testsache (Phase 6), keine
  Ablauf-Frage.
- **Durchstellen lässt sich in der Simulation nicht prüfen.** `call-transfer-node.md` (WARNING) sagt
  ausdrücklich: der Knoten wirkt **nur am Telefon, nicht im Web-Call**. *Folge für die Tests:* In der
  Simulation prüfen wir nur bis zum Betreten des Durchstell-Knotens — dass **vorher der Zettel angelegt**
  wurde und die KI S11 und S29 bzw. S30 sagt; das echte Durchstellen braucht einen echten Telefon-Test (Phase 8).
- **Kalt per SIP REFER (E6 geändert), was belegt ist:** Kalt-Modus `sip_refer` statt Vorgabe `sip_invite`
  (`create-conversation-flow.md` `TransferOptionColdTransfer`); Satz vor dem Durchstellen (`call-transfer-node.md`
  §Rest of Node settings); Retell-Minuten enden mit der Übergabe, danach rechnet nur der Telefonanbieter
  (`doku/accounts/billing-exceptions.md`, `doku/build/single-multi-prompt/transfer-call.md` FAQ); der Twilio-Trunk
  muss REFER und das Weiterleiten ins Telefonnetz erlauben (`doku/deploy/twilio.md` §Common issues), Digest-Anmeldung
  mit den Trunk-Zugangsdaten (`doku/deploy/custom-telephony.md` FAQ); eigene SIP-Kopfzeilen lässt Twilio bei REFER
  fallen (`twilio.md`), wir nutzen keine. Bei SIP INVITE bliebe Retell in der Leitung, und Agenten-Gebühren liefen
  während Halten und Übergabe (`call-transfer-node.md` Hinweis „Billing after a transfer").
- **Nicht belegt bei SIP REFER** (Prüfpunkte Phase 8):
  - was als „gescheitert" zählt und die Fehlschlag-Kante auslöst. Belegt ist nur, dass es die Kante gibt und dass
    sie nach dem Versuch geprüft wird (`TransferFailedEdge`);
  - ob `transfer_ring_duration_ms` bei REFER wirkt. Die Doku sagt nur „works for cold transfer"
    (`call-transfer-node.md` §3); bei REFER baut Twilio den neuen Anruf auf;
  - welche Nummer das Restaurant sieht. Bei REFER hängt das vom Anbieter ab (`call-transfer-node.md` §4);
  - ob eine Mailbox der zweiten Nummer anspringt und was der Gast hört, wenn niemand abnimmt.

Nicht mehr offen: E6 (kalt durchstellen), E25 (Vorlese-Stufe b), E20/E22 (Server weg → trotzdem durchstellen) und E21 (gemerkte Adresse erst
nach „liefern") sind entschieden und in A eingezeichnet; E23 (Kombi-Hinweis) und E24 (Vorbestellung) laufen über
„Angebot rechnen" und ändern die Grobstruktur nicht (`funktionen.md` F4). E2/E3/E9/E11/E12 berühren die Grobstruktur
dieser Skizze nicht und gehören in Phase 3/7.
