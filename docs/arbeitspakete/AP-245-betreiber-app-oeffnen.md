# AP-245 · Betreiber-Bereich: Restaurant-App im Zugriff öffnen (S4)

- **Status:** in Arbeit
- **Angelegt:** 2026-12-19 · **Zuletzt geändert:** 2026-12-23
- **Herkunft:** Vorschlag Jarvis (nach Sirats Vorführung am 2026-12-19: „ich kann nur ansehen“)
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Schritt 1, danach Schritte 2 bis 4)
- **Phase:** 6 · Vorführen und Sichern
- **Rang:** 5.64 — Nutzen: ohne geöffnete App kann der Betreiber im Browser nicht helfen; Risiko: ein Fehlklick steht unveränderlich im Event-Log eines Kunden
- **Epic:** AP-205
- **In Arbeit seit:** 2026-12-23 · **Fertig am:** —

## Ziel

> Als Betreiber will ich im Betrieb eines Kunden in der Restaurant-App handeln, damit ich einem Restaurant beim Bedienen helfen kann.

Seit [AP-223](AP-223-betreiber-kundenzugriff-schreiben.md) erlaubt der Server dem Betreiber 64 ändernde Wege; die App sperrt im Zugriff weiter jede Handlung ([AP-222](AP-222-betreiber-kundenzugriff.md)). Dieses Paket öffnet in der App genau das, was der Server erlaubt, und lässt alles andere sichtbar gesperrt. Am Server ändert sich nur, dass er der App sagt, was der Betreiber darf.

Baut auf AP-223 und [AP-224](AP-224-betreiber-kundenzugriff-haertung.md) auf. Beide liegen seit 2026-12-22 auf `main` ([Flovu#368](https://github.com/sirat111/Flovu/pull/368), [Flovu#369](https://github.com/sirat111/Flovu/pull/369)); damit ist Sirats Voraussetzung für den Bau erfüllt.

**Vorführung** (nur bei Code): je Schritt im Browser über `pnpm serve:betreiber:throwaway` (Wegwerf-Datenbank, Schalter an). Sirat geht in Restaurant A und schaltet eine Bestellung weiter (Schritt 1), nimmt eine Bestellung auf (Schritt 2), ändert einen Preis der Karte (Schritt 3), trägt einen Schließtag ein (Schritt 4). Im Verlauf der Bestellung und im Inhaber-Protokoll steht „Betreiber“. Person anlegen, Tagesabschluss und Gesamtpreis von Hand bleiben sichtbar gesperrt. Vor dem Bau sieht Sirat den Entwurf im Prototyp.

## Einordnung

- **Berührt:** [FEST] Regel 3 (ein Eingang), Regel 6, Regel 7, Regel 8, [FEST 11] (Personen-Ausnahmen) · [STACK] [ADR 0075](../decisions/0075-betreiber-zugriff-auf-kundenbetrieb.md) (Nachtrag nötig: löst Nachtrag 2026-12-17 Punkt 1 und Punkt 9 des Nachtrags zur zweiten Scheibe ab), ADR 0013, ADR 0060, ADR 0076, ADR 0032 · [OFFEN] Q116, Q112
- **Business Brain:** Auftragsverarbeitung (Restaurant verantwortlich, flovu Auftragsverarbeiter) — `wiki/syntheses/DSGVO & Regulierung Deutschland — Tiefenrecherche.md`; zum Support-Zugriff selbst steht dort nichts
- **Nicht Teil dieses Pakets:** weitere Server-Wege für den Betreiber (KI-Annahme schalten, Durchstell-Nummer, Kundensuche, Rückruf-Zettel, Fehler-Meldeweg); Live-Meldung im Zugriff; Ablage auf dem Rechner; zusätzliche Kennzeichnung je Handlung über Verlauf und Inhaber-Protokoll hinaus; Seiten für Kontaktdaten des Betriebs und Durchstell-Nummer (gibt es in der App nicht); Einschalten in Produktion (Q116)

## Abnahmekriterien

- [x] Vor Schritt 1 liegt ein Entwurf im Prototyp für „gesperrt neben offen“ und den neuen Hinweisbalken vor, und Sirat hat ihn gesehen
- [x] Die App erfährt vom Server, was der Betreiber darf; ein Test hält, dass diese Auskunft genau dem entspricht, was die Sitzungsprüfung durchlässt (jeder freigeschaltete Weg trägt eine Befugnis, kein gesperrter)
- [x] Standard bleibt „gesperrt“: Ohne Auskunft oder mit leerer Auskunft ist im Zugriff jede ändernde Handlung gesperrt; ein Bedienelement ohne zugeordnete Befugnis bleibt im Zugriff immer gesperrt
- [x] Schritt 1: Der Betreiber kann eine Bestellung weiterschalten, quittieren, stornieren, Notiz und Zeit ändern, die Adresse nachtragen, nachdrucken und über die Tagessuche finden; im Verlauf steht jede dieser Handlungen als „Betreiber“
- [x] Schritt 2: Der Betreiber kann eine Bestellung aufnehmen (Abholung, Mitnehmen, Lieferung, mit Kombi) und eine bestehende ändern; Gesamtpreis von Hand, Mindestbestellwert erlassen und offene Straße oder Hausnummer sind gesperrt und stehen in keiner Anfrage; es gibt keinen Kundenvorschlag und keine Anfrage an die Kundensuche
- [x] Schritt 3: Der Betreiber kann die Karte pflegen (Artikel, Preise, Pflichtangaben, Verfügbarkeit, Archiv, Zutaten, Optionen, Kategorien, Größen, Wahlgruppen)
- [x] Schritt 4: Der Betreiber kann Angebote und Kombis, Liefergebiete und Abholzeit, Öffnungszeiten und Schließtage pflegen und den Hinweis auf unvollständige Bestellungen als gesehen markieren
- [x] Weiter gesperrt, je mit dem sichtbaren Satz „Im Betreiber-Zugriff gesperrt.“ und einem Test „Tipp sendet nichts“: Personen, PIN und Geräte; Auskunft und Löschung von Kundendaten; Aufbewahrungsfristen; Rückruf-Zettel erledigen; Tagesabschluss; Feiertage für Angebote; KI-Annahme schalten
- [x] Kein geöffnetes Bedienelement spricht einen Weg an, den der Server sperrt; lehnt der Server eine geöffnete Handlung trotzdem ab (403), sagt die App das sichtbar und als Ansage; endet der Zugriff mitten in einer Eingabe (401), erscheint „Zugriff beendet“
- [x] Im Zugriff unverändert: nichts wird auf dem Rechner abgelegt (Entwürfe und Idempotenz-Schlüssel nur im Arbeitsspeicher), keine zeitgesteuerte Anfrage (aufgefrischt wird nur nach einer Handlung; bremst der Server eine Suche oder die Vorschau, wiederholt die App sie nach der Wartezeit einmal), keine Live-Verbindung, kein Fehler-Meldeweg
- [x] Der Hinweisbalken sagt „Betreiber-Zugriff auf ‹Restaurant›. Was du änderst, steht dort als ‚Betreiber‘ im Verlauf.“, dazu die Endzeit wie bisher; kein Text der App unterstellt im Zugriff „nur ansehen“ oder verweist den Betreiber aufs Papier
- [x] Der Nebenknopf in einem Hinweis hat einen Rand in der Farbe des Hinweises, hell und dunkel; Baustein im Repo und im Artifact sind gleich, die Entwurfsdatei im Prototyp ist entfernt
- [x] Der Sperrgrund im Zugriff steht in der Farbe des Hinweises, nicht in der Fehlerfarbe, und sitzt sichtbar enger am gesperrten Element als am nächsten anderen
- [x] Gesperrte Bedienelemente bleiben fokussierbar (`aria-disabled`), ihr Grund steht als Text da und ist verknüpft (`aria-describedby`); axe hell und dunkel ohne Befund, Kontrastprüfung grün
- [x] Eine Handlung im Zugriff auf Restaurant A ändert nichts in Restaurant B
- [x] Annahme und Inhaber-Bereich verhalten sich für Personen des Restaurants wie zuvor
- [x] `pnpm check` grün; Browser-Lauf `betreiber-*` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skill `fluvo-design-system`, `a11y-architect` | Entwurf im Prototyp: gesperrt neben offen, neuer Balken |
| 2 | `architect` | Nachtrag zu ADR 0075: Befugnisse in der Sitzungsantwort, was er ablöst |
| 3 | `tdd-guide`, Skills `fluvo-offline-pwa`, `fluvo-design-system`, `fluvo-accessibility`, `fluvo-core-domain` | Tests zuerst je Schritt |
| 4 | `code-reviewer`, `react-reviewer`, `a11y-architect` | jeder Schritt: offene neben gesperrten Handlungen, Grund am Ort |
| 5 | `security-reviewer`, `tenant-isolation-guard`, `type-design-analyzer` | Schritt 1 und 2: Rechte nur vom Server, Form der Befugnisse, Personen-Ausnahmen |
| 6 | `silent-failure-hunter` | Schritt 1 und 2: abgelehnte Handlung und Ende des Zugriffs mitten in der Eingabe |
| 7 | `compliance-guard` | Schritt 2 und 4: Betreiber gibt Gästedaten ein (Q116), gesperrte Pflichtbereiche bleiben zu |
| 8 | `e2e-runner` | Browser-Lauf je Schritt |
| 9 | `doc-updater`, `code-erklaerer`, `architektur-chronist` | Sichern: ADR-Nachtrag, Code-Übersicht, Ist-Architektur |

## Schritte

Ein Paket mit vier Schritten (`planner`, `architect`, 2026-12-19), je ein Pull Request und eine Vorführung. Der Plan ist ganz freigegeben; der Bau wird je Schritt eigens angesagt, und nach Schritt 1 wird neu entschieden (Sirat 2026-12-19).

**Vorab · Entwurf im Prototyp.** Vor Schritt 1 entstehen im Prototyp (`docs/konzept/oberflaechen/prototyp/`) die Zustände „gesperrt neben offen“ (eine gesperrte Handlung neben offenen, eine ganz gesperrte Seite, ein gesperrtes Feld in der Aufnahme) und der neue Hinweisbalken, aus vorhandenen Bausteinen, hell und dunkel, mit Kontrastprüfung. Fehlt ein Baustein, zuerst mit Sirat klären.

1. **Auskunft vom Server, Sperre je Befugnis, bestehende Bestellungen.**
   - Server: Jeder freigeschaltete Weg nennt neben der Freischaltung seine Befugnis (Vorschlag: Bestellungen, Karte, Liefergebiet, Angebote, Öffnungszeiten, Bon, Kontaktdaten). Die Sitzungsantwort des Betreibers trägt die Liste der Befugnisse, berechnet aus den registrierten Wegen, nicht von Hand gepflegt. Welche Wege offen sind, ändert sich nicht.
   - Schema: eine geschlossene Liste der Befugnisse in `packages/schemas`; das Feld in der Sitzungsantwort ist optional, fehlt es, ist alles gesperrt.
   - App: `WriteLockProvider` trägt die gewährten Befugnisse statt „alles gesperrt“. Ein Bedienelement fragt mit seiner Befugnis; ohne Angabe bleibt es gesperrt. So bleiben alle Stellen zu, die ein späterer Schritt noch nicht angefasst hat.
   - Geöffnet: weiterschalten, quittieren, Storno, Notiz, Zeit, Adresse nachtragen, Nachdruck und Entscheidung zum Nachdruck, Tagessuche.
   - Baustein „Hinweis“: Der Nebenknopf in einem Hinweis bekommt einen Rand in der Farbe des Hinweises (Sirat 2026-12-22). Die Regel aus `prototyp/shared/baustein-entwurf.css` wandert nach `bausteine.css` und ins Artifact (Baustein, Beschreibung, Vorschau); die Entwurfsdatei entfällt. Das wirkt in allen Hinweisen der Restaurant-App und des Betreiber-Bereichs. Dazu gehört: Am gesperrten Knopf tritt der Rand zurück, im Kontrastdesign des Systems gilt weiter der Rand des Bausteins, und `kontrast.mjs` bekommt den Rand gegen die Knopffläche bei „Finger drauf“ für Gelb und Rot (gemessen 6,0:1 und 5,7:1 hell, 8,3:1 und 7,3:1 dunkel).
   - Baustein „Sperrgrund“: `.blocked` bekommt die Art `blocked--info` für eine gewollte Sperre, in der Farbe des Hinweises statt der Fehlerfarbe (Sirat 2026-12-22); Regel aus derselben Entwurfsdatei, im Repo und im Artifact; `kontrast.mjs` bekommt dafür die Hinweisfarbe auf der Fläche der Formular-Gruppen (gemessen 7,1:1 hell, 10,6:1 dunkel). Lage: kleinster Abstand zum gesperrten Element, deutlich mehr zum nächsten anderen.
   - Balken: „Betreiber-Zugriff auf ‹Restaurant›. Was du änderst, steht dort als ‚Betreiber‘ im Verlauf.“, Endzeit und der Satz zum früheren Ende wie bisher. Gesperrte Stellen sagen überall „Im Betreiber-Zugriff gesperrt.“, dargestellt nach dem Entwurf im Prototyp. Keine weitere Kennzeichnung je Handlung.
   - Tests zuerst: Auskunft gleich Sitzungsprüfung; ohne Befugnis gesperrt; unbekannte Befugnis öffnet nichts; 403 und 401 mitten in einer Handlung; nach einer Handlung genau ein Auffrischen, kein Takt; Rückruf-Zettel und KI-Schalter bleiben gesperrt; ein zweiter Tipp auf Gesperrtes sagt den Grund erneut an; Browser-Lauf mit axe.
2. **Bestellung aufnehmen und ändern.** Die Aufnahme ist im Zugriff heute nicht erreichbar und wird es. Entwürfe leben nur im Arbeitsspeicher; ein Neuladen verwirft sie. Kein Kundenvorschlag, weil die Kundensuche gesperrt bleibt: Der Betreiber tippt Rufnummer, Name und Adresse von Hand. Die drei Personen-Ausnahmen sind gesperrt; die App leitet das aus derselben Regel im Schema-Paket ab, die der Server prüft, und führt keine eigene Liste. Kombis sind erlaubt. Dazu Ändern und geänderter Bon. Die gesperrte Summenzeile reagiert nicht auf „Finger drauf“ (Regel aus der Entwurfsdatei, Baustein im Repo und im Artifact). Tests zuerst: Aufnahme erreichbar; Ausnahmen gesperrt und in keiner Anfrage; keine Anfrage an die Kundensuche; nichts im Browser-Speicher; Zwei-Tenant; Idempotenz bei doppeltem Tipp; Text ohne Verbindung nennt kein Papier.
3. **Karte.** Die Blätter der Karte fragen die Befugnis; sonst unverändert. Tests je Blatt, Browser-Lauf: Preis ändern.
4. **Übrige Inhaber-Seiten.** Angebote und Kombis (Feiertage daneben gesperrt), Liefergebiete und Abholzeit, Öffnungszeiten und Schließtage, „unvollständig gesehen“. Die ganz gesperrten Seiten (Personen und Geräte, Kundendaten, Tagesabschluss, KI-Annahme) bekommen ihren Hinweis mit dem zweiten Satz nach dem Muster des Entwurfs. Tests je Stelle, an der Offenes neben Gesperrtem steht.

### Schritt 1 · Bauplan (2026-12-23)

Am Code auf `main` geprüft: 64 Wege offen, 16 gesperrt, 3 ruhend, wie geplant. Die Sitzungsantwort kennt noch keine Befugnisse, `WriteLockProvider` nur „alles gesperrt“. Eine Ablehnung (403) zeigt die App an den Bestell-Befehlen schon sichtbar.

**Abweichungen vom Plan, die Schritt 1 mit erledigt:**

- `useWriteLock()` beantwortet heute zwei Fragen: „darf ich das“ und „bin ich im Zugriff“ (Takt, Live-Meldung, `/neu`, Nachtragen nach Ausfall, Papier-Schritte). Beides wird getrennt; sonst liefen mit der ersten Befugnis Takt und Live-Meldung an, und der Leerlauf von 15 Minuten griffe nie.
- Der Sperrgrund steht heute nur einmal im Balken, und alle gesperrten Knöpfe verweisen darauf. Der neue Balken nennt ihn nicht mehr. In der Annahme steht der Grund deshalb am Ort. Der Inhaber-Bereich bleibt in Schritt 1 ganz gesperrt und bekommt einen sichtbaren Hinweis „Im Betreiber-Zugriff gesperrt.“ unter dem Seitentitel; Blätter behalten ihren Grund im Kopf. Schritt 3 und 4 lösen das je Seite ab.
- „Ändern“ hängt an derselben Sperre wie Storno, Notiz und Zeit. Es bleibt bis Schritt 2 einzeln gesperrt, ebenso „Neue Bestellung“, „In Annahme übernehmen“ und der geänderte Bon.
- Ohne Netz verweist der Sperrgrund der Bestell-Befehle aufs Papier. Im Zugriff bekommt er einen Text ohne Papier.
- Die Freischaltung `'allow-write'` wird durch die Befugnis selbst ersetzt; ein offener Weg ohne Befugnis übersetzt dann nicht. Zuordnung: [ADR 0075](../decisions/0075-betreiber-zugriff-auf-kundenbetrieb.md), Nachtrag 2026-12-19 Punkt 2.

**Betroffene Dateien, in Bau-Reihenfolge:**

1. `packages/schemas/src/`: neue Datei für die Befugnisse, `http/session-reads.ts` (optionales Feld), `index.ts`
2. `apps/api/src/`: `plugins/auth.ts` (Freischaltung trägt die Befugnis), `app.ts` (Sammeln beim Registrieren), `routes/session.ts` (Auskunft), die 14 Routen-Dateien mit `OPERATOR_MAY` (nur die Befugnis dazu)
3. `apps/web-staff/src/operator/`: `write-lock.tsx`, `OperatorAccess.tsx`, `AccessBanner.tsx`, `AccessLockToast.tsx`; dazu `App.tsx` und `Shell.tsx` (Zugriff getrennt von Befugnis, Tagessuche durchreichen), `connectivity/` (Takt, Hinweise ohne Netz), `owner/OwnerShell.tsx` (Hinweis)
4. Geöffnet: `orders/use-order-commands.ts`, `end-actions.ts`, `OrderDetailSheet.tsx`, `use-detail-reprint.ts`; `today/DaySearchField.tsx`, `PrintSection.tsx`, `TodayReprintNotice.tsx`; `amend/ReprintNoticeDialog.tsx`
5. Gesperrt mit Grund am Ort: `callbacks/CallbackSheet.tsx`, `ai-intake/`, „Neue Bestellung“ in `Shell.tsx`
6. Bausteine: `design-system/bausteine.css`, `pruefung/kontrast.mjs`, Artifact „flovu Fokus“; `prototyp/shared/baustein-entwurf.css` entfällt bis auf die Regel der Summenzeile (Schritt 2)
7. `e2e/betreiber-zugriff.spec.ts`

**Tests, die zuerst rot sein müssen:**

- Schema: Sitzungsantwort nimmt die Befugnisse an; eine unbekannte lässt sie nicht scheitern und fällt weg
- Server: Jeder offene Weg trägt eine Befugnis; die Auskunft entspricht genau den Befugnissen der offenen Wege; `GET /session` liefert sie dem Betreiber und nie einer Person
- App, Sperre: mit `orders` offen, ohne oder mit unbekannter Befugnis gesperrt; ohne Angabe am Bedienelement gesperrt
- App, Handlungen: weiterschalten, quittieren, Storno, Notiz, Zeit, Adresse nachtragen, Nachdruck, Entscheidung zum Nachdruck und Tagessuche schicken im Zugriff genau eine Anfrage und frischen genau einmal auf
- App, Abbruch: 403 mitten in der Handlung steht sichtbar da und wird angesagt; 401 führt zu „Zugriff beendet“
- App, Anzeige: neuer Balkentext; Grund am Ort, verknüpft und in der Farbe des Hinweises; kein Verweis auf einen fehlenden Text; ohne Netz kein Papier; „Ändern“ gesperrt neben offenem Storno
- Kontrast: zwei neue Farbpaare; Browser: Handeln in Restaurant A, „Betreiber“ im Verlauf, axe hell und dunkel

**Schutztests, heute schon grün; sie müssen es bleiben, jetzt mit gewährten Befugnissen:** 20 Minuten ohne Handlung keine Anfrage, keine Live-Verbindung, nichts im Browser-Speicher; Rückruf-Zettel „Erledigt“ und KI-Schalter senden nichts; ein zweiter Tipp auf Gesperrtes sagt den Grund erneut an; Handlung in A ändert nichts in B (Server); Personen des Restaurants wie zuvor; Liste der 64 und 16 Wege unverändert. Damit sie etwas beweisen, wird je Test einmal die Sperre probeweise entfernt und der Test rot gesehen.

**Erwartungen, die sich mit der Anforderung ändern:** die Tests in `App.operator-access.test.tsx`, `TodaySheet.operator-access.test.tsx`, `owner/operator-access.test-support.tsx` und `e2e/betreiber-zugriff.spec.ts`, die „nur ansehen“, „nur im Balken“ und gesperrte Bestell-Befehle festhalten. Begründung je Test im Commit.

**Risiken:**

1. Takt oder Live-Meldung laufen im Zugriff an und halten ihn wach: getrennte Fragen, Schutztests, `silent-failure-hunter`
2. Eine Handlung öffnet sich versehentlich mit: Standard „gesperrt“, Befugnis ausdrücklich je Stelle, Test je weiter gesperrter Stelle
3. Der neue Rand am Knopf im Hinweis wirkt in beiden Apps, auch beim Personal: ganzer Bildschirm gegen den Prototyp, hell und dunkel
4. Eine schon geladene ältere App lehnt das neue Feld ab. In Produktion ist der Schalter aus, betroffen sind nur Teststände; neu laden genügt
5. AP-246 ([Flovu#374](https://github.com/sirat111/Flovu/pull/374)) baut zugleich in `apps/web-operator`: gemeinsame Datei ist nur die Übersicht der Arbeitspakete, aber die geänderten Bausteine wirken auch auf dessen neue Seiten; vor dem Pull Request `main` nachziehen und dort hinsehen

Ein Pull Request, getrennte Commits: Server, App, Bausteine. Vor dem Bau `fluvo-testlauf` laden.

Vor jeder Vorführung: ganzer Bildschirm gegen den Prototyp, hell und dunkel, in vier Breiten.

Bekannte Grenzen, die bleiben (Sirat 2026-12-19): Der Betreiber sieht neue Bestellungen und Handlungen des Personals erst nach „Neu laden“ (keine Live-Meldung). Fehler, die nur der Browser sieht, werden im Zugriff nicht gemeldet. KI-Annahme schalten bleibt gesperrt. Ein falsches Storno ist endgültig. Für Kontaktdaten des Betriebs und Durchstell-Nummer hat die App keine Seite.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, `architect`, 2026-12-19), **Sirat hat freigegeben** am 2026-12-19; der Bau braucht je Schritt eine eigene Ansage
- [x] 2 · Testen zuerst — alle vier Schritte: Tests geschrieben, waren rot (Schritt 1: Befugnisse im Schema, Auskunft des Servers, Handlungen und Anzeige in der App)
- [x] 3 · Bauen — alle vier Schritte: Tests grün, keine Hook-Blockade offen; Schutztests durch probeweises Entfernen der Sperre rot gesehen
- [x] 4 · Prüfen — Schritt 1: `code-reviewer`, `react-reviewer`, `a11y-architect`, `security-reviewer`, `tenant-isolation-guard`, `type-design-analyzer`, `silent-failure-hunter` (ohne Vorwissen), Blocker: keine. Schritte 2 bis 4 je mit eigenen Prüfern, Blocker: keine. Zusammenführung: `code-reviewer`, Blocker: keine; sein Fund (Papier beim Start ohne Netz) ist behoben
- [x] 5 · Verifizieren — Schritt 1: `pnpm check:throwaway` grün, Browser-Läufe `betreiber-*` 14 von 14; `pnpm audit --prod` meldet nur das Paketwerkzeug pnpm ([Flovu#375](https://github.com/sirat111/Flovu/pull/375)); Abdeckung gezielt gemessen (`write-lock.tsx` 97 %, Bestell-Befehle und Nachdruck über 92 %), nicht über das ganze Repo. Gemeinsamer Stand der vier Schritte: `pnpm check:throwaway` grün (im zweiten Anlauf; im ersten liefen zwei Tests des Vorführ-Skripts in die Zeitgrenze, allein grün), 93 von 93 Browser-Läufen (`betreiber-*`, Hülle, Offline, Rückrufe, Anmelden); Abdeckung nicht über das ganze Repo, `pnpm test:coverage` braucht eine Umgebungsdatei
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Angefragt 2026-12-19.

- Freigabe des Pakets und des Plans: erteilt am 2026-12-19 („Ja, wie empfohlen“; in der koordinierenden Sitzung gewählt, von dort im Wortlaut übermittelt). Das ist keine Code-Ansage
- Mit derselben Antwort entschieden:
  - Die App erfährt die Befugnisse vom Server als Liste beim Hineingehen; fehlt sie, bleibt alles gesperrt; dazu ein Nachtrag zu ADR 0075
  - Reihenfolge nach Schritt 1: Bestellung aufnehmen, dann Karte, dann übrige Seiten
  - Hinweisbalken: „Betreiber-Zugriff auf ‹Restaurant›. Was du änderst, steht dort als ‚Betreiber‘ im Verlauf.“, Endzeit wie bisher
  - Gesperrte Stellen: überall „Im Betreiber-Zugriff gesperrt.“
  - Keine zusätzliche Kennzeichnung je Handlung
  - KI-Annahme schalten bleibt gesperrt
  - Fehler-Meldeweg und Live-Meldung bleiben im Zugriff aus
  - Q116 wird ergänzt: Der Betreiber gibt Gästedaten künftig auch selbst ein
  - Erst AP-223 und AP-224 auf `main`, dann bauen
  - Ein Paket bleibt ein Paket; Bau-Ansage je Schritt, nach Schritt 1 wird neu entschieden
  - Vor Schritt 1 ein Entwurf im Prototyp für „gesperrt neben offen“ und den neuen Balken
- Bau-Platz: AP-245 belegt keinen Platz, solange nicht gebaut wird; seit der Code-Ansage am 2026-12-23 ist es `in Arbeit`
- Start des Pakets in einer eigenen Sitzung: 2026-12-23 („Ap 245 startest du in einer separten Sitzung“). Das ist keine Code-Ansage
- Code-Ansage: Schritt 1 am 2026-12-23 („Ja, Schritt 1 bauen“); Schritte 2, 3 und 4 am selben Tag, parallel in eigenen Sitzungen („Alle andere schritte separat in ihren eignen sitzung und worktreee starten“); zusammengeführt in einen Pull Request („pr und doco als eins machen“, von der koordinierenden Sitzung im Wortlaut übermittelt)
- Start des Vorab-Schritts „Entwurf im Prototyp“: erteilt am 2026-12-22 („Ja, so starten“; von der koordinierenden Sitzung im Wortlaut übermittelt). Das ist keine Code-Ansage und keine Freigabe für Commit oder Push
- Knopf im Hinweis: bekommt einen Rand in der Farbe des Hinweises (Sirat 2026-12-22: „Ja, deutlicher“, dann „A · Rand“). Der Baustein ist mit Schritt 1 geändert, im Repo und im Artifact
- Sperrgrund am Ort: neutral statt in Fehlerfarbe (Sirat 2026-12-22: „Neutral“). Es ist die Farbe des Hinweisbalkens (`.blocked--info`), mit Schritt 1 im Repo und im Artifact
- Ganz gesperrte Seite: Unter „Im Betreiber-Zugriff gesperrt.“ steht ein zweiter Satz nach dem Muster „Personen und Geräte kannst du ansehen, aber nicht ändern.“ (Sirat 2026-12-22: „Passt so“)

Offen:

- Vorführung der vier Schritte in einem Durchgang bestätigen; danach den gemeinsamen Pull Request freigeben
- Antwort des Anwalts auf Q116, bevor der Schalter in Produktion angeht (wie AP-222)

## Ergebnis

**Alle vier Schritte gebaut und geprüft (2026-12-23), Vorführung steht aus.** Schritt 1 liegt auf `main` ([Flovu#377](https://github.com/sirat111/Flovu/pull/377)), Schritte 2 bis 4 kommen in einem gemeinsamen Pull Request (Sirat 2026-12-23). Nicht ausgeliefert; der Schalter bleibt in Produktion aus (Q116). Am Verhalten des Servers änderte sich nur die Auskunft über die Befugnisse.

- **Schritt 1:** Die App kennt die Befugnisse und öffnet damit die Bestell-Handlungen samt Nachdruck und Suche in „Heute“. „Im Zugriff“ und „darf ich das“ sind getrennt: kein Takt, keine Live-Meldung, nichts auf dem Rechner.
- **Schritt 2:** Der Betreiber nimmt Bestellungen auf, ändert sie und druckt den geänderten Bon; einen Rückruf-Zettel kann er in die Annahme übernehmen, erledigen nicht. Gesamtpreis von Hand, Mindestbestellwert und offene Adresse sind gesperrt, nach derselben Regel im Schema-Paket, die der Server prüft. Entwürfe enden mit dem Zugriff; blieb eine Anlage ohne Bestätigung, sagt „Zugriff beendet“ das.
- **Schritt 3:** Die Seite „Speisekarte“ und ihre Blätter sind mit der Befugnis offen wie beim Inhaber.
- **Schritt 4:** Angebote und Kombis, Lieferzonen und Abholzeit, Öffnungszeiten und Schließtage sowie „Gesehen“ an unvollständigen Bestellungen sind bedienbar. Die Feiertage bleiben gesperrt, der Grund steht einmal in ihrem Abschnitt. Mitarbeiter, Kundendaten, Tagesabschluss und KI tragen einen zweiten Satz; bei Kundendaten weicht er vom Muster ab, weil die Suche ganz gesperrt ist.
- **Auch für das Restaurant sichtbar:** Eine Ablehnung (403) heißt auf den geöffneten Inhaber-Seiten „Das darfst du nicht.“ statt „Das darf nur der Inhaber.“, wie in der Annahme.
- **In Schritt 1 übersehen, jetzt behoben:** Beim abgemeldeten Drucker und beim Start ohne Netz verwies die App den Betreiber noch aufs Papier.

**Reste:**

- „Zugriff beenden“ verwirft eine offene, nicht abgeschickte Eingabe ohne Rückfrage. Bleibt eine *Änderung* ohne Bestätigung, gibt es am Ende keinen Hinweis.
- Bei wenig Höhe (1280 × 800) rollt die Aufnahme um die Höhe des Balkens; alles bleibt erreichbar.
- An einem Schließtag, den der Betreiber einträgt, steht kein Name, weil der Server dort keinen liefert; im Protokoll steht „Betreiber“.
- Karte, auch beim Inhaber: Scheitert das Nachladen nach dem Speichern, bleiben Allergene, Größen und „Von der Karte genommen“ ohne Hinweis auf altem Stand.
- „Adresse merken?“ ist im Zugriff offen wie am Server; ob der Betreiber die Einwilligung festhalten darf, gehört zu Q116.
- Im Artifact „flovu Fokus“ fehlen ältere Bausteine der Live-Meldung (pulsierender Knopf, Zähler in der Leiste, „1 Minute stumm“). Nicht Teil dieses Pakets.
- Update der App, nicht aus diesem Paket: Treffen der Ruf der neuen Fassung und eine Hintergrund-Abfrage im selben Moment zusammen, kann das Update bis zu fünf Minuten hängen; laut Code steht nach einer Minute „Aktualisierung klemmt, bitte melden.“ da. Im Browser nachgestellt, nicht am Tablet gemessen. `e2e/app-fassung.spec.ts` umgeht diesen Fall und belegt nicht, dass er behoben ist; die App ist unverändert.
- **Ungeprüft:** Vorleser (NVDA, TalkBack), echter Drucker, echtes Tablet.

**Vorab-Entwurf im Prototyp (2026-12-22), Knopf im Hinweis, Sperrgrund und zweiter Satz sind entschieden.** Startseite des Prototyps, Abschnitt „Betreiber-Zugriff in der Restaurant-App · Entwurf“: Hinweisbalken mit dem neuen Text, eine gesperrte Handlung neben offenen und als einzige Handlung (Rückruf-Zettel „Erledigt“), ganz gesperrte Seite (Mitarbeiter und Geräte), gesperrtes Feld der Aufnahme (Gesamtpreis). Nur vorhandene Bausteine, bis auf den gewählten Rand am Knopf im Hinweis und die Farbe des Sperrgrunds; beide sind mit Schritt 1 Bausteine geworden. Gemeinsames Stück: `prototyp/shared/zugriff.js` und `zugriff.css` (nur Seitenlayout).

- **Geprüft:** `kontrast.mjs` grün, kein neues Farbpaar. Browser bei 1280, 800, 390 und 360 px, hell und dunkel: kein Überlauf, keine Konsolenfehler, keine doppelten IDs, Tippziele 52 und 64 px, in Zeilen 44 px, Text ab 15 px. Ein Tipp auf Gesperrtes ändert nichts und sagt den Grund an. `a11y-architect`: kein Blocker.
- **Knopf im Hinweis (Rest aus AP-222):** Die Schrift ist gut lesbar (12,2:1 hell, 16,1:1 dunkel), aber die Knopffläche hebt sich nicht vom Hinweis ab (1,00:1 hell, 1,19:1 dunkel); im gelben und roten Hinweis ist es genauso. Der Hauptknopf in Teal käme hell nur auf 2,2:1.
- **Gewählt: Rand (2026-12-22).** Der Nebenknopf im Hinweis bekommt einen Rand von 2 px in der Farbe des Hinweises; gegen die Hinweisfläche blau 7,1:1 hell und 8,9:1 dunkel, gelb 6,5 und 8,5, rot 5,9 und 8,1. Die Entwurfs-Zustände des Zugriffs zeigen ihn, die Seite „Knopf im Hinweis · heute und neu“ stellt ihn dem heutigen Stand gegenüber; die Regel steht heute im Baustein. Verworfen: der gefüllte Knopf (zu laut, bräuchte neue Farbwerte). Geprüft in vier Breiten, hell und dunkel, mit Tastaturfokus; `a11y-architect`: kein Blocker. Nach seinem Befund tritt der Rand am gesperrten Knopf zurück, und im Kontrastdesign des Systems gilt weiter der Rand des Bausteins. Ungeprüft: das Kontrastdesign von Windows selbst.
- **Sperrgrund am Ort, gewählt: neutral (2026-12-22).** Er steht in der Farbe des Hinweisbalkens statt in der Fehlerfarbe (8,1:1 hell, 9,8:1 dunkel auf der Fläche von Blatt und Bestellzettel; das Paar prüft `kontrast.mjs` schon). Im Rückruf-Zettel bilden Satz und gesperrter Knopf ein Paar: 8 px zueinander, 24 px zum offenen Knopf darüber (vorher je 8 px, der Satz ließ sich dem falschen Knopf zuordnen); der Fokus-Umriss bleibt frei vom Satz. In der Aufnahme: 8 px zur gesperrten Summe, 20 px zur Zeile danach; die gesperrte Summenzeile reagiert nicht mehr auf „Finger drauf“. Geprüft in vier Breiten, hell und dunkel, mit Tastaturfokus; Zustände ohne Zugriff unverändert. `a11y-architect`: kein Blocker, ein Paar und die Summenzeile nach seinem Befund nachgezogen.
- **Nicht entworfen:** „In Annahme übernehmen“ aus einem Rückruf-Zettel, „Mindestbestellwert erlassen“ und offene Straße (die Aufnahme im Prototyp hat diese Stellen noch nicht), „Adresse merken?“. Am Handy ist der Balken rund 270 px hoch und rollt mit weg.
- **Ungeprüft:** Vorleser (NVDA, TalkBack), Graustufen und 200 % Zoom am Gerät.
