# FA-18: Öffnungszeiten, Ruhetage und Urlaub pflegen

- **Status:** **abgenommen (2026-10-06, Sirat)** — mit **einem Vorbehalt**, der den Bau nicht blockiert: das **Durchklingeln außerhalb der Öffnungszeit** (**Q15**, technisch über AP-001).
- **Stand:** 2026-10-06

| | |
|---|---|
| **Ziel** | Der Inhaber (und die Annahme mit Betriebsrechten) trägt selbst — auf Tablet oder Handy — die wöchentlichen Öffnungszeiten (auch mehrere Zeitfenster je Tag), Ruhetage, Urlaubszeiträume und abweichende Einzeltage/Feiertage ein und passt sie an, damit die KI (FA-01) und die Annahme (FA-05) nur dann eine Bestellung oder Vorbestellung annehmen, wenn zur Wunschzeit Betrieb ist. Ein eigener Bestellschluss entfällt (Bestellschluss = Ladenschluss). |
| **Akteur** | Inhaber, Annahme |
| **Auslöser** | Der Inhaber oder die Annahme öffnet die Öffnungszeiten-Einstellungen (z. B. um einen Urlaub oder einen einmaligen Ruhetag einzutragen). |
| **Vorbedingungen** | Das Restaurant ist angelegt und hat beim Onboarding (FA-20) einen ersten Satz Öffnungszeiten erhalten. Der Bearbeiter ist angemeldet (Tablet/Handy). |
| **Nachbedingungen** | Das Restaurant hat gepflegte Öffnungszeiten inkl. eingetragener Ruhetage und Urlaubszeiträume. KI (FA-01) und Annahme (FA-05) prüfen jede Wunschzeit (sofort oder Vorbestellung) gegen diese Zeiten und nehmen außerhalb des Betriebs nicht an. Eine Änderung ist gespeichert; berührt sie bereits angenommene Vorbestellungen, sind diese benannt (Ausnahme 4a). |

## Ist-Ablauf heute

> Wie Öffnungszeiten, Ruhetage und Urlaub beim Piloten heute gepflegt und dem Telefondienst bekannt gemacht werden, wurde im Gespräch **nicht besprochen**. Nicht erfinden — siehe Offene Fragen. Neu gegenüber heute ist, dass die KI Vorbestellungen **beliebig weit im Voraus** annimmt, einzige Bedingung: Das Restaurant hat zur Wunschzeit Betrieb. Damit werden gepflegte Öffnungszeiten, Ruhetage und Urlaub zur Voraussetzung, sonst sagt die KI falsch zu.

## Normalablauf

1. Der Inhaber/die Annahme öffnet die Öffnungszeiten des Restaurants (Tablet/Handy).
2. Der Bearbeiter trägt je Wochentag die Öffnungszeiten ein (offen/geschlossen, Von–Bis) oder ändert sie — die **feste Wochenregel** ändert **nur der Inhaber**. Ein Tag kann **mehrere Zeitfenster** haben (z. B. Mittagspause: „Mo–Fr 11:00–14:00 und 17:00–22:00"). Ein Fenster darf **über Mitternacht** gehen (z. B. Fr 17:00–02:00; `end_time < start_time`) — es gehört zum **Beginntag**, auf den auch Ruhetag/Urlaub/Feiertag wirken. Zwischen den Fenstern (in der Pause) gilt **„außerhalb der Öffnungszeit"** — das Telefon klingelt durch wie heute, die KI geht nicht ran (vorbehaltlich AP-001/Q15; siehe FA-13).
3. Der Bearbeiter kennzeichnet feste Ruhetage (z. B. „montags geschlossen") — Teil der **festen Wochenregel**, die **nur der Inhaber** ändert. Datierte Ausnahmen (einzelner Tag, Feiertag, Urlaub) darf **auch die Annahme** eintragen (Ausnahme 2a/Schritt 4).
4. Der Bearbeiter trägt einen Urlaubszeitraum ein (Von–Bis, ganze Tage geschlossen).
5. **Bestellschluss = Ladenschluss** (kein eigenes Feld): Bestellungen werden für die Zeiten angenommen, **in denen gearbeitet wird**. Es gibt **keinen** gesondert einstellbaren Bestellschluss mehr. Wer an einem vollen Abend früher schließen will, nutzt den **Annahmestopp** (FA-23). Der **Ladenschluss des Tages** (aus diesen Öffnungszeiten) beendet einen noch aktiven Annahmestopp **automatisch** — er ist der Bezugspunkt für dessen „Tagesende".
6. Das System speichert die Zeiten.
7. Ab dann prüfen KI (FA-01) und Annahme (FA-05) jede Wunschzeit gegen diese Zeiten: Liegt sie in einem Betriebsfenster, wird angenommen; liegt sie außerhalb (Ruhetag, Urlaub, außerhalb der Öffnungszeit, in einer **Pause** zwischen zwei Fenstern), wird nicht angenommen.

## Ausnahmeabläufe

- **2a. Abweichende Zeiten an einzelnen Tagen / Feiertage / Urlaub (auch durch die Annahme)** (zweigt von Schritt 2 ab): Der Bearbeiter trägt **mit Datum** einen einzelnen Tag mit abweichenden Zeiten oder „geschlossen", einen Feiertag oder einen Urlaubszeitraum ein. Solche **datierten Einträge** darf **auch die Annahme** vornehmen; der Einzeltag hat **Vorrang** vor der wöchentlichen Regel. **Jede** Änderung der Annahme steht im **Inhaber-Protokoll** (Person, Zeit). Will der Laden **heute früher schließen**, ist das **kein** Öffnungszeit-Eintrag, sondern ein **Annahmestopp** (FA-23). Endet in: eingetragener Ausnahmetag, protokolliert.
- **2b. Feste Wochenregel ändern (nur Inhaber)** (zweigt von Schritt 2 ab): Die **feste wöchentliche** Öffnungsregel (Mo–So-Fenster, feste Ruhetage) ändert **nur der Inhaber** — **nicht** die Annahme (datierte Einträge bleiben der Annahme erlaubt, 2a). Ein **bereits laufendes KI-Gespräch bleibt beim Stand vom Gesprächsbeginn**; der neue Stand gilt **ab dem nächsten Anruf** (wie FA-12/FA-17). Endet in: geänderte Wochenregel gespeichert, ab dem nächsten Anruf wirksam.
- **4a. Urlaub/Ruhetag nachträglich eintragen, obwohl schon Vorbestellungen angenommen sind** (zweigt von Schritt 4 ab): Für einen Zeitraum liegen bereits angenommene Vorbestellungen vor. Das System darf diese **nicht stillschweigend** entwerten. flovu **warnt** vor dem Speichern und **zeigt die Liste der betroffenen Vorbestellungen**. Das **Weitere regelt der Inhaber selbst** — Kunden informieren, ggf. Vorbestellung stornieren über FA-11 (Storno ist ein eigener, protokollierter Pfad, [FEST 2]). flovu **storniert nichts automatisch**. Endet in: gespeicherte Sperrzeit **und** benannte, dem Inhaber angezeigte Vorbestellungen.
- **7a. Wunschzeit liegt außerhalb des Betriebs** (zweigt von Schritt 7 ab): Die KI/Annahme nimmt die Bestellung/Vorbestellung **nicht** an. Das gilt auch für eine **Pause** zwischen zwei Zeitfenstern — sie zählt als „außerhalb der Öffnungszeit". Außerhalb der Öffnungszeit **klingelt das Telefon durch wie heute**, die KI geht nicht ran (keine Ansage); offen ist **nur die technische Machbarkeit** → **Q15**. Wie die KI eine Vorbestellung an einem geschlossenen Tag ablehnt, gehört zu FA-01. Endet in: keine Bestellung zu einer Zeit ohne Betrieb.

## Darf nicht

- Die KI/Annahme nimmt **keine** Bestellung oder Vorbestellung für eine Zeit an, zu der laut gepflegten Zeiten **kein Betrieb** ist (Ruhetag, Urlaub, außerhalb der Öffnungszeit).
- Eine fehlende oder unvollständige Zeitangabe wird **nicht** stillschweigend als „geöffnet" behandelt; der fehlende Wert muss auffallen.
- Eine nachträglich eingetragene Sperrzeit (Urlaub/Ruhetag) lässt bereits angenommene Vorbestellungen **nicht lautlos verschwinden**; flovu warnt und zeigt sie vor dem Speichern (Ausnahme 4a).
- flovu **storniert keine** betroffene Vorbestellung **automatisch** und informiert **keinen** Kunden von sich aus; das regelt der **Inhaber selbst**.
- Öffnungszeiten gelten **je Restaurant**; Restaurant A sieht oder ändert **nicht** die Zeiten von B ([FEST 4]).
- Die KI **entscheidet nicht selbst** über Öffnung/Schließung, sondern liest nur die gepflegten Zeiten ([FEST 8], Gehirn vs. Hände; die Prüfung macht der Kern, Briefing §5.3).
- Die **feste Wochenregel** wird **nicht von der Annahme** geändert — nur der **Inhaber**. „Heute früher schließen" läuft über den Annahmestopp (FA-23), **nicht** als Öffnungszeit-Eintrag.
- Ein Fenster **über Mitternacht** wird **nicht** dem Folgetag zugerechnet — es gehört zum **Beginntag**; Ruhetag/Urlaub/Feiertag des Beginntags wirken auf die ganze Spanne.
- Die **Tagesgrenze** (`business_day_cutoff`) darf **nicht in ein Öffnungsfenster** fallen (Validierung, FA-20); sonst würde ein Geschäftstag mitten im Betrieb umschlagen.

## Regeln und Zahlen

| Regel / Anforderung | Stufe | Quelle |
|---|---|---|
| Vorbestellung beliebig weit im Voraus; einzige Bedingung: Betrieb zur Wunschzeit → Öffnungszeiten/Ruhetage/Urlaub müssen gepflegt sein | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift / Offene Fragen |
| Öffnungszeiten, Ruhetage, Urlaub pflegt der Inhaber selbst; Öffnungszeiten gehören zu den Onboarding-Daten | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift |
| Die Annahme hat Inhaber-**Betriebsrechte** (u. a. **datierte** Öffnungs-Ausnahmen: einzelner Tag, Feiertag, Urlaub), **nicht** die Geld-Bestätigung. **Die feste Wochenregel ändert nur der Inhaber** | [ENTSCHIEDEN Sirat 2026-09-18 / 2026-10-06] | Mitschrift |
| Ein Zeitfenster darf **über Mitternacht** gehen (`end_time < start_time`); es gehört zum **Beginntag** — Ruhetag/Urlaub/Feiertag des Beginntags wirken auf die ganze Spanne. Die **Tagesgrenze** muss außerhalb jedes Fensters liegen | [ENTSCHIEDEN Sirat 2026-10-06] | Mitschrift |
| **Früher schließen heute** = **Annahmestopp** (FA-23), **kein** Öffnungszeit-Eintrag; jede datierte Änderung der Annahme steht im Inhaber-Protokoll | [ENTSCHIEDEN Sirat 2026-10-06] | Mitschrift |
| Der Kern validiert jede Bestellung u. a. gegen die Öffnungszeiten | [FEST] | Briefing §5.3 |
| Zeiten gelten je Restaurant; kein Übergriff auf fremden Tenant | [FEST] | Briefing §2.4 |
| Bedienbar auf Tablet/Handy, ohne Schulung | [FEST] | Briefing §1, §9.9 |
| **Kein eigener Bestellschluss** — **Bestellschluss = Ladenschluss**: angenommen wird, solange gearbeitet wird. Das Feld/der Begriff „eigener Bestellschluss" ist **gestrichen**. Früher schließen = Annahmestopp (FA-23) | [ENTSCHIEDEN Sirat 2026-09-22] (B15) | Mitschrift |
| Ein Tag kann **mehrere Zeitfenster** tragen (z. B. Mittagspause); in der Pause gilt „außerhalb der Öffnungszeit" (Telefon klingelt durch, vorbehaltlich AP-001/Q15) | [ENTSCHIEDEN Sirat 2026-09-21] (B16) | Mitschrift |
| **Abweichende Einzeltage / Feiertage** werden **benötigt**; der Einzeltag hat Vorrang vor der Wochenregel | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift |
| Bei nachträglicher Sperrzeit warnt flovu und zeigt die betroffenen Vorbestellungen; das Weitere (Kunden informieren, ggf. Storno über FA-11) regelt der **Inhaber selbst** — flovu storniert nichts automatisch | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift |
| Ein geänderter Stand gilt **nicht** für ein laufendes KI-Gespräch — der neue Stand wirkt **ab dem nächsten Anruf** (wie FA-12/FA-17) | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift |
| Was ein Anrufer außerhalb der Öffnungszeit hört: das Telefon klingelt **durch wie heute**, keine KI-Ansage (entschieden); **offen ist nur die technische Machbarkeit** | [ENTSCHIEDEN Sirat 2026-09-18] / [OFFEN] Q15 | Mitschrift; open-questions.md Q15 |

## Umsetzung (AP-020)

Die Betriebsprüfung ist als reine Funktion `isOpenAt(now, timezone, openingHours, closures)` gebaut. **Wochentag-Konvention `opening_hours.weekday`: 0 = Sonntag … 6 = Samstag** (JS-Konvention). Ein Öffnungsfenster ist **halboffen `[open, close)`** (der `close`-Zeitpunkt zählt nicht mehr als offen); `close < open` bedeutet **über Mitternacht** und gehört zum **Beginntag** (Merkmal `ends_next_day`). `closures` ist eine Union: Ganztags-Arten (`ruhetag`/`urlaub`/`feiertag`) ohne Zeiten, `sonderzeit` mit Pflichtzeiten (DB-CHECK). Die Validierung der Tagesgrenze gegen die Fenster (FA-18-T12) liegt beim künftigen Pflegebefehl (Q47), nicht in `isOpenAt`.

## Testszenarien

| Szenario | Eingabe / Setup | Erwartetes Ergebnis | Darf nicht | Prüfung |
|---|---|---|---|---|
| FA-18-T1 · Standardfall Öffnungszeiten | Mo–Fr 11:00–22:00, Sa/So geschlossen | KI/Annahme nehmen zu Betriebszeiten an, sonst nicht | Annahme außerhalb der Zeit | manuell + automatisch (mit FA-01) |
| FA-18-T2 · Fester Ruhetag | „Montags geschlossen"; Vorbestellung für kommenden Montag 12:00 | Vorbestellung wird nicht angenommen | Zusage trotz Ruhetag | automatisch |
| FA-18-T3 · Urlaub eintragen | Urlaub „Testwoche" 2026-10-05 bis 2026-10-12 | Vorbestellungen in diesem Zeitraum werden nicht angenommen | Zusage im Urlaubszeitraum | manuell + automatisch |
| FA-18-T4 · Nachträglicher Urlaub trifft Vorbestellungen (Ausnahme 4a) | Zwei Vorbestellungen für 2026-10-06 liegen vor; danach Urlaub 05.–12.10. eingetragen | Warnung mit Liste beider betroffener Vorbestellungen vor dem Speichern; nichts verschwindet lautlos; **keine** automatische Stornierung | Stilles Speichern; Vorbestellung verschwindet unbemerkt; automatischer Storno | manuell + automatisch |
| FA-18-T5 · Bestellschluss = Ladenschluss (kein eigenes Feld) | Betriebsfenster bis 22:00; Bestellung um 21:55 | Bestellung wird angenommen; es gibt **keinen** gesonderten Bestellschluss | Einen eigenen Bestellschluss vor Ladenschluss erfinden/anbieten | automatisch |
| FA-18-T6 · Früher schließen = Annahmestopp statt Bestellschluss (B15) | Voller Abend; das Restaurant will vor Ladenschluss keine neuen Bestellungen mehr | Das geschieht über den **Annahmestopp** (FA-23), nicht über ein Bestellschluss-Feld; bestehende Vorbestellungen bleiben bestehen | Ein separates Bestellschluss-Feld anbieten | manuell + automatisch (mit FA-23) |
| FA-18-T7 · Mittagspause / mehrere Zeitfenster | „Mo–Fr 11:00–14:00 und 17:00–22:00"; Anruf um 15:30 (in der Pause) | Kein Betrieb in der Pause → **nicht angenommen**; das Telefon klingelt durch wie heute. Um 12:00 und 18:00 wird angenommen | Pause stillschweigend als geöffnet behandeln; die zwei Fenster verschmelzen | automatisch |
| FA-18-T8 · Einzeltag / Feiertag (Ausnahme 2a) | Für 2026-12-24 abweichend „geschlossen" | Der Ausnahmetag **greift** (Vorrang vor der Wochenregel) | Feiertag stillschweigend als geöffnet; Wochenregel überstimmt den Einzeltag | manuell + automatisch |
| FA-18-T9 · Zwei-Restaurant-Fall | Restaurant A: Mo geöffnet; Restaurant B: Mo Ruhetag; A ändert A-Zeiten | Jede KI prüft die Zeiten des eigenen Restaurants; A ändert B nicht und sieht B nicht | Übergriff auf fremden Tenant; vermischte Zeiten | automatisch |
| FA-18-T10 · Zeitfenster über Mitternacht | „Fr 17:00–02:00"; Anfrage Fr 23:30 und Sa 01:30 | Beide Zeiten liegen **im Freitag-Fenster**, werden angenommen; die Spanne gehört zum **Beginntag Freitag** | Sa 01:30 als Samstag-Betrieb behandeln; Fenster bei Mitternacht abschneiden | automatisch |
| FA-18-T11 · Ruhetag wirkt auf den Beginntag (Grenzfall) | Fenster „Fr 17:00–02:00"; **Samstag** ist Ruhetag | Sa 01:30 bleibt **annehmbar** (Teil des Freitag-Betriebs); erst ein **Freitag**-Ruhetag/-Feiertag würde die Spanne schließen | Samstag-Ruhetag schließt das Freitag-Fenster nach Mitternacht | automatisch |
| FA-18-T12 · Tagesgrenze darf nicht in ein Fenster fallen (Querverweis FA-20-T10) | Fenster „Fr 17:00–02:00", `business_day_cutoff` = 01:00 (liegt im Fenster) | Die Grenze wird **abgelehnt** (nie stumm); eine Grenze außerhalb aller Fenster (z. B. 04:00) wird akzeptiert | Grenze innerhalb eines Öffnungsfensters speichern | automatisch |
| FA-18-T13 · Feste Wochenregel nur vom Inhaber | Inhaber ändert „Mo 11:00–22:00"; eine Annahme-Person versucht dasselbe | Inhaber-Änderung greift; **Annahme-Versuch abgelehnt** (Wochenregel nur Inhaber) | Annahme ändert die feste Wochenregel | manuell + automatisch |
| FA-18-T14 · Annahme trägt datierten Einzeltag ein | Annahme trägt für 2026-12-24 „geschlossen" ein | Datierter Eintrag **greift** (Vorrang vor Wochenregel); Änderung steht im **Inhaber-Protokoll** (Person, Zeit) | Annahme-Datumseintrag ablehnen; Eintrag ohne Protokoll | manuell + automatisch |
| FA-18-T15 · „Heute früher schließen" läuft über den Annahmestopp | Voller Abend; Annahme will heute ab sofort keine neuen Bestellungen mehr | Das geschieht über den **Annahmestopp** (FA-23), **nicht** als Öffnungszeit-Eintrag; die feste Wochenregel bleibt unberührt | Dafür die Öffnungszeit des Tages ändern; Annahme ändert die Wochenregel | manuell + automatisch (mit FA-23) |

## Rückverfolgung

- **Prozessschritt:** P? „Stammdatenpflege → Öffnungszeiten/Ruhetage/Urlaub" (K2 noch offen)
- **Zustandsübergänge:** keiner an einer Bestellung — Stammdatenänderung; liefert die Prüfgrundlage für die Annahme in FA-01 und FA-05 (Kern-Validierung, Briefing §5.3). Ausnahme 4a führt **nicht** selbst einen Storno aus — ein etwaiger Storno läuft über den protokollierten Pfad (FA-11, [FEST 2]).
- **Technische Anwendungsfälle:** TU-? (Öffnungszeiten/Ruhetage/Urlaub **und abweichende Einzeltage/Feiertage** je Restaurant speichern/lesen; **Fenster über Mitternacht** (`end_time < start_time`) dem Beginntag zurechnen; **Validierung der Tagesgrenze** gegen alle Fenster; Betriebsprüfung „ist zur Zeit X geöffnet"; betroffene Vorbestellungen ermitteln und anzeigen; Zuordnung in K7). Ein eigener Bestellschluss entfällt.
- **Verträge / Events:** vorläufig `opening_hours.updated` (nur Inhaber), `closure.added`, `special_day.set` (auch Annahme, mit Inhaber-Protokoll) (Namen offen, K6); die Betriebsprüfung fließt in `create_order`/Vorbestellungsannahme (FA-01, Briefing §5.3, §5.4)
- **Testszenarien:** FA-18-T1 … FA-18-T15
- **Nachbar-Fälle:** FA-01 (KI prüft Wunschzeit), FA-05 (Annahme prüft dieselben Zeiten), FA-11 (Storno betroffener Vorbestellungen), FA-12 (Speisekarte/Preise, gleiche Betriebsrechte), FA-13 (KI an/aus; außerhalb der Öffnungszeit klingelt es durch — technische Machbarkeit Q15), FA-17 (Lieferzonen/-zeit, gleiche Rechte), FA-20 (Onboarding legt erste Öffnungszeiten an), FA-23 (Annahmestopp — früher schließen statt Bestellschluss)

## Offene Fragen

> **Zur technischen Machbarkeit (Q15):** Dass das Telefon außerhalb der Öffnungszeit **durchklingelt wie heute** und die KI **nicht** rangeht (keine Ansage, keine Vorbestellungsannahme nach Ladenschluss), ist **entschieden** ([ENTSCHIEDEN Sirat 2026-09-18]). Offen ist **nur die technische Machbarkeit** — wie das mit der Rufumleitung bei Nichtmelden zusammengeht → **Q15** (nicht FA-13). Wie die KI eine Vorbestellung an einem geschlossenen Tag ablehnt, gehört zu FA-01.

## Nicht Teil dieses Anwendungsfalls

- **Prüfung und Annahme** einer konkreten Bestellung/Vorbestellung gegen die Öffnungszeiten am Telefon → FA-01; an der Annahme → FA-05.
- Verhalten **außerhalb der Öffnungszeit** (Telefon klingelt durch, keine Ansage — technische Machbarkeit → Q15) und KI-Verhalten bei geschlossenem Tag → FA-01 / FA-13.
- **Storno** einer von einer nachträglichen Sperrzeit betroffenen Vorbestellung → FA-11 (protokollierter Pfad, [FEST 2]).
- **Erste Öffnungszeiten** beim Onboarding anlegen → FA-20.
- **Lieferzonen mit Lieferzeit** und **Speisekarte/Preise** pflegen → FA-17 bzw. FA-12.
- Technische **Betriebsprüfung** und Zeitzonen-Behandlung → K6/K7.
