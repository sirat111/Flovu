# 0038 · Suchen mit Personendaten nur über den POST-Body, Antwort möglichst nur IDs (AP-072)

- **Status:** vorgeschlagen (wartet auf Sirats Ja)
- **Datum:** 2026-10-23
- **Stufe:** [STACK] — konkretisiert [FEST] Regel 8 („keine Personendaten in Logs, Fehlermeldungen oder URLs") und Regel 6 (`withTenant`) für Lesewege, deren **Eingabe** ein Personendatum ist. Baut auf ADR [0025](0025-http-grenze-sitzung-geraet-pin.md) (HTTP-Grenze), [0035](0035-betriebsschale-auslieferung-https-csp-logger.md) (Logger ohne Personendaten) und [0036](0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md) (Drossel) auf. **Keine [FEST]-Entscheidung wird neu verhandelt.** Entscheidung liegt bei Sirat.
- **Entschieden von:** — (Entwurf `architect` im Plan von AP-072, 2026-10-22; Frage F10 an Sirat). Der Bau von AP-072 folgt dem Entwurf bereits, weil nur so Regel 8 eingehalten wird; Sirats Ja steht aus.

## Anlass

AP-072 baut die Seite „Heute“ mit einer Suche nach dem Ende der Rufnummer („Wo bleibt meine Bestellung?“). Damit gibt es zum ersten Mal einen **Leseweg, dessen Eingabe ein Personendatum ist**. Ein naheliegender `GET /api/orders?phone=…` würde die Rufnummer in die URL legen — sie landet dann in Proxy- und Server-Logs, im Browser-Verlauf und im Referrer (Verstoß gegen Regel 8; Skill `fluvo-compliance`: „Suche per Rufnummer läuft als POST“). Weitere Suchen mit Personendaten (Name, Adresse, später gemerkte Kunden FA-02, Auskunft/Löschung im Modul `privacy`) werden folgen; die Regel soll einmal stehen statt je Route neu verhandelt zu werden.

## Entscheidung

1. **Eingabe nur im JSON-Body eines `POST /api/<ressource>/search`.** Ein Suchbegriff mit Personenbezug (Rufnummer, Name, Adresse) steht nie in Pfad oder Query. Die Route liest keinen Query-Parameter; fehlt das Body-Feld, ist es 400. Auch die Oberfläche legt den Begriff nicht in Adresse, `history.state`, dauerhaften Speicher, Konsole oder Toast.
2. **Body Zod-strict, eng begrenzt.** Das Body-Schema liegt in `packages/schemas` (heute `PhoneSuffixSearchBodySchema`: nur Ziffern, 3–15 Stellen, `.strict()`). So kann der Begriff keine Muster-Zeichen (`%`, `_`) enthalten; verglichen wird mit Parametern, nie über zusammengesetzte SQL-Strings.
3. **Keine Werte in Fehlerantworten und Logs.** 400er nennen nur Feldpfad und Code, nie den Wert. Geloggt werden Methode, Routen-Muster, Status — weder Body noch Begriff noch Trefferzahl. Ein Test (`logger-no-pii`) belegt das je Such-Route.
4. **Antwort möglichst nur IDs.** Die Suche liefert die IDs der Treffer (heute `{ order_ids, truncated }`), keine Listenzeilen und nie das gesuchte Personendatum selbst. Die Oberfläche schneidet die IDs mit der Liste, die sie ohnehin hat. `truncated` sagt, dass nur ein gekürzter Bestand durchsucht wurde — die Oberfläche meldet „nichts gefunden“ dann nicht als sicher.
5. **Immer in `withTenant` mit fachlicher Vorauswahl.** Gesucht wird nur innerhalb einer fachlich begrenzten Menge desselben Tenants (heute: die Tagesseite des Geschäftstags, genau die Seite, die die Liste zeigt). Eine **Suche über alle Zeiträume** (etwa „alle Bestellungen dieser Rufnummer“) braucht einen **eigenen ADR** — sie berührt Datensparsamkeit, Auskunftsrechte (Q10, Q45) und die fehlende E.164-Normalisierung (Q70).
6. **Gedrosselt.** Jede Such-Route mit Personendaten hat eine Drossel je Gerät und je Tenant (ADR 0036, Nachtrag 2026-10-23), damit sich der Bestand nicht Ziffer für Ziffer abfragen lässt.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **POST-Body, Antwort nur IDs, Vorauswahl Geschäftstag (gewählt)** | Begriff erreicht keine URL und kein Log; Rufnummer verlässt den Kern nie, nicht einmal als Treffer-Zeile; kleine Server-Fläche; Nummer/Name/Straße funktionieren in der App auch ohne Verbindung | zwei Wege (lokal + Server); die App muss IDs mit ihrer Liste schneiden |
| `GET …?phone=` | einfach, cachebar | Rufnummer in URL, Logs, Verlauf, Referrer — Verstoß gegen Regel 8 |
| Ein `POST /orders/search { query }` über alle Felder, Antwort = Listenzeilen (Vorschlag `planner`) | eine Suche für alles | jede Antwort trägt Personendaten; Suche nach Name/Straße ohne Verbindung unmöglich; größere Fläche |
| Suche ohne Vorauswahl (alle Zeiträume) | findet auch alte Bestellungen | Datensparsamkeit, Betroffenenrechte und Normalisierung ungeklärt — eigener ADR nötig |

## Prüfung gegen die zehn Regeln

| Regel | Betroffen durch | Ergebnis |
|---|---|---|
| 5 Gehirn vs. Hände | Treffer rechnet SQL deterministisch; kein LLM | eingehalten |
| 6 Mandantentrennung | Punkt 5 (`withTenant`, Joins zusätzlich an `tenant_id`), Zwei-Tenant-Test mit gleicher Rufnummern-Endung beim fremden Tenant | eingehalten |
| 8 Keine Personendaten in Logs/URLs | Punkte 1–4 | eingehalten — Kernauflage |
| 1 Modularer Monolith | Drossel prozesslokal, kein Redis | eingehalten |

## Folgen

- **Gebaut (AP-072):** `POST /api/orders/search` (`apps/api/src/routes/orders.ts`), Kern `packages/core/src/phone-suffix-search.ts`, Schemas `PhoneSuffixSearchBodySchema` (`http/route-bodies.ts`) und `PhoneSuffixSearchResponseSchema` (`http/day-reads.ts`), Drossel `throttlePreHandler` (`apps/api/src/throttle.ts`). Die App (`apps/web-staff/src/today/use-day-search.ts`) sendet nur den Ziffern-Suffix, entprellt, und wiederholt nach `Retry-After`.
- **Compliance-Hinweis:** Auch ein Begriff, der eigentlich eine **Bestellnummer aus Ziffern** ist (ab drei Ziffern), geht als Rufnummern-Suffix an den Server, weil die App nicht unterscheiden kann, was gemeint ist. Das ist gewollt (die lokale Suche nach der Nummer läuft parallel) und nach Punkt 1–4 unkritisch, bedeutet aber: jede Ziffernfolge im Suchfeld wird behandelt wie eine Rufnummer.
- **Normalisierung:** Die Rufnummer ist Freitext (Q70); verglichen werden nur Ziffern. Lange Eingaben im Inlandsformat verlieren in der App die führende „0“/„00“, damit „030 …“ die gespeicherte „+49 30 …“ findet. Echte E.164-Normalisierung bleibt Q70.
- **Schwerer wird:** Jede künftige Suche mit Personendaten braucht Body-Schema, Drossel, `logger-no-pii`-Fall und Zwei-Tenant-Test — das ist gewollt.
- **Rollen:** Heute dürfen beide Rollen (Annahme, Inhaber) suchen; sobald Rollen ohne Rufnummern-Recht entstehen (Küche, Fahrer), wird die Suche rollengebunden (Q52-Ergänzung 2026-10-22).

## Wann neu bewerten

- Wenn eine Suche über alle Zeiträume oder über gemerkte Kunden (FA-02) gebraucht wird — dann eigener ADR (Punkt 5).
- Wenn Q70 entschieden ist (E.164): Vergleich über die normalisierte Nummer statt über Ziffern.
- Vor Mehr-Instanz-Betrieb oder dem ersten Internet-Deployment: Drossel geteilt statt prozesslokal (ADR 0036).
