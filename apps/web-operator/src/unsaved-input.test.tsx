import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ALPHA, contractPath } from '../test/contract-app';
import { deferred } from '../test/operator-server-double';
import {
  answer,
  CONTRACT_FORM,
  CUSTOMER_PAGE,
  fieldOf,
  FORMS,
  openForm,
  press,
  pressBack,
  question,
  serverForForms,
  shownPath,
  type,
  WAYS,
  type FormCase,
} from '../test/unsaved-app';

// Getipptes geht in der Betreiber-App nicht ohne Frage verloren: Ist in einem Formular etwas geändert, fragt jeder Weg
// hinaus erst nach. „Weiter bearbeiten“ lässt alles stehen, auch Adresse und Fokus. Ohne Änderung fragt nichts.

const CASES = FORMS.flatMap((form) => WAYS.map((way) => ({ form, way })));
const LABELED = CASES.map(({ form, way }) => [form.name, way.name, form, way] as const);
const BY_FORM = FORMS.map((form) => [form.name, form] as const);

const contractForm = FORMS[0] as FormCase; // Die Liste steht fest und beginnt mit dem Vertrag.

// `true`: Der Browser fragt vor dem Neuladen oder Schließen.
const browserAsks = (): boolean =>
  !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

describe.each(LABELED)('%s, %s', (_form, _way, form, way) => {
  it('fragt bei geänderter Eingabe; „Weiter bearbeiten“ lässt alles stehen, auch den Fokus', async () => {
    serverForForms();
    await openForm(form);
    type(form, form.typed);
    const field = fieldOf(form);

    const focused = await way.take(form);
    expect(question()).not.toBeNull();
    expect(shownPath()).toBe(form.path);
    expect(field.isConnected).toBe(true);

    answer('Weiter bearbeiten');
    expect(question()).toBeNull();
    expect(shownPath()).toBe(form.path);
    expect(fieldOf(form)).toBe(field);
    expect(field.value).toBe(form.typed);
    expect(document.activeElement).toBe(focused);
  });

  it('führt nach „Verwerfen“ dorthin, wohin es gehen sollte', async () => {
    serverForForms();
    await openForm(form);
    type(form, form.typed);
    await way.take(form);
    answer('Verwerfen');

    await way.arrived(form);
    expect(question()).toBeNull();
    expect(screen.queryByDisplayValue(form.typed)).toBeNull();
  });

  it('fragt ohne Änderung nicht, auch nicht nach dem Zurücktippen', async () => {
    serverForForms();
    await openForm(form);
    const before = fieldOf(form).value;
    type(form, form.typed);
    type(form, before);

    await way.take(form);
    expect(question()).toBeNull();
    await way.arrived(form);
  });
});

describe.each(BY_FORM)('%s: neu laden oder Fenster schließen', (_name, form) => {
  it('der Browser fragt nur, solange etwas geändert ist', async () => {
    serverForForms();
    await openForm(form);
    const before = fieldOf(form).value;
    expect(browserAsks()).toBe(false);
    type(form, form.typed);
    expect(browserAsks()).toBe(true);
    type(form, before);
    expect(browserAsks()).toBe(false);
  });

  it('nach „Verwerfen“ fragt der Browser nicht mehr', async () => {
    serverForForms();
    await openForm(form);
    type(form, form.typed);
    press(
      within(screen.getByRole('navigation', { name: 'Bereiche' })).getByRole('link', {
        name: form.menu,
      }),
    );
    answer('Verwerfen');
    expect(browserAsks()).toBe(false);
  });
});

describe('Vertrag: was als Änderung zählt', () => {
  it.each([
    [
      'ein Status',
      () => fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'paused' } }),
    ],
    ['ein Kästchen', () => fireEvent.click(screen.getByRole('checkbox', { name: /^Website/ }))],
  ])('%s', async (_name, change) => {
    serverForForms();
    await openForm(contractForm);
    change();
    press(screen.getByRole('link', { name: 'Zum Kunden' }));
    expect(question()).not.toBeNull();
  });

  it('ein Preis, dessen Modul wieder abgehakt ist', async () => {
    serverForForms();
    await openForm(contractForm);
    const website = screen.getByRole('checkbox', { name: /^Website/ });
    fireEvent.click(website);
    type({ field: 'Website, Preis im Monat, in Euro' }, '7,77');
    fireEvent.click(website);
    press(screen.getByRole('link', { name: 'Zum Kunden' }));
    expect(question()).not.toBeNull();
  });
});

describe('„Abbrechen“ der Code-Abfrage', () => {
  const code = FORMS.find((form) => form.name === 'Einmal-Code') ?? contractForm;

  it('fragt bei geänderter Eingabe und schließt nach „Verwerfen“', async () => {
    serverForForms();
    await openForm(code);
    type(code, code.typed);
    const cancel = screen.getByRole('button', { name: 'Abbrechen' });
    press(cancel);
    expect(question()).not.toBeNull();
    answer('Weiter bearbeiten');
    expect(fieldOf(code).value).toBe(code.typed);
    expect(document.activeElement).toBe(cancel);

    press(cancel);
    answer('Verwerfen');
    expect(screen.queryByRole('form', { name: 'Code bestätigen' })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'In den Betrieb gehen' }),
    );
  });

  it('schließt ohne Eingabe sofort', async () => {
    serverForForms();
    await openForm(code);
    press(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(question()).toBeNull();
    expect(screen.queryByRole('form', { name: 'Code bestätigen' })).toBeNull();
  });
});

describe('Stichtag', () => {
  const day = FORMS.find((form) => form.name === 'Stichtag') ?? contractForm;

  it('gilt nach „Anzeigen“ nicht mehr als offene Eingabe', async () => {
    serverForForms();
    await openForm(day);
    type(day, day.typed);
    fireEvent.click(screen.getByRole('button', { name: 'Anzeigen' }));
    expect(browserAsks()).toBe(false);
    press(screen.getByRole('link', { name: 'Neue Fassung' }));
    expect(question()).toBeNull();
    expect(shownPath()).toBe(day.linkTo);
  });
});

describe('die Rückfrage', () => {
  async function ask(): Promise<{ readonly dialog: HTMLElement; readonly link: HTMLElement }> {
    serverForForms();
    await openForm(contractForm);
    type(contractForm, contractForm.typed);
    const link = screen.getByRole('link', { name: 'Zum Kunden' });
    press(link);
    const dialog = question();
    if (dialog === null) throw new Error('Keine Rückfrage offen');
    return { dialog, link };
  }

  const stillThere = (link: HTMLElement): void => {
    expect(question()).toBeNull();
    expect(shownPath()).toBe(CONTRACT_FORM);
    expect(fieldOf(contractForm).value).toBe(contractForm.typed);
    expect(document.activeElement).toBe(link);
  };

  it('ist ein modaler Dialog: Fokus auf der Überschrift, Folge beschrieben, die Seite dahinter gesperrt', async () => {
    const { dialog } = await ask();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(within(dialog).getByRole('heading', { level: 2 }));
    const described = document.getElementById(dialog.getAttribute('aria-describedby') ?? '');
    expect(described?.textContent).toBe('Was du hier eingetragen hast, geht verloren.');
    expect(fieldOf(contractForm).closest('[inert]')).not.toBeNull();
    expect(document.querySelector('header')?.hasAttribute('inert')).toBe(true);
    expect(dialog.closest('[inert]')).toBeNull();

    answer('Weiter bearbeiten');
    expect(document.querySelector('[inert]')).toBeNull();
  });

  it('macht „Weiter bearbeiten“ zur Haupthandlung', async () => {
    const { dialog } = await ask();
    const buttons = within(dialog).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual(['Weiter bearbeiten', 'Verwerfen']);
    expect(buttons.map((button) => button.classList.contains('btn--primary'))).toEqual([
      true,
      false,
    ]);
  });

  it('Escape heißt „Weiter bearbeiten“', async () => {
    const { link } = await ask();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    stillThere(link);
  });

  it('ein Klick daneben heißt „Weiter bearbeiten“', async () => {
    const { link } = await ask();
    const scrim = document.querySelector('.scrim');
    if (scrim === null) throw new Error('Kein Schleier');
    fireEvent.click(scrim, { detail: 1 });
    stillThere(link);
  });

  it('übergeht den zweiten Klick eines Doppelklicks, auf dem Schleier wie auf den Knöpfen', async () => {
    const { dialog } = await ask();
    const scrim = document.querySelector('.scrim');
    if (scrim === null) throw new Error('Kein Schleier');
    fireEvent.click(scrim, { detail: 2 });
    for (const button of within(dialog).getAllByRole('button')) {
      fireEvent.click(button, { detail: 2 });
    }
    expect(question()).not.toBeNull();
    expect(shownPath()).toBe(CONTRACT_FORM);
  });

  it('hält Tab und Umschalt+Tab in sich', async () => {
    const { dialog } = await ask();
    const heading = within(dialog).getByRole('heading', { level: 2 });
    const keep = within(dialog).getByRole('button', { name: 'Weiter bearbeiten' });
    const discard = within(dialog).getByRole('button', { name: 'Verwerfen' });
    // `false`: Der Baustein hat den Schritt selbst übernommen, statt ihn dem Browser zu lassen.
    const tab = (from: HTMLElement, shiftKey = false): boolean =>
      fireEvent.keyDown(from, { key: 'Tab', shiftKey });

    expect(tab(heading)).toBe(true);
    expect(tab(heading, true)).toBe(false);
    expect(document.activeElement).toBe(discard);
    expect(tab(discard)).toBe(false);
    expect(document.activeElement).toBe(keep);
    expect(tab(keep)).toBe(true);
    expect(tab(keep, true)).toBe(false);
    expect(document.activeElement).toBe(discard);
  });

  it('beantwortet ein zweites Zurück mit „Weiter bearbeiten“', async () => {
    serverForForms();
    await openForm(contractForm);
    type(contractForm, contractForm.typed);
    await pressBack();
    expect(question()).not.toBeNull();
    await pressBack();
    expect(question()).toBeNull();
    expect(shownPath()).toBe(CONTRACT_FORM);
    expect(fieldOf(contractForm).value).toBe(contractForm.typed);

    // Der Verlauf ist nicht gewachsen: Nach „Verwerfen“ liegt die Seite davor dort, wo sie war.
    await pressBack();
    answer('Verwerfen');
    await waitFor(() => expect(shownPath()).toBe(contractForm.from));
  });
});

describe.each(BY_FORM)('%s', (_name, form) => {
  it('jedes Feld der Seite steht in einem Formular mit dem gemeinsamen Rahmen', async () => {
    serverForForms();
    await openForm(form);
    const fields = [
      ...screen
        .getByRole('main')
        .querySelectorAll('input, select, textarea, [role="checkbox"], [role="radio"]'),
    ];
    expect(fields.length).toBeGreaterThan(0);
    expect(fields.filter((field) => field.closest('form') === null)).toEqual([]);
  });
});

describe('„Abmelden“ mit geänderter Eingabe', () => {
  it('die Rückfrage sagt, dass man noch angemeldet ist und wozu „Verwerfen“ führt', async () => {
    serverForForms();
    await openForm(contractForm);
    type(contractForm, contractForm.typed);
    press(screen.getByRole('button', { name: 'Abmelden' }));
    const dialog = question();
    if (dialog === null) throw new Error('Keine Rückfrage offen');
    expect(within(dialog).getByText(/^Du bist noch angemeldet\./)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Verwerfen und abmelden' })).toBeTruthy();

    // Ein anderer Weg danach fragt wieder wie gewohnt.
    answer('Weiter bearbeiten');
    press(screen.getByRole('link', { name: 'Zum Kunden' }));
    expect(screen.queryByText(/Du bist noch angemeldet/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Verwerfen' })).toBeTruthy();
  });
});

describe('das Abmelden läuft schon', () => {
  it('ein zweiter Klick auf den Knopf fragt nicht noch einmal', async () => {
    const server = serverForForms();
    const signOut = deferred();
    server.signOut = signOut;
    await openForm(contractForm);
    type(contractForm, contractForm.typed);
    press(screen.getByRole('button', { name: 'Abmelden' }));
    answer('Verwerfen');

    press(screen.getByRole('button', { name: 'Wird abgemeldet …' }));
    expect(question()).toBeNull();
    await act(async () => signOut.resolve(204));
  });
});

describe('Abmelden scheitert', () => {
  it('nach „Verwerfen“ steht die Eingabe noch da, solange die Sitzung gilt', async () => {
    const server = serverForForms();
    server.signOut = 500;
    await openForm(contractForm);
    type(contractForm, contractForm.typed);
    press(screen.getByRole('button', { name: 'Abmelden' }));
    answer('Verwerfen');
    await screen.findByText('Abmelden nicht möglich.');
    expect(fieldOf(contractForm).value).toBe(contractForm.typed);
  });
});

describe('während des Speicherns', () => {
  it('fragt nichts nach: Die Eingabe ist schon unterwegs', async () => {
    const server = serverForForms();
    const open = deferred();
    server.posts.set(contractPath(ALPHA), open);
    await openForm(contractForm);
    type(contractForm, contractForm.typed);
    fireEvent.click(screen.getByRole('button', { name: 'Fassung anlegen' }));
    // Schließen bräche die Anfrage ab; davor warnt der Browser weiter.
    expect(browserAsks()).toBe(true);
    press(screen.getByRole('link', { name: 'Zum Kunden' }));
    expect(question()).toBeNull();
    expect(shownPath()).toBe(CUSTOMER_PAGE);
    await act(async () => open.resolve(500));
  });
});
