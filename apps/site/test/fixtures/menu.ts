// Eine erfundene öffentliche Karte in der Form von `PublicMenuSchema`, für Tests der Website. Namen und Preise sind
// erkennbar unecht.

const id = (n: number): string => `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`;

const SMALL = { id: id(1), name: 'klein', price_cents: 750 };
const LARGE = { id: id(2), name: 'groß', price_cents: 1050 };

export const TEST_MENU = {
  categories: [
    {
      name: 'Testpizzen (erfunden)',
      items: [
        {
          name: 'Pizza Probelauf (erfunden)',
          item_number: '17',
          description: 'Mit Tomaten vom Testfeld (erfunden)',
          allergens: ['gluten', 'milk'],
          available: true,
          variants: [SMALL, LARGE],
          options: [
            {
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
          name: 'Calzone Attrappe (erfunden)',
          item_number: null,
          description: null,
          allergens: [],
          available: false,
          variants: [{ id: id(3), name: 'Standard', price_cents: 1100 }],
          options: [],
          choice_groups: [
            {
              name: 'Teig (erfunden)',
              choices: [
                { name: 'dünn (erfunden)', surcharge_cents: 0 },
                { name: 'dick (erfunden)', surcharge_cents: 50 },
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
};
