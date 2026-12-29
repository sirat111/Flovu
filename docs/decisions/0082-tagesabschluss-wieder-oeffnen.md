# 0082 · Tagesabschluss wieder öffnen: ein Gegen-Eintrag statt einer Änderung

- **Status:** angenommen (Sirat, 2026-12-28); die Rückroll-Ausnahmen aus Punkt 6 brauchen vor dem Merge noch sein Ja
- **Datum:** 2026-12-28
- **Stufe:** [STACK] — ändert Punkt 5 von [ADR 0023](0023-tresen-zahlung-und-tagesabschluss-append-only.md) (ein Abschluss je Tag). Berührt [FEST] Regel 7 („nur anfügen“) und Regel 4 („der Server entscheidet“); beide gelten unverändert.
- **Entschieden von:** Sirat, 2026-12-28 (Freigabe des Plans zu [AP-307](../arbeitspakete/AP-307-tag-wieder-oeffnen.md))

## Anlass

Der Tagesabschluss sperrt den Geschäftstag für jede neue Bestellung, am Telefon und von Hand, bis zur Tagesgrenze. Ein Fehlklick während des Betriebs schließt das Restaurant damit für den Abend, und es gibt keinen Rückweg: Je Tag ist genau ein Abschluss erlaubt, und ein Abschluss lässt sich weder ändern noch löschen (Migration 0076).

## Entscheidung

1. **Öffnen ist ein eigener Fakt.** Es entsteht eine Zeile in `business_day_reopenings`, die auf genau einen Abschluss verweist, dazu das Ereignis `business_day.reopened`. Der Abschluss selbst bleibt unberührt. Beide Tabellen sind nur anfügbar, auch für die Eigentümer-Rolle.
2. **„Zu“ heißt: Es gibt einen Abschluss ohne Öffnung.** Diese Regel steht an einer Stelle im Kern; Anlage, Storno, Öffnungsstand, Seite und Vortags-Hinweis benutzen sie.
3. **Ein Tag kann mehrere Abschlüsse tragen**, nacheinander und durchnummeriert (`closing_no`, eindeutig je Restaurant und Tag). Höchstens einer davon ist ohne Öffnung. Ein Abschluss lässt sich höchstens einmal öffnen.
4. **Grenzen.** Nur der Inhaber, nur der laufende Geschäftstag, nur mit einem Grund aus einer festen Liste. Kein Freitext: Er könnte Personendaten tragen, und das Protokoll lässt sich nicht bereinigen. Der Betreiber ist im Kern abgewiesen, beim Öffnen und beim Abschließen, weil seine Sitzung im Betrieb die Rolle „Inhaber“ trägt ([ADR 0075](0075-betreiber-zugriff-auf-kundenbetrieb.md)).
5. **Geöffnet wird ein bestimmter Abschluss**, nicht „der Tag“: Die Anfrage nennt seine Kennung. Eine verspätete Wiederholung trifft so nie einen inzwischen neu gemachten Abschluss. Ist genau dieser Abschluss schon geöffnet, ändert sich nichts (`changed: false`); ob der Tag jetzt offen ist, sagt die Antwort eigens (`day_open`), denn er kann inzwischen wieder abgeschlossen sein.
6. **Umbau der Datenbank.** Die Regel „ein Abschluss je Tag“ fällt weg, an ihre Stelle tritt „eine Nummer je Tag“. Beides sind Ausnahmen von „nur hinzufügen“ ([ADR 0064](0064-server-aufstellung-und-deploy-befehl.md) §2). Ein Rückroll bleibt trotzdem möglich: Die vorige Fassung fügt für einen Tag mit Abschluss nie einen zweiten an und liest einen geöffneten Tag als geschlossen, also auf der sicheren Seite.
7. **Sperre.** Das Öffnen nimmt denselben exklusiven Advisory-Lock je Restaurant und Geschäftstag wie der Abschluss und wartet dabei auf keine Bestellzeile. Es entsteht kein Wartezyklus.
8. **Nach dem Öffnen ist der Tag ein offener Tag**, auch für das Storno erledigter Bestellungen. Einen dritten Zustand „offen, aber ohne Storno“ gibt es nicht.
9. **Protokoll.** Abschluss und Öffnen stehen im Inhaber-Protokoll; gespeichert sind nur Kennungen, Tag und Grund, der Name wird live gelesen ([ADR 0052](0052-namen-im-tagesabschluss.md)).

## Gilt nur, solange flovu nicht kassiert

Der Abschluss trägt heute kein Geld ([ADR 0033](0033-fluvo-kassiert-vorerst-nicht.md)). Kommen Kassieren, TSE oder ein Kassenabschluss mit Z-Bon dazu, ist diese Entscheidung neu zu treffen, bevor der erste Tag mit Geld abgeschlossen wird.

Ob die Steuerberaterin den geldfreien Abschluss als Kassenabschluss wertet, ist offen (Q2 Punkt 2). Sirat baut vor der Antwort und nimmt das Restrisiko an. Sagt sie nein, wird das Öffnen abgeschaltet; die Fakten bleiben stehen.

## Betrachtete Alternativen

| Alternative | Warum nicht |
|---|---|
| Abschluss löschen oder ändern | bricht Regel 7; der Nachweis, dass abgeschlossen war, wäre weg |
| Schrittliste neben der heutigen Tabelle, „zu“ = letzter Schritt ist ein Abschluss | vor der Umstellung abgeschlossene Tage hätten keinen Schritt und gälten als offen, ebenso Abschlüsse der vorigen Fassung nach einem Rückroll |
| Zusatztabelle nur für Schritte nach dem ersten Abschluss | braucht keine Rückroll-Ausnahme, aber der zweite Abschluss läge woanders als der erste; jede Lesestelle müsste beide Orte zusammensetzen |
| Nur ein Ereignis im Log | „Ist der Tag zu?“ müsste bei jeder Bestellung Ereignisse durchsuchen |
| Deutlichere Warnung vor dem Abschließen, kein Rückweg | senkt Fehlklicks, hilft nach dem Fehlklick nicht; kommt zusätzlich |

## Folgen

- FA-16 Schritt 10 („Der Tag ist danach zu“) und FA-16-T35 gelten für den Tag, solange er nicht wieder geöffnet ist.
- Ein geöffneter und vergessener Tag erscheint am nächsten Tag als „noch nicht abgeschlossen“.
- Kein Text darf mehr sagen, die Zahlen stünden nach dem Abschluss endgültig fest.
- Ein vergangener Tag lässt sich nicht öffnen. Braucht es das, ist es eine neue Entscheidung.

## Wann neu bewerten

Wenn flovu kassiert · wenn die Steuerberaterin Q2 beantwortet · wenn Restaurants vergangene Tage öffnen müssen.
