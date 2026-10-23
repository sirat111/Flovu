# Konzept fluvo — Artefakt-Landkarte

Stand: 2026-10-23 · Gepflegt von **Jarvis** und `requirements-engineer` · Aufbau angelehnt an Sirats Advansure-Konzept, erweitert um das, was fluvo zusätzlich braucht (Zustandsmodell, Gesprächsdesign, Datenklassen, Ausfälle).

**Zweck:** Hier steht, *was* gebaut wird — so genau, dass man danach bauen und testen kann. Konzipiert wird zuerst nur der **Piloten-Durchstich**: Anruf → Bestellung → Bon (plus Übergabe am Tresen; fluvo kassiert nicht, ADR [0033](../decisions/0033-fluvo-kassiert-vorerst-nicht.md)). Seit 2026-09-23 (ADR [0014](../decisions/0014-vorgehen-durchstich-spur.md)) entstehen die Artefakte **fallweise nebenbei zum Code** statt K1–K11 vollständig vorab: Architekturbild, K5-Ausschnitt und K3 stehen vor dem ersten Kern-Code, K2/K8/K9/K10/K11 bleiben dünn und wachsen mit dem Code. Der **Fahrer-Teil** kommt nach dem ersten Piloten als eigene App (ADR 0008, 2026-09-21); Küche, Website und Abrechnung folgen, wenn sie dran sind.

**Arbeiten:** `/konzept` zeigt den Stand und setzt am nächsten Artefakt an. `/council <Frage>` holt vier Stimmen zu einer offenen Entscheidung. Alles entsteht im Gespräch mit Sirat — nichts wird erfunden. Abgenommen werden in der Durchstich-Spur nur die K1-Durchstich-Fälle, K3 und der K5-Ausschnitt.

**Status:** `leer` → `Entwurf` → `mit Sirat durchgegangen` → `abgenommen` (nur nach Kreuzverhör und Sirats Ja; erstmals erreicht von FA-01 am 2026-09-23)

## Artefakte

Die Nummern K0–K11 geben die Gliederung, **nicht** die Arbeitsreihenfolge: Seit ADR [0014](../decisions/0014-vorgehen-durchstich-spur.md) entstehen die Artefakte fallweise nebenbei zum Code (Durchstich-Spur). Vor dem ersten Kern-Code standen Architekturbild (K0), K5-Ausschnitt und K3; K2/K8/K9/K10/K11 bleiben dünn und wachsen mit dem Code.

| ID | Artefakt | Ort | Status | Paket | Entspricht Advansure |
|---|---|---|---|---|---|
| K0 | Architekturbild mit Technologie- und Skalierungsaussage | [modelle/architektur.md](modelle/architektur.md) | **abgenommen (2026-10-12, Sirat)** | — | Briefing §4/§5 |
| K1 | Fachliche Anwendungsfälle (FA-xx) mit Testszenarien | [anwendungsfaelle/](anwendungsfaelle/) | **Durchstich-Fälle abgenommen** (FA-01, 05, 11, 12, 15, 16, 17, 18); übrige Fälle Entwurf, wachsen mit dem Code. Rückverfolgung je FA-Datei, Gesprächsverlauf in der [Mitschrift](../archiv/_gespraechsnotizen-K1.md) | AP-003 | 2.2 + 2.7.1 |
| K2 | Prozessmodell: Gesamtprozess + Sub-Prozess KI-Gespräch | [modelle/](modelle/) | leer | AP-004 | 2.3 |
| K3 | Zustandsmodell der Bestellung mit Übergangstabelle | [modelle/zustand-bestellung.md](modelle/zustand-bestellung.md) | **abgenommen (2026-10-06, Sirat)** — Vorbehalte Q3 (fiskalisch) und FA-01 9b („Rückruf nötig"); im Code: Übergangstabelle `order-transitions` | AP-005 | — (neu) |
| K4 | Gesprächsdesign der KI: Fluss, Function Calls, Eskalation, Verbote, Testanrufe | `gespraech/` (entsteht mit K4) | leer | AP-006 | — (neu) |
| K5 | Datenmodell (ER) + Datenwörterbuch mit DSGVO/GoBD-Klasse | [modelle/er-durchstich.md](modelle/er-durchstich.md), [vertraege/datenwoerterbuch.md](vertraege/datenwoerterbuch.md) | **abgenommen (2026-10-06, Sirat)** — Vorbehalte S1 (brutto + `tax_cents`), Q2, A1–A6 (Löschfristen), A4 (Gesundheitsdaten im Notizfeld). Für gebaute Tabellen sind Migrationen und `packages/schemas` maßgeblich; Kassen-Fakten liegen in `order_collections` (Migration 0007), nicht an `orders` | AP-007 | — (neu) |
| K6 | Verträge: Kern-Befehle, Ereignis-Katalog, API, Webhooks | [vertraege/](vertraege/) | dünn — wächst mit dem Code: maßgeblich sind die Zod-Schemas in `packages/schemas` (u. a. `http/`); was die Lesewege der Annahme herausgeben, steht knapp im [Datenwörterbuch](vertraege/datenwoerterbuch.md) (Stand 2026-10-23, AP-072) | AP-008 | 2.4 (verbindlicher) |
| K7 | Technische Anwendungsfälle (TU-xx) mit Testszenarien | [anwendungsfaelle/](anwendungsfaelle/) | leer | AP-009 | 2.4 + 2.7.2 |
| K8 | Nicht-funktionale Anforderungen mit Zahlen | [vertraege/nfa.md](vertraege/) | leer | AP-010 | — (neu) |
| K9 | Kontext- und Datenfluss, Ausfall-Tabelle, Rollen und Rechte | [modelle/](modelle/), [vertraege/](vertraege/) | leer | AP-011 | 2.5 |
| K10 | Oberflächen: Wireframes Annahme · Fahrer · Admin, Bon-Layout | [oberflaechen/](oberflaechen/) | Design-System „Fokus" gewählt (ADR 0032); Prototyp aller Oberflächen in Arbeit ([AP-038](../arbeitspakete/AP-038-prototyp-oberflaechen.md)); Tokens in `oberflaechen/design-system/tokens.css`; wächst mit dem Code — gebaut in `apps/web-staff`: Anmelden, Übersicht, Heute (Stand 2026-10-23) | AP-037 | — (neu) |
| K11 | Pilot-Erfolgskriterien und MVP-Schnitt | [pilot.md](.) | leer | AP-013 | 1.3 + 3.2 |

Bereits vorhanden und **nicht** neu zu schreiben: Problem, Lösung, Zielgruppe, feste Entscheidungen, Tech-Stack → [../briefing.md](../briefing.md). Das Architekturbild fasst K0 als Durchstich-Entwurf aus Briefing §4/§5 zusammen. Offene Entscheidungen → [../open-questions.md](../open-questions.md).

Parallel, außerhalb dieses Ordners: die zwei Risikotests AP-001 (Rufumleitung) und AP-002 (Drucker). Ihr Ergebnis verändert K1, K4 und K9 — nicht aufschieben.

Rechtliches vor dem **Pilot** (nicht vor dem ersten Code): AVV, Verarbeitungsverzeichnis, DSFA, Löschkonzept mit Fristen. K5 und K9 liefern dafür die Grundlage.

## Vorschlag: fachliche Anwendungsfälle für den Piloten

Stand nach dem Gespräch mit Sirat vom 2026-09-18 (Mitschrift: [archiv/_gespraechsnotizen-K1.md](../archiv/_gespraechsnotizen-K1.md)). Schnitt von Sirat am 2026-09-18 bestätigt.

Drei **Bestellarten**: Lieferung · Abholung nach Anruf · Mitnehmen (Kunde kommt ohne Anruf). „Hier essen" (Gastraum) ist für den Piloten **gestrichen** und läuft über die **bestehende Kasse** des Piloten ([ENTSCHIEDEN Sirat 2026-09-22]). Kein Küchendisplay im Schnitt; ein Bon je Bestellung — bei **Lieferung zwei Exemplare** (eines bleibt an der Annahme, eines geht mit dem Fahrer zum Kunden; ADR 0008).

| ID | Titel | Akteur | Status |
|---|---|---|---|
| FA-01 | KI nimmt Anruf an und Bestellung auf (Lieferung, Abholung, Vorbestellung) | Anrufer, KI-Assistent | **abgenommen** (Sirat, 2026-09-23) |
| FA-02 | Stammkunde ruft an | Anrufer, KI-Assistent | Entwurf — abhängig von AP-001/Q1 bzw. Q4, nach dem Test nachziehen |
| FA-03 | KI übergibt an einen Menschen (Eskalation, auch Änderungs-/Stornowunsch) | Anrufer, KI-Assistent, Annahme | Entwurf — abhängig von AP-001/Q1 bzw. Q4, nach dem Test nachziehen |
| FA-04 | Anrufer bricht vor der Bestätigung ab | Anrufer | Entwurf — abhängig von AP-001/Q1 bzw. Q4, nach dem Test nachziehen |
| FA-05 | Bestellung von Hand annehmen (alle drei Bestellarten) | Annahme | **abgenommen** (Sirat, 2026-10-06) |
| FA-06 | Bon wird gedruckt — und was passiert, wenn nicht (mit/ohne Fahrer-QR) | Annahme, Koch | mit Sirat durchgegangen 2026-09-22 |
| FA-07 | Bestellung durch die Küche führen (ohne Küchendisplay: über die Annahme) | Annahme, Koch | entfällt im Piloten (keine Küchen-Status, Sirat 2026-09-18) — ID reserviert |
| FA-08 | Fahrer scannt, liefert aus und kassiert (mehrere je Tour, Scan lösen) | Fahrer | Entwurf — **zurückgestellt** (Fahrer-Teil nach dem ersten Piloten, ADR 0008) |
| FA-09 | Kunde nicht angetroffen / Adresse falsch | Fahrer, Annahme | Entwurf — **zurückgestellt** (ADR 0008) |
| FA-10 | Kassensturz des Fahrers am Schichtende | Fahrer, Inhaber | Entwurf — **zurückgestellt** (ADR 0008) |
| FA-11 | Bestellung ändern oder stornieren | Annahme, Inhaber | **abgenommen** (Sirat, 2026-10-06); Vorbehalt Q3 |
| FA-12 | Speisekarte und Preise pflegen (Entfernen = Archivieren, „momentan aus", Allergene mit Warnung) | Inhaber, Annahme | **abgenommen** (Sirat, 2026-10-06) |
| FA-13 | KI-Annahme ein- und ausschalten (Overflow) | Inhaber, Annahme | mit Sirat durchgegangen 2026-09-22 |
| FA-14 | Internet fällt im Laden aus | Annahme | mit Sirat durchgegangen 2026-09-22 |
| FA-15 | Bestellung wird abgeholt bzw. vor Ort übergeben | Annahme, Kunde | **abgenommen** (Sirat, 2026-10-06); **Nachtrag ADR 0033 (2026-10-18): fluvo kassiert nicht — Geld/Gutschein raus, Übergabe bleibt als Statuswechsel**; Vorbehalt Q2 |
| FA-16 | Abschluss je Mitarbeiter und Tagesabschluss | Annahme, Inhaber | **abgenommen** (Sirat, 2026-10-06); **Nachtrag ADR 0033 (2026-10-18): Abschluss je Mitarbeiter ruht, Tagesabschluss bleibt als Tor ohne Geld**; Vorbehalt Q2 |
| FA-17 | Lieferzonen mit Lieferzeit einstellen | Inhaber, Annahme | **abgenommen** (Sirat, 2026-10-06) |
| FA-18 | Öffnungszeiten, Ruhetage und Urlaub pflegen | Inhaber, Annahme | **abgenommen** (Sirat, 2026-10-06) |
| FA-19 | Schicht beginnen (Annahme-Person meldet sich am Tablet an) | Annahme | mit Sirat durchgegangen 2026-09-22; **Nachtrag ADR 0033 (2026-10-18): Schicht ruht (fluvo kassiert nicht); Geräte-Anmeldung/Personenzuordnung bleibt** |
| FA-20 | Restaurant aufnehmen (Onboarding) | Betreiber | mit Sirat durchgegangen 2026-09-22 (Reihenfolge zu bestätigen) |
| FA-21 | Module und Paket eines Restaurants schalten | Betreiber | mit Sirat durchgegangen 2026-09-22 |
| FA-22 | Gesundheitszustand der Restaurants überwachen (ohne Einsicht in Bestellungen) | Betreiber | mit Sirat durchgegangen 2026-09-22 |
| FA-23 | Annahmestopp („keine Lieferung mehr" / „gar nichts mehr") | Annahme, Inhaber | mit Sirat durchgegangen 2026-09-22 |
| FA-24 | Bekannte Lieferorte pflegen und nutzen | Inhaber, Annahme, KI-Assistent | Entwurf — mit Sirat noch nicht einzeln durchgegangen |

## Rückverfolgung

Die Rückverfolgung (FA → Prozessschritt → Zustandsübergänge → TU → Verträge/Events → Testszenarien) wird nicht mehr zentral als Tabelle geführt, sondern steht je Fall im jeweiligen FA-Artefakt (Abschnitt „Rückverfolgung", z. B. in FA-11 nach der Code-Realisierung AP-023). So hat jede Verknüpfung genau einen Ort.
