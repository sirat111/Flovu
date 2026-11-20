# 0026 · Inhaber-Zugang per Einladungs-Link und reguläre Geräte-/Personenverwaltung

- **Status:** angenommen; präzisiert durch ADR [0050](0050-anmeldung-bereichswahl-geraeteeinrichtung.md) (Geräteart beim Einlösen: `annahme_tablet` statt `owner_phone`).
- **Datum:** 2026-10-13
- **Stufe:** [STACK] (setzt die [STACK]-Grundlage „Login: Inhaber E-Mail-Link", Briefing §4, konkret um; löst das Provisorium aus **ADR 0025 Punkt 9** (Betreiber-Bootstrap) ab; erzwingt [FEST 6/7/8] auf einer neuen Tabelle. **Keine** [FEST]-Entscheidung wird neu verhandelt.)
- **Entschieden von:** Sirat, 2026-10-13 (alle fünf Empfehlungen angenommen, AP-027 freigegeben)

## Anlass

AP-027 (Scheibe 10) baut den regulären Inhaber-Zugang und löst damit den **Betreiber-Bootstrap** aus ADR 0025 P9 ab (Geräteregistrierung über einen Umgebungs-Schlüssel, ausdrücklich Provisorium). Zu entscheiden war: **Rolle** des Links (einmalige Einrichtung vs. Login bei jedem Mal), **Versandweg** (Mail-Dienst = neuer Unterauftragsverarbeiter vs. manuell im Piloten), **Einladungs-Modell** (Tabelle, Token, Gültigkeit), **Einlösen** (was es registriert/setzt, ob es direkt anmeldet), die **Inhaber-Verwaltungsrouten** und die **Resttätigkeit am Betreiber-Schlüssel**. Hängt an **Q11** (Inhaber-Teil, Gerätebindung Inhaber-Handy) und **Q52** (Härtung/Rate-Limit vor Internet-Deployment).

### Beobachtung geprüft: Briefing vs. FA-16 — der Link ist die *Einrichtung*, nicht der Alltag

Briefing §4 sagt „Inhaber: E-Mail-Link". FA-16 (Schritt 5, 5d) und FA-19 sagen: der Inhaber öffnet seinen Bereich **mit seinem Code** am **Hauptgerät** im Laden **oder** am **registrierten Handy** — ausdrücklich **kein PIN allein ohne registriertes Gerät**. Beides ist widerspruchsfrei, **wenn** der Link die **einmalige Einrichtung** ist: er registriert das Inhaber-Handy als Gerät (`owner_phone`) und setzt den Inhaber-Code; der **Alltag** läuft danach über **Person + Code am registrierten Gerät** (AP-026, FA-19). Diese Lesart ist entschieden (Teilentscheidung 1). Die Alternative — Magic-Link bei **jedem** Login — widerspricht FA-16/FA-19 (dort ist der Code, nicht die E-Mail, der Alltagsweg), koppelt **jeden** Inhaber-Login an E-Mail-Zustellung und einen Mail-Dienst und steht quer zu Regel 7 / ADR 0013 (der Inhaber bestätigt Abschlüsse auch bei Internetausfall, sobald wieder online — eine Sitzung aus AP-026 übersteht das, ein E-Mail-Login nicht).

## Entscheidung (sieben Teilentscheidungen, von Sirat am 2026-10-13 angenommen)

### 1. Rolle des Links: einmalige Einladung/Einrichtung

**Entschieden:** Der Link ist eine **einmalige, ablaufende Einladung zur Einrichtung**, kein Login-Mittel. Einlösen = Inhaber-Handy als Gerät registrieren (`owner_phone`) **und** Inhaber-Code setzen. Danach meldet sich der Inhaber wie das Personal per **Person + Code am registrierten Gerät** an (AP-026). Ein zweiter Zweck `owner_reset` dient dem Neu-Setzen des Codes / Neu-Registrieren bei Geräteverlust.

- **Wirkung FA-16/FA-19:** deckungsgleich — der Alltagsweg bleibt Code am registrierten Gerät; der Link erzeugt nur erstmals genau diese Bindung.
- **Offline (Regel 7, ADR 0013):** unberührt — nach der Einrichtung hängt kein Inhaber-Login mehr an E-Mail-Zustellung.
- **Abhängigkeit vom Mail-Dienst:** nur **einmal je Inhaber** (bei Einrichtung/Reset), nicht im Dauerbetrieb → macht Teilentscheidung 2 (manueller Versand im Piloten) erst tragbar.
- **Verworfen:** Magic-Link je Login (koppelt jeden Login an Mail; widerspricht FA-16/FA-19) und „beides" (zwei Login-Wege statt einem — Prüfliste 8, mehr bewegliche Teile).

### 2. Versandweg: manuell im Piloten, Mail hinter einem Adapter

**Entschieden (b): manueller Versand im Piloten.** Der Betreiber (Sirat) erzeugt die Einladung über eine Betreiber-geschützte Route; der Server gibt den **Link-Klartext genau einmal** zurück; Sirat schickt ihn selbst (Mail/Signal/persönlich). **Kein Mail-Dienst, kein neuer Unterauftragsverarbeiter, keine neue Abhängigkeit** (Prüfliste 8, Regel 1). Deckt sich mit der Business-Brain-Lage (keine Seite zu Mail-Anbietern, Suche 2026-10-13 ohne Treffer) und mit `rules/security.md` (neuer externer Dienst → Rückfrage).

- **Adapter jetzt (Regel 10):** Schnittstelle `MailProvider` (Port) wird **jetzt** definiert; die Pilot-Umsetzung ist ein **Null-Adapter** `ConsoleMail`/`NullMail` (versendet nicht, gibt den Link nur an den Aufrufer zurück). So ist der Wechsel auf einen echten Dienst später ein reiner Adaptertausch, ohne die Routen umzubauen.
- **Später (a): EU-Mail-Dienst** (z. B. Postmark/Brevo/SES-eu) **= neuer Unterauftragsverarbeiter** → **Rückfrage an Sirat, AVV, Eintrag in `docs/open-questions.md`** (neue Frage, siehe „Qn-Nachträge"). Erst sinnvoll ab mehreren Restaurants.
- **Verworfen (c): QR am Hauptgerät.** Das Hauptgerät ist beim ersten Inhaber-Zugang oft noch nicht eingerichtet; QR ist eine Oberflächen-Frage (K10) und nicht nötig, solange der Link manuell geht.

### 3. Einladungs-Modell: Tabelle `invitations`, 256-Bit-Token, nur Hash, Tenant+Zweck+Person gebunden, einmalig

**Entschieden:** Neue Tabelle `invitations` (Muster ADR 0025 Punkt 2/7):

| Spalte | Typ | Bemerkung |
|---|---|---|
| `id` | uuid pk | |
| `tenant_id` | uuid not null | FK → `tenants` (NOT VALID), zusammengesetzter Ziel-Unique `(tenant_id, id)` |
| `user_id` | uuid not null | zusammengesetzter FK `(tenant_id, user_id) → users (tenant_id, id)`, NOT VALID — Einladung nie für fremden Tenant/unbekannte Person |
| `purpose` | text + CHECK | `owner_setup \| owner_reset` (Literal-Union im Zod-Schema, kein DB-enum — Muster `order_status`/`users.role`) |
| `token_hash` | text, **GLOBAL unique** | SHA-256-Hex; Klartext **nie** gespeichert, **nie** geloggt. Global eindeutig für den tenant-agnostischen Lookup beim Einlösen |
| `expires_at` | timestamptz not null | Ablauf (Dauer siehe unten) |
| `used_at` | timestamptz null | beim Einlösen gesetzt; **einmal** (append-artig: von null auf Zeitstempel, nie zurück) |
| `created_by` | text not null | Audit-Akteur (reine ID, z. B. `operator` oder `user:<uuid>`) |
| `created_at` | timestamptz not null default now() | |

- **Token:** 32 Byte `crypto.randomBytes` (256 Bit > 128 Bit gefordert, security.md), base64url, serverseitig erzeugt, **einmalige Klartext-Rückgabe** (wie Geräte-Token in ADR 0025 P2). Nur als SHA-256-Hash abgelegt. Ein 256-Bit-Zufallstoken braucht kein langsames KDF (nicht ratbar), SHA-256 genügt.
- **RLS/Grants (Muster ADR 0025 P7):** `ENABLE` + `FORCE ROW LEVEL SECURITY`, `tenant_isolation`-Policy mit **Lookup-Modus** (CASE über ein transaktionslokales Setting, z. B. `app.invitation_token_hash`), damit das **Einlösen vor jedem Tenant-Kontext** genau die eine Zeile lesen kann — wie `devices`/`auth_sessions` in Migration 0008; **kein `BYPASSRLS`**, keine SECURITY DEFINER. `WITH CHECK` (INSERT/UPDATE) verlangt weiterhin den Tenant (Lookup ist lesen-only). Grants: `SELECT, INSERT` + **spaltenbeschränktes `UPDATE (used_at)`**, **nie `DELETE`**. Neue Migration **0009** (Migration nie nachträglich ändern, git.md); RLS/Policy/Grants/zusammengesetzte Unique+FK in **derselben** Migration (`pre-write-guard`).
- **Datenklasse a** (Beschäftigten-/Inhaberbezug über `user_id`; hängt am Inhaber und dessen `email`), kurze Frist — Löschfrist zusammen mit Q10 (wie `auth_sessions`).
- **Gültigkeitsdauer:** **7 Tage** (lang genug für eine Übergabe, die der Inhaber nicht sofort erledigt; kurz genug, dass ein liegengebliebener Link bald tot ist).
- **Erneute Einladung invalidiert die alte:** `POST /invitations` für dieselbe Person/denselben Zweck setzt offene (`used_at is null`, `expires_at > now`) Einladungen auf abgelaufen und stellt eine neue aus — so ist immer höchstens eine gültig.

### 4. Einlösen: registriert `owner_phone` + setzt Code; **keine** Sitzung aus dem Link

**Entschieden:** Das Einlösen (`POST /invitations/redeem`, tenant-agnostisch über den Token im **Body**) prüft den Token (gültig, nicht abgelaufen, nicht benutzt), dann in **einer** Transaktion unter `withTenant(tenant der Einladung)`:
1. `used_at = now` setzen (einmal; ein zweites Einlösen und ein abgelaufener Token werden **generisch abgelehnt**, ohne Existenz-Auskunft — wie ADR 0025 P8);
2. ein **Gerät `owner_phone`** für diesen Tenant registrieren (einmalige Klartext-Rückgabe des Geräte-Tokens, ADR 0025 P2) — zum Einrichten des Inhaber-Handys;
3. den **Inhaber-Code** setzen: `users.pin_hash` per `hashPin` (scrypt, AP-026) → Grant `UPDATE (pin_hash)` ist vorhanden.

**Keine Sitzung aus dem Link.** Der Link verlängert **keine** Anmeldung; danach meldet sich der Inhaber **einmal regulär** per **Person + Code am registrierten Handy** an (`POST /auth/login`, AP-026). Begründung: **ein** Anmeldeweg (Regel 3-Geist, Prüfliste 8), und der Link-Token wird nie zum Sitzungs-Bearer — reduziert die Angriffsfläche eines Tokens in einer URL (Teilentscheidung 7). *Alternative (direkt angemeldet nach Einlösen)* wäre bequemer, schafft aber einen zweiten Weg zu einer Sitzung — **verworfen**.

- **Code-Regeln:** wie Personal **4–6 Ziffern** (`hashPin`, kein eigener Regelsatz). Der Inhaber-Code muss je Tenant **nicht** eindeutig sein (Variante A, ADR 0025 P3).
- **Mehrere Inhaber-Geräte:** ja — der Inhaber-Code gilt an **jedem** registrierten Gerät seines Tenants (Hauptgerät *und* `owner_phone`), weil `signIn` Person + PIN am registrierten Gerät prüft (AP-026). Die Einladung registriert das **Handy**; am Hauptgerät (im Laden registriert) kann sich der Inhaber ohnehin anmelden.
- **Verlust des Handys:** Im Piloten **nur über den Betreiber** — eine neue Einladung `owner_reset` (neues Gerät + neuer Code); das verlorene Gerät wird `revoked` (Betriebsregel FA-20, ADR 0025 Nachtrag 8b). Ein Inhaber-Selbst-Reset ohne Betreiber bleibt offen (mehr Betreiber/Standorte → Teilentscheidung 6).

### 5. Inhaber-Verwaltungsrouten (nur `owner`): keine neuen Grants nötig

**Entschieden:** Routen hinter `requireSession` **und** einem Rollen-Gate `role === 'owner'` (sonst **403**). `tenant`/`actor` ausschließlich aus `request.auth` (ADR 0025 P6). Zwei-Tenant- und Q40-Test je Route:

| Route | Wirkung | Grant (vorhanden?) |
|---|---|---|
| `POST /staff` | Mitarbeiter anlegen (`display_name`, `role='annahme'`, Start-PIN → `hashPin`) | `users` INSERT ✅ |
| `POST /staff/:id/deactivate` | `active=false` (nie löschen) | `users` UPDATE(`active`) ✅ |
| `POST /staff/:id/pin` | PIN neu setzen | `users` UPDATE(`pin_hash`) ✅ |
| `POST /devices` (owner) | Gerät registrieren (`annahme_tablet`/`owner_phone`) | `devices` INSERT ✅ |
| `POST /devices/:id/revoke` | `revoked_at=now` | `devices` UPDATE(`revoked_at`) ✅ |
| `POST /invitations` | Einladung (neu) ausstellen | `invitations` INSERT + UPDATE(`used_at`) (neu, Migration 0009) |

- **`annahme` darf nie:** Mitarbeiter anlegen/deaktivieren, PINs setzen, Geräte registrieren/widerrufen, Einladungen ausstellen — alle oben → 403 für `annahme`. (Das Aufräumen offener Bestellungen / `ended_unpaid` bleibt wie gehabt bei der Annahme, FA-16 — **nicht** Teil dieses AP.)
- **Brauchen `users` neue Grants?** **Nein.** Anlegen = INSERT (vorhanden), Deaktivieren = UPDATE(`active`), PIN-Reset = UPDATE(`pin_hash`) — alle in Migration 0008 vorhanden. **Kein** `UPDATE (display_name)`: ein Name wird **nicht geändert**, sondern die Person **deaktiviert und neu angelegt** (ADR 0021/0022-Muster spaltenbeschränkt; Beschäftigtendatum selten, Grants minimal halten, Prüfliste 8). `devices`-Grants ebenfalls unverändert (INSERT, UPDATE `revoked_at`/`last_seen_at`). **Einzig neu:** die `invitations`-Grants.
- **Ereignisse (personenfrei, nur IDs, Regel 8, [FEST 7]):** `invitation.created`, `invitation.redeemed`, `staff.created`, `staff.deactivated`, `device.registered`, `device.revoked` — über den bestehenden `order_events`-Trail mit `order_id = null` (Präzedenz `menu_item.*`, `staff.signed_in`, ADR 0023/0025). Namen vorläufig (K6, verstärkt Q41).

### 6. Ablösung des Betreiber-Bootstraps (ADR 0025 P9): Schlüssel schrumpft auf die *erste Einladung*

**Entschieden (6-A, Pilot):** Am Betreiber-Schlüssel (`FLUVO_OPERATOR_KEY`, gehärtet, ADR 0025 Nachtrag 4) bleibt **nur** das Ausstellen der **ersten** Einladung für einen Tenant (`POST /invitations` mit Betreiber-Schlüssel, weil es noch keine Inhaber-Sitzung gibt). Der **operator-key-geschützte `POST /devices` entfällt** — Geräte entstehen danach nur noch über die **Inhaber-Sitzung** (Teilentscheidung 5) oder das **Einlösen einer Einladung** (Teilentscheidung 4). Die **Tenant-Anlage bleibt Seed/Betreiber-Skript**.

- **`POST /tenants` gibt es noch nicht** (keine Route, kein `createTenant`/`createUser`-Kern-Befehl; Tenants entstehen heute nur im Seed/Demo, z. B. `packages/db/test/helpers/seed.ts`). Die **Tenant-Anlage samt Inhaber-Nutzer bleibt im Piloten im Seed/Betreiber-Skript** — ein Tenant, einmal. Die `tenants`-Zeile trägt viele Onboarding-Felder (FA-20); eine vollwertige `POST /tenants`-Route ist **FA-20-Gebiet** und wird **nicht** in diese Scheibe gezogen (Prüfliste 8). Der Seed legt Tenant **und** Inhaber-Nutzer (ohne PIN) an; der Betreiber-Schlüssel stellt dann die erste `owner_setup`-Einladung aus.
- **Alternative (6-B):** minimales `POST /tenants` (Tenant + Inhaber-Nutzer + erste Einladung atomar) — vollständiger, zieht aber Tenant-Anlage/FA-20 in diese Scheibe. **Erst mit der Betreiber-Zentrale/FA-20-Onboarding.**
- **Mehr-Betreiber/Mehr-Standort** (ein einziger Umgebungs-Schlüssel trägt das nicht, ADR 0025 P9) bleibt **offen**.

### 7. Sicherheit: Token nicht in die wirksame URL, generische Ablehnung, Rate-Limit später (Q52)

- **Token in der URL vermeiden:** Der Link führt auf eine Seite, die den Token **nicht** als Query an die wirksame API weiterreicht. Das **zustandsändernde Einlösen ist ein `POST`** mit Token im **Body** (Formular-Absenden), **kein `GET`, das schon handelt**. `Referrer-Policy: no-referrer` auf der Einlöse-Seite; der Fastify-Logger ist aus (ADR 0025), also kein Token im Server-Log — zusätzlich darf der Token nie in eine Fehlermeldung/URL gelangen (Regel 8, security.md). (Der Klartext-Link entsteht nur bei der Erstellung und wird genau einmal zurückgegeben.)
- **Keine Enumeration / generische Ablehnung:** unbekannter, abgelaufener oder bereits benutzter Token → **eine** generische Fehlerantwort, keine Existenz-Auskunft (wie ADR 0025 P8 für Sitzung/Gerät).
- **Rate-Limit:** Im Piloten **kein** HTTP-Drossler (wie ADR 0025 Nachtrag 8a); Schutz ist der **einmalige, ablaufende 256-Bit-Token** (nicht ratbar). `POST /invitations/redeem` und `POST /auth/login` gehören in die **Härtung vor dem ersten Internet-Deployment** → **Q52** (neue Abhängigkeit → Rückfrage).
- **Ereignisse** zur Nachvollziehbarkeit personenfrei (oben, Teilentscheidung 5).

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Einladung zur Einrichtung (gewählt)** | passt zu FA-16/FA-19, Offline unberührt, Mail nur einmal nötig | Inhaber muss sich nach Einrichtung einmal regulär anmelden |
| Magic-Link bei jedem Login | kein Code zu merken | widerspricht FA-16/FA-19; jeder Login hängt an Mail-Dienst; quer zu ADR 0013 |
| **Manueller Versand im Piloten (gewählt)** | keine neue Abhängigkeit, kein Unterauftragsverarbeiter | Handarbeit des Betreibers — bei einem Piloten tragbar |
| Mail-Dienst (Postmark/Brevo/SES-eu) jetzt | automatisch, skaliert | neuer Unterauftragsverarbeiter, AVV, Rückfrage — für einen Piloten überzogen |
| QR am Hauptgerät | kein Mail nötig | Hauptgerät bei Erst-Zugang oft noch nicht eingerichtet; Oberfläche (K10) |
| **Einlösen ohne Sitzung (gewählt)** | ein Anmeldeweg; Token wird nie Sitzungs-Bearer | ein Schritt mehr (danach einmal anmelden) |
| Einlösen meldet direkt an | bequemer | zweiter Weg zu einer Sitzung; Token-in-URL als De-facto-Login |
| **Schlüssel nur für erste Einladung (6-A, gewählt)** | kleinste Ablösung, Tenant-Anlage bleibt wo sie ist | erste Einladung noch am Umgebungs-Schlüssel |
| `POST /tenants` jetzt (6-B) | vollständig, Schlüssel ganz weg | zieht FA-20-Onboarding in diese Scheibe (mehr bewegliche Teile) |
| `users` UPDATE(`display_name`) zulassen | Umbenennen möglich | breiterer Grant; deaktivieren+neu anlegen genügt (Grants minimal) |

## Prüfung gegen die zehn Regeln

| Regel | Betroffen durch | Ergebnis |
|---|---|---|
| 1 Modularer Monolith | eine neue Tabelle, kein neuer Dienst (manueller Versand), kein Redis | eingehalten |
| 2 Modulgrenze | Einladung/Einlösen an der Grenze (`apps/api`) + Kern-Befehl, nutzt nur core/schemas/db | eingehalten |
| 3 Ein Eingang | Einlösen ist Auth-Einrichtung, kein Bestellkanal; `createOrder` unberührt | eingehalten |
| 4 Zustandsmaschine im Kern | Einladungs-Lebenszyklus (offen→eingelöst/abgelaufen) ist kein Bestellstatus; `used_at` nur vorwärts | eingehalten (analog) |
| 5 Gehirn vs. Hände | kein LLM; Token/Hash deterministisch | eingehalten |
| 6 Mandantentrennung doppelt | `invitations` mit `tenant_id` + FORCE RLS + Policy; Lookup-Modus für das tenant-agnostische Einlösen; Rollen-Gate `owner` an der Grenze | eingehalten |
| 7 Event-Log unveränderlich | `invitation.*`, `staff.*`, `device.*` append-only; `used_at` einmal | eingehalten |
| 8 Keine Personendaten/Audio in Logs | Token nur als Hash, nie geloggt, nicht in wirksamer URL; `email` als Klasse-a-Daten, nie geloggt; Link als POST-Body statt GET | Kernanforderung |
| 9 Eine Speisekarte | nicht berührt | — |
| 10 Anbieter hinter Adaptern | `MailProvider` jetzt definiert; Pilot `ConsoleMail`/`NullMail`; echter Mail-Dienst später reiner Adaptertausch | eingehalten (vorbereitet) |

**Verbindlichkeitsstufen berührt:** [STACK] Briefing §4 „Inhaber: E-Mail-Link" wird **konkretisiert** (Einrichtungs-Link + Code-Alltag), nicht geändert. [FEST 6/7/8] werden auf der neuen Tabelle erfüllt; **keine [FEST]-Entscheidung neu verhandelt**. **Neue Abhängigkeit nur** bei Versandweg (a) Mail-Dienst → dann Rückfrage + ADR/Q; der **gewählte** manuelle Weg bringt **keine** neue Abhängigkeit.

## Folgen

- **Neue Migration 0009:** `invitations` (tenant_id not null, FORCE RLS, `tenant_isolation` mit Lookup-Modus, zusammengesetzte Unique/FK `(tenant_id,id)`/`(tenant_id,user_id)`, direkter `tenant_id`-FK NOT VALID, Grants `SELECT, INSERT, UPDATE(used_at)`, nie DELETE). `token_hash` GLOBAL unique.
- **`packages/core`:** `createInvitation`, `redeemInvitation` (registriert `owner_phone` + setzt `pin_hash`), `createStaff`, `deactivateStaff`, `setStaffPin`, `revokeDevice` — rein, Uhr/Zufall/ID hereingereicht; `registerDevice` wird auch aus der Inhaber-Sitzung genutzt. `MailProvider`-Port + Null-Adapter `ConsoleMail`/`NullMail`.
- **`packages/schemas`:** schmale Route-Body-Schemas (ohne `role`/`actor`/`tenant_id`, `.strict()`); `InvitationPurposeSchema`; neue Ereignistypen in die Ereignis-Union (K6).
- **`apps/api`:** Routen aus Teilentscheidung 5 + `POST /invitations/redeem` (tenant-agnostisch, Token im Body, kein `requireSession`), `POST /invitations` doppelt erreichbar (Betreiber-Schlüssel für die erste, Inhaber-Sitzung für weitere) — oder getrennte Pfade; **`POST /devices` mit Betreiber-Schlüssel entfällt**.
- **Tests zuerst:** Einmal-Link (zweites Einlösen + abgelaufen → abgelehnt, ohne Existenz-Auskunft), Zwei-Tenant je Route, Q40 (Body-`role` wirkungslos → 400), Rollen-Gate (`annahme` → 403), Token nur als Hash / nie in Antwort, Einlösen setzt `owner_phone` + Code, Demo-Skript aus AP-027.
- **Doku nachziehen (`doc-updater`):** FA-20 Schritt 12 + Offene Frage „Inhaber-Zugang — Lesart bestätigen", FA-16 (Code-Alltag), Briefing §4, Skill `fluvo-multi-tenant` (neue Tabelle + Lookup-Muster), open-questions (Q11-Nachtrag, ggf. neue Mail-Dienst-Frage, Q52).

## Entscheidungen Sirat 2026-10-13

Alle sieben Teilentscheidungen (oben, Abschnitt „Entscheidung") hat Sirat am 2026-10-13 angenommen und AP-027 freigegeben.

### Für den Bau festgehalten (Planer/Jarvis)

- **FK `staff_shifts → users`/`devices`:** bleibt eine **eigene, spätere Migration** mit **Fixture-Umbau** — nicht Teil von Migration 0009/AP-027.
- **Guard „letzten aktiven `owner` nicht deaktivieren":** ist **erwogen**; die Entscheidung (ob und wie der Guard umgesetzt wird) fällt **beim Bau** von AP-027.

## Qn-Nachträge — was dieser ADR beantwortet / anstößt

- **Q11 (Login-Details):** beantwortet den **Inhaber-Einrichtungs-Teil** — wie der Inhaber seinen Zugang erhält (einmaliger Einladungs-Link), sein **Handy als `owner_phone` gebunden** wird und danach per Person + Code anmeldet (ergänzt den Annahme-/Inhaber-Teil aus AP-026/ADR 0025). **Offen bleibt:** Offline-Anmeldung (FA-14/ADR 0013), Fahrer-QR (ADR 0008), Inhaber-Selbst-Reset ohne Betreiber (Mehr-Betreiber-Fall).
- **Neue Frage (nur falls Versandweg (a) gewählt):** „Mail-Versand-Dienst für Einladungen (EU, AVV) — ja/nein/wann?" als **neuer Unterauftragsverarbeiter** in `docs/open-questions.md` aufnehmen (z. B. Q53). Bei der gewählten manuellen Variante bleibt dies ein künftiger Auslöser, keine jetzt offene Frage.
- **Q52 (Härtung vor Internet-Deployment):** `POST /invitations/redeem` und `POST /auth/login` erben das HTTP-Rate-Limit aus Q52 (bewusst nicht im Piloten).
- **Q10 (Löschfristen):** `invitations` (Klasse a, kurze Frist) zur Fristenliste wie `auth_sessions`/`auth_attempts`.

## Wann neu bewerten

Wenn ein **zweiter Betreiber/Standort** auftaucht (ein Umgebungs-Schlüssel trägt das nicht; dann `POST /tenants`/Betreiber-Zentrale, 6-B) · wenn ein **Mail-Dienst** eingeführt wird (Adaptertausch `ConsoleMail` → echter Provider, neuer Unterauftragsverarbeiter, AVV) · wenn der **Inhaber-Selbst-Reset** ohne Betreiber gebraucht wird · **vor dem ersten Internet-Deployment** (Rate-Limit auf Einlösen/Login, Q52) · wenn die **Löschfristen** für `invitations` (Q10) geklärt sind · wenn FA-20-Onboarding als eigene Scheibe `POST /tenants` mitbringt.

## Nachtrag nach Review (AP-027, 2026-10-13)

AP-027 wurde gebaut und geprüft. Der Review brachte eine Policy-Lücke ans Licht und der Bau wich an mehreren Stellen bewusst von den obigen Entwurfsannahmen ab. Status des ADR bleibt **angenommen**; dieser Nachtrag hält die zusätzlichen Entscheidungen Sirats und die Umsetzungsabweichungen fest. Er **korrigiert** die Entwurfsannahme zur Mehrfach-Inhaberschaft (siehe unten) — Teilentscheidung 5 (Routen-Tabelle) ist entsprechend zu lesen.

### N1. Sirat 2026-10-13: genau **ein** Inhaber je Restaurant

**Entschieden (Sirat, 2026-10-13):** Je Tenant gibt es **höchstens einen aktiven Inhaber** (`role='owner'`, `active`).

- **Auslöser:** Drei Reviewer fanden **unabhängig voneinander**, dass ein Inhaber über die Inhaber-Routen **weitere Inhaber anlegen** und — über das Einladungs-/PIN-Setzen — den **Code eines anderen Inhabers setzen** konnte. Keine Rechteausweitung (alle Inhaber haben dieselben Rechte), aber eine **Impersonation im Audit-Trail**: Handlungen ließen sich einem fremden Inhaber zuschreiben. Das untergräbt die Nachvollziehbarkeit, auf der [FEST 7] (unveränderlicher Audit-Trail) beruht.
- **Begründung:** Im Piloten ist das Restaurant eine Ein-Inhaber-Sache. Solange es keinen abgesicherten, protokollierten **Inhaberwechsel** gibt, darf kein Weg existieren, über den ein Inhaber einen zweiten Inhaber-Account oder dessen Zugangscode kontrolliert. Die Einschränkung kostet im Piloten nichts und schließt die Impersonationslücke an der Wurzel (Prüfliste 8: weniger Wege, weniger bewegliche Teile).
- **Folgen (gebaut in AP-027):**
  - **Partieller Unique** auf `users`: `UNIQUE (tenant_id) WHERE role='owner' AND active`. Liegt in **Migration 0009** (`users_tenant_single_owner_uq`), inzwischen committet und damit eingefroren — spätere Änderungen gehen in neue Migrationen (so 0010 für den Token-Lookup; git.md).
  - **`createStaffUser`** legt **nur** `role='annahme'` an. Es gibt **kein `role` im Request-Body** — die Rolle ist serverseitig fest. (Q40-Muster: ein Body-`role` ist wirkungslos bzw. wird abgelehnt.)
  - **`setStaffPin`** wirkt **nur auf `annahme`-Ziele**. Ein Inhaber-Code kann **nicht** über diese Route gesetzt/überschrieben werden.
  - **Inhaber-Code** wird **ausschließlich** über den Betreiber-Pfad `owner_reset` (Einladung) neu gesetzt — nicht durch einen anderen Inhaber, nicht über `setStaffPin`.
  - **Betreiber-`owner_setup`** (erste Einladung) **ohne `user_id`** ist nur zulässig, wenn **kein aktiver Inhaber** existiert; andernfalls Ablehnung mit `owner_exists`.
  - **`deactivateUser`** auf einen Inhaber wird **immer** mit `last_owner` abgelehnt — der einzige/aktive Inhaber kann nicht per Route deaktiviert werden (sonst bliebe das Restaurant ohne Inhaber bzw. es öffnete ein Deaktivieren-und-neu-Anlegen als Impersonationsweg).
  - **Inhaberwechsel ist ein Betreiber-Vorgang** (protokolliert, über den Betreiber-Pfad) — **Folge-AP, in AP-027 nicht gebaut.**
- **Korrektur Teilentscheidung 5:** Die Routen-Tabelle beschrieb implizit, dass Inhaber-Routen Personen/Codes verwalten; sie ist jetzt eng gefasst: `POST /staff` legt **nur `annahme`** an, `POST /staff/:id/pin` wirkt **nur auf `annahme`**, und Inhaber-Deaktivierung ist gesperrt (`last_owner`). Inhaber-Code/-Austausch läuft **nur** über den Betreiber-`owner_reset`/`owner_setup`-Pfad.

### N2. Umsetzungsabweichungen gegenüber dem Entwurf (gebaut in AP-027)

**Entschieden (beim Bau, mit Begründung):**

- **„Jüngste Einladung gilt" je Person statt je Person+Zweck.** Der Entwurf (Teilentscheidung 3) invalidierte offene Einladungen je **Person+Zweck**; gebaut ist die Invalidierung je **Person** mit Tiebreaker `(created_at, id)`. Begründung: Für eine Person soll **höchstens eine** offene Einladung existieren — unabhängig vom Zweck (`owner_setup`/`owner_reset`); zwei parallel gültige Links auf dieselbe Person wären verwirrend und erweiterten die Angriffsfläche. Der Tiebreaker macht „jüngste" auch bei gleichem Zeitstempel deterministisch.
- **`created_by` nullable, Akteur `system` im Betreiber-Pfad.** Der Entwurf hatte `created_by text not null` (z. B. `operator`/`user:<uuid>`). Gebaut: `created_by` **nullable**; wo kein Nutzer-Akteur existiert (Betreiber-Pfad ohne Inhaber-Sitzung), steht der Akteur als `system`. Begründung: Die erste Einladung entsteht ohne Nutzerkontext; ein erzwungenes `not null` mit Platzhalter wäre irreführender als ein echtes `null`/`system`.
- **GUC `app.auth_token_hash` wiederverwendet.** Statt eines eigenen `app.invitation_token_hash` (Entwurf, Teilentscheidung 3) nutzt der Lookup-Modus die **bestehende** GUC `app.auth_token_hash` — **ein** Helfer für alle tenant-agnostischen Token-Lookups, da der Token **global eindeutig** ist. Begründung: eine Setting-Variable und ein Helfer weniger (Prüfliste 8); die globale Eindeutigkeit garantiert, dass ein Hash höchstens eine Zeile trifft.
- **Versand vom `201` entkoppelt.** Die Erstellungs-Antwort trägt ein Feld `delivery: manual | sent | failed`; der **Token geht nie verloren**, auch wenn ein (späterer) Mail-Adapter beim Versand scheitert — der Klartext-Link steht in der `201`-Antwort. Begründung: Der Null-Adapter versendet nicht (`manual`); ein echter Adapter kann scheitern, ohne dass die Einladung dadurch unbrauchbar wird (der Betreiber kann den Link dann manuell schicken). Entkopplung hält den kritischen Pfad (Einladung anlegen) unabhängig vom Seiteneffekt (Versand).
- **Leerer `X-Operator-Key` gilt als nicht gesendet.** Ein leerer Header wird wie ein fehlender behandelt (nicht wie ein falscher) — keine Auskunft, kein Teiltreffer.
- **Einlöse-Antwort trägt das Geräte-Token einmal im Klartext — keine Sitzung.** Deckt Teilentscheidung 4 (keine Sitzung aus dem Link): Das Einlösen gibt das **Geräte-Token genau einmal** im Klartext zurück (zum Einrichten des Handys), aber **keine** Sitzung/Bearer. Der Inhaber meldet sich danach einmal regulär an.

### N3. Ergänzungen zu „Wann neu bewerten"

Zusätzlich zu den bestehenden Auslösern neu zu bewerten:

- **Echter Mail-Adapter:** Dann verlassen **E-Mail-Adresse und Link mit Token** gemeinsam das System an einen externen Dienst → **neuer Unterauftragsverarbeiter, AVV** und eine **Rechtsfrage „Token-in-Transit"** (ein gültiges Zugangs-Geheimnis geht über einen Dritten). Vor Einführung: Rückfrage an Sirat, Eintrag in `open-questions.md`, ggf. Anwalt.
- **Löschfristen `invitations` und `users.email`** (Q10) — beide hängen am Inhaber-/Beschäftigtenbezug und brauchen eine klare Frist.
- **Information des Inhabers nach Art. 13/14 DSGVO**, wenn der **Betreiber** den Inhaber-Account anlegt (die Person erhält ihre Daten nicht selbst, sondern wird vom Betreiber eingetragen) — **Rechtsfrage (Anwalt)**.
- **Rate-Limit auf `POST /invitations/redeem`** (Teil von Q52, Härtung vor Internet-Deployment).
- **Zweiter Inhaber oder Inhaberwechsel:** sobald gebraucht, ist der protokollierte **Betreiber-Vorgang** (N1) als Folge-AP zu bauen; erst dann darf die „genau ein Inhaber"-Regel kontrolliert aufgeweicht werden.

## Nachtrag 2026-10-14 — Routenpfade

Umgesetzt sind die Inhaber-Routen als `POST /users`, `POST /users/:id/pin` und `POST /users/:id/deactivate` (`apps/api/src/routes/staff-admin.ts`), nicht als `/staff…` wie in der Tabelle zu Teilentscheidung 5. Inhalt und Rechte sind unverändert; maßgeblich sind die Pfade im Code.

## Nachtrag 2026-11-11 — Betreiber-Skript `pnpm tenant:create` (6-A)

Das „Betreiber-Skript“ aus Teilentscheidung 6-A gibt es jetzt: `pnpm tenant:create --name … --timezone … --cutoff … [--invite]` (`apps/api/ops/create-tenant.ts`, Befehl `createTenant` im Wartungseingang `@fluvo/db/maintenance`). Es legt als `fluvo_migrator` in einer Transaktion genau eine `tenants`- und eine leere `menus`-Zeile an, mit `app.tenant_id` auf der neuen id, ohne `BYPASSRLS` und ohne neues Recht für `fluvo_app`. Mit `--invite` stellt es über das bestehende `createInvitation` die Erst-Einladung `owner_setup` aus — ohne Person und ohne E-Mail; Tenant-ID und Link stehen genau einmal auf stdout. Das Skript läuft nur gegen einen lokalen `PGHOST` und zerstört nichts. Doppelte Namen kann es unter RLS nicht erkennen.

**6-B (`POST /tenants`) bleibt verschoben** bis zur Betreiber-Zentrale/FA-20-Onboarding.

**Ereignis `tenant.created` (Sirat, 2026-11-11):** In derselben Transaktion schreibt `createTenant` das unveränderliche Ereignis `tenant.created` in `order_events` (Akteur `system`, `order_id`/`seq` null), zwischen Restaurant und Karte: Scheitert ein Schritt, gibt es weder Restaurant noch Ereignis. Die Payload ist personenfrei und streng (`TenantCreatedPayloadSchema`): nur `timezone` und `business_day_cutoff`, kein Name. Keine Migration nötig — `order_events` kennt keine Liste der Ereignisarten in der Datenbank, der Migrator darf anfügen, und die Policy greift über `app.tenant_id`. Das Ereignis steht weder im Inhaber-Protokoll noch im Bestellverlauf.

## Nachtrag 2026-11-16 — Betreiber-Skripte im ops-Container auf dem Server

Die Betreiber-Skripte dürfen zusätzlich **im kurzlebigen ops-Container auf dem Server** gegen den Rechner `db` laufen — **nur** mit der ausdrücklichen Kennung `FLUVO_OPS_CONTEXT=server-container`. Jede andere Kennung wird abgelehnt. Auf Sirats Rechner bleibt alles wie bisher (nur lokale Rechner `localhost`/`127.0.0.1`/`::1`), und Produktions-Zugangsdaten liegen nie dort. Einzelheiten in [ADR 0064](0064-server-aufstellung-und-deploy-befehl.md) Abschnitt 7.

## Nachtrag 2026-11-20 — Doppelte Namen

Der Satz „Doppelte Namen kann es unter RLS nicht erkennen“ (Nachtrag 2026-11-11) gilt nur noch für `pnpm tenant:create`; `pnpm onboard` lehnt ein Restaurant gleichen Namens und gleicher Zeitzone ab ([ADR 0057](0057-speisekarte-import.md) Nachtrag 2026-11-20 Punkt 6).
