# AP-205 · Betreiber-Bereich bauen: Zugang, Vertrag, Rechnungsdaten (Epic)

- **Status:** in Arbeit (Epic, belegt keinen WIP-Platz)
- **Angelegt:** 2026-12-08 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — je Scheibe; S1 von Sirat angesagt am 2026-12-08
- **Phase:** Planen
- **Rang:** 5.51 — Nutzen: Gerüst für Abrechnung und Marge steht, bevor die ersten KI-Bestellungen kommen
- **Epic:** —
- **In Arbeit seit:** 2026-12-08 · **Fertig am:** —

## Ziel

> Als Betreiber will ich einen eigenen, geschützten Bereich mit Kundenliste, Vertrag und Rechnungsdaten je Kunde, damit die Abrechnung später nur noch Zahlen ergänzen muss.

Erster Bau-Abschnitt aus dem [Konzept](../konzept/betreiber-bereich.md) und [ADR 0069](../decisions/0069-betreiber-bereich-abrechnung-und-provision.md). Sirat hat am 2026-12-08 entschieden, nicht auf das Voice-Modul zu warten. Provision, Kosten und Marge bleiben bis dahin leer.

**Vorführung:** je Scheibe, siehe Tabelle.

## Einordnung

- **Berührt:** [FEST] Regel 6 (zugestimmte Ausnahmen: Betreiber-Zugang, Preisliste, Konto, Protokoll ohne `tenant_id`), Regel 8 · [STACK] ADR 0069 · [OFFEN] Q98, Q112, Q114
- **Business Brain:** A31 `[Entschieden]`, Akzeptanz beim Wirt `[Unvalidated]`; Seite `Preismodell fluvo`
- **Nicht Teil dieses Epics:** Abrechnungszeilen, Monatsblatt, PDF und CSV, Kosten und Marge, Kostensatz-Datei, Messung Voice und WhatsApp, Freischaltung aus dem Vertrag ([FEST] Nr. 5, braucht `architect`), Notizen, Startseite mit Kacheln

## Scheiben

| # | Paket | Inhalt | Vorführung |
|---|---|---|---|
| S1 | [AP-206](AP-206-betreiber-zugang-datenbank.md) | Datenbank-Zugang `fluvo_operator`, erste Betreiber-Tabellen, `withOperator`, Regeln nachziehen | Zugriff auf Bestellungen wird von der Datenbank abgelehnt |
| S2a | [AP-207](AP-207-betreiber-konten-anmeldung.md) | Konten mit Passwort und zweitem Faktor, Befehle auf dem Server, Anmelde-Routen mit Sitzung | Im Terminal: Konto anlegen, anmelden, Sperre, freigeben, abmelden |
| S2b | [AP-208](AP-208-betreiber-anmelde-seite.md) | App-Hülle `apps/web-operator`, Anmelde-Seite, Auslieferung je Rechnername | Im Browser anmelden und abmelden; Annahme unverändert |
| S2c | [AP-209](AP-209-betreiber-adresse-server.md) | Eigene Adresse, Zertifikat, Betreiber-Zugang des Programms auf dem Server | Anmelden unter der Betreiber-Adresse auf dem Server |
| S3a | [AP-212](AP-212-betreiber-vorschritt-kundenverzeichnis.md) | Verzeichnis der Restaurants, Sitzungsprüfung als Baustein, Protokoll mit Kunden-Kennung, Rechte-Wächter für zwei Sorten Tabellen | Restaurant anlegen, Betreiber-Zugang findet es im Verzeichnis |
| S3-0 | [AP-213](AP-213-betreiber-app-geruest.md) | Gerüst der App: Seitenleiste, Seitenwechsel, Platz je Bereich | Seitenleiste; Neuladen und Zurück halten die Seite |
| S3b | [AP-214](AP-214-betreiber-preisliste.md) | Preisliste als Fassungen | Fassung anlegen, gültige Fassung am Stichtag |
| S3c | [AP-215](AP-215-betreiber-kundenliste.md) | Kundenliste und Kopf der Kundenseite | Beide Test-Restaurants erscheinen |
| S3d | [AP-246](AP-246-betreiber-vertrag.md) | Vertrag mit Verlauf | Vertrag aus der Preisliste ableiten, zweite Fassung anlegen |
| S4a | [AP-216](AP-216-betreiber-rechnungsdaten-server.md) | Rechnungsdaten je Kunde: Speichern und Ändern auf dem Server | Daten ändern; Protokoll und Log ohne Inhalte |
| S4b | folgt | Rechnungsdaten: Block auf der Kundenseite | Daten im Browser pflegen |

Reihenfolge S1 → S2a → S2b, danach S2c unabhängig von allem. S3a zuerst, dann das Gerüst S3-0; danach S3b und S3c nebeneinander, S4a erst nach Nachtrag des `architect` und Sirats Zustimmung zum Schreibrecht; S3d braucht S3b und S3c, S4b braucht S3c und S4a. Jede Scheibe in eigenem Arbeitsordner (Sirat 2026-12-10).

## Abnahmekriterien

- [ ] S1, S2a bis S2c, S3a, S3-0, S3b bis S3d, S4a und S4b sind einzeln vorgeführt und von Sirat bestätigt
- [x] ADR 0071 „Betreiber-Zugang“ liegt vor und ist angenommen — Sirat, 2026-12-09, nach Gegenlesen durch `security-reviewer` und Rat
- [ ] Die Annahme am Tablet läuft unverändert
- [ ] Nichts schaltet ein Modul frei; `hasEntitlement` ist unverändert — stimmt am 2026-12-30, gilt bis zum Ende des Epics
- [x] Roadmap Schritt 7 nennt den Betreiber-Bereich statt „Stripe Meters“

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Zerlegung (erledigt 2026-12-08) |
| 2 | `architect` | ADR 0071: Erreichbarkeit, Sitzungen, Geheimnis des zweiten Faktors |
| 3 | je Scheibe | siehe Scheiben-Paket |

## Schritte

S1 bis S4a sind gebaut und stehen auf `fertig (geprüft)`. Es fehlt S4b.

## Arbeitszyklus

Läuft je Scheibe im Scheiben-Paket.

- [x] 1 · Planen — Plan vom `planner` liegt vor (2026-12-08), **Sirat hat freigegeben** am 2026-12-08

## Braucht von Sirat

- Erreichbarkeit: entschieden 2026-12-08 — eigene Adresse (eigener Rechnername); Einzelheiten hält ADR 0071 fest
- Sitzungen: entschieden 2026-12-08 — im Arbeitsspeicher, keine weitere Tabelle; nach jedem Einspielen neu anmelden
- Zweiter Faktor einrichten: entschieden 2026-12-08 — Schlüssel als Text, keine neue Abhängigkeit
- Sperre und Sitzungsdauer: zugestimmt 2026-12-08 — Zahlen wie in ADR 0071 (zwei Stufen: Pause nach falschen Passwörtern, harte Sperre nach falschen Codes)
- Passwort-Pause: entschieden 2026-12-09 — zählt je Konto und Herkunft, damit ein Fremder den Betreiber nicht aussperren kann; die harte Sperre nach falschen Codes bleibt je Konto
- Dauerangriff auf die Anmeldung: entschieden 2026-12-09 — Restrisiko getragen; Notweg ist eine vorübergehende Adress-Freigabe am Türsteher, steht in der Ernstfall-Anleitung (AP-209)
- Konto-Befehle: entschieden 2026-12-08 — im laufenden Programm-Container, nicht im Wartungs-Container; ADR 0069 Abschnitt A wird nachgezogen
- Passwort: entschieden 2026-12-09 — Sirat tippt es am Server-Befehl selbst verdeckt ein (mindestens 16 Zeichen); der Server erzeugt und zeigt keins
- Schnitt der Anmeldung: entschieden 2026-12-09 — drei Scheiben (Konten und Anmeldung im Hintergrund, Anmelde-Seite, Server-Teil)
- Kanban: Sirat pausiert kein laufendes Code-Paket (2026-12-08); der Bau-Platz ist damit überbelegt, bewusst in Kauf genommen
- Parallelbau: entschieden 2026-12-10 — unabhängige Scheiben laufen gleichzeitig in eigenen Arbeitsordnern; das WIP-Limit aus ADR 0018 ist für dieses Epic bewusst ausgesetzt
- Restaurants: entschieden 2026-12-10 — eigenes Verzeichnis („Weg C“), Nachtrag ADR 0069

## Ergebnis

Offen: S4b (Rechnungsdaten auf der Kundenseite) ist nicht begonnen und braucht Sirats Ansage. Zum selben Epic gehören AP-222, AP-223, AP-224 und AP-245, alle fertig.
