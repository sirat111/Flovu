# 0019 · Anpassbar je Restaurant — fachliche Unterschiede als Tenant-Einstellung, nicht als Pilot-Konstante

- **Status:** entschieden (Sirat, im Gespräch — Kreuzverhör K5, Runde 57) — **Leitlinie/Architektur-Prinzip**; ergänzt ADR [0014](0014-vorgehen-durchstich-spur.md) (Durchstich-Spur, „Pilot ist erster Fall, nicht die Vorlage"), [0016](0016-drei-datenklassen.md) (Datenklasse (c) betrieblich) und [0018](0018-agiles-arbeiten-kanban-review.md) (kleine Scheiben). Hebt **keinen** [FEST]-Punkt auf und ändert keine der zehn Regeln.
- **Datum:** 2026-10-06
- **Stufe:** [ENTSCHIEDEN Sirat] (Architektur-/Produkt-Leitlinie, K5 / Durchstich-Spur) — **nicht [FEST]**, das bleibt dem Briefing vorbehalten. Operiert **innerhalb** der [FEST]-Grenzen, nicht über sie hinaus.
- **Entschieden von:** Sirat

## Anlass

Im Kreuzverhör zu K5 (Runde 57) ging es um die **Tagesgrenze des Geschäftstags**: Der Pilot hat feste Öffnungszeiten, bei denen ein fester Schnitt (z. B. mitten in der Nacht) passt. Andere Restaurants haben länger offen — ein fest verdrahteter Schnitt läge dann mitten im Betrieb und würde einen Geschäftstag zerschneiden. Daran wurde die allgemeinere Frage sichtbar: **Was im Piloten als Konstante bequem ist, wird bei Restaurant Nummer zwei zur Fessel.** Sirat hat dazu grundsätzlich entschieden (sinngemäß): „Ich will eine anpassbare SaaS-Plattform bilden, die sich leicht für jedes Restaurant anpasst." Diese ADR hält die **Leitlinie** fest, damit sie bei jedem neuen Konzeptstück und jeder Scheibe greift — nicht nur bei der Tagesgrenze.

## Entscheidung

Was sich von Restaurant zu Restaurant **fachlich unterscheidet**, wird eine **Einstellung je Restaurant (Tenant) mit sinnvollem Standardwert** — nicht auf den Piloten fest verdrahtet. **Der Pilot ist der erste Anwendungsfall, nicht die Vorlage für Konstanten** (konsistent mit ADR 0014).

Bereits so entschieden (Runde 57):

1. **Tagesgrenze des Geschäftstags** — Einstellung `tenants.business_day_cutoff`, **Standard 04:00**, mit der Regel, dass der Schnitt **nicht innerhalb eines Öffnungsfensters** liegen darf (sonst zerschnitte er einen laufenden Betrieb). Trägt die Berechnung des `business_date` je Bestellung (siehe technische Lesart).
2. **Eigene Storno-/Abschlussgründe** zusätzlich zu einer **festen Grundliste**: Ein Restaurant darf eigene Gründe ergänzen; die **Grundgründe sind ausblendbar, aber nicht löschbar**, damit die Auswertung über eine stabile Grundliste **restaurant-übergreifend vergleichbar** bleibt.
3. **Name bei Mitnehmen** als Einstellung (ob die Annahme/KI bei Takeaway einen Namen erfragt), **Standard aus**.

**Grenzen der Anpassbarkeit (Teil der Entscheidung, nicht Beiwerk):** Die **zehn Regeln** aus `CLAUDE.md` und alle **[FEST]-Punkte** aus `docs/briefing.md` §2 sind **nicht** je Restaurant einstellbar. Eine Einstellung ändert **Werte und Auswahllisten**, nie **Regeln und Abläufe des Kerns**. Nicht einstellbar sind insbesondere: Zustandsmaschine nur vorwärts (Storno als eigener protokollierter Pfad), ein Eingang `createOrder` (der Kern kennt keine Kanäle), doppelte Mandantentrennung (`tenant_id` + RLS), das unveränderliche Event-Log, keine Personendaten in Logs/Fehlern/URLs, Preise/Summen/Liefergebiet/Status/Abrechnung als deterministischer Code (Gehirn vs. Hände), eine Speisekarte als einzige Wahrheit, Anbieter hinter Adaptern. **Keine Einstellung darf Compliance abschwächen** (DSGVO, GoBD, KassenSichV/TSE, AI-Act-Offenlegung „die KI stellt sich als KI vor", [FEST 13/14]).

## Technische Lesart (Vorgabe, kein Code)

- **Typisiert und validiert:** Einstellungen haben ein **Zod-Schema in `packages/schemas`** (Typ per `z.infer`, eine Definition je Datenform), einen **Standardwert** und werden **an der Systemgrenze** geprüft. Sie sind **Datenklasse (c)** — betriebliche Stammdaten ohne Personenbezug und ohne Buchungscharakter (ADR [0016](0016-drei-datenklassen.md)); Heimat ist `tenants` bzw. zugehörige Stammdaten-Tabellen.
- **Änderung protokolliert:** Eine Änderung läuft **als Ereignis im Protokoll** (wer, wann, alt/neu) — kein stilles Überschreiben.
- **Einfrieren statt Rückwirkung:** Jede Bestellung **friert die zum Zeitpunkt relevanten Werte ein**, wo eine spätere Änderung sonst rückwirken würde — insbesondere `business_date` (aus `business_day_cutoff` + `tenants.timezone` zum Bestellzeitpunkt), analog zu den bereits eingefrorenen Preisen/Steuersätzen in `order_items` (ADR 0016, K5).
- **Keine Tenant-Weiche im Code:** **Keine Verzweigung nach Tenant-ID oder „Pilot".** Unterschiede leben in Daten (Einstellungswerten, Auswahllisten), nicht in `if`-Zweigen. Das hält [FEST 3] (ein Eingang) und [FEST 8] (Gehirn vs. Hände) sauber.
- **Einstellungen ≠ Entitlements:** Abgrenzen von [FEST 5] (Entitlements: Module, KI-Paket, Minuten, Modus — der **kommerzielle** Umfang, „Upsell = Flag umlegen"). **Einstellungen** sind der **fachliche Betriebszuschnitt eines gebuchten Moduls** (z. B. Tagesgrenze, Gründe-Liste, Name bei Mitnehmen). Entitlements entscheiden *ob* ein Modul läuft; Einstellungen entscheiden *wie* es für dieses Restaurant läuft. Beide sind Tenant-Konfiguration, aber unterschiedlicher Natur und nicht zu vermischen (Briefing §2 Punkt 5, §4/§5).

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Pilot-Konstanten im Code** (fester Nacht-Schnitt, feste Gründe, Name immer/nie) | am schnellsten für den ersten Piloten; weniger Felder | zerschneidet bei längeren Öffnungszeiten den Geschäftstag; Restaurant Nr. 2 erzwingt Code-Umbau oder eine Tenant-Weiche — Widerspruch zu ADR 0014 („Pilot ist erster Fall, nicht Vorlage") und zum SaaS-Ziel |
| **Alles je Restaurant einstellbar** (auch Abläufe/Regeln) | maximale Flexibilität | bricht die zehn Regeln und [FEST]-Punkte, vervielfacht Pfade und Testlast, gefährdet Compliance und Vergleichbarkeit; untragbar für einen Solo-Gründer (zu viele bewegliche Teile) |
| **Werte/Listen je Restaurant, Regeln/Abläufe fest (gewählt)** | leicht anpassbar je Restaurant **ohne** neue Pfade; Standardwerte halten das Onboarding schlank; Kern und Compliance bleiben unangetastet; auswertbar über stabile Grundlisten | jede neue fachliche Größe braucht die Disziplin, zuerst zu fragen „ist das je Restaurant verschieden?" und ein Schema + Standard + Einfrier-Regel zu entwerfen |

## Folgen

- **Neue Leit-Frage im Arbeitszyklus:** Bei **jedem neuen Konzeptstück und jeder Scheibe** fragt Jarvis „**Ist dieser Wert je Restaurant verschieden?**" Wenn ja: Einstellung (c) mit Standardwert, Zod-Schema, Protokoll-Ereignis und — wo nötig — Einfrieren an der Bestellung. Wenn nein, und es ist eine Regel/ein Ablauf: bleibt fest (keine Einstellung).
- **K5/Datenmodell nachziehen (`doc-updater`):** `tenants.business_day_cutoff` (Default 04:00, Invariante „nicht in einem Öffnungsfenster") in `docs/konzept/modelle/er-durchstich.md` und ins Datenwörterbuch (Klasse c) aufnehmen; die Storno-/Abschlussgründe als **Grundliste (nicht löschbar, ausblendbar) + eigene Gründe je Tenant** modellieren (Auswertung über die Grundliste); „Name bei Mitnehmen" als Tenant-Einstellung (Default aus). `business_date` als eingefrorenes Feld an `orders` vorsehen (Bezug zu Tagesabschluss FA-16, Tresen FA-15).
- **Onboarding (FA-20) nachziehen:** Einrichtung muss Einstellungen **mit Standardwert** anbieten, sodass ein Restaurant startklar werden kann, **ohne alles ausfüllen zu müssen** — der Betreiber übersteuert nur, was abweicht. Die Onboarding-Liste (FA-20 Schritt 5/6 und Nachtrag Runde 51) um Tagesgrenze und Gründe-Pflege ergänzen; Selbstpflege durch den Inhaber danach (FA-18/FA-12-Logik).
- **`open-questions.md` nachziehen:** die Tagesgrenze als „entschieden (ADR 0019)" vermerken; prüfen, ob weitere bisher als Pilot-Konstante geführte Werte (z. B. `large_order_threshold`, `pickup_time_minutes`, `payment_options`) bereits als Tenant-Einstellung sauber geführt sind — sie sind es im K5-Modell, diese ADR bestätigt die Linie.
- **Keine Briefing-Abweichung:** Diese Leitlinie steht im Einklang mit Briefing §2 Punkt 4/5 (Multi-Tenant, Entitlements als Tenant-Konfiguration) und §5. Sie **erweitert** den Begriff der Tenant-Konfiguration nicht über [FEST] hinaus, sondern grenzt fachliche Einstellungen sauber von Entitlements ab.
- **Solo-Gründer-Last bleibt beherrschbar:** Keine neuen beweglichen Teile im Betrieb (keine Microservices, kein neuer Dienst) — nur Daten und Schemas. Mehr Flexibilität entsteht aus Konfiguration, nicht aus mehr Code-Pfaden.

## Geprüft auf Kollision mit [FEST]

**Keine Kollision gefunden.** Die Leitlinie ändert ausdrücklich nur **Werte und Auswahllisten**, nie Regeln oder Abläufe, und zieht die Grenze explizit an den zehn Regeln, den [FEST]-Punkten §2 und der Compliance. Zwei Punkte sind bewusst scharf gezogen, damit keine stille Auflösung passiert:

- **[FEST 3] ein Eingang / Kern kennt keine Kanäle** und **[FEST 8] Gehirn vs. Hände:** eingehalten, solange Einstellungen **nie** als Code-Verzweigung nach Tenant/Pilot umgesetzt werden, sondern als Daten, die der deterministische Kern liest (oben als Vorgabe festgehalten).
- **[FEST 5] Entitlements:** keine Vermischung — Einstellungen (fachlicher Zuschnitt) sind von Entitlements (kommerzieller Modul-/Paket-Umfang) getrennt (oben abgegrenzt).

## Wann neu bewerten

- Wenn eine gewünschte Anpassung sich **nicht** als Wert/Liste, sondern nur als geänderter **Ablauf/Regel** abbilden ließe — dann ist es **kein** Einstellungsfall, sondern berührt [FEST]: `architect` + Sirat, nicht still als Einstellung bauen.
- Wenn die Zahl der Einstellungen das Onboarding trotz Standardwerten spürbar beschwert (dann Gruppierung/Profile erwägen).
- Wenn eine Einstellung Compliance berühren könnte (dann Anwalt/Steuerberaterin über Sirat, bevor sie einstellbar wird).
