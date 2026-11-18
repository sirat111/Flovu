import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OwnerOffer, OwnerOfferProblem } from '@fluvo/schemas';
import type { GetOffersResult } from '../api/owner-offers';
import { recordLiveTexts } from '../../test/live-regions';
import {
  card,
  deferred,
  dish,
  fakeApi,
  FAMILIENTAG_OFFER,
  include,
  LARGE,
  NUDELTAG,
  NUDELTAG_OFFER,
  PIZZA,
  PIZZATAG_OFFER,
  READ,
  readOf,
  ref,
  renderOffers,
  SCHNITZELTAG,
  SCHNITZELTAG_OFFER,
  SIZE_28,
  SMALL,
  stateOf,
  text,
  valueOf,
} from './owner-offers.test-support';

// Angebote des Inhabers (Prototyp inhaber-angebote, ADR 0065 Punkt 2): je Angebot eine Karte mit Name, Zustand als Wort,
// Preis groß, Tagen, Bestellarten und der Auswahl in Kurzform; dazu die Hinweise des Servers (unvollständig, wirkt
// nicht). Alles, was dasteht, kommt vom Server; die Seite rechnet nichts. Laden beim Öffnen, auf Wunsch und nach der
// Rückkehr der Verbindung. An und aus: OwnerOffers.toggle.test.tsx. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

describe('OwnerOffers: Liste', () => {
  it('setzt den Fokus auf die Überschrift und baut die Überschriften der Reihe nach auf', async () => {
    renderOffers(fakeApi());
    const heading = screen.getByRole('heading', { level: 1, name: 'Angebote' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(await screen.findByRole('heading', { level: 2, name: 'Tagespreise · 4' })).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(4);
    expect(screen.getByText('Fester Preis je Gericht an bestimmten Tagen')).toBeTruthy();
  });

  it('fasst zusammen, wie viele an sind, und sagt, wann der Preis gilt', async () => {
    renderOffers(fakeApi());
    expect(
      await screen.findByText(
        '2 von 4 an. Annahme und KI rechnen den Preis automatisch, wenn Tag und Bestellart passen; es zählt der Tag, an dem das Essen rausgeht.',
      ),
    ).toBeTruthy();
  });

  it('hält die Karten als Liste, auch wenn der Browser die Listenrolle ohne Aufzählungszeichen fallen lässt', async () => {
    renderOffers(fakeApi());
    const pizzatag = await card('Pizzatag (erfunden)');
    expect(pizzatag.closest('ul')?.getAttribute('role')).toBe('list');
  });

  it('zeigt eine ganze Kategorie mit Größe und Ausnahmen in Kurzform, den Preis groß und die Geltung', async () => {
    renderOffers(fakeApi());
    const pizzatag = await card('Pizzatag (erfunden)');
    expect(text(pizzatag.querySelector('.ocard__price'))).toBe('6,00 € je Gericht');
    expect(valueOf(pizzatag, 'Tage')).toBe('Montag');
    expect(valueOf(pizzatag, 'Bestellarten')).toBe('Alle Bestellarten');
    expect(valueOf(pizzatag, 'Gerichte')).toBe('Pizza · 28 cm · außer Nr. 10, 21');
    expect(stateOf(pizzatag)).toBe('an');
  });

  it('zeigt einzelne Gerichte mit Nummer, Größen und Namen ohne Nummer', async () => {
    renderOffers(fakeApi());
    const nudeltag = await card('Nudeltag (erfunden)');
    expect(valueOf(nudeltag, 'Gerichte')).toBe('4 Gerichte: Nr. 125, 126, 127, 133');
    expect(valueOf(nudeltag, 'Tage')).toBe('Dienstag');
    const schnitzeltag = await card('Schnitzeltag (erfunden)');
    expect(valueOf(schnitzeltag, 'Gerichte')).toBe(
      '2 Gerichte: Nr. 61 (klein, groß), Kinderschnitzel',
    );
    expect(valueOf(schnitzeltag, 'Tage')).toBe('Mo, Mi, Fr');
    expect(valueOf(schnitzeltag, 'Bestellarten')).toBe('Abholung und Mitnehmen');
    expect(stateOf(schnitzeltag)).toBe('aus');
  });

  it('nennt jeden Tag, eine Bestellart allein und eine Kategorie ohne Größe', async () => {
    renderOffers(fakeApi());
    const familientag = await card('Familientag (erfunden)');
    expect(valueOf(familientag, 'Tage')).toBe('Jeden Tag');
    expect(valueOf(familientag, 'Bestellarten')).toBe('Nur Lieferung');
    expect(valueOf(familientag, 'Gerichte')).toBe('Pizza · alle Gerichte');
    expect(stateOf(familientag)).toBe('aus');
  });

  it('nennt Lieferung und Abholung als Paar', async () => {
    renderOffers(fakeApi(readOf([{ ...PIZZATAG_OFFER, order_types: ['pickup', 'delivery'] }])));
    expect(valueOf(await card('Pizzatag (erfunden)'), 'Bestellarten')).toBe(
      'Lieferung und Abholung',
    );
  });

  it('sagt bei einem Angebot ohne Tag und ohne Bestellart „Kein Tag“ und „Keine Bestellart“', async () => {
    renderOffers(
      fakeApi(
        readOf(
          [{ ...PIZZATAG_OFFER, weekdays: [], order_types: [] }],
          [{ offer_id: PIZZATAG_OFFER.id, problem: 'invalid_offer' }],
        ),
      ),
    );
    const pizzatag = await card('Pizzatag (erfunden)');
    expect(valueOf(pizzatag, 'Tage')).toBe('Kein Tag');
    expect(valueOf(pizzatag, 'Bestellarten')).toBe('Keine Bestellart');
  });

  it('zeigt den Zustand als Wort mit Symbol, nie nur über Farbe', async () => {
    renderOffers(fakeApi());
    const state = (await card('Pizzatag (erfunden)')).querySelector('.ocard__state');
    expect(state?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(text(state)).toBe('an');
  });

  it('ordnet nach Wochentag ab Montag, bei gleichem Tag wie der Server', async () => {
    renderOffers(fakeApi());
    await card('Pizzatag (erfunden)');
    expect(
      screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent),
    ).toEqual([
      'Familientag (erfunden)',
      'Pizzatag (erfunden)',
      'Schnitzeltag (erfunden)',
      'Nudeltag (erfunden)',
    ]);
  });

  it('warnt, wo das Angebot nicht günstiger als die Karte ist, mit den Gerichten des Servers', async () => {
    const api = fakeApi();
    renderOffers(api);
    const nudeltag = await card('Nudeltag (erfunden)');
    const note = within(nudeltag).getByText('Wirkt für Nr. 127 nicht').closest('.note');
    expect(text(note)).toContain('Dort ist die Karte nicht teurer als 8,90 €.');
    // Ein Gericht der Kategorie außerhalb der Einträge: Nummer vom Server, ohne die Karte zu laden.
    const familientag = await card('Familientag (erfunden)');
    expect(within(familientag).getByText('Wirkt für Nr. 23 nicht')).toBeTruthy();
    expect(within(await card('Pizzatag (erfunden)')).queryByText(/Wirkt für/)).toBeNull();
    expect(api.getOffers).toHaveBeenCalledTimes(1);
  });

  it('nennt Gerichte ohne Nummer, für die das Angebot nicht wirkt, mit Namen', async () => {
    renderOffers(
      fakeApi(
        readOf([
          {
            ...FAMILIENTAG_OFFER,
            not_cheaper_items: [
              { id: dish('31'), item_number: null, name: 'Pizza Hausart (erfunden)' },
              { id: dish('23'), item_number: '23', name: 'Pizza Funghi (erfunden)' },
            ],
          },
        ]),
      ),
    );
    expect(
      within(await card('Familientag (erfunden)')).getByText(
        'Wirkt für Nr. 23, Pizza Hausart (erfunden) nicht',
      ),
    ).toBeTruthy();
  });

  it('bietet weder Anlegen noch Bearbeiten an', async () => {
    renderOffers(fakeApi());
    await card('Pizzatag (erfunden)');
    expect(screen.queryByRole('button', { name: /Neues Angebot/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Bearbeiten/ })).toBeNull();
  });

  it('gibt jedem Schalter einen eindeutigen Namen mit dem Angebot', async () => {
    renderOffers(fakeApi());
    await card('Pizzatag (erfunden)');
    expect(screen.getByRole('button', { name: 'Ausschalten: Pizzatag (erfunden)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ausschalten: Nudeltag (erfunden)' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Einschalten: Schnitzeltag (erfunden)' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Einschalten: Familientag (erfunden)' }),
    ).toBeTruthy();
  });

  it('lässt den Schalter Zustand und Warnungen seiner Karte vorlesen', async () => {
    renderOffers(fakeApi());
    const nudeltag = await card('Nudeltag (erfunden)');
    const button = within(nudeltag).getByRole('button', { name: /^Ausschalten/ });
    const described = (button.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => text(document.getElementById(id)));
    expect(described[0]).toBe('an');
    expect(described.slice(1).join(' ')).toContain('Wirkt für Nr. 127 nicht');
  });

  it('erklärt, wenn es noch kein Angebot gibt', async () => {
    renderOffers(fakeApi(readOf([])));
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Noch keine Angebote' }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Ein Angebot setzt an bestimmten Tagen einen festen Preis je Gericht, zum Beispiel montags jede kleine Pizza für 6,00 €.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Annahme und KI rechnen ihn automatisch, wenn Tag und Bestellart passen. Es zählt der Tag, an dem das Essen rausgeht.',
      ),
    ).toBeTruthy();
  });

  it('führt über „Übersicht“ zurück', async () => {
    const { onShowOverview } = renderOffers(fakeApi());
    const back = screen.getByRole('link', { name: 'Übersicht' });
    expect(back.getAttribute('href')).toBe('/inhaber');
    fireEvent.click(back, { button: 0 });
    expect(onShowOverview).toHaveBeenCalledTimes(1);
  });
});

describe('OwnerOffers: unvollständig', () => {
  const base: OwnerOffer = { ...PIZZATAG_OFFER, entries: [], matched_item_count: 0 };

  function withProblem(offer: OwnerOffer, ...problems: OwnerOfferProblem[]): GetOffersResult {
    return readOf(
      [offer],
      problems.map((problem) => ({ offer_id: offer.id, problem })),
    );
  }

  async function warnings(name: string): Promise<string[]> {
    const scope = await card(name);
    return [...scope.querySelectorAll('.note--warning')].map((note) => text(note));
  }

  it('zeigt den Zustand als „unvollständig“ mit an oder aus', async () => {
    renderOffers(
      fakeApi(
        readOf(
          [base, { ...SCHNITZELTAG_OFFER, matched_item_count: 0 }],
          [
            { offer_id: base.id, problem: 'no_effective_item' },
            { offer_id: SCHNITZELTAG, problem: 'no_effective_item' },
          ],
        ),
      ),
    );
    expect(stateOf(await card('Pizzatag (erfunden)'))).toBe('unvollständig · an');
    expect(stateOf(await card('Schnitzeltag (erfunden)'))).toBe('unvollständig · aus');
  });

  it('stellt unvollständige Angebote nach vorn', async () => {
    renderOffers(
      fakeApi(
        readOf(
          [PIZZATAG_OFFER, { ...NUDELTAG_OFFER, matched_item_count: 0, not_cheaper_items: [] }],
          [{ offer_id: NUDELTAG, problem: 'no_effective_item' }],
        ),
      ),
    );
    await card('Pizzatag (erfunden)');
    expect(
      screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent),
    ).toEqual(['Nudeltag (erfunden)', 'Pizzatag (erfunden)']);
  });

  it('nennt eine entfernte Kategorie und behauptet nicht „alle Gerichte“', async () => {
    const offer: OwnerOffer = {
      ...base,
      selection: { mode: 'category', category: ref(PIZZA, 'Pasta', true), size: null },
    };
    renderOffers(fakeApi(withProblem(offer, 'category_archived')));
    expect(await warnings('Pizzatag (erfunden)')).toEqual([
      'Unvollständig: Die Kategorie Pasta gibt es nicht mehrDas Angebot wirkt deshalb für kein Gericht. Kategorie und Größe lassen sich nicht ändern: Angebot entfernen und neu anlegen.',
    ]);
    expect(valueOf(await card('Pizzatag (erfunden)'), 'Gerichte')).toBe(
      'Pasta (entfernt) · kein Gericht',
    );
  });

  it('nennt bei einer Kategorie, die kein Gericht trifft, keine Ausnahmen, als wirke der Rest', async () => {
    const offer: OwnerOffer = {
      ...PIZZATAG_OFFER,
      selection: { mode: 'category', category: ref(PIZZA, 'Pizza', true), size: null },
      matched_item_count: 0,
    };
    renderOffers(fakeApi(withProblem(offer, 'category_archived')));
    expect(valueOf(await card('Pizzatag (erfunden)'), 'Gerichte')).toBe(
      'Pizza (entfernt) · kein Gericht',
    );
  });

  it('nennt eine entfernte Größe der Kategorie und behauptet nicht „alle Gerichte“', async () => {
    const offer: OwnerOffer = {
      ...base,
      selection: {
        mode: 'category',
        category: ref(PIZZA, 'Pizza'),
        size: ref(SIZE_28, 'Familie', true),
      },
    };
    renderOffers(fakeApi(withProblem(offer, 'size_archived')));
    expect(await warnings('Pizzatag (erfunden)')).toEqual([
      'Unvollständig: Die Größe Familie gibt es in Pizza nicht mehrDas Angebot wirkt deshalb für kein Gericht. Kategorie und Größe lassen sich nicht ändern: Angebot entfernen und neu anlegen.',
    ]);
    expect(valueOf(await card('Pizzatag (erfunden)'), 'Gerichte')).toBe(
      'Pizza · Familie (entfernt) · kein Gericht',
    );
  });

  it('fasst entfernte Kategorie und Größe in einem Hinweis zusammen', async () => {
    const offer: OwnerOffer = {
      ...base,
      selection: {
        mode: 'category',
        category: ref(PIZZA, 'Pasta', true),
        size: ref(SIZE_28, 'Familie', true),
      },
    };
    renderOffers(fakeApi(withProblem(offer, 'category_archived', 'size_archived')));
    expect(await warnings('Pizzatag (erfunden)')).toEqual([
      'Unvollständig: Die Kategorie Pasta mit der Größe Familie gibt es nicht mehrDas Angebot wirkt deshalb für kein Gericht. Kategorie und Größe lassen sich nicht ändern: Angebot entfernen und neu anlegen.',
    ]);
    expect(valueOf(await card('Pizzatag (erfunden)'), 'Gerichte')).toBe(
      'Pasta (entfernt) · Familie (entfernt) · kein Gericht',
    );
  });

  it('nennt eine entfernte Größe eines Gerichts, kennzeichnet sie in der Kurzform und sagt, dass der Rest wirkt', async () => {
    const offer: OwnerOffer = {
      ...NUDELTAG_OFFER,
      entries: [
        include('125', '125', 'Spaghetti Napoli'),
        { ...include('7', '7', 'Pizza Margherita', 'klein'), size: ref(SMALL, 'klein', true) },
        include('61', '61', 'Schnitzel Wiener Art', 'klein'),
        { ...include('61', '61', 'Schnitzel Wiener Art', 'groß'), size: ref(LARGE, 'groß', true) },
      ],
      matched_item_count: 2,
      not_cheaper_items: [],
    };
    renderOffers(fakeApi(withProblem(offer, 'size_archived')));
    expect(await warnings('Nudeltag (erfunden)')).toEqual([
      'Unvollständig: Eine Größe gibt es nicht mehr: Nr. 7 (klein), 61 (groß)Für die übrigen Gerichte wirkt es. Gerichte neu wählen oder das Angebot entfernen.',
    ]);
    expect(valueOf(await card('Nudeltag (erfunden)'), 'Gerichte')).toBe(
      '3 Gerichte: Nr. 7 (entfernt: klein), 61 (klein; entfernt: groß), 125',
    );
  });

  it('nennt Gerichte, die nicht mehr auf der Karte stehen, und zeigt sie in der Kurzform getrennt', async () => {
    const offer: OwnerOffer = {
      ...NUDELTAG_OFFER,
      entries: [
        include('125', '125', 'Spaghetti Napoli'),
        {
          ...include('10', '10', 'Tagliatelle Carbonara'),
          item: {
            id: dish('10'),
            name: 'Tagliatelle Carbonara',
            item_number: '10',
            archived: true,
          },
        },
      ],
      matched_item_count: 1,
      not_cheaper_items: [],
    };
    renderOffers(fakeApi(withProblem(offer, 'item_archived')));
    expect(await warnings('Nudeltag (erfunden)')).toEqual([
      'Unvollständig: Nicht mehr auf der Karte: Nr. 10Für die übrigen Gerichte wirkt es. Gerichte neu wählen oder das Angebot entfernen.',
    ]);
    expect(valueOf(await card('Nudeltag (erfunden)'), 'Gerichte')).toBe(
      '1 Gericht: Nr. 125 · nicht mehr auf der Karte: Nr. 10',
    );
  });

  it('sagt, wenn keins der Gerichte mehr auf der Karte steht', async () => {
    const gone = {
      ...include('10', '10', 'Tagliatelle Carbonara'),
      item: { id: dish('10'), name: 'Tagliatelle Carbonara', item_number: '10', archived: true },
    };
    const offer: OwnerOffer = {
      ...NUDELTAG_OFFER,
      entries: [gone],
      matched_item_count: 0,
      not_cheaper_items: [],
    };
    renderOffers(fakeApi(withProblem(offer, 'item_archived')));
    expect(await warnings('Nudeltag (erfunden)')).toEqual([
      'Unvollständig: Nicht mehr auf der Karte: Nr. 10Das Angebot wirkt deshalb für kein Gericht. Gerichte neu wählen oder das Angebot entfernen.',
    ]);
    expect(valueOf(await card('Nudeltag (erfunden)'), 'Gerichte')).toBe(
      'kein Gericht · nicht mehr auf der Karte: Nr. 10',
    );
  });

  it('nennt ein Gericht, dessen Größe nicht mehr zu seiner Kategorie passt', async () => {
    const offer: OwnerOffer = {
      ...NUDELTAG_OFFER,
      matched_item_count: 3,
      not_cheaper_items: [],
    };
    renderOffers(fakeApi(withProblem(offer, 'size_not_in_item_category')));
    expect(await warnings('Nudeltag (erfunden)')).toEqual([
      'Unvollständig: Ein Gericht hat die Kategorie gewechseltSeine Größe passt dort nicht. Für die übrigen Gerichte wirkt es. Gerichte neu wählen oder das Angebot entfernen.',
    ]);
  });

  it('sagt, wenn das Angebot heute kein Gericht trifft', async () => {
    renderOffers(fakeApi(withProblem(base, 'no_effective_item')));
    expect(await warnings('Pizzatag (erfunden)')).toEqual([
      'Unvollständig: Trifft kein Gericht der KarteDas Angebot wirkt deshalb für kein Gericht. Die Auswahl prüfen oder das Angebot entfernen.',
    ]);
  });

  it('sagt, wenn das Angebot nirgends günstiger als die Karte ist, ohne die Gerichte doppelt zu warnen', async () => {
    // So liefert der Server es: Trifft das Angebot Gerichte und ist nirgends günstiger, stehen sie alle in der Liste.
    const offer: OwnerOffer = {
      ...base,
      matched_item_count: 2,
      not_cheaper_items: [
        { id: dish('7'), item_number: '7', name: 'Pizza Margherita' },
        { id: dish('8'), item_number: '8', name: 'Pizza Salami' },
      ],
    };
    renderOffers(fakeApi(withProblem(offer, 'never_cheaper')));
    expect(await warnings('Pizzatag (erfunden)')).toEqual([
      'Unvollständig: Nirgends günstiger als die KarteDas Angebot wirkt deshalb für kein Gericht: Annahme und KI rechnen den Kartenpreis. Den Preis prüfen.',
    ]);
  });

  it.each<[string, OwnerOfferProblem, OwnerOffer['entries']]>([
    [
      'ein entferntes Gericht',
      'item_archived',
      [
        include('125', '125', 'Spaghetti Napoli'),
        {
          ...include('10', '10', 'Tagliatelle Carbonara'),
          item: { id: dish('10'), name: 'Tagliatelle', item_number: '10', archived: true },
        },
      ],
    ],
    [
      'eine entfernte Größe',
      'size_archived',
      [
        include('125', '125', 'Spaghetti Napoli'),
        { ...include('7', '7', 'Pizza Margherita', 'klein'), size: ref(SMALL, 'klein', true) },
      ],
    ],
  ])(
    'widerspricht sich bei %s und „nirgends günstiger“ nicht',
    async (_label, problem, entries) => {
      const offer: OwnerOffer = {
        ...NUDELTAG_OFFER,
        entries,
        matched_item_count: 1,
        not_cheaper_items: [{ id: dish('125'), item_number: '125', name: 'Spaghetti Napoli' }],
      };
      renderOffers(fakeApi(withProblem(offer, problem, 'never_cheaper')));
      const notes = await warnings('Nudeltag (erfunden)');
      expect(notes).toHaveLength(2);
      expect(notes.join(' ')).not.toContain('wirkt es');
      expect(notes[0]).toContain('Das Angebot wirkt für kein Gericht.');
      expect(notes[1]).toContain('Nirgends günstiger als die Karte');
    },
  );

  it('sagt, wenn sich ein gelistetes Angebot nicht rechnen lässt', async () => {
    renderOffers(fakeApi(withProblem(base, 'invalid_offer')));
    expect(await warnings('Pizzatag (erfunden)')).toEqual([
      'Unvollständig: Lässt sich nicht rechnenDie gespeicherten Werte passen nicht. Annahme und KI rechnen ohne dieses Angebot. Bitte beim Betreiber melden.',
    ]);
  });

  it('zeigt ein Angebot ohne Listeneintrag als nicht lesbar', async () => {
    const unreadable = '44444444-4444-4444-8444-000000000009';
    renderOffers(
      fakeApi(readOf([PIZZATAG_OFFER], [{ offer_id: unreadable, problem: 'invalid_offer' }])),
    );
    const title = await screen.findByText('Ein nicht lesbares Angebot');
    expect(text(title.closest('.note'))).toBe(
      'Ein nicht lesbares AngebotSeine gespeicherten Werte passen nicht. Annahme und KI rechnen ohne dieses Angebot. Bitte beim Betreiber melden.',
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Tagespreise · 1' })).toBeTruthy();
  });

  it('fasst mehrere nicht lesbare Angebote in einem Hinweis mit Zahl zusammen', async () => {
    renderOffers(
      fakeApi(
        readOf(
          [PIZZATAG_OFFER],
          [
            { offer_id: '44444444-4444-4444-8444-000000000009', problem: 'invalid_offer' },
            { offer_id: '44444444-4444-4444-8444-000000000008', problem: 'invalid_offer' },
          ],
        ),
      ),
    );
    const title = await screen.findByText('2 nicht lesbare Angebote');
    expect(text(title.closest('.note'))).toBe(
      '2 nicht lesbare AngeboteIhre gespeicherten Werte passen nicht. Annahme und KI rechnen ohne diese Angebote. Bitte beim Betreiber melden.',
    );
    expect(document.querySelectorAll('.notes .note--warning')).toHaveLength(1);
  });

  it('sagt bei nur nicht lesbaren Angeboten nicht „Noch keine Angebote“', async () => {
    const unreadable = '44444444-4444-4444-8444-000000000009';
    renderOffers(fakeApi(readOf([], [{ offer_id: unreadable, problem: 'invalid_offer' }])));
    expect(await screen.findByText('Ein nicht lesbares Angebot')).toBeTruthy();
    expect(screen.queryByText('Noch keine Angebote')).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Keine lesbaren Angebote' })).toBeTruthy();
  });
});

describe('OwnerOffers: laden', () => {
  it('sagt, dass es lädt', () => {
    const api = fakeApi();
    api.getOffers.mockReturnValue(new Promise(() => undefined));
    renderOffers(api);
    expect(screen.getByText('Einen Moment…').getAttribute('role')).toBe('status');
  });

  it('bietet nach einem Fehler „Erneut versuchen“ und setzt danach den Fokus auf die Liste', async () => {
    const api = fakeApi({ status: 'failed' }, { status: 'ok', offers: READ });
    renderOffers(api);
    expect(await screen.findByText('Die Angebote laden gerade nicht.')).toBeTruthy();
    expect(
      screen.getByText('Annahme und KI rechnen trotzdem mit den gespeicherten Angeboten.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    const list = await screen.findByRole('heading', { level: 2, name: 'Tagespreise · 4' });
    await waitFor(() => expect(document.activeElement).toBe(list));
    expect(api.getOffers).toHaveBeenCalledTimes(2);
  });

  it('zeigt und sagt während des erneuten Versuchs „Wird geladen…“ und schickt bei Mehrfachtipps nur eine Anfrage', async () => {
    const api = fakeApi({ status: 'failed' });
    renderOffers(api);
    const retry = await screen.findByRole('button', { name: 'Erneut versuchen' });
    const later = deferred<GetOffersResult>();
    api.getOffers.mockReturnValueOnce(later.promise);
    const live = recordLiveTexts();
    fireEvent.click(retry);
    fireEvent.click(retry);
    await waitFor(() => expect(retry.textContent).toContain('Wird geladen…'));
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(retry);
    expect(api.getOffers).toHaveBeenCalledTimes(2);
    expect(live()).toContain('Wird geladen…');
    later.settle({ status: 'failed' });
    await waitFor(() => expect(retry.textContent).toBe('Erneut versuchen'));
  });

  it('sagt jeden erneuten Fehlschlag neu an', async () => {
    const api = fakeApi({ status: 'failed' });
    renderOffers(api);
    const retry = await screen.findByRole('button', { name: 'Erneut versuchen' });
    const live = recordLiveTexts();
    fireEvent.click(retry);
    await waitFor(() => expect(api.getOffers).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(retry.textContent).toBe('Erneut versuchen'));
    fireEvent.click(retry);
    await waitFor(() => expect(api.getOffers).toHaveBeenCalledTimes(3));
    await waitFor(() =>
      expect(live().filter((said) => said === 'Die Angebote laden gerade nicht.')).toHaveLength(2),
    );
  });

  it('verschiebt den Fokus nach einem gescheiterten Versuch nicht, wenn die Liste später von selbst kommt', async () => {
    const api = fakeApi({ status: 'failed' }, { status: 'failed' }, { status: 'ok', offers: READ });
    const { setConnection } = renderOffers(api);
    const retry = await screen.findByRole('button', { name: 'Erneut versuchen' });
    fireEvent.click(retry);
    await waitFor(() => expect(api.getOffers).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(retry.textContent).toBe('Erneut versuchen'));
    setConnection('offline');
    setConnection('online');
    const list = await screen.findByRole('heading', { level: 2, name: 'Tagespreise · 4' });
    expect(document.activeElement).not.toBe(list);
  });

  it('lädt neu, wenn die Verbindung zurück ist', async () => {
    const OFF = readOf(READ.offers.filter((offer) => offer.id !== SCHNITZELTAG));
    const api = fakeApi({ status: 'ok', offers: READ }, OFF);
    const { setConnection } = renderOffers(api);
    await card('Schnitzeltag (erfunden)');
    setConnection('offline');
    setConnection('online');
    await waitFor(() => expect(api.getOffers).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('heading', { level: 2, name: 'Tagespreise · 3' })).toBeTruthy();
  });

  it('lässt die neueste Antwort gewinnen, auch wenn eine ältere später ankommt', async () => {
    const api = fakeApi();
    const first = deferred<GetOffersResult>();
    api.getOffers.mockReturnValueOnce(first.promise);
    api.getOffers.mockResolvedValueOnce(readOf([PIZZATAG_OFFER]));
    const { setConnection } = renderOffers(api);
    setConnection('offline');
    setConnection('online');
    expect(await screen.findByRole('heading', { level: 2, name: 'Tagespreise · 1' })).toBeTruthy();
    first.settle({ status: 'ok', offers: READ });
    await first.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByRole('heading', { level: 2, name: 'Tagespreise · 1' })).toBeTruthy();
  });

  it('sagt ohne Verbindung, dass die Angebote erst mit Verbindung kommen', async () => {
    renderOffers(fakeApi({ status: 'failed' }), { connection: 'offline' });
    expect(
      await screen.findByText(
        'Die Angebote laden ohne Verbindung nicht. Sie kommen, sobald wieder Verbindung da ist.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });

  it('sagt bei gestörtem Server nicht „ohne Verbindung“', async () => {
    renderOffers(fakeApi({ status: 'failed' }), { connection: 'degraded' });
    expect(
      await screen.findByText(
        'Die Angebote laden gerade nicht: Der Server ist gestört. Sie kommen, sobald er wieder antwortet.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/ohne Verbindung/)).toBeNull();
  });

  it('führt bei abgelaufener Sitzung zur Anmeldung', async () => {
    const { onSessionExpired } = renderOffers(fakeApi({ status: 'session_expired' }));
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });
});
