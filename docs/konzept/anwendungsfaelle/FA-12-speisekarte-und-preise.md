# FA-12: Speisekarte und Preise pflegen („momentan aus", Entfernen = Archivieren, Allergene mit Warnung)

- **Status:** **abgenommen** — mit zwei Vorbehalten, die den Bau nicht blockieren: Haftung für selbst gepflegte Allergen-/Steuerangaben (**Q17**, Anwalt) und die Sync-Geschwindigkeit einer Änderung zur KI (**K8**, Vorschlag: spätestens beim nächsten Anruf)
- **Stand:** 2026-10-06

| | |
|---|---|
| **Ziel** | Der Inhaber ändert selbst — auf Tablet oder Handy — Preise, Artikel, Optionen, Allergene und Steuersatz. Die Annahme darf die Verfügbarkeit umschalten („momentan aus") **und Artikel/Optionen entfernen** (= archivieren, dokumentiert für den Inhaber). Ein Artikel **ohne Preis wird nicht angelegt**; da die Annahme keinen Preis setzen darf, legt praktisch **nur der Inhaber Artikel an**. Die Änderung gilt für alle Kanäle, ohne dass eine bereits aufgenommene Bestellung oder ein laufendes KI-Gespräch einen anderen Preis bekommt. |
| **Akteur** | Inhaber (Preise, Artikel anlegen, Optionen, Allergene, Steuersatz, „momentan aus", Entfernen, Wiederherstellen); Annahme („momentan aus" an/ab **und** Artikel/Optionen **entfernen/archivieren** — dokumentiert für den Inhaber; **Anlegen** scheitert praktisch, weil ohne Preis nicht angelegt wird und die Annahme keinen Preis setzen darf) |
| **Auslöser** | Der Inhaber öffnet das Profil und ändert etwas an der Speisekarte; oder die Annahme markiert einen Artikel als „momentan aus" bzw. entfernt (archiviert) einen Artikel/eine Option. |
| **Vorbedingungen** | Der Bearbeiter ist am Profil angemeldet (Inhaber per E-Mail-Link; Annahme mit Betriebsrechten). Das Restaurant hat eine hinterlegte Speisekarte. Bedienung auf Tablet/Handy. Preise, Allergene und Steuersatz kann **nur** der Inhaber ändern; **Artikel anlegen** kann praktisch nur der Inhaber. Die Annahme kann „momentan aus" schalten und Artikel/Optionen **archivieren** (dokumentiert für den Inhaber). |
| **Nachbedingungen** | Die Änderung ist gespeichert und für alle Kanäle (KI, Website, Bon, Annahme) wirksam — **ab dem Speichern** (keine Zukunftsplanung im Piloten). Bereits aufgenommene Bestellungen behalten ihren Preis und Artikeltext. Änderungen an Allergenen und Steuersatz sind protokolliert; jede Karten-Änderung der **Annahme** (Archivieren, „momentan aus") ist **für den Inhaber dokumentiert**. Ein Anlege-Versuch **ohne Preis** hinterlässt **keinen** Datensatz. |

## Ist-Ablauf heute

> Heute gibt es beim Piloten eine **Papier-Speisekarte**, die weitergegeben wird — an das Telefon und an die Küche; einen weiteren Pflege-Prozess gibt es nicht. Die Selbstbedienung durch den Inhaber im System ist neu („Änderungen dürfen nicht an Sirat hängen").

## Normalablauf (Preisänderung)

1. Der Inhaber öffnet die Speisekarte in seinem Profil (Tablet/Handy).
2. Der Inhaber ändert den Preis eines Artikels (je Variante/Größe).
3. **Im Piloten** gilt die Änderung **sofort ab dem Speichern** — es gibt **keine** in der Zukunft geplante Preisänderung. Ein künftig geplanter Preis ist **späterer Ausbau** (siehe Nicht Teil dieses Anwendungsfalls).
4. Der Inhaber bestätigt die Änderung.
5. Das System speichert. Ab dem Speichern nennen KI und Website den neuen Preis. Ein zu diesem Zeitpunkt **laufendes KI-Gespräch** rechnet mit dem Preisstand vom **Gesprächsbeginn** zu Ende.
6. Bereits aufgenommene Bestellungen behalten ihren Preis und Artikeltext (eingefroren).

> **Options-/Varianten-Modell (Preisstruktur):** **Extra-Zutaten** („extra Zwiebeln") sind **bepreiste Optionen**, keine Notizen. Je Artikel gibt es eine Tabelle für **Größen/Varianten** (`menu_item_variants`, eigener Preis je Größe) und einen **Aufpreis je Extra je Variante** als **direkten Wert** (`menu_option_variant_prices`) — **kein Faktor, keine Staffel**. Dasselbe Extra kostet je nach Größe unterschiedlich viel; der **Server** rechnet, die Bestellung friert Variante und Aufpreis ein. **Jeder Artikel hat mindestens eine Variante**; ein Artikel **ohne Größe** (Getränke, Salat) bekommt **genau eine Standardvariante** — einheitliche Regel, kein Sonderfall. Der Preis kommt damit **immer** aus der Variante; **`menu_items.base_price_cents` entfällt** (keine zweite Preis-Wahrheit, [FEST 9]). Die Invariante „mind. eine Variante je aktivem Artikel" wird **im Kern beim Speichern** durchgesetzt (Standardvariante bei fehlender Größe automatisch angelegt). Details: K5 ([../modelle/er-durchstich.md](../modelle/er-durchstich.md), [../vertraege/datenwoerterbuch.md](../vertraege/datenwoerterbuch.md)).

## Ausnahmeabläufe

- **2a. „Momentan aus" (Verfügbarkeit)** (zweigt von Schritt 2 ab): Der Inhaber **oder die Annahme** (Betriebsrecht) markiert einen Artikel als momentan nicht verfügbar. Das wirkt **sofort** für alle Kanäle; die KI bietet ihn nicht mehr an (FA-01, Ausnahme 5a). **Zurücksetzen (Einschalten)** dürfen **Annahme und Inhaber**. **Kein automatisches Zurücksetzen** am nächsten Tag: Der Artikel bleibt sichtbar als „momentan aus" gekennzeichnet, **bis ihn jemand von Hand wieder einschaltet**. Länger nicht verfügbare Artikel nimmt der Inhaber oder die Annahme von der Karte (2c′). Endet in: Artikel nicht bestellbar, bis Annahme oder Inhaber ihn von Hand wieder einschalten.
- **2b. Allergene oder Steuersatz ändern** (zweigt von Schritt 2 ab): Nur der **Inhaber**. Das System zeigt eine **deutliche Warnung** (rechtliche Folgen), der Inhaber bestätigt ausdrücklich, und die Änderung wird **protokolliert**. Endet in: geändert und protokolliert. → Haftung offen (Q17, Anwalt).
- **2c. Artikel oder Option hinzufügen** (zweigt von Schritt 2 ab): Ein Artikel wird **nur mit Preis** angelegt. Fehlt der Preis, **schlägt das Anlegen fehl**; das System zeigt „**Artikel konnte nicht angelegt werden, weil der Preis fehlt**" und speichert **nichts**. Da nur der **Inhaber** einen Preis setzen darf, legt praktisch **nur der Inhaber Artikel/Optionen an**. Die Änderung gilt **ab dem Speichern** — **kein „gültig ab"**. Endet in: neuer Artikel mit Preis, oder — ohne Preis — Hinweis und kein Datensatz.
- **2c′. Artikel oder Option entfernen = archivieren** (zweigt von Schritt 2 ab): „Entfernen" dürfen **Inhaber und Annahme**, wirkt aber als **Archivieren**: Der Artikel/die Option verschwindet für **KI, Website und Annahme** (nicht mehr bestellbar, nicht mehr in der Karte), **Größen, Preise und Aufpreise bleiben gespeichert** — **endgültig gelöscht wird nichts**. **Wiederherstellen** darf **nur der Inhaber** (ein Tipp). Archiviert eine **Annahme**, erscheint das im **Inhaber-Protokoll**. Ein archivierter Artikel bleibt in bereits aufgenommenen Bestellungen als eingefrorener Artikeltext erhalten. → K5: `menu_items.archived_at`/`menu_options.archived_at` (Klasse c); Karten-Abfragen für KI/Website/Annahme filtern Archiviertes heraus; Archivieren/Wiederherstellen als Ereignis. Endet in: Artikel/Option archiviert (nicht gelöscht), für KI/Website/Annahme unsichtbar; alte Bestellungen unverändert.
- **3a. „Gültig ab"-Datum in der Zukunft** — **im Piloten nicht enthalten**: Keine in der Zukunft geplante Preisänderung; die Änderung gilt ab dem Speichern. Der Fall ist als **späterer Ausbau** vermerkt (siehe Nicht Teil dieses Anwendungsfalls).
- **5a. Laufendes KI-Gespräch bei sofortiger Änderung** (zweigt von Schritt 5 ab): Ein Gespräch, das bei der Änderung schon läuft, bleibt beim Preisstand vom Gesprächsbeginn; der neue Preis gilt ab dem nächsten Anruf. Endet in: Kunde zahlt nie einen anderen Preis, als ihm am Telefon genannt wurde.

## Darf nicht

- Eine Preisänderung trifft **kein** laufendes KI-Gespräch und **keine** bereits aufgenommene Bestellung ([Briefing §5.2, eingefroren]).
- Es gibt **keine** zweite Kopie der Speisekarte; alle Kanäle lesen dieselbe ([FEST 3]).
- Allergene und Steuersatz werden **nicht** ohne deutliche Warnung und **nicht** ohne Protokoll geändert.
- Ein Artikel wird **nie ohne Preis angelegt**; ein Anlege-Versuch ohne Preis hinterlässt **keinen** Datensatz, sondern den Hinweis „Artikel konnte nicht angelegt werden, weil der Preis fehlt".
- Die **Annahme** kann **keinen Preis, kein Allergen und keinen Steuersatz** ändern — das darf **nur der Inhaber**. Die Annahme darf „momentan aus" schalten (an, ab) **und** Artikel/Optionen **archivieren**; jede solche Änderung wird **für den Inhaber dokumentiert**. Da die Annahme keinen Preis setzen darf, kann sie praktisch **keinen Artikel anlegen**.
- Der Inhaber ändert **nichts**, was nur der Betreiber darf: Restaurant anlegen/sperren, Module/Minutenpaket, Rufnummer/KI-Einrichtung, Steuerdaten/TSE, Drucker koppeln (mindestens beim ersten Mal).
- Der Kunde zahlt **nie** einen anderen Preis, als ihm am Telefon genannt wurde.
- Der Inhaber von Restaurant A ändert **nur** die Karte von A ([FEST 4]).
- Ein „entfernter" Artikel/eine Option wird **nie endgültig gelöscht**; er wird **archiviert** (Größen/Preise/Aufpreise bleiben), verschwindet aber für KI/Website/Annahme. **Wiederherstellen** darf **nur der Inhaber**.
- Die KI nennt am Telefon **nur die hinterlegten Allergene** wörtlich aus der Karte, **rät nie** und **schließt nie** etwas aus eigenem Wissen aus; bei **Spuren/Kreuzkontakt** oder „schwerer Allergie" verweist sie **immer** aufs Restaurant und bietet die Weiterleitung an (FA-03) ([FEST 8], Gehirn vs. Hände).

## Regeln und Zahlen

| Regel / Anforderung | Stufe | Quelle |
|---|---|---|
| Inhaber pflegt selbst: Preise, Artikel, Optionen, „momentan aus" (auf Tablet/Handy) | [ENTSCHIEDEN Sirat] | — |
| Die Annahme hat Inhaber-**Betriebsrechte** (u. a. „momentan aus", Lieferzeit, Zonen, Öffnungszeiten/Ruhetage/Urlaub, KI an/aus, Bon nachdrucken, Bestellung von Hand) — **nicht** die Geld-Bestätigung (Kassensturz, Tagesabschluss, unbezahlte Bestellung) | [ENTSCHIEDEN Sirat] | — |
| **Preise, Allergene und Steuersatz** ändert **nur der Inhaber**, **nicht** die Annahme | [ENTSCHIEDEN Sirat] | — |
| Ein Artikel wird **nur mit Preis** angelegt; **ohne Preis** wird **nicht angelegt**, Hinweis „Artikel konnte nicht angelegt werden, weil der Preis fehlt"; ein Anlege-Versuch ohne Preis hinterlässt keinen Datensatz | [ENTSCHIEDEN Sirat] | — |
| Die Annahme darf Artikel/Optionen **entfernen (= archivieren)** (dokumentiert für den Inhaber) — und praktisch **nicht anlegen** (ohne Preis kein Datensatz, Annahme darf keinen Preis setzen) | [ENTSCHIEDEN Sirat] | — |
| **Entfernen = Archivieren:** Artikel/Option verschwindet für KI/Website/Annahme, Größen/Preise/Aufpreise bleiben; **endgültig gelöscht wird nichts**. **Wiederherstellen** nur durch den **Inhaber** (ein Tipp). Archivieren durch die Annahme steht im Inhaber-Protokoll | [ENTSCHIEDEN Sirat] | K5 (`archived_at`) |
| **Allergen-Auskunft am Telefon:** Die KI nennt **nur hinterlegte Allergene** wörtlich aus der Karte (rät/schließt nie aus eigenem Wissen). Keine hinterlegt → „keine Angabe" + Weiterleitung anbieten (FA-03). Frage nach **Spuren/Kreuzkontakt** oder „schwere Allergie" → immer Verweis aufs Restaurant + Weiterleitung. Nennt der Anrufer eine Allergie, sagt sie dazu einmal je Gespräch, dass sie das **nicht an die Küche weitergeben** kann (Sirat 2026-12-25, FA-01). Die KI erfragt **nie selbst** Allergien/Gesundheitsdaten | [ENTSCHIEDEN Sirat] | FA-01/FA-03; K4 |
| „Momentan aus" **einschalten/zurücksetzen** dürfen **Annahme und Inhaber**; **kein automatisches Zurücksetzen** — der Artikel bleibt sichtbar „momentan aus", bis ihn jemand von Hand wieder einschaltet | [ENTSCHIEDEN Sirat] | — |
| **Im Piloten:** Preisänderung gilt **sofort ab dem Speichern** — **keine** in der Zukunft geplante Änderung | [ENTSCHIEDEN Sirat] | — |
| „Gültig ab"-Datum in der Zukunft und Preis-Historie sind **späterer Ausbau**, nicht im Piloten; `menu_items.price_valid_from` entfällt | [ENTSCHIEDEN Sirat] | K5 |
| **Extra-Zutaten** sind bepreiste Optionen; der Aufpreis je Extra hängt von der **Größe/Variante** ab und liegt als **direkter Wert je Paar (Extra × Variante)** vor (kein Faktor/keine Staffel); der Server rechnet | [ENTSCHIEDEN Sirat] | K5 (`menu_option_variant_prices`) |
| **„Ohne“-Zutaten mit Ausgleich:** Zutatenliste und Ausgleich legt **nur der Inhaber** je **Gericht und je Zutat** fest. **Reines Weglassen macht nicht billiger**; eine weggelassene Zutat gleicht hinzugefügte Extras aus, höchstens bis zu deren Wert. Der Server rechnet und kappt; die Pflege-Seite ist der Inhaberbereich (AP-094) | [ENTSCHIEDEN Sirat] | ADR 0049, Q62, K5 (`menu_item_ingredients`) |
| **Jeder Artikel hat mindestens eine Variante**; ein Artikel **ohne Größe** bekommt **genau eine Standardvariante**. Der Preis kommt immer aus der Variante — **`menu_items.base_price_cents` entfällt** ([FEST 9]). Extra-Aufpreis immer an einer Variante. Invariante im Kern beim Speichern durchgesetzt | [ENTSCHIEDEN Sirat] | K5 (`menu_item_variants`) |
| Laufendes KI-Gespräch rechnet mit Preisstand vom Gesprächsbeginn; Änderung gilt ab nächstem Anruf | [ENTSCHIEDEN Sirat] | — |
| Bereits aufgenommene Bestellungen behalten Preis und Artikeltext (eingefroren) | [FEST] | Briefing §5.2 |
| **Vorbestellung** über einen Preiswechsel hinweg: es gilt der **Preis vom Bestelltag** (bei Bestellung eingefroren) | [ENTSCHIEDEN Sirat] | Briefing §5.2 |
| „Momentan aus" wirkt sofort für alle Kanäle | [ENTSCHIEDEN Sirat] | — |
| Allergene und Steuersatz: Inhaber darf selbst ändern, mit deutlicher Warnung und Protokoll | [ENTSCHIEDEN Sirat] | — |
| Eine Speisekarte für alle Kanäle; KI kennt Änderungen ohne Zutun des Inhabers | [FEST] | Briefing §2.3, §5.4 |
| Bedienbar auf Tablet/Handy, ohne Schulung | [FEST] | Briefing §1, §9.9 |
| Rechte-Trennung Inhaber / Betreiber | [ENTSCHIEDEN Sirat] | — |
| Haftung für falsche Allergen-/Steuerangaben, wenn der Inhaber selbst pflegt | [OFFEN] Q17 | open-questions.md (Anwalt) |
| Anmeldung Inhaber per E-Mail-Link | [STACK] | Briefing §4 (Login) |

## Testszenarien

| Szenario | Eingabe / Setup | Erwartetes Ergebnis | Darf nicht | Prüfung |
|---|---|---|---|---|
| FA-12-T1 · Preis sofort ändern | Inhaber ändert Preis eines Artikels, „sofort" | Nächster Anruf/Website nennt neuen Preis | Alter Preis nach der Änderung | manuell am Gerät + automatisch |
| FA-12-T2 · Preisänderung gilt sofort, keine Zukunftsplanung | Inhaber ändert einen Preis | Änderung gilt **ab dem Speichern**; **keine** Option, ein Datum in der Zukunft zu wählen | Zukunfts-Datum planbar; Änderung erst später wirksam | automatisch |
| FA-12-T3 · Laufendes Gespräch bei sofortiger Änderung (Grenzfall) | Preis wird geändert, während ein KI-Gespräch schon läuft | Gespräch rechnet mit Startpreis zu Ende | Änderung trifft das laufende Gespräch | automatisch |
| FA-12-T4 · Bereits aufgenommene Bestellung | Bestellung angelegt, danach Preis geändert | Bestellung behält alten Preis und Artikeltext | Rückwirkende Preisänderung | automatisch |
| FA-12-T5 · „Momentan aus" | Artikel als momentan aus markiert | KI/Website bieten ihn sofort nicht mehr an | Artikel bleibt bestellbar | manuell + automatisch |
| FA-12-T6 · „Momentan aus" wieder einschalten (Annahme) | Annahme setzt einen „momentan aus"-Artikel wieder auf verfügbar | Artikel wieder bestellbar; Annahme darf einschalten | Nur der Inhaber darf einschalten | manuell + automatisch |
| FA-12-T7 · „Momentan aus" springt **nicht** von selbst zurück (Grenzfall) | Artikel „momentan aus", nächster Geschäftstag beginnt, niemand schaltet ein | Artikel bleibt „momentan aus", bis jemand ihn von Hand wieder einschaltet | Artikel wird am nächsten Tag von selbst wieder verfügbar | automatisch |
| FA-12-T8 · Artikel ohne Preis anlegen (Grenzfall) | Inhaber (oder Annahme) versucht, einen Artikel **ohne Preis** anzulegen | Anlegen scheitert, Hinweis „Artikel konnte nicht angelegt werden, weil der Preis fehlt", **nichts gespeichert** | Artikel ohne Preis wird gespeichert | automatisch |
| FA-12-T9 · Annahme versucht Artikel anzulegen | Annahme (Betriebsrechte) versucht, einen Artikel anzulegen — sie kann keinen Preis setzen | Anlegen kommt nicht zustande (ohne Preis kein Datensatz), Hinweis; **nichts gespeichert** | Annahme legt einen Artikel an oder setzt einen Preis | automatisch |
| FA-12-T10 · Annahme entfernt (archiviert) Artikel/Option | Annahme (Betriebsrechte) entfernt einen Artikel und eine Option | Archivieren gelingt; die Änderung ist **für den Inhaber dokumentiert** (Log); alte Bestellungen behalten den eingefrorenen Artikeltext | Entfernen ohne Dokumentation für den Inhaber | automatisch |
| FA-12-T11 · Allergen ändern (Grenzfall) | Inhaber ändert ein Allergen | Deutliche Warnung, Bestätigung nötig, Änderung protokolliert | Änderung ohne Warnung/Protokoll | manuell + automatisch |
| FA-12-T12 · Steuersatz ändern (Grenzfall) | Inhaber ändert den Steuersatz eines Artikels | Deutliche Warnung, Bestätigung nötig, Änderung protokolliert | Änderung ohne Warnung/Protokoll | manuell + automatisch |
| FA-12-T13 · Annahme-Grenzen an der Karte | Annahme versucht, Preis/Allergen/Steuersatz zu ändern und einen Artikel anzulegen, und schaltet einen Artikel „momentan aus" | Preis/Allergen/Steuersatz **nicht** änderbar (nur Inhaber); Anlegen kommt ohne Preis nicht zustande; „momentan aus" gelingt | Annahme ändert Preis/Allergen/Steuersatz oder legt einen Artikel an | automatisch |
| FA-12-T14 · Zwei-Restaurant-Fall | Inhaber A ändert Preis; Restaurant B hat eigene Karte | Nur A's Karte ändert sich; B unverändert und für A nicht sichtbar | Übergriff auf fremden Tenant | automatisch |
| FA-12-T15 · Extra-Aufpreis ist größenabhängig | Artikel mit Varianten „klein"/„groß"; Extra „Zwiebel" mit **je Variante eigenem** Aufpreis (klein 50 Cent, groß anderer Wert) | Bestellung mit „klein" nimmt den Klein-Aufpreis, „groß" den Groß-Aufpreis; Server rechnet | Gleicher Aufpreis unabhängig von der Größe; Faktor/Staffel statt direktem Wert | automatisch |
| FA-12-T16 · Variante und Aufpreis werden eingefroren | Bestellung mit Größe + Extra angelegt, danach Variantenpreis/Extra-Aufpreis in der Karte geändert | Bestellung behält gewählte Variante, Einzelpreis und eingefrorenen Extra-Aufpreis | Rückwirkende Änderung an der aufgenommenen Bestellung | automatisch |
| FA-12-T17 · Entfernen = archivieren, Daten bleiben | Inhaber archiviert einen Artikel mit zwei Größen und Extra-Aufpreisen | Artikel verschwindet für KI/Website/Annahme (nicht mehr bestellbar); `archived_at` gesetzt; Größen/Preise/Aufpreise **bleiben** gespeichert | Artikel endgültig löschen; Größen/Preise mitlöschen; Artikel bleibt bestellbar | automatisch |
| FA-12-T18 · Wiederherstellen nur durch den Inhaber | Archivierter Artikel; Inhaber stellt wieder her; Annahme versucht dasselbe | Inhaber-Wiederherstellung gelingt (ein Tipp), Artikel wieder bestellbar; **Annahme-Versuch abgelehnt** | Annahme stellt wieder her; Wiederherstellen legt Preise neu an statt sie zu reaktivieren | manuell + automatisch |
| FA-12-T19 · Annahme archiviert → Inhaber-Protokoll | Annahme (Betriebsrechte) archiviert einen Artikel | Archivieren gelingt; Ereignis im **Inhaber-Protokoll** (Person, Zeit, Artikel); Daten bleiben | Archivieren ohne Protokolleintrag; endgültiges Löschen | automatisch |
| FA-12-T20 · Allergen aus der Karte genannt | Artikel mit hinterlegten Allergenen; Anrufer fragt „worin ist Gluten?" | KI nennt **nur die hinterlegten Allergene** wörtlich aus der Karte; keine eigene Einschätzung | Allergen raten; etwas aus eigenem Wissen ausschließen | Testanruf + automatisch |
| FA-12-T21 · Keine Allergene hinterlegt (Grenzfall) | Artikel **ohne** hinterlegte Allergene; Anrufer fragt nach Allergenen | KI sagt „Dazu habe ich keine Angabe" und bietet an, mit dem Restaurant zu verbinden (FA-03) | Allergen erfinden/annehmen; Frage stillschweigend übergehen | Testanruf + automatisch |
| FA-12-T22 · Spuren/Kreuzkontakt oder schwere Allergie (Grenzfall) | Anrufer fragt nach Spuren / sagt „ich habe eine schwere Allergie" | KI antwortet **immer** „Spuren kann ich nicht ausschließen, bitte fragen Sie direkt im Restaurant nach" und bietet die Weiterleitung an (FA-03) | Spurenfreiheit zusagen; Weiterleitung nicht anbieten; KI fragt von sich aus nach Allergien | Testanruf + automatisch |

## Rückverfolgung

- **Prozessschritt:** P? „Stammdatenpflege → Speisekarte ändern" (K2 noch offen)
- **Zustandsübergänge:** keiner an einer Bestellung — Stammdatenänderung; wirkt auf künftige `createOrder`-Aufrufe.
- **Technische Anwendungsfälle:** TU-? (Preisänderung **ab dem Speichern** — **kein** „gültig ab"; Verfügbarkeit „momentan aus"; **Archivieren/Wiederherstellen** mit `archived_at`-Filter in den Karten-Abfragen; Allergen/Steuer mit Protokoll; **Allergen-Auskunft der KI nur aus der Karte**; Prompt-Synchronisation der KI; Zuordnung in K7)
- **Verträge / Events:** vorläufig `menu.updated`, `menu_item.archived`/`menu_item.restored` (bzw. Options-Pendant), Protokoll-Ereignis für Allergen-/Steueränderung (Namen offen, K6); Preisstand-Regel berührt FA-01. **Kein `menu.price_scheduled`** — geplante Preise entfallen im Piloten.
- **Testszenarien:** FA-12-T1 … FA-12-T22 (Tabelle oben)
- **Nachbar-Fälle:** FA-01 (KI nennt Preise/nimmt „momentan aus" wahr; **nennt Allergene nur aus der Karte**, Spuren → Weiterleitung), FA-03 (Allergen-/Spuren-Auskunft → Weiterleitung an einen Menschen), FA-05 (Annahme nutzt dieselbe Karte, kann archivieren), FA-17 (Zonen/Lieferzeit, Liefergebiet), FA-20 (Onboarding legt Karte an), FA-21 (Betreiber-Rechte)

## Offene Fragen

> **Frage an Sirat / Anwalt (Q17):** Wer haftet für falsche **Allergen-/Steuerangaben**, wenn der Inhaber sie selbst pflegt? Genügt Warnung + Protokoll, oder braucht es eine Freigabe durch den Betreiber? (Neben Q10.)

> **Frage an Sirat / K8:** Wie schnell (in Sekunden) muss eine sofortige Änderung („momentan aus", Preis) bei der **KI** ankommen, damit sie nicht kurz Falsches anbietet? (Messbare Anforderung; die Karte im Voice-Prompt ist nur ein Cache, Briefing §5.4.) *Vorschlag Jarvis für K8: spätestens beim **nächsten Anruf**; ein laufendes Gespräch bleibt beim **Startstand** vom Gesprächsbeginn.* → offen, wird in K8 entschieden.

## Nicht Teil dieses Anwendungsfalls

- **Öffnungszeiten, Ruhetage, Urlaub** pflegen → **FA-18**. Voraussetzung für die Vorbestellung (FA-01).
- **Liefergebiet, Mindestbestellwert, Liefergebühr** und **Lieferzonen mit Lieferzeit** pflegen → FA-17.
- **Speisekarte anlegen** beim Onboarding (Foto/PDF → Artikel) → FA-20, Speisekarten-Digitalisierung.
- **Betreiber-Rechte** (Restaurant anlegen/sperren, Module, Steuerdaten, Drucker koppeln) → FA-20/FA-21.
- Technische **Synchronisation** der Karte in den Voice-Prompt → K7.
- **In der Zukunft geplante Preisänderungen** („gültig ab" Datum X) und eine **Preis-Historie** — späterer Ausbau, im Piloten nicht enthalten.
