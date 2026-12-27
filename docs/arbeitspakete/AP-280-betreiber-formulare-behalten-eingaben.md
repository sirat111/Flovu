# AP-280 · Betreiber-Formulare behalten Eingaben

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-25 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat (Verbesserungsprogramm)
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm)
- **Phase:** Vorführen und Sichern
- **Rang:** 2.95427 — Nutzen: Ein Klick auf „Zum Kunden“ oder die Zurück-Taste löscht keinen halb ausgefüllten Vertrag mehr
- **Epic:** —
- **In Arbeit seit:** 2026-12-25 · **Fertig am:** 2026-12-27

## Ziel

> Als Betreiber will ich gefragt werden, bevor meine Eingabe verschwindet, damit mich ein falscher Klick oder eine abgelaufene Sitzung nicht unbemerkt Arbeit kostet.

Bisher war ein ausgefüllter Vertrag nach „Zum Kunden“ oder „Zurück“ ohne Frage weg. Danach fragt jedes Formular der Betreiber-App nach, wenn etwas geändert ist, und eine abgelaufene Sitzung sagt, dass die Eingabe nicht gespeichert wurde.

**Vorführung** (nur bei Code): `pnpm demo:betreiber:throwaway`, anmelden, einen Kunden öffnen → „Vertrag anlegen“, einen Preis ändern, „Zum Kunden“ klicken: Die Rückfrage kommt, „Weiter bearbeiten“ zeigt den Preis unverändert. Dasselbe mit der Zurück-Taste und mit „Abmelden“. Ohne Änderung wechselt die Seite wie bisher sofort.

## Einordnung

- **Berührt:** [STACK] ADR 0032 (Design-System), ADR 0069 und ADR 0071 (Betreiber-Bereich, nichts im Browser-Speicher). Keine Entscheidung geändert.
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Server, Migration, Preisberechnung, `apps/web-staff`; Eingaben über die Neu-Anmeldung retten (Frage unten). Der Betreiber-Bereich bleibt in Produktion ausgeschaltet.
- **Bewusste Ausnahme:** Die Anmelde-Seite fragt nicht. In der App führt kein Weg von ihr weg, die Zurück-Taste lässt ihre Felder stehen, und Name, Passwort und Einmal-Code sind keine Arbeit, die verloren geht.

## Abnahmekriterien

- [x] Ist etwas geändert, fragen Link im Formular, Menüpunkt, „Abbrechen“, „Abmelden“ und die Zurück-Taste nach: „Weiter bearbeiten“ (Haupthandlung) oder „Verwerfen“.
- [x] Ist nichts geändert, geht es wie bisher ohne Frage weiter.
- [x] Nach „Weiter bearbeiten“, Escape oder Klick daneben steht alles da wie vorher, Adresse und Fokus auch.
- [x] Neu laden oder Fenster schließen: Der Browser fragt, aber nur, solange etwas geändert ist.
- [x] Wer während des Speicherns weggeht, sieht danach beim Kunden und in der Preisliste den neuen Stand; schlägt das Speichern fehl, steht es sichtbar da.
- [x] Läuft die Sitzung ab, während etwas eingetippt ist, sagt die Anmelde-Seite, dass die Eingabe nicht gespeichert wurde. Nichts Eingetipptes landet im Browser-Speicher oder in der Adresse.
- [x] Ein Test wird rot, wenn ein neues Formular den gemeinsamen Baustein nicht benutzt.
- [x] Ein Browser-Test spielt den Vertrag einmal ganz durch; axe und Tastatur auf der Rückfrage geprüft.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-design-system`, `fluvo-accessibility`, `fluvo-testlauf` | Bausteine, Fokus, Testläufe |
| 2 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `security-reviewer` | Prüfung ohne Vorwissen, Sicherheit für den Sitzungsablauf |

## Schritte

1. Tests je Formular (Vertrag, Preisliste, Stichtag, Einmal-Code): jeder Weg hinaus, mit und ohne Änderung; Sitzungsablauf; Weggehen während des Speicherns.
2. Eigener kleiner Baustein in der Betreiber-App, kein neues Paket: Formular-Rahmen, Sperre im Seitenwechsel, Rückfrage in der Hülle.
3. Alle Formulare umstellen, Sicherungstest, Browser-Test.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag aus dem Verbesserungsprogramm, **Sirat hat freigegeben** am 2026-12-23
- [x] 2 · Testen zuerst — 78 Fälle rot, bevor der Code dazu entstand (keine Rückfrage, kein Hinweis, alter Stand); für die Befunde der Prüfer rund 45 weitere, ebenfalls zuerst rot
- [x] 3 · Bauen — Tests der Betreiber-App grün, Browser-Tests des Betreiber-Bereichs grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `react-reviewer`, `a11y-architect`, `security-reviewer` (ohne Vorwissen); zwei Blocker behoben und nachgeprüft (falsche Auskunft über ein unklares Speichern; verlorene Fehlermeldung beim Sitzungsende), offen: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün am 2026-12-25 (8.601 Tests; 681 Tests der Betreiber-App gehören dazu), alle 11 Browser-Tests des Betreiber-Bereichs grün samt axe hell, dunkel, 320 px und Zoom; `pnpm audit --prod` ohne Fund; voller Browser-Lauf nur in der CI
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-27

## Braucht von Sirat

- Vorführung bestätigen.
- **Dürfen Eingaben eine Neu-Anmeldung überleben?** Heute sind sie nach 30 Minuten Leerlauf weg, jetzt mit klarer Ansage. Empfehlung: **so lassen.** Der Vertrag enthält Geschäftsdaten eines Kunden; nach dem Ablauf der Sitzung soll davon nichts mehr in der offenen Seite liegen, und ein Formular ist in wenigen Minuten neu ausgefüllt. Falls doch: nur im Arbeitsspeicher der offenen Seite, nur für dasselbe Konto, höchstens für kurze Zeit, nie im Browser-Speicher — als eigenes Paket mit Nachtrag zu ADR 0071.

## Ergebnis

**Entstanden** (nur `apps/web-operator`, kein neues Paket, kein Servercode, keine neue Abhängigkeit): Rahmen `InputForm` um jedes Formular; Sperre im Seitenwechsel (`router.tsx`); Rückfrage in der Hülle (`leave-question.tsx`); `runSave` merkt sich den Ausgang jedes Speicherns (`unsaved-input.ts`); späte Meldungen (`late-notes.tsx`); Satz zur Eingabe auf der Anmelde-Seite (`session/end.ts`).

**So verhält es sich:**

- Während gespeichert wird, fragt das Weggehen nicht: Die Eingabe ist unterwegs. Nur vor dem Schließen des Fensters fragt der Browser, sonst bräche das Speichern ab.
- Endet die Sitzung, sagt die Anmelde-Seite „nicht gespeichert“, „unklar, sieh nach“ oder „noch gespeichert“ und berichtigt sich, sobald eine späte Antwort es klärt.
- Lässt sich der Stand nach dem Speichern nicht neu laden, bleibt der alte mit einem Hinweis stehen; Getipptes auf derselben Seite bleibt.
- „Abmelden“ sagt in der Rückfrage dazu, dass man noch angemeldet ist.

**Zwei bestehende Tests geändert,** weil sich die Anforderung geändert hat: Sie verließen ein ausgefülltes Formular ohne Frage und beantworten jetzt die Rückfrage mit „Verwerfen“ (`contract-form.test.tsx`, `enter-restaurant.test.tsx`), ebenso `e2e/betreiber-vertrag.spec.ts`.

**Reste:**

- Nach einem angehaltenen „Vorwärts“ führt „Zurück“ auf die Vorwärts-Seite. Gefragt wird trotzdem. Empfehlung: so lassen.
- War die Preisliste beim Öffnen des Vertrags nicht ladbar, fragt die App auch nach dem Zurückstellen des Datums. Empfehlung: so lassen, es geht nichts verloren.
- Rät das Formular bei „unklar“ zum Nachsehen, verwirft der Link dorthin nach der Rückfrage die Eingabe. Empfehlung: diesen Link in einem neuen Tab öffnen, kleines eigenes Paket.
- Scheitern zwei Verträge verschiedener Kunden, sind ihre Meldungen gleich beschriftet; nur der Link unterscheidet sie. Empfehlung: Anfang der Kennung ergänzen, falls es vorkommt.
- Wer während eines hängenden „Abmelden“ noch speichert und dieses Speichern scheitert vor dessen Antwort, erfährt es nicht. Empfehlung: so lassen, sehr selten.
- Kommt eine alte Antwort auf „Abmelden“ erst nach einer neuen Anmeldung an, löscht sie deren Cookie; die nächste Anfrage führt zur Anmeldung. War vorher schon so, sehr selten.
- Ein zweiter Tab merkt nicht, dass inzwischen ein anderes Konto angemeldet ist. War vorher schon so; braucht den Server.
- Nur von Hand prüfbar: Vorleser (NVDA) auf Rückfrage und späten Meldungen, zweimal schnell „Zurück“ im echten Chrome (er überspringt womöglich Einträge; dann fragt der Browser selbst).
