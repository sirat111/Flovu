# AP-294 · Betreiber-Bereich sagt die Wahrheit

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-26 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat (Verbesserungsprogramm)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-26
- **Phase:** Sichern
- **Rang:** 2.95432 — Risiko: Ein gekündigter Vertrag wird von selbst wieder aktiv, und eine Preisänderung verschwindet ohne Meldung; vor dem Benutzen des Betreiber-Bereichs nötig
- **Epic:** —
- **In Arbeit seit:** 2026-12-26 · **Fertig am:** 2026-12-27

## Ziel

> Als Betreiber will ich mich darauf verlassen, dass der Betreiber-Bereich sagt, was wirklich gilt, damit eine Kündigung eine Kündigung bleibt und keine Eingabe still verschwindet.

Zweite Hälfte von „Vor dem Einschalten des Betreiber-Bereichs“. Der Bereich ist in Produktion aus und bleibt es.

**Vorführung** (nur bei Code): siehe „Ergebnis“.

## Einordnung

- **Berührt:** [FEST] Verträge und Preislisten nur anfügen (unverändert) · [STACK] ADR 0069 und 0075 (Nachträge angenommen am 2026-12-26) · [OFFEN] Q116 (Einschalten) bleibt offen
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Abrechnungsregeln, Preise und Beträge, Anmeldung, Telefon-Modul, Löschregeln und Fristen, Drucken der Auskunft (ADR 0066)

## Abnahmekriterien

- [x] Kündigung mit später geplanter Fassung: Das Formular fragt ausdrücklich und kündigt die geplante mit; der Server lehnt sie sonst ab. Nichts wird überschrieben oder gelöscht.
- [x] Die Hinweise am Datum und am Status widersprechen sich nicht.
- [x] Preisliste in zwei Fenstern: Das zweite bekommt eine verständliche Ablehnung statt die Änderung des ersten zurückzunehmen; Eingetipptes bleibt stehen.
- [x] Nach einem Speichern mit unklarem Ausgang sagt die folgende Ablehnung „vermutlich schon angelegt“ statt „wurde nicht angelegt“.
- [x] Fünf Minuten vor dem spätesten Ende sagt die Restaurant-App es deutlich an; die Endseite nennt eine verworfene Eingabe und bietet den Weg zurück. Geprüft mit gestellter Uhr.
- [x] „Alles löschen“ sagt sofort, dass Bestellungen ohne Rufnummer stehen bleiben.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-testlauf`, `fluvo-design-system`, `fluvo-accessibility`, `fluvo-offline-pwa`, `fluvo-multi-tenant`, `fluvo-compliance` | Testläufe, Oberfläche, Mandant, Personendaten |
| 2 | Prüfer laut `node tools/review-proof/cli.mjs plan` | Prüfung ohne Vorwissen |

## Schritte

1. **Kündigung:** Der Kern des Schreibwegs lehnt eine Kündigung ab, solange später eine nicht gekündigte Fassung gilt; mit der ausdrücklichen Angabe „mit kündigen“ legt er in derselben Transaktion je späterem Beginn eine gekündigte Fassung an.
2. **Preisliste:** Die Anfrage nennt die zuletzt gesehene Fassung; der Server vergleicht unter einer Sperre.
3. **Netzfehler:** Eine Ablehnung nach unklarem Ausgang bekommt einen eigenen Text, bei Vertrag und Preisliste.
4. **Ende des Zugriffs:** Ansage fünf Minuten vorher, Satz zur verworfenen Eingabe, Link zurück.
5. **Löschmeldung:** war am Stand vom 2026-12-26 schon behoben, samt Tests (`OwnerCustomerData.test.tsx`); nichts geändert.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag aus dem Verbesserungsprogramm, **Sirat hat freigegeben** am 2026-12-26
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot aus dem richtigen Grund (Kündigung, Preisliste, Netzfehler, Ende des Zugriffs)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `react-reviewer`, `a11y-architect`, `type-design-analyzer` (ohne Vorwissen), Blocker: einer, behoben (Rückfrage beim Speichern)
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-26; die drei Betreiber-Abläufe im Browser grün, Bilder hell und dunkel angesehen
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-27; durchgespielt: Kündigung mit späterer Fassung; nicht durchgespielt: Preisliste in zwei Fenstern, Endseite des Zugriffs

## Braucht von Sirat

- Vorführung bestätigen. Die Nachträge zu ADR 0069 und 0075 sind seit dem 2026-12-26 angenommen.
- Vor dem Einschalten (Q116) entscheiden: Soll auch das Ende nach 15 Minuten ohne Handlung vorher angesagt werden? Soll „Zugriff beenden“ mit offener Eingabe erst nachfragen?

## Ergebnis

- **Kündigung:** Der Server lehnt eine Kündigung ab, solange danach noch eine nicht gekündigte Fassung gilt. Das Formular fragt und nennt die Tage; mit dem Ja entsteht je Tag eine gekündigte Fassung. Der Hinweis am Datum sagt nicht mehr „bleibt unverändert“, wenn gekündigt wird.
- **Preisliste:** Das zweite Fenster bekommt „Inzwischen gibt es eine neuere Fassung.“, seine Eingaben bleiben stehen.
- **Netzfehler:** Nach unklarem Ausgang sagt die Ablehnung „Vermutlich schon angelegt.“ und verweist auf den Verlauf.
- **Ende des Zugriffs:** Ansage höchstens fünf Minuten vorher im Balken und einmal als Meldung, bei offenem Blatt im Blatt selbst. Die Endseite nennt eine verworfene Eingabe und trägt den Weg zurück als Link; von selbst zurück geht es nur nach „Zugriff beenden“.
- **Löschmeldung:** war schon behoben.
- Keine Migration, keine neue Abhängigkeit. Der Schalter ist unberührt (Q116).

**Vorführung** (Testumgebung, erfundene Daten):

1. Kunde mit einer für später geplanten Fassung öffnen, „Neue Fassung“, Status „gekündigt“, „Fassung anlegen“: Die Frage nennt den späteren Tag. „Mit kündigen“: Der Vertrag steht als gekündigt da, im Verlauf zwei neue Zeilen.
2. „Neue Fassung“ der Preisliste in zwei Fenstern öffnen, im zweiten anlegen, dann im ersten: Meldung statt stiller Rücknahme, die Beträge stehen noch da.
3. In den Betrieb gehen, eine Bestellung anfangen, im Betreiber-Bereich abmelden, in der Restaurant-App „Neu laden“: Die Endseite nennt die verworfene Eingabe und den Weg zurück.
4. Die Ansage fünf Minuten vorher zeigt `pnpm test:e2e:throwaway e2e/betreiber-zugriff.spec.ts` als Bild (`endet-bald-…`, mit offenem Blatt `endet-bald-blatt-…`).

**Reste:**

- Das Ende nach 15 Minuten ohne Handlung wird nicht eigens angesagt; der Balken nennt es wie bisher.
- Ein offenes Blatt in einer sonst leeren „Neuen Bestellung“ zählt nicht als offene Eingabe.
- Nach „Zugriff beenden“ steht der Satz zur verworfenen Eingabe nur kurz da, weil es von selbst zurückgeht.
- Steht die Seite ganz oben, liegt die Meldung 15 Sekunden über dem Balken mit demselben Satz; unten verdeckte sie „Speichern“. Bei etwa 760 bis 1024 px Breite verdeckt sie dort einen Teil von „Zugriff beenden“ (bei 800 px knapp die Hälfte); ein Tipp auf sie löst nichts aus.
- Ist die Übersicht gerollt, steht die Meldung unter der klebenden Jetzt-Leiste. Beim Rollen dorthin gleitet die Leiste über sie. Bei sehr wenig Höhe kann ein Fokusziel so lange zum Teil verdeckt sein (gemessen in der Übersicht bei 640 × 400 und 320 × 256), bei 320 × 180 rechnerisch auch ganz und in jeder Ansicht. Vor dem Einschalten messen; Ausweg: die Meldung dort mitrollen lassen.
- Bei 320 px Breite kann der Hinweis unter einer hohen Rückfrage den unteren Rand ihres letzten Knopfs verdecken.
- Nicht mit einem echten Vorleser (NVDA, TalkBack) geprüft.
