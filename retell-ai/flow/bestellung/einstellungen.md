# Stimme und Einstellungen · Bestell-KI (Phase 7)

Entscheidungsvorlage des `retell-architekt`, Stand 2026-12-04. **Nichts davon ist bei Retell ausgeführt** — kein
Anruf, keine Simulation, nichts, was Geld kostet. Belege sind Seiten im Doku-Spiegel `retell-ai/doku/…`
(Stand `_stand.txt` 2026-12-02, zwei Tage alt) und die Leitplanken R1–R17 aus `leitplanken.md` §1.2 (Phase 5).
Live-Preise sind mit „Preis-Seite" markiert, weil die Preis-Seite nicht im Spiegel liegt.

Dieses Blatt baut auf R1–R17 auf und legt **keine** dieser Werte neu fest. Es füllt nur die drei Punkte, die Phase 7
offen gelassen hat: die **Stimme**, das **Sprachmodell** (E9) und die endgültigen **Grenzen** (LF1/LF2). Alles andere
ist in R1–R17 schon entschieden; die Tabelle unten verweist nur darauf.

Tor der Phase (PHASEN.md Zeile 16): Sirat ist nach eigenen Sprachtests im Browser zufrieden.

---

## 1. Alle Einstellungen des Bestell-Agenten im Überblick

Werte „heute im Bauplan" = `build.mjs` (`AGENT_GEMEINSAM`, `agentKoerper`, `flowKoerper`). Prüfweg-Kürzel:
**Hörprobe** = Sirat startet selbst einen Web-Call bzw. hört die Vorschau im Browser · **Panel** = kostenlose
Anzeige im Dashboard (kein Anruf) · **Sim** = Simulation (Phase 6, kostet) · **Testanruf** = echte Leitung (Phase 8).

| Einstellung | Heute im Bauplan | Empfehlung | Grund | Beleg | Wie prüfen |
|---|---|---|---|---|---|
| Stimme (`voice_id`) | `cartesia-Lina` (Platzhalter aus dem Prüfstand) | **offen — §2** (deutsche Stimme wählen) | Akzent und Klang entscheiden über Vertrauen | §2; `doku/build/platform-voices.md`, `doku/build/voice.md` | Hörprobe |
| Sprache (`language`) | `de-DE` | so lassen | steuert Erkennung, Aussprache, Antwortsprache | `doku/agent/language.md`; `doku/build/language-support.md` (de-DE von allen Anbietern gestützt) | Panel |
| Sprachmodell (`model_config`) | seit Vorlage v8 `gpt-6.1-terra` (Rückweg `gpt-4.1`), `cascading`, `temperature 0` — E31/E32, ADR 0068 Nachtrag 2026-12-17; der Rest dieser Zeile und §2.2 sind Stand 2026-12-04 | **offen — §2**; bei `cascading` bleiben (kein Speech-to-Speech) | Hörhilfe je Knoten geht nur bei getrennter Erkennung (ADR 0068) | §2; `doku/build/llm-options.md` | Panel (Latenz), Sim |
| Hörhilfe-Wörter (`boosted_keywords`) | feste 15-Wort-Liste `HOERHILFE` | aus der Karte erzeugen, Grenze 100 — **§3** | weniger Verhörer bei Gerichten und Straßen | R14; §3; `doku/reliability/wrong-transcript.md` | Testanruf |
| Start / KI-Ansage | `static_text`, `start_speaker=agent`, `interruption_sensitivity=0` | so lassen; Wortlaut seit Vorlage Version 6 die Kurzform „KI-Assistent von …" (`texte.md` S1). `begin_message_delay_ms` nicht gesetzt (= sofort sprechen); nur setzen, wenn der Testanruf zeigt, dass „KI" am Anfang abgeschnitten wird (Auflage `compliance-guard`, `texte.md` §8) | R1: KI-Ansage zuerst, nicht wegzureden (AI Act Art. 50); „KI" ist jetzt das erste Wort | R1; `doku/api-references/create-agent.md` (`begin_message_delay_ms`, 0–5000 ms, nur wenn der Agent zuerst spricht) | Hörprobe, Testanruf (Pflicht vor echten Anrufen) |
| Unterbrechen (`interruption_sensitivity`) | nur im Startknoten `0` gesetzt; sonst Retell-Standard | Standard lassen, erst nach Testanruf feinjustieren | Standard der API ist 1; neue Agenten im Dashboard 0,9. Zu niedrig = Gast kann nicht unterbrechen | `doku/build/handle-background-noise.md` (Bereich 0–1) | Testanruf |
| Antwort-Wartezeit (`responsiveness`) | nicht gesetzt (= 1, keine Zusatzpause); Produktions-Vorlage seit Version 7: am Agenten nicht gesetzt, aber `enable_dynamic_responsiveness: true`; nur in den Knoten „Bestellung aufnehmen“, „Lieferung“ und der Rückfrage des Servers nach Name oder Straße (`take`, `delivery`, `quote_ask`) `responsiveness: 0.9` | **am Agenten nicht setzen** (Sirat, 2026-12-16); **knoten-lokal, wo der Gast spricht** (Sirat, 2026-12-17; für alle übrigen Knoten gilt die Ablehnung vom 2026-12-16 weiter) | Der Wert ist eine feste Pause vor **jeder** Antwort, nicht nur bei zögernden Gästen: 1 = keine Pause, 0,9 = 1 Sekunde, jedes weitere Zehntel eine halbe Sekunde mehr (0,8 = 1,5 s, 0 = 5,5 s). Für den ganzen Agenten würde sie jede Antwort verlangsamen. In zwei Testgesprächen mit Version 6 antwortete die KI aber in die Pause nach „Mein Name ist …“; deshalb gilt die kleinste Stufe nur dort, wo der Gast Gerichte, Namen und Adresse sagt. Die Erkennung (`stt_mode`) bleibt beim Standard. Nächster Hebel wäre `stt_mode: accurate` an diesen Knoten (für abgeschnittene Sätze, `doku/build/transcription-mode.md`); bewusst nicht gesetzt, weil Retell dafür womöglich einen anderen Erkennungs-Anbieter wählt (neuer Unterauftragsverarbeiter, Sirat entscheidet) | `doku/build/conversation-flow/global-setting.md` §Speech settings („Response Wait time": „a value of 1 adds no wait, 0.9 adds 1 second, and each further 0.1 lower adds 0.5 seconds"; „the full wait is added to every turn"; „the agent holds off longer when it detects the caller hasn't finished their thought"); `doku/api-references/create-agent.md` (`responsiveness`, 0–1, Standard 1; `enable_dynamic_responsiveness`); `doku/api-references/create-conversation-flow.md` (`AgentOverrideConfig` am Knoten) | Testanruf (die Simulation läuft als Text, `doku/test/llm-playground.md`, und prüft Pausen nicht) |
| Hintergrundgeräusch (`ambient_sound`) | nicht gesetzt (aus) | aus lassen | kein künstliches Call-Center-Rauschen; klarer und ehrlicher | `configure-basic-settings.md` (Background sound) | — |
| Backchanneling (`enable_backchannel`) | nicht gesetzt (aus) | aus lassen | „mhm/aha" der KI würde die knappe Führung stören | `create-agent.md` (`enable_backchannel`, Standard aus) | Testanruf |
| Sprechtempo (`voice_speed`) | nicht gesetzt (= 1) | 1 lassen, nur nach Hörprobe ändern | 0,5–2, Standard 1 | `create-agent.md` (`voice_speed`) | Hörprobe |
| Ton: Colloquial-/Expressive-Modus | aus | aus lassen | vorhersehbarer; Colloquial kostet **+0,005 $/min** extra | `doku/build/llm-options.md` §Colloquial model | Hörprobe |
| Denoising | nicht gesetzt (= Remove noise, Standard) | Standard lassen | „Remove noise + background speech" kostet +0,005 $/min und kann leise Antworten schlucken | `doku/build/handle-background-noise.md` | Testanruf |
| Aussprache (`pronunciation_dictionary`) | nicht gesetzt | leer starten; nur Wörter eintragen, die die Stimme falsch betont | Betonung von Gerichtsnamen (z. B. „Funghi", „Tagliatelle") | `doku/build/add-pronunciation.md` | Hörprobe, Testanruf |
| Speicherstufe (`data_storage_setting`) | `basic_attributes_only`, Frist 1 Tag | so lassen — **[FEST], nicht neu aufmachen** | strengste Stufe (E8, Briefing §5.4) | R4; `doku/accounts/privacy-disable.md`, `data-retention.md` | Testanruf (G60) |
| Kontaktgedächtnis (`contact_memory_config`) | Lesen und Schreiben aus; DNC aus | so lassen | gemerkte Gäste kennt nur flovu | R5 | Testanruf (G60) |
| Höchstdauer (`max_call_duration_ms`) | 10 min Bestell / 2 min Notfall | **offen — §4 (LF1)** | Kostendeckel gegen Schleifen | R6; `create-agent.md` | Panel, Web-Call |
| Stille (`reminder_*`, `end_call_after_silence_ms`) | Erinnerung nach 10 s (2×), Ende nach 30 s | so lassen | „Moment, ich frag meine Frau" braucht Luft | R7 | Testanruf |
| Funktions-Zeitlimits | F1–F4 4 s, F5 8 s, F6 4 s | so lassen | kurze Pausen am Telefon | R8 | Sim |
| Schutzregeln (`guardrail_config`) | Eingang Jailbreak; Ausgang Rat/Belästigung/Kindeswohl | so lassen | Manipulation und Gesundheits-/Rechtsberatung | R11 | Sim, Web-Call |
| Webhook (`webhook_*`) | nur `call_ended`, feste Adresse | so lassen | jedes Zusatzereignis trägt das volle Transkript | R12, S14 | Abgleich (G44) |
| Sprachmodell-Rückfall | kein Fast fallback | ohne starten; erst bei zu hoher Latenz (Phase 7) prüfen | Fast fallback rechnet **beide** Modelle ab | R17; `doku/build/llm-options.md` §Fast fallback | Panel, Web-Call |
| Budget / gleichzeitige Anrufe | — (nur im Konto, nicht im Bauplan) | **offen — §4 (LF2)**; setzt nur Sirat | bei 100 % Budget stoppen alle Restaurants | R16; `doku/accounts/billing.md`; `doku/deploy/concurrency.md` | von Hand |

**Ein Punkt zum Nachziehen im Bauplan (erst nach Sirats Antwort zu §2):** Der Bauplan nennt heute `cartesia-Lina` —
eine Stimme eines Fremdanbieters. R17 empfiehlt dagegen eine **Plattform-Stimme** (automatischer Stimm-Rückfall).
Eine Nicht-Plattform-Stimme braucht einen von Hand gesetzten TTS-Rückfall (`doku/build/platform-voices.md`:
„If you are using a non-platform voice, you will need to configure TTS fallback manually"). Das ist genau die
Entscheidung aus §2, Frage 1.

---

## 2. Stimme und Sprachmodell (E9)

### 2.1 Stimme

Was die Doku **belegt:** Deutsch (`de-DE`) stützen alle Stimm-Anbieter — Plattform, MiniMax, Cartesia, Inworld,
Fish Audio, ElevenLabs, OpenAI (`doku/build/language-support.md`). Was die Doku **nicht hergibt:** einen Namen für
eine gut klingende **deutsche** Stimme. Die Seite „Platform voices" listet nur amerikanische, britische und
mexikanische Stimmen (`doku/build/platform-voices.md`); eine Plattform-Stimme kann zwar Deutsch sprechen, aber
möglicherweise mit fremdem Akzent. Welche Stimme auf Deutsch natürlich klingt, zeigt nur die **Vorschau im
Dashboard** (Stimmen-Auswahl, Play-Knopf, kostenlos) — deshalb startet diesen Vergleich Sirat selbst.

Drei Kandidaten-Wege (konkrete Stimme je über den Play-Knopf im Dashboard wählen):

| Weg | Was | Rückfall | Für / Wider |
|---|---|---|---|
| **Plattform-Stimme** (`retell-…`) | im Dashboard mit Filter Deutsch anhören | automatisch, nichts einzurichten (R17) | einfachster Betrieb; Akzent evtl. nicht muttersprachlich |
| **Cartesia** (heute `cartesia-Lina`) | Fremdanbieter, oft muttersprachlich deutsch | TTS-Rückfall von Hand (`doku/build/tts-fallback.md`) | natürlicher Klang; eine Einstellung mehr |
| **ElevenLabs** | muttersprachlich deutsch | TTS-Rückfall von Hand | sehr natürlich; **kein** Aussprache-Wörterbuch auf den mehrsprachigen Modellen (`doku/build/add-pronunciation.md`) |

Empfehlung: eine **muttersprachlich-deutsche** Stimme (Cartesia als erster Versuch, da im Bauplan schon gesetzt),
weil ein hörbarer fremder Akzent beim Gast Vertrauen kostet; dafür den TTS-Rückfall einrichten. Männlich/weiblich und
der genaue Klang sind Geschmack und Marke — das entscheidet Sirat (Frage 1).

### 2.2 Sprachmodell (E9 — abgelöst durch E31/E32: Standard `gpt-6.1-terra` seit Vorlage v8; Abschnitt ist Stand 2026-12-04)

Zwang aus **ADR 0068:** Eigene Hörhilfe-Listen je Knoten gehen nur bei **getrennter** Spracherkennung und Sprachmodell
(`cascading`), **nicht** bei Speech-to-Speech-Modellen (`doku/reliability/wrong-transcript.md`: Knoten-Override „not
available for … speech-to-speech models"). Passt die Pilot-Karte nicht in eine Liste mit 100 Wörtern (§3), scheiden
Speech-to-Speech-Modelle damit aus. Fast fallback und der Colloquial-Modus sind bei Speech-to-Speech ebenfalls nicht
nutzbar (`doku/build/llm-options.md`). → **Bei `cascading`-Textmodellen bleiben**, wie heute.

Kandidaten (Textmodelle, `cascading`):

| Modell | Chat-Preis je Nachricht (Preis-Seite, 2026-12-02) | Für / Wider |
|---|---|---|
| **gpt-4.1** (heute) | 0,015 $ | kräftig, verlässlich bei Werkzeugen und Kanten; teuerster der drei |
| **gpt-4.1-mini** | 0,004 $ | rund ein Viertel der Modellkosten (laufplan.md §3); muss Werkzeuge und Kanten ebenso sicher bedienen — zu messen |
| **gpt-5-mini** | 0,0025 $ | noch günstiger; im Studio noch nie gelaufen, Verhalten ungeprüft |

Die **Stimm-Minuten** je Modell stehen nicht im Spiegel (Preis-Seite); belegt ist nur die Gesamt-Spanne
**0,07–0,31 $/min** für einen Sprachanruf (`doku/test/testing-pricing.md`) und, aus der Preis-Seite am 2026-12-02:
Sprach-Infrastruktur 0,055 $/min, Plattform-Stimme 0,015 $/min, gpt-4.1-mini 0,0128 $/min. Die **Latenz** je
Modell zeigt das kostenlose „Estimated Latency"-Panel am Agenten (`doku/reliability/check-estimated-latency.md`).

Empfehlung: für den Piloten **gpt-4.1** behalten (Verlässlichkeit zählt mehr als wenige Cent); gpt-4.1-mini erst bei
neuem Guthaben als Sparvariante gegen denselben Testsatz messen. Entscheidung: Frage 2.

### 2.3 Vergleichsweg mit möglichst wenig Kosten

| Stufe | Was | Kosten (gemessen/geschätzt) |
|---|---|---|
| **A — kostenlos** | Sirat hört die deutschen Stimmen mit dem **Play-Knopf** in der Stimmen-Auswahl an und liest die Modell-Latenz im **„Estimated Latency"-Panel** ab (kein Anruf) | **0 $** (`platform-voices.md`, `check-estimated-latency.md`) |
| **B — ein Web-Call** | Sirat startet selbst **einen** Web-Call auf dem Hörprobe-Agenten **H** mit der gewählten Stimme; H liest die 15 festen Sätze (~4 min) | ~**0,33 $** (4 min × ~0,083 $/min, laufplan.md §2) |
| **C — bei neuem Guthaben** | Modellvergleich gpt-4.1 gegen mini mit wenigen Simulationen desselben Testsatzes | ~**0,13 $ je Simulation** (laufplan.md §3) |

Stufe A und B passen in die rund 0,50 $ Reserve (E28), wenn Sirat auf Stufe C bis zu neuem Guthaben verzichtet.
H ist schon gebaut (`build.mjs` `ablaufHoerprobe`); die Stimme lässt sich am Agenten H im Dashboard umstellen, ohne
den Bauplan zu ändern.

---

## 3. Hörhilfe-Wörter aus der Karte

Heute im Bauplan: eine von Hand gepflegte 15-Wort-Liste `HOERHILFE` in `stub.mjs` (Gerichtsnamen aus `KARTE` plus drei
Teststraßen), am Agenten über `boosted_keywords` gesetzt (R14). Für den echten Betrieb erzeugt sie ein kleines Werkzeug.

**Werkzeug-Skizze (Bau in AP-192, hier nur als Plan):** Aus der Speisekarten-API (die eine Wahrheit, Regel 9) zieht die
Vorlagen-Erzeugung alle **Gericht-, Varianten- und Extra-Namen** und die **Straßennamen des Liefergebiets**, entfernt
Dubletten und füllt daraus `boosted_keywords` — **keine** Kundendaten (R14). Das ist dasselbe Muster wie `KARTEN_NAMEN`
im Stub, nur aus der echten Karte statt aus der erfundenen.

**Grenze 100.** Jede Liste nimmt höchstens 100 Wörter (`doku/reliability/wrong-transcript.md`, E3/ADR 0068). Die 15
Testwörter passen mühelos; ob die **echte** Pilot-Karte plus Straßen darunter bleibt, misst AP-202 (E3).

**Wenn eine größere Karte über 100 kommt**, zwei Wege:
1. **Eigene Listen je Knoten** (`doku/reliability/wrong-transcript.md` §Override): Gerichtsnamen in der Aufnahme
   (`take` / `dishes`), Straßennamen im Liefer-Knoten (`delivery`). Das geht **nur bei `cascading`** (§2.2) — ein
   weiterer Grund gegen Speech-to-Speech.
2. **Kürzen** auf die am häufigsten verhörten Begriffe (seltene Gerichte zuerst streichen), geprüft am Transkript des
   Testanrufs (`wrong-transcript.md`: Boosten erzwingt kein Wort, mindert nur Verhörer).

---

## 4. Kosten- und Missbrauchsgrenzen (LF1, LF2)

Diese Werte stehen in R6, R16 und S16 **vorläufig** (Empfehlung, Sirat kann ändern); die Konto-Einstellungen (Budget,
Plätze, Warnungen) setzt **nur Sirat** — ein Agent nur mit seinem ausdrücklichen Ja (K27, K35–K37, README).

| Grenze | Empfehlung | Grund | Beleg | Wer setzt |
|---|---|---|---|---|
| **Höchstdauer je Anruf (LF1)** | Bestell-Agent **10 min**, Notfall-Agent **2 min** | fängt Schleifen und Spaßanrufer; Standard wäre 1 h. Retell sagt vor dem Auflegen nichts → lieber großzügig, damit es echte Bestellungen nie trifft | R6; `create-agent.md` (`max_call_duration_ms`, 1 min–2 h); `billing-exceptions.md` | Bauplan (nach Sirats Ja) |
| **Stille** | Erinnerung 10 s (2×), Ende 30 s | Standard beendet erst nach 10 min Stille | R7 | Bauplan |
| **Monatsbudget (LF2)** | **Dreifaches** des erwarteten Monatsverbrauchs als reiner Betrugsdeckel, Warn-Mails bei 80 % und 100 % (Retell sendet beide fest), Nachladen an | bei 100 % stoppt Retell **alle** Restaurants — das darf nur bei Betrug greifen ([FEST 21]: die KI wird nie wegen Kontingent abgeschaltet) | R16, LF2; `doku/accounts/billing.md` §Set a monthly budget | **nur Sirat** (Konto) |
| **Meldung bei teurem Anruf** | Einzelmeldung, wenn ein Anruf mehr als das Dreifache eines normalen Bestellanrufs kostet | früher Hinweis auf Schleife oder Missbrauch | N5, LF2; `doku/api-references/get-call.md` `call_cost` | Server (AP-192) |
| **Gleichzeitige Anrufe je Restaurant** | **5** (einstellbar); darüber nimmt der Notfall-Agent ab | ein Restaurant soll die 20 gemeinsamen Retell-Plätze nicht allein belegen; Plätze-Burst aus | S16, R16; `doku/deploy/concurrency.md` | Server (AP-192) + Konto (Sirat) |

Hinweis zur Abrechnung: Retell braucht ein Guthaben (`credit-based billing`); bei 0 $ oder 100 % Budget enden Anrufe mit
`credit_exhausted` bzw. `budget_reached` (`doku/accounts/billing.md`). Automatisches Nachladen hebt das Budget **nicht**
an. Diese Einstellungen gehören zu K37 und werden erst vor dem Piloten mit Sirat gesetzt.

---

## 5. Fragen an Sirat (höchstens drei)

**Frage 1 — Stimme: Geschlecht und Anbieter.**
Soll die KI mit einer **männlichen oder weiblichen** Stimme sprechen, und darf es eine **muttersprachlich-deutsche**
Stimme eines Fremdanbieters (Cartesia/ElevenLabs) sein — oder lieber eine **Plattform-Stimme** mit automatischem
Rückfall, auch wenn der Akzent weniger deutsch klingt?
*Empfehlung:* muttersprachlich-deutsche Stimme (erst Cartesia), TTS-Rückfall einrichten; Geschlecht nach Sirats
Vorschau. *Nachtrag Jarvis:* Die Hörprobe aus Phase 4 lief schon mit `cartesia-Lina` (alle TEST-Agenten teilen
`AGENT_GEMEINSAM.voice_id`), Sirat: „alles gut“ — bleibt Lina, entfällt Stufe B (~0,33 $ gespart). *Hängt ab:* R17, Bauplan `voice_id`, TTS-Rückfall-Konfiguration. *Prüfweg:* Play-Knopf (kostenlos), dann ein
Web-Call auf Agent H (~0,33 $).

**Frage 2 — Sprachmodell (E9).**
**gpt-4.1** behalten (kräftiger, teurer) oder auf **gpt-4.1-mini** wechseln (rund ein Viertel der Modellkosten)?
*Empfehlung:* für den Piloten gpt-4.1; mini erst bei neuem Guthaben gegen denselben Testsatz messen. *Hängt ab:* Kosten
je Minute, Latenz, Verlässlichkeit bei Werkzeugen. *Prüfweg:* Latenz-Panel (kostenlos), später Simulationen (~0,13 $/St.).

**Frage 3 — Grenzen (LF1, LF2).**
Höchstdauer **10 min / 2 min**, Monatsbudget als Betrugsdeckel beim **Dreifachen** des erwarteten Verbrauchs
(Warnungen 80/100 %, Nachladen an), **5** gleichzeitige Anrufe je Restaurant — so übernehmen?
*Empfehlung:* ja, so. *Hängt ab:* R6, R16, S16 und die Konto-Einrichtung (K37) — das Budget setzt nur Sirat selbst.

---

## 6. Nur ein Testanruf klärt (Ergänzung für Phase 8)

Zusätzlich zu den Listen in `leitplanken.md` §5 und `funktionen.md` §9. Alles hier lässt sich nur am Telefon oder
höchstens im Browser prüfen, nicht in der Text-Simulation:

| Punkt | Was offen ist | Prüfweg |
|---|---|---|
| Stimme auf Deutsch | Ob die gewählte Stimme Gerichtsnamen, Beträge, Uhrzeiten und Hausnummern natürlich spricht | Hörprobe (Browser), dann Testanruf |
| Betonung einzelner Wörter | Ob ein Aussprache-Wörterbuch für „Funghi", „Tagliatelle" o. Ä. nötig ist | Hörprobe; Einträge testen (`add-pronunciation.md` §Test) |
| Unterbrechen (`interruption_sensitivity`) | Welcher Wert am Telefon richtig ist (Gast redet in die KI; Hintergrundlärm löst nicht fälschlich aus) | Testanruf, auch mit Lärm |
| Antwort-Wartezeit / Latenz | Ob die KI schnell genug antwortet (Budget unter 1 s, Briefing §5.4) und ob Fast fallback nötig wird | Latenz-Panel (kostenlos), dann Testanruf; R17/G54 |
| Denoising | Ob der Standard „Remove noise" bei echtem Telefonlärm reicht | Testanruf mit Lärm |
| Speicherstufe (E8) | Was bei `basic_attributes_only` trotzdem kurz entsteht (Nummer, Variablen, automatische Zusammenfassung, Kontakte K35) | Testanruf, danach Get Call und Kontakte lesen (G60) |
| Höchstdauer / Stille | Ob Retell vor dem Auflegen etwas sagt | Web-Call mit 1-min-TEST-Agent (G51, G52) |

---

*Keine E-Frage wurde hier selbst entschieden; `build.mjs` bleibt unverändert, bis Sirat §5 beantwortet hat. E8
(strengste Speicherstufe) ist durch das Briefing [FEST] und wird nicht neu aufgemacht.*
