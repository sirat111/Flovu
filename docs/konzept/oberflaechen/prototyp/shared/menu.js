// Erfundene Stammdaten für den Prototyp „Bestellung von Hand“ (AP-039). Formen nach packages/schemas:
// MenuCategory, MenuItem (item_number, available), MenuItemVariant (price_cents), MenuOption +
// MenuOptionVariantPrice (Aufpreis je Größe), DeliveryZone + DeliveryZoneArea, Street. Einstellungen je
// Restaurant nach FA-05 / ADR 0019 (Zeitraster, Name bei Mitnehmen, Zahlarten).
// Suche und Straßenvorschläge rechnen wie der Kern (findMenuItemSuggestions, findStreetSuggestions),
// damit der Prototyp nichts findet, was das Backend nicht findet.
(function () {
  const euro = (c) => (c / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });

  const categories = [
    { id: 'pizza', name: 'Pizza' },
    { id: 'pasta', name: 'Pasta' },
    { id: 'doener', name: 'Döner und mehr' },
    { id: 'beilagen', name: 'Beilagen' },
    { id: 'getraenke', name: 'Getränke' },
  ];

  // Aufpreis je Größe (klein, groß) — wie MenuOptionVariantPrice.
  const pizzaExtras = [
    { id: 'kaese', name: 'Extra Käse', price: { klein: 100, groß: 150 } },
    { id: 'champignons', name: 'Champignons', price: { klein: 80, groß: 120 } },
    { id: 'peperoni', name: 'Peperoni', price: { klein: 80, groß: 120 } },
    // Gleicher Wert wie Champignons: Sirats Beispiel „ohne Champignons, dafür Zwiebeln“ kostet gleich viel.
    { id: 'zwiebeln', name: 'Zwiebeln', price: { klein: 80, groß: 120 } },
    { id: 'bolognese', name: 'Bolognese-Soße', price: { klein: 150, groß: 200 } },
    // Lange Liste wie auf einer echten Karte: Ab sieben Extras steht im Positionsblatt die Suche.
    { id: 'x-salami', name: 'Salami', price: { klein: 100, groß: 150 } },
    { id: 'x-scharfe-salami', name: 'Scharfe Salami', price: { klein: 100, groß: 150 } },
    { id: 'x-schinken', name: 'Schinken', price: { klein: 100, groß: 150 } },
    { id: 'x-thunfisch', name: 'Thunfisch', price: { klein: 150, groß: 200 } },
    { id: 'x-paprika', name: 'Paprika', price: { klein: 80, groß: 120 } },
    { id: 'x-oliven', name: 'Oliven', price: { klein: 80, groß: 120 } },
    { id: 'x-mais', name: 'Mais', price: { klein: 80, groß: 120 } },
    { id: 'x-ananas', name: 'Ananas', price: { klein: 80, groß: 120 } },
    { id: 'x-spinat', name: 'Spinat', price: { klein: 80, groß: 120 } },
    { id: 'x-brokkoli', name: 'Brokkoli', price: { klein: 80, groß: 120 } },
    { id: 'x-artischocken', name: 'Artischocken', price: { klein: 100, groß: 150 } },
    { id: 'x-knoblauch', name: 'Knoblauch', price: { klein: 50, groß: 80 } },
    { id: 'x-mozzarella', name: 'Mozzarella', price: { klein: 100, groß: 150 } },
    { id: 'x-schafskaese', name: 'Schafskäse', price: { klein: 100, groß: 150 } },
  ];
  // Alle Gerichte haben Extras (Sirat 2026-10-18), Getränke nicht. Ohne Größen hängt der Aufpreis an
  // der einen Standardvariante (Name '').
  const pastaExtras = [
    { id: 'p-kaese', name: 'Extra Käse', price: { '': 100 } },
    { id: 'p-parmesan', name: 'Parmesan', price: { '': 80 } },
  ];
  const doenerExtras = [
    { id: 'd-fleisch', name: 'Extra Fleisch', price: { '': 200 } },
    { id: 'd-schafskaese', name: 'Schafskäse', price: { '': 100 } },
    { id: 'd-sosse', name: 'Extra Soße', price: { '': 50 } },
  ];
  const beilagenExtras = [
    { id: 'b-mayo', name: 'Mayonnaise', price: { '': 50 } },
    { id: 'b-ketchup', name: 'Ketchup', price: { '': 50 } },
  ];

  // Zutaten je Gericht für „ohne …“ (ADR 0049). `credit` ist der Ausgleich in Cent, den der Inhaber je Gericht
  // und Zutat festlegt: ein flacher Wert, auch 0, ohne Kopplung an ein gleichnamiges Extra. Er gleicht beim Tausch
  // („ohne Champignons, dafür Zwiebeln“) Extras aus, höchstens bis zu deren Wert.
  const z = (id, name, credit = 0) => ({ id, name, credit });
  const sauce = z('tomate', 'Tomatensoße');
  const cheese = z('kaese', 'Käse', 100);
  const items = [
    {
      id: 'i23',
      no: '23',
      name: 'Pizza Margherita',
      cat: 'pizza',
      variants: [
        ['klein', 750],
        ['groß', 1050],
      ],
      options: pizzaExtras,
      base: [sauce, cheese],
      available: true,
    },
    {
      id: 'i23a',
      no: '23a',
      name: 'Pizza Salami',
      cat: 'pizza',
      variants: [
        ['klein', 850],
        ['groß', 1150],
      ],
      options: pizzaExtras,
      base: [sauce, cheese, z('salami', 'Salami')],
      available: true,
    },
    {
      id: 'i23b',
      no: '23b',
      name: 'Pizza Funghi',
      cat: 'pizza',
      variants: [
        ['klein', 800],
        ['groß', 1100],
      ],
      options: pizzaExtras,
      base: [sauce, cheese, z('champignons', 'Champignons', 80)],
      available: true,
    },
    {
      id: 'i24',
      no: '24',
      name: 'Pizza Tonno',
      cat: 'pizza',
      variants: [
        ['klein', 900],
        ['groß', 1250],
      ],
      options: pizzaExtras,
      base: [sauce, cheese, z('thunfisch', 'Thunfisch'), z('zwiebeln', 'Zwiebeln', 80)],
      available: true,
    },
    {
      id: 'i7',
      no: '7',
      name: 'Spaghetti Bolognese',
      cat: 'pasta',
      variants: [['', 950]],
      options: pastaExtras,
      base: [z('parmesan', 'Parmesan', 80)],
      available: true,
    },
    {
      id: 'i8',
      no: '8',
      name: 'Penne Arrabbiata',
      cat: 'pasta',
      variants: [['', 890]],
      options: pastaExtras,
      base: [z('chili', 'Chili'), z('parmesan', 'Parmesan', 80)],
      available: true,
    },
    {
      // Pflicht-Auswahl am Gericht (ADR 0055): genau eine Nudelsorte, Aufpreis pauschal je Sorte.
      id: 'i9',
      no: '9',
      name: 'Pasta della Casa',
      cat: 'pasta',
      variants: [['', 990]],
      options: pastaExtras,
      base: [z('parmesan', 'Parmesan', 80)],
      choices: [
        {
          id: 'g-nudel',
          name: 'Nudelsorte',
          options: [
            { id: 'spaghetti', name: 'Spaghetti', price: 0 },
            { id: 'rigatoni', name: 'Rigatoni', price: 0 },
            { id: 'tagliatelle', name: 'Tagliatelle', price: 50 },
          ],
        },
      ],
      available: true,
    },
    {
      id: 'i41',
      no: '41',
      name: 'Döner Teller',
      cat: 'doener',
      variants: [['', 990]],
      options: doenerExtras,
      base: [
        z('zwiebeln', 'Zwiebeln'),
        z('salat', 'Salat'),
        z('tomaten', 'Tomaten'),
        z('sosse', 'Soße', 50),
      ],
      available: true,
    },
    {
      id: 'i42',
      no: '42',
      name: 'Dürüm',
      cat: 'doener',
      variants: [['', 750]],
      options: doenerExtras,
      base: [z('zwiebeln', 'Zwiebeln'), z('salat', 'Salat'), z('sosse', 'Soße', 50)],
      available: true,
    },
    {
      id: 'i44',
      no: '44',
      name: 'Lahmacun',
      cat: 'doener',
      variants: [['', 550]],
      options: doenerExtras,
      base: [z('zwiebeln', 'Zwiebeln'), z('salat', 'Salat')],
      available: true,
    },
    {
      id: 'i52',
      no: '52',
      name: 'Pommes',
      cat: 'beilagen',
      variants: [['', 350]],
      options: beilagenExtras,
      available: true,
    },
    {
      id: 'i53',
      no: '53',
      name: 'Salat gemischt',
      cat: 'beilagen',
      variants: [['', 450]],
      options: beilagenExtras,
      available: true,
    },
    {
      id: 'i12',
      no: '12',
      name: 'Cola 0,33 l',
      cat: 'getraenke',
      variants: [['', 250]],
      options: [],
      available: false,
    },
    {
      id: 'i14',
      no: '14',
      name: 'Ayran',
      cat: 'getraenke',
      variants: [['', 200]],
      options: [],
      available: true,
    },
    {
      id: 'i15',
      no: '15',
      name: 'Wasser 0,5 l',
      cat: 'getraenke',
      variants: [['', 200]],
      options: [],
      available: true,
    },
  ].map((i) => ({
    base: [],
    ...i,
    variants: i.variants.map(([name, price]) => ({ name, price })),
  }));

  // Lieferzonen als benannte Ortsteile mit genau einer PLZ (ADR 0053). Orte und PLZ erfunden (keine echten Orte,
  // damit nichts auf den Piloten schließen lässt); 999xx gibt es nicht. „Beispielstadt“ hat zwei Zonen auf derselben
  // PLZ, der Name unterscheidet sie; „Musterdorf“ und „Probehausen“ stehen allein auf ihrer PLZ.
  // Zonenzeit liegt auf dem Lieferzeit-Raster (FA-17), sonst gäbe es keinen vorausgewählten Knopf.
  const zones = [
    { id: 'z1', name: 'Beispielstadt/Mitte', postal_code: '99901', minutes: 30, fee: 200, min: 1500 },
    { id: 'z2', name: 'Musterdorf', postal_code: '99902', minutes: 45, fee: 300, min: 2000 },
    { id: 'z3', name: 'Beispielstadt/Nord', postal_code: '99901', minutes: 30, fee: 250, min: 1500 },
    { id: 'z4', name: 'Probehausen', postal_code: '99903', minutes: 45, fee: 300, min: 2000 },
  ];

  // Feste Auswahl im Adressfeld (Sirat 2026-10-18: keine PLZ-Eingabe): je Zone ein Eintrag mit ihrem Namen, die PLZ
  // klein dahinter. Die Bestellung schickt PLZ und Zonenname als Ortsteil; die Zone bestimmt der Server.
  const places = zones.map((z) => ({ id: z.id, name: z.name, postal_code: z.postal_code, zone: z }));

  // Straßenliste (ADR 0029). Testgasse liegt in keiner Zone: der Kern schlägt sie nicht vor, von Hand
  // getippt führt sie zu „außerhalb des Liefergebiets“. „Am Markt“ liegt auf der geteilten PLZ ohne Ortsteil: keine
  // eindeutige Zone, die Annahme wählt sie selbst.
  const streets = [
    ['Musterstraße', '99901', 'Beispielstadt/Mitte'],
    ['Musterweg', '99902', 'Musterdorf'],
    ['Probestraße', '99901', 'Beispielstadt/Nord'],
    ['Probeallee', '99901', 'Beispielstadt/Mitte'],
    ['Beispielweg', '99903', 'Probehausen'],
    ['Beispielplatz', '99902', null],
    ['Am Markt', '99901', null],
    ['Testgasse', '99909', 'Fernau'],
  ].map(([street, postal_code, district]) => ({ street, postal_code, district }));

  const settings = {
    restaurant: 'Pizzeria Beispiel',
    deliveryStep: 15,
    deliveryMax: 120,
    pickupStep: 10,
    pickupMax: 60,
    pickupDefault: 20,
    largeOrderThreshold: 20, // Großbestellung ab mehr als 20 Artikeln (large_order_threshold, erfunden)
    opensAt: '17:00', // nächste Öffnung, für den Zustand „geschlossen“
    requireNameTakeaway: false,
    counterPayment: 'nur bar',
    deliveryPaymentLabel: 'Bar beim Fahrer',
    nextOrderNumber: '0419',
  };

  // Wie normalizeSearchText (packages/schemas/src/search-normalize.ts). Umlaute bleiben wie im Backend:
  // „doner“ findet „Döner“ nicht.
  const normalizeSearchText = (s) =>
    s.normalize('NFC').toLocaleLowerCase('de-DE').replace(/ß/g, 'ss').replace(/\s+/g, ' ').trim();
  // Wie normalizeStreetName (packages/schemas/src/street.ts): „str.“ und „str“ am Wortende → „strasse“.
  const normalizeStreetName = (s) =>
    normalizeSearchText(s)
      .replace(/str\./g, 'strasse')
      .replace(/str(?=\s|$)/g, 'strasse')
      .replace(/\s+/g, ' ')
      .trim();

  // Wortanfang wie im Kern: „sala“ trifft „Pizza Salami“, „ala“ nicht.
  const WORD_CHAR = /[\p{L}\p{N}]/u;
  const atWordStart = (text, q) => {
    for (let i = text.indexOf(q); i !== -1; i = text.indexOf(q, i + 1))
      if (i === 0 || !WORD_CHAR.test(text[i - 1])) return true;
    return false;
  };
  const byKey = (a, b) => a.key.localeCompare(b.key, 'de-DE') || (a.item.id < b.item.id ? -1 : 1);

  // Wie findMenuItemSuggestions: Nummern-Treffer (Präfix) zuerst, dann Namens-Treffer am Wortanfang,
  // je Gruppe sortiert, höchstens 10. Nicht verfügbare Artikel kommen mit; die Oberfläche kennzeichnet sie.
  // `list` erlaubt dieselbe Suche über einen Ausschnitt der Karte (etwa nur eine Kategorie).
  function search(q, list = items) {
    const t = normalizeSearchText(q);
    if (!t) return [];
    const byNo = [];
    const byName = [];
    for (const item of list) {
      const no = item.no ? normalizeSearchText(item.no) : null;
      if (no !== null && no.startsWith(t)) byNo.push({ key: no, item });
      else {
        const name = normalizeSearchText(item.name);
        if (atWordStart(name, t)) byName.push({ key: name, item });
      }
    }
    return [...byNo.sort(byKey), ...byName.sort(byKey)].slice(0, 10).map((x) => x.item);
  }

  // Wie findStreetSuggestions: ab 2 Zeichen, nur Straßen mit einer PLZ aus den eigenen Lieferzonen.
  function streetSuggestions(q) {
    const t = normalizeStreetName(q);
    if (t.length < 2) return [];
    const zonePostal = new Set(zones.map((z) => z.postal_code));
    return streets
      .filter((s) => zonePostal.has(s.postal_code) && normalizeStreetName(s.street).startsWith(t))
      .sort((a, b) =>
        normalizeStreetName(a.street).localeCompare(normalizeStreetName(b.street), 'de-DE'),
      )
      .slice(0, 10);
  }

  const placeById = (id) => places.find((p) => p.id === id) ?? null;
  // Zone wie resolveDeliveryZone: Zonen gleicher PLZ; Ortsteil gleich Zonenname gewinnt; allein auf der PLZ gilt die
  // Zone für die ganze PLZ; sonst keine (die Annahme wählt die Zone).
  const norm = (t) => (t ?? '').trim().toLocaleLowerCase('de-DE');
  const placeOfAddress = (postal_code, district) => {
    const same = places.filter((p) => p.postal_code === postal_code);
    const byName = same.filter((p) => district && norm(p.name) === norm(district));
    if (byName.length === 1) return byName[0];
    return same.length === 1 ? same[0] : null;
  };
  const placeOfStreet = (s) => placeOfAddress(s.postal_code, s.district);

  // Gemerkte Kunden (Weg B: nur wer bei „Adresse merken?“ Ja gesagt hat). Erfunden, Rufnummern aus
  // 030 23125 xxx. Im Produkt kommen sie vom Server (Backend fehlt: Kundeneintrag, Suche, FA-02).
  const customers = [
    {
      id: 'k1',
      phone: '+49 30 23125 017',
      name: 'Testkunde A',
      street: 'Musterstraße',
      house: '12',
      place: 'z1',
      floor: '2. OG',
    },
    {
      id: 'k2',
      phone: '+49 30 23125 018',
      name: 'Testkundin F',
      street: 'Beispielweg',
      house: '7',
      place: 'z4',
      floor: '',
    },
    {
      id: 'k3',
      phone: '+49 30 23125 052',
      name: 'Testkunde G',
      street: 'Probeallee',
      house: '3a',
      place: 'z1',
      floor: 'EG',
    },
  ];
  // Rufnummer auf eine Form gebracht: „030 23125 017“, „+49 30 23125 017“ und „23125 017“ (ohne Vorwahl,
  // Ortsnetz 030 des Restaurants, erfunden) ergeben dieselben Ziffern.
  const AREA_DIGITS = '4930';
  const phoneDigits = (s) => {
    const x = s.replace(/\D/g, '');
    if (s.trim().startsWith('+')) return x;
    if (x.startsWith('00')) return x.slice(2);
    if (x.startsWith('0')) return `49${x.slice(1)}`;
    return x ? `${AREA_DIGITS}${x}` : '';
  };
  // Nur genauer Treffer auf die ganze Rufnummer, höchstens einer; keine Vorschläge zu Teilnummern, sonst
  // ließe sich der Kundenstamm Ziffer für Ziffer abfragen (ADR 0066 F8, Sirat 2026-11-19). Im Produkt gedrosselt.
  function customerSuggestions(q) {
    const t = phoneDigits(q);
    if (!t) return [];
    return customers.filter((c) => phoneDigits(c.phone) === t).slice(0, 1);
  }

  const raster = (step, max) => {
    const out = [];
    for (let m = step; m <= max; m += step) out.push(m);
    return out;
  };
  const minutesLabel = (m) =>
    m < 60
      ? `${m} Min`
      : m % 60 === 0
        ? `${m / 60} Std`
        : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; // taste-skill-ignore: Uhrzeit

  window.fluvoMenu = {
    euro,
    normalizeSearchText,
    categories,
    items,
    zones,
    places,
    streets,
    settings,
    search,
    streetSuggestions,
    customers,
    customerSuggestions,
    placeById,
    placeOfStreet,
    placeOfAddress,
    raster,
    minutesLabel,
  };
})();
