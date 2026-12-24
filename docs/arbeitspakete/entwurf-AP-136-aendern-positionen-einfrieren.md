# AP-136 · Entwurf: unveränderte Positionen beim Ändern einfrieren

Status: Vorschlag (architect, 2026-11-13). Entscheidet Sirat. Kein Code in diesem Dokument.

## 1 · Woran erkennt der Server eine unveränderte Position?

Kernbefund: eine eingefrorene Zeile (`order_items`) trägt **nur Snapshots** (Namen, Preis, Steuer),
**keine Karten-IDs**. Der Client arbeitet dagegen in IDs. Ein inhaltlicher Vergleich „gesendete IDs
gegen Snapshot" zwingt den Server, die IDs gegen die Karte aufzulösen — genau das, was bei „aus",
archiviert oder Preis-weg scheitert. Variante (b) (Server vergleicht selbst) löst das Problem also
nicht und ist bei mehreren gleichen Positionen zusätzlich mehrdeutig. Abgelehnt.

**Empfehlung — Variante (a) in strenger Form (Verweis, kein Inhalt):**
Das Tablet sendet je Position entweder
- eine **volle Position** (`CreateOrderItem`, wie heute) → neu/geändert, wird gegen die aktuelle Karte
  aufgelöst und frisch eingefroren; oder
- einen **Übernahme-Verweis** `{ from_position_no, quantity, note? }` → der Server **kopiert die
  eingefrorene Zeile dieser `position_no` aus `expected_revision` wortgleich** (Name, Einzelpreis,
  Steuer, Wahl/Extras/Weglassungen-Snapshots) und setzt nur Menge und Notiz. **Keine** Kartenauflösung.

Fälschungssicher ohne Inhaltsvergleich: ein Verweis trägt **keine** Inhaltsfelder, er *ist* die
referenzierte Zeile. Ein Client kann nie „Preis von Zeile 1, Inhalt von Zeile 2" erben; das einzige,
was er steuert, sind Menge, Notiz und welche `position_no` seiner eigenen Bestellung. Regel 5 bleibt
gewahrt: die Preise stammen aus den selbst eingefrorenen Server-Zeilen, nicht vom Client.
Stücke-Modell: das Tablet führt je Stück/Zeile die Herkunfts-`position_no`; bündelt es Stücke
unterschiedlicher Herkunft oder bearbeitet eines, wird die Zeile eine volle Position.

## 2 · Regeln im Detail

Aus Sirats Entscheidung folgt:
- Verglichen/kopiert wird gegen die **gültige** Fassung; `expected_revision` ist Pflicht, sobald ein
  Verweis dabei ist (das Tablet sendet sie bereits), sonst `revision_changed`.
- Ein per Verweis übernommenes, inzwischen „aus"/archiviertes/Preis-geändertes Gericht geht durch und
  behält Preis und Stand. (Abnahme 1 und 2.)
- Neue und geänderte Positionen werden weiter zum **aktuellen** Kartenpreis berechnet.
- Mindestbestellwert/Liefergebühr: unverändert; Summe = Σ kopierte Zeilen + Σ neu aufgelöste Zeilen;
  Mindestwert warnt nur (FA-11), Gebühr-Logik wie gehabt.
- Notiz ist Klasse a (nie bepreist) und darf auf einer übernommenen Zeile abweichen, ohne Neuauflösung.

**Zusätzliche Fachfragen** (Variante gewählt, die beide Antworten offenhält):
- **FQ-1 (wichtigste):** Zählt eine reine **Mengenänderung** als „unverändert"? Der Verweis trägt
  `quantity`, der Server rechnet alten Stückpreis × neue Menge — also kein Neu-Auflösen, keine
  Verfügbarkeitsprüfung. Offen bleibt nur: Soll das **Erhöhen** der Menge eines inzwischen „aus"
  geschalteten Gerichts erlaubt sein? Die gewählte Form lässt beides zu (ein einziger optionaler
  Wächter im Kern), Standard vorerst: erlaubt (frozen). *Frage an Sirat: „Darf man die Menge eines
  Gerichts erhöhen, das inzwischen ‚momentan aus' ist, oder soll nur das unveränderte Übernehmen und
  Verringern gehen?"*
- **FQ-2:** Bleibt der von Hand gesetzte **Gesamtpreis** beim Ändern wie heute gelöscht (ADR 0048), auch
  wenn nur Positionen eingefroren übernommen werden? *Frage: „Soll ein gesetzter Gesamtpreis beim
  Einfrier-Ändern erhalten bleiben?"* (Vorschlag: vorerst wie ADR 0048 — gelöscht; außerhalb dieses AP.)

## 3 · Vertragsänderung

- `packages/schemas/src/amend-order.ts`: `items` wird eine Union je Element —
  `CreateOrderItemSchema` **oder** `CarryLineSchema = { from_position_no (int>0), quantity, note? }.strict()`.
  `expected_revision` wird Pflicht, sobald ein Verweis vorkommt (superRefine). Abwärtsverträglich, weil
  Tablet und Server zusammen ausgeliefert werden; Union ist additiv.
- Vorschau: der Ändern-Weg muss die übernommenen Zeilen **ebenso kopieren**, sonst weichen Vorschau und
  Speichern ab. `previewOrder`/`quoteOrder` kennen heute keine Bestellung — der Ändern-Vorschauweg
  braucht Bestell- und Fassungskontext, um Verweise aus `order_items` zu kopieren. Eigener
  Ändern-Vorschaupfad (order_id + expected_revision), Summe exakt wie `amendOrder`.
- Ereignis `order.amended`: **unverändert** (from/to-Summen, personenfrei).
- Tablet `amend-ticket.ts`: `bodyItemOf`/`amendBodyOf` senden Verweise für unberührte Zeilen; die Sperre
  „ist inzwischen aus" (`previewBlockText`, Zeile 466–467) und die Vorschau-Sperre greifen nur noch für
  neue/geänderte Zeilen, nicht für übernommene. `gone`/`saveBlockOf` behandeln ein übernommenes „aus"
  als in Ordnung.
- **Keine Migration:** `order_items` trägt `position_no` und `revision` bereits; der Verweis liest nur
  vorhandene eingefrorene Zeilen. Keine Grant-Änderung, append-only unberührt.

## 4 · Testliste (Verhalten, zuerst rot)

- DB: Gericht nach dem Anlegen „aus" → Position **ergänzen** geht; übernommene „aus"-Zeile behält Preis/Snapshot.
- DB: Kartenpreis nach dem Anlegen geändert → übernommene Zeile behält alten Preis; Summe = alt (Übernahme) + neu (Änderung).
- Neue Position wird zum aktuellen Kartenpreis berechnet; geänderte Position (z. B. Größe) ebenso.
- Verweis liefert exakt die referenzierte Zeile — kein Erben fremden Inhalts (Fälschungsschutz).
- Verweis auf nicht vorhandene `position_no` dieser Fassung → abgelehnt.
- Zwei-Tenant: Verweis auf eine `position_no`, die nur in der Bestellung eines anderen Tenants existiert → abgelehnt (RLS + Tenant-Filter).
- Ändern-Vorschau und Speichern liefern dieselbe Summe (gemischt: Übernahme + Änderung).
- Idempotenter Replay: `changed:false`, gleiche Warnungen.

Bestehende Tests, die das alte Verhalten festschreiben (Anpassung im Commit begründen):
- `apps/web-staff/src/amend/amend-ticket.test.ts:625-641` — Sperre „ist inzwischen aus" darf für eine
  **übernommene** Zeile nicht mehr auslösen.
- `packages/core/test/amend-order-item-number-frozen.db.test.ts:103-142` — Umpreis-Pfad bei
  Mengenänderung (erwartet neue Nummer `23c`): **hängt an FQ-1**. Bleibt gültig, wenn Mengenänderung als
  „geändert" gilt; muss angepasst werden, wenn der Verweis die Menge trägt (dann Snapshot `23a`).
  Der Kopier-Pfad-Test (:144-184) bleibt.

## 5 · Nachtrag zu ADR 0022 (fertiger Text)

> **Nachtrag 2026-11-13 (AP-136, unveränderte Positionen einfrieren).** Entschieden von Sirat am
> 2026-11-13. Beim Ändern einer offenen Bestellung werden unveränderte Positionen aus der gültigen
> Fassung wortgleich übernommen (eingefroren); nur neue und geänderte Positionen werden gegen die
> aktuelle Karte aufgelöst und frisch bepreist. Das Tablet kennzeichnet eine unveränderte Position durch
> einen Verweis `{ from_position_no, quantity, note? }` auf ihre `position_no` in `expected_revision`;
> der Verweis trägt keinen Inhalt, der Server kopiert die eingefrorene Zeile und kann so keinen alten
> Preis für fremden Inhalt erben (Regel 5 bleibt gewahrt). Eine so übernommene Position geht auch dann
> durch, wenn ihr Gericht inzwischen „momentan aus", archiviert oder preislich geändert ist. Punkt 8
> (jede Änderung = neue Fassung, ein `order.amended`) und Punkt 2/7 (Kopf als Projektion, Fassungen
> append-only) bleiben unberührt; es entsteht weiter eine vollständige neue Fassung, die kopierte und neu
> gerechnete Zeilen zusammen enthält. Keine Migration, kein neues Grant.

FA-11/FA-12: In **FA-12** (T4/T16, Einfrier-Zusage) einen Satz ergänzen, dass die Einfrier-Zusage auch
beim Ändern gilt — unveränderte Positionen werden nicht umgepreist. In **FA-11** (3d, Ändern) einen Satz,
dass nur neue/geänderte Positionen gegen die aktuelle Karte geprüft werden. `doc-updater` nach Zustimmung.

## 6 · [FEST], Risiken, nicht Teil

- **[FEST] berührt?** Regel 5 (Server rechnet) wird durch die Verweis-ohne-Inhalt-Form gerade gewahrt;
  Regel 4 (kein Übergang) und Regel 7 (append-only) unberührt. Keine [FEST]-Entscheidung wird verletzt —
  die Änderung ist Sirats Entscheidung, `architect` hält sie fest.
- **Risiken:** Client-Herkunftsverfolgung je Stück (Split/Merge/Bündeln) ist spürbare Tablet-Arbeit;
  Vorschau muss die Übernahme spiegeln (sonst Summen-Abweichung); mehrere gleiche Positionen und
  stückweises Bearbeiten brauchen saubere Zuordnung zur Herkunfts-`position_no`.
- **Nicht Teil:** FQ-2 (Gesamtpreis von Hand), Zerlegen von `AmendPage.tsx` (AP-138), Geschwindigkeit
  (WS-14), Druck-/Reprint-Hinweis.
