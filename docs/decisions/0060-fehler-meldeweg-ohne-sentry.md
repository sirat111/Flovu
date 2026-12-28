# 0060 · Fehler-Meldeweg ohne Sentry: eigener Meldepunkt, Nachricht über den Wächter

- **Status:** angenommen
- **Datum:** 2026-11-15
- **Stufe:** [STACK] — **Abweichung vom Briefing:** §4 „Monitoring“ nennt „Sentry (EU-Region), strukturierte Logs ohne personenbezogene Daten“. Für den Piloten ersetzt ein eigener Meldeweg den Sentry-Teil; die strukturierten Logs ohne Personendaten bleiben. Keine [FEST]-Entscheidung wird berührt.
- **Entschieden von:** Sirat, 2026-11-15 (Grundsatz: eigener Meldeweg, feste Feldliste, Nachricht über den Wächter, austauschbare Anschlussstelle). Die Form unten legt der Architekt fest, soweit das Folge-Paket sie braucht; den Inhalt der Nachricht hat Sirat am 2026-11-15 entschieden (Abschnitt 8, Weg b: nur feste technische Kennungen, keine IDs); zwei Punkte sind noch offen (Abschnitt „Offen für Sirat“).
- **Gegengelesen:** `security-reviewer` und `compliance-guard` (2026-11-15), Befunde eingearbeitet.
- **Beantwortet:** den Sentry-Teil von Q52 und Q76. Der Drossel-Teil von Q52 bleibt dort.

## Anlass

Vor dem ersten Betrieb im Internet muss jemand erfahren, wenn etwas schiefgeht (Q52, AP-089). Heute landet ein Serverfehler nur im Protokoll des Servers (`request failed` im Fehler-Handler von `apps/api/src/app.ts`), Fehler ruhender Datenbank-Verbindungen auf stderr (AP-076), gescheiterte Zustellungen des Ereignis-Wegs als Logzeile `dispatch_delivery_failed` (AP-150). Die Tablet-App schreibt Fehler nur in die Konsole des Geräts (`ui-render-error`, `transport-listener-error`, …); ein Schema-Bruch (die Antwort des Servers passt nicht zur erwarteten Form) zeigt dem Personal einen allgemeinen Fehler, und niemand bei fluvo erfährt davon (Q76). Agenten haben keinen Zugang zur Produktion (ADR 0059 Frage 11), Sirat liest Protokolle nur per SSH.

## Entscheidung

Server und Tablet-App melden Fehler an **einen Meldepunkt im Server**: eine austauschbare Anschlussstelle (Regel 10), die nur eine **feste Liste von Feldern** annimmt, gleiche Fehler **bündelt** und die Nachricht an Sirat über den **Wächter-Dienst aus ADR 0059 Frage 9** schickt — denselben Dienst wie der Alarm der Sicherung, aber mit eigener Melde-Adresse. Die Nachricht trägt nur feste technische Kennungen ohne Bezug zu Restaurant oder Person; die IDs bleiben im Protokoll auf dem Server (Abschnitt 8). Die Tablet-App meldet an einen eigenen fluvo-Endpunkt, nicht an einen fremden Dienst. Jede Meldung des Servers steht außerdem als Logzeile im Protokoll des Servers, Meldungen der Geräte gedeckelt (Abschnitt 5). Kein zusätzlicher Dienstleister neben dem Wächter. Sentry oder ein anderer Dienst kann später als weitere Umsetzung derselben Anschlussstelle eingehängt werden, ohne Umbau der meldenden Stellen.

## Betrachtete Wege

| Weg | Folgen |
|---|---|
| A · Sentry, EU-Region (Briefing) | Oberfläche mit gruppierten Fehlern, Fundstelle im Code, Verlauf. Neuer Unterauftragsverarbeiter mit Vertrag und AVV vor dem Start. Das SDK sammelt von sich aus Kontext (Adresse, Kopfzeilen, Brotkrumen, Eingaben); Regel 8 hängt dann an der richtigen Abschalt- und Filter-Einstellung, nicht daran, was fluvo ausdrücklich hineinschreibt. Ein SDK mehr im Server und im Browser. |
| **B · eigener Meldeweg (gewählt)** | kein neuer Dienstleister, kein neues SDK; hinaus geht nur, was fluvo ausdrücklich in die Feldliste schreibt. Keine Oberfläche, keine Gruppierung über Fassungen hinweg, keine Fundstelle in der Nachricht; Einzelheiten nur im Protokoll auf dem Server. Bündelung und Schutz des Endpunkts baut fluvo selbst. |
| C · nur Protokolle, keine Benachrichtigung | am wenigsten Arbeit. Fehler fallen erst auf, wenn Sirat ins Protokoll schaut oder das Restaurant anruft — genau das soll AP-089 verhindern. Tablet-Fehler blieben ganz unsichtbar. Verworfen. |

Begründung für B (Sirat): ein Restaurant, wenige Fehler; kein weiterer Dienstleister vor dem Start; Regel 8 ist leichter zu halten, weil nur ausdrücklich Hineingeschriebenes hinausgeht; der Wächter ist ohnehin entschieden.

## Form für den Bau

### 1 · Aufbau

- **Anschlussstelle** (Port, also eine Schnittstelle mit austauschbarer Umsetzung) `ErrorReporter` mit einer Methode `report(report)`; sie gibt nichts zurück, wirft nie — auch nicht, wenn schon der Bau der Meldung scheitert — und wird nie abgewartet. Name und Ort sind Vorschläge für den Plan.
- **Zwei Schemas** in `packages/schemas`, Typen per `z.infer` (eine Definition je Datenform): die **Eingangsform des Geräts** und die **interne Meldung** (beide in Abschnitt 3). Das Gerät kann nur die Eingangsform schicken; die interne Meldung baut allein der Server.
- **Umsetzungen:** (1) nur Protokoll — für Tests und lokalen Betrieb; (2) Protokoll plus Bündelung plus Nachricht an den Wächter — für Test- und Produktions-Server; später (3) Sentry oder ein anderer Dienst. Welche gilt, entscheidet eine Umgebungsvariable, beim Start mit Zod geprüft.
- **Melde-Adressen:** je Signal (Fehlernachricht, „Meldeweg lebt“, Sicherung, Datenträger) und je Umgebung eine eigene Melde-Adresse beim Wächter. Jede ist ein Geheimnis (ADR 0059 Frage 7 und 9). Der Programm-Container kennt nur seine beiden (Fehlernachricht, „Meldeweg lebt“), nie die der Sicherung oder des Datenträgers.
- Der Meldepunkt lebt in `apps/api`. Module (`packages/modules/*`) melden nicht selbst; ihre Fehlschläge meldet der Takt des Ereignis-Wegs, der sie schon heute protokolliert (AP-150).
- In der Tablet-App gibt es **eine** Stelle, an der gemeldet wird (Q76: „Melde-Adapter an einer Stelle einhängbar“); die bisherigen `console.error`-Aufrufe rufen sie zusätzlich auf.

### 2 · Was gemeldet wird

Die Fehlerart ist eine Kennung aus einer festen Liste (String-Literal-Union im Schema). Die Kennungen unten sind Vorschläge.

| Quelle | Ereignis | Fehlerart (Vorschlag) |
|---|---|---|
| Server | unerwarteter Fehler im Fehler-Handler (der 500er-Weg; 4xx wird nie gemeldet) | `server.unexpected` |
| Server | Fehler einer ruhenden Datenbank-Verbindung im Pool (AP-076) | `server.db_idle_connection` |
| Server | Zustellung an ein Modul **endgültig** gescheitert (AP-150; Zwischenversuche bleiben nur Logzeile, Warnstufe) | `server.dispatch_failed` |
| Server | unbehandelte Ablehnung eines Promise oder unbehandelter Fehler im Prozess | `server.process_unhandled` |
| Tablet | Schema-Bruch: Antwort mit Status 200 passt nicht zum Schema oder ist kein JSON (`readParsed` in `apps/web-staff/src/api/http.ts`) | `client.schema_mismatch` |
| Tablet | unerwarteter Fehler: Fehlergrenze der Ansicht, unbehandelte Ablehnung, Fehler beim Lesen einer Antwort (`status: 'error'` in `timedRequest`), Fehler im Inhaber-Bereich | `client.unexpected` |
| Tablet | werfender Zuhörer des Transport-Signals (`connectivity/transport-signal.ts`) — kann die Verbindungserkennung lahmlegen (Q76) | `client.transport_listener` |
| Tablet | Speicherfehler des Lese-Stands für den Ausfall (`outage/snapshot-store.ts`, ADR 0051) — naheliegend, im Plan bestätigen | `client.outage_snapshot` |

*Nachtrag 2026-11-30 (AP-086):* Neue Fehlerart `server.print_job_unprintable` — ein Druckauftrag, den der Drucker beim Abholen nicht drucken kann (kein aktiver Drucker, stornierte Bestellung, Exemplar schon offen), für alle Bon-Arten. Zuvor stand ein unbrauchbarer Auftrag nur im Log und blieb unbemerkt (Fund `silent-failure-hunter`); jetzt meldet ihn der Meldepunkt. Umgesetzt in `packages/modules/printing` / `apps/api`.

*Nachtrag 2026-12-02 (AP-087, Drucker-Störung sichtbar):* Drei weitere Fehlerarten des Drucks, alle nur mit Restaurant-, Bestell-ID und festem `error_type`, nie mit Statuscode, Text oder Body des Druckers:

- `server.print_job_waiting` — ein Bon wartet seit zwei Minuten auf seinen Drucker. Der Wächter-Takt im Serverprozess meldet jeden Auftrag einmal je Ursache — ändert sich die Ursache, kommt eine neue Meldung; `error_type` ist die Ursache aus dem Zustand **seines** Druckers (`printer_silent`, `paper_out`, `cover_open`, `printer_fault`, `printer_revoked`, sonst `job_waiting`). Bons von Bestellungen im Endzustand zählen nicht. Der Takt liest und merkt sich je Restaurant höchstens 1 000 Aufträge, die am längsten wartenden zuerst; ein Restaurant, dessen Durchlauf scheitert, behält seine Einträge, damit nichts doppelt gemeldet wird.
- `server.print_watch_failed` — der Wächter-Takt selbst ist gescheitert: `pass_failed` (ganzer Durchlauf), `tenant_failed` (ein Restaurant, mit Tenant-ID und SQLSTATE) oder `no_tenants` (der Rundblick fand kein Restaurant; der Takt bewacht dann nichts — gemeldet beim Eintritt, wieder erst, nachdem zwischendurch Restaurants gefunden wurden). Bei `pass_failed` und `tenant_failed` trägt die Logzeile den Typ des Fehlers (nur Typ, Code und Programmstellen).
- `server.print_job_failed` — der Drucker hat einen abgeholten Bon als fehlgeschlagen bestätigt; `error_type` ist fest `printer_reported_failure`. Der Bon steht zusätzlich als fehlgeschlagen im Druckzustand der Annahme (zwölf Stunden lang, bis dasselbe Exemplar neu angefordert oder gedruckt ist).

Ein Fehler beim Schreiben von Lebenszeichen und Zustand in der Abfrage des Druckers geht als `server.unexpected` (Modul `printing`, mit SQLSTATE) an den Meldepunkt; die Abfrage antwortet trotzdem normal.

Der Rundblick des Wächter-Takts über alle Restaurants (`listTenantIds` in `packages/db`) nutzt bewusst dieselbe Lese-Policy `retention_scan` wie die Löschfrist-Durchsicht (Migration 0049, ADR 0066): Sie gibt nur die Kennungen der Restaurants frei, nichts sonst. Eine zweite Policy mit gleicher Wirkung brächte nichts; ändert sich diese Freigabe, ändert sie sich für beide Takte.

*Nachtrag 2026-12-05 (AP-203, Abgleich der Telefon-KI mit Retell, ADR 0068):* Neue Fehlerart `server.voice_sync_failed` für den Takt des Moduls `voice`, nur mit Tenant-ID, Modul, festem `error_type` und höchstens SQLSTATE. Das Modul meldet nicht selbst: Es gibt Meldungen an den Takt-Durchlauf im Kern zurück, `apps/api` reicht sie an den Meldepunkt.

- **Aus dem Lauf eines Restaurants:** der Code, mit dem der Abgleich aufgibt (`failed`; ein Fehlercode des Anbieters oder `spec_invalid`, `no_agent`, `not_managed`), eine verlorene Sperre (`lease_lost`) und einmal am Tag die Erinnerung an einen liegengebliebenen `failed` (zuletzt gebuchter Code, sonst `failed_without_code`). Zwischenversuche und ein unveröffentlichter Entwurf stehen nur im Log.
- **Aus dem Takt selbst:** `tenant_failed` (ein Restaurant-Lauf warf, mit Tenant-ID), `scan_failed` (der Rundblick scheiterte) oder `pass_failed` (der ganze Durchlauf).
- Der HTTP-Status von Retell steht nur in der Logzeile, nie in der Meldung; Text oder Body von Retell nirgends.

*Nachtrag 2026-12-08 (AP-210, Aufräum-Takt der Angebote, [ADR 0070](0070-angebot-mit-nummer.md)):* Neue Fehlerart `server.quote_cleanup_failed` für den Takt, der abgelaufene Angebote aus `order_quotes` löscht. `error_type` ist fest:

- `pass_failed` — der Durchlauf scheiterte als Ganzes, etwa beim Rundblick über die Restaurants.
- `tenant_failed` — das Aufräumen eines Restaurants scheiterte; je Restaurant und Durchlauf eine Meldung, die übrigen Restaurants laufen weiter.
- `no_tenants` — der Rundblick fand kein Restaurant; gemeldet beim Eintritt, wieder erst, nachdem zwischendurch Restaurants gefunden wurden.

Mitgegeben werden nur Route `none`, der feste `error_type`, höchstens ein SQLSTATE als Fehlercode und bei `tenant_failed` die Tenant-ID; die Tenant-ID steht nur in der Logzeile, nie in der Nachricht an den Wächter (Abschnitt 8). Kein Fehlerobjekt, kein Text. Die eigene Logzeile des Takts trägt bei `tenant_failed` zusätzlich die Fehlerklasse aus fester Menge (`database`, `validation`, `other`).

*Nachtrag 2026-12-09 (AP-210, Ende eines Anrufs, [ADR 0070](0070-angebot-mit-nummer.md)):* Neue Fehlerart `server.voice_call_busy` — das Ende eines Anrufs fand das Gespräch gesperrt und wurde mit 503 abgewiesen, damit Retell es wiederholt; bleibt es belegt, bleiben die Angebote des Anrufs liegen. Gedrosselt einmal je Fenster, nur mit Route, Tenant-ID und festem `error_type` `busy`. Ebenfalls gedrosselt je Fenster und Klasse: `server.voice_check_failed` mit `call_ended` oder `foreign_call` aus `quote_order`, weil das erwartbare Übergaben sind. Diese Tore gelten je Restaurant, damit eines die Meldungen eines anderen nicht verdeckt; die Logzeile zur Meldung nennt die Zahl der unterdrückten. `conversation_busy` bleibt bewusst ungedrosselt: Ein belegtes Gespräch beim Ablegen ist selten und soll einzeln auffallen.

*Nachtrag 2026-12-09 (Betreiber-Anmeldung, [ADR 0071](0071-betreiber-zugang.md) Punkt 4):* Zwei neue Fehlerarten, beide nur mit Route und festem `error_type`, nie mit Herkunft, Kontoname oder Konto-ID:

- `server.operator_sign_in_cap` — der gemeinsame Deckel der Fehlversuche ist erreicht; bis zum Ende der Minute bekommen alle 429. `error_type` `failure_cap_reached`.
- `server.operator_locked` — fünf falsche Codes in Folge haben ein Betreiber-Konto hart gesperrt; je Eintritt einmal. `error_type` `hard_lock_entered`.

Öffnet der eingestellte Schlüssel das Geheimnis eines Betreiber-Kontos nicht, geht das als `server.unexpected` mit der Fehlerklasse `OperatorTotpKeyMismatch` an den Meldepunkt.

*Nachtrag 2026-12-16 (AP-229, Notdruck, [ADR 0010](0010-bon-nach-quittierung-hier-essen-raus-nie-abgeholt.md)):* Neue Fehlerart `server.print_unacknowledged_skipped` — eine Bestellung hat niemand quittiert, und auch von selbst kam kein Bon: kein aktiver Drucker (`error_type` `no_printer`, je Vorfall einmal) oder ein gescheiterter Takt `print_timeout` (`tenant_failed`, `scan_failed`, `pass_failed`). Eigene Art neben `server.print_first_bon_skipped`, weil hier im Laden noch niemand von der Bestellung weiß. Welche Bestellung scheiterte, steht nur als Kennung im Log (`unacknowledged_print_failed`).

*Nachtrag 2026-12-11 (Startprobe des Betreiber-Zugangs):* `server.operator_db_unreachable` — beim Start nimmt die Datenbank den Zugang `fluvo_operator` nicht an oder antwortet nicht. Der Server läuft für die Restaurants weiter. Gemeldet wird einmal je Start, nur mit dem SQLSTATE in `error_code` (fehlt, wenn die Datenbank nicht antwortete), ohne Fehlerobjekt, Fehlertext und Rechnernamen.

*Nachtrag 2026-12-16 (Live-Meldung, [ADR 0076](0076-live-meldung-sse-und-signal-aus-der-datenbank.md)):* Drei neue Fehlerarten, nur mit festem Typ, nie mit Inhalt oder Zugangsdaten:

- `server.live_signals_failed` — die lauschende Datenbank-Verbindung: `connection_lost` (je Ausfall einmal; die Tablets fragen so lange selbst nach), `payload_unreadable` oder `subscriber_failed` (beide deuten auf einen Fehler im Code).
- `client.sound_unavailable` — das Tablet kann keinen Ton abspielen. Ein nur gesperrter Ton wird nicht gemeldet, er steht als Hinweis auf dem Bildschirm.
- `client.wake_lock_failed` — das Tablet hält den Bildschirm nicht an, weil es das nicht kann oder ablehnt; je Hülle einmal.

*Nachtrag 2026-12-10 (AP-210 V4.4, `create_order`, [ADR 0070](0070-angebot-mit-nummer.md)):* Neue Fehlerart `server.voice_order_unavailable` — `create_order` bekam 503, damit Retell wiederholt: Die Frist von 6 s war um (`error_type` `deadline`) oder der Anruf gesperrt (`call_busy`). Gedrosselt einmal je Fenster und Restaurant mit eigenem Tor; die Logzeile zur Meldung nennt die Zahl der unterdrückten. Die Meldung trägt nur Route, Tenant-ID (fehlt, wenn die Frist vor der Zuordnung des Agenten ablief) und den festen Grund, nie Angebotsnummer, Name, Adresse oder Rufnummer. Ein Angebot, das nach Ablauf der Frist von `quote_order` nicht mehr festgeschrieben wird, meldet nichts Zusätzliches (`deadline_passed`); den Fristablauf meldet schon `server.voice_check_deadline`. Das Ende eines Anrufs wartet je Wartestelle nur noch 2 s statt 3 s.

*Nachtrag 2026-12-10 (AP-210 V4.4, Prüffunde, [ADR 0070](0070-angebot-mit-nummer.md)):* `server.voice_order_unavailable` deckt jetzt jeden unklaren Ausgang von `create_order` ab: dazu ein unerwarteter Fehler beim Anlegen (`failed`), ein unbekannter Agent (`unknown_agent`) und die Drossel (`throttled`); scheitert schon das Nachschlagen des Agenten, meldet `server.unexpected` mit dem Fehlerobjekt. Vor der Zuordnung zu einem Restaurant teilen sich diese Fälle ein eigenes Fenster. Ein unerwarteter Fehler beim Anlegen geht zusätzlich ungedrosselt als `server.voice_check_failed` mit seinem Fehlerobjekt hinaus (Klasse und SQLSTATE, nie die Meldung). `create_order` auf einem beendeten oder fremden Anruf meldet `server.voice_check_failed` jedes Mal, ungedrosselt; die Tore für `call_ended` und `foreign_call` gelten für alle anderen Telefon-Funktionen und heißen deshalb `checkCallEnded` und `checkCallForeign`. Eine Ablehnung des Kerns beim Anlegen (`order_rejected`, etwa ein Gericht nicht mehr verfügbar) ist erwartbar und meldet nichts. Neue Fehlerart `server.voice_quote_lost`: Ein Anruf endete ohne Bestellung und verwarf dabei mindestens ein noch gültiges Angebot — womöglich ging eine Bestellung verloren. Ungedrosselt, je Anruf einmal, nur Route, Tenant-ID und fester `error_type` `quote_lost`. Neue Fehlerart `server.print_first_bon_skipped`: Eine Bestellung wurde quittiert, aber ihr erster Bon entfiel mangels aktivem Drucker (`no_printer`), je Zustellung einmal, wie beim Nachdruck. Ist die Bestellung beim Zustellen schon storniert oder beendet (`order_ended`), entfällt der Bon gewollt: nur eine Info-Zeile, keine Meldung.

*Nachtrag 2026-12-11 (AP-218, Nachkontrolle der Telefon-KI, [ADR 0068](0068-telefon-ki-vorlage-agent-je-restaurant.md)):* Vier neue Fehlerarten, alle nur mit Route oder Takt, Tenant-ID und festem `error_type`, nie mit Anruf-ID, Rufnummer, Transkript, Variablen, Kosten oder einem Text des Anbieters. Die Namen bleiben beim Muster `server.voice_*` ohne Anbieternamen.
- `server.voice_max_duration` — ein Anruf endete, weil die Höchstdauer erreicht war (`error_type` `max_duration`); womöglich wurde ein Gast mitten in der Bestellung getrennt. Je Anruf einmal, beim ersten festgehaltenen Ende.
- `server.voice_provider_error` — ein Anruf endete mit einem Fehler beim Anbieter; `error_type` ist ein fester Code aus der Liste des Endgrunds (Sprachmodell, Ton, Spracherkennung, Telefonie, Kontogrenze, unbekannter Fehler). Kontogrenzen gehören dazu, weil ein abgewiesener Anrufer sonst niemandem auffiele. Je Anruf einmal.
- `server.voice_metering_gap` — der Takt `voice_call_audit` fand beim Abgleich der Anrufliste des Anbieters mit `voice_calls` eine Lücke in der Abrechnung ([FEST 21]): `end_missing` (Ende nachgetragen), `call_missing` (Anruf nachgetragen), `end_unknown` (eigener Anruf ohne Ende, den der Anbieter nicht kennt), sonst der Code des Anbieters oder das Scheitern des Takts. Je betroffenem Anruf eine Meldung.
- `server.voice_config_drift` — der Takt `voice_drift` fand die veröffentlichte Einrichtung eines Agenten beim Anbieter anders als den Soll-Stand: `verify_mismatch`, `foreign_publish` (eine neuere Version, die flovu nicht veröffentlicht hat) oder `not_found`, sonst der Code des Anbieters oder das Scheitern des Takts. Es wird nur gemeldet, nie selbst repariert.
Die Meldeart der Takte eines Moduls gilt seither je Takt, nicht mehr je Modul: `voice_sync` bleibt `server.voice_sync_failed`. Das im Studio vorgeschlagene `voice.create_failed` ist durch `server.voice_order_unavailable` und `server.voice_quote_lost` schon abgedeckt. Noch nicht gebaut, weil ihre Auslöser erst mit späteren Scheiben entstehen: `voice.transfer_failed`, `voice.webhook_fallback`, `voice.ticket_failed`, `voice.number_blocked`; offen bei Sirat: `voice.cost_over_threshold` (Schwelle) und die Tagessummen (was und wohin).

*Nachtrag 2026-12-12 (AP-221, Rückruf-Zettel, [ADR 0074](0074-rueckruf-zettel-im-kern.md)):* Neue Fehlerart `server.voice_ticket_unavailable` (im Studio `voice.ticket_failed`) — `escalate_to_human` bekam 503, damit Retell wiederholt: Es steht womöglich kein Rückruf-Zettel. Gründe, Drossel und Felder wie bei `server.voice_order_unavailable` (Frist hier 2 s), mit eigenem Tor, damit nicht die eine Meldung die andere verdeckt. Ein unerwarteter Fehler geht zusätzlich als `server.voice_check_failed` hinaus. Die Logzeile `voice.check` kann ein Merkmal tragen: `ticket_incomplete` (am Zettel fehlt etwas, das die KI schickte), `ticket_repeated` (der Anruf hatte schon einen Zettel, er blieb unverändert), `ticket_number_added` (er bekam nur die fehlende Nummer) oder `consent_ignored` (eine Antwort auf „Adresse merken?“ zählte nicht). Nie Grund, Nummer, Name oder Adresse. Löscht die tägliche Durchsicht einen Zettel, den niemand erledigt hat, geht das mit Restaurant und Anzahl hinaus (`retention_open_tickets_erased`).

*Nachtrag 2026-12-16 (Zugriff des Betreibers auf den Betrieb eines Restaurants, [ADR 0075](0075-betreiber-zugriff-auf-kundenbetrieb.md)):* Zwei Fehlerarten, nie mit Konto, Sitzungswert oder Fehlertext:
- `server.operator_audit_failed` — das Ende eines Zugriffs steht womöglich nicht im Betreiber-Protokoll; der Zugriff ist trotzdem beendet. `error_type` `customer_access_ended` (Schreiben gescheitert) und `customer_access_end_sink_failed` (eine Stelle nach dem Ende warf), beide mit Restaurant; `customer_access_shutdown_timed_out` (beim Herunterfahren waren Enden nach der Frist noch offen; Zahl und Restaurants stehen nur in der Logzeile).
- `server.customer_access_sweep_failed` — der Aufräum-Takt der Zugriffe ist gestört, ohne dass ein Ende fehlt: `account_check_failed` (die Kontoprüfung im Takt warf; der Zugriff bleibt) oder `pass_failed` (ein ganzer Durchlauf scheiterte). Je Art und Fenster von zehn Minuten einmal, ohne Restaurant.

*Nachtrag 2026-12-17 (AP-240/AP-239, Entscheidung vor dem Abheben und Notfall-Agent, [ADR 0067](0067-telefonweg-twilio-retell.md), [ADR 0068](0068-telefon-ki-vorlage-agent-je-restaurant.md)):* Vier neue Fehlerarten im Muster `server.voice_*` ohne Anbieternamen, alle nur mit Route oder Takt, Tenant-ID und festem `error_type`, nie mit Anruf-ID, Rufnummer oder einem Text des Anbieters.
- `server.voice_webhook_fallback` — der Notfall-Agent hat abgehoben, ohne dass der Webhook `call_inbound` ihn gewählt hat (Server ausgefallen, Frist abgelaufen oder leere Antwort). Erkannt bei `call_ended` des Notfall-Agenten über die Rolle `fallback`. `error_type` fest `webhook_fallback`. Je Anruf einmal; vom Webhook gewählt → keine Meldung. Deckt das im Studio vorgesehene `voice.webhook_fallback` ab.
- `server.voice_inbound_failed` — unerwarteter Fehler beim Entscheiden vor dem Abheben (z. B. Datenbank); die Antwort bleibt leer, der Notfall-Agent übernimmt. Mit Fehlerklasse und SQLSTATE, ohne Nummer, gedrosselt je Fenster.
- `server.voice_inbound_unusable` — Frage vor dem Abheben gültig signiert, aber unlesbar oder in fremder Form (`error_type` `unreadable` oder `malformed`); die Antwort bleibt leer, der Notfall-Agent übernimmt. Ohne Inhalt, gedrosselt je Fenster.
- `server.voice_number_mismatch` — **vorgesehen, erst mit der `to_number`-Gegenprobe aktiv** (bis dahin kein Auslöser, K36): Die angerufene Nummer passt nicht zum Restaurant des zugeordneten Agenten. `error_type` fest `number_mismatch`. Die Nummer steht nie in der Meldung, nur der feste Grund.

Seit 2026-12-18 meldet auch der Notfall-Agent über eigene Takte: `voice_fallback_sync` als `server.voice_sync_failed`, `voice_fallback_drift` als `server.voice_config_drift`, beide mit Präfix `fallback_` im `error_type`. `fallback_publish_pending` heißt: Ein neuer Entwurf, etwa mit geänderter zweiter Nummer, wartet auf `pnpm voice:publish-agent`.

Damit ist aus der Liste „noch nicht gebaut“ von 2026-12-11 `voice.webhook_fallback` erledigt; `voice.ticket_failed` war schon mit `server.voice_ticket_unavailable` (2026-12-12) abgedeckt. Offen bleiben `voice.transfer_failed` (Durchstellen scheitert, E6/V5) und `voice.number_blocked` (Sperrliste K38, V10) sowie `voice.cost_over_threshold` und die Tagessummen (bei Sirat).

*Nachtrag 2026-12-25 (Telefon-KI: Ausfall in Minuten statt Stunden, AP-283; Status: angenommen (Sirat, 2026-12-25)):*
- **Neue Art `server.voice_provider_down`.** Der Server fragt den Telefon-Anbieter alle 5 Minuten einmal lesend ab, für das ganze Konto statt je Restaurant. Ein Fehlschlag steht nur im Protokoll (`voice.provider_probe_failed`), der dritte in Folge wird gemeldet: 10 bis 15 Minuten nach Beginn. Hält der Ausfall an, erinnert er je Grund alle 6 Stunden; ein neuer Grund meldet sich sofort. Eine gedrosselte Probe (`rate_limited`) zählt nicht. `error_type` ist der feste Code des Anbieters (etwa `timeout`, `unauthorized`) oder `probe_failed`; kein Restaurant, kein Text. Die Entwarnung steht nur im Protokoll (`voice.provider_recovered`). Der Stand lebt im Prozess (ADR 0036). Ohne Verwaltungs-Schlüssel läuft keine Probe.
- **Was die Probe nicht sieht:** Sie fragt die Verwaltung des Anbieters, nicht seine Telefonie. Gestörte Leitungen, ein pausiertes Konto oder abwechselnd gelungene und gescheiterte Proben meldet sie nicht.
- **`server.voice_inbound_failed`** bekommt drei feste Gründe: `deadline` (das Entscheiden dauerte länger als 1 s, einmal je Fenster), `agent_unpublished` (keine veröffentlichte Fassung) und `agent_missing` (kein Agent), diese beiden einmal je Fenster und Restaurant. Nennt die Anfrage keinen oder einen unbekannten Agenten, meldet auch sie `server.voice_agent_unknown`.
- **`server.voice_config_drift`** bekommt den Grund `restored_version_stale`: Seit einem Tag gilt eine per Befehl wiederhergestellte Fassung (täglich).
- **`server.voice_metering_gap`** bekommt den Grund `call_failed`: Anrufe, die der Anbieter als gescheitert führt und die bei flovu ohne Ende oder ganz ohne Zeile sind, je Lauf und Restaurant einmal; die Zahl steht im Protokoll. **Ungeprüft:** Die Liste wird nach dem Beginn gefiltert; ob Retell darin auch Anrufe führt, die nie begonnen haben, sagt die Doku nicht.

*Nachtrag 2026-12-18 (Härtung des Zugriffs, [ADR 0075](0075-betreiber-zugriff-auf-kundenbetrieb.md) Nachtrag 2026-12-18):*
- **Neue Art `server.operator_customer_access_started` — ein Hinweis, kein Fehler.** Jeder begonnene Zugriff auf den Betrieb eines Restaurants geht einzeln und sofort hinaus, nach dem geschriebenen Beginn; `error_type` fest `customer_access_started`, Route `none`, Zähler 1. Diese Art **umgeht Bündel und Deckel** (Abschnitt 5) und zählt nicht gegen den Deckel der Fehler; die Grenze der Warteschlange gilt auch für sie. Das Restaurant steht nur in der Logzeile, nie in der Nachricht; das Konto nirgends. Scheitert die Meldung, beginnt der Zugriff trotzdem. Damit erhält der Wächter erstmals etwas anderes als einen Fehler: Die Einstufung „nur Status, Zeit und feste technische Kennungen zu Fehlern“ (Abschnitt „Folgen“, ADR 0059) gilt für diese Art nur noch dem Inhalt nach, nicht dem Anlass nach (Q90). Im Rückfall „nur Status“ ist ein Beginn von einem Fehler nicht zu unterscheiden. **Voraussetzung:** gesetzte Rücksetz-Adresse des Wächters; ohne sie genügt ein gewöhnlicher Zugriff, damit der Wächter auf „gestört“ bleibt und spätere Fehler still ankommen.
- **`server.operator_audit_failed`** bekommt zwei feste Fehlerarten: `customer_access_start_left_open` (ein Beginn steht im Protokoll, und sein ausgleichendes Ende ließ sich nicht schreiben oder die Sitzung ließ sich danach nicht anlegen; mit Restaurant, die Logzeile nennt die Klassen der Ursachen) und `operator_session_end_failed` (das Beenden des Zugriffs mit dem Ende einer Betreiber-Sitzung scheiterte; mit dem Restaurant, falls bekannt).
- **`server.customer_access_sweep_failed`** bekommt `before_access_check_failed`: Das Aufräumen der Betreiber-Sitzungen vor einer Prüfung im Zugriff oder vor einem Durchlauf des Takts warf; Anfrage und Durchlauf laufen weiter. Gemeldet wird je Fenster von zehn Minuten einmal, vor einer Anfrage und vor dem Takt je mit eigenem Fenster (dieselbe Störung kann sich so zweimal je Fenster melden), getrennt vom gescheiterten Durchlauf (`pass_failed`). Die Logzeile steht vor einer Anfrage einmal je Fenster mit der Zahl der zurückgehaltenen Würfe, im Takt bei jedem Durchlauf.
- **Keine Meldung** löst ein Zugriff aus, der während seines Beginns endet (Abmelden, Ablauf der Betreiber-Sitzung, neueres Ticket, Herunterfahren): erwartbarer Wettlauf, eine Info-Zeile.

*Nachtrag 2026-12-28 (Übergabe an einen Menschen, [ADR 0074](0074-rueckruf-zettel-im-kern.md)):* Neue Art `server.voice_ticket_lost`: Im selben Anruf bekam auch der zweite Versuch von `escalate_to_human` 503. Die KI stellt dann ohne bestätigten Zettel durch; nimmt dort niemand ab, ruft von selbst niemand zurück. Ungedrosselt, je Anruf einmal, feste Gründe wie bei `server.voice_ticket_unavailable`. Der Zähler liegt im Arbeitsspeicher; startet der Server zwischen den Versuchen neu, bleibt es bei der ersten Meldung.

**Unbehandelte Fehler im Prozess:** Der Server registriert heute keinen Listener dafür; Node beendet den Prozess. Das bleibt so. Der neue Handler schreibt die Logzeile **synchron**, übergibt die Meldung an den Meldepunkt und beendet den Prozess danach wie bisher mit einem Exit-Code ungleich 0. Er hält den Prozess nie am Leben. Ob die Nachricht noch hinausgeht, ist nicht garantiert; den Neustart meldet dann die Sonde des Wächters (ADR 0059 Frage 9).

**Nicht in der ersten Scheibe:** Zähler verworfener Tipps (Q76: `second_click`, `untouched`, `foreign_row`) und auffällige Idempotenz-Wiederholungen (Q52). Beides sind Zählungen, keine Fehler; als Einzelalarm würden sie den Kanal fluten. Sie passen später als tägliche Summe auf denselben Weg.

### 3 · Die feste Feldliste

Beide Schemas sind Zod-Objekte im strikten Modus; jedes andere Feld wird abgewiesen.

**Eingangsform des Geräts** — nur diese Felder: Fehlerart (nur `client.*`), Fehlertyp, Route, Fassung, optional Bestell-ID, Anzahl (ganze Zahl mit Obergrenze). Quelle, Tenant-ID, Geräte-ID und Zeit kann das Gerät nicht schicken; der Server setzt sie allein aus der Anmeldung und der Uhr. Die vom Gerät genannte Anzahl ist nur ein Hinweis: Sie steht als „laut Gerät“ in Logzeile und Nachricht, zählt aber nie für Drossel, Deckel oder die Häufigkeit des Bündels.

**Freie Zeichenketten aus dem Gerät gehen nie hinaus.** Sonst könnte ein manipuliertes Gerät etwa einen Namen mit Rufnummer im Feld Fehlertyp bis zum Wächter tragen. Jedes Feld der Eingangsform ist deshalb ein Wert aus einer festen Liste oder eine UUID.

**Interne Meldung:**

| Feld | Form | Woher |
|---|---|---|
| Meldungs-Kennung | zufällige UUID | Meldepunkt |
| Quelle | `server` oder `client` | Meldepunkt |
| Fehlerart | Kennung aus der Liste in Abschnitt 2 | meldende Stelle |
| Fehlertyp | **Quelle `client`:** ein Wert aus einer festen Liste im Schema (`TypeError`, `RangeError`, `SyntaxError`, `ZodError`, `AbortError`, `QuotaExceededError` …; die Liste legt der Plan fest), sonst `other`. **Quelle `server`:** Name der Fehlerklasse aus dem Code, wie `typeName` in `apps/api/src/logger.ts`, nach festem Muster: Buchstabe am Anfang, dann Buchstaben, Ziffern, Unterstrich, kurz begrenzt, keine langen Ziffernfolgen (Vorschlag: höchstens drei Ziffern am Stück); sonst `unknown` | Gerät (aus Liste) bzw. Server |
| Fehlercode | nur wenn er wie ein SQLSTATE aussieht (wie AP-150), sonst leer | Server |
| Route | **Muster**, nie die echte Adresse: Server `request.routeOptions.url`; Tablet das Muster des aufgerufenen API-Wegs bzw. der Ansicht, aus einer festen Liste. Ohne passendes Muster (unbekannte Adresse) der feste Wert `unmatched` | meldende Stelle |
| Fassung | Build-Kennung des Programms (AP-153) bzw. der App (Q63), festes Format, begrenzte Länge. Bei Quelle `client` nur, wenn sie einer dem Server bekannten Build-Kennung entspricht (die eigene und die vorige), sonst `unknown` | Build bzw. Gerät (geprüft) |
| Tenant-ID | UUID; beim Tablet **immer aus der Anmeldung am Server**, nie aus dem Inhalt der Meldung | Server |
| Bestell-ID, Ereignis-ID, Modul | UUID bzw. Kennung aus fester Liste; nur, wo der Fehler sie kennt (Routen-Parameter, Zustellung). Bestell-IDs aus Routen-Parametern werden erst nach erfolgreicher UUID-Prüfung übernommen. Vom Gerät gemeldete Bestell-IDs werden nur auf Format geprüft, nicht nachgeschlagen, und sind in der Logzeile als „ungeprüft, vom Gerät“ markiert | meldende Stelle |
| Geräte-ID | interne ID des angemeldeten Geräts, nie das Geräte-Token | Server, aus der Anmeldung |
| Zeit | erste und letzte Zeit im Bündel, ISO in UTC | Meldepunkt, Uhr hereingereicht |
| Häufigkeit | Anzahl im Bündel, vom Server gezählt, ganze Zahl, nach oben begrenzt | Meldepunkt |

*Nachtrag 2026-12-09:* Die Zeile „Fehlertyp“ verweist auf `typeName` in `apps/api/src/logger.ts`. Diese Funktion heißt heute `className` und liegt in `apps/api/src/log-sanitize.ts`.

**Was wohin geht:** Die Logzeile trägt alle Felder. Die Nachricht an den Wächter trägt nur Meldungs-Kennung, Quelle, Fehlerart, Fehlertyp, Fehlercode, Route, Fassung, Zeit und Häufigkeit (Abschnitt 8). Tenant-, Bestell-, Ereignis- und Geräte-ID stehen nur im Protokoll und sind dort über die Meldungs-Kennung zu finden.

**Rückführbar für fluvo** (betrifft das Server-Protokoll): Bestell-/Ereignis-ID → Kunde (solange die Kundendaten der Bestellung bestehen); Geräte-ID + Zeit → am Gerät angemeldete Person (Beschäftigte des Restaurants); Tenant-ID → Restaurant bzw. Inhaber.

**Abweichung von ADR 0036 (Sirat muss das kennen):** ADR 0036, Nachtrag 2026-10-23, legt fest, dass die Geräte-ID nie geloggt wird; so steht es auch im Kommentar in `apps/api/src/plugins/auth.ts`. Die Logzeilen des Meldewegs tragen die Geräte-ID; die Nachricht an den Wächter nicht. Für die Drossel-Zeilen aus ADR 0036 bleibt es beim Verbot; der Kommentar in `auth.ts` wird beim Bau angepasst.

**Nie:** Fehlermeldungstext, Stack, Payloads und Bodys, Kopfzeilen, Cookies, Abfrage-Parameter, echte URLs, Namen, Rufnummern, Adressen, Notizen, Suchbegriffe, Geräte-Token, PIN, Mitarbeiter-/Personen-ID, Sitzungs-ID, Absender-Adressen, freie Zeichenketten aus dem Gerät (Regel 8, ADR 0037, ADR 0059 Frage 11). Die Programmstellen des Stacks bleiben wie heute nur in der Logzeile des Servers (`serializeError`), nicht in der Meldung. Die Tablet-App schickt nie ein Fehlerobjekt im Ganzen — heute geben `pwa/register.ts` und `pwa/browser-app-update.ts` das ganze Objekt in die Konsole; beim Anschluss nur den Fehlertyp aus der Liste übernehmen.

**Betreiber-Werkzeuge** (etwa `pnpm dispatch:requeue`) nehmen eine Bestell-ID nur zusammen mit der Tenant-ID an und prüfen beide.

### 4 · Endpunkt der Tablet-App

Ein `POST` unter `/api` (Name im Plan). Schutz:

- **Nur angemeldetes Gerät:** gültige Anmeldung nach ADR 0037; Tenant und Gerät kommen aus der Anmeldung. Fehler vor der Anmeldung (Anmeldebildschirm) werden nicht gemeldet — so bleibt der Endpunkt aus dem offenen Internet geschlossen. Die Herkunftsprüfung für zustandsändernde POSTs (ADR 0037 D4) gilt auch hier.
- **Drossel** prozesslokal nach ADR 0036, je Gerät, je Tenant und global; sie zählt **Meldungen, nicht Anfragen** (eine Anfrage mit fünf Meldungen zählt fünf). Bei Überschreitung `429` mit `Retry-After`, die App verwirft dann still bis zum Ablauf (keine Warteschlange).
- **Größengrenze** für den Body, deutlich unter der allgemeinen Grenze; die App darf mehrere Meldungen in einer Anfrage schicken, die Zahl je Anfrage ist begrenzt.
- **Strenge Prüfung mit Zod** gegen die Eingangsform aus Abschnitt 3: striktes Objekt, jede Kennung aus fester Liste, Zahlen begrenzt. **Kein Freitextfeld.** Ungültiges wird abgewiesen und nicht gemeldet (sonst ließe sich der Alarmkanal über den Endpunkt füllen).
- **Antwort** ohne Inhalt; sie sagt nichts darüber, ob gebündelt, verworfen oder weitergeleitet wurde.
- **Auf dem Gerät:** gleiche Fehler werden für eine kurze Zeit zusammengezählt und gemeinsam geschickt; das Gerät begrenzt seine Meldungen selbst hart. Die Meldung läuft **am Transport-Signal vorbei** — sie meldet ihren Ausgang nicht an die Verbindungserkennung und löst bei eigenem Scheitern keine neue Meldung aus, sonst könnte ein werfender Zuhörer eine Schleife erzeugen. Kurzes Zeitlimit; ohne Netz wird verworfen, nichts in IndexedDB oder `localStorage` abgelegt (ADR 0013: im Ausfall gilt Papier, und den Ausfall selbst meldet der Wächter).

### 5 · Bündelung gegen Nachrichtenflut

- **Fingerabdruck** eines Fehlers: Quelle + Fehlerart + Fehlertyp + Route + Fassung. IDs gehören nicht dazu — sonst wäre jede Bestellung ein eigener Fehler. *Nachtrag 2026-11-16:* Gebaut enthält der Fingerabdruck auch den Fehlercode (SQLSTATE, falls vorhanden), damit verschiedene Datenbankfehler derselben Stelle getrennt gebündelt werden (`apps/api/src/error-report/watcher-reporter.ts`).
- Die **erste** Meldung eines Fingerabdrucks geht sofort hinaus. Wiederholungen werden gezählt und frühestens nach einem Bündel-Fenster als **eine** Sammelnachricht geschickt (Anzahl, erste und letzte Zeit).
- Die **Sammelnachricht** trägt keine IDs, nur die Anzahl. Die vollständigen IDs stehen im Protokoll unter der Meldungs-Kennung: Jede Logzeile, die in ein Bündel zählt, trägt dessen Kennung (Vorschlag für den Plan). **Vorbehalt:** Für Gerätemeldungen jenseits des Logzeilen-Deckels (letzter Punkt dieses Abschnitts) gibt es keine einzelnen Zeilen; dort bleibt im Protokoll nur die Anzahl.
- **Deckel je Stunde, getrennt je Quelle.** Meldungen mit Quelle `client` sind zusätzlich je Tenant gedeckelt. Meldungen vom Server werden nie durch Meldungen von Geräten verdrängt — sonst könnte ein einzelnes Gerät mit wenigen gefälschten Meldungen die Alarmierung stumm schalten. Ist ein Deckel erreicht, geht eine einzige Nachricht „weitere Meldungen zurückgehalten“ mit der Anzahl je Quelle hinaus, danach erst wieder im nächsten Zeitraum.
- Startwert-Vorschlag, als Einstellung, nicht als Fakt: Bündel-Fenster 30 Minuten, Deckel 10 Nachrichten je Stunde und Quelle. Am Testserver mit absichtlich ausgelösten Serien nachjustieren.
- Der Zustand der Bündelung liegt im Speicher des Prozesses (wie die Drossel, ADR 0036), Speicher begrenzt, Uhr hereingereicht. Ist der Bündel-Speicher voll, zählt ein Überlauf-Zähler weiter, bestehende Bündel werden nicht verdrängt.
- **Neustart:** Jeder Neustart setzt Bündelung und Deckel zurück. Ein einzelner Neustart meldet einen Fehler höchstens einmal doppelt; in einer **Absturzschleife** meldet aber jeder Neustart den Fehler neu. Begrenzt wird das durch die wachsende Wartezeit, die Docker zwischen Neustarts einlegt, und durch die Drossel des Wächters. Am Testserver messen. **Vorschlag**, falls das nicht reicht: Der Prozess schickt in den ersten Minuten nach dem Start keine Einzelnachrichten, sondern nur eine Sammelnachricht danach.
- **Logzeilen:** Jede Meldung vom Server steht einzeln im Protokoll (mit allen Feldern aus Abschnitt 3), unabhängig von der Bündelung. Für Quelle `client` schreibt der Meldepunkt je Gerät und Zeitfenster höchstens n Logzeilen, danach eine Zeile „n weitere vom Gerät“ — sonst könnte ein Gerät echte Zeilen aus dem nach Größe rotierenden Protokoll schieben. Startwert-Vorschlag für n und das Fenster: im Plan, als Einstellung.

### 6 · Wenn der Meldeweg selbst ausfällt

- `report` stellt nur in eine Liste im Speicher und kehrt sofort zurück; das Senden läuft getrennt davon mit kurzem Zeitlimit. Ein Fehler beim Melden ändert nie Antwort, Status oder Dauer des eigentlichen Vorgangs.
- **Senden:** Das Ziel kommt aus der Umgebung und wird beim Start mit Zod geprüft — nur `https`, fester Rechnername des Wächters. Umleitungen werden nicht verfolgt. Kein Teil von Ziel oder Inhalt stammt aus der Meldung außer den geprüften Feldern aus Abschnitt 3. Die Antwort des Wächters wird weder gelesen noch geloggt.
- **Die Melde-Adresse wird nie geloggt**, auch nicht in Fehlerobjekten des ausgehenden Aufrufs (die oft die Ziel-Adresse enthalten).
- Scheitert das Senden, schreibt der Meldepunkt eine feste Logzeile (Vorschlag `error_report_delivery_failed`, nur Fehlerart und Anzahl) — ausdrücklich behandelt, nie ein leeres `catch`, kein Promise ohne Fehlerbehandlung. Die ursprüngliche Logzeile des Fehlers bleibt stehen; verschluckt wird nichts.
- Fehler im Meldepunkt werden **nie** über den Meldepunkt gemeldet (keine Schleife).
- Ist die Liste voll, werden neue Nachrichten verworfen und gezählt; die Logzeilen entstehen trotzdem.
- **Vorschlag:** Der Meldepunkt meldet sich einmal am Tag beim Wächter („Meldeweg lebt“, eigene Melde-Adresse), nach dem Muster der Sicherung (ADR 0059 Frage 8): Bleibt das aus — etwa weil die Melde-Adresse falsch ist —, alarmiert der Wächter. Kein neues Teil, nur ein weiterer Zeitplan-Eintrag.

*Nachtrag 2026-12-24 (AP-261, der Meldeweg stirbt nicht mehr still):*

- **Zweiter Versuch:** Nimmt der Wächter eine Nachricht nicht an, geht sie genau einmal erneut hinaus, frühestens nach 65 Sekunden und höchstens eine je Minute, weil der Wächter je Eintrag nur fünf Rufe in der Minute zählt. Scheitert auch das, ist sie verloren: Logzeile `error_report_undelivered`, nur Fehlerart und Anzahl. Beim Herunterfahren folgt der zweite Versuch sofort; nach 6 Sekunden endet das Warten, und der Rest gilt als verloren. Bricht der Server vorher ab, weil etwas anderes hängt, fehlt diese Zeile.
- **Versäumter Erfolgs-Ping:** Kommt der Ping an die Reset-Adresse nach einer Meldung nicht an, bliebe der Eintrag gestört, und die nächste Meldung benachrichtigte niemanden. Der Meldeweg holt ihn deshalb gut eine Minute später nach, danach stündlich, außerdem vor jeder weiteren Meldung (außer in den ersten 5 Sekunden nach dem Fehlschlag) und beim Herunterfahren.
- **Verlorenes taucht wieder auf:** Verlorene, wegen voller Liste verworfene und still angenommene Nachrichten (der Eintrag stand noch auf gestört) zählen wie zurückgehaltene (Abschnitt 5). Die stündliche Nachricht `withheld` nennt ihre Zahl, sobald der Wächter wieder antwortet.
- **„Meldeweg lebt“ ist gebaut**, als freiwillige Einstellung `FLOVU_ERROR_REPORT_HEARTBEAT_URL`; ohne sie gibt es kein Lebenszeichen. Der erste Ping geht beim ersten Takt nach dem Start hinaus, danach einer je Tag, nach einem gescheiterten Ping der nächste nach einer Stunde (`error_report_heartbeat_failed`). Der Eintrag beim Wächter braucht den Abstand 1 Tag und 6 Stunden Nachfrist.
- **Wann es ausbleibt:** solange eine Nachricht unterwegs ist, zuletzt eine verloren ging oder der Erfolgs-Ping auch beim Nachholen scheiterte (`error_report_heartbeat_withheld`). Dann alarmiert der Wächter von außen.
- **Eigener Eintrag beim Wächter:** Ein Lebenszeichen an den Eintrag der Fehlermeldungen stellte einen offenen Alarm wieder auf „in Ordnung“. Zeigt die Adresse auf denselben Eintrag wie Melde- oder Reset-Adresse oder fehlt die Reset-Adresse, startet der Server nicht. Kodierte Zeichen (`%`) im Pfad sind in allen drei Adressen nicht erlaubt. Erkannt wird derselbe Eintrag am Pfad; steht er einmal als Kennung und einmal als Name darin, fällt das nicht auf.
- **Antwort des Wächters (ändert „wird weder gelesen noch geloggt“ oben):** Healthchecks.io antwortet auch dann mit 200, wenn es den Ruf nicht zählt: `OK (not found)` für einen gelöschten oder falschen Eintrag, `OK (rate limited)` bei zu vielen Rufen. Der Versand liest deshalb höchstens 64 Byte der Antwort und wertet genau diese beiden Texte als nicht angenommen. Geloggt wird die Antwort weiterhin nie.
- **Grenzen:** Der Stand liegt im Arbeitsspeicher. Ein Neustart vergisst die Zahl der verlorenen und still angenommenen Meldungen (die Fehler selbst stehen im Protokoll) und auch, dass der Eintrag der Fehlermeldungen noch gestört ist; steht er nach einem Absturz auf Rot, stellt ihn erst die nächste Meldung wieder scharf, die selbst still ankommt. Beim Absturz des Prozesses bleibt es bei einem Versuch. Dass der Eintrag der Fehlermeldungen fehlt, zeigt sich erst an der nächsten Meldung.

*Nachtrag 2026-12-28 (AP-230, Lebenszeichen des Annahme-Tablets, [ADR 0013](0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md)):* Neue Fehlerart `client.sign_of_life_failed` — der Server nimmt das Lebenszeichen trotz Verbindung seit einer Minute nicht an; je Störung einmal. Hält es an, gilt das Restaurant als nicht erreichbar, obwohl jemand da ist.

### 7 · Aufbewahrung

- Es gibt **keine neue Tabelle.** Die Meldungen sind Logzeilen im Protokoll des Servers. Eine Tabelle bräuchte `tenant_id` und RLS (Regel 6), Fehler wie `server.db_idle_connection` haben aber keinen Tenant.
- **Server-Protokoll:** Docker begrenzt die Protokolle nur nach Größe und Anzahl (ADR 0059 Frage 11). Protokolle mit IDs werden zusätzlich **nach Zeit** gelöscht; die Frist ist eine Einstellung und folgt Q10 (Anwalt), dieselbe Frage steht schon für die Logzeilen aus AP-150. Umsetzung in AP-155. Umgesetzt in [ADR 0064](0064-server-aufstellung-und-deploy-befehl.md): journald als Docker-Protokolltreiber, Startwert 14 Tage (`MaxRetentionSec=14day`).
- **Beim Wächter, auf dem Zustellweg und auf Sirats Geräten** liegen nur Nachrichten ohne IDs (Abschnitt 8); die Frist für Protokolle mit IDs betrifft sie nicht.
- **Löschung je Person:** Logzeilen werden nicht je Person gelöscht. Die Löschung der Kundendaten trennt die Bestell-ID von der Person. Ob das für Auskunft und Löschung genügt, klärt der Anwalt (Q10/Q45). Schnappschüsse des Hosters und Sicherungen enthalten die Protokolle mit.
- **Ablageorte fürs Verarbeitungsverzeichnis:** Server-Protokoll mit IDs (samt Schnappschüssen und Sicherungen); Wächter, Zustellweg, Postfach/Handy nur mit technischen Kennungen.

### 8 · Nachricht an den Wächter und ADR 0059

ADR 0059 Frage 9 legt fest: „Meldungen an den Wächter enthalten nur Status und Zeit, nie Programmausgaben“, und Fehlermeldungen aus Programm und Tablet „sind nicht Teil davon“. Diese Entscheidung legt sie auf denselben Dienst. Eine Nachricht, die genug sagt, damit ein Blick ins Protokoll selten nötig ist, trägt mehr als Status und Zeit — das ist ein echter Widerspruch, kein Formulierungsdetail.

| Weg | Was in der Nachricht steht | Folgen |
|---|---|---|
| a · wörtlich ADR 0059 | nur „fluvo meldet Fehler“ und Zeit | ADR 0059 bleibt unverändert. Aber jede Nachricht zwingt Sirat aufs Protokoll per SSH, und Agenten bekommen nicht einmal Fehlerart, Route und Fassung, ohne dass Sirat sie dort abschreibt. Verfehlt den Zweck. |
| **b · feste technische Kennungen ohne Bezug zu Restaurant oder Person (gewählt)** | Quelle, Fehlerart, Fehlertyp, Fehlercode, Route (Muster), Fassung, Anzahl, Zeiten, Meldungs-Kennung. Tenant-, Bestell-, Ereignis- und Geräte-ID nur im Protokoll | Die Nachricht sagt, was, wo, wie oft und seit welcher Fassung — für die meisten Fälle genug. Der Wächter sieht nichts, was auf eine Person oder ein Restaurant führt; die Einstufung „sieht keine Kundendaten“ aus ADR 0059 bleibt haltbar. ADR 0059 braucht nur einen Nachtrag (unten). |
| c · volle Feldliste (nicht gewählt) | wie b, dazu Tenant-, Bestell-, Ereignis- und Geräte-ID | Die Nachricht wäre vollständig, aber die IDs — Pseudonyme, für fluvo auf Kunden, Personal und Restaurant rückführbar (Abschnitt 3) — verließen fluvos Server und gingen an Wächter und Zustellweg, möglicherweise außerhalb der EU. Folgen: Vertrag mit dem Wächter, der die IDs abdeckt, vor echten Kundendaten; Antwort des Anwalts zu Einstufung und Zustellung (unten). Mit einem Restaurant bringt die Tenant-ID kaum Gewinn. |

**Entschieden (Sirat, 2026-11-15): Weg b** — nach anfänglicher Wahl von Weg c und den oben benannten Folgen. Die Nachricht trägt nur feste technische Kennungen; Tenant-, Bestell-, Ereignis- und Geräte-ID bleiben im Protokoll auf dem Server und sind über die Meldungs-Kennung zu finden.

Welche Felder in die Nachricht gehen, ist eine **Einstellung** der Feldliste; der Standard ist Weg b. IDs in der Nachricht einzuschalten ist eine neue Entscheidung für Sirat, mit den Folgen von Weg c.

**Zustellweg:** Der Weg vom Wächter zu Sirat (Mail-Anbieter, Push über den Dienst des Handy-Herstellers) ist ein eigener Empfänger, möglicherweise außerhalb der EU. Er erhält nur technische Kennungen ohne Kundenbezug und gehört in die Liste der Dienstleister (Q90). Trägt als Notlösung ein eigener Alarm-Kanal die Fehlernachrichten, gilt für ihn dasselbe.

**Weitergabe:** Die Nachricht enthält keine IDs und darf an Agenten, in Issues und Commits weitergegeben werden. Protokoll-Ausschnitte vom Produktions-Server mit Tenant-, Bestell-, Ereignis- oder Geräte-ID nicht (ADR 0059 Frage 11, git.md).

**Unverrückbar, unabhängig vom Weg:** Tenant-, Bestell-, Ereignis- und Geräte-ID sind **nie allein ein Zugriffsschlüssel** — weder auf einer öffentlichen Route noch beim Drucker. Für Zugang gelten immer eigene Zufalls-Tokens (security.md). Wer eine ID kennt, bekommt dadurch nie Zugang.

**Ebenfalls zu klären:** ob der gewählte Wächter-Dienst überhaupt Text mit einer Meldung annimmt und weiterleitet. Viele solche Dienste nehmen bei einer Meldung nur „lebt“ oder „gescheitert“ an. Kann er es nicht, bleibt für die Nachricht nur der „Kanal für Alarm-Nachrichten, falls nicht der Wächter selbst“ aus der Liste der Unterauftragsverarbeiter von ADR 0059 — das wäre ein weiterer Dienst und gegen die Absicht „kein weiterer Dienstleister“. Das muss bei der Wahl des Wächters (AP-158) mitgeprüft werden.

### 9 · Prüfungen im Folge-Paket

Tests zuerst:

- Ein Serverfehler erreicht den Meldepunkt nur mit den Feldern aus Abschnitt 3 (kein Text, kein Stack, keine URL); der 500er-Weg ist getestet; eine 4xx-Antwort wird nie gemeldet.
- Mit der Standard-Einstellung enthält weder Einzel- noch Sammelnachricht eine Tenant-, Bestell-, Ereignis- oder Geräte-ID; die Logzeile enthält sie.
- Ein scheiternder Meldepunkt ändert die Antwort nicht; `report()` wirft auch dann nicht, wenn schon der Bau der Meldung scheitert.
- Bündelung und Deckel mit hereingereichter Uhr; der Deckel zählt Meldungen, nicht Anfragen; Meldungen von Geräten verdrängen keine Servermeldung; die Logzeilen eines Geräts sind gedeckelt, die des Servers nicht.
- Der Endpunkt weist unbekannte Felder, Freitext, Übergröße und Anfragen ohne Anmeldung ab; eine gefälschte Zeichenkette im Fehlertyp oder in der Fassung erscheint nie in Logzeile oder Nachricht (sondern `other` bzw. `unknown`).
- Zwei-Tenant-Test: die Tenant-ID kommt aus der Anmeldung, eine mitgeschickte wird abgewiesen.
- Eine unbekannte Route ergibt `unmatched`, nie die echte Adresse.
- Das Senden folgt keiner Umleitung; die Melde-Adresse steht in keiner Logzeile, auch nicht bei einem scheiternden Aufruf.
- Der Listener für unbehandelte Fehler beendet den Prozess weiterhin mit Exit-Code ungleich 0.
- Die Meldung des Tablets läuft nicht durch das Transport-Signal.

Für den Plan von AP-089 außerdem:

- eigene Drossel-Instanz für den Endpunkt, getrennt von Anmelde- und Such-Drossel;
- das Gerät begrenzt seine Meldungen selbst hart (mit AP-154 abstimmen);
- gezählt wird vor der Prüfung des Bodys; Größengrenze je Route;
- bei vollem Bündel-Speicher ein Überlauf-Zähler statt Verdrängen;
- `report()` wirft auch bei Fehlern im Bau der Meldung nie.

Prüfung durch `security-reviewer`, `silent-failure-hunter`, `compliance-guard` (AP-089).

## Prüfung gegen die zehn Regeln und die Prüfliste

| Punkt | Ergebnis |
|---|---|
| Regel 1 · ein Monolith | eingehalten — eine Schnittstelle, ein Endpunkt und eine Bündelung im Speicher des bestehenden Prozesses; kein neuer Dienst, keine Warteschlange, kein Redis. |
| Regel 2 · Modulgrenze | eingehalten — Module melden nicht selbst; der Takt des Ereignis-Wegs in `apps/api` meldet ihre Fehlschläge. |
| Regel 3, 4, 7, 9 | nicht berührt. Der Meldeweg liest und schreibt weder Bestellungen noch `order_events`. |
| Regel 5 · Gehirn vs. Hände | eingehalten — Feldliste, Bündelung und Deckel sind deterministischer Code; kein LLM. |
| Regel 6 · Mandantentrennung | keine neue Tabelle; die Tenant-ID einer Tablet-Meldung kommt aus der Anmeldung, nie vom Gerät (Zwei-Tenant-Test). |
| Regel 8 · keine Personendaten | eingehalten — kein Klartext; Positivliste nach Abschnitt 3, vom Gerät nur Werte aus festen Listen, kein Freitext, kein Fehlertext. Tenant-, Bestell-, Ereignis- und Geräte-ID verlassen den Server nicht; die Nachricht an den Wächter trägt keine Kennung mit Restaurant- oder Personenbezug. Im Server-Protokoll stehen die IDs als Pseudonyme, mit Frist (Abschnitt 7). |
| Regel 10 · Anbieter hinter Adaptern | eingehalten — `ErrorReporter` ist die Anschlussstelle; Wächter heute, Sentry oder anderes später, ohne Änderung an den meldenden Stellen. |
| Prüfliste 7 · Internetausfall | Küche und Bon unberührt. Tablet-Meldungen gehen ohne Netz verloren; den Ausfall selbst meldet der Wächter. |
| Prüfliste 8 · bewegliche Teile | kein neuer Dienstleister, kein neues SDK; neu sind ein Endpunkt, eine Schnittstelle mit zwei Umsetzungen und ein Zeitplan-Eintrag („Meldeweg lebt“, Vorschlag). |

## Folgen

- **Einfacher:** kein zusätzlicher Dienstleister neben dem Wächter; Regel 8 prüft man an einer Feldliste statt an SDK-Einstellungen; ein Alarm-Dienst für Ausfall, Sicherung und Fehler.
- **Schwerer:** keine Oberfläche mit gruppierten Fehlern und Fundstelle; Einzelheiten und IDs nur im Protokoll auf dem Server, das nur Sirat per SSH liest, gefunden über die Meldungs-Kennung. Bündelung, Endpunkt-Schutz und Feldliste baut und pflegt fluvo selbst. Fehler, die sich nicht in eine Fehlerart der Liste fügen, landen als `*.unexpected` und brauchen den Blick ins Protokoll.
- **Unterauftragsverarbeiter:** kein neuer. Der Wächter aus ADR 0059 trägt zusätzlich die Fehlernachrichten; da sie nur Status, Zeit und feste technische Kennungen enthalten, bleibt seine Einstufung „sieht keine Kundendaten“ aus ADR 0059 haltbar. ADR 0059 braucht nur den Nachtrag „Status, Zeit und feste technische Kennungen ohne Personen- oder Restaurantbezug“. Der Zustellweg zu Sirat ist ein eigener Empfänger, ebenfalls ohne Kundenbezug (Abschnitt 8, Q90).

### Fragen an den Anwalt (Q90, Q10, Q45)

1. Braucht ein Wächter, der nur Status, Zeit und feste technische Kennungen erhält, einen AVV?
2. Wie lange dürfen Server-Protokolle mit Tenant-, Bestell-, Ereignis- und Geräte-ID aufbewahrt werden?
3. Genügt die Trennung der Bestell-ID von der Person (durch Löschung der Kundendaten) für Auskunft und Löschung in den Protokollen?
4. Berührt die Geräte-ID samt Zeit im Server-Protokoll Beschäftigtendaten, und muss die Information fürs Personal das nennen?
5. Handelt fluvo bei den Fehlermeldungen als Auftragsverarbeiter des Restaurants oder für einen eigenen Zweck?

Ob IDs beim Wächter als Personendaten gelten, ob die Tenant-ID eines Einzelunternehmers ein Personendatum ist und ob eine Zustellung mit Kundenkennungen außerhalb der EU zulässig ist, stellt sich nur, wenn IDs in der Nachricht eingeschaltet werden sollen (Weg c).

### Nachzuziehen (durch `doc-updater`, nicht in dieser Datei)

- Briefing §4, Zeile „Monitoring“: für den Piloten eigener Meldeweg nach dieser ADR statt Sentry; strukturierte Logs ohne Personendaten bleiben.
- ADR 0059, Frage 9: kleiner Nachtrag — Meldungen an den Wächter enthalten nur Status, Zeit und feste technische Kennungen ohne Personen- oder Restaurantbezug, nie Programmausgaben; Fehlernachrichten laufen nach dieser ADR über ihn; „sind nicht Teil davon“ als überholt kennzeichnen.
- Q52: Sentry-Teil beantwortet; Drossel-Teil und Idempotenz-Hinweis bleiben offen.
- Q76: beantwortet bis auf die Tipp-Schutz-Zähler (später als tägliche Summe); „personenfrei“ durch „ohne Klartext-Personendaten“ ersetzen.
- Q90: Fehlernachrichten mit nur technischen Kennungen laufen über den Wächter; Zustellweg als eigener Empfänger ohne Kundenbezug; Fragen an den Anwalt oben ergänzen.
- AP-088: das Löschkonzept nennt die Fehlerprotokolle (Abschnitt 7).
- AP-089: erstes Abnahmekriterium erfüllt (diese ADR); Umfang nach Abschnitt 2 bis 9; Kriterium: die Nachricht trägt keine Tenant-, Bestell-, Ereignis- oder Geräte-ID.
- AP-155: zeitlicher Verfall der Protokolle zusätzlich zur Größengrenze.
- AP-158: bei der Wahl des Dienstes prüfen, ob er Text mit einer Meldung annimmt; eigene Melde-Adresse je Signal und Umgebung.
- `apps/web-staff/src/ErrorBoundary.tsx` nennt im Kommentar „Q52 offen“ — beim Bau nachziehen.
- `apps/api/src/plugins/auth.ts`: Kommentar „Geräte-ID … wird nie geloggt“ beim Bau auf die Ausnahme im Protokoll des Meldewegs anpassen (Abschnitt 3).

## Wann neu bewerten

- Mehr als ein Restaurant im Betrieb, oder so viele Meldungen, dass Sirat sie nicht mehr einzeln liest → Sentry oder einen anderen Dienst als Umsetzung der Anschlussstelle prüfen (neuer Unterauftragsverarbeiter, Rückfrage).
- Der Deckel aus Abschnitt 5 wird regelmäßig erreicht → Fehlerarten erweitern, oder Weg A.
- Die Nachricht reicht wiederholt nicht aus und der Blick ins Protokoll wird zur Regel → Feldliste erweitern oder Weg c neu entscheiden.
- Der gewählte Wächter kann keinen Text weitergeben → Abschnitt 8 neu entscheiden, bevor ein weiterer Dienst dazukommt.
- Eine zweite Programm-Instanz → Bündelung im Speicher reicht nicht mehr (wie die Drossel, ADR 0036).
- Weitere Apps (Küche, Fahrer, Website) melden Fehler → Endpunkt und Liste der Routen-Muster erweitern; die Website hat kein angemeldetes Gerät und braucht einen eigenen Schutz.

## Was nicht geklärt ist

- Ob der in AP-158 gewählte Wächter-Dienst Text mit einer Meldung annimmt und an Sirat weiterleitet, und über welchen Weg er zustellt.
- Die Fragen an den Anwalt oben (Q90, Q10, Q45).
- Ob Dockers Wartezeit und die Drossel des Wächters eine Absturzschleife ausreichend begrenzen (Abschnitt 5); am Testserver zu messen.
- Die Startwerte für Bündel-Fenster, Deckel, Logzeilen je Gerät, Drossel und Größengrenze sind Vorschläge; belastbar erst nach Versuchen auf dem Testserver.

## Offen für Sirat

1. ~~Inhalt der Nachricht an den Wächter~~ — entschieden am 2026-11-15: Weg b, nur feste technische Kennungen.
2. **Falls der Wächter keinen Text weitergibt:** Nachricht dann nur mit Status und Zeit (Weg a als Notlösung) oder ein zusätzlicher Kanal für Alarm-Nachrichten (neuer Dienstleister, Rückfrage nach security.md; für ihn gilt dann auch Abschnitt 8 „Zustellweg“).
3. **Kenntnisnahme:** Die Logzeilen des Meldewegs tragen die Geräte-ID, die Nachricht nicht — Abweichung von ADR 0036, Nachtrag 2026-10-23 (Abschnitt 3).
