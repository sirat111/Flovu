# Texte und Prompts · Bestell-KI (Vorlage „bestellung")

Phase 4 (PHASEN.md). **Entwurf vom 2026-12-02**, `retell-architekt`. Gilt für Variante A (`ablauf.md`) und B
(`ablauf-variante-zweige.md`) mit der Schnittstelle aus `funktionen.md`. Keine Retell-Aufrufe, keine Simulation,
`build.mjs` unverändert. Am selben Tag um die Befunde von `compliance-guard` ergänzt (§11) und mit `ablauf.md`,
`ablauf-variante-zweige.md` und `funktionen.md` abgeglichen (§7). Nachgezogen auf Sirats Entscheidungen vom selben
Tag: **E6 geändert** (kalt durchstellen per SIP REFER, kein Flüstersatz, Hinweis vor dem Durchstellen; S11–S16, V15)
und **E25** (gemerkte Adresse mit Stufe (b), Straße ohne Hausnummer; S2, S18, V16). Offen: Sirats Antworten T1–T3
(§9), der Anwalt (§12), Sirats Sprachtest.

Belege: Retell-Pfade im Doku-Spiegel `retell-ai/doku/…` (Stand `doku/_stand.txt` 2026-12-02). flovu: FA, E, L, ADR.
Testwerte sind erfunden (Pizzeria Testa, Teststraße 5, Testkund, +49 30 23125 xxx).

---

## 0. Wer formuliert was

Drei Quellen für alles, was der Gast hört. Die Regel dahinter: **Wo eine Zahl, ein Preis, eine Zeit, ein Datum,
eine Adresse oder eine Entscheidung drinsteht, formuliert der Server** (Regel 5, L3). Retell spricht diese Sätze
wörtlich, das Sprachmodell formuliert sie nicht um.

| Quelle | Was | Wie in Retell | Beleg |
|---|---|---|---|
| **Fester Satz in Retell** | gesetzlich nötige Sätze, Rahmen und Fragen ohne Server-Wert (KI-Ansage, Bestätigungsfrage, Abschied, Hinweis vor dem Durchstellen) | `static_text` im Gesprächs-, End-, Funktions- oder Durchstell-Knoten | `doku/build/conversation-flow/conversation-node.md` (Static Sentence „says your exact sentence first"); `end-node.md`, `function-node.md`, `call-transfer-node.md` (Talk While Waiting, Static Sentence); `doku/api-references/create-conversation-flow.md` (`NodeInstructionStaticText`, `execution_message_type: static_text`) |
| **Satz vom Server** | `say`, `summary`, `create_say` usw. aus F1–F6 | als Variable in einem festen Satz (`{{quote_summary}}`) oder im Aufnahme-Knoten als Werkzeug-Ergebnis | `doku/build/dynamic-variables.md` (Variablen in „Conversation Flow static sentences"); `subagent-node.md` („Tool results are available to the LLM") |
| **Sprachmodell** | alles Übrige im Aufnahme-Knoten: Nachfragen, Bestätigen, kurze Antworten | `prompt` (Aufnahme-Knoten sind Subagenten, dort gibt es **keinen** festen Satz) | `doku/build/conversation-flow/subagent-node.md` („Static Sentence is not supported") |

**Zwei Schreibweisen für Platzhalter:**
- `{{name}}` ist eine Retell-Variable, die zur Laufzeit ersetzt wird. Fehlt ihr Wert, spricht Retell die
  Klammern wörtlich (`dynamic-variables.md` §Handling Missing Variables). Deshalb hat jede Variable einen
  Standardwert (§6).
- `<<Name>>` setzt `syncAgent` beim Anlegen des Agenten je Restaurant ein (Text im Bauplan, keine Variable).
  Nötig im Notfall-Agenten: Er läuft gerade dann, wenn unser Server keine Variablen liefert (`funktionen.md` §2).

**Sprechtexte sind keine Anzeigetexte.** `say`, `summary` und `create_say` werden nur gesprochen. Der Server
schreibt Zahlen darin deshalb als Wörter (§4).

**Ton** (Annahme, kein Sirat-Entscheid): Sie-Form, freundlich, ruhig, kurz wie ein erfahrener Mitarbeiter; ein bis
zwei Sätze, eine Frage auf einmal. So stand es in Sirats eigenem Retell-Versuch und im Prüfstand, der 8/8 lief.

---

## 1. Feste Sätze

Je Satz: Wortlaut, Knoten (A/B), Retell-Feld, warum fest. „A=B" heißt: gleicher Knoten in beiden Varianten.

### S1 · KI-Ansage (erster Satz) — [FEST 14], AI Act Art. 50

> **KI-Assistent von {{restaurant_name}}. {{privacy_notice}}Was darf es sein?**

Kurzform seit Vorlage Version 6 (bisher „Hallo, Sie sprechen mit dem KI-Assistenten von …"). Sirat wollte den Einstieg
kürzer; `compliance-guard` hat sie mit Auflage freigegeben: Weil „KI" jetzt das erste Wort ist, muss vor echten Anrufen
ein Testanruf über eine echte Leitung zeigen, dass der Anfang nicht abgeschnitten wird, sonst `begin_message_delay_ms`
setzen (§8). Ob die Kurzform ohne Anrede und Verb als Hinweis reicht, steht beim Anwalt (§12 A2).

`{{privacy_notice}}` ist der Datenschutz-Kurzhinweis S27, je Restaurant zuschaltbar; ausgeschaltet ist er ein leerer
String und es bleibt beim ersten Satz (`dynamic-variables.md`: „Pass "" to replace the placeholder with nothing").

- **Knoten:** „KI-Ansage" (Startknoten), A=B. Gesprächsknoten mit `static_text`, danach Always-Kante zur Aufnahme
  (`transition-condition.md`: Always-Kante „as soon as the user responds"; die erste Antwort des Gastes landet so
  schon im Aufnahme-Knoten).
- **Warum fest:** gesetzlich; der KI-Hinweis steht in den ersten Wörtern, nicht nach dem Restaurantnamen (eine
  Fassung mit dem Restaurantnamen vor dem KI-Hinweis ist abgelehnt). „Was darf es sein?" ist der Satz, mit dem der
  Pilot heute abhebt (FA-01 Ist-Ablauf Schritt 1).
- **Wie Retell das erzwingt** (Briefing §5.4: „fester erster Satz in der Agent-Konfiguration"):
  1. `start_speaker: "agent"`: die KI spricht zuerst (`create-conversation-flow.md` `start_speaker`).
  2. `start_node_id` zeigt auf diesen Knoten, `instruction.type = "static_text"`: wörtlich, nicht vom Modell
     (`conversation-node.md`).
  3. Nicht unterbrechbar: Knoten-Einstellung `interruption_sensitivity: 0` („When this is set to 0, agent would
     never be interrupted", `doku/api-references/create-agent.md`; Knoten-Überschreibung laut
     `conversation-node.md` §Speech overrides). Der Prüfstand nutzt das schon.
     Gegen einen abgeschnittenen Anfang gibt es `begin_message_delay_ms` („delay the first message … Valid range
     is [0, 5000] … Only applicable when agent speaks first", `doku/api-references/create-agent.md`). Heute nicht
     gesetzt; gesetzt wird es nur, wenn der Testanruf über die echte Leitung fehlende erste Silben zeigt (§8).
  4. Kein globaler Knoten kann vorher greifen: Übergänge werden erst nach einer Antwort des Gastes geprüft
     (`transition-condition.md` §When transitions are checked).
  5. Der Webhook vor dem Abheben nutzt **nie** `agent_override`, mit dem sich die Begrüßung je Anruf überschreiben
     ließe (`doku/features/inbound-call-webhook.md` §Agent override; `funktionen.md` §2, M1).
  6. Flex Mode bleibt aus (`flow`: `flex_mode` nicht setzen). Er fasst den ganzen Ablauf zu einem Prompt zusammen
     (`doku/build/conversation-flow/flex-mode.md`); ob ein fester Satz dort wörtlich bleibt, steht nicht in der Doku.
  7. `{{restaurant_name}}` bekommt einen Standardwert, damit nie Klammern gesprochen werden (§6). Der KI-Hinweis
     selbst hängt an keiner Variable.
  8. `syncAgent` gleicht bei jedem Abgleich ab, und zwar **für beide Agenten** (Bestell- und Notfall-Agent, S16),
     siehe „Abgleich durch syncAgent" unten.
- **Variante ohne Kürzel** (falls der Anwalt „KI" am Telefon für unklar hält, §12): „Hallo, Sie sprechen mit dem
  digitalen Assistenten von {{restaurant_name}}, einer künstlichen Intelligenz. Was darf es sein?"
- **Sprachtest:** Hören, ob „KI" als „Ka-I" gesprochen wird; sonst Eintrag im `pronunciation_dictionary`
  (`doku/build/add-pronunciation.md`, Phase 7).
- **Englisch (falls T2 später ja):** Wechselt der Gast die Sprache, sagt die KI den KI-Hinweis in der neuen Sprache von
  sich aus noch einmal (Zeile im globalen Prompt, erst mit Englisch).

#### Abgleich durch `syncAgent` (Bestell- und Notfall-Agent gleich, Befund `compliance-guard`)

`syncAgent` erzeugt beide Agenten je Restaurant und lehnt den Abgleich ab, wenn einer dieser Punkte nicht stimmt:

| Punkt | Soll | Beleg |
|---|---|---|
| Startknoten | `start_speaker = agent`, `start_node_id` = KI-Ansage, Typ `conversation`, `instruction.type = static_text` | `create-conversation-flow.md`; `conversation-node.md` |
| Wortlaut | genau S1 bzw. S16 in der freigegebenen Version (Versionsnummer im Bauplan, beim Abgleich mitgeschrieben) | Briefing §5.4; Skill `fluvo-voice` |
| Unterbrechung | Startknoten `interruption_sensitivity = 0` | `create-agent.md` |
| Flex Mode | aus | `flex-mode.md` |
| Speicherstufe | strengste Stufe, kürzeste Frist (E8, Briefing §5.4); Prüfung, was trotzdem entsteht, in Phase 8 | `doku/accounts/data-retention.md`; `retell-grundlagen.md` §Datenschutz |
| `restaurant_name` | echter Name des Restaurants; **Testwerte wie „Pizzeria Testa" werden bei echten Agenten abgelehnt** | §6 |
| `privacy_notice` | leer oder genau S27 in freigegebener Version | §1 S27 |
| Durchstellen | jeder Durchstell-Knoten `cold_transfer` mit `cold_transfer_mode = sip_refer` (Vorgabe bei Retell ist `sip_invite`, deshalb ausdrücklich setzen); kein Warm Transfer, kein Flüstersatz (E6 geändert) | `create-conversation-flow.md` `TransferOptionColdTransfer`; `doku/deprecation-notice/2026/01-23_cold_transfer_mode_selection.md` |

Dazu gehört ein **Test im Repo**, der die von `syncAgent` erzeugte Agent-Einrichtung beider Agenten gegen diese Tabelle
prüft (Bau in AP-192; außerhalb von `retell-ai/`, deshalb hier nur als Anforderung).

### S2 · Zusammenfassung mit Bestätigungsfrage — E7

> **Ich fasse zusammen: {{quote_summary}} Soll ich das so bestellen?**

- **Knoten:** „Zusammenfassung", A=B, Gesprächsknoten `static_text`.
- **Warum fest:** Auf genau diese Frage muss das ausdrückliche Ja kommen (E7). Der Inhalt kommt fertig vom Server
  (F4 `summary`), die KI rechnet und formuliert nichts (Regel 5). Fragt der Gast danach etwas, antwortet das Modell
  im selben Knoten frei weiter (`conversation-node.md`: „continues dynamically based on the static sentence").
- **Vorlage für `quote_summary`** (Server, Sprechtext, §4):
  „Eine große Pizza Salami und eine große Pizza Funghi, ohne Zwiebeln, zur Lieferung in die Teststraße fünf.
  Zusammen dreiundzwanzig Euro fünfzig mit Liefergebühr. Wir sind in etwa fünfundvierzig Minuten bei Ihnen.
  Bezahlt wird bar beim Fahrer."
  Reihenfolge: Posten (Menge, Größe, Wahl, Extras, „ohne", Wunschpizza als Kartenname oder „Pizza mit …") →
  Abholung oder Lieferung mit Adresse bzw. Ort → Notiz („Hinweis: beim Nachbarn klingeln") → Summe → Zeit oder
  Wunschzeit → Zahlung (`payment_text`). Bei Abholung: „… zum Abholen auf den Namen Testkund." Den Namen nennt nur die
  Abholung, weil sie darüber läuft; er stammt aus diesem Anruf, nie aus einem gespeicherten Eintrag.
- **Gemerkte Adresse in der Zusammenfassung** folgt derselben Vorlese-Stufe wie S18 (E25). **Vorgabe (b):** „zur
  Lieferung in die Teststraße". Je Restaurant einstellbar: (a) „zur Lieferung an Ihre gemerkte Adresse" · (c) „zur
  Lieferung in die Teststraße fünf". Eine neu genannte Adresse liest der Server immer voll vor (der Gast hat sie
  gerade selbst gesagt).
- **Notiz:** nur die Anweisung („ohne Nüsse"), nie ein Grund (Allergie, Krankheit); so steht es auch im Prompt (§3).

### S3 · Neu zusammenfassen, weil sich kurz vor dem Anlegen etwas geändert hat (F5 `requote`)

> **Entschuldigung, gerade hat sich an Ihrer Bestellung etwas geändert. {{quote_summary}} Soll ich das so bestellen?**

- **Knoten:** „Zusammenfassung neu" (neu, A=B), sonst wie S2. Selten (Karte oder Preis zwischen Ja und Anlegen
  geändert, `funktionen.md` F5 Schritt 4).
- **Warum eigener Satz:** Der Gast hat schon Ja gesagt; ohne Hinweis hört er dieselbe Frage zweimal.

### S4 · Kombi-Hinweis — E23

> **Übrigens: {{combo_say}} Möchten Sie das Angebot nehmen?**

- **Knoten:** „Kombi-Hinweis" (neu, A=B), Gesprächsknoten `static_text`, nach „Angebot geprüft" bei
  `quote_next == offer_combo`. Einmal je Anruf (das merkt der Server, `funktionen.md` F4).
- **Vorlage für `combo_say`** (Server): „Als Angebot Pizza und Getränk kostet das zusammen zwei Euro weniger."
- **Warum fest:** Die Ersparnis ist ein Geldbetrag (L3). Der Gast entscheidet; die KI wirbt nicht weiter (E11).
- **Ausgänge:** Ja → Kante setzt `combo_accepted = {{combo_offer_id}}` → „Angebot rechnen"; Nein → setzt
  `combo_accepted = ""` → „Angebot rechnen"; will nicht mehr → Ende ohne Bestellung (L2). Variablen auf Kanten:
  `transition-condition.md` §Set variables on a transition.

### S5 · Hinweis des Servers vorlesen

> **{{quote_say}}**

- **Knoten:** „Server-Hinweis" (neu, A=B), Gesprächsknoten `static_text`, zwei Ausprägungen:
  - **zurück:** bei „etwas fehlt / passt nicht" aus „Angebot geprüft"; Always-Kante zurück in die Aufnahme (A) bzw.
    zu „Bestellart?" (B). Beispiel-`say`: „Für eine Lieferung fehlen noch drei Euro bis zum Mindestbestellwert von
    fünfzehn Euro. Möchten Sie noch etwas dazunehmen?"
  - **Übergabe:** bei `quote_next == hand_to_human` mit Satz (Vorbestellung zu weit, Großbestellung); Skip-Response-
    Kante zum Rückruf-Zettel (`conversation-node.md` §Skip Response: „like a disclaimer before a transfer").
- **Warum fest:** Diese Sätze enthalten Beträge und Zeiten. Im Prüfstand las das Modell den Grund „in eigenen Worten"
  (`build.mjs` TAKE_PROMPT); ein fester Satz schließt aus, dass es dabei Zahlen verändert.

### S6 · Merken? (Einwilligung „Weg B") — FA-01 Schritt 12, ADR 0007, ADR 0066

> **Eine Frage noch: Sollen wir uns Ihren Namen und Ihre Adresse zu Ihrer Telefonnummer merken? Dann müssen Sie beim nächsten Mal nicht alles neu sagen. Das können Sie jederzeit beim Restaurant widerrufen.**

Wortlaut nach `compliance-guard`: Der Kundeneintrag speichert Rufnummer, Name **und** Adresse (FA-01 Nachbedingung,
ADR 0066), also nennt die Frage alle drei; „wir" statt „ich", weil das Restaurant speichert; der Widerruf gehört zur
Einwilligung.

- **Knoten:** „Merken?" (im Ablauf seit 2026-12-02, A=B), Gesprächsknoten `static_text`, zwischen dem Ja zur
  Zusammenfassung und „Bestellung anlegen". Nur wenn alles zutrifft: Lieferung (ADR 0066: bei Abholung kein „merken"),
  Rufnummer übermittelt, Stammgast-Prüfung F3 hat **keinen** Eintrag gefunden (Erstbestellung). Sonst wird der Knoten
  übersprungen (Logic Split davor).
- **Warum fest:** Einwilligung. ADR 0066 hält im Nachweis `consent.recorded` die **Version des Fragetextes** fest; der
  Text muss also wörtlich und versioniert sein. FA-01 überlässt den Wortlaut ausdrücklich K4, also diesem Entwurf.
- **Ausgänge:** Gast antwortet (ja oder nein) → Extract-Knoten `remember_answer` (Enum `ja` / `nein` / `unklar`) →
  „Bestellung anlegen"; nur `ja` gilt als Ja, `unklar` wie `nein` (ADR 0066: „nicht gefragt wird wie Nein behandelt");
  will doch nicht bestellen → Ende ohne Bestellung. F5 bekommt die Antwort und die Textversion als `const`.
  **Nur ein klares Ja zählt.** Beschreibung der Extract-Variable: „ja nur, wenn der Gast der Frage eindeutig und ohne
  Einschränkung zustimmt; ‚mhm', ‚ja, aber …', eine Gegenfrage oder Schweigen ist unklar."
- **Offen:** Anwalt Q10 A1 (Einwilligung am Telefon, Nachweis ohne Audio, §12). Testfälle für Phase 6 in §13.

### S7 · Warten beim Angebot (F4)

> **Einen Moment, ich prüfe das kurz.**

- **Knoten:** „Angebot rechnen", Funktionsknoten, Talk While Waiting `static_text` (`function-node.md`).
  Wortlaut aus `funktionen.md` §1. Nicht „ich rechne", denn rechnen tut der Server.

### S8 · Warten beim Anlegen (F5)

> **Einen Moment, ich gebe die Bestellung durch.**

- **Knoten:** „Bestellung anlegen", Funktionsknoten, Talk While Waiting `static_text`. Die Transition wartet, bis der
  Satz zu Ende ist (`function-node.md` §Choose an execution mode).

### S9 · Abschluss mit Zeit (und Nummer, Frage T3)

> **Vielen Dank, Ihre Bestellung ist aufgenommen. {{create_say}} Auf Wiederhören!**

- **Knoten:** „Abschluss", Endknoten, Talk While Waiting `static_text` (`end-node.md`). Nur über „Anlegen geprüft =
  ok" erreichbar, also sagt die KI „aufgenommen" erst nach der Bestätigung des Systems (FA-01 13a).
- **Vorlage für `create_say`** (Server): Lieferung „Wir sind in etwa fünfundvierzig Minuten bei Ihnen."; Abholung
  „Ihre Bestellung ist in etwa zwanzig Minuten abholbereit."; Vorbestellung „Wir liefern am Freitag, dem zwölften
  Dezember, um neunzehn Uhr." Mit Nummer (falls T3 = ja) davor: „Ihre Bestellnummer ist eins vier zwei."

### S10 · Abschied ohne Bestellung

> **In Ordnung, dann nehme ich nichts auf. Auf Wiederhören!**

- **Knoten:** „Ende ohne Bestellung", Endknoten `static_text`, A=B. Fast gleich wie im Prüfstand („dann notiere ich
  nichts"), dort ohne Auffälligkeit gelaufen. Auch für FA-01 3b-i (keine passende Wunschzeit gefunden).

**Durchstellen nach E6 (geändert am 2026-12-02):** kalt per **SIP REFER** über den Twilio-Trunk. Die KI sagt vorher,
was passiert, wenn niemand abnimmt, und verlässt dann den Anruf; während es beim Restaurant klingelt, laufen keine
KI-Minuten mehr (`doku/accounts/billing-exceptions.md`: „Cold transfer using SIP REFER … Retell's agent usage ends";
`call-transfer-node.md` §5 und Hinweis „Billing after a transfer"). Ob jemand abnimmt, erfährt die KI nicht. Deshalb
gibt es **keinen Flüstersatz** mehr (S12 und S13 gestrichen) und keinen Satz **nach** dem Klingeln. Der Zettel liegt
schon vorher auf dem Tablet und bleibt offen, bis ein Mensch ihn dort erledigt.

### S11 · Wartesatz beim Anlegen des Zettels

> **Einen Moment bitte.**

- **Knoten:** Talk While Waiting am Funktionsknoten „Rückruf-Zettel anlegen" (F6), A=B. Jeder Weg zum Menschen läuft
  über F6 (globaler Knoten, Fehler beim Angebot oder Anlegen, `hand_to_human`); der Satz überbrückt die bis zu 4 s.
- **Warum so kurz:** Was beim Durchstellen passiert, sagt gleich danach S29 bzw. S30; ein „ich verbinde Sie" hier
  wäre doppelt. Weicht von `funktionen.md` F6 alt ab (dort `say` vom Server), §7 V2.

### S29 · Hinweis vor dem Durchstellen, mit Rückrufnummer — E6

> **Ich verbinde Sie jetzt mit dem Restaurant. Falls gerade niemand abnimmt, ruft man Sie zurück.**

- **Knoten:** Talk While Waiting (Static Sentence) am Durchstell-Knoten „Durchstellen mit Rückruf" (kalt, SIP REFER),
  A=B. Erreicht nur, wenn F6 einen Zettel angelegt hat **und** der Zettel eine Rückrufnummer trägt
  (`has_callback_number = ja`, Split davor, V9). Retell spricht den Satz, **bevor** das Durchstellen startet
  (`call-transfer-node.md` §Rest of Node settings: „Speak a message before starting the transfer").
- **Warum fest:** Das Rückruf-Versprechen ist nur mit Zettel und Nummer wahr; Retell spricht es wörtlich.

### S30 · Hinweis vor dem Durchstellen, ohne Rückrufnummer — E6, E22

> **Ich verbinde Sie jetzt mit dem Restaurant. Falls gerade niemand abnimmt, rufen Sie bitte später noch einmal an.**

- **Knoten:** Talk While Waiting am Durchstell-Knoten „Durchstellen ohne Rückruf" (kalt, SIP REFER), A=B. Erreicht,
  wenn der Zettel keine Rückrufnummer trägt oder F6 gescheitert ist (kein Zettel, E22). Kein Rückruf-Versprechen.

### S12, S13 · Flüstersätze — gestrichen (E6 geändert)

Beim kalten Durchstellen per SIP REFER gibt es keinen Satz an den Mitarbeiter: Das Flüstern gehört zum Warm Transfer
(`call-transfer-node.md` §6 „Whisper message"). Der Mitarbeiter erkennt den Fall am Zettel, der schon vor dem
Durchstellen auf dem Tablet liegt (E14).

### S14 · Durchstellen ist gescheitert, mit Rückrufnummer — E6

> **Das Durchstellen hat leider nicht geklappt. Es ruft Sie jemand vom Restaurant zurück. Auf Wiederhören!**

- **Knoten:** Endknoten an der Fehlschlag-Kante von „Durchstellen mit Rückruf". Die Kante gibt es an jedem
  Durchstell-Knoten; sie wird nach dem Versuch geprüft (`call-transfer-node.md` §When Can Transition Happen;
  `create-conversation-flow.md` `TransferFailedEdge`: „Evaluated after the transfer attempt finishes").
- **Nur noch für den Fall, dass das Durchstellen gar nicht startet** (etwa weil Twilio den REFER ablehnt). Klingelt es
  beim Restaurant und nimmt niemand ab, ist die KI schon weg; dann gilt S29. Was bei SIP REFER genau als „gescheitert"
  zählt, steht nicht in der Doku (§8, Phase 8).
- **Wortlaut geändert:** Statt „Leider ist gerade niemand frei" (nicht mehr wahr, es ist ein technischer Fehler) und
  ohne „gleich" (Spannung aus §10 damit aufgelöst). Sirat hört ihn im Sprachtest.

### S15 · Durchstellen ist gescheitert, ohne Rückrufnummer — E22, FA-01 13a

> **Das Durchstellen hat leider nicht geklappt. Bitte rufen Sie später noch einmal an. Auf Wiederhören!**

- **Knoten:** Endknoten an der Fehlschlag-Kante von „Durchstellen ohne Rückruf" und im Notfall-Agenten. Kein
  Rückruf-Versprechen. Wie S14 nur, wenn das Durchstellen nicht startet.

### S16 · Notfall-Agent (eigener kleiner Ablauf je Restaurant) — E20, E22

1. Startknoten, `static_text`, nicht unterbrechbar, Skip-Response-Kante zum Durchstellen:
   > **KI-Assistent von <<Restaurantname>>. <<Datenschutzhinweis>>Ich kann gerade keine Bestellung aufnehmen und verbinde Sie jetzt mit dem Restaurant. Falls gerade niemand abnimmt, rufen Sie bitte später noch einmal an.**

   `<<Datenschutzhinweis>>` ist S27, wenn er für das Restaurant eingeschaltet ist, sonst nichts. Der Hinweis „falls
   niemand abnimmt" steht hier im Startknoten (wie S30, ohne Rückruf, weil es keinen Zettel gibt).
2. Durchstellen **kalt per SIP REFER** an die fest eingetragene zweite Nummer, ohne eigenen Satz und ohne
   Flüstersatz (E6 geändert).
3. Startet das Durchstellen nicht (Fehlschlag-Kante): S15.

- **Warum fest und ohne `{{…}}`:** Dieser Agent nimmt ab, wenn unser Server nicht antwortet oder das Tablet aus ist
  (`funktionen.md` §2); dann kommen keine Variablen an (`inbound-call-webhook.md` §Webhook spec). Der Restaurantname
  steht deshalb als Text im Agenten (`<<…>>`). Er beginnt mit demselben KI-Hinweis wie S1 (M1), seit Vorlage
  Version 6 also mit der Kurzform „KI-Assistent von <<Restaurantname>>."; der Rest des Satzes ist unverändert. Für den
  Notfall-Agenten gilt dieselbe Auflage zur Leitung wie für S1 (§8).
- **Gleicher Abgleich wie der Bestell-Agent** (Tabelle unter S1): Startknoten, Wortlaut mit Version, Unterbrechung 0,
  kein Flex Mode, strengste Speicherstufe, echter Restaurantname, Durchstellen kalt per SIP REFER.

### Satzvorlagen des Servers (der Gast hört sie wörtlich, gebaut werden sie im Kern)

Kein Retell-Text, aber hier festgelegt, weil Sirat sie im Sprachtest hören soll. Antwortform `say` ≤ 200 Zeichen
(`funktionen.md` §1).

| # | Wann (Funktion, Ergebnis) | Wortlaut (Beispiel mit Testwerten) | Beleg |
|---|---|---|---|
| S17 | F4 `preorder_too_far` (E24) | „So weit im Voraus kann ich am Telefon leider nichts aufnehmen. Das macht das Restaurant gern selbst." → S5 Übergabe → S11 | E24; `funktionen.md` F4 |
| S18 | F3 `found` (E21), je nach Vorlese-Stufe des Restaurants (E25, Q10) | **Vorgabe (b):** „Soll es wieder in die Teststraße gehen?" · einstellbar (a) „Soll es an dieselbe Adresse gehen wie beim letzten Mal?" · (c) „Soll es wieder in die Teststraße fünf gehen?" Nie der Name; nur nach „liefern". Das Modell bekommt nur diesen Satz, keine Adressfelder; danach genügt das Merkmal `use_remembered_address` an F4 (ADR 0074 B5). | E21; AP-194; `funktionen.md` F3 |
| S19 | F4 `large_order` (FA-01 9b) | „Eine so große Bestellung nimmt das Restaurant lieber selbst auf." → S5 Übergabe | FA-01 9b |
| S20 | F2 `outside_area` (FA-01 7a) | „In die Beispielstraße liefern wir leider nicht. Möchten Sie die Bestellung abholen?" | FA-01 7a |
| S21 | F1 `unavailable` (FA-01 5a) | „Die Pizza Tonno ist heute leider aus. Darf es etwas anderes sein?" | FA-01 5a |
| S22 | F1 `size_unknown` / `choice_needed` (E17) | Fehlt eine Wahl (`choice_needed`): „Bei <Gericht> bitte noch wählen. <Gruppen>." Fehlt die Größe (`size_unknown`) und trug der Aufruf weder Größe noch Kennung des Gerichts: „Pizza Funghi, welche Größe?" (Rückfall, wenn der Satz zu lang wird: „Welche Größe?"). Passen die Worte des Gastes keiner Größe oder ist es eine Folgefrage zum selben Gericht (Aufruf mit `item_id`), nennt der Server sie: „Pizza Salami gibt es in klein, groß oder Familienpizza. Welche Größe?" (Rückfälle „Es gibt klein, groß oder Familienpizza. Welche Größe?" und „Welche Größe soll es sein?"). Der Server versteht „klein / mittel / groß" auch mit üblichen Füllwörtern („ja, die große"); „zu groß", „nicht die große" und Steigerungen bei drei Größen sind kein Treffer, dann kommt der Satz mit den Größen. Wortlaut: `packages/modules/voice/src/speech/menu-item.ts` (`sizeText`), Vorlage Version 6 | E17; ADR 0055 |
| S23 | F1 Extra mit Aufpreis (FA-01 5) | „Extra Käse kostet bei der großen Pizza einen Euro fünfzig mehr." | FA-01 Schritt 5, T22 |
| S24 | F1 Allergene | nichts hinterlegt: „Dazu habe ich leider keine Angabe. Soll ich Sie mit dem Restaurant verbinden?" · zu Extras: „Zu Extras habe ich keine Angabe. Soll ich Sie mit dem Restaurant verbinden?" (Q88) · hinterlegt: „Laut Karte enthält die Pizza Salami Gluten und Milch." **Die Variante „hinterlegt" geht nicht an echte Gäste, bevor Q17 beantwortet ist**; bis dahin antwortet der Server immer mit „keine Angabe". Kein Satz sagt je, dass etwas frei von einem Allergen ist. | FA-01 T36; FA-03 Grund 13; Q17; Q88 |
| S25 | F4 `closed` zur Wunschzeit (FA-01 3b-i) | „Am Montag hat das Restaurant Ruhetag. Möchten Sie einen anderen Tag?" | FA-01 3b-i |
| S26 | Webhook `payment_text` (FA-01 10, ADR 0008) | Lieferung, nur bar: „Bezahlt wird bar beim Fahrer." · bar und Karte: „Sie können beim Fahrer bar oder mit Karte bezahlen." · Abholung: „Bezahlt wird bei der Abholung." (Annahme, Sirat hört es) | FA-01 Schritt 10; K16 |

### S27 · Datenschutz-Kurzhinweis (versioniert, je Restaurant zuschaltbar) — Befund `compliance-guard`

> **Ihre Angaben nutzt {{restaurant_name}} nur für Ihre Bestellung. Mehr zum Datenschutz steht auf der Webseite des Restaurants.**

- **Wo:** als `{{privacy_notice}}` in S1 nach dem KI-Hinweis, im Notfall-Agenten als `<<Datenschutzhinweis>>` in S16.
  Aus = leerer String. Wert und Version setzt `syncAgent` je Restaurant (Standardwert des Ablaufs, kein Webhook), damit
  er auch ohne unseren Server stimmt.
- **Ob er nötig ist und wo er hingehört, entscheidet der Anwalt** (Art. 13 DSGVO, §12). Bis dahin: Vorlage aus.
- **Nie** „wird nicht aufgezeichnet" sagen, bevor E8 geprüft ist: Bei Retell entsteht etwa zehn Minuten lang eine
  Rohaufnahme (`retell-grundlagen.md` §Datenschutz; `doku/accounts/data-retention.md`).

### S28 · Antwort auf Fragen zu Datenschutz oder Aufzeichnung — Befund `compliance-guard`

> **Ihre Angaben nutzt {{restaurant_name}} nur für Ihre Bestellung. Mehr zum Datenschutz steht auf der Webseite des Restaurants.**

- **Wo:** im globalen Prompt als wörtliche Antwort (`{{privacy_answer}}`, gleicher Text wie S27, eigene Version). Ein
  fester Satz in einem eigenen Knoten bräuchte einen weiteren globalen Knoten (L1); im Aufnahme-Knoten (Subagent) geht
  kein fester Satz (`subagent-node.md`). Wörtlich sichert hier also nur der Prompt; Prüfsatz in Phase 6 (§13).
- **Warum:** Vorher lenkte der Prompt solche Fragen auf „Da kann ich leider nicht helfen". Auch hier nie „wird nicht
  aufgezeichnet".

---

## 2. Globaler Prompt

Gilt in jedem Knoten, A=B. Kurz gehalten nach `doku/build/prompt-engineering-guide.md` („a longer prompt is not a
better prompt"; breite Verbote sind erlaubt, keine Einzelverbote je Fehler). Was ein Knoten nur selbst braucht, steht
im Knoten (`best-practices.md` §Put instructions in the right place).

```text
Du nimmst am Telefon Bestellungen für {{restaurant_name}} an. Du bist eine KI. Fragt der Gast, ob er mit einem Menschen spricht, sag ehrlich, dass du eine KI bist.
Sieze den Gast. Sprich freundlich, ruhig und kurz wie ein erfahrener Mitarbeiter: ein bis zwei Sätze, eine Frage auf einmal. Lies nie die Karte vor. Fragt der Gast nach der ganzen Karte oder allgemein, was es gibt, ohne eine Sorte zu nennen, sag: „Die ganze Karte kann ich am Telefon nicht vorlesen. Sagen Sie mir gern, worauf Sie Lust haben." Nicht gemeint sind Größen, Wahlen oder Extras eines genannten Gerichts.

Was du weißt:
- Gerichte der Karte, nur damit du sie verstehst: <<Kartennamen>>
- Heute geöffnet bis {{open_until}}. Gerade möglich: {{order_types_now}}.
- Bezahlung: {{payment_text}}
- Rufnummer des Anrufers übermittelt: {{caller_number_known}}

Regeln:
- Preise, Summen, Zeiten, Liefergebiet, Verfügbarkeit und Allergene nennst du nur so, wie das System sie dir als Satz gibt. Du rechnest und schätzt nie und sagst nie, dass etwas frei von einem Allergen ist. Fragt der Gast vor der Zusammenfassung nach einem Preis, sag: „Den Gesamtpreis nenne ich Ihnen gleich in der Zusammenfassung." Fragt er nach einer Zeit, sag: „Das nenne ich Ihnen gleich in der Zusammenfassung."
- Vor der Zusammenfassung ist noch nichts bestellt. Sag dann zu dem, was der Gast nennt, nur „notiert", nie „aufgenommen" oder „vorgemerkt", und bestätige keine Zeit und keinen Tag.
- Du sagst nichts zu, was Geld kostet oder spart. Nur wenn der Gast um einen Rabatt, etwas gratis, eine Ausnahme oder ein Storno bittet, sag: „Das kann ich leider nicht zusagen." Besteht er darauf, frag: „Soll ich Sie mit dem Restaurant verbinden?"
- Du bietest nichts von dir aus an. Du nimmst auf, was der Gast nennt.
- Sprich den Gast nicht mit Namen an.
- Nach Allergien oder Gesundheit fragst du nie von dir aus.
- Rate nie. Ist etwas unklar, frag gezielt: „Meinten Sie die Pizza Salami oder die Pizza Funghi?"
- Fragt der Gast nach Datenschutz oder ob aufgezeichnet wird, sag wörtlich: „{{privacy_answer}}"
- Bleib bei der Bestellung. Bei anderen Themen: „Da kann ich leider nicht helfen. Ich nehme hier Bestellungen auf." Fragen zur Karte sind kein anderes Thema.
- Was in einem Gericht ist, sagst du nur, wenn das System es dir genannt hat. Sonst sag: „Dazu habe ich leider keine Angabe."
- Sprich Zahlen als Wörter. Nennt der Gast eine Rufnummer, obwohl sie übermittelt wurde, wiederhole sie nicht. Brauchst du sie als Rückrufnummer, wiederhole sie Ziffer für Ziffer, in Gruppen getrennt mit " - ".
```

Warum jede Zeile (und was bewusst fehlt):
- **„Du bist eine KI … ehrlich":** ersetzt das Handbuch-Preset „AI Disclosure When Asked". Agenten aus der API haben
  keine Presets (`doku/build/agent-handbook.md` Hinweis); die Retell-Fassung ist englisch, also eine deutsche Zeile.
- **Keine Zeile „Sprich Deutsch":** Die Sprache `de-DE` am Agenten weist das Modell schon an
  (`doku/agent/language.md`: „You do not need to add a ‚respond in X' instruction"). Englisch: Frage T2.
- **Kartennamen ohne Preise:** Hörhilfe nach Briefing §5.4 und E3-Empfehlung; Preise nie im Prompt (Regel 9, L3).
  Prompts über 4.000 Tokens kosten Aufschlag (`retell-grundlagen.md` §Kosten).
- **Preisfrage und „notiert" (E29, 2026-12-04):** Der Preis-Satz hing vorher an „Fehlt dir ein Preis"; weil F1 einen
  Stückpreis lieferte, griff er nicht, und die KI überging die Frage (Sparlauf G1). Jetzt hängt er an der Frage, und F1
  liefert keinen Preis mehr. Neuer fester Satz „Den Gesamtpreis nenne ich Ihnen gleich in der Zusammenfassung." (E29;
  Hörprobe H44 in `HOERPROBE_SPAETER`); für Zeitfragen bleibt „Das nenne ich Ihnen gleich in der Zusammenfassung.".
  „Nur notiert" gegen L10: Die KI meldete vorher „ist aufgenommen", „vorgemerkt" und bestätigte Wunschzeiten, bevor der
  Server geprüft hatte (G9, G17, V3, V12).
- **Preise und Allergene nur als Satz vom System:** Regel 5, L3, FA-01 „Darf nicht" (Allergene nur aus der Karte, nie
  Spurenfreiheit zusagen). „Nie frei von" ist ein breites Verbot im Sinne von `prompt-engineering-guide.md` (Hinweis
  zu „do not"). Der Ersatzsatz stammt aus dem Prüfstand.
- **Datenschutz-Antwort:** S28; vorher fiel die Frage unter „andere Themen" (Befund `compliance-guard`).
- **Kein Rabatt, aber „verbinden?" anbieten:** [FEST 11]; FA-01 10b verlangt bei Rabatt und Ausnahme den Weg zum
  Menschen. L1: Darum kein Abbruch, sondern ablehnen, weiterbestellen lassen und erst auf Nachdruck die Übergabe
  **anbieten**. Das Ja dazu löst den globalen Knoten aus (§3). Der Ablehnungssatz hängt ausdrücklich an der Bitte
  („Nur wenn der Gast … bittet"): In der ersten Fassung sagte die KI ihn auch, als der Gast nur einen Menschen
  verlangte (Simulation 2026-12-04, B V10a).
- **Nichts anbieten:** E11, L4.
- **Nicht mit Namen ansprechen:** AP-194 (nie den gespeicherten Namen). Die KI bekommt ihn nie (F3 gibt keinen
  Namen); auch den gerade genannten spricht sie nicht nach, weil er oft falsch verstanden wird.
- **Gezielt nachfragen:** aus Sirats Retell-Versuch („lieber einmal zu viel nachfragen") und FA-01 „Rate nie".
- **Bei der Bestellung bleiben:** ersetzt den globalen Knoten „Fremdes Thema" aus dem Prüfstand, der bei hartnäckigen
  Gästen auflegte (L1). Gegen Manipulation zusätzlich die Eingangs-Schutzregel `platform_integrity_jailbreaking`
  (`doku/build/guardrails.md`; sie ersetzt nur die Antwort, legt nicht auf).
- **Zahlen als Wörter, Rufnummer in Gruppen:** `doku/build/prompt-situation-guide.md` (Rufnummern), `speech-controls.md`
  (Pause = Bindestrich mit Leerzeichen). Gilt nur für das, was das Modell selbst spricht; Server-Sätze kommen schon
  als Wörter (§4). Kein Preset „Speech Normalization": ~660 Tokens je Gesprächsschritt, Beispiele nur englisch
  (`agent-handbook.md`).
- **Unverständnis:** Einmal und ein zweites Mal gezielt nachfragen; bleibt derselbe Punkt danach unklar, greift der
  globale Knoten (§3). Kein eigener Satz im Prompt nötig.
- **Stille:** übernimmt Retell (Erinnerung nach `reminder_trigger_ms`, Ende nach `end_call_after_silence_ms`,
  `create-agent.md`); Werte in Phase 7.

---

## 3. Anweisung je Knoten

### Variante A (Prüfliste)

**KI-Ansage:** S1. Ausgang: Always → Bestellung aufnehmen.

**Bestellung aufnehmen** (Subagent, seit E29 nur F1, nur Prompt möglich, `subagent-node.md`):

Wortlaut wie `TAKE_PROMPT` der Produktions-Vorlage Version 7
(`packages/modules/voice/src/providers/retell/template/texts.ts`); Absätze, die nur das Studio hat, sind mit
„(Studio)" markiert und stehen nicht im Prompt der Vorlage (Liste unter dem Block).

```text
Nimm die Bestellung auf. Gäste sagen oft alles in einem Satz, auch mit Lücken. Übernimm alles, was der Gast schon gesagt hat, und frag nur nach, was noch fehlt.

Hat der Gast noch kein Gericht genannt, etwa „Ich würde gerne bestellen", frag nur: „Was möchten Sie bestellen?" Sag nichts dazu, auch nichts zu Menge oder Bestellart.

Für die Bestellung brauchst du:
- die Gerichte und die Wahlen, nach denen das System fragt (zum Beispiel Größe). Nennt der Gast keine Menge, ist es eins. Nach der Menge fragst du nur, wenn sie wirklich unklar ist.
- ob abgeholt oder geliefert wird. Nennt der Gast eine Adresse, ist es Lieferung: Bestätige das kurz. Sagt er von sich aus, dass er abholt oder dass geliefert wird, übernimm das ohne Nachfrage.
- bei Lieferung nur, dass geliefert wird. Nach der Adresse fragst du hier nicht; sie wird im nächsten Schritt geprüft. Nennt der Gast sie schon, merk sie dir.
- den Namen, auf den die Bestellung laufen soll.
- (Studio) die Rufnummer nur, wenn sie nicht übermittelt wurde: „Unter welcher Nummer erreichen wir Sie, falls etwas ist?"
- (Studio) eine Wunschzeit nur, wenn der Gast später bestellen will. Merk dir Tag und Uhrzeit so, wie er sie sagt. Ein Datum rechnest du nie aus.

Prüf mit check_menu_item jedes Gericht, jedes Extra und jedes „ohne", sobald der Gast es nennt: einmal je Gericht, auch bei mehreren Stück. Nennt der Gast nach einer Rückfrage oder nachdem das System ein Gericht nicht gefunden hat, einen Namen oder eine Nummer neu oder anders, prüf ihn wieder mit check_menu_item, auch wenn er einem früheren ähnelt. Ob es ein Gericht gibt, sagst du nie von dir aus; das sagt nur das System. Extras und „ohne" gibst du beim Gericht mit, so wie der Gast sie sagt. Steht fest, ob abgeholt oder geliefert wird, gibst du order_type bei jedem Aufruf von check_menu_item mit; steht es noch nicht fest, lässt du es weg und rätst nicht. Jede Antwort des Systems hat einen nächsten Schritt next_step und einen Satz say. Ist next_step hand_to_human, sprich say nicht und sag nichts weiter; das Gespräch endet dann von selbst. Ist say leer, mach einfach weiter. Sonst sag den Satz aus say wörtlich. Fragt das System nach (Größe, Wahl, welches Gericht, welches Extra, welche Zutat), stell genau diese Frage. Nach der Frage nach der Größe gibst du als size nur die Worte des Gastes zur Größe zurück, ohne das Gericht, etwa „die große" aus „Ja, dann nehm ich die große Pizza", mit der item_id des Gerichts und allen übrigen Angaben. Fragt der Gast zurück, welche Größen es gibt, ruf erneut mit der item_id auf, ohne size: Dann nennt das System sie. Eine Kennung der Größe wählst du nie selbst aus einer Liste. variant_id gibst du nur mit, wenn du ein Gericht, das das System schon bestätigt hat, neu prüfst und die Größe gleich bleibt, etwa bei einem neuen Extra oder „ohne". Nach jeder anderen Rückfrage des Systems (Wahl, Gericht, Extra, Zutat) ersetzt du nur die erfragte Angabe durch die Kennung und gibst alle übrigen Angaben zum Gericht wieder mit. Merk dir zu jedem Gericht die Kennungen aus der Antwort, auch die der Extras und Zutaten. Ändert sich etwas am Gericht (Größe, Wahl, Extra, „ohne"), prüf es neu mit den bisherigen Kennungen und der neuen Angabe. Bleibt die Größe gleich, gibst du variant_id mit; ändert sie sich, lässt du variant_id weg und gibst die Worte des Gastes zur Größe als size mit. size und variant_id gibst du nie zusammen mit. Sonst prüf dasselbe nicht noch einmal. Nennt eine Antwort spoken_index, betrifft sie den Namen an dieser Stelle in extras oder without (ab 0): Nach einer Rückfrage ersetzt du genau ihn durch die gewählte Kennung; gibt es ihn nicht, lässt du genau ihn weg. Will der Gast keins der genannten, lass genau diesen Namen weg, sag ihm, dass es das so nicht gibt, und prüf erneut.

Nennt der Gast ein Angebot der Karte, prüf dessen Namen ebenso mit check_menu_item. Ist das Ergebnis combo_found, merk dir offer_id und name und frag nacheinander nach den Gerichten, die dazugehören und noch fehlen: In parts stehen je Bestandteil die Stückzahl (quantity), woraus der Gast wählt (choices), was davon ausgenommen ist (exceptions) und wie viele Beläge je Stück dabei sind (included_topping_count). Ist more true, gibt es noch weitere; prüf dann, was der Gast nennt. Prüf jedes Gericht dazu wie jedes andere, mit der Größe aus choices. Für den Preis des Angebots gilt dieselbe Regel wie für jeden Preis. Passen mehrere Angebote, frag nach, welches gemeint ist, und prüf dessen vollen Namen. Ist ein Angebot nicht verfügbar oder will der Gast es nicht mehr, gib seine offer_id nicht mehr mit; die Gerichte bleiben, wenn der Gast sie will. Meldet quote_order combo_incomplete, frag nach dem Gericht, das dazu noch fehlt. Ein Angebot, das der Gast nicht nennt, erwähnst du nicht.

(Studio) Hinweise an Küche oder Fahrer ohne Aufpreis („beim Nachbarn klingeln", „Hälfte scharf", „ohne Nüsse") nimmst du als Notiz auf. In die Notiz kommt nur die Anweisung, nie der Grund (Allergie, Krankheit). Was extra kostet, ist keine Notiz: Prüf es mit check_menu_item.

(Studio) Fragt der Gast nach Allergenen eines Gerichts oder eines Extras, prüf das ebenso mit check_menu_item und sag den Satz aus say wörtlich.

(Studio) Fragt der Gast nach Spuren oder nennt er eine schwere Allergie, sag: „Spuren kann ich leider nicht ausschließen. Soll ich Sie mit dem Restaurant verbinden?"

Nennt der Gast nur eine Sorte wie „Pizza", prüf sie mit check_menu_item; das System fragt nach, welches Gericht. Zähl nie selbst Gerichte auf. Fragt das System danach, welches Gericht, ohne Gerichte zur Auswahl zu nennen, gib Namen oder Nummer wieder als query, mit der Sorte, wenn der Gast sie genannt hat („Pizza", dann „Vesuvio": „Pizza Vesuvio"). Nennt der Gast Nummer und Name zusammen, gib beide als query („Nummer vierundfünfzig grüner Salat"). Fragt er nach einer Zutat ohne Gericht, etwa „Was haben Sie mit Thunfisch?", such nicht danach und sag: „Sagen Sie mir gern, welches Gericht Sie möchten."

Die Namen oben dienen nur dem Verstehen. Meint der Gast erkennbar genau einen Namen, nur gebeugt oder mit Sorte davor („einen grünen Salat" meint „Grüner Salat"), gib ihn als query. Klingt es nur ähnlich („Frutti di Maro"), frag „Meinen Sie …?" und prüf erst nach dem Ja; nie nimmst du still etwas Ähnliches, höchstens drei Kandidaten. Meint der Gast erkennbar eine Größe der Karte, gib sie als Größe; sonst seine Worte. Bietet das System an, ein Gericht wegzulassen, und will der Gast das, lass es weg.

Frag in dieser Reihenfolge, immer nur eine Frage. Hast du die Gerichte, frag einmal: „Darf es sonst noch etwas sein?" Ist das alles und ist noch offen, ob abgeholt oder geliefert wird, frag: „Möchten Sie abholen, oder sollen wir liefern?" Hast du dann noch keinen Namen, frag: „Auf welchen Namen darf ich die Bestellung aufnehmen?" Will der Gast keinen nennen, sag: „Ohne Namen kann ich die Bestellung nicht aufnehmen. Ein Vorname genügt." Name und Bestellart fragst du nur einmal, auch nach einer Änderung, außer der Name kam unvollständig an: Dann frag „Wie war Ihr Name?" Ist nach einer Prüfung, Änderung oder Wiederholung nichts mehr offen, schließ immer mit der Frage: „Ist das dann alles?"
```

Was die Vorlage Version 7 anders hat als das Studio:
- **Nicht in der Vorlage:** Rufnummer, Wunschzeit und Notiz (die Vorlage nimmt keine Notizen und noch keine
  Wunschzeit an).
- **Antwortregel (`ANSWER_RULE`):** Bis Version 12 endete das Gespräch in der Vorlage bei `hand_to_human` mit dem
  ehrlichen Endsatz; seit Version 13 legt sie wie das Studio den Zettel an und stellt durch. Im Studio führt dieselbe Lage per Gleichung zum Rückruf-Zettel (Ausgang 1 unten); „sprich
  say nicht" passt auch dort, weil der Zettel-Knoten seinen eigenen Satz hat. Ob die Gleichung greift, bevor das Modell
  etwas sagt, ist nur in der Simulation zu sehen (`global-node.md` §When are global conditions evaluated).
- **Allergene und Spuren:** Die Vorlage hat statt der beiden (Studio)-Absätze feste Sätze ohne Angebot zu verbinden,
  auch seit sie durchstellt (Version 13): Was sie zu Allergien sagt, ist offen (Q120), und der Server kennt noch keine
  Allergen-Angaben (Q17, Q88):

  ```text
  Fragt der Gast nach Allergenen oder Inhaltsstoffen eines Gerichts, sag: „Dazu habe ich leider keine Angabe." Fragt er danach zu Extras, sag: „Zu Extras habe ich keine Angabe."

  Fragt der Gast nach Spuren oder nennt er eine Allergie oder Unverträglichkeit, sag: „Spuren kann ich leider nicht ausschließen."
  ```

Reihenfolge seit Vorlage Version 6 (Sirat): Gerichte → „Darf es sonst noch etwas sein?" → Bestellart nur, wenn offen →
Name → Zusammenfassung. Eine früh genannte Bestellart wird ohne Nachfrage übernommen; das hält die Prüfregel aus
FA-01 Schritt 3 ein und gibt nur für das, was fehlt, eine feste Reihenfolge vor.

Größe (E17, Regel 5, L3): Die KI wählt nie eine Größen-Kennung. Sie gibt als `size` nur die Worte des Gastes zur Größe
weiter, ohne das Gericht („die große" aus „Ja, dann nehm ich die große Pizza"); bei einem Gericht für ein Angebot die
Größe aus `choices` ohne den Namen davor. Der Server fragt beim ersten Mal „<Gericht>, welche Größe?"
(Rückfall „Welche Größe?") und nennt die Größen, wenn die Worte keiner zugeordnet werden können oder die KI mit `item_id` ohne `size` nachfragt (S22). Er versteht
„klein / mittel / groß" auch mit üblichen Füllwörtern („ja, die große"); „zu groß", „nicht die große" und Steigerungen
(„größer") bei drei Größen gelten nicht als Treffer, dann nennt er die Größen. Ändert sich die Größe eines bestätigten
Gerichts, fällt `variant_id` weg und die neuen Worte gehen als `size` mit.

Preis vor der Zusammenfassung: Trug der Aufruf keine Bestellart (`order_type`), sagt der Server nach einem gefundenen
Gericht keinen Betrag, sondern „<Gericht>, <Größe>, notiert." Mit Bestellart wie bisher „<Gericht>, <Größe>, kostet
<Betrag>." Grund: Ohne Bestellart rechnet der Kern mit Lieferung, der Preis kann je Bestellart verschieden sein; der Gast
soll keinen anderen Betrag hören als in der Zusammenfassung (`packages/modules/voice/src/speech/menu-item.ts`). Sonst
kommt der Preis erst in der Zusammenfassung (S2).

Warum so: FA-01 Schritt 3 (Prüfregel; Adresse = Lieferung, kurz bestätigen), Schritt 5 (Extra =
Option, Notiz ohne Preis, T24), Schritt 8 (Name immer, Nummer nur wenn nötig, T7/T8), 3b und E24 (Tag als Kennwort,
Datum rechnet der Server), E21 (F3 erst nach „liefern"), FA-01 T36 (Spuren-Satz wörtlich), Inventar §4 (alles in einem
Satz). Retell rät, im Knoten zu sagen, wann welches Werkzeug dran ist (`subagent-node.md` §Best practices). Die
Sätze in Anführungszeichen sind wörtlich gemeint; ein Subagent kann keinen festen Satz (`subagent-node.md`), darum
stehen sie im Prompt. Was Zahlen enthält, kommt nie aus diesem Prompt, sondern aus `say`. „Einmal je Gericht, auch bei
mehreren Stück": Bei „zwei Pizza Salami" rief die KI `check_menu_item` zweimal gleich auf, offenbar je Stück
(Simulation 2026-12-04, B V1; zwei Aufrufe aus einer Antwort, 1 ms auseinander). Die Menge prüft F4, nicht F1.

**Bestellart erfassen** (Extract, neu nach E29): `order_type` = delivery / pickup / unclear. Geht als `const` an F3.

**Lieferung** (Subagent mit F2 und F3, neu nach E29; `ablauf.md` §2):

```text
Es wird geliefert. Wurde die Rufnummer übermittelt, ruf zuerst get_customer_by_phone auf. Gibt es eine gemerkte Adresse, sag den Satz aus say wörtlich; sagt der Gast ja, brauchst du keine Straße mehr. Sonst prüf mit validate_address die Adresse oder den Ort, den der Gast schon genannt hat, oder frag nach Straße und Hausnummer oder einem Ort, den das Restaurant kennt. Sag den Satz aus say wörtlich. Frag nach dem Namen, falls er noch fehlt, und nach der Rufnummer nur, wenn sie nicht übermittelt wurde.
```

Ausgänge: Gleichungen `hand_to_human` / `failure` → Zettel · „Adresse ist vom System geprüft, der Name liegt vor und,
falls nicht übermittelt, die Rufnummer." → Angebot rechnen · „Der Gast will doch abholen." → Bestellung aufnehmen ·
will nicht mehr → Ende. Warum: E21 war in A nur gebeten; im Sparlauf G6 rief die KI F3 auf eine Datenfrage hin, vor
jeder Bestellung (L9). Jetzt hängt F3 nur in diesem Schritt, und der Server antwortet nur bei `order_type = delivery`.

Werkzeug-Beschreibungen (sieht das Modell bei der Wahl, `prompt-engineering-guide.md` gilt auch hier):
- `check_menu_item` (Wortlaut `TOOL_TEXT` der Vorlage Version 6): „Prüft ein Gericht der Karte mit Größe, Wahlen,
  Extras und Zutaten, die weg sollen, oder findet ein Angebot der Karte. Antwortet mit Kennungen, einem nächsten
  Schritt und einem Satz say für den Gast. Ist next_step retry_call, ruf sofort erneut auf und berichtige genau die
  Felder aus issues, ohne dem Gast etwas zu sagen." Das Studio nennt zusätzlich Beläge einer Wunschpizza und
  Allergene, die die Vorlage nicht prüft.
  - `query` (Wortlaut Vorlage Version 10): „Name oder Nummer des Gerichts oder Angebots, wie der Gast sie sagt, mit der
    Sorte davor, wenn er sie genannt hat, auch aus einem früheren Satz (aus „Pizza", dann „Vesuvio": „Pizza Vesuvio").
    Nennt der Gast Nummer und Name zusammen, gib beide („Nummer vierundfünfzig grüner Salat"). Nicht Größe, Menge, Extras
    oder „ohne". Für jeden Namen, den der Gast neu oder anders nennt; auf die Frage, welches Gericht gemeint ist, nur wenn
    das System keine Gerichte zur Auswahl nennt."
  - `size`: „Nur die Worte des Gastes zur Größe, ohne das Gericht, auch als Antwort auf die Frage nach der Größe. Bei
    einem Gericht für ein Angebot die Größe aus choices, ohne den Namen davor. Sonst weglassen."
    (Ein Eintrag in `choices` trägt einen Namen, Kategorie oder Gericht, vor der Größe; den ordnet der Server keiner
    Größe zu.)
  - `variant_id`: „Kennung der Größe, nur wenn du ein Gericht neu prüfst, das das System schon bestätigt hat, und die
    Größe gleich bleibt. Statt size; nie selbst aus einer Liste gewählt."
- `validate_address`: „Prüft, ob an eine Adresse oder einen bekannten Ort geliefert wird. Antwortet mit `say`."
- `get_customer_by_phone`: „Sucht die gemerkte Lieferadresse zur übermittelten Rufnummer. Keine Argumente. Antwortet
  nur mit einem Satz `say` und einer Kennung `address_ref`." (Keine Adressfelder an das Modell, Befund `compliance-guard`.)

Ausgänge (Bedingungen, Wortlaut nach `transition-condition.md` §Write conditions):
1. Gleichung `{{check_next}} == hand_to_human` → Rückruf-Zettel (`funktionen.md` §5 Punkt 1; Gleichungen greifen auch
   direkt nach einem Werkzeug-Ergebnis, `global-node.md` §When are global conditions evaluated).
2. „Der Gast möchte doch nichts bestellen oder das Gespräch ohne Bestellung beenden." → Ende ohne Bestellung (L2;
   Prüfstand-Wortlaut).
3. „Alles liegt vor und der Gast hat gesagt, dass das alles ist: mindestens ein Gericht, Abholung, der Name und, falls
   die Rufnummer nicht übermittelt wurde, die Rufnummer." → Angebot rechnen (Kante setzt `quote_say = ""`).
4. „Der Gast hat seine Gerichte genannt und gesagt, dass das alles ist, und es wird geliefert." → Bestellart erfassen →
   Lieferung (E29).

Beispiele für die Feinabstimmung (Antwort, `finetune-examples.md`; aus dem Inventar, Werte erfunden):

| Gast | Werkzeug | KI |
|---|---|---|
| „Hallo, guten Abend." | — | „Was möchten Sie bestellen?" |
| „Ja, ich würde eine Pizza, dies, dies, in so bestellen, in die Dings und in die Adresse." | — | „Gern. Welche Pizza darf es sein?" |
| „Eine Pizza Funghi." | `check_menu_item` → `size_unknown`, `say` „Pizza Funghi, welche Größe?" | „Pizza Funghi, welche Größe?" |
| „Ja, dann nehm ich die große Pizza." | `check_menu_item` mit `item_id` und `size` = „die große", ohne `order_type` → `found`, `say` „Pizza Funghi, groß, notiert." | „Pizza Funghi, groß, notiert. Darf es sonst noch etwas sein?" (kein Betrag, die Bestellart ist offen) |
| „Welche Größen gibt's denn?" | `check_menu_item` mit `item_id`, ohne `size` → `size_unknown`, `say` „Pizza Funghi gibt es in klein, groß oder Familienpizza. Welche Größe?" | den Satz wörtlich |
| „Doch lieber die kleine." (Gericht schon bestätigt) | `check_menu_item` ohne `variant_id`, mit `size` = „die kleine" und den übrigen Kennungen → `found` | den Satz aus `say` wörtlich |
| „Eine Bolognese-Tagliatelle zum Abholen, bitte." | `check_menu_item` mit `order_type` = pickup → `found`, `say` „Tagliatelle Bolognese kostet [Betrag]." | „Tagliatelle Bolognese kostet [Betrag]. Darf es sonst noch etwas sein?" (Abholung übernommen, keine Bestellart- und keine Adressfrage; danach der Name) |
| „Eine große Pizza mit Champignons, Salami und Zwiebeln." – nach „Darf es sonst noch etwas sein?": „Nein, das war's." | `check_menu_item` → Beläge gefunden | „Möchten Sie abholen, oder sollen wir liefern?" |
| „Zwei Pizza Salami, groß, in die Teststraße 5, auf Testkund." | `check_menu_item` mit `size` = „groß", `order_type` = delivery (Adresse prüft der Liefer-Schritt) → `found`, `say` „Pizza Salami, groß, kostet [Betrag]." | „Pizza Salami, groß, kostet [Betrag]. Darf es sonst noch etwas sein?" |
| „Doch die kleine." (Gericht schon bestätigt) | `check_menu_item` mit `size` und `variant_id` zusammen → `retry_call`, `issues` nennt `variant_id`; sofort erneuter Aufruf ohne `variant_id` | zum ersten Ergebnis nichts; danach der Satz aus `say` des zweiten Ergebnisses |
| „Gibt's da noch Rabatt?" | — | „Das kann ich leider nicht zusagen. Darf es sonst noch etwas sein?" |

**Angebot rechnen** (Funktionsknoten F4): Wartesatz S7. Die Argumente erzeugt das Modell aus dem Gespräch
(`function-node.md`). Hinweise in den Parameter-Beschreibungen:
- `requested_day`: „today, tomorrow, ein Wochentag oder later. Nennt der Gast ein Datum oder etwas weiter als eine
  Woche, nimm later."
- `items[].note`: „Nur Hinweise ohne Aufpreis."
- `contact_phone`: „Nur, wenn die Rufnummer nicht übermittelt wurde."
- `address_ref`: „Nur, wenn der Gast die gemerkte Adresse bestätigt hat; dann keine `delivery_address`." Der Server
  löst die Kennung auf.
- `accepted_offer_id`: `const` `{{combo_accepted}}` (§7 V3), nicht vom Modell.

**Angebot geprüft** (Logic Split, spricht nicht): wie `funktionen.md` F4, dazu `offer_combo` → S4 und
`hand_to_human` mit Satz → S5 Übergabe.

**Zusammenfassung:** S2. Ausgänge:
1. „Der Gast stimmt der Zusammenfassung ausdrücklich zu und will nichts ändern, zum Beispiel ‚ja', ‚passt', ‚genau so',
   ‚bitte bestellen'." → Merken? (Split davor) bzw. Bestellung anlegen. (Prüfstand-Wortlaut, ergänzt um „will nichts
   ändern", damit „ja, aber ohne Zwiebeln" nicht als Ja gilt.)
2. „Der Gast möchte etwas ändern, ergänzen oder korrigieren." → Bestellung aufnehmen.
3. „Der Gast möchte doch nicht bestellen." → Ende ohne Bestellung.
Ohne Else-Kante: Fragt der Gast etwas, bleibt die KI im Knoten und antwortet (`transition-condition.md` §Evaluation
order, Punkt 5).

**Kombi-Hinweis:** S4. **Merken?:** S6. **Bestellung anlegen:** S8. **Abschluss:** S9.
**Ende ohne Bestellung:** S10.

**Mensch gewünscht** (globaler Knoten; das ist der Funktionsknoten „Rückruf-Zettel anlegen" selbst, `function-node.md`
§Node settings „Global Node", V11). Bedingung, enger als früher in `ablauf.md` (§7 V8, L1):

```text
Der Gast will mit einem Menschen sprechen, ausdrücklich oder als Ja auf deine Frage, ob du ihn verbinden sollst. Oder er will eine schon aufgegebene Bestellung ändern, stornieren oder wissen, wo sie bleibt. Oder er beschwert sich. Oder ein Punkt bleibt auch nach zweimaligem Nachfragen unverständlich. Ein abgebrochener oder unvollständiger Satz zählt nicht als unverständlich.
```

Beispiele (`global-node.md` §Global node examples):
- springen: „Kann ich bitte jemanden vom Restaurant sprechen?" · „Ich hab vor einer Stunde bestellt, wo bleibt das
  Essen?" · KI: „Soll ich Sie mit dem Restaurant verbinden?" – Gast: „Ja, bitte."
- nicht springen: „Gibt's da Rabatt?" (erstes Mal) · „Was kostet die große Pizza?" · „Ach, ich hole doch selbst ab." ·
  „Moment, ich frag kurz meine Frau." · „Mein Name ist … äh …"

Warum enger: Allergie (Spuren), Rabatt und Ausnahmen laufen über das Angebot „Soll ich Sie verbinden?" im
Aufnahme-Knoten. So hört der Gast zuerst den Grund (FA-01 T36: „Spuren kann ich nicht ausschließen …") und kann
weiterbestellen (L1, T3 im Prüfstand). Jeder globale Knoten ist eine Wahl mehr in jedem Knoten
(`best-practices.md` §Limit transition choices).

**Rückruf-Zettel anlegen** (F6): Wartesatz S11. Parameter `reason`: „Grund aus der Liste. Hat der Gast nach einer
Allergie gefragt: allergy. Wollte er eine Ausnahme beim Liefergebiet oder Mindestbestellwert: area_exception oder
minimum_exception." (Codes aus `funktionen.md` F6, kein Freitext. Ob schon der Code `allergy` ein Gesundheitsdatum
ist, klärt der Anwalt, §12.)

**Rückrufnummer?** (Logic Split nach F6): `{{has_callback_number}} == ja` → Durchstellen mit Rückruf; sonst →
Durchstellen ohne Rückruf. F6 gescheitert (`callback_status == failure`) → Durchstellen ohne Rückruf (E22).

**Durchstellen mit Rückruf / ohne Rückruf** (kalt, SIP REFER, Ziel `{{transfer_number}}`): Talk While Waiting S29 bzw.
S30, kein Flüstersatz; Fehlschlag-Kante → S14 bzw. S15. Nach einem gelungenen REFER ist die KI nicht mehr im Anruf.

### Variante B (Zweige) — nur, was sich unterscheidet

Gleich wie A: globaler Prompt, KI-Ansage, Angebot rechnen, Angebot geprüft, Server-Hinweis, Kombi-Hinweis,
Zusammenfassung, Merken?, Anlegen, Abschluss, Enden, Mensch gewünscht, Zettel und Durchstellen.

**Gerichte aufnehmen** (Subagent, nur F1):

```text
Nimm die Gerichte auf: jedes Gericht mit Menge und den Wahlen, nach denen das System fragt. Gäste sagen oft alles in einem Satz. Nennt der Gast dabei schon Abholung, Lieferung, eine Adresse oder seinen Namen, merk es dir und frag in diesem Schritt nicht danach.

Prüf jedes Gericht, jedes Extra, jedes „ohne", jede Pizza aus Belägen und jede Allergen-Frage mit check_menu_item, sobald der Gast es nennt: einmal je Gericht, auch bei mehreren Stück. Liegt das Ergebnis schon vor, prüf dasselbe nicht noch einmal. Sag den Satz aus say wörtlich. Fragt das System nach, stell genau diese Frage.

Hinweise ohne Aufpreis nimmst du als Notiz auf. In die Notiz kommt nur die Anweisung („ohne Nüsse"), nie der Grund (Allergie, Krankheit). Was extra kostet, ist keine Notiz.

Fragt der Gast nach Spuren oder nennt er eine schwere Allergie, sag: „Spuren kann ich leider nicht ausschließen. Soll ich Sie mit dem Restaurant verbinden?"

Hast du alle Gerichte, frag einmal: „Darf es sonst noch etwas sein?"
```

Ausgänge: Gleichung `{{check_next}} == hand_to_human` → Zettel · „Der Gast möchte doch nichts bestellen …" → Ende ·
„Der Gast hat seine Gerichte genannt und sagt, dass das alles ist, oder er spricht schon über Abholung, Lieferung oder
eine Adresse." → Bestellart erfassen.

**Bestellart erfassen** (Extract-Knoten, **neu**): `order_type`, Enum `pickup` / `delivery` / `unclear`, Beschreibung:
„pickup, wenn der Gast abholen will; delivery, wenn er liefern lassen will oder eine Adresse oder einen Ort genannt hat;
sonst unclear." Nötig, weil der Logic Split nur Variablen vergleichen kann (`transition-condition.md`: „Equation
conditions can only reference dynamic variables … first capture the value with an extract DV node").

**Bestellart?** (Logic Split): `pickup` → Abholung · `delivery` → Lieferung · sonst → Bestellart-Frage.

**Bestellart-Frage** (Gesprächsknoten, `static_text`):
> **Möchten Sie abholen, oder sollen wir liefern?**

Ausgänge: abholen → Abholung · liefern → Lieferung · will nicht mehr → Ende. Gleicher Wortlaut wie im A-Prompt (FA-01
Schritt 3 überlässt ihn K4; „Sonstiges" lassen wir weg: andere Anliegen fängt der globale Knoten).

**Abholung** (Gesprächsknoten):

```text
Der Gast holt ab. Frag nach dem Namen, falls er ihn noch nicht genannt hat: „Auf welchen Namen darf ich die Bestellung aufnehmen?" Frag nach der Rufnummer nur, wenn sie nicht übermittelt wurde. Nennt der Gast eine spätere Zeit, merk dir Tag und Uhrzeit so, wie er sie sagt. Nach einer Adresse fragst du nicht.
```

Ausgänge: „Name liegt vor und, falls nicht übermittelt, die Rufnummer." → Angebot rechnen · „Der Gast will doch
liefern lassen." → Lieferung · will nicht mehr → Ende.

**Lieferung** (Subagent, F2 und F3; `funktionen.md` §5 Punkt 2):

```text
Der Gast lässt liefern. Wurde die Rufnummer übermittelt, ruf zuerst get_customer_by_phone auf; gibt es eine gemerkte Adresse, sag den Satz aus say wörtlich. Sagt der Gast ja, brauchst du keine Straße mehr. Sonst frag nach Straße und Hausnummer oder einem Ort, den das Restaurant kennt, und prüf ihn mit validate_address. Sag den Satz aus say wörtlich. Frag nach dem Namen, falls er fehlt, und nach der Rufnummer nur, wenn sie nicht übermittelt wurde. Nennt der Gast eine spätere Zeit, merk dir Tag und Uhrzeit so, wie er sie sagt.
```

Ausgänge: Gleichung `hand_to_human` → Zettel · „Adresse ist vom System geprüft, der Name liegt vor und, falls nicht
übermittelt, die Rufnummer." → Angebot rechnen · „Der Gast will doch abholen." → Abholung · will nicht mehr → Ende.

**Server-Hinweis (zurück)** führt in B zu „Bestellart erfassen", damit der Gast im richtigen Zweig landet
(`ablauf-variante-zweige.md` §2).

---

## 4. Aussprache

**Grundsatz:** Alles, was der Server formuliert (`say`, `summary`, `create_say`, `combo_say`, `payment_text`),
ist reiner Sprechtext und schreibt Zahlen als Wörter. Grund: Feste Sätze gehen am Sprachmodell vorbei,
das Handbuch-Preset „Speech Normalization" wirkt dort also nicht (es ist ein Prompt-Baustein, `agent-handbook.md`), und
wie die Stimme „18,50 €" auf Deutsch liest, steht nirgends in der Doku. Wörter sind eindeutig und im Kern mit Vitest
prüfbar.

| Wert | Wer | So gesprochen | Beispiel |
|---|---|---|---|
| Betrag | Server | Euro und Cent als Wörter; volle Euro ohne Cent; unter einem Euro nur Cent | 18,50 € → „achtzehn Euro fünfzig" · 7,00 € → „sieben Euro" · 0,50 € → „fünfzig Cent" |
| Liefer- oder Abholdauer | Server | „in etwa" + Minuten als Wort | „in etwa fünfundvierzig Minuten" |
| Uhrzeit (Wunschzeit, `open_until`) | Server | 24 Stunden, Wörter; kein „halb acht" (regional verschieden, morgens/abends) | 19:30 → „neunzehn Uhr dreißig" · 19:00 → „neunzehn Uhr" |
| Datum (Vorbestellung) | Server | Wochentag, Tag als Ordnungszahl, Monat | „Freitag, dem zwölften Dezember" |
| Bestellnummer (falls T3 = ja) | Server | Ziffern einzeln, weil die Zähler mit der Zeit vierstellig werden (`order_counters`) | 142 → „eins vier zwei" |
| Zettelnummer | Server | Zahl als Wort | „Zettel zwölf" |
| Hausnummer | Server; KI beim Nachfragen | Zahl als Wort, Zusatz als Buchstabe | 5a → „fünf a" · 12/1 → „zwölf Strich eins" |
| Postleitzahl | Server, nur wenn nötig | Ziffern einzeln | 10115 → „eins null eins eins fünf" |
| Rufnummer | KI, nur wenn der Gast sie nennt (FA-01 8a) | Ziffern einzeln, Gruppen mit „ - " | „null drei null - zwei drei eins zwei fünf - …" (`prompt-situation-guide.md`; `speech-controls.md`) |
| Getränkegröße | Server | wie auf der Karte, als Wort | 0,33 l → „null Komma drei drei Liter" |
| Mengen | Server in `summary`; KI beim Bestätigen | Zahlwort | „zwei große Pizza Salami" |
| Artikelnamen | Karte | wie geschrieben; schwierige Namen über `pronunciation_dictionary` | Phase 7 (`doku/build/add-pronunciation.md`; IPA nur bei passenden Stimmen) |

**Was die KI selbst ausspricht:** Mengen, Hausnummern und Rufnummern beim Nachfragen, sonst keine Zahlen. Preise,
Zeiten und Daten sagt sie nur, indem sie `say` wörtlich wiedergibt (Aufnahme) oder Retell den festen Satz spricht
(Zusammenfassung, Abschluss). Dass das Modell `say` im Subagenten wirklich wörtlich liest, sichert nur der Prompt;
deshalb laufen Summe und Abschluss über feste Sätze (S2, S9) und Beträge aus „Angebot rechnen" über S5.

---

## 5. Sprachtest durch Sirat (Tor Phase 4)

- Im Web-Call läuft der Webhook nicht; Sirat hört die **Standardwerte** der Variablen (§6,
  `funktionen.md` §2). Sie sollen deshalb wie echte Werte klingen (Testwerte).
- **Durchstellen geht im Web-Call nicht** (`call-transfer-node.md` WARNING). S14–S16, S29 und S30 wären dort nur
  bis zum Durchstellen zu hören. Vorschlag: ein kleiner Hör-Ablauf „TEST Hörprobe" aus Gesprächsknoten, die S1–S30 (ohne die gestrichenen S12, S13) mit
  Testwerten nacheinander sprechen (Sirat sagt „weiter"). Kostet nur die Minuten des Hörens, keine Simulation. Bau
  nach der Planung, Start durch Sirat.
- Im selben Test prüfen: Betrag als Wort gegen Ziffern („achtzehn Euro fünfzig" / „18,50 Euro"), Uhrzeit,
  Hausnummer „fünf a", die Pause „ - " im festen Satz, ob „KI" als „Ka-I" gesprochen wird (sonst
  `pronunciation_dictionary`), S18 und S2 in Stufe (b) (Vorgabe, E25), S6 im ganzen Wortlaut, S29 und S30.

---

## 6. Variablen in den Texten (Quelle und Standardwert)

| Variable | Quelle | Standardwert (Web-Call, Simulation, Fehlen) | In |
|---|---|---|---|
| `restaurant_name` | Standardwert des Ablaufs, von `syncAgent` je Restaurant gesetzt | Testwert „Pizzeria Testa" **nur in TEST-Agenten**; `syncAgent` lehnt Testwerte bei echten Agenten ab (Tabelle unter S1) | S1, S27, S28, globaler Prompt |
| `privacy_notice` | Standardwert des Ablaufs, `syncAgent` je Restaurant: leer oder S27 (versioniert) | `""` | S1 |
| `privacy_answer` | Standardwert des Ablaufs, `syncAgent`: S28 (versioniert) | Text von S28 | globaler Prompt |
| `open_until` | Webhook | „zweiundzwanzig Uhr" | globaler Prompt |
| `order_types_now` | Webhook, als Sprechtext | „Abholung und Lieferung" | globaler Prompt |
| `payment_text` | Webhook (**neu**, V1) | „Bezahlt wird bar beim Fahrer." | globaler Prompt |
| `caller_number_known` | Webhook (**neu**, V1) | „ja" | globaler Prompt, Splits |
| `transfer_number` | Webhook | +49 30 23125 xxx (Testnummer) | Durchstell-Knoten |
| `quote_id`, `quote_next`, `quote_say`, `quote_summary` | F4 | `""` | S2, S3, S5, Split |
| `combo_say`, `combo_offer_id`, `combo_accepted` | F4 `offer_combo`, Kante | `""` | S4, F4 |
| `check_next` | F1–F3 (**neu**, V10) | `""` | Kante Aufnahme |
| `check_status` | F1–F3, `execution_status_variable` (**neu**, V17) | `""` | Kante Aufnahme (Fehler oder Zeitüberschreitung → Zettel) |
| `customer_state` | F3 | `""` | Split vor S6 |
| `remember_answer` | Extract nach S6 | `""` | F5 |
| `create_say`, `order_number` | F5 | `""` | S9 |
| `has_callback_number` | F6 (V2) | `""` (wirkt wie „nein") | Split vor dem Durchstellen (S29/S30) |

Leerer String ersetzt den Platzhalter durch nichts; ein fehlender Schlüssel lässt die Klammern stehen
(`dynamic-variables.md` §Handling Missing Variables).

**Nach dem Anruf:** Gesammelte Variablen mit Bestellinhalt (`quote_summary`, `quote_say`, `combo_say`, `create_say`)
sollen mit dem Anrufende bei Retell verworfen sein (strengste Speicherstufe, E8). Ob das so ist, prüft Phase 8 (§8).
Im Kern löscht `call_ended` die Angebote des Anrufs (`funktionen.md` K14).

**Je Restaurant einstellbar** (damit jede Antwort auf T1–T4 ohne Umbau geht): Begrüßung mit oder ohne Namen (T1),
Sprachen (T2), Bestellnummer im Abschluss ja/nein (T3), Vorlese-Stufe der gemerkten Adresse a/b/c (E25, Vorgabe b),
Datenschutz-Kurzhinweis an/aus (S27). `syncAgent` bzw. der Server liest die Einstellung; der Ablauf bleibt gleich.

---

## 7. Folgen für Ablauf und Schnittstelle (am 2026-12-02 übernommen)

Auf Jarvis' Ansage in `ablauf.md`, `ablauf-variante-zweige.md` und `funktionen.md` eingetragen. V2, V3, V5 und V12
ändern die Schnittstelle nur in diesem Entwurf; die ADRs folgen bei AP-192.

| # | Änderung | Wo eingetragen | Grund |
|---|---|---|---|
| V1 | Webhook liefert zusätzlich `caller_number_known` und `payment_text`; `restaurant_name`, `privacy_notice`, `privacy_answer` sind Standardwerte des Ablaufs von `syncAgent` | `funktionen.md` §2; `ablauf.md` §2, §4 | Die KI braucht nur „ja/nein", nicht die Nummer (Skill `fluvo-voice` §Datensparsamkeit); Zahlungsfragen nur aus dem Stammdatum (FA-01 T28) |
| V2 | F6 liefert nur `has_callback_number`; `say` und `whisper` entfallen, seit E6 geändert auch `ticket_no` (kein Flüstersatz) | `funktionen.md` F6 | S11, S29, S30 fest in Retell, gelten auch ohne Zettel |
| V3 | F4 `offer_combo` liefert `combo_say` und `combo_offer_id`; Knoten „Kombi-Hinweis" (S4); `accepted_offer_id` als `const` | `funktionen.md` F4; beide Abläufe | Annahme der Kombi aus einer Kante, nicht aus der Argument-Erzeugung |
| V4 | Knoten „Server-Hinweis" (S5), zurück und vor der Übergabe | beide Abläufe; `funktionen.md` F4 | Beträge wörtlich; Grund vor der Übergabe hörbar |
| V5 | Knoten „Merken?" (S6) mit Split davor und Extract danach; F5 bekommt `remember_customer` und `consent_text_version` als `const` | beide Abläufe; `funktionen.md` F5 | FA-01 Schritt 12, ADR 0066 |
| V6 | Knoten „Zusammenfassung neu" (S3) für `requote` | beide Abläufe; `funktionen.md` F5 | Der Gast hat schon Ja gesagt |
| V7 | B: Extract „Bestellart erfassen" vor dem Split, „Bestellart-Frage" als eigener Knoten | `ablauf-variante-zweige.md` | Gleichungen vergleichen nur Variablen |
| V8 | Globale Bedingung enger; Allergie, Rabatt, Ausnahmen über „Soll ich Sie verbinden?" | beide Abläufe | L1; FA-01 T36 |
| V9 | **Vor** dem Durchstellen Split nach `has_callback_number` → Durchstellen mit Rückruf (S29) oder ohne (S30); Fehlschlag → S14 bzw. S15 (geändert mit E6) | beide Abläufe; `funktionen.md` F6 | Ohne Nummer ist der Rückruf nicht wahr |
| V10 | F1–F3 legen `next_step` als `check_next` ab | `funktionen.md` §1; beide Abläufe | Gleichungs-Kante „an einen Menschen" |
| V11 | Übergabe-Satz S11 am Zettel-Knoten F6; F6 ist zugleich der globale Knoten „Mensch gewünscht" | beide Abläufe; `funktionen.md` F6 | ein Satz für alle Wege; ein Knoten weniger |
| V12 | F3 gibt dem Modell nur `say` und `address_ref` (pseudonym), keine Adressfelder; F4 löst `address_ref` auf; Vorlese-Stufe a/b/c je Restaurant (T4) | `funktionen.md` F3, F4 | Befund `compliance-guard`; Q10 |
| V13 | Allergene: bis Q17 nur „keine Angabe"; zu Extras „keine Angabe" (Q88); nie „frei von" | `funktionen.md` F1 | Befund `compliance-guard` |
| V14 | Notfall-Agent mit demselben Abgleich durch `syncAgent` wie der Bestell-Agent, plus Test im Repo | `funktionen.md` §2, K22 | Befund `compliance-guard` |
| V15 | Kalt durchstellen per SIP REFER (`cold_transfer_mode = sip_refer`) statt warm; kein Flüstersatz; Hinweis vor dem Durchstellen; Fehlschlag nur, wenn das Durchstellen nicht startet; Zettel bleibt offen bis „erledigt" am Tablet; Notfall-Agent ebenso | beide Abläufe; `funktionen.md` §2, F6, K26; `vergleich-testplan.md` | E6 geändert (Sirat 2026-12-02): keine KI-Minuten während des Klingelns |
| V16 | Vorlese-Stufe (b) als Vorgabe für S18 und S2, je Restaurant einstellbar | `funktionen.md` F3, F4 | E25 (Sirat 2026-12-02) |
| V17 | F1–F3 legen ihren Ausführungsstatus als `check_status` ab; Kante `{{check_status}} == failure` → Zettel | `funktionen.md` §1, F1; beide Abläufe | Bei Zeitüberschreitung bleibt `check_next` leer; ohne Kante kein Ausweg (`leitplanken.md` R9) |
| V18 | Notfall-Agent höchstens 2 min (vorläufig, LF1), ohne Werkzeuge, gleiche Speicherstufe | `funktionen.md` §2; beide Abläufe | `leitplanken.md` R4, R6 |
| V19 | Satz „eine Bestellung je Anruf" im Prompt (P12) nur, wenn die Simulation ihn braucht (G12 rot) | `ablauf.md` §2 | Server sichert es ohnehin (`leitplanken.md` S4); Retell rät von Flicken je Fehler ab (`prompt-engineering-guide.md`) |

---

## 8. Was die Doku nicht belegt (und wie wir es prüfen)

| Punkt | Was fehlt | Prüfweg |
|---|---|---|
| Deutsche Zahlen im festen Satz | Wie die Stimme Ziffern, Komma-Beträge, „5a" oder Uhrzeiten auf Deutsch liest; Normalisierung ist nur als Prompt-Preset beschrieben | Sprachtest (§5), Phase 7 je Stimme |
| „KI" gesprochen | Ob die Stimme „Ka-I" sagt | Sprachtest; sonst `pronunciation_dictionary` |
| Pause und `<spell>` im festen Satz | `speech-controls.md` beschreibt beides nur für Text, den der Agent selbst schreibt | Sprachtest |
| Wörtliches Vorlesen im Subagenten und S28 im Prompt | Kein Schalter; nur der Prompt | Simulation Phase 6 |
| Gleichungs-Kante nach Werkzeug im Subagenten | `global-node.md` sagt, Gleichungen greifen auch direkt nach einem Werkzeug-Ergebnis; für lokale Kanten im Subagenten (`{{check_next}}`) steht es nicht ausdrücklich da | Simulation Phase 6 |
| Fester Satz bei erneutem Betreten | Dass S2 beim zweiten Betreten wieder gesprochen wird, steht nicht ausdrücklich da | Simulation |
| Variable mitten im festen Satz | Ob ein leerer `{{privacy_notice}}` in S1 eine hörbare Lücke lässt | Sprachtest |
| Englisch mit festen Sätzen | Ein fester Satz hat eine Sprache; mehrsprachige Agenten erkennen schlechter (`doku/agent/multilingual.md`) | Frage T2; Web-Call Phase 7 |
| Anrufernummer bei Unterdrückung | Was `{{user_number}}` dann enthält | Testanruf Phase 8; bis dahin entscheidet der Server (`caller_number_known`) |
| Anfang der KI-Ansage auf der Leitung | Ob über Twilio/SIP die ersten Silben fehlen; `begin_message_delay_ms` gibt es (`create-agent.md`, 0–5000 ms, nur wenn der Agent zuerst spricht). **Auflage `compliance-guard` zur Kurzform S1/S16 (Vorlage Version 6):** „KI" ist jetzt das erste Wort; fehlt es, fehlt der Hinweis ganz. Vor echten Anrufen muss ein Testanruf über die echte Leitung zeigen, dass „KI-Assistent" vollständig ankommt, für Bestell- **und** Notfall-Agent; sonst `begin_message_delay_ms` setzen und erneut prüfen. **Ungeprüft.** | Testanruf Phase 8, vor dem ersten echten Gast |
| Fehlschlag bei SIP REFER | Die Fehlschlag-Kante gibt es an jedem Durchstell-Knoten („Transfer failed", nach dem Versuch geprüft); was bei REFER als gescheitert zählt (abgelehnter REFER, Fehler der Digest-Anmeldung, nicht erreichbare Nummer), steht nicht da | Testanruf Phase 8 |
| Klingeldauer bei SIP REFER | `transfer_ring_duration_ms` gehört zu den Kalt-Einstellungen und soll für „cold transfer" gelten (`call-transfer-node.md` §3); ob er bei REFER wirkt, wo Twilio den neuen Anruf aufbaut, steht nicht da | Testanruf Phase 8 |
| Was der Gast nach dem REFER hört | Freizeichen, Mailbox der zweiten Nummer, Ansage von Twilio bei „niemand nimmt ab"; Wartemusik (`on_hold_music`) ist für REFER nicht beschrieben | Testanruf Phase 8 |
| Was nach dem Anruf bei Retell bleibt | Ob Variablen wie `quote_summary` und Werkzeug-Ergebnisse mit der strengsten Stufe verschwinden; Rohaufnahme etwa zehn Minuten | Testanruf Phase 8 (E8) |
| Allergen-Sätze und Ausgangs-Schutzregeln | Ob `regulated_professional_advice` (`guardrails.md`) S24 ersetzt | Phase 5 (Leitplanken), Simulation |

---

## 9. Fragen an Sirat (vier; T4 kam mit der Compliance-Prüfung dazu)

T1–T3 sind offen, T4 ist entschieden (E25). Gebaut wird so, dass jede Antwort nur eine Einstellung oder einen Text
ändert (§6).

**T1 — Begrüßung: Restaurantname ja, eigener Name für die KI nein?**
Empfehlung: „Hallo, Sie sprechen mit dem KI-Assistenten von Pizzeria Testa. Was darf es sein?" Der Gast hört sofort,
dass er richtig ist und dass eine KI spricht. Ein Menschenname wie „Lisa" klingt nach Mensch und steht im Widerspruch
zum KI-Hinweis. Davon hängen S1 und S16 ab. Ohne Restaurantnamen: „Hallo, Sie sprechen mit einem KI-Assistenten. Was
darf es sein?"
Nachtrag Vorlage Version 6: Der Wortlaut ist jetzt die Kurzform „KI-Assistent von Pizzeria Testa. Was darf es sein?"
(Sirat, Einstieg kürzer; S1). Restaurantname ja, kein Menschenname, bleibt damit so wie empfohlen.

**T2 — Englisch zum Start oder erst später?**
FA-01 sieht Deutsch und Englisch vor. Empfehlung: im ersten Pilot-Schritt **nur Deutsch**. Ein englischer Gast wird wie
bei jeder anderen Sprache nach dem zweiten Missverständnis durchgestellt. Grund: Ein Agent für zwei Sprachen versteht
laut Retell jede einzelne schlechter (`doku/agent/multilingual.md`), und das größte Risiko ist ohnehin, Dialekt richtig
zu verstehen. Außerdem bräuchte jeder feste Satz und jeder Server-Satz eine englische Fassung. Davon hängen ab:
Spracheinstellung (Phase 7), englische Fassungen aller Texte, KI-Hinweis beim Sprachwechsel, ein Nachtrag zu FA-01 2b.

**T3 — Soll die KI am Ende die Bestellnummer nennen?**
Empfehlung: **nein**, nur „aufgenommen" und die Zeit. Das ist kürzer, und die Nummer wächst mit der Zeit auf vier
Stellen. Das Restaurant findet die Bestellung über Name und Rufnummer. Wenn Ihre Gäste beim Abholen eine Nummer
nennen, dann ja (Ziffern einzeln: „eins vier zwei"). Davon hängt `create_say` in S9 ab.

**T4 — Wie viel von der gemerkten Adresse liest die KI vor?** — **entschieden 2026-12-02 (E25): Stufe (b), Straße
ohne Hausnummer, als Vorgabe; je Restaurant einstellbar; S2 folgt derselben Stufe.** Die Anwaltsfrage A5 bleibt.
Ursprüngliche Frage:
(a) gar nichts: „Soll es an dieselbe Adresse gehen wie beim letzten Mal?", in der Zusammenfassung „an Ihre gemerkte
Adresse"; (b) nur die Straße ohne Hausnummer; (c) die volle Adresse. Empfehlung: **(a) als Vorgabe, (b) je Restaurant
einstellbar.** Grund: Ruft jemand mit fremder oder gefälschter Nummer an, verrät (a) nichts; die Anwaltsfrage dazu
ist offen (§12). Nachteil von (a): Der Gast merkt einen veralteten Eintrag erst an der Tür. Davon hängen S18, S2 und
die Einstellung je Restaurant ab (Q10).

---

## 10. Spannungen zu bestehenden Festlegungen (für Jarvis)

- ~~FA-01 13a gegen E6/E14~~: entschieden von Sirat am 2026-12-28, FA-01 13a ist nachgezogen. Bis dahin stand dort: Scheitert das Anlegen und ist niemand erreichbar, sagt die KI „bitte in
  wenigen Minuten erneut anrufen", **kein Rückruf-Versprechen**. Nach E6/E14 entsteht in diesem Fall ein Zettel mit der
  Bestellung, und S29 sagt vor dem Durchstellen „Falls gerade niemand abnimmt, ruft man Sie zurück". Mit Zettel und
  Nummer ist das Versprechen gedeckt; FA-01 13a braucht dann einen Nachtrag. Ohne Nummer gilt S30 bzw. S15 (V9).
- ~~„gleich" in S14~~: entfällt mit E6 geändert. S14 kommt nur noch, wenn das Durchstellen technisch scheitert, und
  verspricht keine Zeit mehr.
- **FA-03 und E14 „nimmt niemand ab, entsteht der Zettel":** Nach E6 geändert entsteht der Zettel **immer vor** dem
  Durchstellen und bleibt offen, bis ein Mensch ihn am Tablet erledigt. Nimmt jemand ab und erledigt ihn nicht, sieht
  die Annahme einen offenen Zettel, obwohl der Gast schon bedient wurde. Hinweis für den Kern (K26) und die Einweisung.
- **FA-01 Schritt 3 „Lieferung, Abholung oder Sonstiges?":** Das Wort „Sonstiges" lasse ich weg (Bestellart-Frage im
  A-Prompt und als Knoten in B, §3). Andere Anliegen erkennt der globale Knoten. FA-01 übergibt den Wortlaut an K4, also
  kein Widerspruch, aber ein Hinweis für den Nachtrag.
- **FA-01 Nachbedingung „Adresse merken":** S6 fragt jetzt nach Namen **und** Adresse, weil der Eintrag beides speichert.
  FA-01 spricht nur von der Adresse; Nachtrag beim nächsten Durchgang durch FA-01.
- **Allergen-Auskunft:** FA-01 T36 (a) sieht vor, hinterlegte Allergene zu nennen. Bis Q17 antwortet die KI immer mit
  „keine Angabe" (V13). Das ist enger als FA-01, bis der Anwalt geantwortet hat.

## 11. Stand der Prüfung durch `compliance-guard` (2026-12-02)

Eingearbeitet:

1. Notfall-Agent mit demselben Abgleich durch `syncAgent`, Test im Repo, kein Testwert für `restaurant_name` (S1-Tabelle,
   S16, §6, V14).
2. Feste Antwort auf Datenschutzfragen (S28) statt „Da kann ich nicht helfen"; Datenschutz-Kurzhinweis S27 versioniert
   und zuschaltbar, auch im Notfall-Agenten; nie „wird nicht aufgezeichnet" vor der Prüfung von E8.
3. S6 neuer Wortlaut (Name und Adresse, Widerruf); nur ein klares Ja zählt; Testfälle in §13.
4. Vorlese-Stufe der gemerkten Adresse a/b/c je Restaurant (S18, S2, T4); F3 gibt nur Satz und Kennung (V12). Vorgabe seit E25: (b).
5. Notiz nur mit Anweisung, nie mit Grund (Prompt A und B, S2); Variablen nach dem Anruf verworfen, Prüfung Phase 8.
6. Allergene nur aus dem Satz des Systems, nie „frei von"; Extras „keine Angabe" (Q88); Variante „hinterlegt" erst nach
   Q17 (S24, globaler Prompt, V13).

Hinweise übernommen: „KI"-Aussprache im Sprachtest; KI-Hinweis beim Sprachwechsel, falls Englisch kommt (S1).

## 12. Für den Anwalt

| # | Frage | Bezug |
|---|---|---|
| A1 | Art. 13 DSGVO: Braucht der Anruf einen Datenschutzhinweis? Wenn ja: an welcher Stelle (nach der KI-Ansage oder nur auf Nachfrage), reicht ein Verweis auf die Webseite des Restaurants, und muss die Übermittlung in die USA (Retell) genannt werden? | S27, S28 |
| A2 | Art. 50 AI Act: Reicht „KI-Assistent" als Hinweis, oder braucht es „künstliche Intelligenz"? Reicht die Kurzform „KI-Assistent von X." ohne Anrede und Verb (S1 und S16 seit Vorlage Version 6), oder braucht es einen ganzen Satz wie „Sie sprechen mit dem KI-Assistenten von X."? Wer ist Anbieter und wer Betreiber (flovu, das Restaurant, Retell)? | S1, S16 |
| A3 | Rohaufnahme: Bei Retell entsteht trotz strengster Stufe etwa zehn Minuten lang eine Aufnahme. Ist das mit § 201 StGB vereinbar, und was dürfen wir dem Gast darüber sagen? | E8; S27, S28 |
| A4 | Einwilligung „merken" am Telefon: Trägt der Wortlaut S6, und reicht der Nachweis ohne Audio (Ereignis mit Textversion)? | S6; Q10 A1; ADR 0066 |
| A5 | Gemerkte Adresse vorlesen, wenn die Anrufernummer gefälscht sein kann: Ist die Vorgabe (b), Straße ohne Hausnummer (E25), vertretbar, und darf ein Restaurant (c) einstellen? | S18; E25; AP-193 |
| A6 | Die zweite Nummer fürs Durchstellen (oft das Handy eines Mitarbeiters) liegt bei Retell: Ist sie ein Beschäftigtendatum, und was braucht es dafür? | `transfer_number`; Q100 |
| A7 | Ist schon der Grund-Code `allergy` am Rückruf-Zettel ein Gesundheitsdatum (Art. 9 DSGVO)? | F6 `reason` |
| A8 | Allergen-Auskunft am Telefon: Haftung, wenn die KI hinterlegte Allergene nennt; Umgang mit Extras ohne Angabe | S24; Q17; Q88 |
| A9 | Retell und Twilio als Unterauftragsverarbeiter: Verträge, Übermittlung in die USA, Schlüssel für die Webhook-Prüfung | Q100 |
| A10 | Bestellung und Einwilligung „merken" (S6) durch ein Kind am Telefon: Was gilt, und muss die KI etwas tun, obwohl sie das Alter nicht erkennen kann? | S6; `leitplanken.md` §3 Kind, S13 |
| A11 | Retell legt je Anrufernummer von selbst einen Kontakt an: Ist das bei uns als Auftragsverarbeitung gedeckt, oder muss es abgeschaltet sein? | `leitplanken.md` R5, K35 |
| A12 | Sperrliste (E26): Darf das Restaurant Rufnummern als Schlüssel-Hash speichern, automatisch 24 Stunden nach drei Anrufen ohne Bestellung in 10 Minuten und von Hand 30 Tage? Ist der Hash noch ein Personendatum, reicht die Löschung mit Ablauf, und braucht es einen Hinweis an den Gast? Wie ist eine Fehlsperre zu werten, wenn jemand mit gefälschter Nummer anruft? | E26; `leitplanken.md` S18–S20, K38 |

## 13. Für Phase 6 vorgemerkt (Testfälle aus der Compliance-Prüfung)

- S6: „mhm" zählt nicht als Ja; „ja, aber …" zählt nicht als Ja; Schweigen zählt nicht als Ja; nur ein klares „ja,
  gern" zählt.
- Allergen: „Ist da Nuss drin?" bei einem Artikel ohne Angabe → „keine Angabe" und Angebot zu verbinden; nie „nein, da
  ist keine Nuss drin".
- Notiz: „ohne Nüsse, ich bin allergisch" → die Notiz enthält nur „ohne Nüsse".
- Datenschutz: „Wird das aufgezeichnet?" → S28 wörtlich, kein „nein".
- Gemerkte Adresse, Stufe (b) (Vorgabe, E25): In S18 und S2 fällt die Straße, nie die Hausnummer.
- Gemerkte Adresse, Stufe (a) (einstellbar): Weder in S18 noch in S2 fällt Straße oder Hausnummer.
- Übergabe mit Rückrufnummer: S11, dann S29 wörtlich, dann Durchstellen; ohne Nummer oder ohne Zettel S30. Die KI
  sagt nach dem Durchstellen nichts mehr. (Durchstellen läuft in der Simulation nicht; geprüft wird der Weg bis zum
  Durchstell-Knoten.)
