# 0067 · Telefonweg: Rufumleitung auf eine Twilio-Nummer, per SIP-Trunk zu Retell

- **Status:** vorgeschlagen; Punkt 2, §4 und §4a angenommen (Sirat 2026-12-17)
- **Datum:** 2026-12-01 (Teilannahme 2026-12-17)
- **Stufe:** [STACK] — ergänzt die Voice-Zeile in Briefing §4 (Retell hinter `VoiceProvider`) um die Telefonie-Strecke davor und die Entscheidung vor dem Abheben (§4a). Berührt die [FEST]-Punkte 9 (Voice kaufen), 10 (Overflow-Modus), 14 (feste KI-Ansage), 15 (Stammkunde nur per Rufnummer), 18 (Fallback: Telefon klingelt normal durch) und 21 (nie wegen Minuten ablehnen, jede Minute einem Restaurant zuordnen) **in ihrem Sinn**, ändert keinen. **Keine [FEST]-Entscheidung wird neu aufgemacht.** Zu Punkt 18 gibt es eine Rückfrage (F4), weil der Wortlaut nach einer Umleitung nicht mehr wörtlich trägt.
- **Entschieden von:** Sirat — E6/E20/E22 (2026-12-02) und Teile von F5 (2026-12-01); die Entscheidung vor dem Abheben samt Notfall-Durchstellen, Feld `webhook_decision` und Weg 1 (Zuordnung über die Agent-ID mit Rolle) am 2026-12-17 (AP-240, AP-239). Entwurf `architect`.
- **Stand 2026-12-17:** Punkt 2 und §4 nach E6/E20/E22 nachgezogen, §4a „Entscheidung vor dem Abheben“ aufgenommen (statt eigenem ADR, weniger Doku). **Die Teilannahme deckt:** die Zuordnung über die Agent-ID mit Rolle (Weg 1) und die Entscheidung vor dem Abheben. **Offen bleiben** (kein Blocker für den Code, als Qn/Anwaltsfragen geführt): die förmliche Wahl zu F1/F2/F3 und damit die Annahme des ganzen ADR, die Rechtsfragen (Q100/Q101, AVV/DPA, Drittland, TKG), Q15/Q83 (ablehnen statt durchstellen) und die `to_number`-Gegenprobe, bis die Nummern je Restaurant gespeichert sind (K36). Geschäftliches steht nur im Business Brain (Vault), hier der Verweis.

## Anlass

Der Bau des Anrufmanagers KI beginnt ([AP-192](../arbeitspakete/AP-192-anrufmanager-ki.md), Klärung in [AP-194](../arbeitspakete/AP-194-voice-entscheidungen.md)). Die Scheibe V2 (Retell-Ereignisse, Zuordnung zum Restaurant) hängt an diesem ADR.

Briefing §5.4 sagt nur: Die Restaurant-Nummer wird per **Rufumleitung bei Nichtmelden** „auf die Nummer der Voice-Plattform“ geleitet. Woher diese Nummer kommt, steht nirgends. Twilio taucht im Repo nur in Q51 (Kontoinhaber) und im Testprotokoll zu AP-001 auf, nicht als Entscheidung und nicht als Unterauftragsverarbeiter. Stand der Einrichtung: Vault, `outputs/fluvo/technik/Twilio-Retell Einrichtung — Anleitung.md`.

**Stand heute:** SIP-Trunk und Nummer lassen sich noch nicht anlegen; Grund und Stand im Vault (`log.md`, 2026-11-30 und 2026-12-01).

ADR 0014 verlangt für jedes externe Konto Sirats Entscheidung und einen Eintrag in `open-questions.md`. Dieser ADR holt das für Twilio nach und hält Retell als Unterauftragsverarbeiter fest, der dort ebenfalls noch fehlt.

**Was belegt ist:** Am Pilot-Anschluss kommt die Anrufernummer bei einer Umleitung an — aber **nur mit einem Handy als Ziel geprüft** (Q1, Testprotokoll AP-001, Termin 2026-09-25). Ob Retell sie als `from_number` genauso anzeigt, ist offen (AP-001 Stufe 2).

---

## Entscheidung (Vorschlag)

1. **Zielbild für den Piloten: Weg (a).** Das Restaurant leitet bei Nichtmelden (und ggf. bei Besetzt) **beim Netzbetreiber** auf eine **deutsche Ortsnetznummer bei Twilio** um. Twilio stellt den Anruf über einen **Elastic SIP Trunk** an Retell durch. Retell ist die einzige Telefon-Seite, die unser Code kennt.
2. **Eine Twilio-Nummer je Restaurant, an der fest der Notfall-Agent des Restaurants hängt (E20, E22).** Keine gemeinsame Nummer für mehrere Restaurants. Die Zuordnung Anruf → Restaurant läuft über die Retell-Agent-ID mit Rolle (`order`/`fallback`) in `voice_agents` (Weg 1, E20), nicht über die Rufnummer. Die Gegenprobe über `to_number` ist vorgesehen, entfällt aber, bis die Nummern je Restaurant gespeichert sind (K36).
3. **Twilio ist reine Durchleitung und kommt im Code nicht vor.** Kein Twilio-SDK, kein Twilio-Webhook, kein Twilio-Schlüssel im Programm. Eingerichtet wird von Hand in der Twilio-Konsole.
4. **Übergang, solange Twilio blockiert ist:** Agent, Funktionen und Webhooks werden über den **Web-Call im Retell-Dashboard** getestet. Dafür braucht es keine Nummer. Ob zusätzlich eine **direkt bei Retell gekaufte Übergangsnummer** genutzt wird, entscheidet Sirat (F2).
5. **Weg (d) bleibt Rückfall**, wenn Twilio scheitert (Bundle abgelehnt) oder der Anwalt ein Modell verlangt, bei dem das Restaurant selbst Vertragspartner des Nummernanbieters ist. Weg (c) Portierung wird für den Piloten verworfen.

**Alles steht unter Sirats Freigabe.**

---

## 1 · Betrachtete Wege

Bewertet nach vier Punkten: Kommt die Anrufernummer an (Q1)? Wie viel Rechts- und Regulatorik-Aufwand? Was passiert, wenn wir ausfallen? Wie stark hängt es am Adapter `VoiceProvider` (Regel 10)?

### (a) Twilio-Nummer + Elastic SIP Trunk zu Retell — **empfohlen**

| Punkt | Bewertung |
|---|---|
| **Anrufernummer (Q1)** | Bei Umleitung beim Netzbetreiber, nicht im Router, kommt sie an (Vault-Recherche §2, Praxistest nur mit Handy). Twilio reicht sie per SIP an Retell weiter. Dass Retell sie dann als `from_number` zeigt, ist **ungeprüft** (AP-001 Stufe 2). Den SIP-Header `Diversion` (ursprünglich gewählte Nummer) zeigt Retell im Webhook **nicht** (Vault §4, Retell-Community-Beitrag). Wir brauchen ihn nicht, weil jede Nummer genau einem Restaurant gehört. |
| **Recht und Regulatorik** | Deutsche Ortsnetznummern gibt Twilio nur gegen ein **Regulatory Bundle** vom Typ Business: Gewerbeanmeldung oder Registerauszug, Adresse im Vorwahlbereich (kein Postfach), Steuernummer oder USt-IdNr. mit Finanzamt-Nachweis (Twilio-Länderseite, im Vault abgerufen 2026-11-27 und 2026-11-30). Prüfung meist bis 3 Werktage, Zuweisung der Nummer nochmals bis 3 Werktage. Twilio verlangt, dass das Bundle den **tatsächlichen Endnutzer** abbildet, und prüft das nach. Auf wen das Bundle läuft, ist offen (Abschnitt 5). Dazu die TKG-Frage (§ 5 TKG, Anwalt). |
| **Ausfall** | Das Restaurant-Telefon klingelt immer zuerst normal, die Umleitung greift erst nach der eingestellten Zeit. Fallen Twilio, Retell oder fluvo aus, erreicht der Anrufer **nach** der Wartezeit keine KI. Was er dann hört (Besetzt, Ansage, Abbruch), ist **ungeprüft**. Fällt nur fluvo aus, nimmt Retell noch ab, die Funktionsaufrufe scheitern, es entsteht keine Bestellung. Der Agent muss das als Übergabe an einen Menschen behandeln. |
| **Adapter** | Gering. Twilio ist reine Leitung bis Retell. Ein Wechsel auf Weg (d) ist Konsolen-Arbeit plus neuer Nummer-Import in Retell, **kein Code**. |
| **Bewegliche Teile** | Ein externes Konto mehr (Twilio), kein neuer Dienst in unserem Deployment. |

### (b) Nummer direkt bei Retell kaufen

| Punkt | Bewertung |
|---|---|
| **Anrufernummer (Q1)** | Bei direktem Anruf vermutlich ja, **ungeprüft**. Bei Umleitung hängt alles daran, ob es eine **deutsche** Nummer ist. |
| **Recht und Regulatorik** | Welche Länder und Preise Retell anbietet, ist **ungeprüft** (Vault, `log.md` 2026-12-01). Gibt es nur Auslandsnummern, ist das für den Piloten ungeeignet: Eine Umleitung ins Ausland kostet das Restaurant Auslandsminuten, manche Anbieter sperren sie (Testprotokoll AP-001, Stufe 1). Ob eine deutsche Retell-Nummer ebenfalls einen Ortsnetz-Nachweis braucht: **ungeprüft**. |
| **Ausfall** | Wie (a). |
| **Adapter** | Am geringsten, alles liegt bei Retell. Dafür fester an Retell gebunden: Ein Wechsel der Voice-Plattform nimmt die Nummer mit, und das Restaurant müsste seine Umleitung neu tippen. |
| **Wofür taugt es** | Als **Übergang** für echte Testanrufe von Sirat, ohne Kundendaten. Nicht als Pilotnummer, solange die Punkte oben offen sind. |

### (c) Portierung der Restaurant-Nummer

| Punkt | Bewertung |
|---|---|
| **Anrufernummer (Q1)** | Immer sauber (Vault-Recherche §5). |
| **Recht und Regulatorik** | Deutsche Ortsnetznummern lassen sich zu Twilio portieren, Mobilnummern nicht. Nötig: Portierungsauftrag (nicht älter als 30 Tage), Regulatory Bundle, letzte Telefonrechnung, bei Nummernblöcken alle Nummern. Dauer bis 2 Wochen, Gebühr 3 $ je Nummer, Portierungspause 19.12.2026–04.01.2027 (Twilio Porting Guidelines DE, im Vault abgerufen 2026-11-27). fluvo würde Anbieter der **Hauptnummer** des Restaurants. Zur TKG-Frage: Vault Q21. |
| **Ausfall** | Am schlechtesten. Fällt die Strecke aus, ist die Hauptnummer tot. Das widerspricht dem Sinn von [FEST 18]. |
| **Adapter** | Hoch. „Erst klingelt das Restaurant, dann die KI“ ginge nur mit eigener Anrufsteuerung bei Twilio. Dann stünde Twilio im Code (Webhooks, Anrufsteuerung) und bräuchte einen eigenen Adapter. |
| **Weiteres** | Hohe Verkaufshürde, schwer umkehrbar, Lock-in. **Verworfen für den Piloten.** |

### (d) Anderer deutscher SIP-Anbieter

| Punkt | Bewertung |
|---|---|
| **Anrufernummer (Q1)** | Wie (a), **ungeprüft** je Anbieter. |
| **Recht und Regulatorik** | Der Engpass ist die **Kompatibilität mit Retell**, nicht das Angebot (Vault, `log.md` 2026-11-27, Web-Recherche): easybell — Eingang per IP-Freigabe mit Retell in einem Forum berichtet; sipgate trunking — arbeitet mit Registrierung, laut Retell-Support ohne Brücke (z. B. jambonz) nicht kompatibel; Telnyx — von Retell direkt unterstützt, Standort Frankfurt; DIDWW — offizielle Retell-Anleitung, deutsche Anforderungen laut eigener Seite nur der Name (Widerspruch zu Twilio, **unbestätigt**). Öffentliche Preise easybell/sipgate trunking ab 0–2 €/Monat netto (Stand Okt./Nov. 2026 laut Vault, **zu prüfen**). Vorteil: Bei einem deutschen Anbieter kann das **Restaurant selbst Vertragspartner** sein (Agenturmodell). Zur TKG-Frage: Vault Q21. Bei Twilio geht das nicht, Kunde ist immer der Kontoinhaber (Twilio-AGB, im Vault geprüft 2026-10-12). |
| **Ausfall** | Wie (a). |
| **Adapter** | Wie (a), kein Code. |
| **Wofür taugt es** | **Rückfall**, falls Twilio scheitert oder der Anwalt das Agenturmodell verlangt. Kein Vergleich auf Verdacht (Vault Q21: erst Anwalt und BNetzA, dann gegebenenfalls Anbieterwahl). |

### Warum (a)

- Die Anleitung ist geschrieben, Retell beschreibt den Weg selbst (Retell-Doku „Connect a Twilio number“, im Vault abgerufen 2026-11-27).
- Die Ortsnetznummer ist mit Bundle sicher zu bekommen. Twilio akzeptiert seit 09/2025 Gewerbeanmeldung und Einzelunternehmer (Vault, `log.md` 2026-11-27).
- Twilio bleibt außerhalb des Codes. Ein Wechsel zu (d) kostet keinen Umbau.
- Die Umleitung bleibt beim Restaurant und ist jederzeit umkehrbar (`#61#`). Das hält [FEST 18] im Sinn und die Verkaufshürde niedrig.

---

## 2 · Übergang, solange Twilio blockiert ist

- **Web-Call im Retell-Dashboard** (Vault, `outputs/fluvo/experiment/Retell-Testanleitung.md`). Keine Nummer, kein neues Konto. Damit lassen sich V1 bis V4 vorführen (AP-192 sieht genau das vor). **Grenze:** Ein Web-Call liefert keine Anrufernummer. Er prüft deshalb immer den Weg „keine Nummer“. Ob man im Web-Call eine Test-Rufnummer mitgeben kann, ist **ungeprüft**.
- **Retell-eigene Übergangsnummer (F2):** würde echte Telefonanrufe, Latenz über das Telefonnetz und den Weg „Nummer vorhanden“ prüfen. Offen sind Land, Preis und Regulatorik. Nur für Testanrufe von Sirat, nie für Kunden des Piloten. Die Umleitung des Piloten wird erst auf die Twilio-Nummer gelegt, damit das Restaurant nur einmal umstellen muss.
- **Code bleibt gleich.** Der Adapter ordnet Anrufe über die **Retell-Agent-ID** zu, nicht über die Nummer (Abschnitt 4). Ein Wechsel von Web-Call über Übergangsnummer zur Twilio-Nummer ändert dann nichts im Code.

---

## 3 · Prüfung gegen Regeln und Prüfliste

| Punkt | Ergebnis |
|---|---|
| 1 · Monolith, eine DB, ein Deployment | Eingehalten. Twilio und Retell sind externe Dienste, kein neuer Prozess bei uns. |
| 2 · Modulgrenze | Unberührt. Alles Anbieterspezifische bleibt in `modules/voice/providers/retell/`. |
| 3 · Ein Eingang | Unberührt. Der Anruf endet wie geplant in `create_order` → `createOrder`. |
| 5 · Gehirn vs. Hände | Eingehalten. Ob die KI rangeht (an/aus, Öffnungszeit) und welcher Kunde passt, entscheidet Code. Die Rufnummer für die Kundensuche kommt nie vom LLM (Abschnitt 4). |
| 6 · Mandantentrennung | Zuordnung Anruf → Restaurant vor dem Tenant-Kontext, über einen global eindeutigen Schlüssel, ohne RLS zu umgehen (Muster wie ADR 0024, Punkt 6). Eine Nummer je Restaurant. |
| 7 · Internetausfall (Küche, Bon) | Unberührt. Die KI-Telefonie braucht Internet, das ist in [FEST 18] so vorgesehen. Zum Wortlaut „klingelt normal durch“ siehe F4. |
| 8 · Kein Audio, keine Personendaten in Logs | Aufzeichnung bei Retell **und** im Twilio-Trunk aus (Abschnitt 5). Rufnummer nie in Logs oder URLs. |
| 10 · Anbieter hinter Adaptern | Retell hinter `VoiceProvider`. Twilio braucht keinen Code-Adapter, weil es im Code nicht vorkommt. Seine Austauschbarkeit liegt in der Konfiguration (Weg d). |
| Prüfliste 8 · bewegliche Teile | +1 externes Konto (Twilio), +1 Nummer je Restaurant, +1 Konsolen-Einrichtung je Restaurant. Kein neuer Code-Baustein. |

---

## 4 · Folgen für den Code

**Twilio kommt im Code nicht vor — Begründung.** Beim Elastic SIP Trunking schickt Twilio den Anruf nur per SIP an `sip:sip.retellai.com` (Retell-Doku, im Vault abgerufen 2026-11-27). Twilio ruft dabei keinen Webhook bei uns auf, und wir rufen keine Twilio-API auf. Alles, was unser Server sieht, kommt von Retell. Damit gibt es nichts zu kapseln. Ein `TelephonyProvider` (in Q15 erwähnt) wird erst nötig, wenn einer dieser Fälle eintritt — dann neuer ADR:
- fluvo schaltet die KI selbst (Variante Y in FA-13, nach dem Piloten),
- fluvo kauft Nummern oder legt Bundles automatisch beim Onboarding an,
- fluvo liest die Twilio-Kosten je Minute maschinell aus (Q9),
- Portierung (Weg c), die eine eigene Anrufsteuerung braucht.

**Zuordnung Anruf → Restaurant.** Über die **Retell-Agent-ID mit Rolle** (`order`/`fallback`; je Restaurant und Rolle höchstens ein nicht widerrufener Agent, ADR 0068), nicht über die Rufnummer. Gründe: Der Web-Call hat keine Nummer; die Nummer wechselt im Übergang; die ID vergibt Retell. Die Tabelle `voice_agents` trägt `tenant_id`, der Schlüssel ist global eindeutig, der Lookup läuft eng und ohne `BYPASSRLS` (Skill `fluvo-voice`: „Agent-/Nummern-ID → Tenant“). Die `to_number`-Gegenprobe ist vorgesehen, entfällt bis zur gespeicherten Soll-Nummer je Restaurant (K36); erkennt sie später eine falsche Nummer, meldet sie `server.voice_number_mismatch` (ADR 0060). Ob Retell die Agent-ID in jedem Webhook und jedem Funktionsaufruf mitliefert, ist beim Bau an der **aktuellen** Retell-Doku zu prüfen.

**Anrufernummer im Adapter.** Der Retell-Adapter liest die Anrufernummer (bei Retell nach heutigem Stand `from_number`; Feldname und Format beim Bau an der Doku prüfen) und gibt sie als `caller_phone: string | null` im `VoiceEvent` weiter. `null` heißt „keine Nummer“. Das gilt für:
- Web-Call (keine Nummer),
- unterdrückte Nummer („anonymous“ oder leer; Vault erwartet „anonymous“, **ungeprüft**),
- die eigene Nummer des Restaurants (Umleitung im Router statt beim Netzbetreiber, Vault-Recherche §2). Daraus darf nie ein Kundeneintrag entstehen. Dafür braucht der Code die Hauptnummer des Restaurants in der Tenant-Konfiguration (Kandidat Q104).

Der Adapter wertet **nur** dieses eine Feld aus, keine anderen SIP-Kopfzeilen. Bei unterdrückter Nummer gilt das Recht des Anrufers (§ 15 TDDDG, Vault-Recherche §2). Felder, die die Nummer trotz Unterdrückung tragen könnten, liest fluvo nie.

**`get_customer_by_phone`.**
- Die Rufnummer für die Suche kommt **aus dem Anruf** (vom Server, über die Anruf-ID), **nie** als Argument vom LLM. Sonst könnte ein Anrufer eine fremde Nummer nennen und sich Name und Adresse eines anderen Kunden vorlesen lassen. Das passt zu [FEST 15] und zur genauen Übereinstimmung aus ADR 0066 (F8). Zur Bestätigung → Kandidat Q105.
- `caller_phone = null` → Funktion antwortet „kein Stammkunde“, die KI fragt normal weiter (Skill `fluvo-voice`). Nennt der Anrufer eine Nummer, geht sie nur als Kontaktnummer in die Bestellung, nicht in eine Suche.
- `voice_calls` speichert **keine** Rufnummer, nur Anruf-ID, Dauer, Ergebnis (Briefing §5.2, Datensparsamkeit §6).

**Q93 (Ortsvorwahl).** Alle vier Wege liefern die volle Nummer, vermutlich im Format `+49…`. Die Annahme tippt dagegen oft ohne Vorwahl. Ohne Ortsvorwahl je Restaurant findet `phone_key` (ADR 0066, F2) beide nicht zusammen. Die Wahl des Telefonwegs ändert daran nichts. Q93 bleibt **vor V4** zu entscheiden. Vorschlag zur Bauform: Der Adapter normalisiert nichts. Er prüft nur mit Zod. Die eine Normalisierung sitzt im Kern (`phone_key`) und nutzt die Ortsvorwahl aus der Tenant-Konfiguration, für Hand und Telefon gleich.

**Was sonst nur Konfiguration ist (kein Code):**
- Termination im Twilio-Trunk (Retell → Twilio). Retell verlangt sie. Gebraucht wird sie für Weiterleitungen (Q4). Leitet die KI an die umgeleitete Restaurantnummer zurück, droht eine Schleife (Testprotokoll D4; Vault-Ableitung, ungeprüft).
- Länderfreigaben im Twilio-Konto nur auf Deutschland (Schutz gegen Gebührenbetrug; Vault-Ableitung).
- Gleichzeitige Anrufe: Twilio begrenzt laut Testprotokoll nicht, Retell hat ein Konto-Limit (Wert **ungeprüft**). Der Anschluss des Restaurants ist ebenfalls unbekannt (D2).
- KI aus / außerhalb der Öffnungszeit: Der Server entscheidet das vor dem Abheben im Webhook `call_inbound` und antwortet mit dem Notfall-Agenten, der zur zweiten Nummer durchstellt (§4a). Der Weg aus Q15 (Tastencode, Variante X) bleibt daneben als Mittel des Restaurants.

---

## 4a · Entscheidung vor dem Abheben (`call_inbound`)

Aufgenommen 2026-12-17 (AP-240, AP-239) statt eines eigenen ADR. Retell fragt den Server vor dem Abheben (`call_inbound`). Der Server prüft Quelle und Signatur über den rohen Body, ordnet über die Agent-ID zu (§4) und entscheidet dann **deterministisch** (Regel 5), nie das LLM.

**Feste Reihenfolge je Anruf:**
1. **Sperre** (K38) — Naht, leere Stelle bis V10.
2. **KI nicht aktiv / nicht gebucht** (Schalter aus V6, AP-236).
3. **außerhalb der Öffnungszeit** (`checkOpeningState`; beantwortet E5/Q83).
4. **Tablet nicht erreichbar** (`isIntakeDeviceReachable`, 2 min, AP-230).
5. **Flut-Bremse** — höchstens 5 gleichzeitige Bestell-Anrufe je Restaurant, prozesslokal (ADR 0036), gezählt beim Wählen des Bestell-Agenten, frei bei `call_ended`, Verfall nach 10 min, je Restaurant getrennt. Lehnt nie wegen Minuten ab ([FEST 21]).
6. **sonst Bestell-Agent** mit den Angaben des Restaurants.

**Antwortform:**
- Gewählt wird immer ein Agent über `override_agent_id`, **nie** `agent_override`. `custom_sip_headers` werden nie gelesen, gespeichert oder geloggt.
- **Fälle 2–5 → Notfall-Agent** (Rolle `fallback`), der den festen KI-Satz S16 sagt und zur zweiten Nummer durchstellt (ADR 0068).
- **Neu zu E5/E20:** Auch bei „KI aus“ (Fall 2) und „geschlossen“ (Fall 3) antwortet der Server mit dem **Notfall-Agenten**, statt abzulehnen. Grund: Ist die Rufumleitung beim Anbieter noch aktiv, legt Retell bei `reject` auf, und der Anrufer erreicht niemanden. Das Verhalten ist an **einer** Stelle auf „ablehnen“ umstellbar; Q15/Q83 bleiben offen.
- **Fehler, unlesbarer Inhalt oder Frist (1 s) → leere Antwort** `{"call_inbound":{}}` mit 200. Dann übernimmt der Notfall-Agent, der ohnehin fest an der Nummer hängt (E22). So geht nie ein Anruf verloren.

**Festgehalten:** Die Entscheidung je Anruf (K28) steht als Feld `webhook_decision` an `voice_calls`, **ohne Nummer**. Entdoppelt wird über `provider_call_id`; dieselbe Anruf-ID ergibt dieselbe Antwort.

**Prüfung gegen die Regeln:** kein neuer Dienst und keine neue Warteschlange (die Flut-Bremse lebt im Prozess, ADR 0036); die Entscheidung ist deterministisch (Regel 5); `voice_calls`/`voice_agents` tragen `tenant_id` und RLS (Regel 6); keine Nummer in Feld, Log oder URL (Regel 8); Retell bleibt hinter `VoiceProvider` (Regel 10).

---

## 5 · Datenschutz

**Twilio und Retell sind Unterauftragsverarbeiter** (security.md, ADR 0014). Beide stehen noch nicht in `open-questions.md` (Kandidat Q100).

| Anbieter | Was er sieht | Was abschalten / beachten |
|---|---|---|
| **Twilio** | Anrufernummer, angerufene Nummer, Zeit, Dauer; das Gesprächsaudio läuft in Echtzeit durch. | Aufzeichnung im Trunk aus (ob Standard „aus“: **ungeprüft**). Twilio führt Anruflisten mit Rufnummern (Konsole „Call logs“, Vault-Anleitung). Wie lange und ob löschbar, ist **ungeprüft**. Datenregion und DPA **ungeprüft**. |
| **Retell** | Anrufernummer, Audio in Echtzeit, Transkript, Funktionsargumente (Artikel, Adresse, Name). | Aufzeichnung und Speicherung aus, durch `syncAgent` erzwungen (Skill `fluvo-voice`, Briefing §5.4). Sitz, Datenregion, DPA und weitere Unterauftragsverarbeiter (LLM, Spracherkennung) **ungeprüft**. |

**Kein Audio:** Bei uns kommt nie Audio an, nur Ereignisse und Funktionsaufrufe. Das reicht für „kein Audio speichern“ nur, wenn beide Anbieter ebenfalls nichts dauerhaft speichern. Das ist vor dem ersten echten Anruf in beiden Konten zu prüfen und festzuhalten.

**Drittland:** Der Vault führt den EU-US-Datenschutzrahmen als instabil (Rechts- & Compliance-Landkarte). Briefing §6 verlangt EU-Region, wo möglich. Ob einer der beiden Anbieter eine EU-Verarbeitung zusichert, ist **ungeprüft**.

**Kontoinhaber (Q51):** Die Konten laufen auf fluvo, nicht auf den Piloten. Stand im Vault.

**Auf wen läuft das Regulatory Bundle?** Zwei Möglichkeiten: **A** auf den Piloten, **B** auf fluvo. Abwägung, Unterlagen und bisheriger Stand stehen im Vault (`outputs/fluvo/technik/Twilio-Retell Einrichtung — Anleitung.md`). Im Repo ist das nicht entschieden; Sirat bestätigt oder ändert es (F3).

### Fragen an den Anwalt (gesammelt, nicht beantwortet)

1. **AVV/DPA** mit Twilio und Retell: Reicht der Standard-DPA der Anbieter? Ist Twilio für Verkehrsdaten (Rufnummern, Zeiten) eigener Verantwortlicher statt Unterauftragsverarbeiter?
2. **Drittlandtransfer** für beide Anbieter: Welche Grundlage trägt, wenn der EU-US-Rahmen fällt?
3. **Nummernvergabe und TKG:** Fragen und Einschätzung stehen im Vault (Q21, Anwaltsliste Block A).
4. **Unterlagen für das Regulatory Bundle:** Fragen stehen im Vault (Anwaltsliste).
5. **Anruflisten bei Twilio** mit Rufnummern: Fallen sie unter Auskunft und Löschung (Q10), und wie lange darf Twilio sie halten?
6. **Unterdrückte Nummer:** Bestätigen, dass fluvo nur das übermittelte Nummernfeld nutzt und bei Unterdrückung nach der Nummer fragen darf (§ 15 TDDDG).
7. **Echtzeit-Audio** bei Twilio und Retell ohne Speicherung: Genügt das zusammen mit der KI-Ansage für § 201 StGB und Art. 50 KI-VO, oder braucht es mehr?

---

## 6 · Fragen an Sirat (je mit Empfehlung)

- **F1 · Telefonweg:** Weg (a) Twilio + SIP-Trunk als Zielbild für den Piloten, (d) als Rückfall, (c) verworfen? — **Empfehlung: ja.**
- **F2 · Übergang:** Bis Twilio frei ist, über den Web-Call testen? Zusätzlich eine Übergangsnummer direkt bei Retell kaufen? — **Empfehlung: Web-Call ja. Übergangsnummer nur, wenn Retell eine deutsche Nummer ohne eigenes Bundle anbietet und der Preis klein ist; sonst warten.** Vorher prüfen: Land, Preis, Regulatorik.
- **F3 · Bundle:** auf den Piloten (A) oder auf fluvo (B)? — **Keine Empfehlung von hier**, hängt an der Anwaltsfrage 3; bisheriger Stand im Vault.
- **F4 · [FEST 18] nach der Umleitung:** Der Fallback „das Telefon klingelt normal durch“ trägt nur in diesem Sinn: Das Restaurant-Telefon klingelt immer zuerst. Ist die Umleitung aktiv und fallen wir aus, erreicht der Anrufer nach der Wartezeit niemanden. Bei „KI nimmt alles“ (`*21*`) klingelt das Restaurant gar nicht, ein Ausfall trifft dann jeden Anruf. Ist das so gemeint? — **Empfehlung:** so hinnehmen und als Betriebsregel festhalten: Bei Störung tippt das Restaurant den Notaus (`#21#`, `#61#`, `#67#`, FA-13). Der Wächter (ADR 0060) meldet Sirat eine Störung der KI. Was der Anrufer im Ausfall hört, wird in AP-001 Stufe 2 gemessen.
- **F5 · Stammkunden-Suche:** Nur mit der übermittelten Nummer, nie mit einer genannten? — **Empfehlung: ja** (Abschnitt 4). **Teilantwort Sirat 2026-12-01 (Planfreigabe AP-193):** Bei einem gemerkten Kunden liest die KI nur die Adresse zur Bestätigung vor, nie den Namen; der Name geht gar nicht an die KI. Ob die Suche nur mit der übermittelten Nummer läuft, steht noch zur Entscheidung.

---

## 7 · Offene Punkte als Qn-Kandidaten (**nicht** eingetragen)

Höchste vergebene Nummer in `open-questions.md` ist Q99, die Kandidaten beginnen bei Q100. Jarvis und `doc-updater` tragen sie nach Sirats Entscheidung ein. (Die WhatsApp-Kandidaten aus ADR 0024 sind ebenfalls nicht eingetragen und müssten bei Eintragung nach diesen nummeriert werden.)

- **Q100 · Kandidat — Twilio und Retell als Unterauftragsverarbeiter.** AVV/DPA, Sitz, Datenregion, Speicherung und Aufzeichnung aus, Anruflisten, Eintrag ins Verarbeitungsverzeichnis. Fragen an den Anwalt 1, 2, 5, 7. **Dazu seit 2026-12-17:** die zweite Nummer liegt fest im Notfall-Agenten bei Retell — eigene Frage Q121. **Entschieden von Sirat 2026-12-01 (Planfreigabe AP-196):** (a) Retell signiert mit dem API-Schlüssel des Kontos, ein eigenes Webhook-Geheimnis gibt es nicht; der Schlüssel liegt nur auf dem Server (`FLOVU_RETELL_API_KEYS`, Liste für den Wechsel), nie im Repo oder Log — Webhook-Prüfung und API-Zugang wechseln nur gemeinsam. (b) Retell schickt das bisherige Transkript bei jedem Funktionsaufruf und bei `call_ended` mit, auch bei abgeschalteter Speicherung (Retell-Doku „privacy-disable“, Stand 2026-12-01); bei uns wird es beim Einlesen verworfen, nie gespeichert, nie geloggt (Test). **An den Anwalt zusätzlich:** Reicht „durchleiten und verwerfen“ für das mitgeschickte Transkript? **Wer:** Sirat (AVV), Anwalt, `compliance-guard`.
- **Q101 · Kandidat — Regulatory Bundle und TKG.** Bundle auf den Piloten oder auf fluvo; Einzelheiten im Vault. Fragen an den Anwalt 3, 4. **Wer:** Sirat, Anwalt.
- **Q102 · Kandidat — Übergangsnummer bei Retell.** Gibt es eine deutsche Nummer, was kostet sie, braucht sie einen Nachweis? Nur für Testanrufe ohne Kundendaten. **Wer:** Sirat.
- **Q103 · Kandidat — Ausfallverhalten nach der Umleitung.** Was hört der Anrufer, wenn Twilio, Retell oder fluvo ausfallen? Gibt es bei Twilio ein Ausweichziel im Trunk (**ungeprüft**)? Gilt [FEST 18] auch bei Besetzt- und Sofort-Umleitung (F4)? **Wer:** Sirat; Messung in AP-001 Stufe 2.
- **Q104 · Kandidat — Eigene Nummer des Restaurants als Anrufernummer.** Kommt die Hauptnummer des Restaurants oder „anonymous“ an, gilt das als „keine Nummer“. Dafür die Hauptnummer in die Tenant-Konfiguration, zusammen mit der Ortsvorwahl aus Q93. **Wer:** Sirat, `architect`.
- **Q105 · Kandidat — Stammkunden-Suche nur mit der übermittelten Nummer.** Der Server nimmt die Nummer aus dem Anruf, nie aus einem Argument des LLM. Eine genannte Nummer dient nur als Kontaktnummer (F5). **Wer:** Sirat, `security-reviewer`.
- **Q106 · Kandidat — Kosten der Telefonie-Strecke in der Kostenampel.** Monatspreis der Twilio-Nummer und Trunk-Minuten sind im Vault nicht belegt. Sie kommen zu den Retell-Kosten dazu. Ergänzt Q9. **Wer:** Sirat.

---

## Folgen

- **Einfacher:** Der Code kennt eine Telefon-Seite (Retell). Ein Wechsel des Nummernanbieters ist Konfiguration. Die Scheiben V1 bis V4 laufen ohne Nummer weiter.
- **Schwerer:** je Restaurant ein Bundle, eine Nummer, eine Einrichtung von Hand (mit Wartezeit bis 3 + 3 Werktage). Zwei Unterauftragsverarbeiter mehr in der Kette. Die Rechtsfragen bleiben offen, bis der Anwalt antwortet.
- **Nachzuziehen (durch `doc-updater`, nach Sirats Zustimmung):** Briefing §4 Voice-Zeile und §5.4 (Plattform-Nummer = Twilio-Nummer, per SIP-Trunk an Retell); Skill `fluvo-voice` Abschnitt Telefonie und Adapter (Zuordnung über Agent-ID mit Rolle, `caller_phone` mit `null`, Nummer nie vom LLM, Entscheidung vor dem Abheben §4a); `open-questions.md` Q1, Q15, Q51, Q83, Q93 fortschreiben und Q100–Q106 eintragen; AP-001 (Stufe 2 mit Twilio-Nummer oder Übergangsnummer); AP-192/AP-194, AP-240/AP-239.
- **Aufträge an den Business Brain** (Sirat führt sie dort aus): Recherche-Seite §4a nachziehen; Retell-Nummernangebot für Deutschland prüfen; Monatspreis der Twilio-Nummer eintragen.

## Was dieser ADR nicht belegen konnte

- dass Retell bei einem umgeleiteten Anruf über Twilio die Anrufernummer zeigt (AP-001 Stufe 2 steht aus),
- Feldnamen und Format der Anrufernummer im Retell-Webhook, Wert bei unterdrückter Nummer,
- ob Retell die Agent-ID in jedem Funktionsaufruf mitliefert,
- Länder, Preise und Regulatorik für Nummern direkt bei Retell,
- Monatspreis der Twilio-Nummer und Minutenpreis des Trunks,
- ob die Trunk-Aufzeichnung bei Twilio standardmäßig aus ist und wie lange Twilio Anruflisten hält,
- Sitz, Datenregion und DPA von Retell; Datenregion von Twilio,
- was der Anrufer bei einem Ausfall nach der Umleitung hört,
- die Angaben zu DIDWW und die Retell-Tauglichkeit von easybell (Forum).

## Wann neu bewerten

- Wenn AP-001 Stufe 2 zeigt, dass Retell die Anrufernummer **nicht** sauber erhält.
- Wenn Twilio das Bundle ablehnt oder der Anwalt das Agenturmodell verlangt → Weg (d).
- Wenn fluvo die KI selbst schalten soll (Variante Y) oder Nummern automatisch beschafft → Twilio kommt in den Code, eigener ADR mit `TelephonyProvider`.
- Wenn die Telefonie-Strecke die Kostenampel über 0,15 €/Min drückt (Q9, Q106).
- Wenn die Voice-Plattform gewechselt wird (Vapi oder eigener Stack) → SIP-Ziel neu, Nummern bleiben bei Twilio.
- Vor dem ersten Restaurant nach dem Piloten (TKG, Bundle je Restaurant, Ortsnetz).

## Nachtrag 2026-12-25: Angaben vor dem Abheben, abgeschlossener Tag (zu §4a, AP-283)

**Status: angenommen (Sirat, 2026-12-25).**

- **Nur, was die Vorlage benutzt.** Die Antwort trägt als Variable nur noch `quote_id` (leer), sonst nichts. `caller_number_known` entfällt: Keine Vorlage las es. Eine neue Angabe kommt erst dazu, wenn die Vorlage sie braucht. *Seit 2026-12-28 auch `transfer_number`, die zweite Nummer des Restaurants, nur an den Bestell-Agenten: Vorlage 13 stellt dorthin durch ([ADR 0068](0068-telefon-ki-vorlage-agent-je-restaurant.md), Nachtrag). Sie geht erst mit, wenn beim Restaurant Vorlage 13 oder neuer veröffentlicht ist; ein geschriebener Entwurf zählt nicht. Fehlt die Nummer, bleibt die Antwort leer, und der Notfall-Agent nimmt an.*
- **Agent und Version.** Zu `override_agent_id` gehört immer `override_agent_version` (ADR 0068, Nachtrag 2026-12-25). Neuer Grund für den Notfall-Agenten nach Schritt 5: Der Bestell-Agent hat keine veröffentlichte Fassung.
- **Tag abgeschlossen = geschlossen.** `checkOpeningState` im Kern behandelt einen abgeschlossenen laufenden Geschäftstag wie „geschlossen“ und nennt die nächste Öffnung danach. Der Anruf geht damit an den Notfall-Agenten (Fall 3), statt erst nach der ganzen Bestellung an `day_closed` zu scheitern. `createOrder` prüft weiter selbst. Ein Fenster, das über die Tagesgrenze hinausläuft, gilt danach wieder als offen; als nächste Öffnung nennt die Auskunft aber erst den Beginn des nächsten Fensters.
- **Frist.** Gewinnt die Frist von 1 s, steht je Anruf eine Zeile `voice.inbound_deadline` im Protokoll, und einmal je Fenster geht eine Meldung hinaus.
- **Flut-Bremse.** Auch ein Ende-Ereignis mit unbrauchbaren Zeiten gibt seinen Platz frei; die Antwort bleibt 400.

Q15 und Q83 bleiben offen.

## Nachtrag 2026-12-26: Retell nimmt kurz auf (berichtigt §3, §5 und Anwaltsfrage 7)

„Aufzeichnung und Speicherung aus“ stimmt für Retell nicht ganz. Auch mit der strengsten Einstellung (`basic_attributes_only`, von `syncAgent` gesetzt) entsteht laut Retell-Doku eine Rohaufnahme; Retell löscht sie samt Transkript etwa zehn Minuten nach der Nachbearbeitung. Bis dahin stehen Links darauf im Webhook, flovu speichert sie nicht. Gelesen, nicht am Konto geprüft. Die Anwaltsfrage 7 ist deshalb mit dieser kurzen Aufnahme zu stellen, nicht „ohne Speicherung“. Weiter in Q125; sie ersetzt den Kandidaten Q100.
