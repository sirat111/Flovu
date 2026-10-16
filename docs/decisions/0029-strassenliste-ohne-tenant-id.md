# 0029 · Gemeinsame Nachschlage-Tabelle Straßen (OpenStreetMap) ohne tenant_id

- **Status:** angenommen (Sirat, 2026-10-15)
- **Datum:** 2026-10-15
- **Stufe:** [FEST]
- **Entschieden von:** Sirat

## Anlass

AP-034 baut die Straßenliste für die Adress-Vorschläge an der manuellen Annahme. AP-033 hat gezeigt, dass eine gemeinsame Straßenliste für ganz Deutschland aus OpenStreetMap (Weg A ∪ B: Straße, Ort, Ortsteil, PLZ) trägt — ohne Aufwand je Restaurant und ohne Kundendaten nach außen (~1–1,5 Mio. Zeilen, ~100–300 MB). Diese Daten sind für alle Tenants dieselben: dieselbe Hauptstraße in 10115 gilt für jedes Restaurant, das dorthin liefert. Eine Kopie je Tenant wäre reine Vervielfältigung öffentlicher, personenbezugsfreier Daten.

Das berührt **Regel 6 [FEST]** (jede Tabelle hat `tenant_id`; Middleware **und** Row-Level-Security). Eine Tabelle ohne `tenant_id` ist eine Abweichung von einer [FEST]-Entscheidung und kann nur mit Sirats Ja beschlossen werden. Dieser ADR hebt Regel 6 **nicht** auf — er legt eine eng umrissene, begründete **Ausnahme** für eine reine Nachschlage-Tabelle mit öffentlichen Daten ohne Kundenbezug fest, nach dem Vorbild der bereits dokumentierten Ausnahme `tenants`. Betrifft [OFFEN] Q6.

## Entscheidung

Die Straßen-Nachschlage-Tabelle (Arbeitsname `streets`: Straße, Ort, Ortsteil, PLZ, Quelle, Stand) wird **ohne `tenant_id`** angelegt, als dokumentierte Ausnahme von Regel 6 — zulässig nur, weil sie ausschließlich öffentliche OpenStreetMap-Daten ohne jeden Personenbezug enthält und für alle Tenants identisch ist. RLS: für alle Leserollen lesbar; `fluvo_app` erhält **kein** INSERT/UPDATE/DELETE; Pflege ausschließlich über den Import mit einer eigenen Rolle (Migrator/Importer). Jede Lese-Abfrage läuft weiterhin **innerhalb `withTenant`** und per Join auf `delivery_zone_areas` des aufrufenden Tenants, sodass nur Straßen aus dem eigenen Liefergebiet (PLZ/Ortsteil der Zonen) zurückkommen. Die Liste **schlägt nur vor** und wird nie zur Zonen-Autorität (FA-17; `resolveDeliveryZone` bleibt allein maßgeblich). Die Datenquelle bleibt hinter einem neutralen Import-Zwischenformat austauschbar (Regel 10). Diese Ausnahme gilt nur für diese Tabelle und für den hier beschriebenen Datencharakter.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Gemeinsame Tabelle ohne `tenant_id`** (gewählt) | Keine Vervielfältigung identischer öffentlicher Daten; ein Import für alle; wenig bewegliche Teile; Vorbild `tenants` existiert bereits | Abweichung von Regel 6 [FEST], braucht ADR und diszipliniertes RLS-Setup (nur lesen für `fluvo_app`) |
| **Je Tenant eine Kopie mit `tenant_id`** (Regel 6 wörtlich) | Keine Ausnahme nötig; RLS-Katalog bleibt lückenlos | 1–1,5 Mio. Zeilen × N Tenants; Import je Tenant; Pflege und Speicher skalieren mit Mandanten, obwohl die Daten identisch und öffentlich sind — kein Gewinn an Trennung, da kein Kundenbezug |
| **Keine Tabelle, Abfrage zur Laufzeit gegen OSM/externen Dienst** | Keine neue Tabelle | AP-033: öffentliche Server 20–60 s/Anfrage, Fehler 500/502; Kundenadresse oder PLZ ginge nach außen; externer Dienst = Unterauftragsverarbeiter |
| **Tabelle mit `tenant_id`, aber ein geteilter „System-Tenant"** | Formal Regel-6-konform | Scheinlösung: ein künstlicher Tenant, den alle lesen — die Trennung wäre nur Fassade, zusätzlicher Sonderfall ohne echten Nutzen |

## Folgen

**Einfacher:** Ein einziger, vierteljährlicher Import füllt die Liste für alle Tenants; kein Pflegeaufwand je Restaurant; Speicher bleibt bei ~100–300 MB statt mit der Mandantenzahl zu wachsen.

**Schwerer / aufzupassen:**
- Der RLS-Katalog-Test (`packages/db/test/rls-catalogue.db.test.ts`) bekommt `streets` in die EXCEPTIONS-Liste, **mit Begründung** nach Vorbild `tenants` — eine Tabelle ohne `tenant_id` darf nur so, dokumentiert und bewusst, bestehen.
- RLS muss sicherstellen: `fluvo_app` darf nur SELECT; kein Schreibrecht. Schreiben nur über die Import-/Migrator-Rolle. Separater Grant-Test.
- Lese-Pfad: trotz fehlender `tenant_id` kein Zugriff außerhalb `withTenant`. Die Suchabfrage joint `streets` gegen `delivery_zone_areas` des Tenants (PLZ, optional Ortsteil), sodass nur Straßen des eigenen Liefergebiets herauskommen. Zwei-Tenant-Test: Restaurant A sieht keine Straßen, die nur in den Zonen von B liegen.
- **Keine Personendaten:** importiert werden ausschließlich Straße, Ort, Ortsteil, PLZ, Quelle, Stand. Keine Hausnummern, keine Namen, keine Koordinaten von Adresspunkten als Kundendaten. Der Import filtert alles Personenbezogene heraus; ein Test sichert das Tabellenschema gegen Personendaten-Spalten ab.
- **ODbL:** Quellenhinweis „© OpenStreetMap-Mitwirkende" dort, wo Vorschläge angezeigt werden (Adressfeld). Spalte `quelle`/`stand` hält Herkunft und Datenstand je Zeile fest.
- **Regel 10 (austauschbar):** Import geht über ein neutrales Zwischenformat (CSV mit Spalten Straße, Ort, Ortsteil, PLZ, Quelle, Stand). Eine andere Datenquelle (amtliche Straßenliste, anderer OSM-Extrakt) ließe sich ohne Schemaänderung einspeisen; der Import-Adapter ist der austauschbare Teil.
- Nachzuziehen nach Sirats Ja: `briefing.md` (Regel-6-Ausnahme benennen), `open-questions.md` (Q6), ggf. Skill `fluvo-multi-tenant` — durch `doc-updater`.

## Wann neu bewerten

- Wenn eine zweite Tabelle „ohne `tenant_id`" vorgeschlagen wird, die **nicht** rein öffentlich/personenbezugsfrei ist — dann ist diese Ausnahme kein Vorbild.
- Wenn die juristische Prüfung der ODbL-Weitergabepflicht (Share-Alike) ergibt, dass die Tabelle bei Veröffentlichung unter ODbL fallen würde und das mit dem Betrieb kollidiert.
- Wenn Hausnummern, Koordinaten oder andere feinere Daten aufgenommen werden sollen (dann Personenbezug und Datenklasse neu bewerten — ADR 0016).
- Wenn die Liste doch je Tenant abweichen müsste (z. B. eigene, gepflegte Straßen) — dann ist das Modell hinfällig.
