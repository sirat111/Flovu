# AP-220 · Anrufmanager KI V12: Kombi-Angebote am Telefon

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-12 · **Zuletzt geändert:** 2026-12-14
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 2
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-11/12
- **Phase:** Sichern
- **Rang:** 2.99564 — Nutzen: am Telefon derselbe Kombi-Preis wie im Laden
- **Epic:** AP-192
- **In Arbeit seit:** 2026-12-12 · **Fertig am:** 2026-12-14

## Ziel

> Als Anrufer will ich Kombi-Angebote am Telefon bestellen können, damit ich denselben Preis bekomme wie im Laden.

`combo_not_allowed` fällt für die Akteur-Art `voice` weg: Eine Kombi ist ein Kartenpreis, kein Rabatt. Die KI nennt nur die `offer_id`; welche Positionen dazugehören und was das kostet, entscheidet der Server auf demselben Weg wie die Annahme. Passt eine Bestellung zufällig in eine Kombi und spart der Gast damit, weist die KI einmal je Anruf darauf hin. Die Zusammenfassung nennt die Kombi. Die Retell-Vorlage bekommt Argumente, Knoten und Texte dafür (Version 4), nur im Repo.

**Vorführung** (nur bei Code): In `pnpm demo` (Abschnitt Telefonbestellung) bestellt die KI ein Angebot und bekommt in einem zweiten Anruf den Hinweis darauf; Sirat hört beide Zusammenfassungen und sieht die Bestellung mit Kombi-Preis.

## Einordnung

- **Berührt:** [FEST] Regeln 3 und 5 (ein Eingang, Preise nur vom Server) — eingehalten, nicht geändert · [STACK] Retell hinter `VoiceProvider` · [OFFEN] nichts
- **Business Brain:** keine Zahl nötig; Inhalt aus der Studio-Übergabe (`retell-ai/flow/bestellung/funktionen.md` §6 K8; Entscheidungen E13, E23)
- **Nicht Teil dieses Pakets:** Rückruf-Zettel und Übergabe an einen Menschen (V5), Gesprächsende und tägliche Läufe (V11), `phone_key` (V9), Wunschpizza (V13), Aufzählen aller Angebote auf Nachfrage, Hochladen zu Retell

## Abnahmekriterien

- [x] Eine Kombi über die Akteur-Art `voice` ist erlaubt; System, Gerät und fehlender Akteur bekommen weiter `combo_not_allowed`
- [x] Die KI nennt nur die `offer_id`; der Server ordnet die Positionen zu, teilt Mengen auf und rechnet wie die Annahme
- [x] Unbekannte, fremde, entfernte oder heute nicht geltende `offer_id` ergibt kein Angebot zum Bestätigen und keinen falschen Preis
- [x] Zwei-Tenant-Test: Kombis eines anderen Restaurants werden weder gefunden noch angenommen noch vorgeschlagen
- [x] Kombi-Hinweis höchstens einmal je Anruf, nur bei echter Ersparnis (dieselbe Regel wie der Vorschlag der Annahme), gemerkt am Gespräch des Servers
- [x] Ja auf den Hinweis ergibt die Kombi, Nein die Bestellung ohne; eine Wiederholung legt keine zweite Bestellung an
- [x] Die Zusammenfassung nennt die Kombi mit ihren Gerichten und bleibt in der Längengrenze
- [x] Vorlage Version 4: Argumente, Knoten und Texte; Prüfliste und Kanten-Prüfstand decken sie ab; Nachträge in ADR 0065 und ADR 0068
- [x] `pnpm check:throwaway` grün, Telefon-Vorführungen grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + Skills `fluvo-voice`, `fluvo-core-domain` | Plan in Schritten |
| 2 | Umsetzung im TDD-Ablauf | Tests zuerst, dann Bau |
| 3 | `code-reviewer`, `voice-integrator`, `tenant-isolation-guard`, `security-reviewer`, `type-design-analyzer` | unabhängige Prüfung ohne Vorwissen |

## Schritte

1. Kern: Akteur-Regel, Zuordnung einer gewünschten Kombi, Hinweis einmal je Gespräch, Kombi-Name in der Artikelprüfung.
2. Voice: Argumente, Ergebnisse, Sätze, Zusammenfassung mit Kombi.
3. Vorlage Version 4 mit Prüfliste und Kanten-Prüfstand.
4. Vorführung erweitern, Nachträge ADR 0065 und 0068, `pnpm check:throwaway`, Pull Request.

## Arbeitszyklus

- [x] 1 · Planen — **Abkürzung:** Planfreigabe pauschal durch Sirats Ansagen vom 2026-12-11 („mach weiter mit den anderen Paketen …“) und 2026-12-12 („weiter gehts“), Inhalt aus der von Sirat freigegebenen Studio-Übergabe (2026-12-04)
- [x] 2 · Testen zuerst — Zuordnung, Hinweis, Zusammenfassung, Vorlage und Prüfliste
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — fünf Prüfer ohne Vorwissen, Blocker: keine; wichtige Funde behoben
- [x] 5 · Verifizieren — `pnpm check:throwaway`, Telefon-Vorführungen
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-14 (Konsolen-Vorführung auf `main`, ohne echtes Gespräch und ohne Tablet)

## Braucht von Sirat

- Vorführung (Phase 6) und Merge des Pull Requests.
- Ja oder Nein zu den neuen Sätzen des Servers: „Das Angebot gilt gerade leider nicht. Möchten Sie die Gerichte trotzdem?“ · „Für das Angebot fehlt noch ein Gericht. Was möchten Sie dazu?“ · „Dazu gibt es mehrere Angebote. Welches genau?“ · Zusammenfassung „Angebot … mit …, dazu …“. **Ja (Sirat 2026-12-14)**, mit einer Änderung: „Das Angebot gilt gerade leider nicht. Möchten Sie die Gerichte **zum normalen Preis**?“ → [AP-227](AP-227-voice-gerichtsuche.md).
- Soll ein ausdrücklich gewünschtes Angebot gelten, wenn ein Tagespreis gerade günstiger ist? Gebaut wie in der Annahme: Es gilt. **Bleibt so (Sirat 2026-12-14).**
- Angebot zwischen Vorlesen und Ja abgeschaltet: nichts anlegen, Übergabe an einen Menschen. **Bleibt so (Sirat 2026-12-14).**

## Ergebnis

Der Gast kann ein Angebot beim Namen bestellen oder einmal je Anruf darauf hingewiesen werden; Zuordnung, Preis und Ersparnis kommen vom Server. Keine Migration, nichts zu Retell hochgeladen.

- Funde der Prüfung, behoben: inklusive Beläge fehlten beim Vorlesen; ein „Ja“ konnte weniger Kombis ergeben als angesagt; ein zurückgenommenes Angebot konnte über ein falsches „ja“ zurückkommen; Lücken der Prüfliste rund um den Hinweis.
- Abweichung vom Studio: `combo_answer` statt `accepted_offer_id` (ADR 0068, Nachtrag).
- **Nicht geprüft** (erst im Web-Call): wie Retell die Kanten in Worten am Extraktionsknoten wertet und wie das Modell ein genanntes Angebot abfragt.
- **Rest:** Die Suche nach der besten Kombi dauert bei sehr vielen Kombis und sehr großen Bestellungen spürbar (gemessen 0,2 s bei 50 üblichen Kombis und 50 Positionen); eine Obergrenze je Restaurant gibt es nicht.
