# 0024 · WhatsApp als zweiter Bestellkanal — Abgleich Konzept ↔ gebauter Kern, Entscheidungsvorlage

- **Status:** vorgeschlagen
- **Datum:** 2026-10-12
- **Stufe:** [STACK] (neues Modul `modules/whatsapp`, neue Adapter `MessagingProvider`/`LlmProvider`, neuer Unterauftragsverarbeiter Meta; berührt [FEST 1–3, 5, 8, 10] nur bestätigend, siehe Regelprüfung — kein Bruch beabsichtigt)
- **Entschieden von:** Sirat (offen — dies ist eine **Vorlage**, keine getroffene Entscheidung)

## Anlass

Der Business Brain führt WhatsApp seit 2026-10-06 im MVP (Annahme Sirat, A28 `[Entschieden]`) und hat am 2026-10-08 ein technisches Konzept für ein Modul `modules/whatsapp` geschrieben (Stufe 2, ohne n8n). Das Repo — Briefing, Roadmap, offene Fragen — kennt WhatsApp bislang nicht. Der Kern ist acht Scheiben weit gebaut (AP-017–AP-024): `createOrder`, Preisrechnung, Zonen/Öffnung, Zustandsmaschine, `amendOrder`, Tresen-Kasse/Tagesabschluss. Diese Vorlage gleicht das Konzept gegen den **tatsächlich gebauten** Kern ab, prüft es gegen die zehn Regeln, bereitet die offenen Entscheidungen auf und schätzt den Aufwand in Scheiben. **Es entsteht kein Code; nichts wird entschieden.** Sirat entscheidet nach dieser Vorlage; das Briefing wird nur auf seine ausdrückliche Ansage geändert.

Verweise: AP-025; `open-questions.md` Q6/Q7/Q40/Q45 sowie Stammkunde/Rufnummer (Q10/Q16, Vault Q8.7); Business-Brain-Konzept `outputs/fluvo/technik/WhatsApp-Modul — Technisches Konzept.md` §10. Die Abschnitte 2 (Sicherheits-/Datenschutz-Bauvorgaben) und 6 sind nach dem Gegenlesen durch `security-reviewer` und `compliance-guard` (2026-10-12) ergänzt.

---

## 1. Abgleichstabelle: Konzept ↔ gebauter Kern

Legende: ✅ existiert · ✳️ existiert, heißt/ist anders · ❌ fehlt · ⚠️ berührt eine Regel.

| Im Konzept genannt | Im Kern (Stand AP-024) | Status | Anmerkung |
|---|---|---|---|
| `createOrder()` (Knopfpfad) | `createOrder` (`packages/core/src/create-order.ts`), Eingabe `@fluvo/schemas` `CreateOrderInputSchema` | ✳️ | Existiert und ist der eine Eingang. **Signatur weicht ab** (siehe unten) — das Konzept zeigt `createOrder({ tenant_id, channel, customer, address, items, payment })`, das gibt es so nicht. |
| `channel: "whatsapp"` an `orders` | `ChannelSchema = z.enum(['voice','manual'])` (`packages/schemas/src/order-type.ts`); `orders.channel` | ✳️/❌ | `channel` ist reine Ereignis-Information, der Kern verzweigt nie danach ([FEST 3]). Der **Wert `whatsapp` fehlt** — additive Erweiterung der Union nötig. |
| Kundenschlüssel `wa_id` an `createOrder` | `createOrder` kennt **kein** `wa_id`, **keinen** `customer`-Block; nur optional `contact_name`/`contact_phone`/`note` (Klasse a) | ❌/⚠️ | `wa_id` gehört **nicht** in `createOrder`, sondern bleibt Gesprächsschlüssel im Modul (`wa_conversations`). Kundenstamm-Schlüssel ist laut Briefing §5.2 die **Rufnummer** je Tenant (Vault §10, Q8.7). |
| `priceQuote()` → `wa_quotes` (eingefrorenes Angebot) | **Kein** eigenständiger `priceQuote`-Befehl. Preislogik ist **intern** in `createOrder`: `resolveOrderLines`/`freezeOrderLines` (`order-pricing.ts`), `priceLine`/`priceGoods` (`price.ts`), `applyDeliveryFee`/`meetsMinimumOrder`, `resolveDeliveryTerms` (`delivery-terms.ts`) | ❌ | Die Bausteine sind da und seit AP-023 **wiederverwendbar herausgelöst**, aber **nicht** als schreibfreier „Angebots"-Weg exponiert. Muss gebaut werden (deterministisch, kein zweiter Preiscode → Regel 5/9). |
| `check_menu_item` (Suchtext → Artikel) | Karten-Leseweg `listMenuForOrdering` (`menu-item-commands.ts`); `createOrder` erwartet `item_id`/`variant_id` als **UUID**, keine unscharfe Suche | ✳️/❌ | Unscharfe, deterministische Serversuche (wie im `fluvo-voice`-Skill vorgesehen) **noch nicht gebaut** — auch für Voice nicht. |
| `get_restaurant_info` | `isOpenAt` (`opening-hours-rule.ts`), Zonendaten, Tenant-Stammdaten vorhanden; **kein** gebündelter Lese-Endpunkt | ❌ | Baustein-Teile da, Funktion selbst fehlt. |
| `validate_address` (Liefergebiet) | `resolveDeliveryZone` (`zone-assignment.ts`, deterministisch über PLZ/Ortsteil) ✅; Geocoder offen (Q6) | ✳️ | Zone-Zuordnung existiert und hängt **nicht** am Geocoder; die Funktions-Schicht `validate_address` fehlt. |
| `get_customer_by_phone` | Kundenstamm/`customers`-Lookup **nicht gebaut** (Privacy-/Stammkunde-Scheibe offen, Q45); nur `order_customer_details` (Klasse a) an der Bestellung | ❌/⚠️ | Hängt an Stammkunde/Rufnummer (A20, Q8.7/Q10/Q16). Fehlt die Nummer: Kunde als neu behandeln. |
| `escalate_to_human` → Event → Annahme-PWA | Kein Eskalations-Event, keine Annahme-PWA gebaut | ❌ | Vgl. Voice-Eskalation (Q4). |
| Job `whatsapp.inbound` (pg-boss) | pg-boss ist [STACK] (Briefing §4: „Jobs: pg-boss, kein Redis") | ✅/⚠️ | Queue-System ist erlaubt und gesetzt. **Caveat:** Job-Payload darf **keine** Personendaten tragen (Regel 8, siehe unten). |
| `MessagingProvider`-Adapter (Meta/360dialog) | Nicht gebaut; Muster `VoiceProvider` (Skill `fluvo-voice`) vorhanden als Vorbild | ❌ | Neuer Adapter, Regel 10. |
| `LlmProvider`-Adapter (`packages/core/llm/`) | Nicht gebaut; **Verortung offen** (Regel 2, siehe Frage d) | ❌/⚠️ | Externe SDKs nur im Adapter (typescript.md); Kern darf kein Anbieter-SDK ziehen. |
| Tabellen `wa_phone_numbers`/`wa_messages`/`wa_conversations`/`wa_quotes` | Nicht vorhanden | ❌ | Je Tabelle `tenant_id` + RLS + zusammengesetzte Unique/FK `(tenant_id, id)` in **derselben** Migration (sonst `pre-write-guard`-Block). **`phone_number_id` zusätzlich global eindeutig** als tenant-agnostischer Lookup-Schlüssel (siehe Regel 6 / Q61). |
| `menu_items` als eine Wahrheit, Prompt = Cache | `menus`/`menu_items` ✅; Prompt-Cache-Regel im `fluvo-voice`-Skill | ✅ | Deckt sich mit Regel 9. |
| Knopfpfad „zahlungspflichtig bestellen" → `createOrder` nur nach Knopf | Kern-seitig neutral; `createOrder` wird aufgerufen, nicht vom LLM | ✅ | Deckt sich mit [FEST 5]; zugleich Schutz gegen Prompt-Injection (siehe Abschnitt 2, Sicherheit S4). |
| `orders.channel = "whatsapp"`, sonst keine Kern-Tabellenänderung | Außer dem `channel`-Wert korrekt | ✅ | Minimaler Kern-Eingriff — guter Beleg für die Bauform. |
| Metering: ausgehende Bot-Nachrichten → Stripe Meter | Voice-Metering-Muster (`voice_calls`) im Skill; nicht für WhatsApp gebaut | ❌/⚠️ | Zählung sollte als **append-only Fakt** aus `wa_messages` abgeleitet werden, nicht als mutabler Zähler (Doktrin ADR 0023). Kein Ersatz für einen Sende-/Kostendeckel (Abschnitt 2, Sicherheit S2). |

### `createOrder`-Eingabe konkret: was der WhatsApp-Pfad braucht

Die heutige Eingabe (`packages/schemas/src/create-order.ts`) ist eine **diskriminierte Union** über `order_type` (`delivery`/`pickup`/`takeaway`), `.strict()` (unbekannte Felder werden abgelehnt), mit:
`channel`, `actor`, `idempotency_key` (Pflicht, enger Zeichensatz, personenfrei), `items[]` (je Position `item_id`+`variant_id` als UUID, `quantity`, optional `option_ids[]`), optional `contact_name`/`contact_phone`/`note` (Klasse a), bei `delivery` zusätzlich `delivery_address`.

Daraus folgt für WhatsApp:
- **`channel`-Wert `whatsapp`** ergänzen (einzige echte Schema-Änderung; additiv).
- **Kein** `tenant_id`-Parameter (Tenant kommt über `withTenant`/RLS), **kein** `customer`-Block, **kein** `payment`-Feld (Zahlung/Kassierung ist seit AP-024 ein getrennter append-only Fakt `order_collections`, nicht Teil von `createOrder`). Die Konzept-Signatur muss entsprechend korrigiert werden (Auftrag an den Business Brain).
- `items` müssen **aufgelöste UUIDs** sein — der Agenten-Loop wählt Artikel über `check_menu_item` und übergibt `item_id`/`variant_id`, nicht Freitext.
- `idempotency_key` ist **Pflicht** und personenfrei: naheliegend die `quote_id` (oder die Meta-Nachrichten-ID des Bestätigungs-Knopfes), nie `wa_id`/Rufnummer/Text.
- `actor` wird **serverseitig** gesetzt (z. B. ein WhatsApp-System-Akteur), **nie** aus LLM-Ausgabe oder Client-Body (Q40).
- `contact_phone` nur, wenn eine Rufnummer vorliegt; sonst weglassen (Bestellung ohne Stammdaten). `wa_id` wandert **nicht** hinein.
- `is_test` über `createOrder` ist noch nicht setzbar (Q44) — für WhatsApp-Testbestellungen relevant.

---

## 2. Regelprüfung [FEST] 1–10

1. **Modularer Monolith — eingehalten.** Ein Fastify-Endpunkt, ein pg-boss-Job, ein Agenten-Loop, alles in `apps/api`/`packages`. pg-boss ist Postgres und im Briefing §4 ausdrücklich als Job-System gesetzt ([STACK]) — **kein** Redis/Kafka/Microservice, eine DB, ein Deployment.
2. **Modulgrenze — eingehalten mit einem offenen Punkt.** `modules/whatsapp` importiert nur `core`/`schemas`/`db`, nie `modules/voice`; gemeinsame Funktionen leben im Kern. **Verstoßrisiko:** der gemeinsame `LlmProvider` darf nicht so verortet werden, dass ein Modul ein anderes importiert oder der Kern ein Anbieter-SDK zieht. *Heilung ohne Regeländerung:* Interface in `core`/`schemas`, konkrete Implementierung (SDK) am Kompositions-Wurzelpunkt `apps/api` verdrahten und in beide Module **hereinreichen** (Muster ADR 0020: tx/Uhr/ID werden injiziert) — siehe Frage (d).
3. **Ein Eingang — eingehalten.** Der Knopfpfad ruft denselben `createOrder` wie manuelle Annahme und Voice. *Caveat (kein Verstoß):* Die Konzept-Signatur ist falsch gezeichnet; die Heilung ist die Abbildung auf das reale Schema (Abschnitt 1) plus `channel`-Wert `whatsapp`. Der Gesprächszustand (`wa_conversations`: `new/greeted/collecting/…`) ist **kein** zweiter Bestell-Zustand und darf keiner werden.
4. **Zustandsmaschine im Kern — eingehalten.** `createOrder` → `received`; alle Übergänge bleiben im Kern (`order-transitions.ts`). Der Konversationszustand lebt im Modul und berührt die Bestell-Zustandsmaschine nicht.
5. **Gehirn vs. Hände — eingehalten, zentral.** Das LLM wählt nur Artikel (`check_menu_item`) und formuliert; **Preise, Summen, Liefergebühr, Lieferzeit, Zone** rechnet der Kern, `create_order` ist **kein** LLM-Werkzeug (nur Knopfpfad), und der Kern rechnet beim Knopfdruck **neu** gegen die aktuelle Karte. *Heilung-Vorgabe:* der Angebotsweg (`priceQuote`/`quoteOrder`) muss deterministischer Kern-Code sein (dieselben Bausteine wie `createOrder`), und **alle** LLM-Werkzeug-Argumente werden mit Zod geprüft (LLM-Ausgabe = unvertraute Eingabe, security.md).
6. **Mandantentrennung doppelt — eingehalten mit Sorgfaltspflicht und einer harten Vorgabe.** Alle `wa_*`-Tabellen tragen `tenant_id` + RLS. Die Zuordnung `phone_number_id → wa_phone_numbers → tenant_id` läuft **vor** dem Tenant-Kontext (wie beim Voice-Agent → Tenant). **Blocker (security B2):** genau **eine WhatsApp-Nummer je Restaurant**; `phone_number_id` ist **global eindeutig** und dient als **tenant-agnostischer Lookup-Schlüssel ohne BYPASSRLS** (reiner, enger System-Lookup, kein Umgehen der RLS). Eine **gemeinsame fluvo-Nummer für mehrere Restaurants kann die Mandantentrennung nicht leisten** und ist damit auszuschließen (bzw. als bewusste Grenze in V5 zu führen). Je neuer Tabelle/Route ein Zwei-Tenant-Test (testing.md, Skill `fluvo-multi-tenant`).
7. **Event-Log unveränderlich — eingehalten mit einem Hinweis.** `order_events` bleibt append-only; `createOrder`/Kassierung schreiben wie gehabt. `wa_messages.status`-Fortschreibung ist **kein** Bruch — `wa_messages` ist operative Klasse-a-Daten, nicht der GoBD-Trail. *Heilung-Vorgabe:* die billing-relevante Zählung ausgehender Nachrichten als **append-only** Fakt aus `wa_messages` ableiten, nicht als mutablen Monatszähler (Doktrin ADR 0023).
8. **Kein Audio, keine Personendaten in Logs/URLs — größtes Risiko, teils heilbar, ein Punkt bleibt offen.** WhatsApp transportiert `wa_id`, ggf. Rufnummer und **freien Nachrichtentext** (Bestellinhalt, möglicherweise Gesundheitsangaben Art. 9, wenn der Kunde sie nennt). *Heilungen ohne Regeländerung:*
   - Der **pg-boss-Job-Payload** darf **keinen** Rohtext und kein `wa_id` enthalten — pg-boss-Tabellen liegen außerhalb der RLS. Stattdessen die Nachricht in `wa_messages` (RLS, Klasse a) ablegen und nur **IDs** (`tenant_id`, `wa_message_id`) einreihen; der Job lädt den Text unter `withTenant`.
   - pino-`redact` um den Nachrichtentext **und** die Signatur-/Token-Header erweitern (siehe Sicherheit K2); nie ganze Payloads/Webhook-Bodies loggen.
   - Sprachnachrichten (später): Audio nie speichern, Medienlink gilt 5 Min, nur transkribieren.
   - In die LLM-Kette so wenig Personenbezug wie möglich (Datensparsamkeit); Rufnummer/Adresse nur, wo eine Funktion sie zwingend braucht.
   - **Offen (compliance S7, nicht gelöst):** „Gesundheitsangaben (Art. 9) nie in die LLM-Kette" ist im **Text-Bot nicht offensichtlich erfüllbar** — das LLM liest jede eingehende Nachricht, also auch eine unaufgefordert genannte Allergie. Anders als bei Voice (wo die KI aktiv nicht fragt und das Transkript nicht dauerhaft liegt) wandert der Rohtext hier durch das LLM. Das bleibt eine **offene Design- und Rechtsfrage** (Q66), nicht als erledigt markieren.
9. **Eine Speisekarte — eingehalten.** Der kompakte Menü-Prompt ist ein **Cache** aus der Karte (Auslöser `menu.changed`, wie Voice); maßgeblich bleibt die API über `check_menu_item`.
10. **Anbieter hinter Adaptern — eingehalten.** `MessagingProvider` (Meta, später 360dialog) und `LlmProvider` (Gemini + ein zweiter) sind austauschbar. Beide sind **neue Unterauftragsverarbeiter** → Rückfrage an Sirat, Eintrag in `open-questions.md` (security.md/`fluvo-compliance`).

### Sicherheits- und Datenschutz-Bauvorgaben (aus dem Gegenlesen 2026-10-12)

Einstufung: **Blocker** = vor dem ersten echten Betrieb zwingend · **Sollte** = fest einplanen · **Kann** = nach Ermessen.

**`security-reviewer`**
- **Blocker — Webhook-Signatur (B1, S-W1):** `POST /webhooks/whatsapp` prüft `X-Hub-Signature-256` als **HMAC-SHA256 des Rohbodys** gegen das **App-Secret**, **zeitkonstanter Vergleich**; ohne gültige Signatur → 401, kein Job. `GET /webhooks/whatsapp` vergleicht `hub.verify_token` mit der Env-Variable und antwortet mit `hub.challenge` (einmalig beim Subscribe). **Replay-Schutz nur über die Nachrichten-ID-Idempotenz** gegen `wa_messages` — die Meta-Signatur trägt **keinen** Zeitstempel, ein reiner Signatur-Check verhindert Wiedereinspielung nicht (ausdrücklich so festhalten).
- **Blocker — Geheimnisse (S1):** App-Secret, Verify-Token und der System-User-Token je Tenant **nur** als Umgebungsvariablen bzw. verschlüsselt (`wa_phone_numbers`), **getrennt je Umgebung**, **Rotation vorgesehen**; nie im Code, nie im Log.
- **Sollte — Sende-/Kostendeckel (S2):** je Tenant ein **Cap mit Alarm** auf ausgehende Bot-Nachrichten als **Kontrolle** (nicht nur Metering/A26) — schützt vor Kostenlawine und Missbrauch; getrennt vom append-only Metering (Regel 7).
- **Sollte — Rate-Limit (S3):** der öffentliche Webhook-Endpunkt hat ein Rate-Limit (security.md „öffentliche Endpunkte").
- **Sollte — Prompt-Injection (S4):** Kundentext kann versuchen, die Systemanweisung zu überschreiben (Rabatt, Gratis, Preis diktieren). **Schutz:** `create_order` ist kein LLM-Werkzeug, der Server rechnet Preise und prüft beim Knopfdruck neu, alle Werkzeug-Argumente werden mit Zod geprüft — ausdrücklich als Bedrohung benennen und als abgedeckt dokumentieren.
- **Kann — Logging-Härtung (K2):** pino-`redact` auch auf **Signatur-Header und Token**, nicht nur auf den Nachrichtentext.

**`compliance-guard`**
- **Blocker — `modules/privacy`-Abdeckung (B1):** alle `wa_*`-Tabellen mit Personenbezug gehören in Auskunft/Export/Löschung des `privacy`-Moduls, inkl. **Vollständigkeitstest**; der **Löschweg muss auch per `wa_id`** greifen (Kunde ohne Rufnummer — dann greift die Rufnummern-Löschung nicht).
- **Blocker — Datenklasse + Löschweg je Tabelle (B2, ADR 0016):** nicht nur `wa_messages` — `wa_conversations` (`wa_id` → personenbezogen; Warenkorb-Entwurf), `wa_quotes` (Adresse/Positionen → personenbezogen) sind **Klasse a**; `wa_phone_numbers` ist **betrieblich**, enthält aber ein **Secret** (Token) und ist kein Kundendatum. Je Tabelle Klasse und Löschweg festschreiben.
- **Sollte — Löschfristen-Jobs (B3):** tabellenscharfe Löschjobs (pg-boss) für die neuen `wa_*`-Tabellen; die einzelne Frist-Frage (Q60) deckt das **nicht** ab — der Mechanismus je Tabelle gehört mitgedacht.
- **Sammeln (Rechtsfragen, S4/S5/S6):** Meta kann je nach Lesart **eigener Verantwortlicher (Controller)** sein (nicht nur Unterauftragsverarbeiter) → in die Rechtsfragen-Sammlung (c). Die **Einwilligung Stammkunde** im WhatsApp-Pfad (`consent.recorded`/`consent.revoked` wie im Voice-Skill) ist **Bau- und Rechtsfrage**. Metas **Opt-in-Pflicht** (der Nutzer muss zuerst schreiben) ist eine **eigene Richtlinienfrage** neben dem 24-h-Fenster. Keine davon wird hier beantwortet.
- **Kann — Arbeitsannahmen kennzeichnen (K8):** „Free-Tier für echte Kunden ausgeschlossen" und „Utility-Vorlagen im 24-h-Fenster konservativ kostenpflichtig rechnen" sind **Arbeitsannahmen**, keine belegten Entscheidungen — im Text als solche markiert (Abschnitt 5, Frage V3/c).

---

## 3. Entscheidungsvorlage

> Entscheidungen trifft Sirat. Wo mehrere Wege gleich vertretbar sind, ist das ausdrücklich vermerkt — dann empfiehlt sich `/council`.

### Die fünf Fragen aus Konzept §10

**V1 · Wann Stufe 2 beginnt** (Konzept: „sobald `createOrder`, `priceQuote`, `menu_items` im Kern laufen").
- Stand: `createOrder` ✅, `menu_items` ✅, **`priceQuote` ❌** (nicht als schreibfreier Angebotsweg), und die **Function-Call-Schicht** (`check_menu_item` unscharf, `validate_address`, `get_restaurant_info`, `get_customer_by_phone`, `escalate_to_human`) fehlt — auch das Voice-Modul ist **noch nicht** gebaut.
- Empfehlung: Stufe 2 beginnt erst, wenn der **Angebotsweg** und die **Function-Call-Schicht** stehen; beides entsteht sinnvollerweise mit/nach der Voice-Scheibe (siehe b). Offen bleibt die genaue Reihenfolge.

**V2 · Button-Limit und Payload-Felder der interaktiven Nachrichten.**
- Reine Umsetzungsfrage, keine Architektur. An der **aktuellen** Cloud-API-Doku zur Bauzeit prüfen (Anbieter-API nie aus dem Gedächtnis).
> **Frage an Sirat:** nicht erforderlich — wird beim Bau an der Live-Doku verifiziert (Konzept nennt „Button-Titel max. 20 Zeichen [prüfen]").

**V3 · LLM-Anbieter fürs Produkt** (Trainingsverbot, EU-Datenverarbeitung).
- Optionen: (i) Gemini (Prototyp) **nur** im bezahlten Tarif mit Trainings-Opt-out; (ii) ein EU-naher Anbieter mit AVV/SCC. Hängt an Q9 (Drittlandtransfer) und Q-neu-2 (Trainings-Opt-out in allen DPAs) des Vaults.
- Empfehlung: Entscheidung an die Anbieterwahl + Anwalt koppeln; **Free-Tier für echte Kunden ausgeschlossen** (Arbeitsannahme). Überschneidet sich mit Frage (d) und mit der Gesundheitsdaten-Frage (Q66).

**V4 · Rufnummer vs. `wa_id` als Kundenschlüssel** (abhängig von Vault-Anwaltsfrage Q8.7).
- Optionen: (i) **Rufnummer** bleibt Schlüssel (Briefing §5.2), `wa_id` nur Gesprächsschlüssel im Modul; fehlt die Nummer → Bestellung ohne Stammdaten, Nummer **nicht** erfragen (spart eine Nachricht, A26); (ii) `wa_id` zusätzlich als eigener Schlüssel führen (mehr Modell, rechtlich ungeklärt).
- Empfehlung: (i). **Beachte:** der Löschweg muss trotzdem per `wa_id` greifen können (compliance B1), weil ein Kunde ohne Rufnummer nur über `wa_id` auffindbar ist. Offen: rechtliche Zulässigkeit (Q8.7) und ob überhaupt eine Rufnummer verlässlich ankommt.

**V5 · Pilot über 360dialog oder eigene Nummer im fluvo-Konto** (Deckel 250 Neukontakte/24 h ohne Verifizierung).
- Siehe Abschnitt 5 (kritischer Pfad). Nur Darstellung. **Grenze (security B2):** eine **gemeinsame fluvo-Nummer für mehrere Piloten/Restaurants ist ausgeschlossen** — eine Nummer je Restaurant, sonst keine Mandantentrennung.
> **Frage an Sirat:** 360dialog (≤ 3 Nummern vor Registrierung) oder eigene Nummer im eigenen Portfolio für den Piloten?

### Die Repo-Fragen

**(a) WhatsApp ins Briefing/Roadmap: ja / nein / später.**
- Optionen: *ja jetzt* (Briefing §3 Modultabelle + §5.1 `modules/whatsapp` sofort ergänzen); *nein*; *später* (als ADR + Roadmap-Schritt + offene Fragen dokumentieren, Briefing erst mit Baustart ändern).
- **Empfehlung: später.** Begründung: Im Business Brain ist WhatsApp entschieden (A28), im Repo ist es neu; die Bauform verträgt es (ein `channel`-Wert, ein Modul). Aber eine [FEST]-Produktentscheidung im Briefing wird nur auf Sirats Ansage geändert, und die **Kanal-Unabhängigkeit des Kerns ist am billigsten mit der Voice-Scheibe belegt**. Daher jetzt per ADR + Roadmap-Eintrag + offenen Fragen verankern, die Briefing-Änderung (Modultabelle, §5.1) auf Sirats Ansage mit dem Baustart. Das Gegenlesen hat die Datenschutz-Last (privacy-Abdeckung, Gesundheitsdaten) erhöht — das bestärkt „später/sorgfältig", kippt die Empfehlung aber nicht.

**(b) Stufe im Durchstich: vor oder nach der Voice-Scheibe.**
- Abwägung: Beide brauchen LLM-Adapter, Speisekarten-Prompt, `createOrder` über **einen** Kanal und die Function-Call-Schicht. WhatsApp ist **textbasiert** — billiger und schneller zu testen, guter Erst-Beleg für die kanal-unabhängige Bauform. Voice ist das **Produktversprechen** (A11 validiert, MVP-Kern) und erzeugt die gemeinsame Maschinerie zuerst.
- **Empfehlung: nach der Voice-Scheibe** — Voice zuerst (Produktversprechen + baut die gemeinsame Funktions-/Adapter-Schicht + die Einwilligungs-/Privacy-Maschinerie, die WhatsApp erbt), WhatsApp erbt sie und ist dann günstig zu testen. **Wichtig:** der kritische Pfad (Meta-Verifizierung, Rechtsform) läuft **kalendarisch** unabhängig vom Code und sollte **jetzt parallel** starten. Die Compliance-Befunde (Einwilligung, Gesundheitsdaten) sind nach der Voice-Scheibe leichter korrekt — das bestärkt „Voice zuerst" leicht.
> **Mehrere Wege vertretbar — `/council` sinnvoll:** WhatsApp zuerst (billiger Durchstich-Beleg) ist ebenso begründbar. Sirat entscheidet.

**(c) Meta als neuer Unterauftragsverarbeiter + Rechtsfragen (nur sammeln, nicht beantworten).**
- Meta (Cloud API) **und** der LLM-Anbieter sind neue Unterauftragsverarbeiter → `open-questions.md` + AVV je Anbieter + EU-Region bevorzugen. **Meta kann je nach Lesart eigener Verantwortlicher (Controller) sein** — ebenfalls in die Sammlung (compliance S4).
- Zu klärende Rechtsfragen (gesammelt, nicht beantwortet): **§ 312j BGB** (Button-Lösung „zahlungspflichtig bestellen" im KI-Chat tragfähig?); **Art. 50 KI-VO** (KI-Hinweis als fester erster Satz je Gespräch); **AVV/Rolle Metas** (Auftrags- vs. Unterauftragsverarbeiter vs. eigener Verantwortlicher, auch bei eigenem Restaurant-Konto); **24-h-Fenster** (Utility-Vorlagen innerhalb des Fensters kostenpflichtig? Quellen widersprechen sich — konservativ kostenpflichtig rechnen, Arbeitsannahme); **Opt-in-Pflicht** (Nutzer muss zuerst schreiben — eigene Richtlinienfrage, compliance S6); **Einwilligung Stammkunde** im Chat (`consent.recorded`/`consent.revoked`, compliance S5); **Gesundheitsangaben Art. 9** im Text-Bot (LLM liest jede Nachricht, Q66, compliance S7); dazu **LMIV-Allergene** (Link vor dem Knopf), **UWG** (keine Werbung aus dem Modul), **Aufbewahrung Chatverlauf** (Rohtext kurz halten, Q60), **USt auf durchgereichte Meta-Gebühr**. Wortlaut: Vault Q20 bzw. `outputs/fluvo/recherche/reports/WhatsApp Bestellkanal für Restaurants.md`.

**(d) Gemeinsamer `LlmProvider` für Voice und WhatsApp.**
- Problem: Modul darf kein Modul importieren (Regel 2), Kern soll kein Anbieter-SDK ziehen (typescript.md), der Adapter wird aber von **zwei** Modulen gebraucht.
- Optionen: (i) **Interface in `core`/`schemas`, Implementierung (SDK) am Kompositions-Wurzelpunkt `apps/api` verdrahtet und in beide Module hereingereicht** (Muster ADR 0020); (ii) Interface + Implementierung im Kern (zieht das SDK in den Kern — gegen typescript.md); (iii) neues Paket `packages/llm`, das Module importieren dürfen — erweitert die Import-Whitelist und **berührt [FEST 2]**.
- **Empfehlung: (i).** Hält Regel 2 und Regel 10 ein, kein SDK im Kern, kein Modul↔Modul-Import. Dasselbe Muster für `MessagingProvider`/`VoiceProvider`. Die Sicherheits-Befunde (Prompt-Injection S4, Zod-Prüfung aller Werkzeug-Argumente) gelten unabhängig von der Verortung und ändern die Empfehlung nicht.
> **Mehrere Wege vertretbar — `/council` sinnvoll** (iii berührt [FEST 2] → zusätzlich `architect`+Sirat).

**(e) Auswirkung auf K10 (Oberfläche) und K11 (Pilot-Kriterien).**
- **K10:** Eine WhatsApp-Bestellung ist eine normale Bestellung mit `channel='whatsapp'` und erscheint in der Annahme-/Küchen-Oberfläche **wie eine Telefon-Bestellung** — kein eigener Pfad. Neu: `escalate_to_human` erzeugt ein Ereignis/Rückruf-Ticket in der Annahme (knüpft an Q4 Eskalation). Empfehlung: K10 erhält den Kanal als Anzeige-Merkmal, sonst nichts Eigenes.
- **K11:** WhatsApp-spezifische Pilot-Messgrößen aufnehmen: **A25** (Anteil WhatsApp an Direktbestellungen), **A26** (Bot-Nachrichten je Bestellung ≤ 4–5, Meta-Freimenge), **A27** (stuft Meta den Bestell-Bot nicht als „AI Provider" ein). Alle drei sind im Vault `[Unvalidated]` → im Pilot messen.

---

## 4. Aufwand in Scheiben

Grobschätzung in Entwicklertagen (Solo-Gründer, ohne die kalendarische Meta-/Rechtsform-Strecke). Reihenfolge nach Abhängigkeit. **Kleinste zeigbare Scheibe = S-W1.**

| # | Story-Satz | ~Tage | Abhängigkeiten |
|---|---|---|---|
| S-W0 (kein Code) | „Als Gründer will ich die Meta-Verifizierung/Rechtsform startklar machen, damit WhatsApp livegehen kann." | kalendarisch 3–8 Wo | eingetragene Firma, Website/Impressum/Domain-Mail, sendefähiger Prototyp + 2 Videos (Abschnitt 5) |
| **S-W1** | „Als Betreiber will ich, dass eine WhatsApp-Nachricht **sicher und mandantengetrennt** ankommt (Signatur HMAC-SHA256 über Rohbody gegen App-Secret, zeitkonstanter Vergleich, GET-Verify-Token; sofort 200; dedupliziert per Nachrichten-ID als Replay-Schutz; Rate-Limit), **ohne** Personendaten/Audio in Log oder Job-Payload (nur IDs einreihen), damit Meta die Zustellung nicht abschaltet." | 2–3 | HTTP-Grenze (Fastify `rawBody`-Parser), Tabellen `wa_phone_numbers`+`wa_messages` (`tenant_id`/RLS, `phone_number_id` global eindeutig), pg-boss, Secrets als Env (S1), Rate-Limit (S3). **Zeigbar ohne LLM.** |
| S-W2 | „Als Betreiber will ich dem Kunden Text und Knöpfe senden und jedes Gespräch mit dem **KI-Hinweis** eröffnen." | 2–3 | `MessagingProvider`-Adapter (Meta), verschlüsselter Token mit Rotation (`wa_phone_numbers`, S1), Outbound-Builder, Sende-/Kostendeckel je Tenant (S2) |
| S-W3 | „Als System will ich **deterministisch** ein Angebot rechnen und die Karte lesen (`quoteOrder`, `check_menu_item`, `get_restaurant_info`, `validate_address`), damit das LLM nie Preise nennt." | 3–5 | Karten-Lese-API (`listMenuForOrdering` ✅), Zonen/Öffnung (✅), Geocoder optional (Q6). **Gemeinsam mit Voice.** |
| S-W4 | „Als Kunde will ich im Chat bestellen (Agenten-Loop, Gesprächszustand, Häppchen-Debounce), damit die KI meine Wünsche aufnimmt." | 4–6 | `LlmProvider` (Frage d), Systemprompt aus Karte (`menu.changed`), `wa_conversations`, Werkzeug-Zod-Prüfung, Prompt-Injection-Schutz (S4) |
| S-W5 | „Als Kunde will ich mit **einem Knopf zahlungspflichtig bestellen**; der Kern rechnet neu und legt die Bestellung an." | 2–3 | `channel`-Wert `whatsapp`, `wa_quotes` (Angebot einfrieren), `createOrder`-Abbildung, Idempotenz, § 312j-Knopf |
| S-W6 | „Als Mitarbeiter will ich unklare/menschliche Fälle übernehmen (`escalate_to_human` → Ereignis → Annahme)." | 1–2 | K10-Anzeige, Eskalations-Ereignis (Q4) |
| S-W7 | „Als Kunde will ich Auskunft/Löschung meiner WhatsApp-Daten; als Betreiber will ich Fristen automatisch durchsetzen." | 2–3 | `modules/privacy`-Abdeckung aller `wa_*` + Vollständigkeitstest + Löschweg per `wa_id` (B1), tabellenscharfe Löschjobs (B3), Datenklassen je Tabelle (B2) — hängt an der Privacy-Scheibe (Q45) |
| später | Statusnachrichten in 24 h · Sprachnachrichten (nach Genauigkeitstest) · Vorlagen außerhalb 24 h · Embedded Signup | — | Kern-Events, Medien-Download, genehmigte Templates, Tech-Provider-Freigabe |

---

## 5. Kritischer Pfad (nur Darstellung, keine Entscheidung)

- **Meta-Verifizierung als Tech Provider:** realistisch **3–8 Wochen** ab eingetragener Firma (App Review 3–5 Werktage bis 4–8 Wochen je nach Quelle; Unternehmensverifizierung 10 Min bis 30 Tage; Ablehnungen oft ohne Begründung). **Blocker:** verlangt eine **eingetragene Firma** (Name/Adresse/Telefon passend zu Gewerbeanmeldung/HR), Domain-E-Mail, Website mit Impressum/Datenschutz; App Review braucht einen sendefähigen Prototyp + 2 Videos. fluvo hat noch keine Rechtsform → Vault Q18 (Rechtsform liegt auf dem kritischen Pfad; ein späterer Wechsel Einzelunternehmen → UG erzwingt vermutlich eine neue Verifizierung).
- **Pilot-Abkürzung:** Für die **eigene** Nummer im eigenen Portfolio braucht es **weder App Review noch Verifizierung** (Standard Access; Deckel 250 Neukontakte/24 h je Portfolio, 2 Nummern). Alternativ **360dialog** (≤ 3 Nummern vor Registrierung als einzige BSP-Ausnahme). Tech-Provider-Status ist nur für **fremde** Restaurant-Konten nötig; Embedded Signup v2 endet 15.10.2026. **Grenze:** eine Nummer je Restaurant (keine gemeinsame Nummer, security B2).
- **Kosten (öffentlich, dürfen genannt werden):** seit 01.10.2026 DE-Service-Nachricht **0,0456 €** je ausgehender Bot-Nachricht, Kundennachrichten frei, 1.000 freie Service-Nachrichten je Nummer/Monat (kein Übertrag); ohne hinterlegte Zahlungsmethode stellt Meta nach der Freimenge nicht mehr zu. Hebel = Anzahl Bot-Nachrichten (A26). **Arbeitsannahme:** Utility-Vorlagen im 24-h-Fenster konservativ als kostenpflichtig rechnen (Quellen widersprechen sich).

---

## 6. Offene Fragen fürs Repo (Qn-Kandidaten — **nicht** eingetragen)

Vorgeschlagene nächste Nummern (höchste bestehende ist Q50). Jarvis/`doc-updater` tragen sie nach Sirats Entscheidung ein.

- **Q51 · `channel`-Wert `whatsapp` + Kundenschlüssel.** `ChannelSchema` additiv um `whatsapp` erweitern; `wa_id` bleibt Gesprächsschlüssel im Modul, Kundenstamm-Schlüssel bleibt die Rufnummer (Briefing §5.2) — abhängig von Vault Q8.7 (Anwalt).
- **Q52 · Verortung des gemeinsamen `LlmProvider`.** Interface in `core`/`schemas`, Implementierung am Kompositions-Wurzelpunkt injiziert (Regel 2/10) vs. Kern-SDK vs. neues Paket (berührt [FEST 2]).
- **Q53 · pg-boss-Job ohne Personendaten.** Payload trägt nur IDs; Nachrichtentext/`wa_id` liegen in `wa_messages` (RLS, Klasse a); pino-`redact` erweitern.
- **Q54 · Meta + LLM-Anbieter als Unterauftragsverarbeiter; WhatsApp-Rechtsfragen** (§ 312j, Art. 50 KI-VO, AVV/Rolle Metas, 24-h-Fenster, LMIV, UWG, Aufbewahrung Chat, USt auf durchgereichte Gebühr) — Anwalt/Steuerberaterin (Vault Q20).
- **Q55 · Schreibfreier Angebotsweg `quoteOrder`.** Wiederverwendung von `resolveOrderLines`/`freezeOrderLines`/`delivery-terms` — kein zweiter Preiscode (Regel 5/9); speist `wa_quotes`.
- **Q56 · Gemeinsame Function-Call-Schicht** (`check_menu_item` unscharf, `validate_address`, `get_restaurant_info`, `get_customer_by_phone`, `escalate_to_human`) für Voice **und** WhatsApp — wo gebaut, in welcher Reihenfolge.
- **Q57 · WhatsApp-Gebühr im Preismodell** (durchreichen / Pauschale / eigenes Modul) — Auftrag an den Business Brain.
- **Q58 · Reihenfolge WhatsApp vs. Voice im Durchstich** (Frage b) — ggf. `/council`.
- **Q59 · Metering ausgehender Bot-Nachrichten append-only** (nicht mutabler Zähler), Ableitung aus `wa_messages` für Stripe (Doktrin ADR 0023).
- **Q60 · Aufbewahrung des `wa_messages`-Rohtexts** (Klasse a, kurz halten) — Datenschutz/Steuerberaterin.
- **Q61 · Eine WhatsApp-Nummer je Restaurant; `phone_number_id` global eindeutig** als tenant-agnostischer Lookup-Schlüssel **ohne BYPASSRLS**; gemeinsame fluvo-Nummer ausgeschlossen (security B2).
- **Q62 · Sende-/Kostendeckel je Tenant** (Cap + Alarm) als Kontrolle, getrennt vom append-only Metering (security S2).
- **Q63 · `modules/privacy`-Abdeckung aller `wa_*`-Tabellen** mit Personenbezug + Vollständigkeitstest + Löschweg **auch per `wa_id`** (Kunde ohne Rufnummer) (compliance B1).
- **Q64 · Datenklasse (ADR 0016) und tabellenscharfer Löschfristen-Job je neuer `wa_*`-Tabelle** — `wa_conversations`/`wa_quotes` Klasse a, `wa_phone_numbers` betrieblich mit Secret (compliance B2/B3).
- **Q65 · Einwilligung Stammkunde im WhatsApp-Pfad** (`consent.recorded`/`consent.revoked` wie im Voice-Skill) — Bau- **und** Rechtsfrage (compliance S5).
- **Q66 · Gesundheitsangaben (Art. 9) im Text-Bot** — das LLM liest jede Nachricht; „nie in die LLM-Kette" ist nicht offensichtlich erfüllbar → offene Design-/Rechtsfrage (compliance S7).
- **Q67 · Rolle Metas (eigener Verantwortlicher/Controller?) und Opt-in-Pflicht** (Nutzer muss zuerst schreiben) — Rechtsfragen-Sammlung neben dem 24-h-Fenster (compliance S4/S6).

---

## 7. Aufträge an den Business Brain (Sirat führt sie dort aus)

Nur-Lesen-Vault, daher als Auftrag formuliert (kein Schreibzugriff von hier):

1. **Preismodell fluvo:** Platz für die WhatsApp-Gebühr schaffen (durchreichen vs. Pauschale vs. eigenes WhatsApp-Modul mit Preis); Meta-Satz 0,0456 €/Service-Nachricht einrechnen.
2. **Assumptions Log:** A25–A27 bleiben `[Unvalidated]` → als **Pilot-Messgrößen** in K11 verankern (Anteil WhatsApp, Bot-Nachrichten je Bestellung, Meta-Einstufung); A28 (`[Entschieden]`) unverändert.
3. **WhatsApp-Modul-Konzept an die echten Kern-Namen angleichen:** `createOrder`-Signatur korrigieren (kein `tenant_id`/`customer`/`payment`-Parameter; `channel`-Wert `whatsapp`; `items` mit `item_id`/`variant_id`/`option_ids` als UUID; `idempotency_key` Pflicht und personenfrei; `delivery_address`-Schema; `actor` serverseitig); `priceQuote` als noch zu bauenden schreibfreien `quoteOrder`-Weg kennzeichnen; vermerken, dass `check_menu_item`/`validate_address`/`get_restaurant_info`/`get_customer_by_phone`/`escalate_to_human` **und** das Voice-Modul noch nicht gebaut sind; `LlmProvider`-Verortung offen (Frage d); ergänzen: Job-Payload nur IDs, Rohtext in `wa_messages` (Regel 8).
4. **Rechtsform entscheiden (Vault Q18):** blockiert die Meta-Verifizierung; eigene Steuerberaterin/Anwalt-Termine ansetzen (fluvo braucht eine **eigene** Steuerberaterin, der Pilot hat keine).
5. **Pilot-Weg wählen:** eigene Nummer im eigenen Portfolio vs. 360dialog ≤ 3 Nummern — eine Nummer je Restaurant (keine gemeinsame Nummer).

---

## Betrachtete Alternativen (Kern-Architektur)

| Alternative | Dafür | Dagegen |
|---|---|---|
| `modules/whatsapp` im Monolith, gleicher `createOrder`, pg-boss (Konzept, empfohlen) | Ein `channel`-Wert, vier Modul-Tabellen, zwei Adapter — minimaler Kern-Eingriff; belegt die kanal-unabhängige Bauform | Neues Modul + zwei Adapter + Meta-Abhängigkeit; Function-Call-/Angebots-Schicht fehlt noch; hohe Datenschutz-Last (privacy-Abdeckung, Gesundheitsdaten) |
| n8n/Bot-Baukasten weiterbetreiben | schnell, schon live als Prototyp | zweiter Logik-/Zustandskern neben dem Monolith (Bruch Regel 1/5); keine Mandantentrennung/GoBD; nur Prototyp |
| `LlmProvider` als neues Paket in der Import-Whitelist | ein Ort für den Adapter | berührt [FEST 2] (Modulgrenze); mehr bewegliche Teile |
| Gemeinsame fluvo-Nummer für mehrere Restaurants | eine Nummer, kein Portfolio je Tenant | **kann die Mandantentrennung nicht leisten** (security B2) — ausgeschlossen |

## Wann neu bewerten

Wenn Sirat die Reihenfolge Voice/WhatsApp entscheidet (b) · wenn die Rechtsform steht und die Meta-Verifizierung starten kann (Vault Q18) · wenn die Voice-Scheibe die gemeinsame Function-Call-/Adapter-/Privacy-Schicht gebaut hat · wenn Anwalt/Steuerberaterin die WhatsApp-Rechtsfragen beantworten (Q54, Q65–Q67) · wenn Meta die KI-Einstufung oder die 24-h-Fenster-Bepreisung ändert (A27).
