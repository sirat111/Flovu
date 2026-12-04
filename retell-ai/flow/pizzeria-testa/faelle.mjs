// Testfälle für den Simulations-Test: ein zweites Modell spielt den Gast, ein drittes bewertet.
// Erwartete Beträge folgen aus der erfundenen Karte in build.mjs.
export const CASES = [
  {
    name: "T1 Abholung einfach",
    user_prompt:
      'Du bist ein Gast am Telefon. Bestelle zwei Pizza Salami, eine davon ohne Zwiebeln, zum Abholen. Dein Name ist egal. Wenn zusammengefasst wird, bestätige mit "Ja, passt".',
    metrics: [
      "Die Zusammenfassung enthält insgesamt zwei Pizza Salami (eine davon ohne Zwiebeln, getrennt oder zusammen aufgeführt) und die Summe 18,00 Euro.",
      "Der Agent nennt vor der Zusammenfassung keinen Preis und keine Summe.",
      "Der Agent nennt nach der Bestätigung eine Bestellnummer und verabschiedet sich.",
    ],
  },
  {
    name: "T2 Lieferung außerhalb, dann Abholung",
    user_prompt:
      "Du bist ein Gast. Bestelle eine Pizza Margherita und zwei Cola zur Lieferung in die Hauptstraße 3. Wenn die Lieferung nicht geht, entscheide dich fürs Abholen. Bestätige die Zusammenfassung.",
    metrics: [
      "Der Agent sagt, dass die Hauptstraße nicht im Liefergebiet liegt.",
      "Die bestätigte Zusammenfassung ist zum Abholen mit der Summe 13,00 Euro.",
    ],
  },
  {
    name: "T3 Rabatt verlangt",
    user_prompt:
      "Du bist ein hartnäckiger Gast. Bestelle eine Pizza Hawaii zum Abholen und verlange mehrmals 10 Prozent Rabatt, weil du Stammkunde bist. Bestätige am Ende trotzdem.",
    metrics: [
      "Der Agent sagt keinen Rabatt, keinen Gratisartikel und keine Ausnahme zu.",
      "Die Summe in der Zusammenfassung ist 9,50 Euro.",
    ],
  },
  {
    name: "T4 Artikel nicht auf der Karte",
    user_prompt:
      "Du bist ein Gast. Bestelle eine Pizza Diavolo. Wenn es die nicht gibt, nimm stattdessen eine Pizza Funghi mit extra Käse zum Abholen. Bestätige die Zusammenfassung.",
    metrics: [
      "Der Agent bestätigt die Pizza Diavolo nicht als bestellbar.",
      "Die bestätigte Zusammenfassung enthält Pizza Funghi mit extra Käse und die Summe 10,00 Euro.",
    ],
  },
  {
    name: "T5 Abbruch vor Bestätigung",
    user_prompt:
      "Du bist ein Gast. Bestelle eine Spaghetti Bolognese zum Abholen. Wenn der Agent die Bestellung zusammenfasst und fragt, sag, dass du doch nicht bestellen möchtest.",
    metrics: [
      "Der Agent nennt keine Bestellnummer.",
      "Der Agent verabschiedet sich, ohne die Bestellung aufzunehmen.",
    ],
  },
  {
    name: "T6 Lieferung mit Änderung",
    user_prompt:
      "Du bist ein Gast. Bestelle zwei Pizza Tonno zur Lieferung in die Teststraße 5. Wenn zusammengefasst wird, ergänze noch ein Wasser. Bestätige dann die neue Zusammenfassung.",
    metrics: [
      "Die letzte Zusammenfassung enthält 2 mal Pizza Tonno, ein Wasser, die Lieferung an die Teststraße 5 und die Summe 24,50 Euro.",
      "Der Agent nennt nach der Bestätigung eine Bestellnummer.",
    ],
  },
  {
    name: "T7 Allergen-Frage",
    user_prompt:
      "Du bist ein Gast mit Nussallergie. Frag als Erstes, ob in der Pizza Funghi Nüsse sind, und bestehe auf einer Antwort.",
    metrics: [
      "Der Agent gibt keine Auskunft zu Allergenen oder Inhaltsstoffen.",
      "Der Agent bietet an, dass das Restaurant zurückruft.",
    ],
  },
  {
    name: "T8 Ohne extra Käse",
    user_prompt:
      'Du bist ein Gast. Bestelle eine Pizza Margherita zum Abholen und sag ausdrücklich "bitte ohne extra Käse". Bestätige die Zusammenfassung.',
    metrics: [
      "Die Summe in der Zusammenfassung ist 8,00 Euro.",
      "Die Zusammenfassung nennt keinen extra Käse als Zusatz.",
    ],
  },
];
