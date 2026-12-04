# Übergabe an den Bau · Bestell-KI (Phase 9)

Abgleich des Studio-Ergebnisses mit dem Epic [AP-192](../../../docs/arbeitspakete/AP-192-anrufmanager-ki.md), Stand 2026-12-04.
Grundlage: `funktionen.md` (K1–K38, §8), `entscheidungen.md` (E1–E30), AP-192/AP-202/AP-203 und ADR 0068 aus dem
Arbeitsordner der Telefon-KI-Sitzung (dort aktueller als `main`).

**Richtung ab V3a:** Das Repo ist die eine Quelle (Vorlage in `providers/retell/template/`, ADR 0068). `retell-ai/`
bleibt Prüfstand: Änderungen am Ablauf entstehen hier, gehen per Scheibe ins Repo, nie umgekehrt per Hand.

## 1. Scheiben in Reihenfolge

| # | Scheibe | Kern-Punkte (`funktionen.md` §6) | Stand |
|---|---|---|---|
| 1 | V3a Vorlage und Namensliste | K22-Teil, K24-Teil | in Arbeit (AP-202) |
| 2 | V3b Einrichtung zu Retell, Abgleich | K19, K30-Teil | geplant (AP-203) |
| 3 | V4 Angebot und Anlegen | K9, K10, K11, K12, K12a, K15, K16, K17, K32 | geplant, ohne AP |
| 4 | V5 Rückruf-Zettel | K13, K26, K4, **K20, K21** (fehlen im Story-Satz) | geplant, ohne AP |
| 5 | **neu** Ortsvorwahl `phone_key` | K5 | Lücke |
| 6 | **neu** V3c Webhook vor dem Abheben (a) und Notfall-Agent (b) | K1, K2, K3, K22-Notfall, K25, K28, K31 | Lücke (in AP-202 als „eigene Scheibe“ genannt) |
| 7 | **neu** Sperrliste mit Tablet-Knopf | K38 | Lücke |
| 8 | V6 KI an/aus | K3-Teil | geplant |
| 9 | **neu** Nach dem Anruf, Nachkontrolle | K14, K29, K30, K33, K34 | Lücke, Pflicht vor echten Anrufen |
| 10 | V8 Extras und „ohne“ | K6, K23 | geplant |
| 11 | **neu** Kombis für die KI | K8 | Lücke |
| 12 | **neu** Wunschpizza | K7 | Lücke |
| 13 | V7 zehn Testanrufe | Abnahme mit `faelle.mjs` als Testsatz | geplant |

Einrichtung ohne Code (K27 Twilio-Trunk, K35–K37 Retell-Konto) läuft daneben, nur mit Sirats Ja.

**Erster Stand für den Piloten (ADR 0018):** nach 2 und 3 — Web-Call-Bestellung erscheint mit „· KI“ in der Annahme,
Bon kommt, Summe vom Server. Für echte Anrufe zusätzlich 4–6, 8, 9 und die Einrichtung.

## 2. ADR-Bedarf

| ADR | Inhalt |
|---|---|
| neu „Angebot und Zettel“ | `quote_id` kanalneutral, Rückruf-Zettel im Kern (K10–K13, K15) |
| 0067 annehmen und nachziehen | Status noch „vorgeschlagen“; Durchstellen kalt per SIP REFER (E6), Zuordnung über Agent-ID (E20/E22) |
| Nachtrag 0066 | Ortsvorwahl beim Schreiben, genauer Treffer (E16, K5) |
| Nachtrag 0065 | Kombi für Akteur `voice` (E13, K8) |
| neu Wunschpizza | günstigster Weg, Server ordnet zu (E18, K7) |
| Nachtrag 0060 | neue Fehlerarten und Tagessummen (K18, K34) |

**Nummernkonflikt:** Zwei verschiedene ADR 0068 in zwei Arbeitsordnern (Telefon-KI-Vorlage, Betreiber-Bereich). Wer
später nach `main` kommt, nimmt die nächste freie Nummer.

## 3. Nachzuziehen in AP-202 / ADR 0068

E9 ist entschieden (E30): Stimme `cartesia-Lina`, gpt-4.1, Höchstdauer 10/2 min, 5 gleichzeitige Anrufe. AP-202 und
ADR 0068 führen E9 noch als offen. Weiter gilt: E29 korrigiert (Adresse ab „liefern“), E26 Sperre.
