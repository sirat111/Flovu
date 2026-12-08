# FA-20: Restaurant aufnehmen (Onboarding)

- **Status:** mit Sirat durchgegangen (2026-09-22) — Reihenfolge als Lesart zu bestätigen
- **Stand:** 2026-10-18

> **ADR 0033 (flovu kassiert im Piloten nicht, [ENTSCHIEDEN Sirat 2026-10-18]):** Im Piloten kassiert flovu **nirgends** (ADR [0033](../../decisions/0033-fluvo-kassiert-vorerst-nicht.md)). Beim Onboarding bleiben **Geräteregistrierung, Mitarbeiter/PINs und Personenzuordnung** unverändert; der **Kassen-Teil ruht** — es wird kein Wechselgeld eingestellt (galt ohnehin, ADR 0012), und der Bargeld-Erfassungs-Hinweis unten ist bis zur Wiederaufnahme gegenstandslos.

| | |
|---|---|
| **Ziel** | Der Betreiber (flovu, heute der Gründer) legt ein neues Restaurant an und richtet es vollständig ein, bis die erste Bestellung möglich ist, und übergibt es dann dem Inhaber zur Selbstpflege. |
| **Akteur** | Betreiber |
| **Auslöser** | Ein Restaurant hat einen Vertrag mit flovu geschlossen und soll aufgenommen werden. |
| **Vorbedingungen** | Der Betreiber ist an der Zentrale angemeldet. Stammdaten, Steuerdaten und die gewünschten Module/das Minutenpaket liegen ihm vor. Ein Inhaber-Ansprechpartner mit Zugangs-Adresse ist benannt. |
| **Nachbedingungen** | Genau ein neues Restaurant ist angelegt und als **startklar** markiert; eine erste Bestellung (per Telefon oder von Hand) ist möglich. Der Inhaber hat Zugang zu seinem Profil und pflegt die in FA-12/FA-17 genannten Daten fortan selbst. Alle Onboarding-Schritte sind dokumentiert. |

## Ist-Ablauf heute

Es gibt heute keinen Ablauf: Der Pilot ist das **erste** Restaurant. Ein Onboarding-Verfahren existiert bisher nicht — dieser Anwendungsfall beschreibt es erstmals.

## Normalablauf

Die folgende **Reihenfolge** ist die **Lesart Jarvis** (Sirat bestätigt sie bei Gelegenheit): Stammdaten → Module → Rufnummer/KI → Drucker → Öffnungszeiten → Liefergebiet → Speisekarte → Mitarbeiter/PINs → Geräte registrieren → Testbestellung → Übergabe per E-Mail-Link. Alle Schritte führt der **Betreiber** aus (Spalte „nur Betreiber" der Rechteaufteilung vollständig enthalten).

1. Der Betreiber legt das Restaurant mit **Name, Adresse und Steuerdaten** an und veranlasst die **TSE-Einrichtung** (nur Betreiber).
2. Der Betreiber bucht die **gebuchten Module und das Minutenpaket** → über **FA-21** (nur Betreiber).
3. Der Betreiber richtet **Rufnummer, Rufumleitung und den KI-Agenten** ein (nur Betreiber) und erfasst den **Telefonanbieter/die Anschlussart** (Festnetz/Mobilfunk) — die **Tastencodes zum Einstellen der Klingeldauer/des KI-Modus unterscheiden sich je Anbieter**, und die Annahme-App zeigt den anbieterrichtigen Code an (FA-13). Beim Pilot-Termin wurde der Anbieter/die Anschlussart **nicht berichtet** → offen (AP-001).
4. Der Betreiber **koppelt den Drucker** (mindestens beim ersten Mal Betreiber-Sache).
5. Der Betreiber hinterlegt **Öffnungszeiten (auch mehrere Zeitfenster je Tag), Ruhetage, Urlaub und abweichende Einzeltage/Feiertage** → über **FA-18** (Pflichtpunkt: sonst sagt die KI bei Vorbestellungen falsch zu). **Kein eigener Bestellschluss** — Bestellschluss = Ladenschluss.
6. Der Betreiber richtet das **Liefergebiet mit Zonen** ein — je Zone die **drei Werte Lieferzeit, Liefergebühr und Mindestbestellwert** und je Zone ihre **Liste von PLZ und/oder Ortsteil-Namen** (Zuordnung Adresse→Zone deterministisch, kein PLZ/Ortsteil doppelt, keine gezeichnete Fläche; ein Geocoder/Q6 ist nur für Existenzprüfung/Ortsteil-Ergänzung nötig und blockiert das Onboarding nicht) — sowie den **Abholzeit-Wert** → über **FA-17**.
7. Der Betreiber spielt die **Speisekarte** ein — per Foto/PDF mit anschließender **manueller Freigabe** — und ergänzt **Optionen, Allergene und Steuersatz** je Artikel → über **FA-12**.
8. Der Betreiber legt **Mitarbeiter mit PIN** an. **Fahrer mit PIN sind für den ersten Piloten zurückgestellt** (Fahrer-Teil kommt später als eigene App, ADR 0008): Der Schritt bleibt als Grundlage erhalten, wird im ersten Piloten aber nicht benötigt.
9. Der Betreiber **registriert die Geräte** — das **Tablet der Annahme/das Hauptgerät** und das **Inhaber-Handy** (damit der Inhaber den Abschluss auch von unterwegs bestätigen kann, FA-16; Gerätebindung → Q11). FA-05/FA-08/FA-15 setzen ein „registriertes Gerät" voraus, der Inhaber-Bereich hängt am Hauptgerät bzw. registrierten Inhaber-Handy (FA-16) — die Geräte-Registrierung ist ein **eigener Onboarding-Schritt**. **Wechselgeld wird nicht eingestellt** — kein Wechselgeld-Start im System (ADR 0012; Kassen-Teil ruht ohnehin, ADR 0033).
10. Der Betreiber stellt sicher, dass die **rechtlichen Grundlagen** vorliegen — **[VORSCHLAG]** aus der Hausjuristen-Recherche (ADR 0007), **vorbehaltlich Anwalt (Q10)**: ein **AVV zwischen Restaurant und flovu** ist abgeschlossen, und das Restaurant hat einen **Datenschutzhinweis mit einem Abschnitt „Telefonische Bestellung"**. Zur **Einweisung** gehört der Umgang mit dem **Stations-Exemplar** des Liefer-Bons (Name, Adresse, Rufnummer auf Papier, außerhalb der Löschfunktion) — Aufbewahrung/Vernichtung nach dem Löschkonzept → FA-06 (Q10, ADR 0008).
11. Der Betreiber führt die **Startklar-Prüfung** durch: ein **Testanruf** (die KI meldet sich, nimmt eine Testbestellung an) und ein **Testbon** (der gekoppelte Drucker gibt einen Bon aus — [VORSCHLAG] Jarvis). Die entstehende **Testbestellung** wird als **Test markiert** und in **Zählungen, Übersichten und Kasse ausgeblendet** (B20). Ob eine Testbestellung an die **TSE** darf, klärt die Steuerberaterin → **Q2**.
12. Das System markiert das Restaurant als **startklar**. Der Betreiber **übergibt** dem Inhaber den Zugang **per E-Mail-Link** (*Lesart Jarvis: Link + Abhaken des Übergabe-Schritts als Quittung; Sirat bei Gelegenheit bestätigen*); ab hier pflegt der Inhaber die oben genannten Daten selbst.

> **Hinweis — bestehende Kasse:** Beim Onboarding wird **erfasst, ob das Restaurant bereits ein Kassensystem hat**. Der Pilot nutzt eines für den **Tischbetrieb** (Gastraum); flovu läuft im Piloten **daneben** und deckt den Gastraum **nicht** ab. **Das Kassieren von Abholung/Mitnehmen in flovu ruht im Piloten (ADR 0033);** die fiskalische Frage dazu bleibt offen → **Q2** (Steuerberaterin). Erfassungs-Hinweis, keine Verfahrensregel.

> **Zusätzliche Onboarding-Stammdaten (FA-01):** **Zahlungsmöglichkeiten bei Lieferung** je Restaurant (nur Bar / Bar und Karte beim Fahrer; die KI sagt sie an, FA-01), die **Schwelle für Großbestellungen** als **Artikelanzahl** (Startwert im Onboarding, änderbar; FA-01 9b) und **optional bekannte Lieferorte** (Liste mit Name, Zone, Fahrer-Hinweis; FA-24). Pflege danach durch Inhaber/Annahme.

## Ausnahmeabläufe

- **1a. Steuerdaten/TSE noch nicht geklärt** (zweigt von Schritt 1 ab): Ab wann die TSE im Pilot scharf sein muss, ist offen (Q2). Der Betreiber legt das Restaurant an, hält den TSE-Status aber als offen fest. Endet in: Restaurant angelegt, TSE-Freigabe ausstehend. → [OFFEN] Q2.
- **3a. Rufumleitung liefert die Anrufernummer nicht** (zweigt von Schritt 3 ab): Beim Testanruf kommt statt der Nummer des Anrufers die Nummer des Restaurants an → die Stammkunden-Erkennung greift nicht (Q1). Der Betreiber dokumentiert das; das Restaurant kann trotzdem startklar werden. Endet in: startklar mit dokumentierter Einschränkung. → [OFFEN] Q1.
- **4a. Drucker koppelt nicht / Testbon bleibt aus** (zweigt von Schritt 4 oder 11 ab): Der Betreiber prüft die Drucker-Kopplung erneut. Ohne Testbon wird das Restaurant **nicht** startklar. → [OFFEN] Q8.
- **7a. KI-Freigabe der Speisekarte ist unvollständig oder falsch** (zweigt von Schritt 7 ab): Der Betreiber korrigiert die aus Foto/PDF erkannten Artikel vor der Freigabe von Hand. Ohne manuelle Freigabe geht keine Karte scharf (Briefing §3).
- **10b. AVV oder Datenschutzhinweis fehlt** (zweigt von Schritt 10 ab): Ist der AVV nicht abgeschlossen oder fehlt der Datenschutzhinweis, wird das Restaurant **nicht** startklar — **[VORSCHLAG]**, vorbehaltlich Anwalt (Q10).
- **11a. Testanruf misslingt** (zweigt von Schritt 11 ab): Die KI meldet sich nicht oder nimmt keine Testbestellung an. Der Betreiber prüft Schritt 3 erneut. Das Restaurant wird **nicht** startklar.

## Darf nicht

- Ein Restaurant wird **nicht** als startklar markiert, solange die Startklar-Prüfung nicht bestanden ist: **Testanruf** **und** **Testbon** ([VORSCHLAG] Jarvis).
- Ein Restaurant wird **nicht** startklar, solange **AVV** und **Datenschutzhinweis** nicht vorliegen — **[VORSCHLAG]**, vorbehaltlich Anwalt (Q10).
- Eine Speisekarte geht **nicht** ohne **manuelle Freigabe** scharf; erkannte Artikel, Allergene und Steuersätze werden **nicht** ungeprüft übernommen (Briefing §3, §5.2).
- Der Betreiber sieht während des Onboardings **keine** Bestellungen oder Kundendaten eines **anderen** Restaurants ([FEST 4], Briefing §6).
- Der KI-Agent wird **nicht** scharf geschaltet, bevor Rufnummer und Rufumleitung geprüft sind (Q1).
- Eine **Testbestellung** aus der Startklar-Prüfung wird **nicht** wie eine echte Bestellung gezählt — sie ist als **Test markiert** und in Zählungen/Übersichten/Kasse **ausgeblendet** (B20; TSE-Frage → Q2).
- Die Aufgaben aus der Spalte „nur Betreiber" (Restaurant anlegen/sperren, Module/Minutenpaket, Rufnummer/KI-Agent, Steuerdaten/TSE, Drucker koppeln beim ersten Mal) werden **nicht** an den Inhaber übergeben.

## Regeln und Zahlen

| Regel / Anforderung | Stufe | Quelle |
|---|---|---|
| Es gibt zwei Nutzer der Zentrale: Betreiber (legt an, richtet ein, überwacht) und Inhaber (pflegt selbst) | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift |
| Onboarding-Daten (Ausgangspunkt): Name/Adresse/Steuerdaten · Öffnungszeiten/Ruhetage/Urlaub/**Einzeltage-Feiertage** (mehrere Zeitfenster; **kein** eigener Bestellschluss) · Liefergebiet mit Zonen (PLZ-/Ortsteil-Liste), **je Zone Lieferzeit + Liefergebühr + Mindestbestellwert**, Abholzeit · Speisekarte mit Optionen/Allergenen/Steuersatz · Module + Minutenpaket · Rufnummer + Rufumleitung · Drucker · Mitarbeiter + Fahrer mit PIN · **Geräte-Registrierung** (Tablet/Hauptgerät, Inhaber-Handy). **Kein Wechselgeld-Start** (ADR 0012) | [ENTSCHIEDEN Sirat 2026-09-18/2026-09-22] | Mitschrift |
| Nur der Betreiber: Restaurant anlegen/sperren, Module/Minutenpaket, Rufnummer/KI-Agent, Steuerdaten/TSE, Drucker koppeln (mind. erstes Mal) | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift |
| Speisekarte per Foto/PDF einspielen, mit **manueller Freigabe** | [FEST] | Briefing §3 |
| Öffnungszeiten, Ruhetage und Urlaub müssen gepflegt sein — Pflichtpunkt der Einrichtung; abweichende Einzeltage/Feiertage gehören dazu; **kein eigener Bestellschluss** | [ENTSCHIEDEN Sirat 2026-09-18 / 2026-09-22] (B15) | Mitschrift, → FA-18 |
| Liefergebiet mit Zonen; je Zone **drei Werte** (Lieferzeit, Liefergebühr, Mindestbestellwert); Abholzeit-Wert je Restaurant | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift, → FA-17 |
| **Testbestellung** aus der Startklar-Prüfung ist als **Test markiert** und in Zählungen/Übersichten/Kasse **ausgeblendet** (TSE-Frage → Q2) | [ENTSCHIEDEN Sirat 2026-09-22] (B20) | Mitschrift |
| Beim Onboarding wird **erfasst, ob eine bestehende Kasse** vorhanden ist (Pilot: Kasse für den Gastraum); flovu läuft **daneben** (Kassieren in flovu ruht im Piloten, ADR 0033; fiskalisch → Q2) | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift |
| Startklar-Kriterium: bestandener Testanruf ([ENTSCHIEDEN]) plus Testbon ([VORSCHLAG] Jarvis) | [ENTSCHIEDEN Sirat 2026-09-18] / [VORSCHLAG] | Mitschrift |
| Vor „startklar": **AVV** abgeschlossen und **Datenschutzhinweis** mit Abschnitt „Telefonische Bestellung" vorhanden | [VORSCHLAG] (Hausjurist), vorbehaltlich Anwalt (Q10) | ADR 0007 |
| **Kein Wechselgeld im System** — beim Onboarding wird **kein** Wechselgeld-Start eingestellt (weder Tresen noch Fahrer) | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift, ADR 0012 |
| **Geräte-Registrierung** ist ein eigener Onboarding-Schritt: Tablet/Hauptgerät und Inhaber-Handy werden vom Betreiber registriert | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift; Q11 |
| **Einstellungen je Restaurant mit Standardwert:** Tagesgrenze `business_day_cutoff` (04:00; darf nicht in ein Öffnungsfenster fallen, Validierung gegen FA-18), `require_name_takeaway` (aus), eigene Beende-Gründe `tenant_end_reasons` (Grundliste ergänzbar, Grundgründe ausblendbar), Zeitraster `delivery_time_step/_max_minutes` (15/120) und `pickup_time_step/_max_minutes` (10/60), `preorder_highlight_minutes` (30), `counter_payment_methods` (nur bar; „Karte" erst nach Q2). **Nur der Inhaber** ändert ADR-0019-Einstellungen, nicht die Annahme | [ENTSCHIEDEN Sirat 2026-10-06] | Mitschrift, ADR 0019 |
| Multi-Tenant über `tenant_id`, Isolation erzwungen | [FEST] | Briefing §2.4, §6 |
| Anmeldung Inhaber per E-Mail-Link; Mitarbeiter/Fahrer per PIN + registriertes Gerät | [STACK] / [OFFEN] Q11 | Briefing §4 |
| Rufumleitung bei Nichtmelden auf die Voice-Plattform (Overflow, keine Hardware) | [FEST] | Briefing §5.4 |
| **Telefonanbieter/Anschlussart** (Festnetz/Mobilfunk) ist eine Onboarding-Angabe — die Tastencodes für Klingeldauer/KI-Modus unterscheiden sich je Anbieter; die App zeigt den anbieterrichtigen Code (FA-13) | [ENTSCHIEDEN Sirat 2026-10-06] | Mitschrift |
| Reihenfolge des Onboardings (Lesart Jarvis; Sirat bestätigt bei Gelegenheit) | [ENTSCHIEDEN Sirat 2026-09-22, vorbehaltlich Bestätigung] | Mitschrift |
| TSE ab wann im Pilot scharf | [OFFEN] Q2 | open-questions.md Q2 (Steuerberaterin) |

## Testszenarien

| Szenario | Eingabe / Setup | Erwartetes Ergebnis | Darf nicht | Prüfung |
|---|---|---|---|---|
| FA-20-T1 · Standardfall vollständiges Onboarding | Alle Onboarding-Daten für „Musterpizza" (Rufnummer `+49 30 23125 401`), Schritte 1–11 durchlaufen | Restaurant angelegt und **startklar**, Testanruf + Testbon bestanden, Inhaber hat Zugang | Startklar ohne bestandene Prüfung | manuell + Testanruf |
| FA-20-T2 · Speisekarte per Foto ohne Freigabe | Karte per PDF eingespielt, Freigabe **nicht** erteilt | Karte bleibt unscharf, Restaurant nicht startklar | Karte scharf ohne Freigabe | manuell + automatisch |
| FA-20-T3 · Falsch erkannter Allergen-/Steuerwert (Grenzfall) | KI erkennt Steuersatz/Allergen falsch, Betreiber korrigiert vor Freigabe | Freigabe erst nach Korrektur, korrigierte Werte scharf | Ungeprüfte Übernahme | manuell + automatisch |
| FA-20-T4 · Testanruf misslingt | KI meldet sich nicht (Rufumleitung falsch) | Restaurant bleibt in Einrichtung, offener Punkt beim Betreiber | Startklar trotz fehlgeschlagenem Testanruf | Testanruf |
| FA-20-T5 · Testbon bleibt aus | Drucker nicht gekoppelt | Restaurant bleibt in Einrichtung | Startklar ohne Testbon | manuell am Gerät |
| FA-20-T6 · Testbestellung wird ausgeblendet (B20) | Startklar-Prüfung erzeugt eine Testbestellung | Testbestellung als **Test markiert**; erscheint **nicht** in Zählungen (FA-22 „Anzahl Bestellungen"), Übersichten und Kasse | Testbestellung als echte Bestellung zählen/anzeigen | manuell + automatisch |
| FA-20-T7 · Übergabe an Inhaber | Restaurant startklar, Inhaber-Zugang erteilt | Inhaber kann Preise/Öffnungszeiten/Liefergebiet selbst ändern; kann Module/Rufnummer/Steuerdaten **nicht** ändern | Inhaber schaltet Module/Rufnummer | manuell + automatisch |
| FA-20-T8 · Zwei-Restaurant-Fall | „Musterpizza" und B „Testdöner" (Rufnummer `+49 30 23125 402`) parallel im Onboarding | Jedes Restaurant nur mit eigenen Daten; A sieht nichts von B und umgekehrt | Übergriff auf fremden Tenant | automatisch |
| FA-20-T9 · Einstellungen mit Standardwert | Onboarding ohne Änderung der neuen Einstellungen | `business_day_cutoff` = **04:00**, `require_name_takeaway` = **aus**, nur die feste Grundliste der Beende-Gründe aktiv | Einstellung ohne Standardwert lassen; Pflichtfeld erzwingen, wo ein Standard gilt | manuell + automatisch |
| FA-20-T10 · Tagesgrenze in Öffnungszeit wird abgelehnt | Restaurant hat ein Öffnungsfenster, das die Uhrzeit der gewählten `business_day_cutoff` enthält | Die Tagesgrenze wird **abgelehnt** (nie stumm); eine Grenze außerhalb aller Öffnungsfenster wird akzeptiert | Grenze innerhalb eines Öffnungsfensters speichern | automatisch |
| FA-20-T11 · Zeitraster/Hervorhebung/Zahlart mit Standardwert | Onboarding ohne Änderung der neuen Einstellungen | `delivery_time_step/_max` = **15 / 120**, `pickup_time_step/_max` = **10 / 60**, `preorder_highlight_minutes` = **30**, `counter_payment_methods` = **nur bar** | Einstellung ohne Standardwert lassen; Pflichtfeld erzwingen | manuell + automatisch |
| FA-20-T12 · Einstellungen nur vom Inhaber änderbar | Nach Übergabe: Inhaber ändert Zeitraster/Hervorhebung/Zahlart; eine Annahme-Person versucht dasselbe | Inhaber-Änderung greift; der Annahme-Versuch wird **abgelehnt** (ADR-0019-Rolle) | Annahme ändert ADR-0019-Einstellungen | manuell + automatisch |
| FA-20-T13 · Zonen als PLZ/Ortsteil-Liste, Eindeutigkeit | Betreiber legt Zone A (PLZ 10115) und Zone B (PLZ 10117) an; versucht zusätzlich 10117 auch Zone A zuzuordnen | Zonen als Liste anlegbar; die doppelte Zuordnung 10117 → A **wird abgelehnt**; Onboarding braucht **keinen** Geocoder | Dieselbe PLZ zwei Zonen zuordnen; Zone als gezeichnete Fläche verlangen; am fehlenden Geocoder blockieren | manuell + automatisch |
| FA-20-T14 · Wochenregel nur Inhaber nach Übergabe | Nach Übergabe: Inhaber ändert die feste Wochenregel; Annahme versucht dasselbe und trägt zusätzlich einen datierten Feiertag ein | Inhaber-Änderung greift; **Annahme-Versuch an der Wochenregel abgelehnt**, der **datierte** Feiertag der Annahme **greift** (mit Inhaber-Protokoll) | Annahme ändert die Wochenregel; datierten Annahme-Eintrag ablehnen | manuell + automatisch |
| FA-20-T15 · Telefonanbieter als Onboarding-Angabe | Betreiber erfasst in Schritt 3 den Anbieter/die Anschlussart (z. B. Festnetz) | Angabe gespeichert; FA-13 zeigt später den **anbieterrichtigen** Code (Festnetz `*61*…` vs. Mobilfunk `**61*…`) | Anbieter-Angabe weglassen und trotzdem einen (ggf. falschen) Code anzeigen | manuell + automatisch |

## Rückverfolgung

- **Prozessschritt:** P? „Restaurant aufnehmen / einrichten" (K2 noch offen)
- **Zustandsübergänge:** Restaurant: (nicht vorhanden) → in Einrichtung → **startklar** (Restaurant-Lebenszyklus, in K3/K9 zu bestätigen; kein Bestell-Zustand)
- **Technische Anwendungsfälle:** TU-? (Restaurant anlegen, Entitlements setzen, Speisekarten-Import mit Freigabe, Drucker koppeln, Testanruf/Testbon — in K7)
- **Verträge / Events:** `tenant.created`, `tenant.went_live` (Namen vorläufig, K6)
- **Testszenarien:** FA-20-T1 … FA-20-T15 (T10 Querverweis von FA-18-T12)
- **Nachbar-Fälle:** FA-21 (Module/Paket schalten), FA-22 (Überwachung — Testbestellung nicht in „Anzahl Bestellungen"), FA-12 (Speisekarte pflegen), FA-17 (Lieferzonen — Inhaber pflegt alle drei Zonenwerte und legt Zonen an; die Annahme ändert nur Lieferzeit/Abholzeit), FA-18 (Öffnungszeiten/Ruhetage/Urlaub/Feiertage — Pflichtpunkt, kein Bestellschluss), FA-13 (KI-Annahme ein/aus **und Klingeldauer/Modus** — Anbieter-Angabe steuert die Tastencodes), FA-19 (Mitarbeiter melden sich zu Schichtbeginn an)

## Offene Fragen

> **Frage an Sirat (Reihenfolge — Lesart bestätigen):** Der Normalablauf bildet die **Lesart Jarvis** ab (Stammdaten → Module → Rufnummer/KI → Drucker → Öffnungszeiten → Liefergebiet → Speisekarte → Mitarbeiter/PINs → Geräte registrieren → Testbestellung → Übergabe, **ohne** den früheren Wechselgeld-Schritt). Passt die Reihenfolge, und was muss zwingend zuerst stehen (z. B. Steuerdaten/TSE) bzw. kann parallel laufen?

> **Frage an Sirat:** Fehlen in der Onboarding-Liste noch **weitere Daten**? (Liste als Ausgangspunkt bestätigt mit „vielleicht kommen noch weitere dazu".)

> **Frage an Sirat / Steuerberaterin (Q2):** Ab wann muss die **TSE** im Pilot scharf sein, und darf ein Restaurant vorher schon Bestellungen annehmen?

> **Frage an Sirat (Inhaber-Zugang — Lesart bestätigen):** Der **Inhaber-Zugang** wird bei der Übergabe **per E-Mail-Link** erteilt; *Vorschlag Jarvis: Link plus Abhaken des Übergabe-Schritts als Quittung.* Passt das?

> **Frage an Anwalt (über Sirat, Q10):** Sind **AVV** und ein **Datenschutzhinweis** mit Abschnitt „Telefonische Bestellung" als Voraussetzung für „startklar" richtig und ausreichend?

## Nicht Teil dieses Anwendungsfalls

- Nachträgliches Ändern von Modulen/Minutenpaket und Sperren/Entsperren → FA-21.
- Laufende Überwachung des Gesundheitszustands → FA-22.
- Selbstpflege durch Inhaber/Annahme (Preise, Speisekarte, Liefergebiet, Öffnungszeiten/Ruhetage/Urlaub, Mitarbeiter/Fahrer, PIN-Reset) → FA-12, FA-17, FA-18.
- KI-Annahme ein-/ausschalten (Overflow) durch den Inhaber → FA-13.
- Details der Rufumleitung (kommt die Anrufernummer an?) → Risikotest AP-001, Q1.
- Details des Offline-/Cloud-Drucks mit echtem Gerät → Risikotest AP-002, Q8.
- Fiskalische Einrichtung im Detail → Q2, Steuerberaterin.
