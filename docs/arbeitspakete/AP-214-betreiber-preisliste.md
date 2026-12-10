# AP-214 · Betreiber-Bereich S3b: Preisliste als Fassungen

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-10 · **Zuletzt geändert:** 2026-12-10
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** Planen
- **Rang:** 5.58 — Notwendigkeit: der Vertrag (S3d) wird aus der Preisliste abgeleitet
- **Epic:** AP-205
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich die Preisliste als Fassungen mit „gültig ab“ anlegen, damit Verträge später daraus abgeleitet werden und alte Preise erhalten bleiben.

Fassungen werden nur angefügt, nie überschrieben. Zu jedem Stichtag gilt genau eine Fassung.

**Vorführung:** Im Browser zwei Fassungen mit erkennbar erfundenen Beträgen anlegen; die Seite zeigt je Stichtag die gültige. Im Terminal (`pnpm demo:betreiber:throwaway`): Ändern und Löschen weist die Datenbank ab, das Restaurant-Programm sieht nichts, das Protokoll hat genau einen Eintrag je Fassung.

## Einordnung

- **Berührt:** [FEST] Regel 5 (Stichtag-Wahl ist Code), Regel 6 (Preisliste ohne `tenant_id`, zugestimmt 2026-12-08; neu: zwei Tabellen, `architect` bestätigt) · [STACK] ADR 0069, ADR 0071 · [OFFEN] Q112
- **Business Brain:** A31 `[Entschieden]`; Seite `Preismodell fluvo`. Echte Preise stehen nie im Repo, in der Vorführung oder in Commits
- **Nicht Teil dieses Pakets:** Vertrag (S3d), Kundenliste (S3c), Freischaltung, Mindestbetrag, Rundung der Provision, Seitenleiste (AP-213)

## Abnahmekriterien

- [ ] `fluvo_operator` darf auf die Preisliste nur lesen und anfügen; ändern, löschen und leeren weist die Datenbank ab; `fluvo_app` hat kein Recht
- [ ] Beträge sind ganze Cent, der Provisionssatz ist eine Ganzzahl, Zeit in UTC
- [ ] Stichtag-Wahl: größtes „gültig ab“ bis zum Stichtag, bei gleichem Datum die zuletzt angelegte; Tests für „vor der ersten Fassung“, Grenztag, gleiches Datum
- [ ] Fassung und Protokolleintrag `operator.price_list_versioned` entstehen in einer Transaktion; scheitert das Protokoll, gibt es keine Fassung
- [ ] Wege prüfen Sitzung, Herkunft und Rechnername; GET schreibt nichts; ungültige Eingabe ergibt 400
- [ ] Seite zeigt normal, leer, Fehler und „Server nicht erreichbar“; Design-System „Fokus“, axe hell und dunkel ohne Befund
- [ ] `pnpm check:throwaway` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | zwei Tabellen ohne `tenant_id` kurz bestätigen |
| 2 | `tdd-guide`, Skill `fluvo-multi-tenant` | Tests zuerst: Rechte, Stichtag, Protokoll |
| 3 | `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard` | Datenbank und Server |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `type-design-analyzer` | Oberfläche und Schema |

## Schritte

1. Datenbank: Migration 0061 (zwei Tabellen; Nummer beim Bau gegen `main` prüfen), Anfügen, Liste, Stichtag-Wahl, Rechte-Tests.
2. Schema und Server: Zod, Umrechnung Euro-Text in Cent, drei Wege im Bereich Preisliste.
3. Oberfläche: Seite „Preisliste“ in der Bereichsdatei aus AP-213.
4. Vorführ-Abschnitt und Doku.

Reihenfolge beim Mergen: Migration 0061 vor 0062 (AP-216). Wer später mergt, erzeugt seine Migration neu, sonst überspringt das Einspiel-Werkzeug sie still.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Angefragt 2026-12-10. Die ersten beiden blockieren Schritt 1.

- Module: feste Liste im Code oder pflegbar? Empfehlung: fest, jede Fassung nennt alle Module; dazu die Modulnamen
- Genauigkeit des Provisionssatzes? Empfehlung: Hundertstel Prozent
- „Gültig ab“ in der Vergangenheit? Empfehlung: nur heute oder später; berichtigt wird über eine neue Fassung mit demselben Datum
- Einrichtungsgebühr einmal je Fassung oder je Modul? Empfehlung: einmal je Fassung
- Preise netto? Empfehlung: netto, so beschriftet
- Planfreigabe und Code-Ansage

## Ergebnis

Offen.
