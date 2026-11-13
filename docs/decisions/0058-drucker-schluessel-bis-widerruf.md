# 0058 · Drucker-Schlüssel gilt bis zum Widerruf, ohne Ablauf (Ausnahme zu „Tokens ablaufend")

- **Status:** angenommen
- **Stufe:** [STACK] — bewusste, begründete **Ausnahme** von `.claude/rules/security.md` („Tokens (QR, E-Mail-Link, Geräte): … ablaufend"). Respektiert [FEST] Regel 6 (jede Tabelle `tenant_id` + RLS, kein `BYPASSRLS`), Regel 8 (keine Personendaten/kein Token in Logs/URLs), Regel 10 (CloudPRNT/Drucker hinter `PrintProvider`). Ändert keine [FEST]-Entscheidung; schärft eine [STACK]-Sicherheitsregel für genau einen Token-Typ.
- **Datum:** 2026-11-12
- **Entschieden von:** Sirat, 2026-11-12

## Anlass

Ein CloudPRNT-Drucker (Star TSP143IV) ist kein anmeldender Client: Er hat **keine Sitzung** und kein Cookie. Er fragt den Server in festem Takt (alle ~5 s) selbst ab und weist sich dabei bei **jeder** Abfrage neu aus — Geräte-ID und Schlüssel per **HTTP Basic** über die künftige CloudPRNT-Route (AP-129). Die allgemeine Token-Regel in `security.md` verlangt ablaufende Tokens; das wurde bei den Anmelde-Geräten (ADR 0025) bereits begründet gelockert (Geräte-Token „ohne festen Ablauf", nur `revoked_at`). Für den Drucker ist dieselbe Frage jetzt erneut zu entscheiden, weil AP-125 den Drucker als Gerät mit Token anlegt (gebaut, PR #134) und AP-129 die abfragende Route baut.

Ein fester Ablauf zwänge jemanden im Restaurant, regelmäßig vor Ort einen **neuen Schlüssel in den Drucker einzutippen**. Verpasst er den Termin, druckt der Drucker **unbemerkt nicht mehr** — ein Ausfall mitten im **Kernpfad** (Anruf → Küche → Bon), ohne dass es jemandem auffällt, bis ein Bon fehlt.

## Entscheidung

**Der Schlüssel eines Druckers gilt bis zum ausdrücklichen Widerruf durch den Inhaber, ohne Ablauf.** Dies ist eine benannte Ausnahme von der `security.md`-Regel „Tokens … ablaufend", begrenzt auf Geräte der Art `printer` (CloudPRNT).

**Begründung:** Ein Drucker meldet sich nicht an und hält keine Sitzung; er schickt bei jeder Abfrage (alle ~5 s) seine Geräte-ID und seinen Schlüssel per HTTP Basic. Ein Ablauf schützt bei einem solchen Dauer-Client nicht vor Diebstahl (der Dieb hätte den Schlüssel ohnehin dauerhaft), erzeugt aber ein reales **betriebliches Ausfallrisiko im Kernpfad**: ein verpasster Austausch legt den Bondruck still, ohne Warnung an der Maschine.

**Ausgleich (dieselbe Härte wie beim Geräte-Token aus ADR 0025 Punkt 2, nur ohne Ablauf):**

- **256 Bit Zufall** (`crypto.randomBytes(32)`), serverseitig erzeugt, einmal im Klartext zum Einrichten am Drucker, danach nur noch als Hash.
- **Nur als SHA-256-Hash gespeichert** (`token_hash` in `devices`) — Klartext nie gespeichert.
- **An Tenant und Zweck gebunden:** Der Lookup findet nur Geräte der Art `kind = 'printer'`; Anmelde-Lookups (`resolveDeviceByToken`, ADR 0025 Nachtrag Punkt 1) weisen einen Drucker-Schlüssel ab — ein Drucker-Token kann nie eine Sitzung erzeugen, und der CloudPRNT-Pfad akzeptiert nur Drucker.
- **Nie geloggt, nie in der URL.** Der Ausweis steht im HTTP-Basic-Header, nicht im Pfad; Logs tragen nur IDs (Regel 8).
- **Sofortiger Widerruf über den vorhandenen Weg:** `revokeDevice` setzt `devices.revoked_at`; der Lookup liefert danach sofort nichts mehr (keine Sitzungszeile umzuschreiben, wirkt rein lesend — wie ADR 0025 Nachtrag Punkt 3). Rotation = widerrufen + neu registrieren.

**Pflichtbedingungen für die CloudPRNT-Route (AP-129), ohne die diese Ausnahme nicht trägt:**

- **Nur über TLS.** HTTP Basic ohne TLS legt den Schlüssel bei jeder der ~5-s-Abfragen offen; die Route wird nur über TLS bedient.
- **Rate-Limit je Gerät und je Quelle.** Ein unbefristeter Schlüssel darf nicht beliebig oft erraten werden dürfen; die abfragende Route drosselt pro Gerät und pro Herkunft (Regel „öffentliche Endpunkte haben Rate-Limits").
- **Gleiche Antwort für jede Ablehnung** (kein Existenz-Orakel): unbekannter Drucker, falscher Schlüssel und widerrufener Drucker beantwortet die Route gleich — kein Hinweis, welcher Teil stimmte (Muster ADR 0025 Punkt 8).

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Bis Widerruf, ohne Ablauf (gewählt)** | kein stiller Druckausfall im Kernpfad; ein bewegliches Teil weniger; Widerruf ist der ehrliche, sofort wirksame Hebel | weicht von `security.md` ab (benannte Ausnahme, hier festgehalten) |
| Jährlicher Ablauf mit Erinnerung und Austausch | folgt der Regel wörtlich | jemand muss vor Ort einen neuen Schlüssel eintippen; verpasst er es, druckt der Drucker unbemerkt nicht mehr — Ausfallrisiko im Kernpfad ohne Sicherheitsgewinn gegenüber Widerruf |
| Rotation durch den Server | Star CloudPRNT kann laut Doku per Server-Info-Antwort Benutzer/Passwort neu setzen → stille, bedienerfreie Rotation | zusätzlicher Zustandspfad (Übergabe des neuen Schlüssels, Fehlerfall halb rotiert); **nicht jetzt entschieden**, als spätere Option vorgemerkt |

## Prüfung gegen die zehn Regeln

| Regel | Betroffen durch | Ergebnis |
|---|---|---|
| 1 Monolith, kein Redis | Rate-Limit/Widerruf über Postgres, kein neuer Dienst | eingehalten |
| 2 Modulgrenze | Drucker-Gerät/Token in `db`/`core`, CloudPRNT hinter `PrintProvider` | eingehalten |
| 6 Mandantentrennung doppelt | Drucker-Token an `tenant_id` + `kind='printer'` gebunden, RLS, kein `BYPASSRLS` | eingehalten |
| 8 Keine Personendaten/Token in Logs/URLs | Schlüssel nur als Hash, im Basic-Header statt in der URL, nie geloggt | eingehalten (Kernanforderung) |
| 10 Anbieter hinter Adaptern | CloudPRNT/Star hinter `PrintProvider` (AP-129) | eingehalten |

Übrige Regeln (3, 4, 5, 7, 9) nicht berührt — der Schlüssel entscheidet keinen Bestellübergang und erzeugt kein Ereignis.

## Folgen

- **`security.md` bekommt einen Verweis** auf diese benannte Ausnahme bei der Token-Regel (nachzuziehen durch `doc-updater`, **nicht hier**).
- **Bezug:** ADR 0025 (Anmeldung Annahme/Inhaber, Geräte-Token ohne Ablauf, Lookup weist `printer` ab) und ADR 0056 (Ereignis-Weg, Druck-Modul S1); Paket **AP-125** (Drucker als Gerät, gebaut, PR #134) und **AP-129** (CloudPRNT-Route, trägt die oben genannten Pflichtbedingungen).

## Wann neu bewerten

- Wenn die Server-getriebene Rotation (Star CloudPRNT Server-Info-Antwort) gebaut werden soll — dann als eigene Scheibe entscheiden.
- Wenn ein Pilot zeigt, dass ein gestohlener Drucker-Schlüssel in der Praxis auffällt/stört, über die der Widerruf hinaus nötige Härtung.
- Wenn fluvo Drucker über das Internet statt im lokalen Netz anbindet — die TLS- und Rate-Limit-Bedingungen erneut gegen die dann größere Angriffsfläche prüfen.
