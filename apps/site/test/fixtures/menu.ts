// Eine erfundene öffentliche Karte in der Form von `PublicMenuSchema`, für Tests der Website. Namen, Preise, Gebiete
// und Kennungen sind erkennbar unecht. Mit den Kennungen, Liefergebieten und dem Öffnungszustand, die eine Bestellung
// braucht (ADR 0081 Punkt 4).

const id = (n: number): string => `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`;

const SMALL = { id: id(1), name: 'klein', price_cents: 750 };
const LARGE = { id: id(2), name: 'groß', price_cents: 1050 };

export const TEST_MENU = {
  categories: [
    {
      name: 'Testpizzen (erfunden)',
      items: [
        {
          id: id(10),
          name: 'Pizza Probelauf (erfunden)',
          item_number: '17',
          description: 'Mit Tomaten vom Testfeld (erfunden)',
          allergens: ['gluten', 'milk'],
          available: true,
          variants: [SMALL, LARGE],
          options: [
            {
              id: id(20),
              name: 'Extra Testkäse (erfunden)',
              surcharges: [
                { variant_id: SMALL.id, surcharge_cents: 100 },
                { variant_id: LARGE.id, surcharge_cents: 150 },
              ],
            },
          ],
          choice_groups: [],
        },
        {
          id: id(11),
          name: 'Calzone Attrappe (erfunden)',
          item_number: null,
          description: null,
          allergens: [],
          available: false,
          variants: [{ id: id(3), name: 'Standard', price_cents: 1100 }],
          options: [],
          choice_groups: [
            {
              id: id(30),
              name: 'Teig (erfunden)',
              choices: [
                { id: id(31), name: 'dünn (erfunden)', surcharge_cents: 0 },
                { id: id(32), name: 'dick (erfunden)', surcharge_cents: 50 },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'Testgetränke (erfunden)',
      items: [
        {
          id: id(12),
          name: 'Limo Platzhalter (erfunden)',
          item_number: '90',
          description: null,
          allergens: [],
          available: true,
          variants: [{ id: id(4), name: '0,33 l', price_cents: 250 }],
          options: [],
          choice_groups: [],
        },
      ],
    },
  ],
  delivery_areas: [
    {
      name: 'Testviertel (erfunden)',
      postal_code: '99991',
      delivery_fee_cents: 250,
      min_order_cents: 1500,
    },
  ],
  opening: { open: true, open_until: '22:00' },
  timezone: 'Europe/Berlin',
};

// Dieselbe Karte ohne ein einziges Gericht.
export const EMPTY_TEST_MENU = { ...TEST_MENU, categories: [] };
