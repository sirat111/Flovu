# AP-288 · Kleine Ärgernisse am Tablet

- **Status:** in Arbeit
- **Angelegt:** 2026-12-26 · **Zuletzt geändert:** 2026-12-26
- **Herkunft:** Vorschlag Jarvis (Audit Dezember 2026)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-26
- **Phase:** Sichern
- **Rang:** 2.95428 — Nutzen: Die App nimmt niemandem mehr einen Tipp, eine Eingabe oder den Blick auf die Liste weg
- **Epic:** —
- **In Arbeit seit:** 2026-12-26 · **Fertig am:** —

## Ziel

> Als Annahme-Kraft und als Inhaber will ich, dass die App in kleinen Dingen tut, was ich erwarte, damit mich im Betrieb nichts aufhält und keine Eingabe verloren geht.

**Vorführung:** Sirat klickt die behobenen Punkte am Rechner durch, je zwei bis vier Klicks (unten).

## Einordnung

- **Berührt:** nichts ([FEST], [STACK] und [OFFEN] unberührt)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Betreiber-App, Aufbewahrungsfristen, Datenbank, Server-Routen, Anmeldung, Telefon-Modul

## Abnahmekriterien

- [x] 1 · Die Leiste „Jetzt“ deckt bei 400 % Vergrößerung die Liste nicht mehr zu; in normaler Größe klebt sie weiter — Browser-Test `e2e/jetzt-leiste-zoom.spec.ts` (200 % und 400 % mit der Tastatur, dazu drei normale Größen)
- [x] 2 · Ein angefangener Feiertag hält das App-Update auf, bis er eingetragen oder geleert ist — drei Tests in `OwnerOffers.holidays.test.tsx`
- [x] 3 · Ein Doppeltipp auf „Erledigt“ öffnet nicht den nächsten Rückruf, „Rückgängig“ bleibt — Tests in `Shell.callbacks.test.tsx`, dazu echte Fingertipps in `e2e/tipp-schutz.spec.ts`
- [x] 4 · Papier-Hinweis am ruhenden Tablet nur nach gescheiterter Gesundheitsprüfung — war schon behoben (AP-258), Test „bleibt ohne Papier-Hinweis, wenn nur die Abfrage scheitert und die Prüfung gelingt“ grün (`App.live-outage.test.tsx`)
- [x] 5 · „Vorläufig, Angabe des Anwalts“ steht nicht mehr in der App — war schon behoben (AP-267), Test grün (`OwnerCustomerData.retention.test.tsx`)
- [x] 6 · Überall „die PIN“ — sichtbar war es schon überall richtig (AP-267, AP-274); vier Kommentare im Code angeglichen
- [x] 7 · Läuft die Inhaber-Sitzung bei offenem Blatt ab, steht danach wieder `/` in der Adresse — `App.expired-sheet.test.tsx`; galt genauso für die Annahme auf `/neu`
- [x] `pnpm check:throwaway` grün; Prüfer ohne Vorwissen ohne Blocker

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, Skills `fluvo-offline-pwa`, `fluvo-design-system`, `fluvo-accessibility`, `fluvo-testlauf` | Nachprüfen, Tests, Umbau |
| 2 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Umbau, ohne Vorwissen |

## Schritte

1. Jeden Punkt am heutigen `main` nachprüfen.
2. Tests für die Punkte 1, 2, 3 und 7, rot.
3. Beheben, gezielt testen, Bildschirme hell und dunkel ansehen.
4. Prüfen lassen, volle Kette, Entwurf.

## Arbeitszyklus

- [x] 1 · Planen — Freigabe des Programms und Start durch Sirat am 2026-12-26
- [x] 2 · Testen zuerst — die Tests zu 1, 2, 3 und 7 waren am alten Stand rot, aus dem richtigen Grund
- [x] 3 · Bauen — gezielte Tests grün
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `a11y-architect` ohne Vorwissen, keine Blocker; ihre Hinweise sind eingearbeitet oder stehen unter „Reste“
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-26, dazu die betroffenen Browser-Tests und `pnpm audit --prod`; die wöchentliche Abdeckungsmessung lief nicht
- [ ] 6 · Vorführen und Sichern — Vorführung mit Sirat steht aus

## Braucht von Sirat

- Vorführung und Merge

## Ergebnis

Behoben sind 1, 2, 3 und 7, alles in `apps/web-staff`. 4, 5 und der sichtbare Teil von 6 waren am heutigen `main` schon erledigt.

- **1:** Die Leiste klebt nur, wenn sie höchstens die halbe Fensterhöhe braucht, sonst rollt sie mit (`styles.css`).
- **2:** Ein gefülltes Feld oder ein laufender Befehl hält das selbsttätige App-Update auf.
- **3:** Nach „Erledigt“ zählt der zweite Tipp eines Doppeltipps nicht. Ein einzelner Tipp anderswo wirkt sofort, auch auf „Rückgängig“; Tastatur und Bedienhilfen ebenso.
- **7:** Die Adresse wird erst zurückgestellt, wenn das Blatt seinen Verlaufseintrag zurückgenommen hat.
- **Aus der Prüfung dazu:** Verschwindet eine Rückruf-Zeile mit Tastatur-Fokus, rollt das neue Ziel ins Bild.

### Vorführung

Start: `pnpm serve:callbacks:throwaway`, dann http://localhost:3000. Geräte-Code, PINs und Einrichtungs-Link stehen im Terminal; alles erfunden.

- **1:** Als Annahme anmelden → mit Strg + „+“ auf 400 % → rollen: Die Leiste rollt mit weg. Strg + 0 → sie klebt wieder oben.
- **2:** Hier nicht zu sehen, ein App-Update kommt nur mit einer neuen Fassung. Beleg sind die Tests.
- **3:** Bei „Zurückrufen“ auf „Ansehen“ → „Erledigt“ schnell doppelt klicken: Kein Blatt geht auf, „Rückgängig“ steht da → „Rückgängig“ holt den Rückruf zurück.
- **4:** Übersicht offen lassen, nichts tun: Es kommt kein Papier-Hinweis. Server im Terminal mit Strg + C beenden: Er kommt.
- **5:** Als Inhaber „Kundendaten“ öffnen → „Löschfristen“: kein Hinweis auf den Anwalt.
- **6:** Als Inhaber „Mitarbeiter und Geräte“ → „Person anlegen“ → „Weiter zur PIN“: überall „die PIN“.
- **7:** Als Inhaber „Mitarbeiter und Geräte“ → „Person anlegen“ → mit F12 unter „Application“ das Cookie löschen → in ein anderes Fenster und zurück: In der Adresse steht nur noch `/`.

### Reste

- **Doppeltipp auf „Ansehen“:** Der zweite Tipp kann im frisch geöffneten Rückruf-Blatt „Erledigt“ oder den Rand daneben treffen. War schon vorher so; die Blätter der Bestellung haben dagegen einen Schutz (`useSheetTapGuard`), dieses noch nicht. Vorschlag: als kleines Folge-Paket.
- **Geräteart in der Geräteliste (6):** Beim Einrichten setzt der Server immer „Annahme-Tablet“. Besser ginge es nur mit einer Änderung an Server und Anmeldung, deshalb weggelassen.
- **Halb getipptes Datum (2):** hält das Update nicht auf, weil der Browser es noch nicht meldet; am Tablet mit Kalender kommt das nicht vor.
- **Weggerollte Leiste (1):** Bei starker Vergrößerung und gesperrtem Ton meldet nur die Ansage für Vorleser eine neue Bestellung, wenn jemand weitergerollt ist.
- **Prototyp `inhaber-kundendaten` (5):** zeigt den gestrichenen Satz noch.
- **„Rückgängig“ mit Vorleser:** Die fünf Sekunden warten nur auf die Tastatur, nach einem Tipp laufen sie ab; war schon vorher so.
- **Von Hand offen:** echtes Tablet, TalkBack, Schaltersteuerung.
