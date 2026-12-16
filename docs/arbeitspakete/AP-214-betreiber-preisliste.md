# AP-214 · Betreiber-Bereich S3b: Preisliste als Fassungen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-10 · **Zuletzt geändert:** 2026-12-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-16
- **Phase:** —
- **Rang:** 5.58 — Notwendigkeit: der Vertrag (S3d) wird aus der Preisliste abgeleitet
- **Epic:** AP-205
- **In Arbeit seit:** 2026-12-16 · **Fertig am:** 2026-12-16

## Ziel

> Als Betreiber will ich die Preisliste als Fassungen mit „gültig ab“ anlegen, damit Verträge später daraus abgeleitet werden und alte Preise erhalten bleiben.

Fassungen werden nur angefügt, nie überschrieben. Zu jedem Stichtag gilt genau eine Fassung.

**Vorführung:** Im Browser zwei Fassungen mit erkennbar erfundenen Beträgen anlegen; die Seite zeigt je Stichtag die gültige. Im Terminal (`pnpm demo:betreiber:throwaway`): Ändern und Löschen weist die Datenbank ab, das Restaurant-Programm sieht nichts, das Protokoll hat genau einen Eintrag je Fassung.

## Einordnung

- **Berührt:** [FEST] Regel 5 (Stichtag-Wahl ist Code), Regel 6 (Preisliste ohne `tenant_id`, zugestimmt 2026-12-08; `architect` 2026-12-16: deckt die Preisliste ab, eine Tabelle mit einer Pflichtspalte je Modul statt zwei) · [STACK] ADR 0069, ADR 0071 · [OFFEN] Q112
- **Business Brain:** A31 `[Entschieden]`; Seite `Preismodell fluvo`. Echte Preise stehen nie im Repo, in der Vorführung oder in Commits
- **Nicht Teil dieses Pakets:** Vertrag (S3d), Kundenliste (S3c), Freischaltung, Mindestbetrag, Rundung der Provision, Seitenleiste (AP-213)

## Abnahmekriterien

- [x] `fluvo_operator` darf auf die Preisliste nur lesen und anfügen; ändern, löschen und leeren weist die Datenbank ab; `fluvo_app` hat kein Recht
- [x] Beträge sind ganze Cent, der Provisionssatz ist eine Ganzzahl, Zeit in UTC
- [x] Stichtag-Wahl: größtes „gültig ab“ bis zum Stichtag, bei gleichem Datum die zuletzt angelegte; Tests für „vor der ersten Fassung“, Grenztag, gleiches Datum
- [x] Fassung und Protokolleintrag `operator.price_list_versioned` entstehen in einer Transaktion; scheitert das Protokoll, gibt es keine Fassung
- [x] Wege prüfen Sitzung, Herkunft und Rechnername; GET schreibt nichts; ungültige Eingabe ergibt 400
- [x] Seite zeigt normal, leer, Fehler und „Server nicht erreichbar“; Design-System „Fokus“, axe hell und dunkel ohne Befund
- [x] `pnpm check:throwaway` grün (2026-12-16, ein Durchgang)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Tabelle ohne `tenant_id` kurz bestätigen |
| 2 | `tdd-guide`, Skill `fluvo-multi-tenant` | Tests zuerst: Rechte, Stichtag, Protokoll |
| 3 | `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard` | Datenbank und Server |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `type-design-analyzer` | Oberfläche und Schema |

## Schritte

1. Datenbank: Migration 0066 (eine Tabelle; nächste freie Nummer, geprüft 2026-12-16), Anfügen, Liste, Stichtag-Wahl, Rechte-Tests.
2. Schema und Server: Zod, Umrechnung Euro-Text in Cent, drei Wege im Bereich Preisliste.
3. Oberfläche: Seite „Preisliste“ in der Bereichsdatei aus AP-213.
4. Vorführ-Abschnitt und Doku.

Reihenfolge beim Mergen: AP-216 braucht vermutlich dieselbe Nummer. Wer später mergt, erzeugt seine Migration neu, sonst überspringt das Einspiel-Werkzeug sie still.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-16
- [x] 2 · Testen zuerst — rot, weil Tabelle, Module und Seite fehlten; danach mit eingebauten Fehlern gegengeprüft. Der Browser-Test entstand nach der Umsetzung und war nie rot
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard`, `type-design-analyzer`, `react-reviewer`, `a11y-architect` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün, Browser-Test der Preisliste grün, keine Geheimnisse und nur erfundene Beträge im Diff
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-16; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Entschieden von Sirat am 2026-12-16, alles nach Empfehlung:

- Module: feste Liste im Code, jede Fassung nennt alle — Basis, Küchenmanager, Weitere Küchenstation, Fahrermanager, Website, KI-Telefon, WhatsApp; ein Monatspreis von 0 ist erlaubt
- Provisionssatz: in Hundertstel Prozent, ein Satz je Fassung, für beide KI-Kanäle gleich
- „Gültig ab“: nur heute oder später, nach deutscher Zeit; berichtigt wird über eine neue Fassung mit demselben Datum
- Einrichtungsgebühr: einmal je Fassung
- Preise: netto, so beschriftet
- Planfreigabe und Code-Ansage: erteilt

## Ergebnis

Gebaut: Tabelle `operator_price_list_versions` (Migration 0066), drei Wege unter `/api/operator/price-list`, Seite „Preisliste“ mit Übersicht, Einzelansicht und Formular, Vorführ-Schritte 73 bis 75. Entscheidungen stehen im Nachtrag zu [ADR 0069](../decisions/0069-betreiber-bereich-abrechnung-und-provision.md).

**Offen:**

- Ein vertipptes „Gültig ab“ in ferner Zukunft wird angenommen und bleibt in der Liste; wirksam wird es erst an diesem Tag
- Die Erfolgsmeldung wird Vorlesern so dringend angesagt wie ein Fehler; die ruhige Ansage reicht die Hülle den Seiten noch nicht durch
- Abdeckung für Datenbank und Server nicht in Prozent gemessen (das Wegwerf-Werkzeug lässt es nicht zu); Oberfläche und Schema: alle Zeilen
- Nicht geprüft: Vorleser von Hand, echtes Windows-Kontrastdesign, 200 % Zoom, andere Browser als Chromium
- `pnpm audit --prod` meldet eine mittlere Lücke in `semver` (über `fastify`), nicht aus diesem Paket
