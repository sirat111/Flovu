## 2026-09-18 11:35 UTC · Zweig HEAD · Sitzung ec782827
_Keine Übergabe-Notiz von heute gefunden — beim nächsten Mal /handoff ausführen._
- `?? .claude/`
- `?? .gitignore`
- `?? CLAUDE.md`
- `?? README.md`
- `?? apps/`
- `?? docs/`
- `?? packages/`
- `?? tools/`

## 2026-09-18 15:17 UTC · Zweig HEAD · Sitzung 1e6023fa
_Keine Übergabe-Notiz von heute gefunden — beim nächsten Mal /handoff ausführen._
- `?? .claude/`
- `?? .gitignore`
- `?? CLAUDE.md`
- `?? README.md`
- `?? apps/`
- `?? docs/`
- `?? packages/`
- `?? tools/`

## 2026-09-18 15:41 UTC · Zweig HEAD · Sitzung c5fea868
_Keine Übergabe-Notiz von heute gefunden — beim nächsten Mal /handoff ausführen._
- `?? .claude/`
- `?? .gitignore`
- `?? CLAUDE.md`
- `?? README.md`
- `?? apps/`
- `?? docs/`
- `?? packages/`
- `?? tools/`

## 2026-09-21 18:39 UTC · Zweig HEAD · Sitzung 2a8c5210
- `?? .claude/`
- `?? .gitignore`
- `?? CLAUDE.md`
- `?? README.md`
- `?? apps/`
- `?? docs/`
- `?? packages/`
- `?? tools/`

## 2026-09-22 11:04 UTC · Zweig HEAD · Sitzung 88710379
_Keine Übergabe-Notiz von heute gefunden — beim nächsten Mal /handoff ausführen._
- `?? .claude/`
- `?? .gitignore`
- `?? CLAUDE.md`
- `?? README.md`
- `?? apps/`
- `?? docs/`
- `?? packages/`
- `?? tools/`


## 2026-09-23 · Zweig main · Sitzung 3dfd8d3f

- Notiz: [2026-09-23-fa01-abnahme-durchstich-spur-k0-k3-k5.md](2026-09-23-fa01-abnahme-durchstich-spur-k0-k3-k5.md)
- FA-01 abgenommen (Kreuzverhör Runde 51), FA-24 neu; ADR 0014 (Durchstich-Spur), 0015 (Zustandskette Pilot, Q13 zu), 0016 (Datenklassen a/b/c); K0/K3/K5-Entwürfe dreifach gegengelesen; AP-014/015 vorgeschlagen; Design-Skills/-Agenten aus ECC; HTML-Ansicht `tools/konzept-html/`.
- Kein Commit.

## 2026-09-23 · Zweig docs/k3-k5-abnahme · Sitzung 513c7a9c

- Notiz: [2026-09-23-ap014-geruest-k3-k5-durchgang.md](2026-09-23-ap014-geruest-k3-k5-durchgang.md)
- AP-014 Monorepo-Gerüst fertig (geprüft), in main, erstmals nach GitHub gepusht; ADR 0017 (Werkzeuge); K3/K5 mit Sirat durchgegangen (Runden 53–55: delivered = Ende, ended_unpaid eigenes Ende, Tagesabschluss blockiert, Aufpreis je Extra je Größe, Standardvariante); Kreuzverhör/Abnahme K3/K5 offen.
- Commits: 23e27a5, 5f87b0d, 4178d08 (main). Konzept-Nachträge auf docs/k3-k5-abnahme nicht committet.

## 2026-10-06 · Zweig main · Sitzung 22c80b64

- Notiz: [2026-10-06-agil-kreuzverhoere-ap017.md](2026-10-06-agil-kreuzverhoere-ap017.md)
- ADR 0018 (agil, Kanban) und 0019 (anpassbar je Restaurant); Agent `code-erklaerer`; Kreuzverhöre K3, K5, FA-05/11/12/15/16/17/18 abgenommen (Runden 56–64); Pilot-Termin nachgetragen (Runde 65); AP-015 → Scheiben AP-017…024; **AP-017 fertig (geprüft)** mit Vorführung.
- Commits: 2f28fa5, a8a1f3b, a2a228f, a085401, 0633ca0 (main). AP-017-Code und Doku-Nachzüge uncommittet.

## 2026-10-06 (2) · Zweig feat/ap-018-menu-pricing · Sitzung 22c80b64

- Notiz: [2026-10-06-ap018-speisekarte-preise.md](2026-10-06-ap018-speisekarte-preise.md)
- AP-017 committet/gepusht (bc62ea8, 9f9dbf9, bade248). KI-Modus entschieden (Runde 66). ADR 0020 (core → db). AP-018 Phasen 1–5 durch (4 Prüfrunden, 226 Tests, 96 % Abdeckung, 0 Blocker) — Phase 6 wartet auf Sirats Bestätigung von Vorführung und zwei Abweichungen.
- Nachtrag: Vorführung von Sirat bestätigt, Abweichungen akzeptiert, AP-018 fertig (geprüft); Code und Doku auf Ansage committet und nach `main` gepusht.

## 2026-10-06 (3) · Zweig feat/ap-019-create-order · Sitzung c480397c

- Notiz: Übergabe-Notiz folgt am Sitzungsende (`/handoff`).
- **AP-019 (createOrder, Abholbestellung) fertig (geprüft)** — Phasen 1–6 in einer Sitzung: Plan (`planner` + `architect`), 94 neue Tests zuerst (rot), Bau, 2 Prüfrunden mit 9 Prüfläufen (1 Blocker Testlücke behoben, 0 Code-Fehler), `/verify` grün, Vorführung `pnpm demo:ap019` von Sirat bestätigt. Geliefert: Tabellen `orders`/`order_items`/`order_customer_details`/`order_counters` (Migration `0002`, RLS, append-only), `createOrder(tx, input, {now, newId})` für `pickup`/`takeaway` mit eingefrorenen Preisen und personenfreiem `order.created`; 331 Tests.
- Entscheidungen Sirat: Idempotenz „erster gewinnt"; Obergrenzen 99 Stück / 50 Positionen / 100 000 Cent Einzelpreis / 1 000 000 Cent Summe; Bestellnummer fortlaufend je Tenant. **Q35/Q36 zu.** Akzeptierte Abweichungen → Q42–Q45 (FK `order_events → orders` mit AP-022/023; Tenant-Zeit-Validierung; `is_test`; Löschweg Klasse a).
- Commit/Push auf Ansage folgt.

## 2026-10-06 (4) · Zweig feat/ap-020-delivery-zones · Sitzung c480397c

- Notiz: [2026-10-06-ap019-ap020-createorder-lieferung.md](2026-10-06-ap019-ap020-createorder-lieferung.md)
- AP-018 abgeschlossen und gepusht; **AP-019 fertig (geprüft)** (createOrder pickup/takeaway, 331 Tests, Vorführung bestätigt) und gepusht (`8d714c6`, `f1a455c`); **AP-020 Phasen 1–5** (Lieferung mit Zone/Mindestbestellwert/Öffnungszeit, 444 Tests, 2 Prüfrunden 0 Blocker) — Phase 6 wartet auf Sirats Vorführung `pnpm demo:ap020`. Entscheidungen Sirat: erster gewinnt, Obergrenzen, fortlaufende Nummer; PLZ Deutschland zuerst, Zonen „genauere gewinnt". Offen: TSE-Frage § 146a AO (unterbrochen), Liefergebühr-Steuer (S1), Zonenbezug im Beleg (Anwalt).
- `main` = `f1a455c`. AP-020 uncommittet.

## 2026-10-07 · Zweig feat/ap-021-options-surcharges · Sitzung e5dcc39a

- Notiz: [2026-10-07-ap020-abschluss-ap021-extras.md](2026-10-07-ap020-abschluss-ap021-extras.md)
- **AP-020 abgeschlossen** (Vorführung bestätigt, `30617b7`/`47c794b`, gepusht); **AP-021 (Extras, Aufpreise je Größe) fertig (geprüft)** — Plan, 22 Tests zuerst, Bau, 2 Prüfrunden (0 Blocker, 1 echter Befund: locale-abhängige Snapshot-Sortierung behoben), Phase 5 grün (253 unit + 247 db), Vorführung `pnpm demo:ap021` bestätigt; Code `39cf786`.
- Entscheidungen Sirat: `price_missing` statt 0 €, Duplikate ablehnen, max 10 Extras, Aufpreis erbt Steuersatz (S1-Frage in Q2). Kein Pilot-Stand ohne UI. AP-001/AP-002 bleiben wie sie sind.
- Nächste Scheibe: AP-022 (Zustandsmaschine).

## 2026-10-12 · Zweig feat/ap-024-business-day-closing · Sitzung eec22693

- Notiz: [2026-10-12-ap024-tagesabschluss-abschluss.md](2026-10-12-ap024-tagesabschluss-abschluss.md)
- **AP-024 fertig (geprüft)** — Vorführung bestätigt, 530 unit + 447 db, Code `936dcd0`, Doku `a6b8d19`, **`main` fast-forward + Push**. **AP-025 WhatsApp-Klär-AP**: ADR-0024-Entwurf (Abgleich Vault-Konzept ↔ Kern, 7 Scheiben, Q51–Q67 Kandidaten), 2 Wächter-Runden eingearbeitet, dann **pausiert** auf Sirats Ansage (Gewerbe wird selbst angemeldet). **K0 Architekturbild abgenommen** (1 Runde; Roadmap Schritt 0 fertig). AP-001 Teilergebnis: Anrufernummer kommt an. Doku `b6e6bed` gepusht.
- Offen: AP-025-Entscheidungen a–d, Druckgerät (AP-002), Rollenbindung HTTP-Grenze (Q11/Q40), Pilot-Feedback. Vorschlag nächste Sitzung: K9 Rollen → HTTP-Grenze.

## 2026-10-13 · Zweig feat/ap-026-http-grenze-anmeldung · Sitzung ac0b908e

- Notiz: [2026-10-13-ap026-http-grenze.md](2026-10-13-ap026-http-grenze.md)
- **AP-026 fertig (geprüft)** — erste HTTP-Grenze (`apps/api`): Geräteregistrierung, PIN-Anmeldung am registrierten Gerät, Sitzung als Cookie, `tenant`/`role`/`actor` nur aus der Sitzung (Q40 für die gebauten Routen beantwortet, Q11 teilweise); Migration `0008` mit `users`/`devices`/`auth_sessions`/`auth_attempts` und RLS-Lookup-Modus; **ADR 0025** angenommen (alle Empfehlungen, Sirat). 538 unit + 568 db; zwei Prüfrunden 0 Blocker; Vorführung `pnpm demo:ap026` bestätigt. Doku-Commit `28b30bd` auf `main` gepusht; AP-026 committet: Code `c7896d7`, Doku `daed6bd`, Zweig gepusht; Merge nach `main` offen.
- Offen: Commit-Ansage, `.env.example` (Hook), Q52 (Sentry/Rate-Limit vor Deployment), Anwalt (Auth-Ereignisse im Trail), nächste Scheibe (Vorschlag: Inhaber-E-Mail-Login oder erste Annahme-Oberfläche).
