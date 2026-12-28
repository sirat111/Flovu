# 0069 · Betreiber-Bereich: Abrechnung und Provision je Restaurant

- **Status:** Angenommen (Sirat, 2026-12-08); Nachtrag Restaurant-Verzeichnis (Sirat, 2026-12-10); Nachtrag Schreibrecht je Kunde (Sirat, 2026-12-10 und 2026-12-16); Nachtrag Preisliste (Sirat, 2026-12-16); Nachtrag Vertrag je Kunde (Sirat, 2026-12-22); Nachträge Nachweise und Kündigung (Sirat, 2026-12-26); Q111–Q114 offen
- **Datum:** 2026-12-01
- **Stufe:** [STACK] für Bauform und Datenweg. **Berührt [FEST]:** Briefing §2 Nr. 21 (Preismodell), die Auslegung von Regel 6 (Mandantentrennung) und die Festlegung in FA-22 (Betreiber sieht keine Bestellnummern). Diese drei Punkte entscheidet nur Sirat, ausdrücklich (Abschnitt „Was Sirat entscheidet“).
- **Entschieden von:** Sirat (2026-12-01 und 2026-12-08, siehe „Was Sirat entscheidet“)

## Anlass

Sirat will einen Betreiber-Bereich für Abrechnung und Marge je Restaurant. Die Fachentscheidungen hat er am 2026-12-01 getroffen (Abo plus Provision laut Preismodell auf den Warenwert von KI-Bestellungen, Minuten und Nachrichten nur als Kosten, Monatsblatt statt Rechnung, kein Stripe, nur Sirat mit Passwort und zweitem Faktor, Bau direkt nach dem Voice-Modul). Dieser ADR klärt nur zwei Architekturfragen: **wie der Bereich über alle Restaurants liest, ohne die Mandantentrennung aufzuweichen** (A), und **was im Briefing nicht mehr stimmt** (B). Dazu die Messvorgabe für Voice und WhatsApp.

## A · Wie liest der Betreiber-Bereich über alle Restaurants?

Heute liest das Programm nur je Restaurant (`withTenant`, Rolle `fluvo_app`, RLS auf jeder Tabelle). Rundblicke über alle Restaurants gibt es nur eng: der Verteiler sieht offene Outbox-Zeilen (Migration 0035), die Löschfrist-Durchsicht sieht die Liste der Restaurant-Kennungen (Migration 0049), die Sicherung liest alles nur lesend aus einem eigenen Netz (ADR 0062). `orders.subtotal_cents` darf nach der Anlage noch geändert werden (Migration 0006), dazu gibt es eine Hand-Summe (`manual_total_cents`).

| Weg | Regel 6 (Mandanten) | Regel 2 (Modulgrenze) | Regel 7 (Event-Log) | Regel 8 (Personendaten) |
|---|---|---|---|---|
| **(i)** eigene nur lesende Rolle, sieht per Spaltenrechten nur die abrechnungsnahen Spalten von `orders` | neuer Leser fremder Restaurant-Tabellen über alle Mandanten; jede Migration muss die Rechte mitdenken | Betreiber liest Kern-Tabellen am Kern vorbei | nicht berührt | Schutz hängt an Spaltenrechten; Rechenbasis ist änderbar (`subtotal_cents`), kein fester Warenwert; Bestellnummer liegt offen (FA-22) |
| **(ii)** Betreiber liest nie Restaurant-Tabellen, sondern eigene Abrechnungszeilen, die ein Modul `billing` aus Kern-Ereignissen fortschreibt | Abrechnungszeilen tragen `tenant_id` und RLS; nur eine eigene Rolle darf sie über alle Restaurants lesen — **Auslegung**, wie bei ADR 0062 | sauber: Voice und WhatsApp melden Kern-Ereignisse, `billing` hört zu, keiner kennt den anderen | nicht berührt: `order_events` wird nur gelesen wie heute vom Verteiler; Monatsblätter sind eigene, nur anfügbare Zeilen | Personendaten kommen gar nicht erst in die Zeilen; die Datenbank verhindert den Zugriff, nicht die Disziplin |
| **(iii)** Schleife über alle Restaurants, je Restaurant `withTenant` | formal eingehalten | Betreiber-Code tritt als jedes Restaurant auf | nicht berührt | Code sieht je Restaurant **alle** Spalten inklusive Gästedaten; Schutz nur durch Sorgfalt — widerspricht Sirats Entscheidung 8 im Kern |

**Empfehlung: (ii), mit einer eigenen Datenbank-Rolle `fluvo_operator`.**

- **Datenweg.** Das Modul `packages/modules/billing` hört auf Kern-Ereignisse (Bestellung angelegt, Anruf beendet, Unterhaltung beendet, Storno als Status-Info) und schreibt je Ereignis eine Abrechnungszeile im Transaktionsschritt des Restaurants, mit `fluvo_app`. Zugestellt wird mindestens einmal, deshalb idempotent über die Ereignis-ID (ADR 0056). Voice und WhatsApp importieren `billing` nie; Anruf-Ende und Unterhaltungs-Ende werden Kern-Ereignisse.
- **Zwei getrennte Zeilenarten von Anfang an** (Entscheidung 15): „Posten“ (Bestellung, Zeit, Kanal, Warenwert, Provision — darf der Wirt später sehen) und „Kosten“ (Sekunden, Nachrichten, Kontrollzahl des Anbieters — nur intern). Getrennte Tabellen, damit eine spätere Inhaber-Ansicht nur Rechte auf die Posten bekommt.
- **Rolle `fluvo_operator`.** Anmelden darf sie nur das Programm, mit eigenem Verbindungs-Pool nur für die Betreiber-Routen. Sie hat **keine** Rechte auf Restaurant-Tabellen (`orders`, `customers`, `order_events` …), nur Lesen auf Posten und Kosten, Lesen und Anfügen auf Betreiber-Daten (Verträge, Kostensätze, Monatsblätter, Anmelde-Protokoll). Kein `BYPASSRLS`: RLS bleibt an, eigene Policies gelten nur für diese Rolle. Angelegt per Einrichtungs-Skript wie `fluvo_backup` (ADR 0062 D3 b). So erzwingt die Datenbank, was Sirat entschieden hat: keine Gästedaten lesen (8), nie in Restaurant-Daten schreiben (8).
- **Verträge und Freischaltung an einer Stelle** (Entscheidung 7). Der Vertrag (Module, Preise, Provisionssatz laut Preismodell, Setup, Mindestbetrag, Gültig-ab) trägt `tenant_id`. `hasEntitlement` im Kern liest ihn je Restaurant mit `fluvo_app` (nur die eigene Zeile, nur lesend); schreiben darf ihn nur `fluvo_operator`. Rechnen und Freischalten lesen dieselbe Zeile.
- **Kostensätze** gelten für alle Restaurants und haben keine `tenant_id` — das ist eine **Ausnahme von Regel 6** („jede Tabelle hat `tenant_id`“). Alternative ohne Ausnahme: Kostensätze als eingecheckte Datei mit Gültig-ab im Code (Änderung = Deploy). → Frage F3, entschieden: Datei.
- **Ort des Codes.** Rechenlogik und Ereignis-Hörer in `packages/modules/billing` (im Briefing schon vorgesehen). Routen `/api/operator/*` in `apps/api`, Oberfläche als eigene kleine Browser-App `apps/web-operator` im Design-System „Fokus“, ausgeliefert vom selben Server. Die Konto-Befehle (anlegen, zurücksetzen, freigeben) laufen im laufenden Programm-Container, Einzelheiten [ADR 0071](0071-betreiber-zugang.md) (Sirat, 2026-12-09). Wo der Befehl „Monat prüfen“ läuft, ist offen und wird mit der Abrechnung entschieden. **Regel 1 bleibt:** ein Prozess, eine Datenbank, ein Deploy.
- **Anmeldung.** Eigene Betreiber-Konten-Tabelle, getrennt von `users`; ein Inhaber-Konto kann nie Betreiber werden. Passwort-Hash und TOTP gehen mit `node:crypto` ohne neue Abhängigkeit; braucht der Bau doch eine Bibliothek (TOTP, PDF), dann Rückfrage.
- **Monatsblatt.** Abschluss schreibt eine nur anfügbare Kopie aller Posten und der damals gültigen Sätze; Korrektur nur als neues Blatt mit Verweis. `fluvo_operator` darf dort nur anfügen, wie bei `order_events`.

**Wird [FEST] berührt? Ja, in der Auslegung von Regel 6** — ein zweiter Lesezugang über alle Restaurants (wenn auch nur auf Abrechnungszeilen ohne direkte Kennungen (pseudonym)) und, je nach F3, eine Tabelle ohne `tenant_id`. Dazu braucht `.claude/rules/security.md` („DB-Zugriff nur über `withTenant`“) eine Ausnahme wie für die Sicherung. **Sirats ausdrückliches Ja liegt für den Lesezugang vor (2026-12-01); F3 ist entschieden (Datei), für die Kostensätze entsteht keine Tabelle ohne `tenant_id`.** **Nachtrag aus dem Gegenlesen (2026-12-08):** Ohne `tenant_id` entstünden dennoch drei Betreiber-Tabellen (Preisliste, Betreiber-Konten, Betreiber-Protokoll); lesen und schreiben dürfte nur `fluvo_operator`, `fluvo_app` hätte keinerlei Rechte darauf. Das ist eine Ausnahme von Regel 6 — **Entschieden: Sirat, 2026-12-08, „Ja, zustimmen“.** Zum Monatsblatt: „Rechnung gestellt“ und „bezahlt“ sind angefügte Ereignisse, kein `UPDATE`. Die Rolle von flovu bei dieser Verarbeitung klärt der Anwalt (Q114). Posten mit Warenwert entstehen nur für KI-Telefon und WhatsApp; für die übrigen Kanäle zählt `billing` nur die Anzahl, ohne Betrag (Sirat, 2026-12-08).

## Messvorgabe für die Kanal-Module

Ohne diese Felder ab dem ersten echten Anruf lässt sich später nichts nachrechnen (Anrufe ohne Bestellung sind sonst verloren). Keine Rufnummer, kein Transkript, kein Audio, kein Nachrichtentext.

**Voice, je Anruf:** interne Anruf-Kennung · Restaurant · Anbieter-Kennung des Anrufs · Anbieter (für den richtigen Kostensatz) · Beginn und Ende (UTC), Dauer in Sekunden · Ausgang: Bestellung angelegt (mit Bestell-ID) / an Mensch übergeben / ohne Bestellung beendet / technisch abgebrochen · Kosten des Anbieters, falls mitgeliefert (nur Kontrollzahl) · Testmarke.

**WhatsApp, je Unterhaltung:** interne Kennung · Restaurant · Anbieter-Kennung · Beginn und Ende · Anzahl Nachrichten ein/aus · Anzahl gebührenpflichtiger Nachrichten nach Anbieter-Kategorie · Ausgang wie oben · Kosten des Anbieters, falls mitgeliefert · Testmarke.

**Warenwert bei Anlage festhalten.** Die Provision rechnet auf den Warenwert **im Moment der Anlage durch die KI**, als fester Wert in der Posten-Zeile (ohne Liefergebühr), nicht auf `orders.subtotal_cents`, das sich später ändern kann. **Testbestellungen** (`is_test`) zählen weder für Provision noch für Kennzahlen (FA-22).

*Nachtrag 2026-12-10 (AP-210 V4.4, [ADR 0070](0070-angebot-mit-nummer.md)):* Für Voice ist die Messvorgabe so gebaut:

- **Je Anruf** steht eine Zeile in `voice_calls`: Restaurant, Anbieter, Anbieter-Kennung, Beginn, Ende, Dauer und `outcome`. Legt der Anruf eine Bestellung an, gilt `outcome = 'ordered'`, und `voice_calls.order_id` nennt die Bestellung, in derselben Transaktion. Die Spalte wird einmal gesetzt und nie geändert (Migrationen 0058, 0059). Endet der Anruf ohne Bestellung, setzt das Ende `no_order`. Legt der Anruf ohne Bestellung einen Rückruf-Zettel an, gilt `escalated` (ADR 0074); eine Bestellung geht vor. Kosten des Anbieters und „technisch abgebrochen“ fehlen noch.
- **Testmarke:** Sie hängt am Restaurant (`tenants.is_test`), nicht am Agenten. Die Laufzeitrolle darf sie nicht ändern. Beim Anlegen übernimmt der Kern sie in `orders.is_test`; die Bestellung trägt sie danach fest. Anrufe ohne Bestellung haben keine eigene Marke. Sie zählen über die Marke ihres Restaurants zum Zeitpunkt der Auswertung.

## B · Was im Briefing nicht mehr stimmte (von Sirat am 2026-12-01 angenommen, Briefing nachgezogen)

| Stelle | Heute | Vorschlag |
|---|---|---|
| §2 Nr. 21 **[FEST]** | Minutenkontingent + Overage, Minuten-Metering sekundengenau | „Preismodell modular: Monats-Abo je Modul plus Provision laut Preismodell auf den Warenwert der KI-Bestellungen (ohne Liefergebühr). KI wird nie abgeschaltet. Sekunden und gebührenpflichtige Nachrichten werden gemessen — als Kosten und als Grundlage für eine spätere andere Rechenregel.“ |
| §4 SaaS-Abrechnung [STACK] | Stripe Billing mit Meters | „Monatsblatt aus flovu (Ansicht, PDF, CSV), keine Rechnung aus flovu, kein Zahlungsanbieter ([ADR 0069](0069-betreiber-bereich-abrechnung-und-provision.md)).“ |
| §5.1 `billing/` | Stripe Meters, Entitlement-Sync | „Abrechnungszeilen aus Kern-Ereignissen, Verträge, Monatsblatt“ |
| §5.4 Metering | → `voice_calls` → Stripe Meter | „→ Anruf-Ereignis → Kosten-Zeile im Modul `billing`“ |
| §7 Schritt 7 und §8 „Preis-Staffel“ | Stripe Meters / Stripe-Produkte | „Betreiber-Bereich nach dem Voice-Modul“ / „Preise nie im Code, sondern im Vertrag je Restaurant“ |

Nachzuziehen außerdem: **FA-21** (spricht durchgehend vom Minutenpaket) und **FA-22** Zeile 54 (Minuten aus Metering für [FEST 21]).

## Was Sirat entscheidet

1. **[FEST] Nr. 21 ändern** auf den Text oben (Provision statt Minutenkontingent und Overage; „KI wird nie abgeschaltet“ bleibt). — **Entschieden: Sirat, 2026-12-01, „Ja, ändern“. Briefing §2 Nr. 21, §4, §5.1, §5.4, §7 und §8 sind nachgezogen.**
2. **Regel 6, Auslegung:** Rolle `fluvo_operator` liest Posten und Kosten aller Restaurants, ohne Rechte auf Restaurant-Tabellen; Ausnahme in `security.md`. — **Entschieden: Sirat, 2026-12-01, „Ja, zustimmen“. Die Ausnahme in `security.md` wird mit dem Bau-Paket eingetragen.**
3. **F3 · Kostensätze:** Tabelle ohne `tenant_id` (Ausnahme von Regel 6, Pflege per Klick) **oder** eingecheckte Datei (keine Ausnahme, Änderung per Deploy). Empfehlung: Datei — die Sätze ändern sich selten, und der Handabgleich ist ohnehin monatlich. — **Entschieden: Sirat, 2026-12-08, Datei außerhalb des Repos. Sie liegt auf dem Server neben der Umgebungsdatei und wird beim Start gelesen und mit Zod geprüft; im Repo liegt nur ein Muster ohne echte Werte (`git.md`: keine Geschäftszahlen). Die Datei gehört in die Sicherung. Keine Tabelle ohne `tenant_id` für die Sätze.**
4. **FA-22 gegen Entscheidung 8.** FA-22 [ENTSCHIEDEN 2026-09-18]: Betreiber sieht „auch keine Bestellnummern — nicht einmal ausnahmsweise“. Das Blatt mit Einzelposten widerspricht. — **Entschieden: Sirat, 2026-12-01, Weg a. FA-22 trägt den Nachtrag.**
   - **a · Ausnahme für Abrechnungsposten:** Nummer, Zeit, Kanal, Warenwert, nie Inhalt. Voll nachprüfbar mit dem Wirt („Bestellung 1234 war storniert“); dafür sieht der Betreiber Einzelbestellungen, FA-22 wird gelockert.
   - **b · Betreiber sieht nur Summen je Tag, Einzelposten nur der Wirt** (spätere Inhaber-Ansicht). Am sparsamsten; Sirat kann einen Streitfall nur über den Wirt klären, und bis die Inhaber-Ansicht steht, sieht niemand die Einzelposten.
   - **c · eigene Abrechnungs-Kennung statt Bestellnummer:** Betreiber sieht Posten mit einer Kennung, die nur das Restaurant auf seine Bestellnummer zurückführen kann. Nachprüfbar im Gespräch mit dem Wirt, ohne dass der Betreiber Nummern kennt; ein Feld und eine Zuordnung mehr.
5. **Offene Fachfragen (nicht hier entschieden):** Teil-Storno oder Änderung nach Anlage; ob der Warenwert vor oder nach Angebots-Rabatten (ADR 0065) zählt; was mit einer Hand-Summe an einer KI-Bestellung geschieht. — **Entschieden: Sirat, 2026-12-08: Warenwert bei Anlage, nach Angebots-Rabatten; spätere Änderungen, Teil-Storno und Hand-Summe ändern die Provision nicht.**

## Prüfung gegen die Prüfliste

| Punkt | Ergebnis |
|---|---|
| 1 · Monolith | eingehalten — Modul, Routen und Oberfläche im selben Prozess und Deploy |
| 2 · nur vom Kern abhängig | eingehalten — `billing` hört auf Kern-Ereignisse; Voice/WhatsApp kennen `billing` nicht |
| 3 · `createOrder` | unberührt; Provision hängt am gespeicherten Kanal, der Kern verzweigt nicht |
| 4 · deterministisch | eingehalten — Provision, Kosten, Marge sind Rechenregeln mit Gültig-ab |
| 5 · Adapter | Anbieter-Kosten kommen über den Voice-/WhatsApp-Adapter; kein neuer Anbieter |
| 6 · `tenant_id` + RLS | zugestimmte Ausnahmen: Betreiber-Lesezugang (Sirat, 2026-12-01); drei Betreiber-Tabellen ohne `tenant_id` — Preisliste, Konten, Protokoll (Sirat, 2026-12-08). Kostensätze als Datei (F3), dafür keine Tabelle |
| 7 · Internetausfall | Küche und Bon unberührt |
| 8 · bewegliche Teile | neu: ein Modul, eine kleine Browser-App, eine Rolle mit eigenem Pool, einige Tabellen. Weggelassen: Stripe, eigener Dienst, zweite Datenbank |

## Risiken und Folgen

- **Messvorgabe muss ins Voice-Modul, bevor es live geht** — der Betreiber-Bereich kommt erst danach (Entscheidung 13). Fehlt sie, sind die ersten Monate nicht nachrechenbar.
- `orders.channel` kennt heute nur `voice` und `manual`; WhatsApp braucht einen neuen Wert (Migration).
- Freischaltung aus dem Vertrag macht `hasEntitlement` echt: Ein falsch gepflegter Vertrag schaltet ein Modul ab. „KI wird nie abgeschaltet“ meint Überverbrauch, nicht Vertragsende — beim Bau so festhalten.
- Nach Sirats Zustimmung zieht `doc-updater` Briefing (B), FA-21, FA-22, `open-questions.md` und `security.md` nach.

## Wann neu bewerten

- Ein zweites Betreiber-Konto oder eine Inhaber-Ansicht des Blatts kommt dazu.
- Ein Preiswechsel auf Minuten, oder echte Rechnungen aus flovu werden nötig.

## Nachtrag 2026-12-10 (Restaurant-Verzeichnis im Abrechnungsteil)

Entschieden von Sirat (2026-12-10, „Weg C“ und Leeren des Namens). Stufe unverändert [STACK]; Einordnung zu Regel 6 unten.

**Verzeichnis.** Der Betreiber-Bereich kennt die Restaurants aus einer eigenen schmalen Tabelle im Abrechnungsteil, nicht aus `tenants`. Je Restaurant eine Zeile: `tenant_id`, Anzeigename, Anlagedatum. Mehr Spalten nicht, vor allem keine Adresse und kein Telefon.

- **Entstehung.** Die Zeile entsteht in derselben Transaktion wie das Restaurant oder gar nicht. Für bestehende Restaurants trägt sie die Migration einmal nach (Name und `created_at` aus `tenants`). Sonst entsteht keine Zeile: Einen Kunden gibt es erst mit seinem Restaurant.
- **Wer schreibt.** Die Eigentümerrolle der Tabelle — die Rolle, die die Migration einspielt, im Betrieb die Wartungsrolle `fluvo_migrator` (die Policies stehen deshalb als `TO CURRENT_USER`, der Rechte-Wächter verlangt genau die Eigentümerin) — in `createTenant` (`packages/db/src/maintenance/create-tenant.ts`), in derselben Wartungs-Transaktion mit demselben gesetzten `app.tenant_id` — denn Restaurants entstehen nur dort (`fluvo_app` darf `tenants` nur lesen), und nur dort ist „dieselbe Transaktion“ möglich. Dafür eine Policy `FOR INSERT TO CURRENT_USER` mit `WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid)`: Geschrieben wird nur die Zeile des gerade angelegten Restaurants. `fluvo_app` bekommt keinerlei Recht.
- **Lesen.** `fluvo_operator` liest über alle Restaurants (`FOR SELECT TO fluvo_operator USING (true)`), schreibt nie. Auf `tenants` bleibt sie ohne jedes Recht.
- **Einzige Änderung: Name leeren.** Die einzige erlaubte Änderung an einer Verzeichniszeile ist das Leeren des Anzeigenamens — nur durch `fluvo_migrator` und nur für das Restaurant im gesetzten `app.tenant_id`: Recht nur auf die Namensspalte, eine Policy `FOR UPDATE TO CURRENT_USER`, an `app.tenant_id` gebunden, die als neuen Wert nur einen leeren Namen zulässt. Kennung und Anlagedatum bleiben stehen. Kein Umbenennen, kein Löschen der Zeile, kein `TRUNCATE`, für keine Rolle; `fluvo_operator` liest weiter nur, `fluvo_app` hat weiter kein Recht. Bei einer Umbenennung des Restaurants wird der Name nicht nachgezogen; er dient nur dem Wiedererkennen. Für Rechnungen gilt der Firmenname aus den Rechnungsdaten — deshalb braucht die Abrechnung den Namen nach dem Löschen eines Restaurants nicht mehr, und bis zur Klärung von Q98 gilt er vorsichtshalber als Personendatum.
- **Grenze dieser Sperren.** Sie schützen vor Versehen und vor den Laufzeitrollen, nicht vor der Eigentümerrolle selbst: Wer als Wartungsrolle arbeitet, kann sich Rechte zurückgeben. Der Schutz davor ist, dass das laufende Programm diese Rolle nie benutzt.
- **Wann geleert wird,** legt der künftige Löschweg für Restaurants fest (noch nicht gebaut; Frist Q112). Heute gibt es im Betrieb keinen Aufrufer.
- **Kein Fremdschlüssel auf `tenants`.** Die Zeile überlebt die Löschung des Restaurants als Abrechnungsunterlage. Ihre Frist folgt Q112. Ein späterer Löschweg für Restaurants muss die Zeile ausdrücklich stehen lassen; er darf nur den Namen leeren.
- **Verworfen.** (A) Leserecht oder Sicht auf `tenants`: widerspricht Entscheidung 2 (keine Rechte auf Restaurant-Tabellen), `tenants` trägt Adresse und Telefon, und ein gelöschtes Restaurant verschwände aus der Liste. (B) Von Hand gepflegter Kundeneintrag: läuft gegen die Restaurants auseinander.

**Zwei Sorten Tabellen im Betreiber-Teil.**

| Sorte | Beispiele | `tenant_id` | Rechte |
|---|---|---|---|
| reine Betreiber-Tabellen | Preisliste, Konten, Protokoll | nein (Ausnahme, Sirat 2026-12-08) | nur `fluvo_operator`, `fluvo_app` nichts |
| Tabellen je Restaurant, über alle gelesen | Verzeichnis; später Vertrag, Rechnungsdaten, Posten | ja, mit RLS | `fluvo_operator` liest über alle; schreiben je Tabelle eigens festgelegt |

**Folge für den Rechte-Wächter.** `OPERATOR_TABLE_GRANTS` (`packages/db/src/maintenance/migrate.ts`) und `packages/db/test/operator-isolation.db.test.ts` müssen beide Sorten kennen: Die Prüfungen „trägt keine `tenant_id`“, „`fluvo_app` hat kein Recht“ und „jede Policy genau für `fluvo_operator`“ gelten nur für die reinen Betreiber-Tabellen. Für die zweite Sorte gilt: trägt `tenant_id`, RLS an und erzwungen, Lese-Policy für `fluvo_operator`, jede schreibende Policy an `app.tenant_id` gebunden *(überholt: gilt nur noch für die Eigentümerin; für `fluvo_operator` siehe Nachtrag 2026-12-16 Punkte 3 und 5)*. Der Wächter kennt je `per_tenant`-Tabelle die ausdrücklich erlaubten Schreib-Policies (beim Verzeichnis: Anlegen und Name leeren durch `fluvo_migrator`); jede andere schreibende Policy und jedes andere Schreibrecht ist ein Befund. Der Test „Betreiber kann `tenants` nicht lesen“ bleibt unverändert.

**Einordnung zu Regel 6.** Keine neue Ausnahme: Das Verzeichnis trägt `tenant_id` und RLS, und `fluvo_operator` liest es über alle Restaurants. Das ist genau die am 2026-12-01 zugestimmte Auslegung (Entscheidung 2), wie für Posten und Vertrag. Neu gegenüber dem Wortlaut oben ist zweierlei: Der Lesezugang umfasst jetzt einen Namen statt nur pseudonymer Zeilen, und die Zeile schreibt die Wartungsrolle statt `fluvo_app` (Anlegen und Name leeren, je an `app.tenant_id` gebunden). Beides ist von Sirats Entscheidungen vom 2026-12-10 gedeckt. `security.md` („kein Recht auf Restaurant-Tabellen“) bleibt richtig, weil das Verzeichnis eine Betreiber-Tabelle ist; `doc-updater` stellt das dort klar.

**Prüfliste.** 1 eingehalten (keine neuen Teile außer einer Tabelle). 2 unberührt (Wartungsweg und Betreiber-Code, kein Modul). 3 unberührt. 4 eingehalten. 5 kein Anbieter. 6 siehe oben. 7 Küche und Bon unberührt. 8 eine Tabelle, drei Policies (Lesen, Anlegen, Name leeren), eine Zeile im Anlege-Befehl; der Befehl zum Leeren kommt erst mit dem Löschweg.

**Offen.** Q98 (a): Ist der Name eines Restaurants ein Personendatum? Bis zur Antwort gilt er als solches: nie in Logs, Fehlermeldungen oder URLs, und er darf geleert werden. Q112: Frist der Verzeichniszeile nach Löschung des Restaurants, und ob und wann der Name nach der Löschung geleert werden muss.

## Nachtrag 2026-12-14 (Betreiber handelt im Betrieb eines Kunden)

Entschieden von Sirat (2026-12-14). Stufe unverändert [STACK].

Die Rolle `fluvo_operator` bleibt wie hier festgelegt **ohne Recht auf Restaurant-Tabellen** — Entscheidung 8 („Betreiber sieht keine Gästedaten") gilt für die Rolle weiter. Neu ist: Der Mensch Betreiber kann über eine **ablaufende Restaurant-Sitzung** in **genau einem** Restaurant handeln und sieht dabei Gästedaten. Das ist eine bewusste **Ausnahme vom Geist der Entscheidung 8**; der Weg läuft nicht über `fluvo_operator`, sondern über den normalen `withTenant`-Weg mit `fluvo_app` und RLS. Einzelheiten [ADR 0075](0075-betreiber-zugriff-auf-kundenbetrieb.md). Recht offen: Q116.

## Nachtrag 2026-12-16 (Preisliste als Fassungen)

Entschieden von Sirat (2026-12-16). Keine neue Ausnahme von Regel 6: Die Zustimmung vom 2026-12-08 deckt die Preisliste.

- **Eine Tabelle, nur angefügt:** `operator_price_list_versions` (Migration 0066), je Modul eine Pflichtspalte. Jede Fassung nennt alle Module der festen Liste im Code, dazu einen Provisionssatz für beide KI-Kanäle (Hundertstel Prozent) und eine Einrichtungsgebühr. Ein Monatspreis von 0 ist erlaubt, alle Beträge sind netto. Ein neues Modul braucht eine Migration mit einer zuerst leeren Spalte.
- **Stichtag:** Es gilt die Fassung mit dem spätesten „gültig ab“ bis zu diesem Tag, bei gleichem Datum die zuletzt angelegte.
- **„Gültig ab“ nur heute oder später** nach deutscher Zeit; das prüft der Server, nicht die Datenbank. Berichtigt wird mit einer neuen Fassung desselben Datums. Ein vertipptes Datum in der Zukunft bleibt in der Liste stehen und lässt sich nur durch eine weitere Fassung desselben Datums ersetzen.
- **Protokoll:** Fassung und Eintrag `operator.price_list_versioned` entstehen in einer Transaktion.
- **Schaltet nichts frei:** Die Preisliste ist Grundlage für Verträge; `hasEntitlement` bleibt unberührt.
- **Verworfen:** Zweite Tabelle mit einer Zeile je Modul. Sie ließe unvollständige Fassungen zu.

## Nachtrag 2026-12-16 (Schreibrecht des Betreibers je Kunde)

Entschieden von Sirat: Schreibrecht auf Weg (a) am 2026-12-10, Schalter (Wahl A, Punkt 7) und Felder am 2026-12-16. Stufe [STACK]; berührt die Auslegung von Regel 6 (Punkt 8).

Anlass: AP-216, Rechnungsdaten je Kunde. Zum ersten Mal schreibt `fluvo_operator` selbst in eine Tabelle mit `tenant_id`.

**1 · Tabelle und Rechte.** `operator_billing_details` (Arbeitsname), Sorte `per_tenant`, `tenant_id` als Primärschlüssel: höchstens eine Zeile je Kunde. RLS an und erzwungen.

- `fluvo_operator`: lesen über alle Kunden; einfügen nur `tenant_id` und die Datenspalten; ändern nur die Datenspalten und den Stand-Zähler. `tenant_id` und `created_at` sind nie änderbar; `created_at` und der erste Stand kommen aus der Datenbank.
- Niemand darf löschen oder leeren. Die Eigentümerin bekommt keine Schreib-Policy und gibt `UPDATE`, `DELETE`, `TRUNCATE` ab. `fluvo_app` und `PUBLIC` bekommen nichts.

**2 · Wie wird das Schreiben an einen Kunden gebunden?**

| Weg | Bei einem Fehler im Betreiber-Code | Bewertung |
|---|---|---|
| **(a)** Policies für `fluvo_operator`, gebunden an eine eigene Einstellung `app.operator_customer_id` | trifft höchstens die Zeile des gesetzten Kunden; ohne gesetzten Kunden kein Schreiben | **empfohlen**: Restaurant-Tabellen bleiben doppelt zu (kein Recht, kein Kontext) |
| (b) wie (a), gebunden an `app.tenant_id` | wie (a) | eine Einstellung weniger, aber die Policies der Restaurant-Tabellen gelten für `PUBLIC` und hängen meist an `app.tenant_id`: Dort schützte nur noch das fehlende Tabellenrecht. Nicht empfohlen |
| (c) `SECURITY DEFINER`-Funktion mit der Kennung als Argument | ein falsches Argument trifft den falschen Kunden, wie bei (a) | kein Gewinn bei der Bindung an den Kunden; Umbau-Läufer und Test verbieten der Rolle heute jede solche Funktion, die Feldliste stünde doppelt. Nicht empfohlen |
| (d) über die Wartungsrolle | das Programm hielte die Rolle, die sich jedes Recht geben kann | widerspricht „das laufende Programm benutzt diese Rolle nie“. Nicht empfohlen |
| (e) ungebundene Policy (`true`) wie bei `operator_accounts` | ein `UPDATE` ohne `WHERE` überschreibt alle Kunden | Nicht empfohlen |
| (f) `fluvo_app` mit `withTenant` | nur der gesetzte Kunde | die Restaurant-Rolle bekäme Rechte auf Betreiber-Daten, und Betreiber-Code benutzt `withTenant` nie. Nicht empfohlen |
| (g) nur anfügen, jede Änderung eine Fassung; Bindung wie (a) | wie (a), alte Werte bleiben rückholbar | kein `UPDATE` nötig, aber alte Personendaten sammeln sich, bevor Frist und Löschweg geklärt sind (Q112). Nicht empfohlen |

**3 · Empfehlung (a) im Einzelnen**

- **Eine interne Funktion** neben `withOperator`, in `packages/db/src/operator/`: prüft die Kennung mit `z.uuid()`, öffnet eine eigene Transaktion und setzt den Kunden zuerst und nur für sie (`set_config(…, true)`). Nach außen gibt es nur „Rechnungsdaten speichern“. `withOperator` setzt weiter nie `app.tenant_id`.
- **Drei Policies**, alle genau `TO fluvo_operator`: `SELECT USING (true)`; `INSERT WITH CHECK (tenant_id = current_setting('app.operator_customer_id')::uuid)`; `UPDATE` mit demselben Ausdruck in `USING` und `WITH CHECK`. Keine `FOR DELETE`, keine `FOR ALL`.
- **Genau eine Zeile.** Geändert wird nur mit dem erwarteten Stand. Null Zeilen und gleichzeitiges erstes Anlegen (23505 am Primärschlüssel) sind ein Konflikt (409), nie Erfolg.
- **Kunde des Formulars.** Der Speicherauftrag trägt die Kennung des Kunden, für den er geladen wurde. Weicht sie vom Kunden im Pfad ab, wird nichts geschrieben (409). Der Stand-Zähler allein schützt davor nicht: Denselben Stand gibt es bei mehreren Kunden.
- **Kein Setzen daneben.** `withOperator` gibt `tx.execute` heraus. Ein kleiner Test über alle Betreiber-Orte aus `.dependency-cruiser.cjs` verbietet deshalb `set_config`, `SET` als eigene Anweisung, `ALTER ROLE` und `sql.raw` außerhalb der Datei dieser Funktion. Ein Datenbank-Test belegt, dass für `fluvo_operator` keine Einstellung dauerhaft hinterlegt ist (`pg_db_role_setting`).

**4 · Was die Datenbank dann schützt**

- **Ja:** Schreiben ohne gesetzten Kunden; ein vergessenes oder falsches `WHERE`; Einfügen oder Umhängen auf einen anderen Kunden; Löschen; jeder Zugriff auf Restaurant-Tabellen.
- **Nein:** Code, der von Anfang an den falschen Kunden setzt (derselbe Code setzt und schreibt; dagegen hilft nur der Zwei-Kunden-Test). Lesen: Ein Fehler kann die Daten aller Kunden zeigen. Eine übernommene Sitzung: Sie kann nacheinander jeden Kunden ändern. Die Bindung heißt „ein Kunde je Transaktion“; dass der Kunde darin nicht wechselt und das Protokoll denselben nennt, sichert nur der Code.
- **Pflicht daher:** der Zwei-Kunden-Test je Weg (Lesen, Anlegen, Ändern): B bleibt unverändert, das Protokoll nennt A, ein unbekannter Kunde ergibt 404.

**5 · Rechte-Wächter**

- `PER_TENANT_TABLE_RULES` nennt je Schreib-Policy auch die Rolle. **Rolle, Befehl und Ausdruck zählen nur zusammen als Treffer.** Eigentümerin: an `app.tenant_id` gebunden; `fluvo_operator`: nur `INSERT` und `UPDATE`, an `app.operator_customer_id` gebunden.
- `OPERATOR_TABLE_GRANTS` bekommt den Eintrag der Tabelle mit Spaltenlisten; `INSERT` und `UPDATE` nie auf die ganze `per_tenant`-Tabelle, `tenant_id` und `created_at` nie unter den änderbaren Spalten.
- `operator-isolation.db.test.ts`: „`fluvo_operator` liest nur“ gilt je Tabelle; schreiben darf sie nur, wo es gelistet ist. Tabellen- und Spaltenrechte werden genau mit `OPERATOR_TABLE_GRANTS` verglichen, nicht nur auf Überschuss.
- Über **alle** Tabellen gilt: Eine Policy für `fluvo_operator` gibt es nur auf Tabellen aus `OPERATOR_TABLE_GRANTS`. Heute sieht der Wächter nur die Sorte `per_tenant`.
- **Pflicht-Gegenproben**, je ein Befund: ungebundene Betreiber-Schreib-Policy; Betreiber-Schreib-Policy auf einer nicht gelisteten Tabelle; Bindung an `app.tenant_id` statt an die eigene Einstellung; Ausdruck der Eigentümerin, aber Rolle `fluvo_operator` (Fall Verzeichnis), und umgekehrt; `FOR DELETE` oder `FOR ALL`; fehlende erwartete Policy; Änderungsrecht auf `tenant_id`, `created_at` oder die ganze Tabelle; Betreiber-Policy auf einer Restaurant-Tabelle; gebundener Ausdruck mit `OR`; `UPDATE` mit nur einem gebundenen Ausdruck; Betreiber zusammen mit einer anderen Rolle. Die abweichende Policy steht jeweils zusätzlich neben den richtigen, denn mehrere Policies gelten mit ODER.
- **Unverändert:** alles zu `tenant_directory`. Die Tests, dass der Betreiber Restaurant-Tabellen nicht lesen kann, bleiben unverändert grün.

**6 · Fremdschlüssel und Protokoll.** `tenant_id` verweist auf `tenant_directory`, nicht auf `tenants`: So gibt es Rechnungsdaten nur für bekannte Kunden, und sie überleben das Löschen des Restaurants. Verzeichniszeilen werden nie gelöscht, nur ihr Name wird geleert; der Schlüssel blockiert das nicht. PostgreSQL prüft ihn mit den Rechten der Eigentümerin des Verzeichnisses. Sie braucht dafür `SELECT` und ein Änderungsrecht auf mindestens eine Spalte (heute `name`); wer ihr eines nimmt, bricht das Speichern. Die geänderten Feldnamen im Protokoll regelt [ADR 0071](0071-betreiber-zugang.md), Nachtrag 2026-12-16.

**7 · Echte Daten vor Q112 und Q114.** Entschieden: A.

| Wahl | Kostet | Riskiert |
|---|---|---|
| **A · Schalter** (gewählt): Die Wege gibt es in der Produktion erst, wenn eine Einstellung sie einschaltet; Standard aus, wie beim Kundenzugriff (ADR 0075) | eine Einstellung, Tests für an und aus, später ein Handgriff am Server | fast nichts |
| **B · Absprache:** Die Wege sind offen, Sirat trägt nichts Echtes ein | nichts | ein Versehen genügt. Löschen kann die Daten dann keine Rolle ohne neue Migration, und die Sicherung enthält sie schon |

**8 · Einordnung zu Regel 6.** Keine Ausnahme, denn `tenant_id` und RLS bleiben. Aber eine **neue Auslegung**, der Sirat am 2026-12-10 zugestimmt hat; am 2026-12-01 galt sein Ja nur dem Lesen. Neu ist das Schreibrecht, und dass der Kunde aus der Wahl des Betreibers kommt statt aus einer Sitzung. Die Schutzregel „schreibt nie in Daten eines Restaurants“ (Konzept §3) bleibt gewahrt: Rechnungsdaten sind dort Daten des Betreibers. Das Ja gilt nur für diese Tabelle; Vertrag, Monatsblatt und Notizen brauchen je einen eigenen Nachtrag. ADR 0075 bleibt unberührt: Der Zugriff auf den Kundenbetrieb läuft getrennt über `fluvo_app`.

**9 · Felder und Offenes.** Firmenname (einziges Pflichtfeld); Straße mit Hausnummer, PLZ, Ort, Land; Steuernummer und USt-ID getrennt; Ansprechpartner mit E-Mail und Telefon. Nicht entschieden: Löschen, Auskunft und Ändern nach dem Ende eines Restaurants (Q112, Q114). Bis zur Klärung gelten Rechnungsdaten als Personendaten: nie in Logs, Fehlermeldungen, URLs oder Dateinamen.

**10 · Im Bau per Test zu belegen.** 1, 2 und 4 (ohne Rückspielen) sind in einer Wegwerf-Datenbank (PostgreSQL 17, vereinfachte Tabellen) nachgestellt, aber noch kein Test im Repo:

1. Mit gesetztem Kunden A trifft ein `UPDATE` auf B null Zeilen; ein `INSERT` für B scheitert (42501).
2. Ohne gesetzten Kunden scheitert das Schreiben (42704 oder 22P02); nach der Transaktion ist die Einstellung auf der Pool-Verbindung leer.
3. Mit gesetztem Kunden bleiben `tenants` und `orders` für `fluvo_operator` verschlossen, geprüft auch mit gültigem `app.tenant_id`; sonst belegt der Fehler kein fehlendes Recht.
4. Der Fremdschlüssel greift trotz erzwungenem RLS: bekannte Kennung geht, unbekannte scheitert (23503); Name leeren geht weiter; eine Sicherung mit Rechnungsdaten lässt sich zurückspielen.
5. Fehlermeldungen können Werte tragen (22P02; `DrizzleQueryError` nennt alle Parameter). Nichts davon erreicht Log oder Antwort; weitergegeben werden höchstens Fehlercode und Name der Regel.

**11 · Restrisiken**

- Einen falsch gewählten Kunden erkennt die Datenbank nicht.
- Überschriebenes ist weg: Das Protokoll zeigt wer, wann und welche Felder; der alte Wert steht höchstens in einer Sicherung.
- Eine übernommene Sitzung kann alle Rechnungsdaten lesen und ändern. Kommen Bankdaten dazu, ist eine erneute Code-Abfrage zu prüfen.
- Die Wartungsrolle kann sich Rechte zurückgeben; die Sicherung enthält die Daten lesbar.

**12 · Nachzuziehen nach Zustimmung:** Status-Zeile dieses ADR; `security.md` (zweite Ausnahme: Schreiben nur über die gebundene Funktion und nur für gelistete Tabellen); Skill `fluvo-multi-tenant` (Schreib-Policies, `withOperator`, Fremdschlüssel); im Nachtrag 2026-12-10 der Satz „jede schreibende Policy an `app.tenant_id` gebunden“ (gilt dann nur für die Eigentümerin).

**Prüfliste.** 1 bis 5 und 7 eingehalten oder unberührt. 6 siehe Punkt 8. 8: eine Tabelle, eine Einstellung, eine Funktion, drei Policies, ein Schalter; keine neue Rolle.

## Nachtrag 2026-12-22 (Vertrag je Kunde als Fassungen)

Entschieden von Sirat (2026-12-22). Stufe [STACK]; berührt die Auslegung von Regel 6 (Punkt 2), nicht [FEST] Nr. 5: Der Vertrag schaltet nichts frei, `hasEntitlement` bleibt unberührt.

**1 · Tabelle.** `operator_contract_versions`, Sorte `per_tenant`: je Zeile eine ganze Fassung mit „gültig ab“. `tenant_id` verweist auf `tenant_directory`, nicht auf `tenants`; Schlüssel ist Kunde plus laufende Nummer je Kunde. Nur angefügt, nie geändert oder gelöscht.

**2 · Schreibrecht.** Dieselbe Bindung wie im Nachtrag 2026-12-16 (Schreibrecht je Kunde), aber enger: `fluvo_operator` liest über alle Kunden und fügt nur für den Kunden der Transaktion an (`app.operator_customer_id`, über `withOperatorCustomer`). Kein `UPDATE`, `DELETE`, `TRUNCATE` für irgendeine Rolle; `fluvo_app` und `PUBLIC` bekommen nichts. Keine Ausnahme von Regel 6, denn `tenant_id` und RLS bleiben. Das Ja gilt nur für diese Tabelle; Monatsblatt und Notizen brauchen weiter einen eigenen Nachtrag.

**3 · Inhalt einer Fassung.** Alle Beträge netto in ganzen Cent, der Satz in Hundertstel Prozent.

- Status: Einrichtung, aktiv, pausiert, gekündigt. Jeder Wechsel ist eine neue Fassung; „gekündigt“ gilt ab dem ersten Tag ohne Vertrag. Ob Einrichtung und Pause etwas kosten, entscheidet das Abrechnungs-Paket.
- Je Modul der Monatspreis: leer heißt nicht gebucht, 0 heißt gebucht und kostenlos. Basis ist immer gebucht. „Weitere Küchenstation“ gibt es nur mit Küchenmanager und nur mit Anzahl; der Preis gilt je Station.
- Ein Provisionssatz für beide KI-Kanäle und eine Einrichtungsgebühr in jeder Fassung. Dass die Gebühr nur einmal berechnet wird, regelt das Abrechnungs-Paket.
- Mindestbetrag freiwillig, nur mit KI-Telefon oder WhatsApp.
- Vertragsbeginn ist kein Feld, sondern wird zum Stichtag berechnet: der erste Tag mit Status „aktiv“ im laufenden Vertrag, auch wenn er in der Zukunft liegt. „Gekündigt“ beendet einen Vertrag, „pausiert“ nicht; kommt ein Kunde zurück, zählt der neue Beginn (Sirat, 2026-12-22). Ist heute gekündigt, gilt der Beginn des zuletzt beendeten Vertrags.

**4 · Verhältnis zur Preisliste.** Die Werte werden kopiert, nie nachgeschlagen: Eine spätere Preisliste ändert keinen Vertrag.

**5 · Stichtag und Rückdatierung.** Es gilt die Fassung mit dem spätesten „gültig ab“ bis zu diesem Tag, bei gleichem Datum die mit der höchsten Nummer. Anders als bei der Preisliste darf „gültig ab“ in der Vergangenheit liegen, sonst ließe sich ein laufender Vertrag nicht nachtragen. Abgeschlossene Monate schützt später das Monatsblatt, nicht diese Tabelle.

**6 · Gleichzeitigkeit.** Anfügen verlangt die zuletzt gesehene Nummer; auf veraltetem Stand entsteht keine Fassung (409). Anders als bei der Preisliste, weil sonst ein Doppelklick eine Dublette in den Verlauf schriebe, die niemand löschen kann.

**7 · Protokoll.** Fassung und Eintrag `operator.contract_versioned` (mit Kunden-Kennung, ohne Beträge) entstehen in einer Transaktion.

**8 · Schalter.** Die Wege gibt es nur mit einer eigenen Einstellung, Standard aus. In der Produktion bleibt sie aus, bis Q112 und Q114 beantwortet sind: Ein echter Vertrag ließe sich ohne neue Migration nicht löschen und stünde schon in den Sicherungen.

**9 · Verworfen.** Eine Zeile je Kunde zum Überschreiben (der Verlauf ist der Zweck). Eine zweite Tabelle mit einer Zeile je Modul (ließe unvollständige Fassungen zu). Ein Verweis auf die Preislisten-Fassung (die Werte stehen in der Fassung, die Herkunft braucht niemand).

**10 · Restrisiken.** Einen falsch gewählten Kunden erkennt die Datenbank nicht. Eine falsche Fassung bleibt im Verlauf stehen; berichtigt wird mit einer neuen Fassung desselben Datums. Bis die Freischaltung aus dem Vertrag kommt, können Vertrag und Freischaltung auseinanderlaufen.

## Nachtrag 2026-12-26 (Nachweise auch gegen Versehen der Wartungsrolle)

**Status:** angenommen (Sirat, 2026-12-26). Ändert keine [FEST]-Entscheidung; sichert Regel 7 strenger ab. Migration 0076.

**1 · Anlass.** Den Rollen des Betriebs fehlt das Recht, Nachweise zu ändern, zu löschen oder zu leeren. Der Eigentümerrolle, mit der Migrationen und Wartungsbefehle laufen, fehlte es nur bei einem Teil der Betreiber-Tabellen.

**2 · Regel.** Ein Nachweis nimmt von keiner Rolle der Software `UPDATE`, `DELETE` oder `TRUNCATE` an:

- **Trigger je Anweisung** (23001) auf den Nachweisen der Restaurants: `order_events`, `order_revisions`, `order_items`, `order_combo_groups`, `order_collections`, `cash_settlements`, `cash_settlement_confirmations`, `business_day_closings`, `deletion_log`. Das Recht zu entziehen ginge dort nicht, wo Tabellen darauf verweisen: PostgreSQL prüft Verweise mit den Rechten der Eigentümerin, jedes Anfügen in der verweisenden Tabelle scheiterte (42501).
- **Recht auch der Eigentümerin entzogen** (42501), wo nichts darauf verweist: `operator_audit_log`, `operator_price_list_versions`, `operator_contract_versions` (seit 0073). Betreiber-Tabellen bleiben damit frei von Triggern (`operator-isolation.db.test.ts`).

**3 · Vollständigkeit.** Darf eine Rolle des Betriebs in eine Tabelle nur anfügen, gilt sie als Nachweis. `operator-evidence-protection.db.test.ts` leitet diese Tabellen aus den Rechten ab und wird rot, wenn eine auf der Liste fehlt oder ihr Schutz nicht greift. Einen Nachweis mit einer änderbaren Spalte (etwa später den Stand einer Signatur) erkennt diese Ableitung nicht; er braucht eine eigene Regel.

**4 · Anrufe.** Nach dem Ende eines Anrufs stehen Beginn, Ende und Dauer fest (Messvorgabe oben). Nur ein fehlender Beginn und eine fehlende Dauer lassen sich einmal nachtragen. Ganze Anrufzeilen kann die Eigentümerin weiter löschen oder leeren: Ihre Frist ist offen (Q10).

**5 · Grenze.** Ein Schutz vor Versehen, nicht vor Absicht: Wer als Wartungsrolle arbeitet, kann Trigger ausdrücklich abschalten oder sich Rechte zurückgeben. Das Entfernen ganzer Tabellen oder Spalten und das Umschreiben einer Spalte durch einen Typwechsel hält er nicht auf; beides meldet `pnpm check:migrations`. Der Kopf einer Bestellung (`orders`, mit Stand und Summe) ist kein Nachweis in diesem Sinn und bleibt änderbar; geschützt ist sein Stand je Fassung.

**6 · Folge für Fristen.** Kein heutiger Weg braucht eine Ausnahme: Der Löschweg entfernt nur Personendaten (Klasse a) und fügt in Ereignisse und Löschregister an, das Rückspielen füllt eine leere Datenbank. Muss später doch etwas aus einem Nachweis weichen, braucht das eine eigene Migration mit eng benanntem Weg. Ob und wann, entscheidet dieser Nachtrag nicht. Offen sind:

- das Ende der Aufbewahrung (Q10, Q112) und das Löschen eines ganzen Restaurants nach Vertragsende (der Weg ist noch nicht gebaut);
- Kennungen von Beschäftigten in Kassen- und Ereigniszeilen, falls für sie eine kürzere Frist gilt (A5); der Personenbezug lässt sich dann am Nutzerkonto lösen, ohne den Nachweis zu ändern;
- der Zonenbezug (Q46), der auch in jeder Fassung (`order_revisions`) steht;
- die Freitexte des Kassenabschlusses (S3 im [Datenwörterbuch](../konzept/vertraege/datenwoerterbuch.md)). Die Wege dorthin ruhen (ADR 0033); vor ihrer Rückkehr ist zu klären, ob der Freitext in eine löschbare Tabelle gehört.

Ein Betreiber-Konto lässt sich weiter nur sperren, nicht löschen: Das Protokoll verweist darauf, und PostgreSQL prüft das mit dem jetzt entzogenen Recht.

**7 · Verworfen.** Das Recht überall entziehen (siehe 2). Ein Trigger je Zeile: Er übersähe `TRUNCATE`. Eine Ausnahme über eine Sitzungs-Einstellung: Sie stünde jeder Rolle offen.

## Nachtrag 2026-12-26 (Kündigung bleibt Kündigung, Preisliste mit gesehenem Stand)

**Status:** angenommen (Sirat, 2026-12-26). Gebaut in [AP-294](../arbeitspakete/AP-294-betreiber-wahrheit.md). Stufe [STACK]; Tabellen, Rechte und die Regel „nur anfügen“ ändern sich nicht, keine Migration.

1. **Eine Kündigung nimmt spätere Fassungen mit.** Bisher wurde ein gekündigter Vertrag von selbst wieder aktiv, wenn für später noch eine Fassung geplant war. Der Server lehnt eine Kündigung jetzt ab (409 `later_versions`), solange nach ihrem Tag eine nicht gekündigte Fassung gilt. Mit der ausdrücklichen Angabe `cancel_later` legt er in derselben Transaktion zu jedem solchen Tag eine gekündigte Fassung an, jede mit eigenem Eintrag im Betreiber-Protokoll. Überschrieben oder gelöscht wird nichts; der alte Plan bleibt im Verlauf als „ersetzt“ stehen. Der Betreiber-Bereich fragt vor dem Absenden und nennt die betroffenen Tage.
2. **Zurückkommen bleibt möglich.** Eine neue Fassung nach der Kündigung geht wie bisher. Verworfen: jede Fassung nach einer Kündigung sperren (ein Kunde darf zurückkommen), die spätere Fassung nur im Lesen übergehen (der Verlauf sagte dann etwas anderes, als gilt). **Restrisiko:** Wer eine alte Kündigung berichtigt, nach der der Kunde schon zurückkam, kündigt den heutigen Vertrag mit und legt ihn danach neu an; die Frage nennt den Tag.
3. **Die Preisliste verlangt den gesehenen Stand.** Ersetzt im Nachtrag 2026-12-22 Punkt 6 den Vergleich „Anders als bei der Preisliste“: Auch dort nennt das Anlegen jetzt die zuletzt gesehene Fassung; ist inzwischen eine neuere da, entsteht keine (409 `version_conflict`). Sonst nahm ein zweites Fenster die Änderung des ersten ohne Meldung zurück. Eine Sperre in der Transaktion reiht gleichzeitige Anfragen auf.
4. **App und Server verschieden alt.** Eine alte App an einem neuen Server und umgekehrt bekommt beim Anlegen eine Ablehnung, es entsteht nichts Falsches; ein Neuladen hilft.
