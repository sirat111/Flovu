# Ablauf-Skizze · Bestell-KI — **Variante B (Zweige je Bestellart)**

Phase 2 (PHASEN.md). **Skizze, kein Bauplan.** Schwester zu `ablauf.md` (Variante A: eine flexible Prüfliste).
Hier der Gegenentwurf zu **E19**: nach dem Erfassen der Gerichte geht die KI in **getrennte Zweige** je
Bestellart. Sirat hat entschieden, **beide** Varianten zu planen und erst in Phase 6 per Simulation zu
vergleichen (E19). Gleiche Leitplanken wie A: **Server rechnet und legt an** (Regel 5), Anlegen nur nach
**ausdrücklichem Ja** zur Server-Zusammenfassung (E7), **ein** globaler Übergabe-Knoten (L1), jeder
Gesprächsknoten hat den Ausgang „Gast will nicht mehr" (L2). Retell-Aussagen mit Doku-Pfad im Spiegel
(`retell-ai/doku/...`, Stand `doku/_stand.txt` 2026-12-02).

**Nachgezogen am 2026-12-02 in Phase 4** um die Knoten aus `texte.md` §7 (Extract vor dem Split, Bestellart-Frage,
Server-Hinweis, Kombi-Hinweis, Merken?, Zettel als globaler Knoten) und auf E6 geändert (kalt durchstellen) und E25.
**Nachgezogen in Phase 5** (`leitplanken.md` §4): V17 (Ausgang zum Zettel auch bei Fehler oder Zeitüberschreitung
einer Prüfung, in „Gerichte aufnehmen" und „Lieferung"), V18 (Notfall-Agent wie in A), E26 (gesperrte Nummern
werden vor dem Abheben abgelehnt; Flut-Bremse je Restaurant).

Unterschied zu A in einem Satz: **A** nimmt alles in einem flexiblen Aufnahme-Knoten auf; **B** trennt
**Gerichte → Bestellart → Zweig (Abholung / Lieferung)**, jeweils mit optionaler Wunschzeit (Vorbestellung).

---

## 1. Bild (Mermaid)

Stand 2026-12-02 nach Phase 4: um die Knoten aus `texte.md` §7 ergänzt (V3–V11). Alles nach „Angebot geprüft" ist
dieselbe Kette wie in `ablauf.md` und hier nur verkürzt gezeichnet.

```mermaid
flowchart TD
    WH{{"Vor dem Abheben (Inbound-Webhook)"}}:::server
    WH -->|"Nummer gesperrt (E26) ODER KI aus ODER zu"| REJECT([Gar nicht abheben]):::ende
    WH -->|"Tablet offline ODER Flut-Bremse"| NOTFALL(["Notfall-Agent wie in A<br/>(V18, höchstens 2 min)"]):::transfer
    WH -->|"KI an & offen"| ANSAGE

    ANSAGE["KI-Ansage S1<br/>fester Satz"]:::ansage
    ANSAGE -->|Always| GERICHTE

    GERICHTE["Gerichte aufnehmen (Subagent, F1)<br/>Artikel, Menge, Pflicht-Wahlen,<br/>Kombi/Wunschpizza; Server prüft live"]:::ansage
    GERICHTE -->|"Artikel stehen"| ERFASSEN
    GERICHTE -->|"Prüfung sagt: an einen Menschen<br/>ODER Prüfung scheitert (V17)"| MENSCHKETTE
    GERICHTE -.->|"will nicht mehr"| ENDE_LEER

    ERFASSEN["Bestellart erfassen (Extract)<br/>pickup / delivery / unclear"]:::split
    ERFASSEN --> ART

    ART{"Bestellart?"}:::split
    ART -->|"pickup"| ABH
    ART -->|"delivery"| LIEF
    ART -->|"sonst"| FRAGE

    FRAGE["Bestellart-Frage<br/>fester Satz: &quot;Möchten Sie abholen,<br/>oder sollen wir liefern?&quot;"]:::ansage
    FRAGE -->|"abholen"| ABH
    FRAGE -->|"liefern"| LIEF
    FRAGE -.->|"will nicht mehr"| ENDE_LEER

    ABH["Abholung-Zweig (conversation)<br/>Name; Nummer nur wenn nicht<br/>übermittelt; optional Wunschzeit"]:::ansage
    LIEF["Lieferung-Zweig (Subagent, F2+F3)<br/>Adresse / bekannter Ort / gemerkte Adresse;<br/>Name; Nummer wenn nötig; optional Wunschzeit"]:::ansage

    ABH -.->|"&quot;doch liefern&quot;"| LIEF
    LIEF -.->|"&quot;doch abholen&quot;"| ABH
    ABH -->|"vollständig"| RECHNE
    LIEF -->|"vollständig"| RECHNE
    LIEF -->|"Prüfung sagt: an einen Menschen<br/>ODER Prüfung scheitert (V17)"| MENSCHKETTE
    ABH -.->|"will nicht mehr"| ENDE_LEER
    LIEF -.->|"will nicht mehr"| ENDE_LEER

    RECHNE["Angebot rechnen (Server)<br/>Wartesatz S7"]:::server
    RECHNE --> PRUEF

    PRUEF{Angebot geprüft}:::split
    PRUEF -->|"Server weg / Zeitlimit"| MENSCHKETTE
    PRUEF -->|"an einen Menschen, mit Grund"| HINWEIS_UEB
    PRUEF -->|"Kombi wäre günstiger (einmal)"| KOMBI
    PRUEF -->|"gültig"| REST
    PRUEF -->|"sonst: fehlt / passt nicht"| HINWEIS

    HINWEIS["Server-Hinweis S5"]:::ansage
    HINWEIS -->|Always| ERFASSEN
    HINWEIS_UEB["Server-Hinweis S5<br/>vor der Übergabe"]:::ansage
    HINWEIS_UEB -->|"Skip Response"| MENSCHKETTE
    KOMBI["Kombi-Hinweis S4"]:::ansage
    KOMBI -->|"ja / nein"| RECHNE
    KOMBI -.->|"will nicht mehr"| ENDE_LEER

    REST["Zusammenfassung S2 → Merken? S6 →<br/>Anlegen → Abschluss S9<br/>(identisch zu Variante A;<br/>&quot;ändern&quot; führt zu Bestellart erfassen)"]:::server
    REST -.->|"will nicht mehr"| ENDE_LEER
    REST -->|"Anlegen gescheitert"| MENSCHKETTE

    ENDE_LEER([Ende ohne Bestellung S10]):::ende

    MENSCHKETTE["Rückruf-Zettel = GLOBALER Knoten (eng), S11<br/>→ Rückrufnummer? → S29 bzw. S30 →<br/>kalt durchstellen (SIP REFER) an zweite Nummer<br/>ohne Zettel trotzdem durchstellen (S30, E22)"]:::global
    MENSCHKETTE --> ENDE_UEB([KI verlässt den Anruf /<br/>Durchstellen gescheitert: S14 bzw. S15]):::ende

    classDef ansage fill:#dbeafe,stroke:#1d4ed8,color:#0b2a6b;
    classDef server fill:#dcfce7,stroke:#15803d,color:#052e16;
    classDef split fill:#fef9c3,stroke:#a16207,color:#422006;
    classDef global fill:#fae8ff,stroke:#a21caf,color:#4a044e;
    classDef transfer fill:#ffedd5,stroke:#c2410c,color:#431407;
    classDef ende fill:#f1f5f9,stroke:#475569,color:#0f172a;
```

Gepunktete Kanten = Abbruch („will nicht mehr", L2) **und** die **Quer-Kanten zwischen den Zweigen**
(Bestellart-Wechsel). Diese Quer-Kanten sind in B **Pflicht** — ohne sie bliebe der Gast im falschen Zweig
hängen (`best-practices.md` §„Beware of rigid conversation flows", Beispiel „caller changes their mind").

---

## 2. Knoten im Einzelnen (nur die B-eigenen; Rest = identisch zu `ablauf.md`)

| Name | Retell-Knotentyp | Was passiert | Ausgänge (Bedingung → Ziel) | Beleg |
|---|---|---|---|---|
| **Gerichte aufnehmen** | **subagent** (F1) | Nimmt **nur die Artikel** auf (Menge, Pflicht-Wahlen, Kombi, Wunschpizza) und prüft sie live; sagt `say` wörtlich. Nennt der Gast schon Bestellart, Adresse oder Namen, merkt sie es sich, fragt hier aber nicht. Lehnt Rabatt/Ausnahme ab, bietet erst auf Nachdruck an zu verbinden. | Gleichung `check_next == hand_to_human` → Zettel · Gleichung `check_status == failure` → Zettel (V17) · „Artikel stehen" → Bestellart erfassen · „will nicht mehr" → Ende | `subagent-node.md`; FA-01 Schritt 5/6; E13/E17/E18; L2–L4; `texte.md` §3 B |
| **Bestellart erfassen** | **extract_dynamic_variables** (neu, V7) | `order_type` = pickup / delivery / unclear; Adresse oder Ort genannt = delivery. | → Bestellart? | `extract-dv-node.md`; `transition-condition.md` (Gleichungen nur über Variablen) |
| **Bestellart?** | **logic split** | Verzweigt ohne zu sprechen. | pickup → Abholung · delivery → Lieferung · sonst → Bestellart-Frage | `logic-split-node.md`; FA-01 Schritt 3 |
| **Bestellart-Frage** | conversation, **Static Sentence** | „Möchten Sie abholen, oder sollen wir liefern?" (gleicher Wortlaut wie im A-Prompt). | abholen → Abholung · liefern → Lieferung · will nicht mehr → Ende | `conversation-node.md`; FA-01 Schritt 3 (Wortlaut → K4) |
| **Abholung-Zweig** | conversation | Name (immer), Rufnummer nur wenn nicht übermittelt (`caller_number_known`), keine Adressfrage, Wunschzeit nur wenn genannt (Tag als Kennwort, E24). | „vollständig" → Angebot rechnen · „doch liefern" → Lieferung · „will nicht mehr" → Ende | `conversation-node.md`; FA-01 3a/3b; L2 |
| **Lieferung-Zweig** | **subagent** (F2, F3) | Erst Stammgast-Prüfung (nur mit übermittelter Nummer, E21; nur Satz und Kennung, Straße ohne Hausnummer nach E25), sonst Adresse oder bekannter Ort prüfen; Name; Nummer wenn nötig; Wunschzeit wenn genannt. Adresse/Zone kommen **vom Server**. | Gleichung `hand_to_human` → Zettel · Gleichung `check_status == failure` → Zettel (V17) · „vollständig" → Angebot rechnen · „doch abholen" → Abholung · „will nicht mehr" → Ende | `subagent-node.md` (ein Gesprächsknoten ruft keine Werkzeuge, `conversation-node.md`); `funktionen.md` §5 Punkt 2; Regel 5 |
| **Server-Hinweis (zurück)** | conversation, Static Sentence `{{quote_say}}` | wie A, führt aber zurück zu **Bestellart erfassen**, damit der Gast im richtigen Zweig landet. Kostet bei reinen Zeit-/Zonenproblemen einen Zusatz-Schritt (B-Rigidität, §3). | Always → Bestellart erfassen | `texte.md` S5; `logic-split-node.md`; L6 |

**Identisch zu Variante A** (gleiche Zeile, gleicher Beleg wie in `ablauf.md`): *Vor dem Abheben*, *KI-Ansage*,
*Angebot rechnen*, *Angebot geprüft*, *Server-Hinweis (Übergabe)*, *Kombi-Hinweis*, *Zusammenfassung*,
*Merken-Prüfung*, *Merken?*, *Antwort festhalten*, *Bestellung anlegen*, *Anlegen geprüft*, *Zusammenfassung neu*,
*Abschluss*, *Ende ohne Bestellung*, *Rückruf-Zettel = Mensch gewünscht (global)* und die **Durchstell-Kette: Rückrufnummer
vor dem Durchstellen prüfen, S29 bzw. S30, kalt per SIP REFER (E6 geändert, E22, V9, V15)**. „ändern" aus den Zusammenfassungen führt in B zu *Bestellart erfassen*. Die
Server-Funktionen sind **dieselben** — B ändert nur die **Reihenfolge der Fragen**, nicht die Hände. Texte:
`texte.md` §3 Variante B.

---

## 3. Wie B mit schwierigen Gästen umgeht (ehrlich)

| Situation | Was in B passiert | Beleg / Risiko |
|---|---|---|
| **Alles in einem Satz** („2 Pizza Salami, liefern Teststr. 5, Name Testkund") | *Gerichte aufnehmen* nimmt die Pizzen; *Bestellart erfassen* erkennt die Adresse → Lieferung; der *Lieferung-Zweig* sieht Adresse+Name schon gefüllt und fragt **nichts** mehr nach → weiter zu *Angebot rechnen*. **Aber:** das Transitionsmodell kann pro Gast-Antwort **nur einen** Knotenwechsel machen; schlimmstenfalls braucht B **eine Antwort mehr** als A. | `best-practices.md` §„caller provides both details at once" (genau dieser Effekt) |
| **Bestellart-Wechsel mittendrin** („doch lieber abholen") | Die **Quer-Kanten** ABH↔LIEF fangen das ab; ohne sie säße der Gast fest. | `best-practices.md` §„caller changes their mind"; in B als Pflicht-Kanten gezeichnet |
| **Pflicht-Wahl vergessen / Artikel-Problem** | *Angebot rechnen* meldet den Grund; die KI liest ihn als festen Satz vor (*Server-Hinweis*, S5) → zurück über *Bestellart erfassen* in den passenden Zweig. | `logic-split-node.md`; `extract-dv-node.md`; E17; `texte.md` S5 |
| **Lieferung außerhalb Gebiet / unter Mindestwert** | Server meldet es; die KI liest den Satz des Servers vor (S5); der Gast kann über die Quer-Kante auf Abholung wechseln. | Regel 5; FA-01 |
| **Vorbestellung** | Wunschzeit ist ein **Feld im Zweig**, kein dritter Hauptzweig (FA-01 3b). Die KI nennt Tag als Kennwort plus Uhrzeit, das Datum rechnet der Server (E24, `funktionen.md` F4). Server prüft Betrieb zur Zeit; kein Betrieb (3b-i) → Grund zurück, neue Zeit oder Ende. Weiter als eine Woche im Voraus → Rückruf-Zettel (E24). | FA-01 3b/3b-i |

**Vorteile von B** (gegen A): vorhersehbarer Pfad, **kleinere Prompts je Knoten** (weniger Kontext pro
Schritt, `best-practices.md` §„Keep it simple"), leichter einzeln zu testen und zu debuggen.
**Risiko von B** (gegen A): mehr Knoten und Kanten = mehr Stellen, an denen das Transitionsmodell falsch
abbiegt; Gäste, die frei sprechen oder umschwenken, kosten eher einen Extra-Schritt; jeder zusätzliche
Übergang senkt die Trefferquote des Transitionsmodells (`best-practices.md` §„Limit transition choices").
Genau diesen Trade-off misst der Vergleichs-Testplan (`vergleich-testplan.md`), statt ihn zu raten (L6).

---

## 4. Was in der Doku nicht belegt ist

- Ob B in der Praxis wirklich den „einen Schritt mehr" kostet, ist aus der Doku nur als **Mechanik** belegt
  (ein Knotenwechsel je Antwort), nicht als Häufigkeit. *Prüfweg:* Simulation (Phase 6), Fälle „alles in einem
  Satz" und „Bestellart-Wechsel" in `vergleich-testplan.md`.
- ~~Lieferung-Zweig als conversation oder subagent~~: beantwortet in Phase 3. Er ist ein **Subagent**, weil F2 und
  F3 dort laufen und ein Gesprächsknoten keine Werkzeuge ruft (`conversation-node.md`; `funktionen.md` §5 Punkt 2).
- Der zusätzliche Extract-Knoten „Bestellart erfassen" (V7) ist ein weiterer Übergang. Ob er die Quote von B senkt,
  zeigt erst die Simulation (Phase 6).
