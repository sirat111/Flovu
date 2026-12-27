import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { PreviewOrderResult } from '../api/new-order';
import type { AmendOrderOutcome } from '../api/orders';
import { ADDRESS_MISSING_TEXT } from './amend-ticket';
import { fingerTap } from '../../test/finger-tap';
import { historySettled } from '../../test/history-settle';
import {
  NUMBER,
  detail,
  euro,
  focused,
  listenToStatus,
  moreOf,
  opened,
  renderPage,
  saveButton,
} from './amend-page.test-support';

// Speichern, Ablehnung, unklarer Ausgang, eine fremde Änderung dazwischen und jedes Verlassen der Ansicht
// „Bestellung ändern“: was sichtbar wird, was angesagt wird und wohin der Fokus geht. Erfundene Testdaten.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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

async function changeOnce(page: HTMLElement): Promise<void> {
  fireEvent.click(moreOf(page));
  await within(page).findByText(euro(3961));
  await waitFor(() => expect(saveButton(page).getAttribute('aria-disabled')).toBeNull());
}

function discardSheet(): Promise<HTMLElement> {
  return screen.findByRole('dialog', { name: 'Änderung verwerfen?' });
}

describe('saving', () => {
  it('a saved change shows old and new total from the server and focuses the result', async () => {
    const changed = detail({ total_cents: 3961, current_revision: 2 });
    const page = renderPage({ reads: [{ status: 'ok', order: changed }] });
    const view = await opened();
    await changeOnce(view);
    const status = listen();

    fireEvent.click(saveButton(view));

    const done = await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    await waitFor(() => expect(focused()).toBe(done));
    expect(page.onSend).toHaveBeenCalledTimes(1);
    expect(page.sent[0]?.idempotency_key).toMatch(UUID);
    expect(page.sent[0]?.expected_revision).toBe(1);
    expect(status.heard()).toContain('Änderung wird gespeichert …');
    expect(await screen.findByText(new RegExp(`Summe ${euro(2450)} → ${euro(3961)}`))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Fertig' }));
    expect(page.onDone).toHaveBeenCalledTimes(1);
    expect(page.onLeave).not.toHaveBeenCalled();
  });

  it('an unchanged total is named once, without an arrow', async () => {
    const changed = detail({ total_cents: 2450, current_revision: 2 });
    renderPage({ reads: [{ status: 'ok', order: changed }] });
    const view = await opened();
    await changeOnce(view);

    fireEvent.click(saveButton(view));

    const done = await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    const section = done.closest('section');
    if (section === null) throw new Error('Ergebnis ohne Abschnitt');
    await within(section).findByText(new RegExp(`Summe ${euro(2450)}\\.`));
    expect(section.textContent).not.toContain('→');
  });

  it('a double tap sends once', async () => {
    const page = renderPage();
    const view = await opened();
    await changeOnce(view);

    const save = saveButton(view);
    act(() => {
      save.click();
      save.click();
    });

    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(page.onSend).toHaveBeenCalledTimes(1);
  });

  it('while the request runs the button is busy and leaving waits', async () => {
    const page = renderPage({ onSend: () => new Promise(() => undefined) });
    const view = await opened();
    await changeOnce(view);
    fireEvent.click(saveButton(view));
    await within(view).findByText('Wird gespeichert …');
    expect(saveButton(view).getAttribute('aria-busy')).toBe('true');
    const status = listen();

    fireEvent.click(within(view).getByRole('button', { name: 'Abbrechen' }));
    fireEvent.click(within(view).getByRole('button', { name: /Zur Bereichswahl/ }));

    expect(status.heard()).toEqual([
      'Bitte warten, die Änderung wird gespeichert.',
      'Bitte warten, die Änderung wird gespeichert.',
    ]);
    expect(page.onLeave).not.toHaveBeenCalled();
    expect(page.onShowAreaChoice).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Änderung verwerfen?' })).toBeNull();
  });

  it('the second tap of a double tap on „Weiter ändern“ saves nothing', async () => {
    const page = renderPage();
    const view = await opened();
    await changeOnce(view);
    fireEvent.click(within(view).getByRole('button', { name: 'Abbrechen' }));
    const back = within(await discardSheet()).getByRole('button', { name: 'Weiter ändern' });
    const first = { detail: 1, x: 700, y: 700, atMs: 1000 };

    fingerTap(back, first);
    fingerTap(saveButton(view), { ...first, detail: 2, atMs: 1200 });
    expect(page.onSend).not.toHaveBeenCalled();

    fingerTap(saveButton(view), { ...first, atMs: 2000 });
    await waitFor(() => expect(page.onSend).toHaveBeenCalledTimes(1));
    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
  });

  it('a tap on a blocked save says why and sends nothing', async () => {
    const page = renderPage();
    const view = await opened();
    const status = listen();

    fireEvent.click(saveButton(view));

    expect(status.heard()).toEqual(['Noch nichts geändert.']);
    expect(page.onSend).not.toHaveBeenCalled();
  });

  it('with the zone to be chosen anew a tap on save leads to the address step and its first field', async () => {
    const page = renderPage({
      order: detail({ delivery: { zone_name: 'Altviertel (erfunden)', fee_cents: 250 } }),
    });
    const view = await opened();
    fireEvent.click(moreOf(view));
    await waitFor(() => expect(saveButton(view).getAttribute('aria-disabled')).toBe('true'));
    const status = listen();

    fireEvent.click(saveButton(view));

    await within(view).findByRole('heading', { name: 'Adresse ändern' });
    expect(status.heard()).toContain('Bitte zuerst die Zone neu wählen.');
    await waitFor(() =>
      expect(focused()).toBe(within(view).getByRole('combobox', { name: /Straße/ })),
    );
    expect(page.onSend).not.toHaveBeenCalled();
  });

  it('nothing went out: the ticket stays editable, nothing is named as rejected', async () => {
    const page = renderPage({
      answers: [null, { status: 'ok', revision: 2, changed: true, warnings: [] }],
    });
    const view = await opened();
    await changeOnce(view);

    fireEvent.click(saveButton(view));

    await waitFor(() => expect(saveButton(view).getAttribute('aria-busy')).toBeNull());
    expect(within(view).queryByText(/Nicht gespeichert/)).toBeNull();
    expect(saveButton(view).getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(saveButton(view));
    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(page.sent[1]?.idempotency_key).not.toBe(page.sent[0]?.idempotency_key);
  });
});

describe('a safe rejection', () => {
  it('names the reason, asks the preview anew and focuses the save button', async () => {
    const page = renderPage({
      answers: [{ status: 'rejected', error: 'item_unavailable', paths: [] }],
    });
    const view = await opened();
    await changeOnce(view);
    const before = page.previews();

    fireEvent.click(saveButton(view));

    expect(
      await within(view).findByText(
        'Nicht gespeichert: Eine Position ist inzwischen aus. Entfernen oder ersetzen, dann erneut speichern.',
      ),
    ).toBeTruthy();
    await waitFor(() => expect(focused()).toBe(saveButton(view)));
    await waitFor(() => expect(page.previews()).toBeGreaterThan(before));
  });

  it('after it the next send carries a new key', async () => {
    const page = renderPage({
      answers: [
        { status: 'rejected', error: 'item_unavailable', paths: [] },
        { status: 'ok', revision: 2, changed: true, warnings: [] },
      ],
    });
    const view = await opened();
    await changeOnce(view);
    fireEvent.click(saveButton(view));
    await within(view).findByText(/Nicht gespeichert/);
    await changeOnce(view);

    fireEvent.click(saveButton(view));

    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(page.sent).toHaveLength(2);
    expect(page.sent[1]?.idempotency_key).not.toBe(page.sent[0]?.idempotency_key);
  });

  it('an order no longer open reads the state again and offers only the way back', async () => {
    const ended = detail({ status: 'delivered', ended_at: '2026-10-06T17:05:00.000Z' });
    const page = renderPage({
      reads: [{ status: 'ok', order: ended }],
      answers: [{ status: 'rejected', error: 'not_amendable', paths: [] }],
    });
    const view = await opened();
    await changeOnce(view);

    fireEvent.click(saveButton(view));

    await within(view).findByText(`Nicht gespeichert: Bestellung ${NUMBER} ist nicht mehr offen`);
    expect(within(view).queryByRole('button', { name: 'Änderung speichern' })).toBeNull();
    fireEvent.click(within(view).getByRole('button', { name: 'Zur Übersicht' }));
    expect(page.onLeave).toHaveBeenCalledTimes(1);
  });
});

describe('an unclear outcome', () => {
  const UNCLEAR: AmendOrderOutcome = { status: 'unclear' };

  it('locks the ticket, focuses „Erneut versuchen“, and retrying sends the same body', async () => {
    const page = renderPage({
      answers: [UNCLEAR, { status: 'ok', revision: 2, changed: true, warnings: [] }],
    });
    const view = await opened();
    await changeOnce(view);

    fireEvent.click(saveButton(view));

    const retry = await within(view).findByRole('button', { name: 'Erneut versuchen' });
    await waitFor(() => expect(focused()).toBe(retry));
    expect(within(view).getByText('Unklar, ob die Änderung gespeichert ist')).toBeTruthy();
    const status = listen();
    fireEvent.click(moreOf(view));
    expect(status.heard()).toEqual(['Der Zettel ist gesperrt, bis das Ergebnis klar ist.']);

    fireEvent.click(retry);

    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(page.sent).toHaveLength(2);
    expect(page.sent[1]).toEqual(page.sent[0]);
  });

  it('a sum refused after saving shows no trouble note next to „Erneut versuchen“', async () => {
    let refuse: (result: PreviewOrderResult) => void = () => undefined;
    const asked = new Promise<PreviewOrderResult>((resolve) => {
      refuse = resolve;
    });
    const page = renderPage({
      answers: [UNCLEAR],
      preview: (count) => (count === 1 ? undefined : asked),
    });
    const view = await opened();
    fireEvent.click(moreOf(view));
    await waitFor(() => expect(page.previews()).toBe(2));
    fireEvent.click(saveButton(view));
    await within(view).findByRole('button', { name: 'Erneut versuchen' });

    await act(async () => refuse({ status: 'error' }));

    expect(within(view).queryByText(/Summe gerade nicht verfügbar/)).toBeNull();
    expect(within(view).queryByRole('button', { name: 'Summe erneut berechnen' })).toBeNull();
    expect(within(view).queryByText('Summe wird berechnet …')).toBeNull();
    expect(within(view).getByText(/der Server rechnet beim Speichern neu/)).toBeTruthy();
  });

  it('without a connection retrying says why and sends nothing', async () => {
    const page = renderPage({ answers: [UNCLEAR] });
    const view = await opened();
    await changeOnce(view);
    fireEvent.click(saveButton(view));
    const retry = await within(view).findByRole('button', { name: 'Erneut versuchen' });

    page.rerender({ connection: 'offline' });
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    const status = listen();
    fireEvent.click(retry);

    expect(status.heard()).toEqual([
      'Offline: Änderung erst mit Verbindung speichern; bis dahin den Zettel in der Küche von Hand ergänzen.',
    ]);
    expect(page.onSend).toHaveBeenCalledTimes(1);
  });

  it('a rejected retry offers only discarding, with the focus on it', async () => {
    renderPage({
      answers: [UNCLEAR, { status: 'rejected', error: 'not_amendable', paths: [] }],
    });
    const view = await opened();
    await changeOnce(view);
    fireEvent.click(saveButton(view));
    fireEvent.click(await within(view).findByRole('button', { name: 'Erneut versuchen' }));

    await within(view).findByText(/Der Server lehnt die Wiederholung ab/);
    expect(within(view).queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    const discard = within(view).getByRole('button', { name: 'Eingabe verwerfen' });
    await waitFor(() => expect(focused()).toBe(discard));
  });

  it('„Eingabe verwerfen“ asks first; „Weiter ändern“ returns the focus to „Erneut versuchen“', async () => {
    const page = renderPage({ answers: [UNCLEAR] });
    const view = await opened();
    await changeOnce(view);
    fireEvent.click(saveButton(view));
    await within(view).findByRole('button', { name: 'Erneut versuchen' });

    fireEvent.click(within(view).getByRole('button', { name: 'Eingabe verwerfen' }));
    const sheet = await discardSheet();
    expect(within(sheet).getByText(/Erst im Detailblatt nachsehen/)).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Weiter ändern' }));

    await waitFor(() =>
      expect(focused()).toBe(within(view).getByRole('button', { name: 'Erneut versuchen' })),
    );
    expect(page.onLeave).not.toHaveBeenCalled();
  });

  it('the back gesture on the discard question returns the focus to „Erneut versuchen“, like „Weiter ändern“', async () => {
    const page = renderPage({ answers: [UNCLEAR] });
    const view = await opened();
    await changeOnce(view);
    fireEvent.click(saveButton(view));
    await within(view).findByRole('button', { name: 'Erneut versuchen' });
    fireEvent.click(within(view).getByRole('button', { name: 'Eingabe verwerfen' }));
    await discardSheet();

    act(() => window.history.back());
    await historySettled();

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Änderung verwerfen?' })).toBeNull(),
    );
    await waitFor(() =>
      expect(focused()).toBe(within(view).getByRole('button', { name: 'Erneut versuchen' })),
    );
    expect(page.onLeave).not.toHaveBeenCalled();
  });
});

describe('another device saved in between', () => {
  const STALE: AmendOrderOutcome = { status: 'rejected', error: 'revision_changed', paths: [] };
  const fresh = detail({
    current_revision: 3,
    total_cents: 5000,
    positions: [
      {
        position_no: 1,
        quantity: 5,
        item_number: '23',
        item_name: 'Pizza Funghi',
        variant_name: 'groß',
        unit_price_cents: 1100,
        line_total_cents: 5500,
        choices: [],
        options: [],
        removals: [],
        credit_cents: 0,
        note: null,
        offer: null,
      },
    ],
  });

  it('reads what holds now, shows it and focuses „Aktuellen Stand laden“', async () => {
    const page = renderPage({ reads: [{ status: 'ok', order: fresh }], answers: [STALE] });
    const view = await opened();
    await changeOnce(view);

    fireEvent.click(saveButton(view));

    expect(await within(view).findByText('Die Bestellung wurde inzwischen geändert')).toBeTruthy();
    expect(await within(view).findByText(`Jetzt gilt: Summe ${euro(5000)}.`)).toBeTruthy();
    const load = within(view).getByRole('button', { name: 'Aktuellen Stand laden' });
    await waitFor(() => expect(focused()).toBe(load));
    expect(page.reads()).toBe(1);
  });

  it('„Aktuellen Stand laden“ takes over the state, says so and focuses the ticket', async () => {
    const page = renderPage({
      reads: [{ status: 'ok', order: fresh }],
      answers: [STALE, { status: 'ok', revision: 4, changed: true, warnings: [] }],
    });
    const view = await opened();
    await changeOnce(view);
    fireEvent.click(saveButton(view));
    const load = await within(view).findByRole('button', { name: 'Aktuellen Stand laden' });
    const status = listen();

    fireEvent.click(load);

    const heading = within(view).getByRole('heading', { name: 'Bestellzettel' });
    await waitFor(() => expect(focused()).toBe(heading));
    expect(status.heard()).toContain('Aktueller Stand geladen.');
    expect(within(view).getByRole('group', { name: /^Menge/ }).textContent).toContain('5');
    expect(within(view).getByText(new RegExp(`Bisher ${euro(5000)}`))).toBeTruthy();
    expect(page.reads()).toBe(2);
    await changeOnce(view);
    fireEvent.click(saveButton(view));
    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });
    expect(page.sent[1]?.expected_revision).toBe(3);
  });

  it('a state that cannot be read is named and said; the own ticket stays', async () => {
    renderPage({ reads: [{ status: 'error' }], answers: [STALE] });
    const view = await opened();
    await changeOnce(view);
    const status = listen();

    fireEvent.click(saveButton(view));

    await waitFor(() =>
      expect(status.heard()).toContain('Stand gerade nicht abrufbar. Erneut versuchen.'),
    );
    // Einmal sichtbar unter dem Hinweis, einmal in der Ansage.
    expect(
      within(view).getAllByText('Stand gerade nicht abrufbar. Erneut versuchen.'),
    ).toHaveLength(2);
    expect(within(view).getByRole('group', { name: /^Menge/ }).textContent).toContain('3');
  });

  it('an order that ended meanwhile closes the ticket', async () => {
    const ended = detail({ status: 'cancelled', ended_at: '2026-10-06T17:05:00.000Z' });
    renderPage({ reads: [{ status: 'ok', order: ended }], answers: [STALE] });
    const view = await opened();
    await changeOnce(view);

    fireEvent.click(saveButton(view));

    expect(
      await within(view).findByText(`Nicht gespeichert: Bestellung ${NUMBER} ist nicht mehr offen`),
    ).toBeTruthy();
  });

  it('an expired session while reading hands over to the sign-in', async () => {
    const page = renderPage({ reads: [{ status: 'session_expired' }], answers: [STALE] });
    const view = await opened();
    await changeOnce(view);

    fireEvent.click(saveButton(view));

    await waitFor(() => expect(page.onSessionExpired).toHaveBeenCalledTimes(1));
    expect(within(view).queryByText(/Jetzt gilt/)).toBeNull();
  });

  it('leaving asks first, naming that the own change is not saved', async () => {
    const page = renderPage({ reads: [{ status: 'ok', order: fresh }], answers: [STALE] });
    const view = await opened();
    await changeOnce(view);
    fireEvent.click(saveButton(view));
    await within(view).findByRole('button', { name: 'Aktuellen Stand laden' });

    fireEvent.click(within(view).getByRole('button', { name: 'Abbrechen' }));

    const sheet = await discardSheet();
    expect(
      within(sheet).getByText(
        `Deine Änderung wird nicht gespeichert. Bestellung ${NUMBER} bleibt, wie sie jetzt ist.`,
      ),
    ).toBeTruthy();
    expect(page.onLeave).not.toHaveBeenCalled();
  });
});

describe('leaving', () => {
  it('„Abbrechen“ without a change leaves at once', async () => {
    const page = renderPage();
    const view = await opened();

    fireEvent.click(within(view).getByRole('button', { name: 'Abbrechen' }));

    expect(page.onLeave).toHaveBeenCalledTimes(1);
    expect(page.onShowAreaChoice).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Änderung verwerfen?' })).toBeNull();
  });

  it('the logo without a change leaves to the area choice at once', async () => {
    const page = renderPage();
    const view = await opened();

    fireEvent.click(within(view).getByRole('button', { name: /Zur Bereichswahl/ }));

    expect(page.onLeave).toHaveBeenCalledTimes(1);
    expect(page.onShowAreaChoice).toHaveBeenCalledTimes(1);
  });

  it('„Übersicht“ with a change asks first; „Weiter ändern“ returns the focus to the save button', async () => {
    const page = renderPage();
    const view = await opened();
    await changeOnce(view);

    fireEvent.click(within(view).getByRole('button', { name: 'Übersicht' }));
    const sheet = await discardSheet();
    expect(
      within(sheet).getByText(
        `Bestellung ${NUMBER} bleibt, wie sie war. Es wird nichts gespeichert und nichts gedruckt.`,
      ),
    ).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Weiter ändern' }));

    await waitFor(() => expect(focused()).toBe(saveButton(view)));
    expect(page.onLeave).not.toHaveBeenCalled();
  });

  it('the back gesture on the discard question returns the focus to the save button, like „Weiter ändern“', async () => {
    const page = renderPage();
    const view = await opened();
    await changeOnce(view);
    fireEvent.click(within(view).getByRole('button', { name: 'Abbrechen' }));
    await discardSheet();

    act(() => window.history.back());
    await historySettled();

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Änderung verwerfen?' })).toBeNull(),
    );
    await waitFor(() => expect(focused()).toBe(saveButton(view)));
    expect(page.onLeave).not.toHaveBeenCalled();
  });

  it('switched to delivery on the items step, closing the question focuses „Weiter: Adresse“ in place of saving', async () => {
    const customer = detail().customer;
    if (customer === null) throw new Error('Kunde fehlt');
    renderPage({
      order: detail({
        order_type: 'pickup',
        delivery: null,
        customer: { ...customer, address: null },
      }),
    });
    const view = await opened();
    fireEvent.click(
      within(within(view).getByRole('group', { name: 'Bestellart' })).getByRole('button', {
        name: /Lieferung/,
      }),
    );
    const next = await within(view).findByRole('button', { name: 'Weiter: Adresse' });

    fireEvent.click(within(view).getByRole('button', { name: 'Abbrechen' }));
    fireEvent.click(within(await discardSheet()).getByRole('button', { name: 'Weiter ändern' }));
    await waitFor(() => expect(focused()).toBe(next));

    fireEvent.click(within(view).getByRole('button', { name: 'Abbrechen' }));
    await discardSheet();
    act(() => window.history.back());
    await historySettled();
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Änderung verwerfen?' })).toBeNull(),
    );
    await waitFor(() => expect(focused()).toBe(next));
  });

  // „Änderung speichern“ tritt genau an die Stelle von „Weiter“.
  it('the second tap of a double tap on „Weiter: Adresse“ does not try to save', async () => {
    const customer = detail().customer;
    if (customer === null) throw new Error('Kunde fehlt');
    renderPage({
      order: detail({
        order_type: 'pickup',
        delivery: null,
        customer: { ...customer, address: null },
      }),
    });
    const view = await opened();
    fireEvent.click(
      within(within(view).getByRole('group', { name: 'Bestellart' })).getByRole('button', {
        name: /Lieferung/,
      }),
    );
    const next = await within(view).findByRole('button', { name: 'Weiter: Adresse' });
    const first = { detail: 1, x: 700, y: 700, atMs: 1000 };
    fingerTap(next, first);
    const status = listen();
    fingerTap(saveButton(view), { ...first, detail: 2, atMs: 1200 });
    expect(status.heard()).toEqual([]);

    fingerTap(saveButton(view), { ...first, atMs: 2000 });
    expect(status.heard()).toEqual([ADDRESS_MISSING_TEXT]);
  });

  it('„Abbrechen“ with a change and „Verwerfen“ leaves to the overview, not to the choice', async () => {
    const page = renderPage();
    const view = await opened();
    await changeOnce(view);

    fireEvent.click(within(view).getByRole('button', { name: 'Abbrechen' }));
    fireEvent.click(within(await discardSheet()).getByRole('button', { name: 'Verwerfen' }));

    expect(page.onLeave).toHaveBeenCalledTimes(1);
    expect(page.onShowAreaChoice).not.toHaveBeenCalled();
    expect(page.onSend).not.toHaveBeenCalled();
  });

  it('the logo with a change and „Verwerfen“ leads to the choice', async () => {
    const page = renderPage();
    const view = await opened();
    await changeOnce(view);

    fireEvent.click(within(view).getByRole('button', { name: /Zur Bereichswahl/ }));
    const sheet = await discardSheet();
    expect(page.onShowAreaChoice).not.toHaveBeenCalled();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Verwerfen' }));

    expect(page.onLeave).toHaveBeenCalledTimes(1);
    expect(page.onShowAreaChoice).toHaveBeenCalledTimes(1);
  });

  it('after an answered logo question „Abbrechen“ and „Verwerfen“ stay with the overview', async () => {
    const page = renderPage();
    const view = await opened();
    await changeOnce(view);
    fireEvent.click(within(view).getByRole('button', { name: /Zur Bereichswahl/ }));
    fireEvent.click(within(await discardSheet()).getByRole('button', { name: 'Weiter ändern' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Änderung verwerfen?' })).toBeNull(),
    );

    fireEvent.click(within(view).getByRole('button', { name: 'Abbrechen' }));
    fireEvent.click(within(await discardSheet()).getByRole('button', { name: 'Verwerfen' }));

    expect(page.onLeave).toHaveBeenCalledTimes(1);
    expect(page.onShowAreaChoice).not.toHaveBeenCalled();
  });

  it('after saving the logo ends the view and leads to the choice', async () => {
    const page = renderPage();
    const view = await opened();
    await changeOnce(view);
    fireEvent.click(saveButton(view));
    await screen.findByRole('heading', { name: `Bestellung ${NUMBER} geändert` });

    fireEvent.click(within(view).getByRole('button', { name: /Zur Bereichswahl/ }));

    expect(page.onDone).toHaveBeenCalledTimes(1);
    expect(page.onShowAreaChoice).toHaveBeenCalledTimes(1);
    expect(page.onLeave).not.toHaveBeenCalled();
  });
});

describe('the focus after a change on the ticket', () => {
  it('removing a whole position moves the focus to the ticket heading', async () => {
    renderPage({
      order: detail({
        positions: [
          {
            position_no: 1,
            quantity: 1,
            item_number: '23',
            item_name: 'Pizza Funghi',
            variant_name: 'groß',
            unit_price_cents: 1100,
            line_total_cents: 1100,
            choices: [],
            options: [],
            removals: [],
            credit_cents: 0,
            note: null,
            offer: null,
          },
        ],
      }),
    });
    const view = await opened();

    fireEvent.click(within(view).getByRole('button', { name: 'Entfernen' }));

    await waitFor(() =>
      expect(focused()).toBe(within(view).getByRole('heading', { name: 'Bestellzettel' })),
    );
  });

  it('closing the sheet of a new position moves the focus to that position', async () => {
    renderPage();
    const view = await opened();
    fireEvent.click(within(view).getByRole('button', { name: /^9 Pasta della Casa.*aufnehmen$/ }));
    const sheet = await screen.findByRole('dialog', { name: '9 Pasta della Casa' });
    fireEvent.click(within(sheet).getByRole('radio', { name: /Spaghetti/ }));

    fireEvent.click(within(sheet).getByRole('button', { name: 'Fertig' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: '9 Pasta della Casa' })).toBeNull(),
    );
    await waitFor(() => expect(focused()?.textContent).toMatch(/Pasta della Casa/));
    expect(focused()?.closest('ul')?.getAttribute('aria-label')).toBe('Positionen');
  });

  it('the arrow keys move between the steps and focus the other tab', async () => {
    renderPage();
    const view = await opened();
    const items = within(view).getByRole('tab', { name: /Artikel/ });

    fireEvent.keyDown(items, { key: 'ArrowRight' });

    const address = within(view).getByRole('tab', { name: /Adresse/ });
    await waitFor(() => expect(focused()).toBe(address));
    expect(address.getAttribute('aria-selected')).toBe('true');
  });

  it('„Ändern: Adresse“ opens the address step with the focus on the street', async () => {
    renderPage();
    const view = await opened();

    fireEvent.click(within(view).getByRole('button', { name: 'Ändern: Adresse' }));

    await within(view).findByRole('heading', { name: 'Adresse ändern' });
    await waitFor(() =>
      expect(focused()).toBe(within(view).getByRole('combobox', { name: /Straße/ })),
    );
  });
});
