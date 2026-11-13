import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SearchMenuResult } from '../api/new-order';
import { historySettled } from '../../test/history-settle';
import {
  HIT_FUNGHI,
  focused,
  listenToStatus,
  moreOf,
  opened,
  renderPage,
} from './amend-page.test-support';

// Suche und Karte der Ansicht „Bestellung ändern“: Treffer, Aufnehmen aus Suche und Karte, ein Artikel
// „momentan aus“, die Kategorie, die Ansage zur Suche (einmal je Stand, nie mit dem Begriff) und dass ein
// Tipp in die Treffer das Suchfeld nicht verlässt. Erfundene Testdaten.

let listening: ReturnType<typeof listenToStatus> | null = null;

function listen(): ReturnType<typeof listenToStatus> {
  listening = listenToStatus();
  return listening;
}

afterEach(async () => {
  listening?.stop();
  listening = null;
  cleanup();
  await historySettled();
  window.history.replaceState(null, '', '/');
});

function searchField(page: HTMLElement): HTMLInputElement {
  const field = within(page).getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ });
  if (!(field instanceof HTMLInputElement)) throw new Error('Suchfeld fehlt');
  return field;
}

function type(page: HTMLElement, text: string): void {
  const field = searchField(page);
  field.focus();
  fireEvent.change(field, { target: { value: text } });
}

async function hits(page: HTMLElement): Promise<HTMLElement> {
  return within(page).findByRole('list', { name: 'Treffer' });
}

describe('searching', () => {
  it('shows the hits instead of the categories and says their number once, never the term', async () => {
    renderPage();
    const page = await opened();
    const status = listen();

    type(page, '23');

    const list = await hits(page);
    expect(within(list).getByText('Pizza Funghi')).toBeTruthy();
    expect(within(page).getByText('1 Treffer für „23“')).toBeTruthy();
    expect(within(page).queryByRole('group', { name: 'Kategorie' })).toBeNull();
    await waitFor(() => expect(status.heard()).toContain('1 Treffer'));
    // Ein weiteres Zeichnen sagt nichts noch einmal.
    fireEvent.click(moreOf(page));
    await waitFor(() => expect(status.heard()).toContain('23 Pizza Funghi, groß: 3'));
    expect(status.heard().filter((text) => text === '1 Treffer')).toHaveLength(1);
    expect(status.heard().filter((text) => text === '23')).toEqual([]);
  });

  it('says no hit, and the same term again after another one', async () => {
    renderPage();
    const page = await opened();
    const status = listen();

    type(page, '99');
    await within(page).findByText(/Kein Artikel zu „99“/);
    type(page, '23');
    await hits(page);
    type(page, '99');
    await within(page).findByText(/Kein Artikel zu „99“/);

    await waitFor(() =>
      expect(status.heard().filter((text) => /Treffer$/.test(text))).toEqual([
        'Kein Treffer',
        '1 Treffer',
        'Kein Treffer',
      ]),
    );
  });

  it('adding a hit says it, keeps the hits and returns to the field with the term selected', async () => {
    renderPage();
    const page = await opened();
    type(page, '23');
    const list = await hits(page);
    const status = listen();

    fireEvent.click(within(list).getByRole('button', { name: /^23 Pizza Funghi.*aufnehmen$/ }));

    expect(status.heard()).toEqual(['23 Pizza Funghi, groß aufgenommen.']);
    const field = searchField(page);
    expect(focused()).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 2]);
    expect(within(page).getByRole('list', { name: 'Treffer' })).toBeTruthy();
  });

  it('a hit not on the loaded menu stands there without sizes', async () => {
    const unknown = {
      ...HIT_FUNGHI,
      item_id: '0a7a0a7a-0a7a-4a7a-8a7a-000000009777',
      item_number: '77',
      name: 'Pizza Neuheit',
    };
    renderPage({ search: (): SearchMenuResult => ({ status: 'ok', suggestions: [unknown] }) });
    const page = await opened();

    type(page, '77');

    const list = await hits(page);
    expect(within(list).getByText('nicht auf der geladenen Karte')).toBeTruthy();
    expect(within(list).queryByRole('button')).toBeNull();
  });

  it('a hit „momentan aus“ adds nothing, names an alternative and the hint goes with the next key', async () => {
    renderPage();
    const page = await opened();
    type(page, '24');
    const list = await hits(page);
    const status = listen();

    fireEvent.click(
      within(list).getByRole('button', { name: /^24 Pizza Tagesangebot.*momentan aus$/ }),
    );

    expect(status.heard()).toEqual([
      '24 Pizza Tagesangebot ist momentan aus. Eine Alternative anbieten.',
    ]);
    expect(
      within(list).getByText('Pizza Tagesangebot ist momentan aus. Eine Alternative anbieten.'),
    ).toBeTruthy();
    expect(within(page).getAllByRole('group', { name: /^Menge/ })).toHaveLength(1);

    type(page, '2');

    expect(
      within(page).queryByText('Pizza Tagesangebot ist momentan aus. Eine Alternative anbieten.'),
    ).toBeNull();
  });

  it('Enter with no selectable hit says so', async () => {
    renderPage();
    const page = await opened();
    type(page, '24');
    await hits(page);
    const status = listen();

    fireEvent.keyDown(searchField(page), { key: 'Enter' });

    expect(status.heard()).toEqual(['Kein wählbarer Treffer.']);
  });

  it('„Suche leeren“ empties the field, keeps the focus there, says so and shows the categories', async () => {
    renderPage();
    const page = await opened();
    type(page, '23');
    await hits(page);
    const status = listen();

    fireEvent.click(within(page).getByRole('button', { name: 'Suche leeren' }));

    expect(searchField(page).value).toBe('');
    expect(focused()).toBe(searchField(page));
    expect(status.heard()).toEqual(['Suche geleert']);
    expect(within(page).getByRole('group', { name: 'Kategorie' })).toBeTruthy();
  });

  it('a failed search is said; „Erneut suchen“ asks again, returns to the field and says it again', async () => {
    const page = renderPage({ search: (): SearchMenuResult => ({ status: 'network' }) });
    const view = await opened();
    const status = listen();
    type(view, '23');
    const retry = await within(view).findByRole('button', { name: 'Erneut suchen' });
    await waitFor(() =>
      expect(status.heard().filter((text) => text.endsWith('Die Suche ging nicht.'))).toHaveLength(
        1,
      ),
    );

    fireEvent.click(retry);

    expect(focused()).toBe(searchField(view));
    await waitFor(() =>
      expect(status.heard().filter((text) => text.endsWith('Die Suche ging nicht.'))).toHaveLength(
        2,
      ),
    );
    expect(page.searches).toEqual(['23', '23']);
  });

  it('without a connection a term finds nothing and says nothing; back online it is said anew', async () => {
    const page = renderPage();
    const view = await opened();
    type(view, '23');
    await hits(view);
    const status = listen();

    page.rerender({ connection: 'offline' });

    expect(
      within(view).getByText(
        'Artikelsuche ohne Verbindung nicht verfügbar. Suche leeren und über die Kategorien wählen.',
      ),
    ).toBeTruthy();
    expect(within(view).queryByRole('list', { name: 'Treffer' })).toBeNull();

    page.rerender({ connection: 'online' });

    await hits(view);
    await waitFor(() => expect(status.heard()).toEqual(['1 Treffer']));
  });
});

describe('a tap into the hits while typing', () => {
  it('keeps the focus in the field on a button, not elsewhere', async () => {
    renderPage();
    const page = await opened();
    type(page, '23');
    const list = await hits(page);
    const size = within(list).getByRole('button', { name: /^23 Pizza Funghi.*aufnehmen$/ });

    expect(fireEvent.mouseDown(size)).toBe(false);
    expect(fireEvent.mouseDown(within(page).getByText('1 Treffer für „23“'))).toBe(true);
    size.focus();
    expect(fireEvent.mouseDown(size)).toBe(true);
  });
});

describe('the menu', () => {
  it('choosing a category shows its items; adding from it says so', async () => {
    renderPage();
    const page = await opened();
    const chips = within(page).getByRole('group', { name: 'Kategorie' });

    fireEvent.click(within(chips).getByRole('button', { name: 'Dessert' }));

    expect(
      within(chips).getByRole('button', { name: 'Dessert' }).getAttribute('aria-pressed'),
    ).toBe('true');
    const list = within(page).getByRole('list', { name: 'Dessert' });
    const status = listen();
    fireEvent.click(within(list).getByRole('button', { name: /^41 Tiramisu.*aufnehmen$/ }));
    expect(status.heard()).toEqual(['41 Tiramisu aufgenommen.']);
    expect(within(page).getAllByRole('group', { name: /^Menge/ })).toHaveLength(2);
    expect(focused()).not.toBe(searchField(page));
  });

  it('an item „momentan aus“ names an alternative until another category is chosen', async () => {
    renderPage();
    const page = await opened();
    const status = listen();

    fireEvent.click(
      within(page).getByRole('button', { name: /^24 Pizza Tagesangebot.*momentan aus$/ }),
    );

    expect(status.heard()).toEqual([
      '24 Pizza Tagesangebot ist momentan aus. Eine Alternative anbieten.',
    ]);
    const hint = 'Pizza Tagesangebot ist momentan aus. Eine Alternative anbieten.';
    expect(within(page).getByText(hint)).toBeTruthy();
    const chips = within(page).getByRole('group', { name: 'Kategorie' });
    fireEvent.click(within(chips).getByRole('button', { name: 'Dessert' }));
    fireEvent.click(within(chips).getByRole('button', { name: 'Pizza' }));
    expect(within(page).queryByText(hint)).toBeNull();
  });

  it('a dish with a mandatory choice opens its sheet and says what to choose', async () => {
    renderPage();
    const page = await opened();
    const status = listen();

    fireEvent.click(within(page).getByRole('button', { name: /^9 Pasta della Casa.*aufnehmen$/ }));

    const sheet = await screen.findByRole('dialog', { name: '9 Pasta della Casa' });
    expect(within(sheet).getByRole('radiogroup', { name: 'Nudelsorte' })).toBeTruthy();
    expect(status.heard()[0]).toMatch(/^9 Pasta della Casa aufgenommen\./);
  });

  it('the chosen category stays while the address step is open in between', async () => {
    renderPage();
    const page = await opened();
    fireEvent.click(
      within(within(page).getByRole('group', { name: 'Kategorie' })).getByRole('button', {
        name: 'Dessert',
      }),
    );
    type(page, '');

    fireEvent.click(within(page).getByRole('tab', { name: /Adresse/ }));
    await within(page).findByRole('heading', { name: 'Adresse ändern' });
    fireEvent.click(within(page).getByRole('tab', { name: /Artikel/ }));

    expect(within(page).getByRole('list', { name: 'Dessert' })).toBeTruthy();
  });

  it('the term stays while the address step is open in between', async () => {
    renderPage();
    const page = await opened();
    type(page, '23');
    await hits(page);

    fireEvent.click(within(page).getByRole('tab', { name: /Adresse/ }));
    await within(page).findByRole('heading', { name: 'Adresse ändern' });
    fireEvent.click(within(page).getByRole('tab', { name: /Artikel/ }));

    expect(searchField(page).value).toBe('23');
    expect(await hits(page)).toBeTruthy();
  });
});
