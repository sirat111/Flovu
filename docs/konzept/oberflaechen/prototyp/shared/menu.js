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

  // Zutaten je Gericht für „ohne …“ (Sirat 2026-10-18). `as` verweist auf das gleichnamige Extra: dessen
  // Preis ist der Wert der Zutat und gleicht beim Tausch („ohne Champignons, dafür Zwiebeln“) Extras aus.
  // Zutaten ohne passendes Extra (`as: null`) lassen sich weglassen, gleichen aber nichts aus.
  // Lücke: das Backend kennt keine Zutatenliste je Gericht (nur Allergene) und keine Ausgleichsregel.
  const z = (id, name, as = null) => ({ id, name, as });
  const sauce = z('tomate', 'Tomatensoße');
  const cheese = z('kaese', 'Käse', 'kaese');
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
      base: [sauce, cheese, z('champignons', 'Champignons', 'champignons')],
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
      base: [sauce, cheese, z('thunfisch', 'Thunfisch'), z('zwiebeln', 'Zwiebeln', 'zwiebeln')],
      available: true,
    },
    {
      id: 'i7',
      no: '7',
      name: 'Spaghetti Bolognese',
      cat: 'pasta',
      variants: [['', 950]],
      options: pastaExtras,
      base: [z('parmesan', 'Parmesan', 'p-parmesan')],
      available: true,
    },
    {
      id: 'i8',
      no: '8',
      name: 'Penne Arrabbiata',
      cat: 'pasta',
      variants: [['', 890]],
      options: pastaExtras,
      base: [z('chili', 'Chili'), z('parmesan', 'Parmesan', 'p-parmesan')],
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
        z('sosse', 'Soße', 'd-sosse'),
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
      base: [z('zwiebeln', 'Zwiebeln'), z('salat', 'Salat'), z('sosse', 'Soße', 'd-sosse')],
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

  const zones = [
    // Gebiete wie DeliveryZoneArea (PLZ + Ortsteil). Orte und PLZ erfunden (keine echten Orte, damit
    // nichts auf den Piloten schließen lässt); 999xx gibt es nicht.
    {
      id: 'z1',
      name: 'Zone 1',
      minutes: 30,
      fee: 200,
      min: 1500,
      areas: [
        ['99901', 'Beispielstadt-Mitte'],
        ['99901', 'Beispielstadt-Nord'],
      ],
    },
    // Zonenzeit liegt auf dem Lieferzeit-Raster (FA-17), sonst gäbe es keinen vorausgewählten Knopf.
    {
      id: 'z2',
      name: 'Zone 2',
      minutes: 45,
      fee: 300,
      min: 2000,
      areas: [
        ['99902', 'Musterdorf'],
        ['99903', 'Probehausen'],
      ],
    },
  ];

  // Feste Orte für die Auswahl im Adressfeld (Sirat 2026-10-18: keine PLZ-Eingabe, nur der Ort). Jeder
  // Ort ist ein Gebiet einer Zone und trägt die PLZ unsichtbar mit, weil createOrder sie braucht.
  // Lücke: das Backend kennt je Gebiet nur PLZ + Ortsteil; ein Gebiet nur mit PLZ hätte keinen Namen.
  const places = zones.flatMap((z) =>
    z.areas.map(([postal_code, district]) => ({
      id: `${postal_code}:${district}`,
      name: district,
      postal_code,
      district,
      zone: z,
    })),
  );

  // Straßenliste (ADR 0029). Testgasse liegt in keiner Zone: der Kern schlägt sie nicht vor, von Hand
  // getippt führt sie zu „außerhalb des Liefergebiets“.
  const streets = [
    ['Musterstraße', '99901', 'Beispielstadt-Mitte'],
    ['Musterweg', '99902', 'Musterdorf'],
    ['Probestraße', '99901', 'Beispielstadt-Nord'],
    ['Probeallee', '99901', 'Beispielstadt-Mitte'],
    ['Beispielweg', '99903', 'Probehausen'],
    ['Beispielplatz', '99902', 'Musterdorf'],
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
  function search(q) {
    const t = normalizeSearchText(q);
    if (!t) return [];
    const byNo = [];
    const byName = [];
    for (const item of items) {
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
    const zonePostal = new Set(zones.flatMap((z) => z.areas.map(([p]) => p)));
    return streets
      .filter((s) => zonePostal.has(s.postal_code) && normalizeStreetName(s.street).startsWith(t))
      .sort((a, b) =>
        normalizeStreetName(a.street).localeCompare(normalizeStreetName(b.street), 'de-DE'),
      )
      .slice(0, 10);
  }

  // Zone wie resolveDeliveryZone über PLZ + Ortsteil; der Ort aus der Liste hat genau eine.
  const placeById = (id) => places.find((p) => p.id === id) ?? null;
  // Der Ort zu einem Straßenvorschlag (gleiche PLZ und gleicher Ortsteil).
  const placeOfStreet = (s) =>
    places.find((p) => p.postal_code === s.postal_code && p.district === s.district) ?? null;

  // Gemerkte Kunden (Weg B: nur wer bei „Adresse merken?“ Ja gesagt hat). Erfunden, Rufnummern aus
  // 030 23125 xxx. Im Produkt kommen sie vom Server (Backend fehlt: Kundeneintrag, Suche, FA-02).
  const customers = [
    {
      id: 'k1',
      phone: '+49 30 23125 017',
      name: 'Testkunde A',
      street: 'Musterstraße',
      house: '12',
      place: '99901:Beispielstadt-Mitte',
      floor: '2. OG',
    },
    {
      id: 'k2',
      phone: '+49 30 23125 018',
      name: 'Testkundin F',
      street: 'Beispielweg',
      house: '7',
      place: '99903:Probehausen',
      floor: '',
    },
    {
      id: 'k3',
      phone: '+49 30 23125 052',
      name: 'Testkunde G',
      street: 'Probeallee',
      house: '3a',
      place: '99901:Beispielstadt-Mitte',
      floor: 'EG',
    },
  ];
  // Nur Ziffern, „0…“ und „+49…“ gleich behandelt: „030 23125“ findet „+49 30 23125 017“.
  const phoneDigits = (s) => {
    const x = s.replace(/\D/g, '');
    if (s.trim().startsWith('+')) return x;
    if (x.startsWith('00')) return x.slice(2);
    if (x.startsWith('0')) return `49${x.slice(1)}`;
    return x;
  };
  // Ab 3 Ziffern; Treffer irgendwo in der Nummer (oft nennt der Kunde nur das Ende).
  function customerSuggestions(q) {
    const t = phoneDigits(q);
    if (t.length < 3) return [];
    return customers.filter((c) => phoneDigits(c.phone).includes(t)).slice(0, 5);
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
    raster,
    minutesLabel,
  };
})();
