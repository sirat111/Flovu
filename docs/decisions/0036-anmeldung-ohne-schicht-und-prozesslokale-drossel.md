# 0036 · Anmeldung öffnet keine Schicht mehr; HTTP-Drossel prozesslokal vorgezogen (AP-063)

- **Status:** angenommen
- **Datum:** 2026-10-20
- **Stufe:** [STACK] — präzisiert/ersetzt Teile von ADR [0025](0025-http-grenze-sitzung-geraet-pin.md) (Punkt 5 „Anmeldung ruft `beginShift` auf"; Nachtrag Punkt 8a „kein HTTP-Rate-Limit im Piloten") und den Nachtrag 2026-10-19 von ADR [0033](0033-fluvo-kassiert-vorerst-nicht.md) (Präzisierung zu Punkt 6: `staff_shifts` wird über `signIn`→`beginShift` weiter geschrieben). **Keine [FEST]-Entscheidung wird neu verhandelt** (Regel 6 und 8 bleiben erfüllt, Regel 7 unberührt). Entscheidung liegt bei Sirat.
- **Entschieden von:** Sirat am 2026-10-20 (Freigabe des AP-063-Plans mit allen Empfehlungen: D1 Anmeldung ohne Schicht, D2 Drossel jetzt, Routen `POST /api/auth/people` und `GET /api/session`, Geräte-Cookie später). Rahmen: AP-063 (Anmelde-Leseweg), Code von Sirat für Epic AP-060 je Scheibe nach Planfreigabe angesagt.

## Anlass

AP-063 baut die Server-Lesewege für die Anmelde-Oberfläche. Dabei stoßen zwei bereits dokumentierte Entscheidungen auf:

1. **Schicht bei der Anmeldung.** ADR 0025 Punkt 5 legte fest: „Die erfolgreiche Anmeldung **ruft `beginShift` auf**." Der ADR-0033-Nachtrag vom 2026-10-19 hielt nach Umsetzung ausdrücklich fest, `staff_shifts` werde über `signIn`→`beginShift` **weiter geschrieben** — „**Das bleibt bewusst so** (Nachvollziehbarkeit der Anmeldung für Event- und Inhaber-Log)." Seit ADR 0033 kassiert fluvo nicht: es gibt keinen Kassensturz, keine Abrechnung je Schicht, kein `settleShift`. Je Person steht damit **dauerhaft genau eine offene Schichtzeile**, die nie geschlossen wird, deren Lösch-/Aufbewahrungsfrist offen ist (Q10, Anwalt A5, § 26 BDSG) und die nichts trägt, was das Ereignis `staff.signed_in` nicht ohnehin schon protokolliert (IDs, append-only, [FEST 7]). Die AP-060-Lücke N1-03 fordert „Anmeldung ohne Schicht".

2. **HTTP-Drossel.** AP-063 nimmt das Drosseln von `/api/auth/login` und `/api/auth/people` in die Abnahmekriterien auf (N1-02). ADR 0025 Nachtrag Punkt 8a hatte den HTTP-Rate-Limit aber bewusst **auf eine Scheibe vor dem ersten Internet-Deployment verschoben** und an eine „neue Abhängigkeit → Rückfrage" geknüpft. AP-063 will ihn ohne neue Abhängigkeit vorziehen.

## Entscheidung

**D1 — Die Anmeldung öffnet keine Schicht mehr.** `signIn` ruft `beginShift` nicht mehr auf; `shift_id` entfällt aus `SignInResult`, aus der Login-Antwort und aus dem Payload des Ereignisses `staff.signed_in` (bleibt append-only, nur IDs). `beginShift` bleibt als Kern-Befehl im Paket (ADR 0033 Punkt 6: nichts wird gelöscht), nur ohne Aufrufer; keine Migration, `staff_shifts` bleibt unverändert bestehen. Die Nachvollziehbarkeit der Anmeldung trägt allein das Ereignis `staff.signed_in` (user_id, device_id, session_id). Dies ersetzt ADR 0025 Punkt 5 (den `beginShift`-Aufruf) und den `signIn`→`beginShift`-Teil des ADR-0033-Nachtrags vom 2026-10-19.

**D2 — Die HTTP-Drossel kommt als prozesslokaler In-Memory-Begrenzer, ohne neue Abhängigkeit.** Ein kleiner Drossler als `preHandler` auf `/api/auth/login` und `/api/auth/people`, Uhr hereingereicht, antwortet bei Überschreitung mit 429, ohne Personenbezug und ohne Token in Log oder URL. **Kein Redis** (Regel 1). Der Begrenzer ist **gültig für genau einen Serverprozess** (der Pilot läuft als eine Instanz, ADR 0035); der speicherbasierte Zustand ist **in der Größe begrenzt** (Obergrenze an Schlüsseln mit Verdrängung + globaler Prozess-Deckel), damit unbekannte Token kein unbegrenztes Wachstum auslösen. Dies präzisiert ADR 0025 Nachtrag Punkt 8a: vorgezogen, aber weiterhin ohne neue Abhängigkeit; der Reverse-Proxy-/shared-state-Drossel bleibt Sache des Mehr-Instanz-/Internet-Betriebs.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **D1: keine Schicht bei Anmeldung (gewählt)** | eine bewegliche Teil weniger (Prüfliste 8); keine dauerhaft offenen Schichtzeilen (entschärft Q10); `staff.signed_in` genügt als Audit; passt zu „fluvo kassiert nicht" (ADR 0033) | kehrt ein ausdrückliches „bleibt bewusst so" um → braucht Sirats Zustimmung; bestehende Tests zu `shift_id` ziehen nach |
| Schicht weiter bei Anmeldung öffnen (Status quo ADR 0025/0033) | keine Änderung; Schicht steht bereit, falls Kassieren zurückkommt | toter Datensatz ohne Zweck solange fluvo nicht kassiert; offene Löschfrist bleibt; mehr bewegliche Teile |
| Schicht erst öffnen, wenn Kassieren zurückkommt (aufschieben) | kein jetziger Eingriff | lässt die widersprüchliche Lage (ADR 0033 ruht Kassieren, öffnet aber Schicht) bestehen |
| **D2: prozesslokaler In-Memory-Drossel (gewählt)** | keine neue Abhängigkeit, kein neuer Dienst (Regel 1); sofort nutzbar; passt zum Ein-Instanz-Piloten (ADR 0035) | nur prozesslokal → bei Mehr-Instanz-Betrieb nicht geteilt; Speicher muss begrenzt sein |
| Drossel ganz aufschieben (Status quo ADR 0025 8a) | kein Eingriff | AP-063 fordert sie in den Abnahmekriterien (N1-02); `/api/auth/people` ist ein neuer ungedrosselter Pfad |
| Externer Drossel (z. B. Redis/Proxy) | geteilt über Instanzen | neue bewegliche Teile/Dienst → verstößt gegen Regel 1 im Piloten |

## Folgen

- **Code (`packages/core/src/sign-in.ts`):** `beginShift`-Aufruf und `shift_id` aus Ergebnis/Ereignis entfernen; den dann ungenutzten Import von `beginShift` und ggf. ungenutzte `deps`-Felder (z. B. `IdSource.newId`, falls sonst nirgends in `signIn` genutzt) mitentfernen, sonst scheitert `pnpm check` (Lint/`check:traces`).
- **Schemas:** `SignInResult` und das `staff.signed_in`-Payload (K6) ohne `shift_id`. Neue Lese-Schemas (Request **und** Response, weil `web-staff` die Antwort parst) in `packages/schemas` (z. B. `http/session-reads.ts`).
- **Tests:** Bestehende Tests, die `shift_id` oder den `beginShift`-Aufruf prüfen, ändern sich, weil sich die **Anforderung** geändert hat (nicht, um grün zu werden) — Begründung mit Verweis auf diesen ADR im Commit (testing.md). Zwei-Tenant-Test für jede neue Route/Abfrage; `logger-no-pii`-Test um die neuen Routen erweitern.
- **Drossel:** Speicher nachweislich begrenzt (Obergrenze + Verdrängung per hereingereichter Uhr, globaler Deckel) — sonst ist der Begrenzer selbst ein Speicher-Erschöpfungs-Vektor über viele unbekannte Token.
- **Doku nachziehen (`doc-updater`):** Querverweis in ADR 0025 (Punkt 5, Nachtrag 8a) und ADR 0033 (Nachtrag 2026-10-19), Briefing-Abschnitt Anmeldung/Schicht, `open-questions.md` (Q10: die dauerhaft offene Schichtzeile entsteht für neue Anmeldungen nicht mehr).

## Wann neu bewerten

- Wenn das Tresen-Kassieren zurückkommt (ADR 0033 „Wann neu bewerten") — dann öffnet die Anmeldung (oder ein eigener Schritt) wieder eine Schicht; D1 wird überprüft.
- Beim Übergang zu **Mehr-Instanz-Betrieb** oder vor dem **ersten Internet-Deployment**: D2 wird durch einen geteilten/Proxy-seitigen Drossel ersetzt (ADR 0025 „Wann neu bewerten").
- Wenn die Löschfrist für `staff_shifts`/Auth-Ereignisse mit Beschäftigtenbezug geklärt ist (Q10, Anwalt).

## Nachtrag 2026-10-23 (AP-072 D1) — Drossel der Rufnummern-Suche

D2 gilt seit AP-072 auch für `POST /api/orders/search` (Suche nach dem Rufnummern-Ende, [ADR 0038](0038-suche-mit-personendaten-nur-post-body.md) angenommen). Prinzip unverändert (prozesslokal, Uhr hereingereicht, Speicher begrenzt, kein Redis); hinzugekommen ist, was eine Suche mit Personendaten zusätzlich braucht:

- **Drei Stufen statt zwei:** je **Gerät** 30/min → je **Mandant** 300/min → **global** 6.000/min (`DEFAULT_SEARCH_THROTTLE` in `apps/api/src/app.ts`, `createSearchThrottle` in `apps/api/src/throttle.ts`). Die Mandanten-Stufe greift vor dem globalen Deckel, damit ein Restaurant mit vielen Geräten die anderen nicht ausbremst (Q72). Gezählt wird nur, wenn alle drei Stufen erlauben; eine gebremste Anfrage verbraucht kein Budget einer anderen Stufe. Begründung im 429: Gerät vor Mandant vor global.
- **Schlüssel `tenantId:deviceId`** aus der Sitzung (`request.auth`) — **nie das Token**, nie die Sitzungs-ID: eine Neuanmeldung gibt kein frisches Budget. Gezählt wird **vor** der Body-Prüfung, damit auch ungültige Versuche Budget kosten.
- **`Retry-After`** in Sekunden bis zum Ende des Fensters, das gebremst hat; Body fest `{ "error": "too_many_requests" }` ohne Echo. Die App begrenzt den gelesenen Wert auf 1…300 s (ohne lesbaren Wert 60 s) und fragt nach Ablauf genau einmal neu.
- **Gemeinsamer `throttlePreHandler(throttle, keyOf, now, event)`** für Routen: Schlüssel aus dem Request, Entscheidung, 429. Liefert `keyOf` keinen Schlüssel, wird nicht gedrosselt.
- **Log-Ereignisse `throttle.search.key_limited`, `throttle.search.tenant_cap`, `throttle.search.global_cap`** — je Stufe und Fenster höchstens eine Warnzeile, Felder nur `tenant_id` (nie Geräte-ID, nie Schlüssel).
- **Eigene Instanz:** Die Such-Drossel hat ihren eigenen globalen Deckel neben dem der Anmelde-Drossel (`/auth/login`, `/auth/people`); die Anmelde-Drossel hat weiterhin **keine** Mandanten-Stufe (Q72).

Die Gründe aus „Wann neu bewerten“ gelten unverändert (Mehr-Instanz-Betrieb, Internet-Deployment). Offen bleibt die Obergrenze für Geräte und Sitzungen je Restaurant ([Q72](../open-questions.md)).

## Nachtrag 2026-11-13 (AP-133): Stufe je Quell-Adresse vor der Anmelde-Drossel, Drossel abgelehnter Betreiber-Schlüssel

Aus dem Qualitätsaudit (Befunde E4-01, E4-06), gebaut auf Sirats Ansage vom 2026-11-12; seine Bestätigung der Werte bei der Vorführung steht aus.

- Vor der Token-Drossel von `/auth/login`, `/auth/people` und `/invitations/redeem` sitzt eine prozesslokale Stufe je Quell-Adresse: 120 je Minute, ohne globalen Deckel, Speicher durch Verdrängung begrenzt (10 000 Schlüssel). Dasselbe Muster wie `/health` ([ADR 0045](0045-verbindungs-und-stoerungserkennung-tablet-app.md) Punkt 7); `/health` nutzt jetzt denselben Zähler.
- Sie verhindert, dass eine Flut mit Zufalls-Codes aus einer Quelle den geteilten Deckel erschöpft, und greift vor Token-Hash und Datenbank. IPv6 zählt je /64, IPv4 je Adresse.
- **Voraussetzung:** Jede Quelle hat ihre eigene Adresse. Im Piloten im lokalen Netz trifft das zu. Hinter einem späteren Proxy braucht es `trustProxy` oder ein Limit am Netzrand ([ADR 0035](0035-betriebsschale-auslieferung-https-csp-logger.md)); das ist nicht Teil dieses Pakets.
- **Restrisiko:** Eine verteilte Flut aus rund 50 Quellen (oder aus einem IPv6-Präfix, das größer ist als /64) erreicht den geteilten Deckel weiterhin.
- Abgelehnte Betreiber-Schlüssel auf `POST /invitations` werden je Quell-Adresse gezählt (10 je Minute, darüber 429 statt 401) und erzeugen höchstens eine Warnzeile `operator_key.rejected` je Fenster. Ein korrekter Schlüssel wird nie gedrosselt.
- Die Adresse ist reiner Speicherschlüssel und steht in keiner Logzeile (Regel 8).

## Nachtrag 2026-11-16 ([ADR 0061](0061-betrieb-hinter-dem-tuersteher.md))

Im Proxy-Betrieb (`FLUVO_TRANSPORT=proxy`) kommt der echte Absender aus der Kopfzeile des Türstehers, dem `trustProxy` nur für die eine eingestellte Adresse (`FLUVO_TRUSTED_PROXY`) glaubt; alle Stufen je Quelle schlüsseln darauf, IPv6 je /64 — die Voraussetzung aus dem Nachtrag 2026-11-13 ist damit erfüllt. Die Bremse am Netzrand **ergänzt** D2, sie ersetzt sie nicht: Die Drossel bleibt prozesslokal, „ersetzt“ unter „Wann neu bewerten“ gilt nur noch für den Mehr-Instanz-Betrieb.

