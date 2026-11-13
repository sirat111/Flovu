# Arbeitspakete

Gepflegt von **Jarvis**. Ein Arbeitspaket (AP) ist eine abgegrenzte Aufgabe mit klarem Ergebnis, die in ein bis wenigen Sitzungen fertig wird. Vorlage: [_vorlage.md](_vorlage.md).

Ablauf: `vorgeschlagen` → Sirat gibt frei → `freigegeben` → `in Arbeit` → `fertig (geprüft)` (oder `blockiert` / `verworfen`). Code entsteht nur, wenn Sirat es für das jeweilige Paket ausdrücklich ansagt.

**Arbeitsweise (ADR 0018):** Diese Übersicht ist das **Backlog**, sortiert nach **Rang** (Nutzen · Risiko · Notwendigkeit). Gearbeitet wird von oben. **Höchstens 2 APs `in Arbeit`** — ein Bau-Platz (Code), ein Klär-Platz (Konzept, Risikotest, Entscheidung). Große Vorhaben sind **Epics** und werden in kleine, vorführbare Scheiben zerlegt (Rang 4.1, 4.2 … gehören zum Epic mit Rang 4).

Archivierte APs (Design bis 2026-10-16, ADR [0031](../decisions/0031-design-archiviert-neuanfang.md)): [docs/archiv/](../archiv/README.md).

Als Board ansehen: `node tools/cockpit/server.mjs` → http://localhost:4777

## Übersicht

| Rang | AP | Titel | Status | Roadmap | Code? | Warum dieser Rang | Zuletzt |
|---|---|---|---|---|---|---|---|
| 1 | [AP-001](AP-001-rufumleitung-test.md) | Risikotest Rufumleitung am Pilot-Anschluss | freigegeben | R1 | nein | Risiko: kann die Telefonie-Anbindung kippen; Stufe 2 (Klingeldauer, „besetzt", Anschlussart) offen (Q1) | 2026-10-12 |
| 2 | [AP-060](AP-060-annahme-app.md) | Annahme als echte App (apps/web-staff) gegen das echte Backend | in Arbeit (Epic, belegt keinen WIP-Platz) | 3 | ja — von Sirat angesagt am 2026-10-19 (je Scheibe nach Planfreigabe) | Notwendigkeit: erste echte Oberfläche am echten Backend, Voraussetzung für die Pilot-Vorführung; Epic mit Scheiben AP-040 und AP-061 … AP-074 | 2026-10-27 |
| 2.27 | [AP-117](AP-117-pilot-karte-sicher-erfassen.md) | Pilot-Karte sicher erfassen: eigene Datenbank, Sicherung, leeres Restaurant | in Arbeit | 3 | ja — Sirat 2026-11-11 | Notwendigkeit: sonst löscht die nächste Prüfung die eingetippte Karte (Q33); kein Weg zum echten Restaurant | 2026-11-11 |
| 2.28 | [AP-118](AP-118-onboarding-strecke.md) | Onboarding-Strecke: neues Restaurant aus einer Vorlage einrichten | in Arbeit (Epic, belegt keinen WIP-Platz) | 3 | ja — je Scheibe | Notwendigkeit: jedes neue Restaurant braucht Karte, Zonen, Zeiten, Straßen; von Hand Stunden je Kunde | 2026-11-11 |
| 2.281 | [AP-119](AP-119-speisekarte-import-kern.md) | Speisekarte importieren (Kern): CSV, Prüfregeln, Schreiben, Extras, Wahlgruppen | in Arbeit | 3 | ja — Sirat 2026-11-11 (als AP-118) | Notwendigkeit: Kern der Strecke, richtet die Pilot-Karte ein | 2026-11-11 |
| 2.282 | [AP-120](AP-120-onboard-befehl.md) | Befehl `pnpm onboard`: prüfen, anlegen, importieren, einladen | vorgeschlagen | 3 | ja — Sirat 2026-11-11 (als AP-118) | Notwendigkeit: Sirat führt den Import selbst aus; braucht PR #128 | 2026-11-11 |
| 2.283 | [AP-121](AP-121-lieferzonen-zeiten-strassen-import.md) | Lieferzonen, Öffnungszeiten und Straßenliste mit importieren | vorgeschlagen | 3 | ja — Ansage steht aus | Nutzen: neue Städte und 10–20 Orte je Kunde ohne Handarbeit | 2026-11-11 |
| 2.284 | [AP-122](AP-122-erfassungsvorlage-umwandler.md) | Erfassungsvorlage und Umwandler Excel → CSV | vorgeschlagen | 3 | ja — Ansage steht aus | Risiko: CSV-Exporte von Hand sind fehleranfällig | 2026-11-11 |
| 2.285 | [AP-123](AP-123-skill-karte-erfassen.md) | Skill „Karte erfassen“ und Übergabe-Checkliste | vorgeschlagen | 3 | nein | Nutzen: jeder Kunde wird gleich erfasst und übergeben | 2026-11-11 |
| 2.931 | [AP-124](AP-124-restaurant-stammdaten.md) | Restaurant-Adresse und -Telefon als Stammdaten (Druck-Modul E10) | in Arbeit | 3 | ja — Sirat 2026-11-12 (Kette) | Notwendigkeit: Fuß des Bons (R4, E10); klein, vor dem Bon-Layout | 2026-11-12 |
| 2.932 | [AP-125](AP-125-druckauftraege-drucker.md) | Druckaufträge und Drucker als Gerät (Druck-Modul S2) | freigegeben | 3 | ja — Sirat 2026-11-12 (Kette) | Notwendigkeit: ohne Warteschlange und Drucker kein Bon | 2026-11-12 |
| 2.933 | [AP-126](AP-126-bon-layout.md) | Bon-Layout als reine Funktion (Druck-Modul S3a) | freigegeben | 3 | ja — Sirat 2026-11-12 (Kette) | Notwendigkeit: Inhalt des Bons nach Sirats Vorlage | 2026-11-12 |
| 2.934 | [AP-127](AP-127-bon-druckbefehle.md) | Bon als StarPRNT-Druckbefehle (Druck-Modul S3b) | freigegeben | 3 | ja — Sirat 2026-11-12 (Kette) | Notwendigkeit: am Gerät belegter Druckweg (Text statt Bild) | 2026-11-12 |
| 2.935 | [AP-128](AP-128-druck-ausloeser.md) | Druckaufträge beim Anlegen von Hand (Druck-Modul S4) | freigegeben | 3 | ja — Sirat 2026-11-12 (Kette) | Notwendigkeit: verbindet Bestellung und Drucker | 2026-11-12 |
| 2.936 | [AP-129](AP-129-cloudprnt-route.md) | Drucker holt Bons per CloudPRNT ab (Druck-Modul S6) | freigegeben | 3 | ja — Sirat 2026-11-12 (Kette) | Notwendigkeit: letzter Schritt bis zum echten Bon | 2026-11-12 |
| 2.94 | [AP-087](AP-087-druck-modul.md) | Druck-Modul: Bon über Star CloudPRNT | vorgeschlagen (Epic) | 3 | ja — Ansage steht aus | Notwendigkeit: ohne Modul kein Durchstich bis zum Bon, AP-086 hängt daran; Gerät geprüft (AP-002), Fragen F1–F9 offen | 2026-11-11 |
| 2.94 | [AP-115](AP-115-hinweis-unvollstaendig-erledigen.md) | Hinweis auf unvollständige Bestellung erledigen | vorgeschlagen | 3 | ja — Ansage steht aus | Nutzen: ein beendeter Fehlerfall bleibt sonst dauerhaft sichtbar, ohne dass jemand etwas tun kann | 2026-11-11 |
| 2.95 | [AP-086](AP-086-nachdruck-heute.md) | Nachdruck aus „Heute“: Bon einer Bestellung erneut ausdrucken | vorgeschlagen | 3 | ja — Ansage steht aus (Epic AP-060) | Nutzen: verlorener Bon sofort ersetzt; hängt am Druck-Modul (AP-087 in PR #70), das mit dem KI-Modul kommt (Sirat) | 2026-11-05 |
| 2.96 | [AP-080](AP-080-adresse-merken.md) | „Adresse merken?“ und Kundeneintrag | vorgeschlagen | 3 | ja — Ansage steht aus (Epic AP-060) | Nutzen: Stammkunden müssen nichts wiederholen; neue Personendaten, Q10 unter Vorbehalt des Anwalts | 2026-11-03 |
| 2.97 | [AP-097](AP-097-doppelte-helfer.md) | Doppelte Helfer zusammenführen | freigegeben (pausiert) | 3 | ja — Sirat 2026-11-09 | Notwendigkeit: vor AP-096, sonst wird die Zurück-Logik fünfmal kopiert; Folge aus AP-090 | 2026-11-11 |
| 2.98 | [AP-096](AP-096-zurueck-ein-blatt.md) | Zurück-Taste schließt immer nur das oberste Blatt | vorgeschlagen | 3 | ja — Ansage steht aus (Epic AP-060) | Nutzen: einheitliche Bedienung; Sirat 2026-11-09 „immer nur ein Blatt“ | 2026-11-09 |
| 3 | [AP-025](AP-025-whatsapp-klaerung.md) | WhatsApp als Bestellkanal: Abgleich Vault-Konzept ↔ Kern, Entscheidungsvorlage | freigegeben (pausiert) | — | nein | Risiko: Business Brain führt WhatsApp im MVP, Repo kennt es nicht; kippt Modulzuschnitt, Unterauftragsverarbeiter und kritischen Pfad (Meta-Verifizierung) | 2026-10-12 |
| 3.51 | [AP-089](AP-089-fehler-sichtbarkeit.md) | Fehler im Betrieb sichtbar machen | vorgeschlagen | — | ja — Ansage steht aus | Risiko: Serverfehler bleiben unbemerkt; vor dem ersten Internet-Betrieb (Q52) | 2026-11-05 |
| 3.52 | [AP-088](AP-088-loeschweg-betroffenenrechte.md) | Löschweg und Betroffenenrechte | vorgeschlagen | — | ja — Ansage steht aus | Notwendigkeit: Pflicht vor echten Kundendaten (Q45, hängt an Q10) | 2026-11-05 |
| 3.54 | [AP-095](AP-095-zeichenregel-inhabertexte.md) | Zeichenregel für alle übrigen Freitexte | vorgeschlagen | — | ja — Ansage steht aus | Risiko: Nullbyte = Serverfehler, Bidi-Zeichen verfälscht Bon; Folge aus AP-090 | 2026-11-08 |
| 3.7 | [AP-091](AP-091-vite-8.md) | Vite 8 | vorgeschlagen | — | ja — Ansage steht aus | Risiko: Rückstand wächst, berührt den Service Worker; nicht dringend | 2026-11-05 |
| 4 | [AP-015](AP-015-kern-durchstich.md) | Kern-Durchstich: Bestellung anlegen, Zustandsmaschine, Event-Log, Mandantentrennung | in Arbeit (Epic, belegt keinen WIP-Platz) | 1 | ja | Nutzen: erstes fachliches Software-Inkrement; **Epic**, gebaut wird in den Scheiben AP-017 … AP-027 | 2026-10-14 |
| 4.16 | [AP-035](AP-035-strassenliste-aktualisierung.md) | Straßenliste aktuell halten: Quartals-Aktualisierung aus OpenStreetMap | vorgeschlagen | 2 | ja — Ansage steht aus | Notwendigkeit: ohne Aktualisierung veraltet die Liste; dringend erst beim ersten Quartalslauf oder zweiten Liefergebiet | 2026-10-15 |
| 4.18 | [AP-038](AP-038-prototyp-oberflaechen.md) | Prototyp aller Oberflächen (K10) | in Arbeit (Epic, belegt keinen WIP-Platz) | K10 | nein | Notwendigkeit: alle Oberflächen fertig gestalten, dann implementieren (Sirat) | 2026-10-18 |
| 4.26 | [AP-046](AP-046-prototyp-tagesabschluss.md) | Prototyp: Inhaber · Tagesabschluss | freigegeben | K10 | nein | Notwendigkeit: erste Inhaber-Seite (FA-16, ohne Geld); gebaut, Durchsicht zusammen mit AP-079 | 2026-11-02 |
| 4.27 | [AP-079](AP-079-prototyp-inhaber-bereich.md) | Prototyp: Inhaber-Bereich komplett | freigegeben (pausiert) | K10 | nein | Notwendigkeit: alle Oberflächen fertig gestalten, dann implementieren (Sirat) | 2026-11-02 |
| 3.6 | [AP-130](AP-130-qualitaetsaudit.md) | Qualitätsaudit der gesamten Software | in Arbeit | — | nein | Risiko: vor dem Piloten einmal den Gesamtstand messen statt nur einzelne Änderungen | 2026-11-12 |
| 3.61 | [AP-131](AP-131-pruefkette-haerten.md) | Prüfkette härten: Zeitlimits, Abdeckung, Größenbremse | in Arbeit | — | ja — Sirat 2026-11-12 (Wellen des Verbesserungsplans) | Notwendigkeit: Sicherheitsnetz vor allen weiteren Workstreams des Verbesserungsplans | 2026-11-12 |
| 3.62 | [AP-132](AP-132-sitzungen-bei-pin-wechsel-beenden.md) | Sitzungen bei PIN-Wechsel und Inhaber-Reset beenden | in Arbeit | 1 | ja — Sirat 2026-11-12 (Wellen des Verbesserungsplans) | Risiko: eine gekaperte Sitzung überlebt heute den Reset um bis zu 24 Stunden | 2026-11-13 |
| 3.63 | [AP-133](AP-133-anmelde-drossel.md) | Anmelde-Drossel gegen Flut mit unbekannten Geräte-Codes | in Arbeit | 1 | ja — Sirat 2026-11-12 (Wellen des Verbesserungsplans) | Risiko: eine anonyme Flut sperrt heute die Anmeldung aller Restaurants | 2026-11-13 |
| 3.64 | [AP-134](AP-134-doku-nachzug-audit.md) | Doku nach dem Audit nachziehen: Roadmap, Code-Übersicht, README | in Arbeit | — | nein | Notwendigkeit: Roadmap und Code-Übersicht beschreiben einen Stand vor Ereignis-Weg, Druck-Modul, Kartenimport und Pilot-Datenbank | 2026-11-13 |
| 3.65 | [AP-135](AP-135-e2e-inhaber-seiten.md) | Ende-zu-Ende-Tests für fünf Inhaber-Seiten | in Arbeit | 3 | ja, nur Tests — Sirat 2026-11-12 (Wellen des Verbesserungsplans) | Risiko: fünf Inhaber-Seiten sind im echten Browser und am Handy-Format nie auf Barrierefreiheit und Überlauf geprüft | 2026-11-13 |
| 3.66 | [AP-136](AP-136-aendern-positionen-einfrieren.md) | Bestellung ändern: unveränderte Positionen bleiben eingefroren | in Arbeit | 1 | ja — Sirat 2026-11-13 | Risiko: ein „aus“ geschaltetes Gericht blockiert heute jede Änderung, und unveränderte Positionen bekommen neue Preise | 2026-11-13 |
| 3.67 | [AP-137](AP-137-tagesabschluss-dicht.md) | Tagesabschluss dicht: keine Bestellung in einen abgeschlossenen Tag, kein Abschluss künftiger Tage | in Arbeit | 1 | ja — Sirat 2026-11-13 | Risiko: die Zahlen eines abgeschlossenen Tages ändern sich heute nachträglich | 2026-11-13 |
| 3.7 | [AP-138](AP-138-oberflaeche-zerlegen.md) | Große Oberflächen-Dateien zerlegen | freigegeben (Epic, belegt keinen WIP-Platz) | 3 | ja — Sirat 2026-11-13 (je Scheibe) | Notwendigkeit: wenige Komponenten mit über 1000 Zeilen sind die meistgeänderten Dateien | 2026-11-13 |
| 3.71 | [AP-139](AP-139-app-anmelde-reducer.md) | App: Anmelde-Übergänge als eigene Funktion (AP-138, Scheibe S1) | in Arbeit | 3 | ja — Sirat 2026-11-13 (Epic AP-138) | Notwendigkeit: erste und risikoärmste Scheibe des Epics | 2026-11-13 |
| 3.72 | [AP-140](AP-140-inhaber-plan-senden.md) | Inhaber-Bereich: Speichern eines Artikelplans herauslösen (AP-138, Scheibe S2) | in Arbeit | 3 | ja — Sirat 2026-11-13 (Epic AP-138) | Notwendigkeit: größter Einzelhebel in der längsten Datei des Inhaber-Bereichs | 2026-11-13 |
| 3.73 | [AP-141](AP-141-app-bildschirme.md) | App-Hülle: Bildschirme als eigene Komponenten (AP-138, Scheibe S10) | in Arbeit | 3 | ja — Sirat 2026-11-13 (Epic AP-138) | Notwendigkeit: bringt die längste Funktion der App-Hülle unter 800 Zeilen | 2026-11-13 |
| 3.74 | [AP-142](AP-142-aendern-entlasten.md) | Seite „Ändern“ entlasten (AP-138, Scheibe S9) | in Arbeit | 3 | ja — Sirat 2026-11-13 (Epic AP-138) | Risiko: die Seite hat kaum eigene Tests; vor dem Schnitt wird ihr Verhalten festgehalten | 2026-11-13 |
| 5 | [AP-002](AP-002-drucker-test.md) | Bon-Druck: Gerätetest Star TSP143IV über CloudPRNT | in Arbeit | R2 | ja — nur Wegwerf-Testserver (Sirat 2026-11-05) | Risiko: CloudPRNT und lokaler Rückfall (Q8) nie am echten Gerät geprüft; CloudPRNT und Fehlerfälle am Gerät geprüft, Modul-AP und Pilot-Kabel offen | 2026-11-05 |
| 6.1 | [AP-067](AP-067-live-meldung.md) | Live-Meldung neuer und geänderter Bestellungen | vorgeschlagen | 3 | ja — Ansage steht aus (Epic AP-060) | Notwendigkeit: erst mit dem KI-Modul wichtig, vorher nicht beachten (Sirat) | 2026-11-05 |
| 7 | [AP-016](AP-016-cockpit-durchlaufzeit.md) | Cockpit: Durchlaufzeit und WIP-Limit anzeigen | vorgeschlagen | — | ja — Ansage steht aus (Cockpit) | Nutzen: Fluss sichtbar machen (Kanban KP3); klein, aber nicht dringlich | 2026-10-06 |
| 8 | [AP-006](AP-006-gespraechsdesign.md) | Konzept K4: Gesprächsdesign der KI | vorgeschlagen | K4 | nein | Notwendigkeit: K4 entsteht mit der Voice-Scheibe (ADR 0014 Stufe 2) | 2026-09-18 |
| 9 | [AP-004](AP-004-prozessmodell.md) | Konzept K2: Prozessmodell Gesamtprozess und KI-Gespräch | vorgeschlagen | K2 | nein | dünn: wächst mit dem Code (ADR 0014) | 2026-09-18 |
| 9 | [AP-008](AP-008-vertraege.md) | Konzept K6: Kern-Befehle, Ereignis-Katalog, API und Webhooks | vorgeschlagen | K6 | nein | dünn: wächst mit dem Code; Verträge entstehen als Zod-Schemas in den Scheiben | 2026-09-18 |
| 9 | [AP-009](AP-009-technische-anwendungsfaelle.md) | Konzept K7: Technische Anwendungsfälle | vorgeschlagen | K7 | nein | dünn: wächst mit dem Code (ADR 0014) | 2026-09-18 |
| 9 | [AP-010](AP-010-nfa.md) | Konzept K8: Nicht-funktionale Anforderungen mit Zahlen | vorgeschlagen | K8 | nein | dünn: wächst mit dem Code (ADR 0014) | 2026-09-18 |
| 9 | [AP-011](AP-011-kontext-ausfaelle-rollen.md) | Konzept K9: Kontext und Datenfluss, Ausfall-Tabelle, Rollen und Rechte | vorgeschlagen | K9 | nein | dünn: wächst mit dem Code (ADR 0014) | 2026-09-18 |
| 9 | [AP-013](AP-013-pilot-erfolgskriterien.md) | Konzept K11: Pilot-Erfolgskriterien und MVP-Schnitt | vorgeschlagen | K11 | nein | dünn: vor der ersten Vorführung beim Piloten nachschärfen | 2026-09-18 |

## Fertig

| Rang | AP | Titel | Status | Roadmap | Code? | Warum dieser Rang | Zuletzt |
|---|---|---|---|---|---|---|---|
| 2.93 | [AP-116](AP-116-ereignis-weg-module.md) | Ereignis-Weg zu den Modulen (Druck-Modul S1) | fertig (geprüft) | 3 | ja — Sirat 2026-11-11 | Notwendigkeit: ohne diesen Weg erfährt kein Modul von einer Bestellung; gebaut #129–#132 | 2026-11-12 |
| 2.1 | [AP-098](AP-098-inhaberbereich-umsetzen.md) | Inhaberbereich umsetzen (Bau-Kette Inhaber) | fertig (geprüft) | 3 | ja — Sirat 2026-11-09 (Kette) | Notwendigkeit: Inhaber pflegt seinen Betrieb selbst | 2026-11-11 |
| 2.11 | [AP-099](AP-099-inhaber-geruest-uebersicht.md) | Inhaber: Leiste, Profil und Übersicht | fertig (geprüft) | 3 | ja — Sirat 2026-11-09 (Kette) | Notwendigkeit: Rahmen für alle weiteren Inhaber-Seiten | 2026-11-11 |
| 2.12 | [AP-100](AP-100-inhaber-tagesabschluss.md) | Inhaber: Tagesabschluss | fertig (geprüft) | 3 | ja — Sirat 2026-11-09 (Kette) | Notwendigkeit: der Tag muss abgeschlossen werden können (FA-16) | 2026-11-11 |
| 2.13 | [AP-101](AP-101-speisekarte-grundpflege.md) | Speisekarte: Liste, momentan aus, Preise, neu, archivieren | fertig (geprüft) | 3 | ja — Sirat 2026-11-09 (Kette) | Notwendigkeit: Karte selbst pflegen (FA-12) | 2026-11-11 |
| 2.14 | [AP-102](AP-102-speisekarte-extras-allergene.md) | Speisekarte: Name, Nummer, Kategorie, Extras, Allergene, Steuersatz | fertig (geprüft) | 3 | ja — Sirat 2026-11-09 (Kette) | Notwendigkeit: Allergene und Steuersatz nur mit Warnung | 2026-11-11 |
| 2.15 | [AP-103](AP-103-lieferzonen-pflegen.md) | Lieferzonen pflegen | fertig (geprüft) | 3 | ja — Sirat 2026-11-09 (Kette) | Risiko: Fehlpflege zeigte sich erst als Ablehnung beim Kunden (Q47) | 2026-11-11 |
| 2.16 | [AP-104](AP-104-oeffnungszeiten-pflegen.md) | Öffnungszeiten und Ausnahmen pflegen | fertig (geprüft) | 3 | ja — Sirat 2026-11-09 (Kette) | Notwendigkeit: Öffnungszeiten steuern Annahme, Vorbestellung und später die KI | 2026-11-11 |
| 2.17 | [AP-105](AP-105-inhaber-protokoll.md) | Inhaber: Protokoll | fertig (geprüft) | 3 | ja — Sirat 2026-11-09 (Kette) | Nutzen: der Inhaber sieht, wer was geändert hat | 2026-11-11 |
| 2.18 | [AP-106](AP-106-mitarbeiter-geraete.md) | Inhaber: Mitarbeiter und Geräte | fertig (geprüft) | 3 | ja — Sirat 2026-11-09 (Kette) | Notwendigkeit: Personen und Geräte ohne Entwickler verwalten | 2026-11-11 |
| 2.19 | [AP-107](AP-107-speisekarte-extras.md) | Speisekarte: Extras je Größe pflegen | fertig (geprüft) | 3 | ja — Sirat 2026-11-09 (Kette) | Notwendigkeit: Extras standen sonst nur in Testdaten | 2026-11-11 |
| 2.20 | [AP-108](AP-108-umsatz-zahlen-des-tages.md) | Summe laut Bons bei den Zahlen des Tages | fertig (geprüft) | 3 | ja — Sirat 2026-11-10 (Kette) | Nutzen: Inhaber sieht die Tagessumme | 2026-11-11 |
| 2.21 | [AP-109](AP-109-lieferzone-als-ortsteil.md) | Lieferzone als benannter Ortsteil | fertig (geprüft) | 3 | ja — Sirat 2026-11-10 (Kette) | Notwendigkeit: die Annahme wählt die Zone beim Namen | 2026-11-11 |
| 2.22 | [AP-110](AP-110-protokoll-mit-bestellungen.md) | Protokoll mit Bestellungen | fertig (geprüft) | 3 | ja — Sirat 2026-11-10 (Kette) | Nutzen: Inhaber sieht, was die Annahme an Bestellungen getan hat | 2026-11-11 |
| 2.23 | [AP-111](AP-111-unvollstaendige-bestellung-inhaber.md) | Unvollständige Bestellung nur beim Inhaber | fertig (geprüft) | 3 | ja — Sirat 2026-11-10 (Kette) | Risiko: Hinweis, mit dem niemand etwas anfangen konnte; Folge AP-115 | 2026-11-11 |
| 2.24 | [AP-112](AP-112-kategorien-pflegen.md) | Kategorien pflegen | fertig (geprüft) | 3 | ja — Sirat 2026-11-10 (Kette) | Notwendigkeit: ohne neue Kategorie war die Karte nicht vollständig pflegbar | 2026-11-11 |
| 2.25 | [AP-113](AP-113-groessen-je-kategorie.md) | Größen je Kategorie | fertig (geprüft) | 3 | ja — Sirat 2026-11-10 (Kette) | Notwendigkeit: neue Größen wie „Party“ für alle Gerichte einer Kategorie | 2026-11-11 |
| 2.26 | [AP-114](AP-114-pflichtauswahl-am-artikel.md) | Pflicht-Auswahl am Artikel | fertig (geprüft) | 3 | ja — Sirat 2026-11-10 (Kette) | Nutzen: eine Pasta mit Nudelsorte statt vieler Einzelartikel | 2026-11-11 |
| 2.8931 | [AP-093](AP-093-app-update-tablet.md) | Neue App-Fassung kommt aufs Tablet | fertig (geprüft) | 3 | ja — Sirat 2026-11-05 (Kette) | Risiko: Tablet bliebe auf alter Fassung; dringend vor dem Piloten (Q63); kleinstes Paket | 2026-11-06 |
| 2.8935 | [AP-071](AP-071-bestellung-aendern.md) | Angelegte Bestellung ändern | fertig (geprüft) | 3 | ja — Sirat 2026-11-05 (Kette) | Nutzen: Ohne sie heißt jede Änderung stornieren und neu aufnehmen; vor „Ohne“ (Sirat) | 2026-11-06 |
| 2.894 | [AP-075](AP-075-positionen-bearbeiten.md) | Positionsblatt wie im Prototyp: Größe, Stückzahl, Extras, „ohne“, Preis | fertig (geprüft) | 3 | ja — Sirat 2026-11-03 (Epic AP-060) | Nutzen: Korrekturen am Zettel ohne Löschen; Zutaten und Ausgleichsregel kommen vom Inhaber (Sirat) | 2026-11-06 |
| 2.9 | [AP-073](AP-073-zeitwahl-handbestellung.md) | Zeitwahl in der Bestellung von Hand: Dauer oder Vorbestellung | fertig (geprüft) | 3 | ja — Sirat 2026-11-05 (Kette) | Nutzen: Kunde und Küche kennen dieselbe Zeit; KI-Teil erst mit dem KI-Modul (Sirat) | 2026-11-06 |
| 2.905 | [AP-085](AP-085-restaurant-anmeldung-bereichswahl.md) | Restaurant-Anmeldung, Bereichswahl und Logo-Weg | fertig (geprüft) | 3 | ja — Sirat 2026-11-05 (Kette) | Notwendigkeit: fester Einstieg für jedes Restaurant (Sirat); klärt die Inhaber-Anmeldung | 2026-11-06 |
| 2.906 | [AP-094](AP-094-inhaber-zutaten-ausgleich.md) | Inhaberbereich: Zutaten und Ausgleich je Gericht pflegen | fertig (geprüft) | 3 | ja — Sirat 2026-11-05 (Kette) | Notwendigkeit: ohne Pflege-Seite stehen Zutaten und Ausgleich nur in Testdaten | 2026-11-06 |
| 2.955 | [AP-092](AP-092-bestellungen-offline-lesen.md) | Laufende Bestellungen bei Internetausfall lesen | fertig (geprüft) | 3 | ja — Sirat 2026-11-05 (Kette) | Risiko: laufende Bestellungen müssen beim Ausfall abrufbar bleiben (ADR 0013) | 2026-11-06 |
| 3.5 | [AP-076](AP-076-db-verbindung-verwerfen.md) | Kaputte Datenbank-Verbindungen nach Zeitlimit verwerfen | fertig (geprüft) | 1 | ja — Sirat 2026-11-05 (Kette) | Risiko: halb offene Verbindungen gehen nach und nach verloren, alle Wege scheitern bis zum Neustart; vor dem ersten Internet-Deployment | 2026-11-06 |
| 2.87 | [AP-048](AP-048-abhaengigkeiten-sicherheitsupdates.md) | Abhängigkeiten: Sicherheits-Updates für zod, fast-uri, fastify | fertig (geprüft) | — | ja — angesagt 2026-11-01 | Risiko: hohe Schwachstelle in `zod` (Eingabeprüfung); vor der Vorschau-Route und vor Internet-Betrieb schließen | 2026-11-01 |
| 1.5 | [AP-049](AP-049-audit-nachlese-november.md) | Audit-Nachlese November: unnötige Doku raus, Doppel-Code weg | fertig (geprüft) | — | teils | — | 2026-11-05 |
| 3.53 | [AP-090](AP-090-kleinbefunde-pruefung.md) | Kleinbefunde aus der Prüfung von AP-078 | fertig (geprüft) | — | ja — Sirat 2026-11-05 (Kette) | Risiko: einzeln klein, zwei treffen den Betrieb; PR #94–#97 gemergt | 2026-11-11 |
| 6 | [AP-003](AP-003-fachliche-anwendungsfaelle.md) | Konzept K1: Fachliche Anwendungsfälle für den Piloten | fertig (geprüft) | K1 | nein | — | 2026-10-06 |
| 2 | [AP-005](AP-005-zustandsmodell.md) | Konzept K3: Zustandsmodell der Bestellung | fertig (geprüft) | K3 | nein | — | 2026-10-06 |
| 3 | [AP-007](AP-007-datenmodell.md) | Konzept K5: Datenmodell und Datenwörterbuch | fertig (geprüft) | K5 | nein | — | 2026-10-06 |
| — | [AP-014](AP-014-monorepo-geruest.md) | Monorepo-Gerüst und lokale Entwicklungsumgebung | fertig (geprüft) | 1 | ja | — | 2026-09-23 |
| 2.1 | [AP-040](AP-040-kassieren-stilllegen.md) | Kassieren stilllegen (ADR 0033) | fertig (geprüft) | 1 | ja | — | 2026-10-19 |
| 2.2 | [AP-061](AP-061-web-staff-geruest.md) | App-Gerüst, Werkzeuge, Design-System eingebunden | fertig (geprüft) | 3 | ja | — | 2026-10-19 |
| 2.1 | [AP-047](AP-047-audit-nachlese.md) | Audit-Nachlese: Prüf-Tore, Rückfälle und Doku-Drift schließen | fertig (geprüft) | — | ja | — | 2026-10-20 |
| 2.3 | [AP-062](AP-062-betriebsschale-testdaten.md) | Betriebsschale: Server, HTTPS fürs Tablet, Testdaten, Ende-zu-Ende-Tests | fertig (geprüft) | 3 | ja | — | 2026-10-20 |
| 2.4 | [AP-063](AP-063-anmelde-leseweg.md) | Anmelde-Leseweg: Personen je Gerät, „wer ist angemeldet“ | fertig (geprüft) | 3 | ja | — | 2026-10-20 |
| 2.5 | [AP-064](AP-064-anmelden-oberflaeche.md) | Anmelden (Oberfläche) mit Navigationsleiste | fertig (geprüft) | 3 | ja | — | 2026-10-20 |
| 2.6 | [AP-065](AP-065-uebersicht-leseweg.md) | Übersicht-Leseweg: offene und erledigte Bestellungen, Detail | fertig (geprüft) | 3 | ja | — | 2026-10-21 |
| 2.7 | [AP-066](AP-066-uebersicht-oberflaeche.md) | Übersicht (Oberfläche): Spalten, Detail, Kopf, Statuswechsel, Storno, Personenwechsel | fertig (geprüft) | 3 | ja | — | 2026-10-21 |
| 2.8 | [AP-068](AP-068-quittieren.md) | Quittieren: Merkmal, Spalte und Jetzt-Leiste (Server + App) | fertig (geprüft) | 3 | ja | — | 2026-10-21 |
| 2.85 | [AP-074](AP-074-ordersview-hook-umbau.md) | Übersicht entflechten: Befehlslogik aus `OrdersView.tsx` in einen Hook (reiner Umbau) | fertig (geprüft) | 3 | ja | — | 2026-10-22 |
| 2.10 | [AP-072](AP-072-heute-seite.md) | Heute: alle Bestellungen des Tages (Seite nach AP-044) | fertig (geprüft) | 3 | ja | — | 2026-10-23 |
| 2.88 | [AP-069](AP-069-handannahme-leseweg.md) | Leseweg Bestellung von Hand: Karte, Suche, Straßen, Orte, Vorschau | fertig (geprüft) | 3 | ja | — | 2026-10-27 |
| 2.97 | [AP-077](AP-077-gesamtpreis-von-hand.md) | Gesamtpreis einer Bestellung von Hand ändern | fertig (geprüft) | 3 | ja | — | 2026-11-03 |
| 4.1 | [AP-017](AP-017-kern-tenant-waende-eventlog.md) | Scheibe 1: Mandanten-Wände und unveränderliches Event-Log | fertig (geprüft) | 1 | ja | — | 2026-10-06 |
| 4.2 | [AP-018](AP-018-speisekarte-und-preisrechnung.md) | Scheibe 2: Speisekarte und Preisrechnung | fertig (geprüft) | 1 | ja | — | 2026-10-06 |
| 4.3 | [AP-019](AP-019-createorder-abholung.md) | Scheibe 3: createOrder — Abholbestellung als dünnster Durchstich | fertig (geprüft) | 1 | ja | — | 2026-10-06 |
| 4.4 | [AP-020](AP-020-lieferung-zonen-oeffnungszeiten.md) | Scheibe 4: Lieferung mit Zone, Mindestbestellwert und Öffnungszeit | fertig (geprüft) | 1 | ja | — | 2026-10-06 |
| 4.5 | [AP-021](AP-021-varianten-extras-aufpreise.md) | Scheibe 5: Größen, Extras und Aufpreise je Größe | fertig (geprüft) | 1 | ja | — | 2026-10-07 |
| 4.6 | [AP-022](AP-022-zustandsmaschine-endzustaende.md) | Scheibe 6: Zustandsmaschine und Endzustände | fertig (geprüft) | 1 | ja | — | 2026-10-08 |
| 4.7 | [AP-023](AP-023-bestellung-aendern.md) | Scheibe 7: Bestellung ändern — Positionen, Bestellart, Fassungen | fertig (geprüft) | 1 | ja | — | 2026-10-08 |
| 4.8 | [AP-024](AP-024-tagesabschluss-tresen.md) | Scheibe 8: Abschluss je Mitarbeiter und Tagesabschluss | fertig (geprüft) | 1 | ja | — | 2026-10-12 |
| 4.9 | [AP-026](AP-026-http-grenze-anmeldung-rollen.md) | Scheibe 9: HTTP-Grenze mit Anmeldung und Rollenbindung | fertig (geprüft) | 1 | ja | — | 2026-10-13 |
| 4.10 | [AP-027](AP-027-inhaber-zugang-einladung.md) | Scheibe 10: Inhaber-Zugang per E-Mail-Link, Mitarbeiter- und Geräteverwaltung | fertig (geprüft) | 1 | ja | — | 2026-10-14 |
| 4.11 | [AP-029](AP-029-codebase-aufraeumen.md) | Codebase und Doku aufräumen nach dem Audit | fertig (geprüft) | 1 | ja | — | 2026-10-15 |
| 4.12 | [AP-030](AP-030-createorder-wiederholung.md) | createOrder: verspätete Wiederholung liefert die bestehende Bestellung statt HTTP 500 | fertig (geprüft) | 1 | ja | — | 2026-10-15 |
| 4.13 | [AP-032](AP-032-artikelnummer-positionsnotiz.md) | Speisekarte und Bestellposition: Artikelnummer, Suche und Notiz je Position | fertig (geprüft) | 1 | ja | — | 2026-10-16 |
| 4.14 | [AP-033](AP-033-strassenvorschlaege-osm-test.md) | Straßenvorschläge aus OpenStreetMap: Machbarkeitstest | fertig (geprüft) | 2 | nein | — | 2026-10-15 |
| 4.15 | [AP-034](AP-034-strassenliste-bauen.md) | Straßenliste: Tabelle, Import aus OpenStreetMap, Suchabfrage | fertig (geprüft) | 2 | ja | — | 2026-10-16 |
| 4.17 | [AP-037](AP-037-design-system-fokus.md) | Design-System „Fokus“ festschreiben | fertig (geprüft) | K10 | nein | — | 2026-10-18 |
| 4.19 | [AP-039](AP-039-prototyp-bestellung-von-hand.md) | Prototyp: Annahme · Bestellung von Hand | fertig (geprüft) | K10 | nein | — | 2026-10-18 |
| 4.21 | [AP-041](AP-041-prototyp-anmelden.md) | Prototyp: Annahme · Anmelden | fertig (geprüft) | K10 | nein | — | 2026-10-18 |
| 4.22 | [AP-042](AP-042-prototyp-aendern-stornieren.md) | Prototyp: Annahme · Bestellung ändern oder stornieren | fertig (geprüft) | K10 | nein | — | 2026-10-18 |
| 4.23 | [AP-043](AP-043-prototyp-uebergeben-nie-abgeholt.md) | Prototyp: Annahme · Übergeben und nie abgeholt | fertig (geprüft) | K10 | nein | — | 2026-10-19 |
| 4.24 | [AP-044](AP-044-prototyp-heute.md) | Prototyp: Annahme · Heute (alle Bestellungen des Tages) | fertig (geprüft) | K10 | nein | — | 2026-10-19 |
| 4.25 | [AP-045](AP-045-prototyp-internet-faellt-aus.md) | Prototyp: Annahme · Internet fällt aus | fertig (geprüft) | K10 | nein | — | 2026-10-19 |
| 2.891 | [AP-083](AP-083-offline-knoepfe-sperren.md) | Übersicht: Knöpfe bei Internetausfall sperren | fertig (geprüft) | 3 | ja — Sirat 2026-11-03 (Epic AP-060) | Risiko: im Ausfall verwirrende Meldung statt klarer Anweisung; aus dem Prototyp-Abgleich | 2026-11-04 |
| 2.892 | [AP-082](AP-082-heute-uebersicht-schlanker.md) | Heute und Übersicht schlanker: weniger Text, Symbole | fertig (geprüft) | 3 | ja — Sirat 2026-11-03 (Epic AP-060) | Nutzen: auf einen Blick lesbar, abgeschnittener Text behoben (Befund Sirat); Entscheidung zu „Neu laden“ offen | 2026-11-04 |
| 2.893 | [AP-081](AP-081-summe-immer-sichtbar.md) | Summe immer sichtbar | fertig (geprüft) | 3 | ja — Sirat 2026-11-03 (Epic AP-060) | Nutzen: Betrag am Telefon sofort nennbar (Befund Sirat); hebt T1 = (c) aus AP-070 auf | 2026-11-04 |
| 2.891 | [AP-078](AP-078-lieferadresse-weich.md) | Lieferadresse weich: Straße/Hausnummer als Hinweis, Nachtragen in der Übersicht | fertig (geprüft) | 3 | ja — Sirat 2026-11-04 (Epic AP-060) | Nutzen: Lieferung anlegen, auch wenn Straße/Hausnummer erst später kommen (F12); PLZ/Ort bleiben Pflicht (Regel 5) | 2026-11-05 |
| 2.92 | [AP-084](AP-084-oeffnungszeit-alle-bestellarten.md) | Öffnungszeit gilt auch für Abholung und Mitnehmen | fertig (geprüft) | 3 | ja — Sirat 2026-11-03 (Epic AP-060) | Risiko: Abholung auch außerhalb der Öffnungszeit anlegbar (F2 aus AP-070) | 2026-11-05 |
| 2.89 | [AP-070](AP-070-handannahme-oberflaeche.md) | Bestellung von Hand (Oberfläche) gegen createOrder | fertig (geprüft) | 3 | ja | Notwendigkeit: erste Seite, auf der die Annahme selbst eine Bestellung aufnimmt; baut auf AP-069 | 2026-11-05 |
