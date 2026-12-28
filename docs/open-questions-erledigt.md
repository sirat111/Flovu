# Beantwortete Fragen (Archiv der offenen Fragen)

Stand: 2026-12-26 · Gepflegt vom Agenten `doc-updater`.

Hier stehen die Fragen aus [open-questions.md](open-questions.md), die mit ✅ in der Überschrift markiert sind (nur der Haken zählt) — mit Datum und Verweis auf das jeweilige ADR. Sie werden **nicht gelöscht**, nur aus der Liste der offenen Fragen ausgelagert. Die **Nummern Qn bleiben unverändert**; neue Fragen bekommen weiterhin in `open-questions.md` die nächste freie Nummer. Teilweise beantwortete Fragen (z. B. Q1, Q11) bleiben in `open-questions.md`.

---

### Q13 · Statuskette und Bestellarten ✅ beantwortet (Sirat, 2026-09-23, ADR 0015 — für den Bestell-Durchstich)
**Warum wichtig:** Die feste Statuskette `… Fertig → Unterwegs → Geliefert → Abgerechnet` [FEST 2] ist auf Lieferung zugeschnitten. K1 hat vier Bestellarten bestätigt (Lieferung, Abholung nach Anruf, Mitnehmen ohne Anruf, Hier essen) und im Piloten keine Küchen-Status. Damit passt die Kette nicht mehr überall und muss überarbeitet werden. **Berührt [FEST 2]** → in K3 durch `architect` vorbereiten, Sirat entscheidet. Nichts davon ist entschieden.
Zu klären als **eine** Frage mit Unterpunkten:
- (a) Ein Weg **ohne** „Unterwegs" für Abholung, Mitnehmen und Hier essen.
- (b) „In Küche" und „Fertig" werden im Piloten **nicht von Hand** gesetzt (keine Küchen-Status, Runde 9) — wie geht die Kette damit um: überspringen, automatisch setzen?
- (c) Fahrer-Scan wieder lösen können (Runde 6) vs. der Grundsatz „nur Vorwärts-Übergänge" — Lösen als neues Ereignis, kein Rücksprung.
- (d) Benannte Enden „nicht zustellbar" und „nie abgeholt" (Runden 6, 10).
- (e) Storno-Pfad (ergänzt Q3) — Storno bestätigt nur der Inhaber (Runde 11).
- (f) Lebenszyklus des Restaurants selbst: in Einrichtung → startklar ↔ gesperrt (Runden 1, 10).
- (g) Zustand/Merkmal **„quittiert"** (ADR 0010): eine KI-Bestellung ist bis zur Quittierung „neu/unquittiert", der Bon-Druck wird erst durch die Quittierung ausgelöst (2-Minuten-Notdruck sonst) — K3 hält fest, ob eigener Zustand oder Merkmal.
**Ergänzung 2026-09-21 (ADR 0008):** Für den **ersten Piloten** ist die Liefer-Bestellung jetzt schärfer umrissen und muss in die Kette eingepasst werden: (a) **kein „Unterwegs"** — der Fahrer-Teil kommt später, es gibt keinen Fahrer-Scan; (b) das **Ende setzt die Annahme durch „geliefert"** (Runde 26, entschieden), sobald sie weiß, dass geliefert wurde — nicht automatisch beim Bon-Druck; dabei wird **keine Zahlart und kein Bar-Eingang** erfasst; (c) offen ist das **Verhältnis zu „Abgerechnet"** (gibt es das für eine Lieferung ohne erfasste Zahlung noch?) und (d) der Fall, dass **niemand „geliefert" drückt** (die Bestellung bliebe offen). Das **Wieder-Lösen des Fahrer-Scans** aus (c) der ursprünglichen Liste ist mit FA-08 **zurückgestellt** (ADR 0008), bleibt aber für die spätere Fahrer-App vorgemerkt. **Storno-Pfad** (ergänzt Q3): vor Zahlung die Annahme, nach Zahlung der Inhaber, immer mit Grund (ADR 0007).
**Ergänzung 2026-09-23 (ADR 0014, Durchstich-Spur):** Ein **K3-Entwurf liegt vor** (`docs/konzept/modelle/zustand-bestellung.md`, requirements-engineer, Übergangstabelle als eine Seite). `architect` liest ihn gegen [FEST 2] gegen; der Durchgang mit Sirat steht aus. Die offenen Unterpunkte (a)–(g) sind darin als Vorschlag beantwortet, aber **nicht entschieden** — die Abnahme des K3-Durchstich-Ausschnitts erfolgt erst nach Kreuzverhör und Sirats Ja.
**Antwort (Sirat, 2026-09-23, Runde 52 — ADR 0015 (Zustandskette im Piloten)):** Reduzierte Kette für den Piloten bestätigt: `received` → `delivered` | `handed_over` | `cancelled` (Storno-Pfad), `ended_unpaid` bleibt [VORSCHLAG] bis Q3. Quittierung, Vorbestellung, Test und Zahlung sind **Merkmale**, keine Zustände (klärt (a) ohne „Unterwegs", (b) „In Küche"/„Fertig" nicht von Hand → bleibt `received`, (g) „quittiert" als Merkmal, (e) Storno-Recht am Merkmal „bezahlt", (d) „nie abgeholt" → `ended_unpaid`). Küchen-/Fahrer-Zustände (`in_kitchen`, `ready`, `out_for_delivery`, `settled`) werden später **zwischen** `received` und `delivered` eingeschoben; Status als erweiterbare Literal-Union, kein DB-Enum. Abweichung von Briefing §5.3 — Briefing-Änderung nur auf Sirats Ansage. Skill `fluvo-core-domain` nachgezogen. **Rest-Unterpunkte nicht mitgeschlossen** → Q27–Q30. Die fiskalischen Storno-Grenzen bleiben Q3 (Steuerberaterin).
**Wer:** Sirat entscheidet nach Vorbereitung durch `architect` (K3). Erledigt für den Bestell-Durchstich.

---

### Q22 · Liefergebühr und Lieferzeit bei Adresse außerhalb aller Zonen ✅ beantwortet (Sirat, 2026-09-22, Runde 39)
**Warum wichtig:** Legt die Annahme per Ausnahme eine Lieferung an eine Adresse **außerhalb aller Zonen** an (Runde 33/38), fehlen die sonst zonengebundenen Werte Liefergebühr und Lieferzeit. Ohne Regel bleibt unklar, was auf Bon und Bestellung steht.
**Antwort (Sirat, 2026-09-22, Runde 39):** Die **Liefergebühr** gibt die Annahme **von Hand** ein; die **Lieferzeit** wird **nie frei getippt**, sondern **aus dem 15-Minuten-Raster** (15 · 30 · 45 · 1 Std …) gewählt, die Abholzeit aus dem 10-Minuten-Raster — das Raster gilt bei jeder Handannahme (in einer Zone ist der Zonenwert vorausgewählt). → FA-05, FA-17, K5, K10.
**Wer:** Sirat.

### Q23 · Manuelle Annahme bei Annahmestopp „gar nichts mehr" ✅ beantwortet (Sirat, 2026-09-22, Runde 39)
**Warum wichtig:** Ist der Annahmestopp auf „gar nichts mehr" gesetzt (FA-23) und die Annahme will trotzdem von Hand eine Bestellung anlegen (Runde 38): harte **Sperre** oder nur eine **Warnung** mit „trotzdem anlegen"?
**Antwort (Sirat, 2026-09-22, Runde 39):** **Warnung** mit „trotzdem anlegen" — **keine harte Sperre**; das Übersteuern wird protokolliert (Person, Zeit, Bestellung; Protokollteil Lesart Jarvis). → FA-05 (Ausnahme 1d), FA-23.
**Wer:** Sirat.

### Q24 · Pflichtangabe „Adresse merken?" bei manueller Annahme ✅ beantwortet (Sirat, 2026-09-22, Runde 39)
**Warum wichtig:** Bei der Handannahme muss die Einwilligung „Kunde nach dem Merken der Adresse gefragt?" festgehalten werden (Q10, ADR 0007). Offen (Runde 38): **streng** (ohne Antwort kein Anlegen) oder **Standard „Nein"**, nur bei „Ja" antippen?
**Antwort (Sirat, 2026-09-22, Runde 39):** Es bleibt bei **Weg B**: Der Mitarbeiter **fragt den Kunden immer** und merkt die Adresse **nur bei „Ja"** (kein pauschales Merken). FA-05 bleibt wie entworfen, ADR 0007 unverändert; ob die Pflichtangabe streng ist, wurde nicht eigens entschieden (Lesart Jarvis: streng wie im Entwurf). Rechtsgrundlage weiter über den Anwalt (Q10).
**Wer:** Sirat.

---

### Q25 · Pilot-Fakten für den Vor-Ort-Termin 2026-09-25 ✅ beantwortet (Pilot-Termin 2026-09-25, Sirat 2026-10-06, Runde 65)
**Warum wichtig:** Aus dem Kreuzverhör FA-01 sind zwei Angaben offen, die **nur der Pilot** kennt und die als **Fakten** vor dem Pilotstart zu erfassen sind — sie ändern keine Entscheidung, aber sie füllen Stammdaten und Testanrufe:
- **(a) Nimmt der Fahrer des Piloten Karte an?** Die Zahlungsmöglichkeit bei Lieferung ist ein Stammdatum je Restaurant (nur Bar / Bar und Karte beim Fahrer; Online später), das die KI in der Zusammenfassung ansagt (Runde 51, entschieden). Eine Zahlart je Bestellung erfasst der erste Pilot nicht (ADR 0008), das Feld ist im Datenmodell vorgesehen (K5).
  **Antwort (Q25a, Pilot-Termin 2026-09-25):** Der Fahrer nimmt **keine Karte** — **nur bar**. Das Stammdatum „Zahlungsmöglichkeit bei Lieferung" des Piloten = **„nur Bar"**; die KI sagt „Bezahlung bar beim Fahrer" an. → FA-01 (Schritt 10, Offene Fragen beantwortet).
- **(b) Welche Sprachen rufen tatsächlich an?** Die KI spricht im Piloten Deutsch und Englisch (Runde 51, entschieden); weitere Sprachen sind je Restaurant später freischaltbar. Welche Sprachen beim Piloten real vorkommen, bestimmt die Testanrufe (K4) und ob eine dritte Sprache früh nötig wird.
  **Antwort (Q25b, Pilot-Termin 2026-09-25):** Die Anrufer sprechen **ausschließlich Deutsch und Englisch** — beides deckt die KI im Piloten ab; eine dritte Sprache ist vorerst **nicht nötig**. → FA-01 (2b, T32/T33), K4 (Testanrufe DE/EN).
**Beide Wege offen halten:** Zahlungsmöglichkeit und Sprachen als Stammdaten je Restaurant bauen, nicht fest verdrahten (bleibt — der Pilot-Wert ist nur der Startwert).
**Wer:** Sirat, beim Termin beim Piloten am **2026-09-25** erfasst (erledigt).

### Q26 · Optionen-/Varianten-Modell: Extra-Aufpreis je Größe/Variante ✅ beantwortet (Sirat, 2026-09-23, Runde 54, ADR 0015 K5-Ausschnitt)
**Warum wichtig:** Extra-Zutaten sind bepreiste Optionen, deren **Aufpreis von der Größe/Variante** des Artikels abhängt (Sirat, Runde 51, entschieden — Beispiel: kleine Pizza, Extra Zwiebel = 50 Cent). Der Server rechnet den Aufpreis, die KI nennt ihn. Offen war das **Datenmodell dahinter**: Wird der Aufpreis je (Option × Variante) als Matrix gepflegt, je Option mit Variantenfaktor, oder je Größenklasse — und wie viel Pflegeaufwand entsteht dem Inhaber. Das berührt FA-12 (Speisekarte), K5 (Datenmodell Option/Variante) und die Function-Call-Argumente in K4.
**Antwort (Sirat, 2026-09-23, Runde 54 — K5-Durchgang):** Der **Aufpreis je Extra hängt an der Kombination (Option × Variante)** und wird als eigene Tabelle `menu_option_variant_prices` geführt — nicht am Artikel allein. **Keine geplanten Preise** („gültig ab"-Preisstand): `price_valid_from` entfällt, eine Preisänderung wirkt sofort und wird über das eingefrorene `order_items` je Bestellung historisiert. **Runde 55 (Nachtrag):** Jeder Artikel hat **mindestens eine Variante** (variantenlose Artikel bekommen eine Standardvariante), damit der Preis immer an der Variante hängt; `base_price_cents` entfällt. → FA-12, `konzept/modelle/er-durchstich.md`, `konzept/vertraege/datenwoerterbuch.md`. Wie der Pilot Extras real bepreist, bleibt ein Pilot-Fakt (mit Q25 beim Termin 2026-09-25).
**Bestätigt am Pilot (Pilot-Termin 2026-09-25, nachgetragen 2026-10-06, Runde 65):** Der Pilot bepreist Extras **abhängig von der Größe** (Stufe 4, Frage 4) — das bestätigt die Modellannahme (Option × Variante). Keine Modelländerung nötig.
**Wer:** `architect`/`database-reviewer` haben das Modell in K5 vorbereitet; Sirat hat das Modell bestätigt.

---

### Q27 · Verhältnis `delivered` ↔ „Abgerechnet" für Lieferungen ohne erfasste Zahlung ✅ beantwortet (Sirat, 2026-09-23, Runde 53, ADR 0015 Nachtrag)
**Warum wichtig:** Im Piloten erfasst fluvo bei einer Lieferung keine Zahlart und keinen Bar-Eingang (ADR 0008); das Tür-Bargeld läuft auf Papier. Offen: Ist `delivered` das **Ende** der Bestellung, oder folgt für eine Lieferung noch ein „Abgerechnet" (der spätere `settled`-Zustand), obwohl im System nie eine Zahlung steht?
**Antwort (Sirat, 2026-09-23, Runde 53 — ADR 0015 Nachtrag, Punkt 1):** `delivered` ist im Piloten das **Ende der Lieferung** — es folgt **kein „Abgerechnet"**. Der Zustand `settled` wird später **mit der Fahrer-App eingeschoben** (ADR 0015 Punkt 4). `delivered` bleibt terminal (`TERMINAL_STATES`), Status als erweiterbare Literal-Union.
**Beide Wege offen halten:** `delivered` als terminal führen (`TERMINAL_STATES`), aber `settled` als später einschiebbaren Zustand vorsehen (Status als erweiterbare Literal-Union, kein DB-Enum).
**Wer:** Sirat (erledigt für den Piloten); fiskalisch → Steuerberaterin (Q2); `settled` fällig mit dem Fahrer-Teil (nach dem ersten Piloten).

### Q28 · „Niemand drückt geliefert" — sichtbarer Abschlussweg am Tagesende ✅ beantwortet (Sirat, 2026-09-23, Runde 53, ADR 0015 Nachtrag)
**Warum wichtig:** Eine Liefer-Bestellung, bei der niemand „geliefert" auslöst, bliebe für immer in `received` — es entstehen Halden offener Bestellungen. Der Pilot braucht einen **sichtbaren Abschlussweg am Tagesende** (nicht still schließen).
**Antwort (Sirat, 2026-09-23, Runde 53 — ADR 0015 Nachtrag, Punkt 2):** Der **Tagesabschluss (FA-16)** zeigt alle Bestellungen in `received`. Inhaber oder Annahme schließen sie **einzeln und bewusst** ab; das System **ändert keinen Status automatisch** (kein stilles Schließen). Der sichtbare Abschlussweg ist damit entschieden. **Verbleibende Detailfrage** (blockieren vs. nur anzeigen) → Q31.
**Beide Wege offen halten:** Monitoring/Listen über die abgeleitete Menge `OPEN_STATES`, nicht über `status = 'received'` verdrahten; einen bewussten Endübergang am Tagesende vorsehen, ohne ihn jetzt zu automatisieren.
**Wer:** Sirat (Ablauf am Tagesende, erledigt); Detailfrage Q31; ausarbeiten in K3/K10.

### Q31 · Tagesabschluss mit offenen Bestellungen — blockieren oder nur anzeigen? ✅ beantwortet (Sirat, 2026-09-23, Runde 55, ADR 0015 Nachtrag)
**Warum wichtig:** Der Tagesabschluss (FA-16) zeigt alle noch offenen Bestellungen in `received`; Inhaber oder Annahme schließen sie einzeln und bewusst ab, das System ändert keinen Status automatisch (ADR 0015 Nachtrag, Runde 53, Punkt 2 — klärt Q28). **Offen war:** Sollen offene Bestellungen den Tagesabschluss **blockieren** (kein Abschluss, solange etwas in `received` steht), oder werden sie nur **angezeigt** und der Abschluss ist trotzdem möglich?
**Antwort (Sirat, 2026-09-23, Runde 55 — ADR 0015 Nachtrag):** **Blockieren.** Der Tagesabschluss ist gesperrt, solange noch eine Bestellung in `received` steht; er wird erst möglich, wenn **jede** offene Bestellung bewusst beendet wurde (`delivered` / `cancelled` / `ended_unpaid`, jeweils mit den bestehenden Rechten und Pflichtgründen). Das System ändert weiterhin **keinen** Status automatisch. → K3, FA-16 (Regel + Testszenario FA-16-T25). Die fiskalische Seite von `ended_unpaid`/Storno bleibt Q3 (Steuerberaterin).
**Beide Wege offen halten:** Die offenen Bestellungen über die abgeleitete Menge `OPEN_STATES` ermitteln (nicht über `status = 'received'` verdrahten).
**Wer:** Sirat (erledigt); ausarbeiten in K3/K10 (FA-16).

---

### Q34 · `pnpm test:coverage` soll beide Testprojekte messen ✅ erledigt (2026-11-12, AP-131)
**Frage:** `pnpm test:coverage` maß nur das Unit-Projekt (`--project unit`); der Kern-Code in `packages/db` (Event-Writer, `withTenant`) fehlte in der Standard-Abdeckungszahl, die Gesamtzahl gab es nur von Hand.
**Erledigt (AP-131, 2026-11-12):** `pnpm test:coverage` misst alle drei Testprojekte (`unit`, `db`, `web-staff`) über Backend und Tablet-App und braucht dafür die laufende Datenbank. Umfang und Schwellen stehen in `vitest.config.ts` (`coverage`), die gemessenen Zahlen in `docs/entwicklung.md`. Die Messung ist nicht Teil von `pnpm check`.
**Wer:** Entwicklung — erledigt.

### Q35 · Obergrenze für Menge und Preis an der Bestellgrenze ✅ beantwortet (Sirat, 2026-10-06, AP-019)
**Warum wichtig:** Die reine Preisrechnung (`priceLine` = `unit_price_cents × quantity`) und die Karten-Preise haben in AP-018 **keine Obergrenze**; ein Überlauf entstünde erst bei unrealistisch großen Werten. Das wurde als Abweichung **akzeptiert** (Sirat, 2026-10-06, zur Vorführung vorgelegt). Die sinnvolle Obergrenze für Menge und Einzelpreis gehört **an die Bestellgrenze** (`createOrder`, Eingangsvalidierung der Position), nicht in die reine Rechenfunktion — dort mit AP-019 setzen (Zod am Eingang, typisierter Fehler).
**Antwort (Sirat, 2026-10-06, AP-019):** Obergrenzen an der Bestellgrenze, geprüft per **Zod am Eingang** (typisierter Fehler `invalid_input`, nichts wird geschrieben): **99 Stück je Position**, **50 Positionen**, **Einzelpreis ≤ 100 000 Cent** (1 000 €), **Summe ≤ 1 000 000 Cent** (10 000 €). Als **benannte Konstanten** in `@fluvo/schemas` bzw. `packages/core/src/order-pricing.ts` geführt, nicht in der reinen Rechenfunktion verdrahtet.
**Beide Wege offen halten:** Grenze als Validierung am Befehlseingang, nicht in der reinen Rechenfunktion verdrahten.
**Wer:** Entwicklung / `architect`, mit **AP-019** (erledigt).

### Q36 · Preis über int4 soll typisiertes `invalid_input` liefern ✅ beantwortet (Sirat, 2026-10-06, AP-019)
**Warum wichtig:** `price_cents` liegt in der DB als `integer` (int4, max. 2 147 483 647). Ein Preis darüber **wirft** derzeit (DB-Fehler), statt am Befehlseingang als typisiertes `invalid_input` abgelehnt zu werden. Das wurde in AP-018 als Abweichung **akzeptiert** (Sirat, 2026-10-06). Sauberer: die Obergrenze (Cent) im Zod-Schema am Eingang prüfen → `invalid_input` als erwartbarer Fall, kein geworfener DB-Fehler (`typescript.md`).
**Antwort (Sirat, 2026-10-06, AP-019):** Mit der Einzelpreis-Obergrenze **≤ 100 000 Cent** (und Summe ≤ 1 000 000 Cent) aus Q35 greift die **Zod-Prüfung am Eingang** weit **unterhalb** von int4 — ein zu großer Preis ist jetzt ein erwartbarer `invalid_input`, kein geworfener int4-DB-Fehler. Die Preisgrenze über int4 ist damit erledigt.
**Beide Wege offen halten:** Obergrenze als Schema-Regel am Eingang, zusammen mit Q35.
**Wer:** Entwicklung, mit **AP-019** (erledigt, gemeinsam mit Q35).

---

### Q40 · Herkunft von `role` und `actor` aus der authentifizierten Sitzung ✅ beantwortet für die gebauten Routen (AP-026, 2026-10-13, ADR 0025)
**Warum wichtig:** Die Karten-Befehle bekommen `role` (Rechte-Guard) und `actor` (Audit) **als Eingabe hereingereicht**; AP-018 trennt beide (Rolle ≠ Akteur) und hat per Warnkommentar festgehalten, dass **weder `role` noch `actor` je aus Client-Eingaben** stammen dürfen. Es gibt aber **noch keine Authentifizierung** — woher `role`/`actor` im Betrieb kommen (Sitzung → Nutzer/Gerät → Rolle), ist offen und wird in **K9 / FA-19 (Schicht beginnen) / FA-20 (Onboarding)** festgelegt.
**Ergänzung 2026-10-08 (AP-022):** Die Kern-Befehle `advanceOrder`/`cancelOrder` nehmen `role` (`owner | annahme`) und `actor` weiter **als serverseitige Eingabe** (reine Rechtefunktion `mayCancel`); AP-022 hat keine HTTP-Grenze gebaut. **Folgeaufgabe für die künftige Route:** ein Test muss nachweisen, dass `role` (und `actor`) **aus der authentifizierten Sitzung** stammen und ein im **Client-Body** mitgeschicktes `role`/`actor` **ignoriert** wird — sonst könnte ein Client sich selbst zum Inhaber erklären und aus einem Endzustand stornieren (`security-reviewer`-Hinweis AP-022, Phase 5).
**Ergänzung 2026-10-08 (AP-023):** Auch die neuen Kern-Befehle `amendOrder` und `recordReprintDecision` nehmen `role`/`actor` **als serverseitige Eingabe**; `amendOrder` zusätzlich **`payment_recorded`** (das Merkmal, das über die Änderbarkeit entscheidet — `mayAmend`). AP-023 hat keine HTTP-Grenze gebaut. **Folgeaufgabe für die künftige Route (wie bei AP-022):** `role`, `actor` **und** `payment_recorded` müssen **serverseitig** aus der authentifizierten Sitzung bzw. dem Zahlungsstand gesetzt werden, ein im **Client-Body** mitgeschicktes `role`/`actor`/`payment_recorded` wird **ignoriert** — sonst könnte ein Client eine Änderung an einer bereits bezahlten Bestellung erzwingen oder sich die Reprint-Entscheidung zuschreiben (`security-reviewer`-Hinweis AP-023, Phase 5).
**Ergänzung 2026-10-12 (AP-024):** Die neuen Kassen-Befehle `settleShift`/`recordCollection`/`beginShift` tragen im Kern **keine Rollenbindung** — „wer darf kassieren/abschließen/Schicht beginnen" muss die künftige **HTTP-/Geräte-Grenze** erzwingen (`role`/`actor` serverseitig aus Sitzung + registriertem Gerät, nie aus dem Client-Body). Die **Inhaber-Gates** für `confirmSettlement` und `closeBusinessDay` sind im Kern vorhanden. `security-reviewer`-Sollte aus AP-024 (Phase 5), zusammen mit Q11.
**Beantwortet für die gebauten Routen 2026-10-13 (AP-026, ADR 0025):** Die HTTP-Grenze in `apps/api` setzt `tenant`/`role`/`actor` **ausschließlich** aus `request.auth` (Cookie-Sitzung → `preHandler`-Hook → `{tenantId, userId, role, deviceId}`), nie aus dem Body. Die Route-Body-Schemas (`.omit().strict()`-Projektionen in `packages/schemas/src/http/route-bodies.ts`) tragen `role`/`actor`/`tenant_id`/`*_by`/`channel` **nicht** → ein mitgeschicktes Fremdfeld wird mit **400** abgelehnt (strenger als ignorieren); `channel` setzt die Route serverseitig auf `manual`. Q40-Test je Route grün, `security-reviewer` bestätigt. **Offen bleibt** nur für künftige, hier **noch nicht gebaute** Eingänge (Voice-Webhooks, Website, Fahrer-App) — dasselbe Muster gilt dort analog.
**Beide Wege offen halten:** `role`/`actor` immer serverseitig aus der authentifizierten Sitzung ableiten, nie aus dem Request-Body (wie der Tenant, Skill `fluvo-multi-tenant`).
**Wer:** Sirat / `architect`, in **K9 / FA-19 / FA-20** — für die gebauten Routen erledigt (AP-026).

---

### Q42 · FK `order_events → orders` nachtragen ✅ erledigt durch AP-022 (2026-10-08)
**Warum wichtig:** In AP-019 wurde der Fremdschlüssel von `order_events` auf `orders` **bewusst nicht** angelegt. Grund: Die AP-017-Tests schreiben Ereignisse mit gewürfelten `order_id` ohne zugehörige Bestellung; ein FK würde diese Fixtures brechen. `architect` und `database-reviewer` haben entschieden, den FK **später** zu ergänzen (mit **AP-022/023**, inkl. **Umbau der AP-017-Test-Fixtures** auf echte Bestellungen) — es besteht **kein Mandanten-Risiko**, da RLS und `tenant_id` auf beiden Tabellen greifen.
**Erledigt (AP-022, 2026-10-08):** Migration `0005` legt den zusammengesetzten FK `order_events (tenant_id, order_id) → orders (tenant_id, id)` an; die AP-017-Fixtures (`event-seq`, `append-order-event-idempotency`, `seq-order-invariant`, `order-rls-grants`) sind auf **echte** Bestellungen umgebaut (`seedOrder`-Helfer). Der FK ist **NOT VALID** angelegt: `FORCE ROW LEVEL SECURITY` auf `orders` blockiert den sofortigen Validierungs-Scan über den Bestand; **neue** Zeilen werden voll geprüft. **Folgeaufgabe (offen):** einmalige Prüfabfrage auf verwaiste Ereignisse (Ereignis mit `order_id`, zu dem keine Bestellung existiert), danach `VALIDATE CONSTRAINT` unter einer Rolle mit `BYPASSRLS` (Wartungsschritt, nicht die Laufzeitrolle) — als eigene kleine Migration/Betriebsschritt vor dem ersten echten Betrieb.
**Wer:** Entwicklung / `architect` / `database-reviewer` — FK erledigt; die Validierung (`VALIDATE CONSTRAINT`) bleibt als Folgeaufgabe.

### Q58 · Wo liegt das Bausteine-CSS (Komponenten) im Repo, sobald Oberflächen-Code entsteht? ✅ beantwortet (Sirat, 2026-10-18, AP-038)
**Warum wichtig:** Das Design-System „Fokus“ lebt als privates Claude-Design-System „fluvo Fokus“ (Markenbuch, Bausteine mit Live-Vorschau, Referenz-Screen Annahme). Im Repo liegen bislang nur `docs/konzept/oberflaechen/design-system/tokens.css` und `pruefung/kontrast.mjs` (ADR 0032, Nachtrag). Die Bausteine (im Artifact als Komponenten / `bundle.css`) haben noch keinen Ort im Repo. Sobald der erste Oberflächen-Code entsteht, muss feststehen, wo die Bausteine als versionierter, prüfbarer Code liegen und wie sie mit dem Artifact synchron gehalten werden (ein Wert ändert sich an beiden Stellen, ADR 0032) — sonst droht eine zweite Quelle der Wahrheit.
**Beide Wege offen halten:** `tokens.css` bleibt die einzige Werte-Quelle; die Bausteine beim ersten UI-Code als Code ins Repo übernehmen, das Artifact bleibt Vorschau/Markenbuch.
**Herkunft:** ADR 0032 (Nachtrag), AP-037.
**Wer:** Entwicklung / Sirat, im ersten Oberflächen-Code-AP.
**Antwort Sirat 2026-10-18 (AP-038):** Die Bausteine liegen als `docs/konzept/oberflaechen/design-system/bausteine.css` neben `tokens.css` (gleicher Inhalt wie `components/bundle.css` im Artifact; Änderungen an beiden Stellen). Prototyp und spätere App nutzen dieselbe Datei.

### Q87 · Star-Drucker: Überträgt er Bons an die Star-Cloud? ✅ erledigt (Sirat, 2026-11-05, AP-002)
**Antwort Sirat 2026-11-05:** Die Bon-Inhalte landen nicht in der Star-Cloud, das Thema ist damit für fluvo irrelevant. Digital Journal zeigte am testweise verbundenen Gerät nur Anzahl und Länge der Drucke. Eine Bestätigung von Star liegt nicht vor.

### Q50 · Verhalten von `createOrder` für einen bereits geschlossenen Geschäftstag — ✅ erledigt (2026-11-13, AP-137)
**Entschieden (Sirat 2026-11-13):** Ablehnung. Eine Bestellung für einen abgeschlossenen Geschäftstag wird mit `day_closed` abgelehnt, auch wenn Anlage und Abschluss gleichzeitig laufen. Künftige Tage lassen sich nicht abschließen (`future_day`).


### Q79 · Echtes CSS-Pixelmaß des Pilot-Tablets (Breite, Höhe, Pixeldichte; mit und ohne Tastatur) ✅ **beantwortet 2026-11-02**
Die feste Tablet-Höhe auf „Neue Bestellung" greift nur ab > 1100 × > 520 CSS-Pixel ([ADR 0047](decisions/0047-feste-tablet-hoehe-neue-bestellung.md)); am 2026-11-02 griff sie nicht. Vom echten Maß hängen die Schwellen von E-d1, die Schwelle des Modus „Tastatur offen" (600 px) und das Testmaß `PILOT` ab.
**Antwort (Messung Sirat am Tablet, 2026-11-02, Inkognito-Tab):** **1280 × 800 CSS-Pixel**, `devicePixelRatio` **1,5**, `screen.avail` 1280 × 755, Systemschrift normal (`1rem` = 16 px). Chrome mit Adressleiste: `innerHeight` **659**; **installierte App ≈ 755**; mit offener Tastatur **≈ 400** (geschätzt, `interactive-widget=resizes-content`). Folgen: Die Schwelle > 1100 × > 520 greift ohne Tastatur — die Annahme aus Vorführung 1 war falsch, Ursache war Q63. Testmaß `PILOT` auf 1280 × 755 bei Dichte 1,5 gesetzt (`e2e/hoehe-tablet-pilot.spec.ts`), Schwellen unverändert. Für PR 2 passt die Schwelle 600 px. Die Playwright-Vorlage „Galaxy Tab S4" (1138 × 712, Dichte 2,25) ist nicht das Gerät; Q53 (Modell) bleibt offen. (Messseite nur in der Build-Ausgabe; Service Worker beantwortet jede Navigation außer `/api/*` mit der App → Inkognito-Tab nötig, CSP blockiert Inline-Skripte.)
**Wer:** Sirat (Messung) — erledigt.

### Q32 · TLS zur Datenbank vor dem ersten Betrieb Pflicht ✅ erledigt (Sirat, 2026-11-16, ADR 0064)
**Entschieden (ADR 0059, für den Bau umgesetzt in [ADR 0064](decisions/0064-server-aufstellung-und-deploy-befehl.md), AP-155):** Die Datenbank bleibt **ohne TLS** im internen Docker-Netz desselben Servers ohne offenen Port (Weg A), abgesichert über feste Subnetze, `pg_hba` je Netz und `scram-sha-256`. Der Weg zu TLS bleibt an allen vier Zugängen (Programm, Umbau, Sicherung per node-pg und per `pg_dump`) über die Felder `FLUVO_PG_TLS`/`FLUVO_PG_TLS_CA_FILE` offen; erlaubt ist nur `verify-full` mit eigener Zertifikatsdatei. Pflicht wird TLS erst, wenn die Datenbank vom Server weg oder zu einem verwalteten Dienst zieht — steht in „Wann neu bewerten" von ADR 0059/0064.
**Wer:** Sirat / `security-reviewer` — erledigt.

### Q66 · Index-Migrationen auf `order_events` ohne `CONCURRENTLY` auf echtem Datenbestand ✅ erledigt (Sirat, 2026-11-16, ADR 0064)
**Entschieden (ADR 0059, für den Bau umgesetzt in [ADR 0064](decisions/0064-server-aufstellung-und-deploy-befehl.md), AP-155):** Weg A — Umbauten laufen nur im Deploy-Befehl außerhalb der Öffnungszeit über den eigenen Umbau-Läufer `apps/api/ops/migrate.ts`, mit `lock_timeout` (5 s) und nur hinzufügend. Weg B (`CREATE INDEX CONCURRENTLY`) bleibt als spätere Option; ihr Auslöser „ein Umbau sperrt auf dem Testserver spürbar lange" steht in „Wann neu bewerten" von ADR 0059/0064.
**Wer:** Sirat / `architect` — erledigt.

---

### Q60 · Markenprüfung — ✅ beantwortet (Sirat, 2026-11-16, ADR 0063)
„fluvo“ kollidiert mit einer eingetragenen Marke. Das Produkt heißt jetzt **„flovu“**, die Wortmarke wird klein geschrieben. Der Anwalt hat den Namen am 2026-11-16 freigegeben. Die Domain folgt Weg A aus ADR 0059 Frage 5 (AP-152), umbenannt wird nach Epic [AP-166](arbeitspakete/AP-166-umbenennung-flovu.md) ([ADR 0063](decisions/0063-produktname-flovu.md)).
**Wer:** Sirat — erledigt.

---

### Q45 · Löschweg Klasse a und Betroffenenrechte als eigene Scheibe ✅ beantwortet (Sirat, 2026-11-19, [ADR 0066](decisions/0066-kundeneintrag-und-loeschweg.md); gebaut AP-080/088)
Löschweg und Betroffenenrechte sind als eigene Scheibe entworfen und gebaut: `eraseCustomerData` löscht tabellen-/regelscharf nur Klasse a (Kundeneintrag, Kundendaten der Bestellung, Positionsnotizen aller Fassungen), der Beleg (b) bleibt; Einstiege Rufnummer und Bestellnummer; offene Bestellungen werden nie gelöscht. Personenfreies Löschregister (`deletion_log`) zum zweiten Ort, nach einem Rückspielen über `register-apply`/`replayErasures` angewandt. Auskunft-Route und Inhaber-Oberfläche „Kundendaten" folgen noch in AP-088; Fristen bleiben beim Anwalt (Q10).
**Wer:** Entwicklung / `architect` / Sirat — erledigt (Fristen Q10).

### Q85 · Telefon-KI am bekannten Lieferort: ohne Adresse oder volle Adresse? ✅ beantwortet (Sirat, 2026-12-08, Plan V4 / AP-192, ADR 0070)
Die KI verlangt immer die volle Adresse und prüft selbst, dass sie echt ist (`createOrder` prüft nur, ob ein Wert da ist). Nennt der Anrufer nur einen Ort, übergibt sie an einen Menschen (FA-03). Die Ausnahme für bekannte Orte (FA-24) bleibt zurückgestellt; sie käme an der Akteur-Regel im Schema dazu. Beim nächsten Aufräumen ins Archiv.
**Wer:** Sirat — erledigt.

### Q62 · Handannahme-Prototyp (AP-039): „Adresse merken?" nach Übernahme ✅ beantwortet (Sirat F1, 2026-11-19, [ADR 0066](decisions/0066-kundeneintrag-und-loeschweg.md))
Nach Übernahme eines gemerkten Kunden steht „Adresse merken?" auf **Ja**, umstellbar; „Nein" lässt den bestehenden Eintrag unverändert (nur ein Widerruf oder die Löschung entfernt ihn), und nur eine Bestellung mit „Ja" frischt den Eintrag auf. Die übrigen Produktregeln aus dem früheren Q62 sind längst entschieden (Name nur Hinweis, Gesamtpreis von Hand, weiche Adressfelder, Preisregel „Ohne"); der eine noch offene Punkt (Übersteuern des Annahmestopps bei „keine Lieferung mehr") ist nach **Q97** abgespalten.
**Wer:** Sirat — erledigt.

### Q70 · Rufnummern-Normalisierung (kein E.164) ✅ beantwortet (Sirat F2, 2026-11-19, [ADR 0066](decisions/0066-kundeneintrag-und-loeschweg.md); gebaut AP-080)
Entschieden: ein bereinigter Ziffern-Suchschlüssel `phone_key` (nur Ziffern, Inlandsform je Restaurant, `phoneKeyOf`) ohne neue Abhängigkeit — `customers.phone_key` mit `unique (tenant_id, phone_key)`, `order_customer_details.contact_phone_key` analog (bewusst ohne Index). Echtes E.164 (`libphonenumber`) bleibt zurückgestellt und wird bei zweitem Land / portierten Nummern neu bewertet (ADR 0066).
**Wer:** Sirat — erledigt.

### Q84 · Gelöschte Kundendaten sehen aus wie ein kaputter Beleg ✅ beantwortet ([ADR 0066](decisions/0066-kundeneintrag-und-loeschweg.md); gebaut AP-088)
Der Löschweg unterscheidet „gelöscht" von „kaputt": eine gelöschte Bestellung trägt das Ereignis `customer_data.erased`; die Lesewege (Annahme und `GET /api/owner-log/orders/:id`) zeigen daraufhin „Kundendaten gelöscht" statt „Inhaber verständigen".
**Wer:** `architect` — erledigt.

### Q93 · Ortsvorwahl je Restaurant für den Rufnummern-Abgleich ✅ beantwortet (Sirat, 2026-12-02 E16 und 2026-12-11; gebaut AP-217)
Der Suchschlüssel ergänzt beim Schreiben die Ortsvorwahl des Restaurants, wenn die Nummer weder mit 0 noch mit + beginnt; nur genauer Treffer. Die Vorwahl ist eine Einstellung je Restaurant, vorerst gesetzt per Befehl `pnpm tenant:area-code`, der den Bestand umstellt ([ADR 0066](decisions/0066-kundeneintrag-und-loeschweg.md) Nachtrag 2026-12-11).
**Wer:** Sirat — erledigt.

### Q108 · Minutenkontingent im Briefing gegen Provision ✅ beantwortet (Sirat, 2026-12-01)
Briefing §2 Nr. 21 lautet jetzt: Monats-Abo je Modul plus Provision auf den Warenwert der KI-Bestellungen; „KI wird nie abgeschaltet“ bleibt. Sekunden und Nachrichten werden weiter gemessen, als Kosten. Nachgezogen: Briefing §4, §5.1, §5.4, §7, §8. Offen: FA-21 nachziehen.
**Wer:** Sirat — erledigt.

### Q109 · Einzelposten je Bestellung im Betreiber-Bereich ✅ beantwortet (Sirat, 2026-12-01)
Weg a: Ausnahme nur für die Abrechnung. Der Betreiber sieht je provisionspflichtiger Bestellung Bestellnummer, Zeit, Kanal, Warenwert und Status, nie Inhalt oder Kundendaten. FA-22 trägt den Nachtrag; für Gesundheits-Übersicht und Support gilt FA-22 unverändert.
**Wer:** Sirat — erledigt.

### Q110 · Warenwert bei Änderung oder Teil-Storno nach der Anlage ✅ beantwortet (Sirat, 2026-12-08)
Es zählt der Warenwert bei Anlage durch die KI, nach Angebots-Rabatten, ohne Liefergebühr und Zuschläge. Spätere Änderungen, Teil-Storno und eine Hand-Summe ändern die Provision nicht. Der Wert wird bei Anlage fest abgelegt.
**Wer:** Sirat — erledigt.

### Q59 · Schrift Nunito im Produkt selbst hosten (DSGVO) ✅ beantwortet (Sirat, 2026-10-18, ADR 0032)
Von einem fremden Schriften-Dienst geladen, überträgt der Browser die Nutzer-IP an Dritte. [ADR 0032](decisions/0032-design-system-fokus.md), Folgen: Nunito wird im Produkt selbst gehostet. Umgesetzt in `apps/web-staff/src/fonts/`.

### Q86 · E2E-Tests in der GitHub-CI ✅ beantwortet (Sirat, 2026-12-02, AP-199)
Ja: Sirat hat den Plan am 2026-12-02 freigegeben ([AP-199](arbeitspakete/AP-199-e2e-in-ci.md)): wöchentlich, von Hand und bei Pull Requests, die Oberfläche oder Tests berühren. Seit 2026-12-17 ist die Torprüfung `e2e-gate` Pflicht für den Merge ([AP-238](arbeitspakete/AP-238-main-schutz.md)).

### Q55 · Ruhende Agenten und Skills behalten, als ruhend kennzeichnen oder entfernen? ✅ beantwortet (Sirat, 2026-12-26)
Behalten: `react-reviewer`, `a11y-architect`, `fluvo-printing` und `fluvo-offline-pwa` beschreiben heute gebauten Code. Die Offline-Warteschlange steht dort als „später“ ([ADR 0072](decisions/0072-offline-warteschlange-geplant-nicht-gebaut.md)).

### Q64 · HTTPS-Aufruf vom zweiten Gerät ✅ beantwortet (Sirat, 2026-12-26)
Gelöst für das normale WLAN; im Gast-WLAN der FRITZ!Box sind Geräte voneinander abgeschottet. Ob Safari dort etwas anderes zeigte, wird nicht weiter verfolgt. Anleitung: [betrieb-tablet-vorfuehrung.md](betrieb-tablet-vorfuehrung.md).

### Q37 · Kategorie-Gruppierung und Varianten im Karten-Leseweg ✅ beantwortet (Entwicklung, 2026-12-24)
`readOrderingMenu` liefert die Karte nach Kategorie mit Größen, Preisen und Extras für die Annahme. Die Website bekommt eine eigene öffentliche Antwortform aus demselben Leseweg ([ADR 0078](decisions/0078-website-im-einen-deployment.md) Punkt 5). Die Telefon-KI nutzt eine Namensliste ([ADR 0068](decisions/0068-telefon-ki-vorlage-agent-je-restaurant.md)).
