import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordLiveTexts } from '../../test/live-regions';
import {
  card,
  dish,
  fakeApi,
  fakeMenuApi,
  fillBasics,
  group,
  MENU,
  NEW_OFFER,
  openNew,
  PASTA,
  pick,
  PIZZA,
  PIZZATAG_OFFER,
  press,
  readOf,
  READ,
  renderOffers,
  search,
  sheetSaid,
  SIZE_28,
  SIZE_32,
  SMALL,
  text,
  type,
  asInput,
} from './owner-offers.test-support';
import { answer, QUESTION } from './unsaved-question.test-support';

// Neues Angebot anlegen (Prototyp inhaber-angebote, Zustände „Neues Angebot“, „Neu: ganze Kategorie“, „Neu: einzelne
// Gerichte“, „Angaben fehlen“): ganze Kategorie in einer Größe mit Ausnahmen oder einzelne Gerichte mit jeder oder
// bestimmten Größen. Die App wandelt nur die Eingaben (Euro → Cent, Tage → 0 = Sonntag), rechnet nichts und schickt
// genau, was der Inhaber gewählt hat. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const NEW_PIZZATAG = 'Pizzatag neu (erfunden)';

async function openNewWithMenu(): Promise<HTMLElement> {
  const sheet = await openNew();
  await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' });
  return sheet;
}

describe('OwnerOffers: Neues Angebot öffnen und schließen', () => {
  it('bietet „Neues Angebot“ im Kopf der Liste und „Bearbeiten“ je Karte mit eindeutigem Namen', async () => {
    renderOffers(fakeApi());
    const list = await screen.findByRole('region', { name: 'Tagespreise · 4' });
    expect(within(list).getByRole('button', { name: 'Neues Angebot' })).toBeTruthy();
    expect(
      within(await card('Pizzatag (erfunden)')).getByRole('button', {
        name: 'Bearbeiten: Pizzatag (erfunden)',
      }),
    ).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Bearbeiten: / })).toHaveLength(4);
  });

  it('bietet „Neues Angebot“ auch, wenn es noch keins gibt', async () => {
    renderOffers(fakeApi(readOf([])));
    const list = await screen.findByRole('region', { name: 'Noch keine Angebote' });
    expect(within(list).getByRole('button', { name: 'Neues Angebot' })).toBeTruthy();
  });

  it('öffnet ein Blatt als Dialog, macht den Rest inert und setzt den Fokus ins Namensfeld', async () => {
    const { onSheetChange } = renderOffers(fakeApi());
    const sheet = await openNew();
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    expect(document.querySelector('main')?.hasAttribute('inert')).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(within(sheet).getByLabelText('Name')));
    expect(onSheetChange).toHaveBeenLastCalledWith(true);
    expect(
      within(sheet).getByText(
        'Gilt ab der nächsten Bestellung. Angenommene Bestellungen behalten ihren Preis.',
      ),
    ).toBeTruthy();
  });

  it('hält ein Neuladen der App auf, solange das Blatt offen ist', async () => {
    const { holds } = renderOffers(fakeApi());
    await card('Pizzatag (erfunden)');
    expect(holds.isHeld()).toBe(false);
    const sheet = await openNew();
    expect(holds.isHeld()).toBe(true);
    press(sheet, 'Zurück');
    expect(holds.isHeld()).toBe(false);
  });

  it('nennt am Namensfeld die Grenze und dass keine Kundennamen hineingehören', async () => {
    renderOffers(fakeApi());
    const name = within(await openNew()).getByLabelText('Name');
    expect(name.getAttribute('maxlength')).toBe('40');
    const hint = document.getElementById(name.getAttribute('aria-describedby') ?? '');
    expect(text(hint)).toBe(
      'Höchstens 40 Zeichen. Der Name steht auf jedem Bon — keine Kundennamen.',
    );
  });

  it('schließt mit „Zurück“ und Escape und gibt den Fokus an „Neues Angebot“ zurück', async () => {
    const { onSheetChange } = renderOffers(fakeApi());
    let sheet = await openNew();
    press(sheet, 'Zurück');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Neues Angebot' })),
    );
    expect(onSheetChange).toHaveBeenLastCalledWith(false);
    sheet = await openNew();
    fireEvent.keyDown(within(sheet).getByLabelText('Name'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Neues Angebot' })),
    );
  });

  it('hält den Fokus im Blatt: Tab vom letzten Knopf führt zum ersten', async () => {
    renderOffers(fakeApi());
    const sheet = await openNewWithMenu();
    const save = within(sheet).getByRole('button', { name: 'Anlegen' });
    save.focus();
    fireEvent.keyDown(save, { key: 'Tab' });
    expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Zurück' }));
  });

  it('legt die Bestellarten auf alle drei und „Gleich an“ vor, Tage auf keinen', async () => {
    renderOffers(fakeApi());
    const sheet = await openNewWithMenu();
    for (const name of ['Lieferung', 'Abholung', 'Mitnehmen']) {
      expect(within(sheet).getByRole('button', { name }).getAttribute('aria-pressed')).toBe('true');
    }
    expect(within(sheet).getByRole('button', { name: 'Montag' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    expect(pick(sheet, 'Gleich an').getAttribute('aria-checked')).toBe('true');
  });
});

describe('OwnerOffers: Anlegen „ganze Kategorie“', () => {
  it('schickt Name, Preis in Cent, Wochentag, Bestellarten, Kategorie, Größe und Ausnahme genau so', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openNewWithMenu();
    type(sheet, 'Name', NEW_PIZZATAG);
    type(sheet, 'Preis je Gericht in €', '6,5');
    press(sheet, 'Montag');
    press(sheet, 'Sonntag');
    press(sheet, 'Mitnehmen');
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pizza');
    pick(within(sheet).getByRole('radiogroup', { name: 'Größe' }), '32 cm');
    press(sheet, 'Ausnehmen: Nr. 21 · Pizza Tonno');
    pick(sheet, 'Erst einmal aus');
    press(sheet, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create).toHaveBeenCalledWith({
      name: NEW_PIZZATAG,
      price_cents: 650,
      weekdays: [0, 1],
      order_types: ['delivery', 'pickup'],
      active: false,
      selection: {
        mode: 'category',
        category_id: PIZZA,
        size_id: SIZE_32,
        excluded_item_ids: [dish('21')],
      },
      idempotency_key: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
  });

  it('schickt bei einer Kategorie ohne Größen keine Größe und sagt, dass das Angebot für jedes Gericht gilt', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openNewWithMenu();
    fillBasics(sheet);
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
    expect(within(sheet).queryByRole('radiogroup', { name: 'Größe' })).toBeNull();
    expect(
      within(sheet).getByText(
        'Pasta hat keine Größen: Das Angebot gilt für jedes Gericht der Kategorie.',
      ),
    ).toBeTruthy();
    press(sheet, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create.mock.calls[0]?.[0].selection).toEqual({
      mode: 'category',
      category_id: PASTA,
      size_id: null,
      excluded_item_ids: [],
    });
  });

  it('nennt die Regeln der Kategorie: eine Größe, danach fest, neue Gerichte automatisch dabei', async () => {
    renderOffers(fakeApi());
    const sheet = await openNewWithMenu();
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pizza');
    expect(
      within(sheet).getByText(
        'Eine Größe je Angebot. Für eine zweite Größe ein zweites Angebot anlegen.',
      ),
    ).toBeTruthy();
    expect(
      within(sheet).getByText('Kategorie und Größe lassen sich nach dem Anlegen nicht ändern.'),
    ).toBeTruthy();
    expect(within(sheet).getByText('Neue Gerichte sind automatisch dabei')).toBeTruthy();
    expect(within(sheet).getByText('Nur beim Anlegen wählbar, danach fest.')).toBeTruthy();
  });

  it('zeigt die Gerichte der Kategorie zum Ausnehmen nach Nummer und die Ausnahmen oben mit „Wieder aufnehmen“', async () => {
    renderOffers(fakeApi());
    const sheet = await openNewWithMenu();
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pizza');
    const hits = within(sheet).getByRole('list', { name: 'Gerichte der Kategorie' });
    expect(
      within(hits)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual([
      'Ausnehmen: Nr. 10 · Pizza Rustica',
      'Ausnehmen: Nr. 21 · Pizza Tonno',
      'Ausnehmen: Nr. 23 · Pizza Funghi',
      'Ausnehmen: Nr. 26 · Pizza Quattro Formaggi',
    ]);
    press(sheet, 'Ausnehmen: Nr. 26 · Pizza Quattro Formaggi');
    await waitFor(() => expect(sheetSaid()).toBe('Nr. 26 ausgenommen.'));
    const excepted = within(sheet).getByRole('list', { name: 'Ausnahmen · 1' });
    expect(within(excepted).getByText('Nr. 26 · Pizza Quattro Formaggi')).toBeTruthy();
    expect(within(hits).getByText('ausgenommen')).toBeTruthy();
    press(sheet, 'Wieder aufnehmen: Nr. 26 · Pizza Quattro Formaggi');
    await waitFor(() => expect(sheetSaid()).toBe('Nr. 26 gehört wieder dazu.'));
    expect(within(sheet).queryByRole('list', { name: /^Ausnahmen/ })).toBeNull();
    expect(within(sheet).getByText('Keine: Jedes Gericht der Kategorie gehört dazu.')).toBeTruthy();
  });

  it('behält beim Wechsel der Kategorie Größe und Ausnahmen der vorigen und sagt es', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openNewWithMenu();
    fillBasics(sheet);
    pick(sheet, /^Ganze Kategorie/);
    const categories = within(sheet).getByRole('radiogroup', { name: 'Kategorie' });
    pick(categories, 'Pizza');
    pick(within(sheet).getByRole('radiogroup', { name: 'Größe' }), '28 cm');
    press(sheet, 'Ausnehmen: Nr. 21 · Pizza Tonno');
    pick(categories, 'Schnitzel');
    expect(within(sheet).queryByRole('list', { name: /^Ausnahmen/ })).toBeNull();
    pick(categories, 'Pizza');
    await waitFor(() => expect(sheetSaid()).toBe('1 Ausnahme von vorhin ist noch da.'));
    expect(
      within(within(sheet).getByRole('radiogroup', { name: 'Größe' }))
        .getByRole('radio', { name: '28 cm' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    press(sheet, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create.mock.calls[0]?.[0].selection).toEqual({
      mode: 'category',
      category_id: PIZZA,
      size_id: SIZE_28,
      excluded_item_ids: [dish('21')],
    });
  });

  it('sucht die Ausnahmen nur in der Kategorie, nach Nummer oder Name, und sagt die Trefferzahl nach einer Pause', async () => {
    renderOffers(fakeApi());
    const sheet = await openNewWithMenu();
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pizza');
    const live = recordLiveTexts();
    search(sheet, 'tonno');
    const hits = within(sheet).getByRole('list', { name: 'Gerichte der Kategorie' });
    expect(within(hits).getAllByRole('button')).toHaveLength(1);
    await waitFor(() => expect(sheetSaid()).toBe('1 Treffer'));
    expect(live().some((said) => said.includes('tonno'))).toBe(false);
    search(sheet, '125');
    await waitFor(() => expect(sheetSaid()).toBe('Kein Treffer'));
    expect(within(sheet).getByText('Nichts gefunden.')).toBeTruthy();
    search(sheet, '23');
    const again = within(sheet).getByRole('list', { name: 'Gerichte der Kategorie' });
    expect(
      within(again)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Ausnehmen: Nr. 23 · Pizza Funghi']);
  });
});

describe('OwnerOffers: Anlegen „einzelne Gerichte“', () => {
  it('schickt die gewählten Gerichte mit „jede Größe“ oder bestimmten Größen als einzelne Einträge', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openNewWithMenu();
    fillBasics(sheet, 'Nudeltag neu (erfunden)');
    pick(sheet, /^Einzelne Gerichte/);
    search(sheet, 'Spaghetti');
    press(sheet, 'Hinzufügen: Nr. 125 · Spaghetti Napoli');
    search(sheet, '61');
    press(sheet, 'Hinzufügen: Nr. 61 · Schnitzel Wiener Art');
    const sizes = group(sheet, 'Größen für Nr. 61 · Schnitzel Wiener Art');
    press(sizes, 'klein');
    press(sizes, 'groß');
    press(sheet, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create.mock.calls[0]?.[0]).toMatchObject({
      name: 'Nudeltag neu (erfunden)',
      price_cents: 600,
      weekdays: [1],
      order_types: ['delivery', 'pickup', 'takeaway'],
      active: true,
      selection: {
        mode: 'items',
        items: [
          { item_id: dish('125'), size_id: null },
          { item_id: dish('61'), size_id: SMALL },
          { item_id: dish('61'), size_id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000002' },
        ],
      },
    });
  });

  it('bietet je Gericht nur die Größen an, für die es einen Preis hat, und keine bei Gerichten ohne Größen', async () => {
    renderOffers(fakeApi());
    const sheet = await openNewWithMenu();
    pick(sheet, /^Einzelne Gerichte/);
    search(sheet, 'Kinderschnitzel');
    press(sheet, 'Hinzufügen: Kinderschnitzel');
    search(sheet, '26');
    press(sheet, 'Hinzufügen: Nr. 26 · Pizza Quattro Formaggi');
    search(sheet, '127');
    press(sheet, 'Hinzufügen: Nr. 127 · Tagliatelle Panna');
    const names = (scope: HTMLElement) =>
      within(scope)
        .getAllByRole('button')
        .map((b) => b.textContent);
    expect(names(group(sheet, 'Größen für Kinderschnitzel'))).toEqual(['Jede Größe', 'klein']);
    expect(names(group(sheet, 'Größen für Nr. 26 · Pizza Quattro Formaggi'))).toEqual([
      'Jede Größe',
      '32 cm',
    ]);
    expect(within(sheet).queryByRole('group', { name: /Größen für Nr. 127/ })).toBeNull();
  });

  it('hält die gewählten Gerichte oben sichtbar, auch wenn die Suche sie nicht trifft', async () => {
    renderOffers(fakeApi());
    const sheet = await openNewWithMenu();
    pick(sheet, /^Einzelne Gerichte/);
    search(sheet, '125');
    press(sheet, 'Hinzufügen: Nr. 125 · Spaghetti Napoli');
    await waitFor(() => expect(sheetSaid()).toBe('Nr. 125 hinzugefügt, jede Größe.'));
    search(sheet, 'Pizza');
    const chosen = within(sheet).getByRole('list', { name: 'Gewählte Gerichte · 1' });
    expect(within(chosen).getByText('Nr. 125 · Spaghetti Napoli')).toBeTruthy();
    press(chosen, 'Entfernen: Nr. 125 · Spaghetti Napoli');
    await waitFor(() => expect(sheetSaid()).toBe('Nr. 125 entfernt.'));
    expect(within(sheet).getByText('Noch keins gewählt.')).toBeTruthy();
  });

  it('sagt die Trefferzahl nicht mehr an, wenn seit dem Tippen schon etwas anderes angesagt wurde', async () => {
    renderOffers(fakeApi());
    const sheet = await openNewWithMenu();
    pick(sheet, /^Einzelne Gerichte/);
    vi.useFakeTimers();
    try {
      search(sheet, '125');
      press(sheet, 'Hinzufügen: Nr. 125 · Spaghetti Napoli');
      // Die Pause der Suche läuft ab, nachdem das Hinzufügen schon angesagt ist.
      act(() => {
        vi.runOnlyPendingTimers();
      });
      expect(sheetSaid()).toBe('Nr. 125 hinzugefügt, jede Größe.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('nennt ein schon gewähltes Gericht in den Treffern ohne zweiten Knopf', async () => {
    renderOffers(fakeApi());
    const sheet = await openNewWithMenu();
    pick(sheet, /^Einzelne Gerichte/);
    search(sheet, '125');
    press(sheet, 'Hinzufügen: Nr. 125 · Spaghetti Napoli');
    const hits = within(sheet).getByRole('list', { name: 'Treffer' });
    expect(within(hits).queryByRole('button')).toBeNull();
    expect(within(hits).getByText(/schon gewählt/)).toBeTruthy();
  });

  it('grenzt die Suche mit den Kategorie-Chips ein und zeigt ohne Suchbegriff die ganze Kategorie', async () => {
    renderOffers(fakeApi());
    const sheet = await openNewWithMenu();
    pick(sheet, /^Einzelne Gerichte/);
    expect(within(sheet).queryByRole('list', { name: 'Treffer' })).toBeNull();
    pick(group(sheet, 'Nur in Kategorie'), 'Schnitzel');
    const hits = within(sheet).getByRole('list', { name: 'Treffer' });
    expect(
      within(hits)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Hinzufügen: Nr. 61 · Schnitzel Wiener Art', 'Hinzufügen: Kinderschnitzel']);
    search(sheet, 'pizza');
    expect(within(sheet).getByText('Nichts gefunden.')).toBeTruthy();
  });

  it('leert mit Escape im Suchfeld zuerst die Suche und fragt erst beim nächsten nach der Eingabe', async () => {
    renderOffers(fakeApi());
    const sheet = await openNewWithMenu();
    pick(sheet, /^Einzelne Gerichte/);
    const box = search(sheet, 'Pizza');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBe(sheet);
    expect(asInput(box).value).toBe('');
    await waitFor(() => expect(sheetSaid()).toBe('Suche geleert.'));
    expect(screen.queryByRole('dialog', { name: QUESTION })).toBeNull();
    fireEvent.keyDown(box, { key: 'Escape' });
    answer('Verwerfen');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('OwnerOffers: Umschalten der Art', () => {
  it('behält die Auswahl der anderen Art, sagt es und schickt nur die gewählte', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openNewWithMenu();
    fillBasics(sheet);
    pick(sheet, /^Einzelne Gerichte/);
    search(sheet, '125');
    press(sheet, 'Hinzufügen: Nr. 125 · Spaghetti Napoli');
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
    pick(sheet, /^Einzelne Gerichte/);
    await waitFor(() => expect(sheetSaid()).toBe('Die Auswahl von vorhin ist noch da.'));
    expect(within(sheet).getByRole('list', { name: 'Gewählte Gerichte · 1' })).toBeTruthy();
    pick(sheet, /^Ganze Kategorie/);
    expect(
      within(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }))
        .getByRole('radio', { name: 'Pasta' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    press(sheet, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create.mock.calls[0]?.[0].selection).toEqual({
      mode: 'category',
      category_id: PASTA,
      size_id: null,
      excluded_item_ids: [],
    });
  });
});

describe('OwnerOffers: Einfachwahl mit der Tastatur', () => {
  it('hat je Gruppe einen Tab-Halt und wählt mit Pfeil, Pos1 und Ende', async () => {
    renderOffers(fakeApi());
    const sheet = await openNewWithMenu();
    pick(sheet, /^Ganze Kategorie/);
    const categories = within(sheet).getByRole('radiogroup', { name: 'Kategorie' });
    const radios = within(categories).getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
    const [pizza, pasta, schnitzel] = radios;
    if (pizza === undefined || pasta === undefined || schnitzel === undefined) throw new Error();
    pizza.focus();
    fireEvent.keyDown(pizza, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(pasta);
    expect(pasta.getAttribute('aria-checked')).toBe('true');
    expect(
      within(categories)
        .getAllByRole('radio')
        .map((r) => r.getAttribute('tabindex')),
    ).toEqual(['-1', '0', '-1']);
    fireEvent.keyDown(pasta, { key: 'End' });
    expect(document.activeElement).toBe(schnitzel);
    expect(schnitzel.getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(schnitzel, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(pizza);
    fireEvent.keyDown(pizza, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(schnitzel);
    fireEvent.keyDown(schnitzel, { key: 'Home' });
    expect(document.activeElement).toBe(pizza);
    expect(pizza.getAttribute('aria-checked')).toBe('true');
  });

  it('wählt die Art der Auswahl ebenso mit den Pfeiltasten', async () => {
    renderOffers(fakeApi());
    const sheet = await openNewWithMenu();
    const mode = within(sheet).getByRole('radiogroup', { name: 'Was gehört dazu' });
    const [whole, single] = within(mode).getAllByRole('radio');
    if (whole === undefined || single === undefined) throw new Error();
    expect(whole.getAttribute('tabindex')).toBe('0');
    expect(whole.getAttribute('aria-checked')).toBe('false');
    whole.focus();
    fireEvent.keyDown(whole, { key: 'ArrowDown' });
    expect(single.getAttribute('aria-checked')).toBe('true');
    expect(within(sheet).getByRole('searchbox', { name: 'Gericht hinzufügen' })).toBeTruthy();
  });
});

describe('OwnerOffers: Pflichtangaben', () => {
  async function saveEmpty(): Promise<{ sheet: HTMLElement; api: ReturnType<typeof fakeApi> }> {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openNewWithMenu();
    press(sheet, 'Mitnehmen');
    press(sheet, 'Abholung');
    press(sheet, 'Lieferung');
    press(sheet, 'Anlegen');
    return { sheet, api };
  }

  it('sendet nichts, setzt den Fokus aufs erste fehlerhafte Feld und sagt die Zahl an', async () => {
    const { sheet, api } = await saveEmpty();
    const name = within(sheet).getByLabelText('Name');
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect(api.create).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(sheetSaid()).toBe(
        '5 Angaben fehlen. Bitte einen Namen eingeben, zum Beispiel Pizzatag.',
      ),
    );
  });

  it('zeigt Name und Preis am Feld mit aria-invalid und verbundenem Fehlertext', async () => {
    const { sheet } = await saveEmpty();
    for (const [label, message] of [
      ['Name', 'Bitte einen Namen eingeben, zum Beispiel Pizzatag.'],
      ['Preis je Gericht in €', 'Bitte einen Preis eingeben, zum Beispiel 6,50.'],
    ] as const) {
      const field = within(sheet).getByLabelText(label);
      expect(field.getAttribute('aria-invalid')).toBe('true');
      const described = (field.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => text(document.getElementById(id)));
      expect(described).toContain(message);
    }
  });

  it('nennt den Fehler einer Gruppe in ihrem Namen', async () => {
    const { sheet } = await saveEmpty();
    expect(group(sheet, 'Gilt an Bitte mindestens einen Tag oder „Feiertag“ wählen.')).toBeTruthy();
    expect(group(sheet, 'Bestellarten Bitte mindestens eine Bestellart wählen.')).toBeTruthy();
    expect(
      within(sheet).getByRole('radiogroup', {
        name: 'Was gehört dazu Bitte wählen: ganze Kategorie oder einzelne Gerichte.',
      }),
    ).toBeTruthy();
  });

  it('nimmt einen Fehler weg, sobald das Feld bzw. die Gruppe korrigiert ist', async () => {
    const { sheet } = await saveEmpty();
    const name = type(sheet, 'Name', 'Pizzatag (erfunden)');
    expect(name.getAttribute('aria-invalid')).toBeNull();
    press(sheet, 'Dienstag');
    expect(group(sheet, 'Gilt an')).toBeTruthy();
    press(sheet, 'Lieferung');
    expect(group(sheet, 'Bestellarten')).toBeTruthy();
    expect(within(sheet).getByLabelText('Preis je Gericht in €').getAttribute('aria-invalid')).toBe(
      'true',
    );
  });

  it.each([
    [
      'Preis',
      (s: HTMLElement) => type(s, 'Preis je Gericht in €', 'sechs'),
      'Preis je Gericht in €',
      'Der Preis lässt sich nicht lesen. Bitte nur Ziffern und ein Komma eingeben, zum Beispiel 6,50.',
    ],
    [
      'Preis 0',
      (s: HTMLElement) => type(s, 'Preis je Gericht in €', '0,00'),
      'Preis je Gericht in €',
      'Der Preis muss über 0 € liegen.',
    ],
  ])('lehnt einen unbrauchbaren %s am Feld ab', async (_case, spoil, label, message) => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openNewWithMenu();
    fillBasics(sheet);
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
    spoil(sheet);
    press(sheet, 'Anlegen');
    await waitFor(() => expect(document.activeElement).toBe(within(sheet).getByLabelText(label)));
    expect(api.create).not.toHaveBeenCalled();
    await waitFor(() => expect(sheetSaid()).toBe(`Eine Angabe passt nicht. ${message}`));
  });

  it('verlangt Tage, sonst Fokus auf „Jeden Tag“', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openNewWithMenu();
    fillBasics(sheet);
    press(sheet, 'Montag');
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
    press(sheet, 'Anlegen');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(sheet).getByRole('button', { name: 'Jeden Tag, schaltet alle sieben Tage' }),
      ),
    );
    expect(api.create).not.toHaveBeenCalled();
  });

  it('verlangt eine Bestellart, sonst Fokus auf „Lieferung“', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openNewWithMenu();
    fillBasics(sheet);
    for (const name of ['Lieferung', 'Abholung', 'Mitnehmen']) press(sheet, name);
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
    press(sheet, 'Anlegen');
    await waitFor(() =>
      expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Lieferung' })),
    );
    expect(api.create).not.toHaveBeenCalled();
  });

  it('verlangt die Art der Auswahl, sonst Fokus auf die erste Art', async () => {
    renderOffers(fakeApi());
    const sheet = await openNewWithMenu();
    fillBasics(sheet);
    press(sheet, 'Anlegen');
    await waitFor(() =>
      expect(document.activeElement).toBe(within(sheet).getByRole('radio', { name: /^Ganze/ })),
    );
  });

  it('verlangt eine Kategorie und bei Größen eine Größe, am Feld der Gruppe', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openNewWithMenu();
    fillBasics(sheet);
    pick(sheet, /^Ganze Kategorie/);
    press(sheet, 'Anlegen');
    const categories = within(sheet).getByRole('radiogroup', {
      name: 'Kategorie Bitte eine Kategorie wählen.',
    });
    await waitFor(() =>
      expect(document.activeElement).toBe(within(categories).getByRole('radio', { name: 'Pizza' })),
    );
    pick(categories, 'Pizza');
    expect(within(sheet).getByRole('radiogroup', { name: 'Kategorie' })).toBeTruthy();
    press(sheet, 'Anlegen');
    const sizes = within(sheet).getByRole('radiogroup', {
      name: 'Größe Bitte eine Größe wählen.',
    });
    await waitFor(() =>
      expect(document.activeElement).toBe(within(sizes).getByRole('radio', { name: '28 cm' })),
    );
    expect(api.create).not.toHaveBeenCalled();
  });

  it('verlangt mindestens ein Gericht, mit Fokus ins Suchfeld', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openNewWithMenu();
    fillBasics(sheet);
    pick(sheet, /^Einzelne Gerichte/);
    press(sheet, 'Anlegen');
    const box = within(sheet).getByRole('searchbox', { name: 'Gericht hinzufügen' });
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(within(sheet).getByText('Bitte mindestens ein Gericht wählen.')).toBeTruthy();
    expect(api.create).not.toHaveBeenCalled();
  });

  it('verlangt je Gericht „Jede Größe“ oder eine Größe, am Gericht', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openNewWithMenu();
    fillBasics(sheet);
    pick(sheet, /^Einzelne Gerichte/);
    search(sheet, '61');
    press(sheet, 'Hinzufügen: Nr. 61 · Schnitzel Wiener Art');
    const sizes = group(sheet, 'Größen für Nr. 61 · Schnitzel Wiener Art');
    press(sizes, 'klein');
    press(sizes, 'klein');
    press(sheet, 'Anlegen');
    const named = group(
      sheet,
      'Größen für Nr. 61 · Schnitzel Wiener Art Für Nr. 61 · Schnitzel Wiener Art eine Größe wählen oder „Jede Größe“.',
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(named).getByRole('button', { name: 'Jede Größe' }),
      ),
    );
    expect(api.create).not.toHaveBeenCalled();
  });
});

describe('OwnerOffers: nach dem Anlegen', () => {
  it('schließt das Blatt, lädt die Liste, meldet es und setzt den Fokus auf „Bearbeiten“ des neuen Angebots', async () => {
    const created = { ...PIZZATAG_OFFER, id: NEW_OFFER, name: NEW_PIZZATAG };
    const api = fakeApi({ status: 'ok', offers: READ }, readOf([...READ.offers, created]));
    renderOffers(api);
    const sheet = await openNewWithMenu();
    fillBasics(sheet, NEW_PIZZATAG);
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
    press(sheet, 'Anlegen');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: `Bearbeiten: ${NEW_PIZZATAG}` }),
      ),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.getOffers).toHaveBeenCalledTimes(2);
    expect(text(document.querySelector('.toast'))).toBe(
      `${NEW_PIZZATAG} angelegt. Gilt ab der nächsten Bestellung. Angenommene Bestellungen behalten ihren Preis.`,
    );
  });

  it('lädt die Karte für die Auswahl über die Lesewege der Speisekarte', async () => {
    const menuApi = fakeMenuApi();
    renderOffers(fakeApi(), { menuApi });
    await openNewWithMenu();
    expect(menuApi.getMenu).toHaveBeenCalled();
    expect(menuApi.getMaintenance).toHaveBeenCalled();
  });

  it('sagt, wenn die Karte nicht lädt, und bietet erneut laden an', async () => {
    const menuApi = fakeMenuApi({ status: 'network' });
    renderOffers(fakeApi(), { menuApi });
    const sheet = await openNew();
    expect(await within(sheet).findByText(/Die Karte lädt gerade nicht/)).toBeTruthy();
    menuApi.getMenu.mockResolvedValue({ status: 'ok', menu: MENU });
    press(sheet, 'Karte erneut laden');
    expect(await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' })).toBeTruthy();
  });

  it('zeigt im Blatt keine vorausberechnete Warnung „Wirkt nicht“', async () => {
    renderOffers(fakeApi());
    const sheet = await openNewWithMenu();
    type(sheet, 'Preis je Gericht in €', '99,00');
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pizza');
    expect(within(sheet).queryByText(/Wirkt für/)).toBeNull();
  });
});
