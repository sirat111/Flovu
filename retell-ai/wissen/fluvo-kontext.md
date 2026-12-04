# fluvo-Kontext für den Telefon-Ablauf

Wegweiser, keine Kopie. Inhalte immer an der Quelle nachlesen. Bei Doku- und Konzeptfragen zuerst `graphify query "<Begriffe>"`.

## Im Repo

| Was | Wo |
|---|---|
| Quelle der Wahrheit, Regeln 1–10 | `docs/briefing.md`, `CLAUDE.md` |
| Telefonweg Twilio → Retell, Zuordnung, Anrufernummer | `docs/decisions/0067-telefonweg-twilio-retell.md` |
| Anrufmanager-Epic und Scheiben | `docs/arbeitspakete/AP-192-anrufmanager-ki.md`, `AP-193-voice-pruef-funktionen.md`, `AP-194-voice-entscheidungen.md` |
| Gesprächsdesign (Konzept K4) | `docs/arbeitspakete/AP-006-gespraechsdesign.md`, Skill `konzept-gespraechsdesign` |
| Voice-Bauregeln (Adapter, Function Calls, Budgets, Metering) | Skill `fluvo-voice`, Agent `voice-integrator` |
| Offene Fragen zum Telefon | `docs/open-questions.md`: Q1 (Rufnummer bei Umleitung), Q4 (Eskalation, wenn niemand abnimmt), Q5 (große Karten im Prompt), Q6 (Geocoder), Q9 (Kostenampel) und weitere — mit `grep -n "Voice\|Retell\|Telefon\|Anruf" docs/open-questions.md` |
| Ein Eingang für alle Kanäle | `packages/core` — `createOrder` und Wiederholung (Idempotenz), Preisrechnung, Varianten/Extras, Liefergebiet und Öffnungszeiten, Angebote/Kombis |
| Schemas (eine Definition je Datenform) | `packages/schemas` |
| Compliance (KI-Ansage, kein Audio, Löschung) | Skill `fluvo-compliance`, Agent `compliance-guard` |

## Im Business Brain (nur lesen, `C:\Users\sirat\Business_Brain\Business_Brain`, Einstieg `index.md`)

| Was | Seite |
|---|---|
| Sirats eigener Retell-Test (Prompt-Agent) | `outputs/fluvo/experiment/Retell-Testanleitung.md`, `wiki/sources/@Experiment KI-Telefontest.md` |
| Herkunft der KI-Architektur und Kosten | `wiki/sources/@KI-Agent Architektur & Kosten.md` |
| Twilio-Retell-Einrichtung (Stand der Anmeldung) | `outputs/fluvo/technik/Twilio-Retell Einrichtung — Anleitung.md`, `log.md` (letzte Einträge) |
| Annahmen mit Status | `wiki/syntheses/Assumptions Log.md` |
| Preise und Kostengrenzen | `wiki/syntheses/Preismodell fluvo.md` |
| MVP-Umfang | `wiki/syntheses/MVP-Scope fluvo.md`, `wiki/concepts/Entlastungs-MVP.md` |
| Rufumleitung | `wiki/syntheses/Rufnummernumleitung Deutschland — Recherche.md` |
| Recht | `wiki/syntheses/DSGVO & Regulierung Deutschland — Tiefenrecherche.md`, `outputs/fluvo/recht/Fragenkatalog Anwalt.md` |
| Der Pilot (Abläufe, Karte, Anrufe) | Piloten-Seite unter `wiki/entities/` (über `index.md` finden) |

**Vertraulich:** Geschäftszahlen, Preise des Piloten und sein Name bleiben im Business Brain. In Dateien dieses Ordners nur Größenordnungen und „der Pilot“. Annahmen mit Status `[Unvalidated]` als Vermutung kennzeichnen.

## Was die Telefon-KI nach heutigem Stand darf (aus Briefing und Skill `fluvo-voice`)

- MVP: Anruf annehmen, Bestellung aufnehmen und anlegen. Status-Auskunft, Lieferzeit-Auskunft, GPS sind später.
- Feste KI-Ansage als erster Satz (AI Act Art. 50).
- Nichts zusagen, was Geld kostet — es gibt keine Funktion dafür.
- Kein Audio, keine Aufzeichnung, kein dauerhaftes Volltranskript bei uns.
- Ziel etwa 85 % ohne Mensch, Rest Eskalation.
