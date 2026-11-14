# 0057 · Speisekarte importieren (AP-119)

- **Status:** angenommen
- **Stufe:** [STACK] — neuer Betreiber-Eingang für Kartendaten, zieht einen Teil von Bauschritt 7 und FA-20 vor. Respektiert [FEST] Regel 1 (kein neues Deployment), Regel 5 (Prüfung und Umrechnung sind deterministischer Code), Regel 6 (`withTenant` als `fluvo_app`), Regel 7 (Ereignisse nur anfügen) und Regel 9 (eine Speisekarte). Kein neues bewegliches Teil, keine neue Abhängigkeit, keine Migration für Kartendaten.
- **Datum:** 2026-11-11
- **Entschieden von:** Sirat am 2026-11-11 (Plan von `planner` und `architect`, Epic AP-118)

## Anlass

Jedes neue Restaurant braucht eine vollständige Karte: Kategorien, Größen, Gerichte, Preise, Allergene, Extras, Wahlgruppen. Von Hand im Inhaber-Bereich sind das je Kunde Stunden mit Tippfehlern. Der Betreiber soll die Karte aus einer geprüften Tabelle in ein leeres Restaurant schreiben.

## Entscheidung

1. **Ein Restaurant je Lauf, nur lokal, nur über den Kern.** Der Import läuft unter `withTenant` als `fluvo_app` und ruft ausschließlich die bestehenden Kern-Befehle der Kartenpflege auf, alle in **einer** Transaktion (die Befehle nehmen `tx` entgegen). Jedes erwartbare `ok: false` rollt alles zurück. Kein Wartungseingang, kein Migrator, keine neue Berechtigung, kein eigenes SQL für Kartendaten.
2. **Nur in eine leere Karte.** Unter `menus … for update` wird geprüft, dass es keine Kategorie und kein Gericht gibt, auch keine entfernten. Sonst Ablehnung. Ein zweiter Import in eine gefüllte Karte ist damit ausgeschlossen.
3. **Probelauf ist der Standard.** Er prüft zuerst ohne Datenbank und meldet alle Fehler auf einmal als `{Blatt, Zeile, Spalte, Grund}` mit Gründen aus einer festen Liste, ohne Zelleninhalt. Danach läuft derselbe Schreibweg wie beim echten Import und wird am Ende immer zurückgerollt.
4. **Akteur `system`, Rolle `owner`.** Die Einzelereignisse entstehen wie bei der Pflege von Hand, mit dem Akteur `system` (im Inhaber-Protokoll „fluvo“). Die Rechte-Rolle `owner` steht fest im Import und kommt nicht aus der Eingabe. Dazu kommt ein Sammel-Ereignis `menu.imported` (Akteur `system`, ohne `order_id`, Nutzlast nur Anzahlen, keine Inhalte), das im Inhaber-Protokoll erscheint.
5. **Allergene und Steuersatz (Q17).** Beim Anlegen setzt der Kern beides schon heute ohne Warnung. Der Import macht es genauso. Eine Bestätigung durch den Inhaber im Inhaber-Bereich kommt als eigenes Paket, spätestens bevor die KI Allergene beauskunftet. Wer bei importierten Werten als Urheber gilt (Betreiber statt Inhaber), ist eine Frage an den Anwalt (Q17). Bis dahin bestätigt der Kunde die Werte schriftlich außerhalb von fluvo (AP-123).
6. **Neutrales Importformat als Naht.** Die Dateien werden mit Zod in einen Plan übersetzt. Den Plan kann Bauschritt 7 später aus Foto oder PDF füllen. Die Tabelle ist eine Einmal-Quelle, danach gilt die Datenbank (Regel 9).
7. **Vier CSV-Dateien:** `kategorien.csv`, `gerichte.csv`, `extras.csv`, `pflichtauswahl.csv`, in UTF-8 mit oder ohne BOM. Ein eigener Leser kommt ohne neue Abhängigkeit aus. Beträge werden über den Text in Cent umgerechnet, nie über Kommazahlen.
8. **Die Beschreibung der Gerichte wird nicht importiert.** Der Kern hat dafür keinen Schreibweg. Das kommt als eigenes Paket.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Kern-Befehle in einer Transaktion (gewählt)** | dieselben Regeln und Ereignisse wie im Inhaber-Bereich; alles oder nichts | viele Einzelereignisse und SAVEPOINTs |
| Eigenes SQL oder Migrator mit Eigentümer-Rolle | schnell | umgeht RLS und Kern-Regeln; zweiter Schreibweg (Regel 6, 9) |
| `.xlsx` direkt im Produkt | Kunde und Betreiber arbeiten in Excel | neue Abhängigkeit, Zip/XML-Angriffsfläche, Gleitkomma bei Preisen; Umwandlung bleibt außerhalb (AP-122) |
| Import in eine gefüllte Karte (Abgleich) | Nachpflege per Tabelle | Tabelle würde zweite Wahrheit (Regel 9); Abgleich mit entfernten Einträgen ist Raten |

## Folgen

- Ein Import schreibt viele Einzelereignisse und SAVEPOINTs in eine Transaktion. Das geschieht einmalig und lokal und ist unkritisch.
- Gleichzeitige Pflege im Inhaber-Bereich wartet an der Kartensperre, bis der Import fertig ist.
- Die deutschen Allergen-Namen ziehen aus `apps/web-staff` nach `packages/schemas`, damit es nur eine Liste gibt.
- Änderungen nach dem Import laufen nur noch über den Inhaber-Bereich.
- **Nachzuziehen (nicht hier):** FA-12, FA-20, Ereignis-Katalog (`menu.imported`), Q17 in `open-questions.md`.

## Prüfliste gegen die zehn Regeln

| Regel | Ergebnis |
|---|---|
| 1 Monolith | Funktion im Kern, Aufruf lokal (AP-120); kein neuer Dienst |
| 2 Modulgrenze | nur `core`, `schemas`, `db` |
| 3 Ein Eingang | nicht berührt, es entstehen keine Bestellungen |
| 4 Zustandsmaschine | nicht berührt |
| 5 Gehirn vs. Hände | Prüfung, Cent, Steuersatz und Allergene sind deterministischer Code; kein LLM im Import |
| 6 Mandantentrennung | `withTenant` als `fluvo_app`, genau ein Tenant je Lauf, Zwei-Tenant-Test |
| 7 Event-Log | nur anfügen; ein Rollback hinterlässt nichts |
| 8 Keine Personendaten | Meldungen und Logs ohne Zelleninhalt; `menu.imported` nur mit Anzahlen |
| 9 Eine Speisekarte | Tabelle ist Einmal-Quelle, nur in eine leere Karte |
| 10 Adapter | kein externer Anbieter |

## Wann neu bewerten

- Wenn Bauschritt 7 Karten aus Foto oder PDF liest: Dann füllt er denselben Plan.
- Wenn ein Restaurant eine bestehende Karte per Tabelle ergänzen will: Dann braucht es einen eigenen Abgleich mit ADR.
- Wenn Q17 beantwortet ist: Dann den Akteur und die Bestätigung durch den Inhaber prüfen.

## Nachtrag 2026-11-14 · Einrichten mit `pnpm onboard`: Probelauf, Adresse und Telefon, Einladung (AP-120)

- **Status des Nachtrags:** angenommen — Sirat 2026-11-14
- **Stufe:** [STACK] — präzisiert Punkt 3 und weitet Punkt 4 auf Adresse und Telefon aus. Respektiert [FEST] Regel 6, 7 und 9. Kein neues bewegliches Teil, keine Migration.

1. **Probelauf in zwei Stufen, beim Einrichten nur die erste.** Punkt 3 beschreibt zwei Stufen: Prüfung ohne Datenbank, danach derselbe Schreibweg mit Rückrollen. `pnpm onboard` ohne `--apply` macht nur die erste. Beim Einrichten gibt es das Restaurant noch nicht, und Anlegen (Wartungsverbindung) und Import (Laufzeitrolle) teilen keine Transaktion, die sich gemeinsam zurückrollen ließe. Ohne `--apply` und ohne `--invite` verbindet sich der Befehl deshalb mit keiner Datenbank.
2. **Was erst der Kern ablehnt, zeigt sich mit `--apply`.** Der Import rollt dann vollständig zurück, das Restaurant bleibt mit leerer Karte bestehen. Weiter geht es über `--tenant <id>`: Der Befehl importiert in genau dieses Restaurant, nachdem `restaurant.csv` zu ihm passt, und legt kein zweites an.
3. **Die zweite Stufe bleibt im Kern.** `importMenu` mit `apply: false` gibt es weiter; ein Werkzeug, das in ein bestehendes Restaurant importiert, kann sie nutzen.
4. **Adresse und Telefon im selben Schreibweg.** `restaurant.csv` darf Adresse und Telefon des Restaurants nennen. Der Befehl setzt sie in derselben Transaktion wie die Karte über den Kern-Befehl `setTenantContact`, mit Akteur `system` und fester Rolle `owner` wie beim Import (Punkt 4 der Entscheidung). Er setzt nur genannte Felder und leert keines. Sonst setzt nur der Inhaber diese Angaben.
5. **Einladung für sich.** `pnpm onboard --tenant <id> --invite` ohne `--apply` stellt nur die Inhaber-Einladung aus, wenn `restaurant.csv` zum Restaurant passt und seine Karte gefüllt ist. So kann erst abgenommen und dann übergeben werden.
