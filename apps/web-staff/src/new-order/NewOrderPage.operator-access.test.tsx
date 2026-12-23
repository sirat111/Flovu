import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { personExceptionsOf } from '@fluvo/schemas';
import type { CreateOrderOutcome, CreateRejectionCode } from '../api/new-order';
import {
  advance,
  createButton,
  deliveryDraft,
  edited,
  fakeOrdering,
  PHONE,
  previewOf,
  renderPage,
  saidTexts,
  ticket,
} from './operator-access.test-support';
import { chooseWhen, setCustomerField, setManualTotal } from './order-draft';

// „Neue Bestellung“ im Betreiber-Zugriff (ADR 0075): Der Betreiber nimmt auf wie das Personal, aber ohne die
// Personen-Ausnahmen (Gesamtpreis von Hand, unter dem Mindestbestellwert, ohne Straße oder Hausnummer), die der Server
// nur einer Person des Restaurants erlaubt. Sie sind mit Grund gesperrt und stehen in keiner Anfrage. Kein Vorschlag aus
// der Kundensuche, keine Anfrage im Takt, kein Text, der aufs Papier verweist. Die Uhr ist gefälscht.

const REASON = 'Im Betreiber-Zugriff gesperrt';
const PAPER = /Papier|von Hand/i;
const SUM = /Gesamtpreis ändern$/;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function described(element: HTMLElement): string {
  return (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => {
      const found = document.querySelectorAll(`[id="${id}"]`);
      expect(found).toHaveLength(1);
      return found[0]?.textContent ?? '';
    })
    .join(' ');
}

async function tap(element: HTMLElement): Promise<void> {
  fireEvent.click(element);
  await advance();
}

describe('Aufnahme im Betreiber-Zugriff', () => {
  it('legt eine vollständige Lieferung an, ohne Ausnahme und genau einmal bei zwei Tipps', async () => {
    const fake = fakeOrdering();
    await renderPage(fake);

    const button = createButton();
    expect(button.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(button);
    fireEvent.click(button);
    await advance();

    expect(fake.created).toHaveLength(1);
    expect(fake.created.flatMap(personExceptionsOf)).toEqual([]);
    expect(screen.getByRole('heading', { name: 'Bestellung 0245 angelegt' })).toBeDefined();
  });

  it('wiederholt nach unklarem Ausgang genau dieselbe Anfrage mit demselben Schlüssel', async () => {
    const answers: CreateOrderOutcome[] = [
      { status: 'unclear' },
      { status: 'created', orderId: '0e5e0e5e-0e5e-4e5e-8e5e-0000000000f2', orderNumber: '0245' },
    ];
    const fake = fakeOrdering({ create: () => answers.shift() ?? { status: 'unclear' } });
    await renderPage(fake);

    await tap(createButton());
    await tap(screen.getByRole('button', { name: 'Erneut versuchen' }));

    expect(fake.created).toHaveLength(2);
    expect(fake.created[1]).toEqual(fake.created[0]);
  });

  it('legt nichts im Browser-Speicher ab', async () => {
    const fake = fakeOrdering();
    const write = vi.spyOn(Storage.prototype, 'setItem');
    await renderPage(fake);
    await tap(createButton());

    expect(write).not.toHaveBeenCalled();
    write.mockRestore();
  });
});

describe('Gesamtpreis von Hand im Betreiber-Zugriff', () => {
  it('sperrt die Summenzeile mit dem Grund direkt darunter; ein Tipp öffnet kein Blatt und sagt ihn an', async () => {
    await renderPage(fakeOrdering());

    const sum = within(ticket()).getByRole('button', { name: SUM });
    expect(sum.getAttribute('aria-disabled')).toBe('true');
    expect(sum.hasAttribute('disabled')).toBe(false);
    const line = sum.nextElementSibling;
    expect(line?.className).toBe('blocked blocked--info');
    expect(line?.textContent).toBe(`${REASON}.`);
    expect(described(sum)).toBe(`${REASON}.`);

    await tap(sum);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByLabelText('Gesamtpreis in Euro')).toBeNull();
    expect(saidTexts()).toContain(`${REASON}.`);
  });

  it('bleibt beim Personal offen', async () => {
    await renderPage(fakeOrdering(), { permissions: null });

    const sum = within(ticket()).getByRole('button', { name: SUM });
    expect(sum.getAttribute('aria-disabled')).toBeNull();
    await tap(sum);

    expect(screen.getByLabelText('Gesamtpreis in Euro')).toBeDefined();
  });

  it('schickt eine Eingabe mit gesetztem Betrag nicht ab', async () => {
    const fake = fakeOrdering();
    await renderPage(fake, { draft: edited(setManualTotal(deliveryDraft(), 1000)) });

    await tap(createButton());

    expect(fake.created).toEqual([]);
    expect(saidTexts().join(' ')).toContain(REASON);
  });
});

describe('Mindestbestellwert im Betreiber-Zugriff', () => {
  const below = () =>
    fakeOrdering({ preview: (draft) => previewOf(draft, { belowMinimum: true }) });

  it('sperrt das Anlegen mit Grund, bietet kein „Trotzdem anlegen“ und führt zu den Artikeln', async () => {
    const fake = below();
    await renderPage(fake);

    const button = createButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(described(button)).toMatch(
      /^Im Betreiber-Zugriff gesperrt: unter dem Mindestbestellwert von 20,00\s€ anlegen\. Artikel ergänzen\.$/,
    );
    const line = document.getElementById(button.getAttribute('aria-describedby') ?? '');
    expect(line?.className).toBe('blocked blocked--info');

    await tap(button);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Trotzdem anlegen' })).toBeNull();
    expect(fake.created).toEqual([]);
    const said = saidTexts().find((text) => text.startsWith(REASON));
    expect(said).toBeDefined();
    expect(said).not.toMatch(/€/);
    expect(screen.getByRole('tab', { name: /Artikel/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('nennt nach einer Ablehnung des Servers nicht die Ausnahme', async () => {
    const fake = fakeOrdering({
      create: () => ({ status: 'rejected', error: 'below_minimum_order', paths: [] }),
    });
    await renderPage(fake);

    await tap(createButton());

    const note = screen.getByText(/^Nicht angelegt: /);
    expect(note.textContent).toBe(
      'Nicht angelegt: unter dem Mindestbestellwert. Artikel ergänzen, dann erneut anlegen.',
    );
    expect(document.body.textContent).not.toMatch(/als Ausnahme/);
  });

  it('bleibt beim Personal mit Rückfrage möglich', async () => {
    const fake = below();
    await renderPage(fake, { permissions: null });

    await tap(createButton());
    await tap(screen.getByRole('button', { name: 'Trotzdem anlegen' }));

    expect(fake.created.flatMap(personExceptionsOf)).toEqual(['waived_minimum']);
  });
});

describe('Offene Straße oder Hausnummer im Betreiber-Zugriff', () => {
  it.each([
    [{ street: '' }, 'ohne Straße', 'Straße'],
    [{ houseNumber: '' }, 'ohne Hausnummer', 'Hausnummer'],
    [{ street: '  ', houseNumber: ' ' }, 'ohne Straße und Hausnummer', 'Straße'],
  ])('sperrt das Anlegen bei %o und führt ins leere Feld', async (leave, words, field) => {
    const fake = fakeOrdering();
    await renderPage(fake, { draft: deliveryDraft(leave) });

    const button = createButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(described(button)).toBe(`${REASON}: ${words} anlegen. Bitte ausfüllen.`);

    await tap(button);

    expect(screen.queryByRole('button', { name: 'Trotzdem anlegen' })).toBeNull();
    expect(fake.created).toEqual([]);
    expect(saidTexts()).toContain(`${REASON}: ${words} anlegen. Bitte ausfüllen.`);
    expect(document.activeElement).toBe(screen.getByLabelText(field));
  });

  it('fragt nach leerem Namen weiter nur nach und legt dann ohne Ausnahme an', async () => {
    const fake = fakeOrdering();
    await renderPage(fake, { draft: edited(setCustomerField(deliveryDraft(), 'name', '')) });

    await tap(createButton());
    await tap(screen.getByRole('button', { name: 'Trotzdem anlegen' }));

    expect(fake.created).toHaveLength(1);
    expect(fake.created.flatMap(personExceptionsOf)).toEqual([]);
  });
});

describe('Kundensuche im Betreiber-Zugriff', () => {
  it('fragt nie nach einem gemerkten Kunden und verspricht keinen', async () => {
    const fake = fakeOrdering();
    await renderPage(fake);
    const phone = screen.getByLabelText(/Rufnummer/);

    fireEvent.change(phone, { target: { value: '+49 30 23125 246' } });
    await advance(5_000);

    expect(fake.customerSearches).toEqual([]);
    expect(document.body.textContent).not.toMatch(/gemerkter Kunde/i);
  });

  it('fragt beim Personal wie bisher', async () => {
    const fake = fakeOrdering();
    await renderPage(fake, { permissions: null });

    expect(fake.customerSearches).toEqual([PHONE]);
  });
});

describe('Geschlossen im Betreiber-Zugriff', () => {
  const NOW = Date.parse('2026-11-03T10:00:00.000Z');
  const OPENS = '2026-11-03T16:00:00.000Z';
  const closed = () =>
    fakeOrdering({
      preview: (draft) =>
        Date.now() < Date.parse(OPENS)
          ? previewOf(draft, { closedUntil: OPENS })
          : previewOf(draft),
    });
  // Eine gewählte Dauer sperrt bei geschlossenem Restaurant; ohne Wahl stellt die Seite selbst auf Vorbestellung um.
  const forNow = () => edited(chooseWhen(deliveryDraft(), 'minutes', '2026-11-03'));

  it('fragt nicht im Takt nach, erst ein Tipp auf „Bestellung anlegen“ fragt einmal', async () => {
    vi.setSystemTime(NOW);
    const fake = closed();
    await renderPage(fake, { draft: forNow(), now: () => Date.now() });
    expect(fake.previews).toHaveLength(1);

    await advance(7 * 60 * 60_000);
    expect(fake.previews).toHaveLength(1);

    await tap(createButton());
    await advance(0);

    expect(fake.previews).toHaveLength(2);
    expect(fake.created).toEqual([]);
    expect(createButton().getAttribute('aria-disabled')).toBeNull();
  });

  it('fragt beim Personal zur genannten Öffnung von selbst', async () => {
    vi.setSystemTime(NOW);
    const fake = closed();
    await renderPage(fake, { draft: forNow(), permissions: null, now: () => Date.now() });

    await advance(7 * 60 * 60_000);

    expect(fake.previews.length).toBeGreaterThan(1);
  });
});

describe('Kein Verweis aufs Papier im Betreiber-Zugriff', () => {
  it.each(['offline', 'degraded'] as const)('%s auf beiden Schritten', async (connection) => {
    const fake = fakeOrdering({ loads: 'error' });
    const page = await renderPage(fake);
    await page.setConnection(connection);

    expect(document.body.textContent).not.toMatch(PAPER);
    const button = createButton();
    expect(described(button)).not.toBe('');
    await tap(button);
    expect(saidTexts().join(' ')).not.toMatch(PAPER);

    await tap(screen.getByRole('tab', { name: /Artikel/ }));
    expect(document.body.textContent).not.toMatch(PAPER);
    expect(fake.created).toEqual([]);
  });

  it('wenn Karte und Zonen nicht laden', async () => {
    await renderPage(fakeOrdering({ loads: 'error' }));

    expect(screen.getByText('Zonen nicht geladen.')).toBeDefined();
    expect(document.body.textContent).not.toMatch(PAPER);
  });

  it('nach einer Störung an einer änderbaren Eingabe und in der Bestätigung', async () => {
    const fake = fakeOrdering();
    await renderPage(fake, { openDuringOutage: true });
    expect(document.body.textContent).not.toMatch(PAPER);

    await tap(createButton());

    // Die Bestätigung findet die Bestellung beim Lesen nicht.
    expect(screen.getAllByText(/beim Lesen nicht zu finden/)).not.toHaveLength(0);
    expect(document.body.textContent).not.toMatch(PAPER);
  });

  const CODES: readonly CreateRejectionCode[] = [
    'closed',
    'day_closed',
    'unknown',
    'forbidden',
    'forbidden_origin',
  ];
  it.each(CODES)('bei der Ablehnung „%s“', async (error) => {
    await renderPage(fakeOrdering({ create: () => ({ status: 'rejected', error, paths: [] }) }));

    await tap(createButton());

    expect(screen.getByText(/^Nicht angelegt: /).textContent).not.toMatch(PAPER);
  });

  it('an einer ungeklärten Eingabe, bei deren Wiederholung und beim Verwerfen', async () => {
    const answers: CreateOrderOutcome[] = [
      { status: 'unclear' },
      { status: 'rejected', error: 'closed', paths: [] },
    ];
    await renderPage(fakeOrdering({ create: () => answers.shift() ?? { status: 'unclear' } }));

    await tap(createButton());
    expect(document.body.textContent).not.toMatch(PAPER);
    await tap(screen.getByRole('button', { name: 'Eingabe verwerfen' }));
    expect(document.body.textContent).not.toMatch(PAPER);
    await tap(screen.getByRole('button', { name: 'Zurück' }));
    await tap(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(document.body.textContent).not.toMatch(PAPER);
    await tap(screen.getByRole('button', { name: 'Eingabe verwerfen' }));
    expect(document.body.textContent).not.toMatch(PAPER);
  });
});

describe('Abgelehnt ohne Befugnis', () => {
  it('sagt sichtbar und als Ansage, dass das nicht erlaubt ist, und lässt die Eingabe änderbar', async () => {
    const fake = fakeOrdering({
      create: () => ({ status: 'rejected', error: 'forbidden', paths: [] }),
    });
    const page = await renderPage(fake);

    await tap(createButton());

    const note = screen.getByText('Nicht angelegt: das darfst du nicht.');
    expect(note.closest('[role="status"]')).not.toBeNull();
    expect(page.held().submission.kind).toBe('editing');
  });
});
