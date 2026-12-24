# AP-133 — Architektur-Entwurf (Anmelde-Drossel)

Stand 2026-11-13, Architekt. Grundlage: ADR 0025, 0035, 0036 (D2), 0045 (Punkt 7),
`.claude/rules/security.md`, Regeln 1 und 8. Ergänzt die AP-Datei, ersetzt sie nicht.

## 1. E4-01 — Empfehlung: IP-Stufe vor der Token-Drossel (Variante a, als Kombination c)

**Vorgeschlagen:** Eine prozesslokale **IP-Stufe als preHandler VOR** der bestehenden Token-Drossel
auf den drei öffentlichen Wegen `/auth/login`, `/auth/people`, `/invitations/redeem`. Schlüssel ist
`request.ip`, **ohne globalen Deckel**, Speicher durch Verdrängung begrenzt (`maxKeys`) — genau das
Muster, das `/health` schon trägt (ADR 0045 Punkt 7, `DEFAULT_HEALTH_THROTTLE`). Die bestehende
Token-Drossel (`createThrottle`, je-Hash + globaler Deckel 6.000/min) **bleibt unverändert** dahinter.

**Warum das E4-01 löst:** Die IP-Stufe lehnt eine Flut aus einer Quelle nach ihrer Schwelle ab,
**bevor** Token-Hash gebildet, DB berührt und der globale Deckel verbraucht wird. Damit kann eine Flut
mit Zufalls-Token den geteilten globalen Deckel nicht mehr erschöpfen (um 6.000/min zu erreichen,
bräuchte es ~50 gleichzeitig flutende IPs — im LAN-Piloten praktisch ausgeschlossen). Die DB-Last der
Flut fällt weg: nach der IP-Schwelle kein Lookup mehr. Der globale Deckel bleibt als Rückfall und für
die bestehenden Tests erhalten; die IP-Stufe schützt ihn vor der Einzelquellen-Erschöpfung.

**Abgewogen gegen Variante b (unbekannte Token in eigenes Budget):** verworfen. Die Route weiß **vor**
dem Lookup nicht, ob ein Token bekannt ist — Drosseln läuft als preHandler vor dem Handler/DB-Lookup.
Um zu klassifizieren, müsste man je Flut-Anfrage zuerst die DB fragen (genau die teure Last, die wir
vermeiden) oder einen In-Memory-Cache bekannter Token-Hashes halten (neues bewegliches Teil, Staleness,
eigene Begrenzung — Prüfliste 8). Zudem ist der erste Treffer eines bekannten Geräts von dem eines
unbekannten Token nicht unterscheidbar. Die IP-Stufe erreicht dasselbe Ziel billiger und bewährt.

**Voraussetzung (ausdrücklich benennen):** Die IP-Stufe wirkt nur, wenn jede Quelle ihre eigene
Quell-IP hat. Im Piloten (alles im LAN, Server same-origin) hat jedes Tablet seine eigene LAN-IP → je
Tablet eine Stufe, kein NAT zwischen Tablet und Server. **Hinter einem späteren Reverse-Proxy ohne
`trustProxy` sähen alle dieselbe IP** — dann sperrte die Stufe entweder alle aus oder müsste
abgeschaltet und das Limit an den Netzrand verlegt werden. Beides ist **nicht Teil dieses Pakets**
(ADR 0035/0036: Proxy-/shared-state-Drossel und `trustProxy` erst vor dem Internet-Betrieb).

**Speicher:** Schon heute begrenzt — `createThrottle` verdrängt den am längsten nicht getroffenen
Schlüssel bei `size > maxKeys` (throttle.ts, Zeile 80–84). Die IP-Stufe erbt diese Grenze; eine Flut
mit Zufalls-IPs/-Token lässt die Map nicht unbegrenzt wachsen.

## 2. Konkrete Werte

- **IP-Stufe (neu):** `limit` 120/min je IP, `windowMs` 60.000, `maxKeys` 10.000, **kein globaler
  Deckel** (`globalLimit = +Infinity`, wie `/health`). Eine Instanz, von den drei Wegen geteilt. 120
  ist großzügig für ein Tablet (Mensch meldet sich selten an) und > jede Zahl der Bestandstests.
- **Token-Drossel (unverändert):** `DEFAULT_THROTTLE` 60/min je Hash, globaler Deckel 6.000/min.
- **Antwort bei Überschreitung (wie heute):** `429` mit `Retry-After` (Sekunden bis Fensterende), Body
  fest `{ "error": "too_many_requests" }`, **kein Echo**. Höchstens **eine** personenfreie Warnzeile je
  Fenster, Ereignis **`throttle.ip_cap`** (NICHT `throttle.global_cap`, sonst stört es die
  Bestandstest-Filter), **ohne IP, ohne Token, ohne Hash** (Regel 8; `ip` ist im Logger geschwärzt).

## 3. E4-06 — Abgelehnter Betreiber-Schlüssel (`POST /invitations`)

- **Schlüssel:** `request.ip` (Body ist hier noch ungeprüft, keine Tenant-/Geräte-ID verfügbar).
  Eigene, kleine Instanz — **rührt die geteilte Anmelde-Drossel nicht an** (Bestandstests bleiben grün).
- **Nur Ablehnungen zählen:** Der Schlüsselvergleich (`operatorKeyMatches`, zeitkonstant, kein DB) läuft
  zuerst; **nur bei Fehlschlag** wird gedrosselt. Ein korrekter Schlüssel wird **nie** gedrosselt — ein
  echter Betreiber wird nie ausgesperrt (auch nicht hinter Proxy/gemeinsamer IP).
- **Grenze:** `limit` 10/min je IP, `windowMs` 60.000, kein globaler Deckel, `maxKeys` begrenzt.
  Über der Schwelle `429` + `Retry-After` statt `401`; sonst weiter `401` generisch.
- **Warnzeile:** höchstens **eine je Fenster**, Ereignis **`operator_key.rejected`**, Felder: **nur der
  Ereignisname** (feste Meldung). **Keine** IP, **kein** Schlüssel, **kein** Header-Wert. Zweck: ein
  Durchprobieren fällt auf, ohne das Log zu fluten und ohne Personenbezug.

## 4. Testliste (Verhalten, zuerst rot)

IP-Stufe / E4-01:
1. Eine IP über der Schwelle auf `/auth/login` → `429` nach dem Limit; darunter normal durch.
2. **Abnahme:** Flut mit wechselnden Zufalls-Token aus **einer** IP wird nach der IP-Schwelle gebremst;
   danach meldet sich ein bekanntes Gerät aus **anderer** IP mit `200` an (kleiner injizierter Config,
   Struktur „10.000 unbekannte Codes, dann bekanntes Gerät normal“ → Token-Deckel bleibt frei).
3. Unter der IP-Schwelle erreicht die Anfrage weiter die Token-Drossel (IP-Stufe transparent) — sichert
   die Annahmen der Bestandstests (`throttle.db.test.ts`: 4 bzw. 5 Anfragen aus 127.0.0.1).
4. Gebremste Anfrage: `429` + `Retry-After`, Body ohne Token/IP; Log enthält weder Token noch Hash noch
   IP; höchstens eine `throttle.ip_cap`-Zeile je Fenster.
5. Zählerstruktur der IP-Stufe wächst unter einer Flut vieler IPs **nicht unbegrenzt**:
   `size() <= maxKeys` (Verdrängung) — analog zum Bestandstest „bounds the stored key space“.
6. `/auth/people` und `/invitations/redeem` tragen dieselbe IP-Stufe (je ein Weg).
7. **Voraussetzung dokumentiert:** bekanntes Gerät aus **derselben** gefluteten IP wird mit-gebremst
   (erwartet, mit Verweis auf die NAT/Proxy-Voraussetzung im ADR).

E4-06:
8. Falscher Betreiber-Schlüssel: zunächst `401`; nach der IP-Schwelle `429` + `Retry-After`.
9. Korrekter Schlüssel wird **nie** gedrosselt, auch nach vielen vorherigen Ablehnungen derselben IP.
10. Je Fenster höchstens eine `operator_key.rejected`-Zeile; Log enthält **nicht** Schlüssel oder IP.
11. Zählerstruktur der Ablehnungs-Drossel unter einer Flut vieler IPs begrenzt (Verdrängung).

Dazu: `logger-no-pii`-Test um die neuen Wege/Ereignisse erweitern.

## 5. FEST / STACK / ADR

- **Berührt [FEST] Regel 8:** zentral — die IP ist ein Personendatum und darf **nie** ins Log (Logger
  schwärzt `ip`; `/health` loggt sie nie). Der Entwurf hält das ein: IP nur als Schlüssel im Speicher,
  Warnzeilen ohne IP/Token/Schlüssel. **Keine [FEST]-Entscheidung wird neu verhandelt.**
- **Regel 1:** eingehalten — prozesslokal, in-memory, **keine** neue Abhängigkeit, **kein** Redis,
  **kein** neuer Dienst. Zwei kleine neue Zähler-Instanzen, sonst keine beweglichen Teile.
- **[STACK] unverändert; widerspricht ADR 0025/0036 nicht** — es ist dieselbe prozesslokale Linie, nur
  um eine IP-Stufe erweitert, die `/health` (ADR 0045 Punkt 7) bereits trägt. `trustProxy` und der
  Netzrand-Drossel bleiben wie dort offen (vor Internet-Betrieb).

**Kein neuer ADR nötig, aber ein kurzer Nachtrag zu ADR 0036** (hält die Drossel-Geschichte an einem
Ort). Entwurf:

> **Nachtrag (AP-133) — IP-Stufe für die Anmelde-Lesewege und Drossel abgelehnter Betreiber-Schlüssel.**
> Vor der Token-Drossel von `/auth/login`, `/auth/people` und `/invitations/redeem` sitzt eine
> prozesslokale IP-Stufe (Schlüssel `request.ip`, ohne globalen Deckel, Speicher durch Verdrängung
> begrenzt) — dasselbe Muster wie `/health` (ADR 0045 Punkt 7). Sie verhindert, dass eine Flut mit
> Zufalls-Token den geteilten globalen Deckel erschöpft, und sie wirkt billig vor dem DB-Lookup. Die
> Stufe setzt voraus, dass jede Quelle ihre eigene Quell-IP hat; im LAN-Piloten trifft das zu, hinter
> einem späteren Proxy braucht es `trustProxy` oder ein Netzrand-Limit (ADR 0035, nicht Teil dieses
> Pakets). Zusätzlich drosselt eine eigene Instanz **abgelehnte** Betreiber-Schlüssel je IP und schreibt
> höchstens eine personenfreie Warnzeile (`operator_key.rejected`, ohne IP/Schlüssel) je Fenster; ein
> korrekter Schlüssel wird nie gedrosselt. IP bleibt reiner Speicherschlüssel, nie geloggt (Regel 8).

**Echte Fachentscheidung für Sirat (hält beide Antworten offen):** die IP-Stufe **jetzt im Prozess**
bauen (Pilot, LAN) und die Proxy-/`trustProxy`-Frage ausdrücklich dem Internet-Betrieb überlassen (ADR
0035/0036) — statt sie jetzt schon an den Netzrand zu verlegen. Diese Variante schließt weder „bleibt im
Prozess“ noch „wandert später an den Rand“ aus. Empfehlung: so bauen. Zu bestätigen sind nur die Werte
(IP 120/min; Betreiber-Ablehnung 10/min) und die benannte NAT/Proxy-Voraussetzung.
