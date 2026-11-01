# Roadmap

Stand: 2026-11-01 · Quelle: [briefing.md](briefing.md) §7 · Gepflegt vom Agenten `doc-updater`.

Ziel ist ein dünner Durchstich für den Piloten: **Anruf → Bestellung → gedruckter Bon.** Diese Datei zeigt nur die **Reihenfolge der Stufen**. Status und Ergebnis je Arbeitspaket stehen ausschließlich in der AP-Datei und als eine Zeile in der [AP-Übersicht](arbeitspakete/README.md); der Stand der Konzept-Artefakte in [konzept/README.md](konzept/README.md).

Vorgehen: Durchstich-Spur ([ADR 0014](decisions/0014-vorgehen-durchstich-spur.md)) — Konzept wächst mit dem Code, Kern-Qualität von Anfang an voll, Code je Stufe nur auf Sirats Ansage. Arbeitsweise: Kanban mit kleinen Scheiben ([ADR 0018](decisions/0018-agiles-arbeiten-kanban-review.md)).

Status-Werte: `offen` · `als Nächstes` · `in Arbeit` · `fertig (geprüft)` · `blockiert`

## Risikotests

Beide können die Architektur kippen und laufen parallel zur Spur.

| # | Test | Status | Kurzstand |
|---|---|---|---|
| R1 | Rufumleitung am Pilot-Anschluss ([AP-001](arbeitspakete/AP-001-rufumleitung-test.md)) | freigegeben | Anrufernummer kommt an; offen: Klingeldauer, „besetzt", Anschlussart (Q1) |
| R2 | Bon-Druck: Gerätetest Star TSP143IV über CloudPRNT ([AP-002](arbeitspakete/AP-002-drucker-test.md)) | freigegeben | Druckweg entschieden 2026-10-26 ([ADR 0039](decisions/0039-druckweg-star-tsp143iv-cloudprnt.md)): Star CloudPRNT, Druck am Android-Handgerät verworfen; Gerät bestellt, Test nach Lieferung; Q8 (lokaler Druck ohne Internet) am Gerät klären |

## Durchstich-Spur (ADR 0014)

| Stufe | Schritt | Status |
|---|---|---|
| 0 | Fundament (Konzept): Architekturbild, K5-Ausschnitt, K3 | fertig (geprüft) |
| 1 | Kern als Code mit Tests (Zustandsmaschine, Preise, `createOrder`, Mandantentrennung, Event-Log) | in Arbeit — Epic [AP-015](arbeitspakete/AP-015-kern-durchstich.md), Scheiben in der AP-Übersicht |
| 2 | Voice-Adapter gegen die Sandbox; K4 entsteht im Bau | offen — hängt an R1 |
| 3 | Annahme minimal + Bon-Druck | in Arbeit — Annahme als echte App `apps/web-staff` gegen das echte Backend (Epic [AP-060](arbeitspakete/AP-060-annahme-app.md)); Betriebsschale steht: Server liefert die App same-origin unter `/api`, HTTPS fürs Tablet (mkcert), strenge CSP, Logger ohne Personendaten, Testdaten (`pnpm seed`) und Ende-zu-Ende-Tests ([ADR 0035](decisions/0035-betriebsschale-auslieferung-https-csp-logger.md)); Vorlage ist der Prototyp aller Oberflächen (Epic [AP-038](arbeitspakete/AP-038-prototyp-oberflaechen.md), Design-System „Fokus", [ADR 0032](decisions/0032-design-system-fokus.md)); die Anmelde-Lesewege stehen (Personen je Gerät, „wer ist angemeldet"), die Anmeldung öffnet keine Schicht mehr ([ADR 0036](decisions/0036-anmeldung-ohne-schicht-und-prozesslokale-drossel.md)); das Anmelden am Tablet funktioniert (Tablet einrichten, Person + PIN, angemeldete Hülle mit Navigationsleiste, Abmelden; [ADR 0037](decisions/0037-anmelde-oberflaeche-geraetetoken-cookie-dauer-csrf.md)); die Server-Lesewege der Bestellübersicht stehen (offen, „erledigt heute", Detail); die **Übersicht der Annahme als Oberfläche** steht nach dem Prototyp (Kopf, Jetzt-Leiste mit Eingangszeit, zwei Spalten, Statuswechsel mit Rückfrage, Storno und „Nie abgeholt" mit Grund, Detail-Blatt, Personenwechsel); **Quittieren** steht als Merkmal mit Ereignis `order.acknowledged`, Spalte „Quittieren“, Jetzt-Leiste und Blatt ([AP-068](arbeitspakete/AP-068-quittieren.md)), Hand-Bestellungen gelten als direkt quittiert; die Befehlslogik der Übersicht ist in Hooks entflochten ([AP-074](arbeitspakete/AP-074-ordersview-hook-umbau.md), 2026-10-22); **seit 2026-10-23 steht die Heute-Seite** ([AP-072](arbeitspakete/AP-072-heute-seite.md)): alle Bestellungen des Geschäftstags mit Filtern, Suche (Rufnummern-Ende nur im POST-Body, Antwort nur IDs, gedrosselt; [ADR 0038](decisions/0038-suche-mit-personendaten-nur-post-body.md) angenommen) und Detailblatt mit Verlauf; die Pilot-Vorführung ist durchgeführt (Sirat 2026-10-26); **seit 2026-10-27 stehen die Server-Lesewege der Bestellung von Hand** ([AP-069](arbeitspakete/AP-069-handannahme-leseweg.md)): Speisekarte zum Bestellen und Artikelsuche, Orte des Liefergebiets und Straßenvorschläge, Vorschau von Liefergebiet und Summe über dieselbe Rechnung wie `createOrder` ([ADR 0040](decisions/0040-quoteorder-eine-rechnung.md)); Suchbegriffe nur im POST-Body ([ADR 0038](decisions/0038-suche-mit-personendaten-nur-post-body.md)), Fehlpflege fällt einzeln als Pflege-Hinweis heraus; **seit 2026-10-28 steht die Bestellung von Hand für Abholung und Mitnehmen** (`/neu`, [AP-070](arbeitspakete/AP-070-handannahme-oberflaeche.md), je Teil von Sirat vorgeführt angenommen): Teil A Karte, Zettel und Summe nur vom Server; Teil B Schritte „Artikel“/„Kunde“ und Anlegen genau einmal ([ADR 0043](decisions/0043-genau-einmal-anlegen-tablet-app.md)); Teil R bis zu 3 parallele Eingaben, nur im Arbeitsspeicher ([ADR 0042](decisions/0042-entwuerfe-handannahme-nur-arbeitsspeicher.md)); Teil C Suche per Nummer/Name, Positionsblatt mit Extras und Notiz (A+B in PR #32, R und C in PR #35); **seit 2026-10-29 auch Lieferung**, je Teil von Sirat ausprobiert und angenommen: Teil D1 Ort, Zone, Gebühr, Mindestwert; Teil D1b Anlegen unter dem Mindestbestellwert als Ausnahme nur im Ereignisprotokoll (PR #37); Teil D2 Straßenvorschläge mit OSM-Quellenhinweis (Server PR #38, Oberfläche PR #39) — alle in `main`. Stücke einzeln/Größe ändern ist ausgelagert ([AP-075](arbeitspakete/AP-075-positionen-bearbeiten.md)). **Teil E Robustheit läuft** (Stand 2026-11-01): E-a Test-Infrastruktur (PR #40); E-b1 „Kein Netz oder Server gestört → auf Papier” fertig, am Gerät bestätigt (PR #41, Störungserkennung [ADR 0045](decisions/0045-verbindungs-und-stoerungserkennung-tablet-app.md)); E-b2 „Fehlerwege und Ansagen” fertig und von Sirat am Tablet bestätigt (2026-11-01): Anmeldeseite, Start und Einrichten zeigen bei Störung den Papier-Hinweis mit gesperrtem „Anmelden” (PR #42), `/neu` sagt die Sperre nur bei Änderung an (PR #43), Übersicht und „Heute” behalten die geladene Liste bei gescheitertem Neuladen und kennzeichnen sie, laden bei Rückkehr online einmal still neu — Paket 3 noch nicht eingecheckt. **Als Nächstes:** E-b2 Paket 3 einchecken, dann Teil E weiter (Vorprüfung am iPad, Tipp-Schutz, Fokus ins Suchfeld beim Öffnen einer Bestellart, feste Tablet-Höhe, Breiten/Zoom, Gerätedurchgang); Gesamtpreis von Hand ([AP-077](arbeitspakete/AP-077-gesamtpreis-von-hand.md), [ADR 0046](decisions/0046-gesamtpreis-von-hand.md), wartet auf Ansage); Übernahme neuer App-Fassungen (Q63, dringend vor dem Piloten); Sicherheits-Updates der Abhängigkeiten ([AP-048](arbeitspakete/AP-048-abhaengigkeiten-sicherheitsupdates.md), wartet auf Ansage), Zeitwahl beim Quittieren ([AP-073](arbeitspakete/AP-073-zeitwahl-quittieren.md)), Live-Meldung neuer Bestellungen (AP-067); vor dem ersten Internet-Deployment [AP-076](arbeitspakete/AP-076-db-verbindung-verwerfen.md) und die Liste in [ADR 0035](decisions/0035-betriebsschale-auslieferung-https-csp-logger.md) (Nachtrag 2026-10-30); Druck hängt an R2 ([AP-002](arbeitspakete/AP-002-drucker-test.md)) |
| 4 | Zehn Testanrufe, danach Konzept nachziehen | offen |

K2, K8, K9, K10 und K11 bleiben „dünn" und wachsen mit dem Code. Zurückgestellt: Fahrer-Teil (ADR 0008, nach dem Piloten als eigene App), FA-24, Großbestellung, weitere Sprachen, Onboarding, Betreiber-Monitoring. fluvo kassiert im Piloten nicht ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)); im Code stillgelegt mit [AP-040](arbeitspakete/AP-040-kassieren-stilllegen.md).

## Bauschritte (Briefing §7, großes Bild)

| # | Schritt | Status |
|---|---|---|
| 0 | Agentic Operating System | fertig (geprüft) |
| 0b | Monorepo-Gerüst ([AP-014](arbeitspakete/AP-014-monorepo-geruest.md)) | fertig (geprüft) |
| 1 | Kern: Tenant, Speisekarte, Bestellung, Zustandsmaschine, Event-Log, RLS | in Arbeit — siehe Stufe 1 |
| 2 | Manuelle Annahme + Bon-Druck (inkl. Offline-Test) | in Arbeit — siehe Stufe 3; „Annahme minimal“ steht bis auf die Robustheit der Handannahme, Live-Meldung und Druck (Anmelden, Übersicht, Quittieren, Heute-Seite mit Suche und Detailblatt, Server-Lesewege der Handannahme; Bestellung von Hand für Lieferung, Abholung und Mitnehmen mit Suche, Extras, Straßenvorschlägen, Mindestwert-Ausnahme und bis zu 3 parallelen Eingaben; „ohne Netz → Papier“ gebaut, noch nicht eingecheckt; übrige Robustheit offen; Stand 2026-10-30) |
| 3 | Anrufmanager KI (Retell) | offen — hängt an R1 |
| 4 | Fahrer-PWA (QR, Geliefert/Zahlart, Kassensturz) | offen — nach dem ersten Piloten als eigene App (ADR 0008) |
| 5 | Küchendisplay | offen |
| 6 | Website mit Online-Zahlung und Kundendomains | offen |
| 7 | Abrechnung der fluvo-Kunden (Stripe Meters), Speisekarten-Digitalisierung | offen |

**Abweichung von Briefing §7:** Der Fahrer-Teil kommt nach dem ersten Piloten als eigene App (ADR 0008, berührt [FEST 17], → Q19). Der erste Pilot läuft Anruf → Bestellung → Bon plus Tresen (Abholung, Mitnehmen); bezahlt wird an der Kasse des Restaurants (ADR 0033), „Hier essen" läuft über die bestehende Kasse (ADR 0010). Bei Lieferung druckt fluvo zwei Bon-Exemplare; das Tür-Bargeld läuft wie heute auf Papier.

## Vor dem Pilot (nicht technisch)

AVV, Verarbeitungsverzeichnis und DSFA; Prüfung durch Anwalt und Steuerberaterin.
