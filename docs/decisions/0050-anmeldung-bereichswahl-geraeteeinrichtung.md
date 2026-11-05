# 0050 · Restaurant-Anmeldung: Einrichtungs-Link richtet das Gerät ein, Bereichswahl und Inhaber-Gate (AP-085)

- **Status:** angenommen
- **Datum:** 2026-11-05
- **Stufe:** [STACK] — präzisiert ADR 0026 (Teilentscheidung 1/4: Rolle und Wirkung des Einladungs-Links) und ADR 0037 (Geräte-Token in der PWA, Sitzungsdauer); setzt Briefing §4 „Inhaber: E-Mail-Link“ und §5.1 (web-staff = eine PWA mit Rollen-Ansichten) weiter um. Baut auf ADR 0025 (Sitzung/Gerät/PIN, eine aktive Person je Gerät), ADR 0042 (Entwürfe im Arbeitsspeicher), ADR 0034 (web-staff) auf. **Keine [FEST]-Entscheidung wird neu verhandelt.**
- **Entschieden von:** Sirat am 2026-11-05 — fünf Punkte (feste Anmeldeseite einmalig per E-Mail/Link; danach Bereichswahl Annahme/Inhaber; Logo führt immer zur Wahl; beide Bereiche Person + PIN, die Wahl gibt keine Rechte; Sperre wie gebaut 5/5 min) sowie die Bau-Kette ohne weitere Freigabe. Architektur-Ausgestaltung durch `architect`.

## Anlass
AP-085 gibt jedem Restaurant einen festen Einstieg: eine einmalige Anmeldung mit E-Mail/Link, danach die Wahl zwischen Annahme- und Inhaberbereich, das Logo immer zurück zur Wahl, beide Bereiche mit Person + PIN am registrierten Gerät. ADR 0026 Punkt 4 ließ den Link ein `owner_phone` registrieren; nun soll der Link **das Gerät für das Restaurant einrichten**, das danach beide Bereiche anbietet.

## Entscheidung

### 1. Der Einlöse-Link richtet ein Restaurant-Gerät ein (keine Migration)
Das Einlösen (`POST /invitations/redeem`) behält den Zweck **`owner_setup`** (bzw. `owner_reset`): es verbraucht die Einladung, **setzt den Inhaber-PIN** und **registriert ein Gerät der Geräteart `annahme_tablet`** (bisher `owner_phone`) in einer Transaktion, weiterhin **ohne Sitzung** (ADR 0026 Punkt 4). Der Inhaber-PIN muss hier gesetzt werden, sonst käme der Inhaber nie in den PIN-geschützten Inhaberbereich.
- **Die Geräteart bestimmt den Bereich nicht.** Ein registriertes Gerät bietet beide Bereiche an; welcher offensteht, entscheidet die **Rolle der angemeldeten Person**. Der Login akzeptiert `annahme_tablet` wie `owner_phone` bereits (`resolveDeviceByToken`).
- **Keine neue Migration, kein neues Enum.** Eine neutral benannte Art (`restaurant_device`) brächte keinen Funktionsgewinn bei Migrations-/Schema-Kosten → nicht jetzt (Prüfliste 8).
- **Weitere Geräte** registriert der Inhaber aus der Inhaber-Sitzung (`POST /devices`, ADR 0026 Teilentscheidung 5) — ohne E-Mail-Link.

### 2. Ehrliche Pilot-Anmeldeseite ohne Mail-Dienst, ohne totes Feld
Die öffentliche Seite **ist die Aktivierungsseite**. (a) Mit Token im **URL-Fragment** → Aktivierungsformular (PIN setzen, bestätigen). (b) **Ohne Token → nur ein ehrlicher Hinweis** „fluvo richtet dein Restaurant ein und schickt dir einen einmaligen Link.“ **Kein E-Mail-Feld**, das nichts tut. Den Link erzeugt im Piloten der **Betreiber** von Hand (`POST /invitations` mit Betreiber-Schlüssel, `NullMail`, ADR 0026 Punkt 2) und schickt ihn persönlich. Ein echter Mail-Dienst wäre ein neuer Unterauftragsverarbeiter → reiner Adaptertausch später, **Sirats Entscheidung**.

### 3. Einlösen ersetzt das manuelle Geräte-Code-Einfügen als Normalweg; bestehende Geräte unberührt
Die Redeem-Antwort liefert den Geräte-Token einmal; die Seite legt ihn per `writeDeviceCode` in `localStorage` (ADR 0037 D1, mit allen dortigen Auflagen). Das ersetzt das manuelle Einfügen (ADR 0025 Punkt 9 / 0037 D2, immer Provisorium) als Normalweg der Ersteinrichtung; das Einfügen bleibt Fallback. **Bestehende Tablets:** keine Neueinrichtung, keine Token-Rotation, keine Migration — additiv ist nur die Bereichswahl beim Laden; `owner_phone`-Geräte melden sich weiter an.

### 4. Bereichswahl und Inhaberbereich sind Ansichten derselben PWA
Bereichswahl, Annahme **und** Inhaberbereich sind **Ansichten in `apps/web-staff`** (Briefing §5.1: web-staff ist die PWA für Annahme, Küche, Fahrer, Admin — Rollen-Ansichten). Der Inhaberbereich wird **per Code-Splitting nachgeladen**, damit das Tablet schlank bleibt; eine eigene App wäre eine [STACK]-Abweichung ohne Not. Die Wahl und das Logo sind In-App-Navigation (kein Reload). **Weil alles eine SPA-Einhängung bleibt, überstehen die Entwürfe der Handannahme (ADR 0042, Arbeitsspeicher) jeden Weg — auch einen Ausflug in den Inhaberbereich und zurück.** Die Wahl vergibt **nie** eine Rolle.

### 5. Eine Sitzung je Gerät: Inhaber-Eintritt ersetzt, Inhaber-Austritt beendet
Es gibt genau **eine aktive Sitzung je Gerät** (ADR 0025 Punkt 5). Der Eintritt in den Inhaberbereich ist ein **regulärer Login als Inhaber-Person mit PIN**, der eine zuvor aktive Annahme-Sitzung **ersetzt** (dieselbe Mechanik wie der Personenwechsel). Das Verlassen des Inhaberbereichs (Logo) **beendet die Inhaber-Sitzung**; danach besteht **keine** Sitzung — das Gerät zeigt die Wahl bzw. die Annahme-Anmeldung, und die Annahme-Person meldet sich neu an. So bleibt **niemand still als falsche Person angemeldet**, und eine liegengebliebene Inhaber-Sitzung kann über das Logo nicht übernommen werden. Die Entwürfe gehen dabei nicht verloren (Punkt 4). „Inhaber“ serverseitig = Rolle aus der Sitzung (JOIN aus `users`, ADR 0025 Nachtrag 1); alle Inhaber-Routen hinter `requireSession` + Gate `role === 'owner'` → sonst **403** (Muster ADR 0026 Teilentscheidung 5). Eine Aushilfe, die „Inhaber“ wählt und sich als sie selbst anmeldet, erhält eine `annahme`-Sitzung; jede Inhaber-Route antwortet 403.

### 6. Sicherheit und Drosselung der öffentlichen Seite
Einmaliger, ablaufender 256-Bit-Token (nicht ratbar); Token im Fragment/Body, **nie Query/Pfad**, nach dem Lesen per `history.replaceState` entfernt; `Referrer-Policy: no-referrer`; generische Ablehnung ohne Existenz-Auskunft; strenge CSP (ADR 0035), keine Drittskripte. `POST /invitations/redeem` kommt unter den **globalen Deckel** der prozesslokalen Drossel (ADR 0036, keine neue Abhängigkeit). Der echte HTTP-/Proxy-Drossel bleibt Härtung vor dem ersten Internet-Deployment (Q52). Keine E-Mail-Ablage → keine neuen Personendaten.

## Betrachtete Alternativen (knapp)
- **Link richtet `annahme_tablet` ein, Zweck `owner_setup` (gewählt):** keine Migration, PIN gleich gesetzt. Gegen: Geräteart-Name intern leicht irreführend. Verworfen: neue Art `restaurant_device` (Migration ohne Gewinn), neuer Zweck `device_setup` ohne PIN (Henne-Ei).
- **Inhaberbereich als nachgeladene Ansicht in web-staff (gewählt):** Briefing §5.1, Entwürfe überstehen alles. Verworfen: eigene App `apps/web-owner` (STACK-Abweichung ohne Not, Entwürfe gingen beim Ausflug verloren).
- **Inhaber-Sitzung beim Austritt beenden (gewählt):** keine Übernahme durch Aushilfe, niemand still falsch angemeldet. Verworfen: Sitzung fortsetzen.
- **Nur ehrlicher Hinweis ohne Token (gewählt):** kein totes E-Mail-Feld, kein Mail-Dienst. Verworfen: echter Mail-Dienst jetzt (neuer Unterauftragsverarbeiter).

## Prüfung gegen die zehn Regeln (knapp)
Rule 1 (eine PWA, ein Deployment), 2 (Apps parsen mit `@fluvo/schemas`), 3 (`createOrder` unberührt), 4 (Wahl/Sitzung kein Bestellstatus), 5 (Rolle/Rechte vom Server), 6 (Tenant/Rolle aus Sitzung, Inhaber-Routen rollen-gegatet, Zwei-Tenant-Test), 7 (`invitation.*`/`device.*` append-only), 8 (Token nur im Fragment/Body, keine E-Mail-Ablage, generische Fehler), 10 (`MailProvider` vorhanden, Pilot `NullMail`) — alle eingehalten; 9 nicht berührt. **Verbindlichkeitsstufen:** [STACK] Briefing §4/§5.1, ADR 0026/0037 präzisiert, nicht geändert. **Keine neue Abhängigkeit, kein neuer externer Dienst.** Ausdrücklich Sirats Entscheidung bleibt: echter Mail-Dienst.

## Folgen
- `packages/core/src/redeem-invitation.ts`: Geräteart `annahme_tablet` statt `owner_phone`.
- `apps/api`: Rollen-Gate `owner` (403) für Inhaber-Routen; `redeem` unter den globalen Drossel-Deckel.
- `apps/web-staff`: Bildschirm „Bereichswahl“; Aktivierungsseite (nur Token-Fall handelt, sonst Hinweis) ruft `writeDeviceCode`; Inhaberbereich als per Code-Splitting nachgeladene Ansicht; Logo = In-App-Navigation (Entwürfe bleiben); Inhaber-Eintritt = Login (ersetzt Sitzung), -Austritt = Sitzungsende.
- **DB: keine Migration.** Tests zuerst: Zwei-Tenant + Q40 je neuer Inhaber-Route; Aushilfe→Inhaber = 403; Logo und Inhaber-Ausflug erhalten Entwürfe; nach Inhaber-Austritt keine Sitzung (niemand still angemeldet); Einlösen registriert `annahme_tablet` + setzt PIN; bestehendes Tablet meldet sich ohne Neueinrichtung an.
- Doku (`doc-updater`): Querverweis in ADR 0026 (Teilentscheidung 1/4) und ADR 0037; Briefing §4; open-questions (Mail-Dienst als künftiger Auslöser, Q52).

## Wann neu bewerten
Echter Mail-Dienst (neuer Unterauftragsverarbeiter, AVV, Token-in-Transit-Rechtsfrage). · Optionale neutrale Geräteart `restaurant_device`, falls die Inhaber-Geräteverwaltung (AP-094+) einen klareren Namen braucht. · Wenn die „Inhaber-Sitzung beim Austritt beenden“-Reibung im Betrieb stört. · HTTP-/Proxy-Drossel vor dem ersten Internet-Deployment (Q52).
