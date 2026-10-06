# FA-13: KI-Annahme ein- und ausschalten (Overflow)

- **Status:** mit Sirat durchgegangen (Runde 45, 2026-09-22) — **Nachtrag Runde 65 (2026-10-06)** eingearbeitet: Klingeldauer/KI-Modus einstellbar (Tastencode-Weg im Piloten)
- **Stand:** 2026-10-06

> **Nachtrag Runde 65 (Pilot-Termin 2026-09-25 + KI-Modus einstellbar, [ENTSCHIEDEN Sirat 2026-10-06], Leitlinie ADR 0019):** Die **Zeit, nach der die KI abnimmt**, ist **einstellbar**. Technisch stellt sie der **Telefonanbieter des Restaurants** über **Tastencodes** ein (z. B. `*61*<Ziel>*<Sek>#`); **fluvo kann die Leitung nicht fernsteuern** (die Umleitung liegt beim Netzanbieter). Deshalb zeigt die Annahme-App eine Einstellung **„Wann soll die KI abnehmen?"** mit drei Modi — **nach X Sekunden** (wählbar, z. B. 5/10/15/20), **sofort** (KI nimmt alles) oder **aus** (nur Personal) — und reicht dem Bediener nur den **passenden Code** zum Übernehmen ins Telefon. Pilot-Ergebnis aus dem Termin: Umleitung griff nach **ca. 5 Sekunden** (Plan B, nur mit Handy geprüft; `from_number` bei der Plattform selbst noch offen → AP-001 Stufe 2). Später, mit eigener Telefonanbindung (SIP), ist der Modus **direkt** aus fluvo schaltbar — **nicht im Piloten**. → Normalablauf „einstellen, wann die KI abnimmt", Regeln, Testszenarien FA-13-T11…T14; FA-20 (Anbieter als Onboarding-Angabe); Testprotokoll AP-001 (Variante X, D5).

| | |
|---|---|
| **Ziel** | Das Restaurant schaltet die KI-Annahme jederzeit ein oder aus — z. B. um bei wenig Betrieb lieber selbst mit den Kunden zu sprechen — und stellt ein, **nach wie vielen Sekunden** die KI abnimmt (bzw. **sofort** / **aus**). Ist die KI aus, klingelt das Telefon wieder normal. |
| **Akteur** | Inhaber, Annahme (Betriebsrecht: beide) |
| **Auslöser** | Der Inhaber oder die Annahme legt den An/Aus-Schalter der KI-Annahme um **oder** wählt in der App, wann die KI abnehmen soll (Modus/Klingeldauer). |
| **Vorbedingungen** | Das Restaurant hat das KI-Anrufmodul gebucht und eingerichtet (durch den Betreiber, FA-21). Der Handelnde ist als Inhaber oder Annahme angemeldet. Für den Klingeldauer-/Modus-Weg ist der **Telefonanbieter des Restaurants** als Onboarding-Angabe hinterlegt (FA-20), damit die App die **anbieterrichtigen Tastencodes** anzeigt. |
| **Nachbedingungen** | Die KI-Annahme ist **an** oder **aus**; der Zustand ist im System dokumentiert (Betriebsrecht-Ereignis). Ist sie **aus**, klingelt das Telefon normal durch (kein KI-Eingriff). Ist sie **an**, geht die KI im Overflow-Modus ran, wenn niemand abnimmt — **aber nur innerhalb der Öffnungszeit**. Außerhalb der Öffnungszeit klingelt das Telefon durch wie heute, ohne KI. Wurde ein **Modus/Klingeldauer** gewählt, hat die App den **passenden Tastencode** angezeigt, der **gewählte Modus** ist im System vermerkt und für das Personal **sichtbar angezeigt**. Im Piloten wirkt die Umschaltung **erst, nachdem der Bediener den Code am Restaurant-Telefon getippt** und die Rückfrage „Hat es geklappt?" beantwortet hat — fluvo schaltet die Leitung **nicht selbst**. |

## Ist-Ablauf heute (aus der Mitschrift, Runde 3)

1. Heute gibt es keine KI: Das Telefon (ein Handy) klingelt, ein Kollege nimmt ab und schreibt von Hand auf.
2. Nimmt niemand ab, klingelt es ins Leere; einen An/Aus-Schalter für eine KI gibt es nicht. *(Ob und wie eine Vertretung einspringt, wurde nicht besprochen — nicht in der Mitschrift.)*

> Mit fluvo kommt der An/Aus-Schalter neu hinzu. „Aus" soll den heutigen Zustand herstellen: Das Telefon klingelt normal ([FEST 18]: Fallback bei Voice ist das normal durchklingelnde Telefon).

## Normalablauf (KI ausschalten)

1. Der Inhaber oder die Annahme öffnet die Einstellungen und legt den Schalter „KI-Annahme" auf **aus** ([ENTSCHIEDEN Sirat 2026-09-18], Betriebsrecht Annahme und Inhaber, Mitschrift Runde 11).
2. Das System schaltet die KI-Annahme ab und hält die Umschaltung als Ereignis fest.
3. Ab jetzt **klingelt das Telefon normal** — die KI geht bei Nichtmelden nicht mehr ran ([FEST 10] Overflow-Modus, im MVP An/Aus-Schalter; [FEST 18] Fallback).
4. Das System zeigt deutlich an, dass die KI **aus** ist (`[VORSCHLAG]` Jarvis; genaue Anzeige → K10).

## Normalablauf (KI einschalten)

1. Der Inhaber oder die Annahme legt den Schalter auf **an**.
2. Das System aktiviert die KI-Annahme im **Overflow-Modus**: Die KI geht nur ran, **wenn niemand abnimmt** ([FEST 10]) und **nur innerhalb der Öffnungszeit**. Außerhalb der Öffnungszeit klingelt das Telefon durch wie heute — keine KI, keine Ansage, keine Vorbestellungsannahme nach Ladenschluss ([ENTSCHIEDEN Sirat 2026-09-18], Mitschrift Runde 14). Hat ein Tag **mehrere Zeitfenster** (z. B. Mittagspause, FA-18/Runde 22 B16), gilt **in der Pause** ebenfalls „außerhalb der Öffnungszeit": Das Telefon klingelt durch wie heute, die KI geht nicht ran — **vorbehaltlich AP-001/Q15**.
3. Das System hält die Umschaltung als Ereignis fest und zeigt an, dass die KI **an** ist.

## Normalablauf (einstellen, wann die KI abnimmt)

Dieser Weg steuert **nicht** das bloße An/Aus, sondern **wann** die KI im Overflow-Fall abnimmt. Im Piloten liegt die Umleitung beim **Telefonanbieter des Restaurants**; fluvo kann sie nicht selbst schalten, sondern reicht dem Bediener den **passenden Tastencode** ([ENTSCHIEDEN Sirat 2026-10-06], Mitschrift Runde 65).

1. Der Inhaber oder die Annahme öffnet in der Annahme-App die Einstellung **„Wann soll die KI abnehmen?"** und wählt einen von drei Modi:
   - **nach X Sekunden** — die KI nimmt nur ab, wenn niemand rangeht (Overflow); X ist wählbar (z. B. 5 / 10 / 15 / 20 s). Tastencode-Muster z. B. `*61*<Ziel>*<Sek>#` (Nichtmelden-Umleitung).
   - **sofort** — „KI nimmt alles", das Restaurant-Telefon klingelt nicht erst (Stoßzeit, Personalausfall). Tastencode-Muster z. B. `*21*<Ziel>#` (Sofort-Umleitung).
   - **aus** — nur das Personal nimmt an, keine KI. Tastencode-Muster z. B. `#21#`/`#61#` (Umleitung abschalten).
2. Nach der Wahl zeigt die App den **anbieterrichtigen Code** (abhängig vom hinterlegten Anbieter, FA-20) mit einem Knopf **„jetzt anrufen"**, der den Code ins Telefon übernimmt, und der Hinweis, den Code **am Restaurant-Telefon** zu wählen.
3. Die App fragt anschließend **„Hat es geklappt?"**. Erst mit der Bestätigung des Bedieners gilt der Modus als gesetzt (im Piloten kann fluvo den Erfolg nicht selbst prüfen).
4. Das System **merkt sich den gewählten Modus**, hält die Umschaltung als Ereignis fest und **zeigt den aktiven Modus sichtbar an** (damit niemand vergisst, dass z. B. „sofort/KI nimmt alles" läuft).

> **Wer darf umschalten:** wie beim An/Aus-Schalter oben — **Inhaber und Annahme** (Betriebsrecht, Mitschrift Runde 11). Ob der **Standardwert** der Klingeldauer darüber hinaus eine nur vom Inhaber änderbare Grundeinstellung ist (wie die ADR-0019-Einstellungen in FA-20), ist nicht eigens entschieden → Offene Fragen.

## Ausnahmeabläufe

- **1a. Laufendes KI-Gespräch beim Ausschalten** (zweigt von Schritt 1 ab): Wird ausgeschaltet, während die KI gerade ein Gespräch führt, läuft dieses Gespräch **zu Ende** ([ENTSCHIEDEN Sirat 2026-09-22, „erstmal"], Mitschrift Runde 45; früher `[VORSCHLAG]` Jarvis). Erst danach greift „aus". Endet in: laufendes Gespräch abgeschlossen, danach keine neue KI-Annahme.
- **1b. Fahrer versucht zu schalten** (zweigt von Schritt 1 ab): Ohne Betriebsrecht ist Schalten nicht möglich. Endet in: Zustand unverändert; nur Inhaber/Annahme dürfen (Mitschrift Runde 11). *(Eine eigene Rolle „Koch" mit Anmeldung gibt es im Piloten nicht.)*
- **1c. Automatische Pause bei nicht erreichbarem Annahme-Gerät** (kann jederzeit auftreten, unabhängig vom Schalter): Merkt der **Server**, dass das **Annahme-Gerät nicht erreichbar** ist (z. B. Internetausfall im Laden), **pausiert er die KI-Annahme automatisch** — die KI geht ran und **sagt freundlich ab**, bis das Gerät wieder online ist; sie legt **keine** Bestellung an, die der Laden nicht sehen kann ([ENTSCHIEDEN Sirat 2026-09-22, Variante A], Mitschrift Runde 45; Ablauf in **FA-14**). Das ist **kein Schalter** und **endet von selbst**, sobald das Gerät wieder erreichbar ist. Abgrenzung: anders als bei **„aus" (von Hand)** nimmt hier **niemand** ab (das Personal ist ja offline), und anders als beim **Annahmestopp (FA-23)** ist es keine bewusste Betriebsentscheidung, sondern eine automatische Reaktion auf eine Störung. Endet in: KI pausiert und sagt ab, solange das Gerät offline ist; nimmt automatisch wieder an, sobald es online ist — keine unsichtbare Bestellung.
- **2a. Umschalten wirkt nicht auf die Rufumleitung** (zweigt von Schritt 2 ab): Wie „aus" technisch auf die Rufumleitung bei Nichtmelden wirkt (und ob „aus" wirklich sofort normal durchklingelt), hängt an **Q1 / Risikotest AP-001** → hier nur als **Abhängigkeit** vermerkt, nicht gelöst. Endet in: Verhalten bestätigt der Rufumleitungs-Test.
- **2b. Umschalten offline** (zweigt von Schritt 2 ab): Ob sich die KI-Annahme ohne Internet umschalten lässt, hängt am Zusammenspiel mit der Voice-Plattform (braucht Internet, [FEST 18]) → siehe Offene Fragen und FA-14. Endet in: siehe FA-14 / Offene Fragen.
- **KIstoerung. KI trotz „an" technisch gestört / nicht erreichbar** (kann jederzeit auftreten): Ist die KI eingeschaltet, aber technisch **nicht erreichbar** (eine der Störungen Drucker/KI/Verbindung, Runde 29), bekommt das Personal eine **Push-Meldung in der App**; diese Anzeige ist **Pflicht** ([ENTSCHIEDEN Sirat 2026-09-22], Mitschrift Runde 29 — siehe auch FA-22, FA-06, FA-14). Endet in: sichtbare Push-Störungsmeldung; das Personal kann selbst annehmen (Telefon klingelt durch).

## Darf nicht

- **Nur** Inhaber und Annahme dürfen die KI schalten (Betriebsrecht); **nicht** der Fahrer ([ENTSCHIEDEN Sirat 2026-09-18], Mitschrift Runde 11). (Eine eigene Rolle „Koch" mit Anmeldung gibt es im Piloten nicht.)
- Ist die KI **aus**, greift sie **nicht** ins Telefon ein — es klingelt normal durch ([FEST 10], [FEST 18]).
- Ist die KI **an**, geht sie **nicht** vor dem Personal ran, sondern **nur** im Overflow (wenn niemand abnimmt) ([FEST 10]).
- Die KI geht **außerhalb der Öffnungszeit nicht** ran — keine Ansage, keine Vorbestellung nach Ladenschluss; das Telefon klingelt durch wie heute ([ENTSCHIEDEN Sirat 2026-09-18], Mitschrift Runde 14).
- Der Schalter dieses Restaurants wirkt **nicht** auf ein anderes Restaurant ([FEST 4]).
- Das Umschalten ist **nicht** dasselbe wie das Buchen/Sperren des Moduls durch den Betreiber (FA-21) — hier wird ein gebuchtes Modul nur an-/ausgeschaltet, nicht geschaltet, was gebucht ist.
- „KI aus" ist **nicht** dasselbe wie der **Annahmestopp** (FA-23): Bei „KI aus" **nimmt das Personal selbst an** (Telefon klingelt durch); beim Annahmestopp **nimmt niemand** an, obwohl die KI rangeht und absagt ([ENTSCHIEDEN Sirat 2026-09-21], Mitschrift Runde 21/23). Als **vierte Variante** kommt die **Betreiber-Sperre** (FA-21) hinzu — anders als „KI aus", Annahmestopp und die automatische Pause ist sie **vom Restaurant nicht schaltbar**, sondern allein Sache des Betreibers ([ENTSCHIEDEN Sirat 2026-09-22], Mitschrift Runde 48).
- Die Umschaltung verschwindet **nicht** lautlos; sie ist als Ereignis dokumentiert ([FEST] Briefing §2.6).
- fluvo **schaltet im Piloten die Leitung nicht selbst** — der Modus/die Klingeldauer wird **über den Telefonanbieter per Tastencode** gesetzt; die App zeigt den Code nur an und fragt „Hat es geklappt?" ([ENTSCHIEDEN Sirat 2026-10-06], Mitschrift Runde 65). Direktes Schalten erst mit eigener Telefonanbindung (SIP) **nach** dem Piloten.
- Die App zeigt **keinen** anbieterfremden Code an — der Code hängt am hinterlegten **Telefonanbieter** des Restaurants (FA-20); fehlt die Angabe, kann der Code nicht sicher gewählt werden.
- Der aktive Modus („sofort/KI nimmt alles", „nach X Sek", „aus") verschwindet **nicht** aus der Anzeige — er bleibt sichtbar, damit niemand ihn vergisst.

## Regeln und Zahlen

| Regel / Anforderung | Stufe | Quelle |
|---|---|---|
| KI-Annahme jederzeit beliebig ein-/ausschaltbar (z. B. bei wenig Betrieb persönlich sprechen) | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift Runde 13 |
| Schalten ist ein **Betriebsrecht** — Annahme und Inhaber | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift Runde 11 |
| Overflow-Modus: KI geht nur ran, wenn niemand abnimmt; im MVP An/Aus-Schalter | [FEST 10] | Briefing §2 (10) |
| KI ist nur aktiv, wenn **eingeschaltet UND innerhalb der Öffnungszeit**; außerhalb klingelt das Telefon durch wie heute (keine Ansage, keine Vorbestellung nach Ladenschluss) | [ENTSCHIEDEN Sirat 2026-09-18] | Mitschrift Runde 14 |
| In einer **Pause** zwischen zwei Zeitfenstern (Mittagspause, FA-18) gilt „außerhalb der Öffnungszeit": Telefon klingelt durch, KI geht nicht ran — vorbehaltlich AP-001/Q15 | [ENTSCHIEDEN Sirat 2026-09-21] | Mitschrift Runde 22 (B16) |
| KI aus → Telefon klingelt normal durch (Fallback) | [FEST 18] | Briefing §2 (18), §5.4 |
| Laufendes KI-Gespräch läuft beim Ausschalten zu Ende („erstmal") | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift Runde 45 |
| Bei **nicht erreichbarem Annahme-Gerät** pausiert der Server die KI-Annahme **automatisch** (KI sagt ab, kein Schalter, endet von selbst); Ablauf in FA-14 | [ENTSCHIEDEN Sirat 2026-09-22, Variante A] | Mitschrift Runde 45 |
| Deutlich sichtbar, ob die KI gerade an ist | [VORSCHLAG] | Jarvis (Anzeige → K10) |
| Wirkung des Ausschaltens / der Öffnungszeit auf die Rufumleitung bei Nichtmelden | [OFFEN] Q1 | open-questions.md Q1 / Risikotest AP-001 |
| Eine technische **KI-Störung** (nicht erreichbar trotz „an") wird als **Push in der App** angezeigt; die Anzeige ist **Pflicht** (Drucker/KI/Verbindung) | [ENTSCHIEDEN Sirat 2026-09-22] | Mitschrift Runde 29 (Störungsmeldung) |
| **Klingeldauer/Modus einstellbar:** „Wann soll die KI abnehmen?" mit **nach X Sekunden** (z. B. 5/10/15/20) / **sofort** (KI nimmt alles) / **aus** (nur Personal); Wer: Inhaber und Annahme (Betriebsrecht) | [ENTSCHIEDEN Sirat 2026-10-06] | Mitschrift Runde 65 |
| Im Piloten setzt der Modus/die Klingeldauer der **Telefonanbieter per Tastencode** (`*61*…*Sek#`, `*21*…#`, `#21#`); fluvo **zeigt den Code**, übernimmt ihn per „jetzt anrufen", fragt **„Hat es geklappt?"**, **merkt** den Modus und **zeigt ihn sichtbar** an — fluvo schaltet die Leitung **nicht** selbst | [ENTSCHIEDEN Sirat 2026-10-06] | Mitschrift Runde 65 |
| Der angezeigte Code hängt am **Telefonanbieter des Restaurants** (Onboarding-Angabe, FA-20) — Codes unterscheiden sich je Anbieter | [ENTSCHIEDEN Sirat 2026-10-06] | Mitschrift Runde 65 |
| Direktes Schalten des Modus aus fluvo erst mit **eigener Telefonanbindung (SIP)** — **nicht im Piloten** | [ENTSCHIEDEN Sirat 2026-10-06] | Mitschrift Runde 65 |
| Pilot-Termin 2026-09-25: Umleitung griff nach **ca. 5 Sekunden** (Plan B, nur mit Handy geprüft; `from_number` bei der Plattform offen → AP-001 Stufe 2) | [OFFEN] Q1 | Testprotokoll AP-001, Ergebnis Termin |

## Testszenarien

| Szenario | Eingabe / Setup | Erwartetes Ergebnis | Darf nicht | Prüfung |
|---|---|---|---|---|
| FA-13-T1 · Standardfall Ausschalten | Inhaber legt Schalter auf „aus" | KI aus, Ereignis dokumentiert, Anzeige „KI aus"; Telefon klingelt bei Anruf normal | KI geht trotzdem ran; Umschaltung nicht dokumentiert | manuell am Gerät + Testanruf (hängt an AP-001) |
| FA-13-T2 · Standardfall Einschalten | Annahme legt Schalter auf „an", innerhalb der Öffnungszeit | KI an im Overflow; geht nur ran, wenn niemand abnimmt | KI geht vor dem Personal ran | manuell + Testanruf |
| FA-13-T3 · KI an, aber außerhalb der Öffnungszeit (Grenzfall) | KI eingeschaltet, Anruf nach Ladenschluss, niemand nimmt ab | Telefon klingelt durch wie heute; KI geht **nicht** ran, keine Ansage, keine Vorbestellung | KI nimmt nach Ladenschluss an oder spielt Ansage | manuell + Testanruf (hängt an AP-001) |
| FA-13-T4 · Annahme darf schalten | Angemeldet als Annahme, schaltet um | Umschaltung möglich (Betriebsrecht) | Umschaltung verweigern trotz Betriebsrecht | automatisch |
| FA-13-T5 · Fahrer darf nicht (Ausnahme) | Angemeldet als Fahrer, versucht zu schalten | Nicht möglich; Zustand unverändert | Fahrer schaltet KI | automatisch |
| FA-13-T6 · Laufendes Gespräch beim Ausschalten (Grenzfall) | KI führt gerade ein Gespräch, jemand schaltet aus | Gespräch läuft zu Ende, danach kein neuer KI-Anruf | Laufendes Gespräch bricht mitten drin ab | manuell (Testanruf) |
| FA-13-T7 · KI trotz „an" gestört (Störungsmeldung, Runde 29) | KI eingeschaltet, aber technisch nicht erreichbar | **Push-Meldung** in der App (Anzeige **Pflicht**); Personal kann selbst annehmen | Störung verschlucken; keine Anzeige | manuell + automatisch |
| FA-13-T8 · Automatische Pause bei offline-Gerät (Runde 45) | KI „an", Annahme-Gerät nicht erreichbar (Ausfall im Laden), Anruf kommt | Server pausiert die KI-Annahme automatisch; KI sagt freundlich ab; kein Schalter; nimmt nach Netz-Rückkehr von selbst wieder an (FA-14) | KI legt eine Bestellung an, die der Laden nicht sieht; Pause bleibt hängen | Testanruf + automatisch (hängt an AP-001) |
| FA-13-T9 · Umschalten offline (Grenzfall offline) | Kein Internet, Schalter umlegen | Verhalten nach FA-14 / Offene Frage; kein stiller Falschzustand | Zustand gilt fälschlich als geändert | manuell (AP-001/AP-002) |
| FA-13-T10 · Zwei-Restaurant-Fall | Restaurant A schaltet KI aus; Restaurant B `+49 30 23125 403` bleibt an | Nur A ist aus; bei B geht die KI weiter im Overflow ran | A's Schalter wirkt auf B | automatisch |
| FA-13-T11 · Klingeldauer „nach X Sekunden" wählen (Runde 65) | Inhaber/Annahme öffnet „Wann soll die KI abnehmen?", wählt „nach 15 Sekunden" | App zeigt den anbieterrichtigen Code (z. B. `*61*<Ziel>*15#`), „jetzt anrufen" übernimmt ihn, fragt „Hat es geklappt?"; nach Bestätigung ist Modus „nach 15 s" gemerkt und sichtbar angezeigt, als Ereignis dokumentiert | fluvo schaltet die Leitung selbst; Modus gilt ohne „Hat es geklappt?"-Bestätigung; Anzeige fehlt | manuell am Gerät + automatisch |
| FA-13-T12 · Modus „sofort / KI nimmt alles" (Runde 65) | Bediener wählt „sofort" | App zeigt Sofort-Umleitungs-Code (z. B. `*21*<Ziel>#`); nach Bestätigung läuft Modus „sofort", **dauerhaft sichtbar** angezeigt | „sofort" läuft, aber die Anzeige verschwindet; Code eines fremden Anbieters | manuell + automatisch |
| FA-13-T13 · Modus „aus" (nur Personal) (Runde 65) | Bediener wählt „aus" | App zeigt Abschalt-Code (z. B. `#21#`/`#61#`); nach Bestätigung nimmt nur das Personal an, Telefon klingelt durch | KI nimmt trotz „aus" weiter ab; keine Code-Anzeige | manuell + Testanruf (hängt an AP-001) |
| FA-13-T14 · Code hängt am Anbieter (Runde 65) | Restaurant A mit Anbieter „Festnetz-X", Restaurant B mit „Mobilfunk-Y"; beide wählen denselben Modus | Jede App zeigt den **anbieterrichtigen** Code (Festnetz `*61*…` vs. Mobilfunk `**61*…`); fehlt die Anbieter-Angabe, kann der Code nicht sicher gewählt werden | Für beide denselben (falschen) Code anzeigen | automatisch |

## Rückverfolgung

- **Prozessschritt:** P? „KI-Annahme an/aus schalten" (Betriebseinstellung, K2 noch offen)
- **Zustandsübergänge:** **keiner** an einer Bestellung — geschaltet wird eine Tenant-/Betriebseinstellung (Overflow-Modus), kein Bestellstatus
- **Technische Anwendungsfälle:** TU-? (Overflow-Flag setzen, **Modus/Klingeldauer merken + anbieterrichtigen Tastencode anzeigen** (Runde 65), Wirkung auf Rufumleitung/Voice-Plattform, Anzeige des Zustands; Zuordnung in K7). Abhängig von AP-001.
- **Verträge / Events:** Overflow-Modus **und gewählter Klingeldauer-Modus** (`nach_x_sek` / `sofort` / `aus`) als Teil der Entitlements/Tenant-Konfiguration ([FEST 5]); Umschaltung als Ereignis (vorläufig `tenant.ai_intake_toggled` bzw. `tenant.ai_ring_mode_set`, personenfrei, K6 noch offen)
- **Testszenarien:** FA-13-T1 … FA-13-T14 (Tabelle oben; T11–T14 aus Runde 65: Klingeldauer/Modus einstellbar über Tastencode)
- **Nachbar-Fälle:** FA-01 (KI nimmt Anruf an — nur wenn „an"), FA-03 (KI übergibt an Menschen), FA-21 (Betreiber bucht/sperrt das Modul — Abgrenzung), FA-18 (Öffnungszeiten — Verhalten außerhalb, Pausenzeiten), FA-14 (Umschalten/Betrieb ohne Internet), FA-23 (Annahmestopp — Abgrenzung: KI aus vs. niemand nimmt an), FA-20 (Telefonanbieter als Onboarding-Angabe → anbieterrichtige Codes), Risikotest AP-001 (Rufumleitung, Variante X/D5)

## Offene Fragen

> **Beantwortet (Runde 45):** Ein **gerade geführtes KI-Gespräch** läuft beim Ausschalten **zu Ende** — „aus" greift danach ([ENTSCHIEDEN Sirat 2026-09-22, „erstmal"], Mitschrift Runde 45).

> **Frage an Sirat / K10:** Wo und wie sieht das Personal **deutlich**, ob die KI gerade **an** ist (damit niemand versehentlich Anrufe verpasst oder doppelt annimmt)?

> **Frage an Risikotest AP-001 / Q1:** Wie wirkt „KI aus" technisch auf die **Rufumleitung bei Nichtmelden** — klingelt es dann sofort normal, oder braucht es einen Umweg? (open-questions.md Q1.)

> **Frage an Sirat (Klingeldauer — Standardwert Inhaber oder Annahme?):** Der **Modus-Wechsel** (nach X Sek / sofort / aus) darf wie das An/Aus durch **Inhaber und Annahme** (Betriebsrecht, Runde 11). Offen ist nur, ob der **Standardwert der Klingeldauer** darüber hinaus eine **nur vom Inhaber** änderbare Grundeinstellung sein soll (analog zu den ADR-0019-Einstellungen in FA-20, die nur der Inhaber ändert). Das Testprotokoll AP-001 (Variante X) führt „Wartezeit ändern" als **Mitarbeiter/Inhaber** — also zunächst beide; falls der Standardwert Inhaber-only sein soll, bitte ansagen. (Nicht erfunden; als Frage markiert, Mitschrift Runde 65.)

> **Frage an Sirat / Pilot (Fakt, AP-001 Stufe 2):** Beim Pilot-Termin 2026-09-25 (Plan B) griff die Umleitung nach **ca. 5 Sekunden** und die Anrufernummer kam **vollständig** an — aber **nur mit Handy** geprüft. Ob die Voice-Plattform selbst die Anrufernummer (`from_number`) genauso anzeigt, ist **noch offen** (AP-001 Stufe 2, zu Hause). Ebenfalls **nicht berichtet/offen:** kürzeste einstellbare Zeit, Besetzt-Umleitung, gleichzeitige Anrufe, der Alltag des Umschaltens (D5) und der Telefonanbieter/die Anschlussart. (open-questions.md Q1, Q4/Q15.)

## Nicht Teil dieses Anwendungsfalls

- Das **Buchen oder Sperren** des KI-Moduls und des Minutenpakets durch den Betreiber → FA-21.
- Der **Gesprächsablauf** der KI selbst → FA-01 / K4 (Gesprächsdesign).
- **Eskalation**, wenn die KI an ist, aber niemand für die Übergabe erreichbar ist → FA-03 / Q4.
- Die genaue **Wirkung auf die Rufumleitung** → Risikotest AP-001 / Q1.
- **Öffnungszeiten, Ruhetage, Urlaub** pflegen → FA-18.
- **Annahmestopp** („keine Lieferung mehr" / „gar nichts mehr") → FA-23 (eigener Fall, andere Bedeutung als „KI aus").
