import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReprintDecisionBody, ReprintNotice } from '@fluvo/schemas';
import type { OrderChangedBonApi, ReprintDecisionOutcome } from '../api/order-changed-bon';
import { signalHeldBack } from '../new-order/use-sheet-history';
import { formatCents } from '../orders/format';
import {
  ReprintNoticeDialog,
  reprintDoneText,
  settledElsewhereClosing,
  type CancelOpening,
  type ReprintClosing,
} from './ReprintNoticeDialog';

// Der Pflicht-Hinweis als Baustein (ADR 0022 Punkt 9): Senden mit sichtbarem Fortschritt und gesperrten Knöpfen, nach
// einer unklaren Antwort nur dieselbe Wahl mit demselben Schlüssel, die Wartezeit des Servers, Fokus, wenn ein Knopf
// verschwindet, Escape nur, solange die Sitzung gilt. Die Adresse steht in der Beschreibung, nie in einer Ansage.
// Erfundene Testdaten.

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const ORDER_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000873';
const ADDRESS = 'Umzugsweg (erfunden) 9D, Nordviertel (erfunden)';
const BOTH: ReprintNotice = {
  reason: 'amount_and_address',
  from_total_cents: 2450,
  to_total_cents: 3961,
  notice_seq: 7,
  copies: 'both',
};

function decisionApi(answers: readonly (ReprintDecisionOutcome | 'hold')[]) {
  const queue = [...answers];
  const settles: ((outcome: ReprintDecisionOutcome) => void)[] = [];
  const recordReprintDecision = vi.fn((_id: string, _body: ReprintDecisionBody) => {
    const next = queue.shift() ?? { status: 'recorded' };
    if (next !== 'hold') return Promise.resolve(next);
    return new Promise<ReprintDecisionOutcome>((resolve) => settles.push(resolve));
  });
  const api: OrderChangedBonApi = {
    requestChangedBon: async () => ({ status: 'requested' }),
    recordReprintDecision,
  };
  return {
    api,
    recordReprintDecision,
    settle: (o: ReprintDecisionOutcome) => settles.shift()?.(o),
  };
}

function show(
  api: OrderChangedBonApi,
  options: {
    readonly strict?: boolean;
    readonly notice?: ReprintNotice;
    readonly newAddress?: string | null;
    readonly intro?: string;
  } = {},
) {
  const onDecided = vi.fn((_closing: ReprintClosing) => undefined);
  const onSessionExpired = vi.fn();
  const dialog = (
    <ReprintNoticeDialog
      api={api}
      orderId={ORDER_ID}
      orderNumber="27"
      notice={options.notice ?? BOTH}
      newAddress={options.newAddress === undefined ? ADDRESS : options.newAddress}
      onDecided={onDecided}
      onSessionExpired={onSessionExpired}
      {...(options.intro === undefined ? {} : { intro: options.intro })}
    />
  );
  render(options.strict === true ? <StrictMode>{dialog}</StrictMode> : dialog);
  return { onDecided, onSessionExpired, dialog: screen.getByRole('alertdialog') };
}

function buttonNames(dialog: HTMLElement): string[] {
  return within(dialog)
    .getAllByRole('button')
    .map((button) => (button.textContent ?? '').trim());
}

function button(dialog: HTMLElement, name: string): HTMLElement {
  return within(dialog).getByRole('button', { name });
}

// Der Knopfbereich: Nur er ist beschäftigt, solange eine Wahl unterwegs ist.
function acts(dialog: HTMLElement): HTMLElement {
  const area = dialog.querySelector<HTMLElement>('.confirm__acts');
  if (area === null) throw new Error('test: no button area');
  return area;
}

function saidRegion(dialog: HTMLElement): HTMLElement {
  const region = dialog.querySelector<HTMLElement>('[role="status"]');
  if (region === null) throw new Error('test: no status region');
  return region;
}

// Die Frage hat beim Öffnen den Fokus: Ein versehentliches Enter druckt nicht.
function question(dialog: HTMLElement): HTMLElement {
  const found = within(dialog).getByText(/Fahrer-Bon (neu )?drucken\?/);
  return found;
}

function statusTexts(): string {
  return Array.from(document.querySelectorAll('[role="status"]'))
    .map((region) => region.textContent ?? '')
    .join(' ');
}

describe('ReprintNoticeDialog', () => {
  it('has no extra status region for the question; what changed describes it, the question is read once, with the focus', async () => {
    const { dialog } = show(decisionApi([]).api);

    const described = (dialog.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
    expect(described).toContain(`Adresse: neu ${ADDRESS}`);
    // Die Frage hat den Fokus und wird dabei gelesen; stünde sie auch in der Beschreibung, käme sie zweimal.
    expect(described).not.toContain('Fahrer-Bon neu drucken?');
    await waitFor(() => expect(document.activeElement).toBe(question(dialog)));
    expect(statusTexts()).not.toContain('Fahrer-Bon neu drucken?');
    expect(statusTexts()).not.toContain('Umzugsweg');
  });

  it('while sending: busy, a visible progress text, both choices locked and a tap on the other sends nothing', async () => {
    const decisions = decisionApi(['hold']);
    const { dialog } = show(decisions.api);

    fireEvent.click(button(dialog, 'Fahrer anders informiert'));

    expect(acts(dialog).getAttribute('aria-busy')).toBe('true');
    expect(dialog.getAttribute('aria-busy')).toBeNull();
    expect(dialog.textContent).toContain('Wird protokolliert …');
    // Fortschritt ist kein Fehler: neutraler Stil, nicht rot.
    expect(saidRegion(dialog).className).toBe('confirm__note');
    expect(button(dialog, 'Drucken').getAttribute('aria-disabled')).toBe('true');
    expect(button(dialog, 'Fahrer anders informiert').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button(dialog, 'Drucken'));
    expect(decisions.recordReprintDecision).toHaveBeenCalledTimes(1);
    await act(async () => decisions.settle({ status: 'recorded' }));
  });

  it('„Drucken“ shows its own progress text', () => {
    const { dialog } = show(decisionApi(['hold']).api);

    fireEvent.click(button(dialog, 'Drucken'));

    expect(dialog.textContent).toContain('Wird angefordert …');
  });

  it('the body carries only the choice, the key and the notice it answers', async () => {
    const decisions = decisionApi([]);
    const { dialog } = show(decisions.api);

    fireEvent.click(button(dialog, 'Drucken'));

    await waitFor(() => expect(decisions.recordReprintDecision).toHaveBeenCalledTimes(1));
    const body = decisions.recordReprintDecision.mock.calls[0]?.[1];
    expect(Object.keys(body ?? {}).sort()).toEqual(['decision', 'idempotency_key', 'notice_seq']);
    expect(body?.notice_seq).toBe(7);
  });

  it('not acknowledged yet: it names the step that is missing, nothing is recorded', async () => {
    const decisions = decisionApi([{ status: 'refused', error: 'not_acknowledged' }]);
    const { dialog, onDecided } = show(decisions.api);

    fireEvent.click(button(dialog, 'Drucken'));

    await within(dialog).findByText(
      'Der gedruckte Bon stimmt nicht mehr. Erst in der Übersicht quittieren, dann die Bestellung öffnen und neu drucken.',
    );
    expect(buttonNames(dialog)).toEqual(['Weiter']);
    fireEvent.click(button(dialog, 'Weiter'));
    expect(onDecided).toHaveBeenCalledWith(null, { said: true });
  });

  it('after an unclear answer and then a clear refusal, both ways out are there again', async () => {
    const decisions = decisionApi([
      { status: 'unclear', cause: 'connection' },
      { status: 'refused', error: 'no_printer' },
    ]);
    const { dialog } = show(decisions.api);

    fireEvent.click(button(dialog, 'Drucken'));
    await within(dialog).findByText(/Noch einmal „Drucken“ tippen/);
    fireEvent.click(button(dialog, 'Drucken'));
    await within(dialog).findByText(/Kein Drucker eingerichtet/);

    expect(buttonNames(dialog)).toEqual(['Fahrer anders informiert']);
  });

  it('a notice changed meanwhile: the dialog shows the new state and asks again', async () => {
    const changed: ReprintNotice = {
      reason: 'amount',
      copies: 'both',
      from_total_cents: 2450,
      to_total_cents: 4200,
      notice_seq: 9,
    };
    const decisions = decisionApi([{ status: 'notice_changed', notice: changed }]);
    const { dialog, onDecided } = show(decisions.api);

    fireEvent.click(button(dialog, 'Fahrer anders informiert'));

    await within(dialog).findByText(/inzwischen noch einmal geändert/);
    expect(within(dialog).getByRole('heading').textContent).toContain('42,00');
    expect(buttonNames(dialog)).toEqual(['Drucken', 'Fahrer anders informiert']);
    expect(onDecided).not.toHaveBeenCalled();
    fireEvent.click(button(dialog, 'Fahrer anders informiert'));
    await waitFor(() => expect(onDecided).toHaveBeenCalledWith('driver_informed'));
    expect(decisions.recordReprintDecision.mock.calls[1]?.[1].notice_seq).toBe(9);
  });

  it('no answer for sure, also twice: a way out named by its cause, then „Weiter“ closes as unconfirmed', async () => {
    const { dialog, onDecided } = show(
      decisionApi([
        { status: 'unclear', cause: 'connection' },
        { status: 'unclear', cause: 'server' },
      ]).api,
    );

    fireEvent.click(button(dialog, 'Drucken'));
    await within(dialog).findByText(/Keine Verbindung, Fahrer bitte selbst informieren/);
    fireEvent.click(button(dialog, 'Drucken'));
    await waitFor(() => expect(acts(dialog).getAttribute('aria-busy')).toBeNull());

    // Die zweite Antwort kam vom Server, nicht wegen fehlender Verbindung.
    expect(dialog.textContent).toContain(
      'Keine sichere Antwort vom Server, Fahrer bitte selbst informieren',
    );
    expect(dialog.textContent).not.toContain('Keine Verbindung');
    expect(buttonNames(dialog)).toEqual(['Drucken', 'Weiter']);
    fireEvent.click(button(dialog, 'Weiter'));
    // Mit der Wahl, deren Antwort unklar blieb: Wer den Dialog öffnete, bietet den Bon dann nicht noch einmal an.
    expect(onDecided).toHaveBeenCalledWith('unconfirmed', { said: true, unclear: 'printed' });
  });

  it('unconfirmed has its own words, apart from „surely not recorded“', () => {
    expect(reprintDoneText('unconfirmed')).toBe(
      'Nicht sicher, ob die Wahl angekommen ist. Fahrer bitte selbst informieren.',
    );
    expect(reprintDoneText(null)).toBe(
      'Die Wahl konnte nicht protokolliert werden. Den Fahrer bitte selbst informieren.',
    );
  });

  it('„Weiter“ after a message tells the caller that the outcome was said already', async () => {
    const { dialog, onDecided } = show(decisionApi([{ status: 'not_found' }]).api);
    fireEvent.click(button(dialog, 'Fahrer anders informiert'));

    fireEvent.click(await within(dialog).findByRole('button', { name: 'Weiter' }));

    expect(onDecided).toHaveBeenCalledWith(null, { said: true });
  });

  it('a notice changed meanwhile: asks for the address of the new state, says the new title, focus stays put', async () => {
    const changed: ReprintNotice = {
      reason: 'amount',
      copies: 'both',
      from_total_cents: 2450,
      to_total_cents: 4200,
      notice_seq: 9,
    };
    const onNoticeChanged = vi.fn();
    const { api } = decisionApi([{ status: 'notice_changed', notice: changed }]);
    render(
      <ReprintNoticeDialog
        api={api}
        orderId={ORDER_ID}
        orderNumber="27"
        notice={BOTH}
        newAddress={ADDRESS}
        onDecided={() => undefined}
        onSessionExpired={() => undefined}
        onNoticeChanged={onNoticeChanged}
      />,
    );
    const dialog = screen.getByRole('alertdialog');

    fireEvent.click(button(dialog, 'Fahrer anders informiert'));

    await waitFor(() => expect(onNoticeChanged).toHaveBeenCalledWith(changed));
    expect(saidRegion(screen.getByRole('alertdialog')).className).toBe('confirm__note');
    expect(statusTexts()).toContain('Betrag geändert: von 24,50');
    expect(statusTexts()).toContain('42,00');
    // Ein Fokuswechsel unterbräche die Ansage; der Fokus bleibt, wo er war.
    expect(document.activeElement).toBe(question(dialog));
  });

  it('an address that arrives later joins the description and is said in the dialog; focus stays on the question', async () => {
    const notice: ReprintNotice = { ...BOTH, reason: 'address', copies: 'driver_only' };
    const props = {
      api: decisionApi([]).api,
      orderId: ORDER_ID,
      orderNumber: '27',
      notice,
      onDecided: () => undefined,
      onSessionExpired: () => undefined,
    };
    const view = render(<ReprintNoticeDialog {...props} newAddress={null} />);
    const dialog = screen.getByRole('alertdialog');
    await waitFor(() => expect(document.activeElement).toBe(question(dialog)));

    view.rerender(
      <ReprintNoticeDialog {...props} newAddress={ADDRESS} addressSeq={notice.notice_seq} />,
    );

    const described = (dialog.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
    expect(described).toContain(`neu ${ADDRESS}`);
    // Was dazukam, sagt die Status-Region im Dialog; der Fokus bleibt, damit nichts die Ansage abschneidet.
    expect(saidRegion(dialog).textContent).toContain(`neu ${ADDRESS}`);
    expect(document.activeElement).toBe(question(dialog));
    // Zu sehen ist sie nur einmal: Die Ansage in der Status-Region ist nur für Vorleseprogramme.
    const shown = [...dialog.querySelectorAll('*')].filter(
      (element) =>
        element.children.length === 0 &&
        element.textContent?.includes(ADDRESS) === true &&
        element.closest('.visually-hidden') === null,
    );
    expect(shown).toHaveLength(1);
  });

  it('an address that arrives later for a changed amount only is neither shown nor said', async () => {
    const notice: ReprintNotice = { ...BOTH, reason: 'amount' };
    const props = {
      api: decisionApi([]).api,
      orderId: ORDER_ID,
      orderNumber: '27',
      notice,
      onDecided: () => undefined,
      onSessionExpired: () => undefined,
    };
    const view = render(<ReprintNoticeDialog {...props} newAddress={null} />);
    const dialog = screen.getByRole('alertdialog');
    await waitFor(() => expect(document.activeElement).toBe(question(dialog)));

    view.rerender(
      <ReprintNoticeDialog {...props} newAddress={ADDRESS} addressSeq={notice.notice_seq} />,
    );

    // Die Adresse hat sich nicht geändert: Eine Ansage „Adresse: neu …“ wäre falsch.
    expect(dialog.textContent).not.toContain(ADDRESS);
  });

  it('an address read for another state of the notice is not shown', () => {
    const { dialog } = show(decisionApi([]).api);
    cleanup();
    render(
      <ReprintNoticeDialog
        api={decisionApi([]).api}
        orderId={ORDER_ID}
        orderNumber="27"
        notice={BOTH}
        newAddress={ADDRESS}
        addressSeq={BOTH.notice_seq - 1}
        onDecided={() => undefined}
        onSessionExpired={() => undefined}
      />,
    );

    expect(dialog.isConnected).toBe(false);
    expect(screen.getByRole('alertdialog').textContent).not.toContain('Umzugsweg');
  });

  it('describes itself only with parts that are there', () => {
    const { dialog } = show(decisionApi([]).api, {
      notice: { ...BOTH, reason: 'address', copies: 'driver_only' },
      newAddress: null,
    });

    // Ohne Adresse steht nichts über der Frage: keine Beschreibung, die ins Leere zeigt.
    const ids = (dialog.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
    for (const id of ids) expect(document.getElementById(id)).not.toBeNull();
  });

  it('a printer busy with this order: try again, no word about a note by hand', async () => {
    const { dialog } = show(
      decisionApi([{ status: 'refused', error: 'changed_bon_copy_busy' }]).api,
    );

    fireEvent.click(button(dialog, 'Drucken'));

    await within(dialog).findByText(/druckt gerade/);
    expect(dialog.textContent).not.toContain('von Hand');
  });

  it('„Weiter“ tapped twice closes once', async () => {
    const { dialog, onDecided } = show(
      decisionApi([{ status: 'refused', error: 'nothing_to_decide' }]).api,
    );
    fireEvent.click(button(dialog, 'Fahrer anders informiert'));
    const next = await within(dialog).findByRole('button', { name: 'Weiter' });

    fireEvent.click(next);
    fireEvent.click(next);

    expect(onDecided).toHaveBeenCalledTimes(1);
  });

  it('after an unclear answer only the choice sent first is offered again, with the same key', async () => {
    const decisions = decisionApi([
      { status: 'unclear', cause: 'connection' },
      { status: 'recorded' },
    ]);
    const { dialog, onDecided } = show(decisions.api);

    fireEvent.click(button(dialog, 'Fahrer anders informiert'));

    await within(dialog).findByText(/Noch einmal „Fahrer anders informiert“ tippen/);
    expect(buttonNames(dialog)).toEqual(['Fahrer anders informiert', 'Weiter']);
    fireEvent.click(button(dialog, 'Fahrer anders informiert'));
    await waitFor(() => expect(onDecided).toHaveBeenCalledWith('driver_informed'));
    const keys = decisions.recordReprintDecision.mock.calls.map(([, body]) => body.idempotency_key);
    expect(keys[0]).toBe(keys[1]);
  });

  it('after no printer, a later unclear answer does not bring „Drucken“ back', async () => {
    const decisions = decisionApi([
      { status: 'refused', error: 'no_printer' },
      { status: 'unclear', cause: 'server' },
    ]);
    const { dialog } = show(decisions.api);

    fireEvent.click(button(dialog, 'Drucken'));
    await within(dialog).findByText(/Kein Drucker eingerichtet/);
    fireEvent.click(button(dialog, 'Fahrer anders informiert'));
    await within(dialog).findByText(/Keine sichere Antwort/);

    expect(buttonNames(dialog)).toEqual(['Fahrer anders informiert', 'Weiter']);
  });

  it('opens with focus on the question also in StrictMode, where effects run twice', async () => {
    const { dialog } = show(decisionApi([]).api, { strict: true });

    await waitFor(() => expect(document.activeElement).toBe(question(dialog)));
  });

  // Bewusst nicht auf „Drucken“ wie im Prototyp: Ein versehentliches Enter darf nicht drucken.
  it('opens with focus on the question, not on „Drucken“', async () => {
    const { dialog } = show(decisionApi([]).api);

    await waitFor(() => expect(document.activeElement).toBe(question(dialog)));
    fireEvent.keyDown(document.activeElement ?? dialog, { key: 'Enter' });
    expect(button(dialog, 'Drucken').getAttribute('aria-disabled')).toBeNull();
  });

  it('„Drucken“ carries the printer sign, hidden from screen readers; the other choice is the quieter button', () => {
    const { dialog } = show(decisionApi([]).api);

    const icon = button(dialog, 'Drucken').querySelector('svg');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    const other = button(dialog, 'Fahrer anders informiert');
    expect(other.classList.contains('btn--primary')).toBe(false);
    expect(other.classList.contains('btn--big')).toBe(false);
  });

  it('when both choices go because nothing can be recorded, focus goes to „Weiter“', async () => {
    const { dialog } = show(decisionApi([{ status: 'not_found' }]).api);
    const other = button(dialog, 'Fahrer anders informiert');
    other.focus();

    fireEvent.click(other);

    await within(dialog).findByText(/konnte nicht protokolliert werden/);
    await waitFor(() => expect(document.activeElement).toBe(button(dialog, 'Weiter')));
  });

  it('when „Drucken“ disappears, focus goes to the choice that is left, not to the message read out anyway', async () => {
    const { dialog } = show(decisionApi([{ status: 'refused', error: 'no_printer' }]).api);
    const print = button(dialog, 'Drucken');
    print.focus();

    fireEvent.click(print);

    await within(dialog).findByText(/Kein Drucker eingerichtet/);
    await waitFor(() =>
      expect(document.activeElement).toBe(button(dialog, 'Fahrer anders informiert')),
    );
    expect(saidRegion(dialog).hasAttribute('tabindex')).toBe(false);
  });

  it('honours the wait the server names before another try', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const decisions = decisionApi([{ status: 'in_progress', retryAfterSeconds: 7 }]);
    const { dialog } = show(decisions.api);

    fireEvent.click(button(dialog, 'Drucken'));
    await within(dialog).findByText(/Keine sichere Antwort/);
    expect(dialog.textContent).toContain('in 7 Sekunden');
    expect(button(dialog, 'Drucken').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button(dialog, 'Drucken'));
    expect(decisions.recordReprintDecision).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(7000);
    });
    expect(button(dialog, 'Drucken').getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(button(dialog, 'Drucken'));
    await waitFor(() => expect(decisions.recordReprintDecision).toHaveBeenCalledTimes(2));
  });

  it('too many tries (429): nothing was taken, both choices stay, no way out, the wait holds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const decisions = decisionApi([{ status: 'rate_limited', retryAfterSeconds: 7 }]);
    const { dialog } = show(decisions.api);

    fireEvent.click(button(dialog, 'Drucken'));

    await within(dialog).findByText('Gerade zu viele Anfragen. In 7 Sekunden noch einmal.');
    expect(dialog.textContent).not.toContain('Keine sichere Antwort');
    expect(buttonNames(dialog)).toEqual(['Drucken', 'Fahrer anders informiert']);
    expect(button(dialog, 'Drucken').getAttribute('aria-disabled')).toBe('true');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(7000);
    });
    expect(button(dialog, 'Drucken').getAttribute('aria-disabled')).toBeNull();
  });

  it('a newer notice from the caller after an unclear „Drucken“: both choices again, a new key, the old message gone', async () => {
    const decisions = decisionApi([{ status: 'unclear', cause: 'connection' }, 'hold']);
    const props = {
      api: decisions.api,
      orderId: ORDER_ID,
      orderNumber: '27',
      newAddress: ADDRESS,
      onDecided: () => undefined,
      onSessionExpired: () => undefined,
    };
    const view = render(<ReprintNoticeDialog {...props} notice={BOTH} />);
    const dialog = screen.getByRole('alertdialog');
    fireEvent.click(button(dialog, 'Drucken'));
    await within(dialog).findByText(/Keine Verbindung/);

    view.rerender(
      <ReprintNoticeDialog {...props} notice={{ ...BOTH, notice_seq: BOTH.notice_seq + 4 }} />,
    );

    expect(buttonNames(dialog)).toEqual(['Drucken', 'Fahrer anders informiert']);
    expect(dialog.textContent).not.toContain('Keine Verbindung');
    fireEvent.click(button(dialog, 'Drucken'));
    const keys = decisions.recordReprintDecision.mock.calls.map(([, body]) => body.idempotency_key);
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('Tab stays inside the dialog', () => {
    const { dialog } = show(decisionApi([]).api);
    const last = button(dialog, 'Fahrer anders informiert');
    last.focus();

    fireEvent.keyDown(last, { key: 'Tab' });

    expect(document.activeElement).toBe(button(dialog, 'Drucken'));
  });

  it('Escape is held while the session holds, and let through after it expired', async () => {
    const { dialog } = show(decisionApi([{ status: 'session_expired' }]).api);
    const below = vi.fn();
    window.addEventListener('keydown', below);
    try {
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(below).not.toHaveBeenCalled();

      fireEvent.click(button(dialog, 'Drucken'));
      await waitFor(() => expect(acts(dialog).getAttribute('aria-busy')).toBeNull());
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(below).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', below);
    }
  });

  it('nothing to decide: says it is settled and closes with that, not as a failure', async () => {
    const { dialog, onDecided } = show(
      decisionApi([{ status: 'refused', error: 'nothing_to_decide' }]).api,
    );

    fireEvent.click(button(dialog, 'Fahrer anders informiert'));
    await within(dialog).findByText('Für diese Bestellung ist schon entschieden.');
    fireEvent.click(button(dialog, 'Weiter'));

    // Der Dialog hat es schon angesagt; wer ihn öffnete, sagt es nicht noch einmal.
    expect(onDecided).toHaveBeenCalledWith('nothing_to_decide', { said: true });
  });

  it('in StrictMode the answer still closes the dialog', async () => {
    const { dialog, onDecided } = show(decisionApi([]).api, { strict: true });

    fireEvent.click(button(dialog, 'Fahrer anders informiert'));

    await waitFor(() => expect(onDecided).toHaveBeenCalledWith('driver_informed'));
  });

  it('an error while handling the answer falls back to „no sure answer“ with its way out, never stuck sending', async () => {
    const changed: ReprintNotice = { ...BOTH, notice_seq: 9 };
    render(
      <ReprintNoticeDialog
        api={decisionApi([{ status: 'notice_changed', notice: changed }]).api}
        orderId={ORDER_ID}
        orderNumber="27"
        notice={BOTH}
        newAddress={ADDRESS}
        onDecided={() => undefined}
        onSessionExpired={() => undefined}
        onNoticeChanged={() => {
          throw new Error('test: reload not reachable');
        }}
      />,
    );
    const dialog = screen.getByRole('alertdialog');

    fireEvent.click(button(dialog, 'Drucken'));

    await within(dialog).findByRole('button', { name: 'Weiter' });
    expect(acts(dialog).getAttribute('aria-busy')).toBeNull();
    expect(button(dialog, 'Drucken').getAttribute('aria-disabled')).toBeNull();
  });

  // „Drucken“ fordert an, was der Server aus dem Grund ableitet; der Satz danach nennt genau diese Exemplare.
  it('after „Drucken“ the sentence says the bon is requested, with the copies the reason asks for', () => {
    expect(reprintDoneText('printed')).toBe(
      'Geänderter Bon ist angefordert, zwei Exemplare: Küche und Fahrer.',
    );
    expect(reprintDoneText('printed', 'both')).toBe(
      'Geänderter Bon ist angefordert, zwei Exemplare: Küche und Fahrer.',
    );
    expect(reprintDoneText('printed', 'driver_only')).toBe(
      'Geänderter Bon ist angefordert, ein Exemplar: Fahrer.',
    );
  });

  // Welche Exemplare kamen, sagt die Antwort des Servers; fehlt sie (ältere Antwort), gilt, was der Hinweis nannte.
  it.each(['driver_only', 'both'] as const)(
    '„Drucken“ tells the caller the copies of the answer: %s',
    async (copies) => {
      const other = copies === 'both' ? 'driver_only' : 'both';
      const { dialog, onDecided } = show(decisionApi([{ status: 'recorded', copies }]).api, {
        notice: { ...BOTH, reason: 'address', copies: other },
      });

      fireEvent.click(button(dialog, 'Drucken'));

      await waitFor(() =>
        expect(onDecided).toHaveBeenCalledWith('printed', { said: false, copies }),
      );
    },
  );

  it('„Drucken“ without copies in the answer: the copies the notice named', async () => {
    const { dialog, onDecided } = show(decisionApi([{ status: 'recorded' }]).api, {
      notice: { ...BOTH, reason: 'address', copies: 'driver_only' },
    });

    fireEvent.click(button(dialog, 'Drucken'));

    await waitFor(() =>
      expect(onDecided).toHaveBeenCalledWith('printed', { said: false, copies: 'driver_only' }),
    );
  });

  // Die Frage nennt die Bons, die der Server für „Drucken“ angibt (`copies`), nicht eine Ableitung aus dem Grund.
  it.each([
    ['amount', 'both', 'der Fahrer kassiert bar nach dem Bon. Küchen- und Fahrer-Bon neu drucken?'],
    [
      'amount_and_address',
      'both',
      'der Fahrer kassiert bar nach dem Bon, und auf dem Bon steht noch die alte Adresse. Küchen- und Fahrer-Bon neu drucken?',
    ],
    [
      'order_type_and_amount',
      'both',
      'der Fahrer hat noch keinen Bon. Küchen- und Fahrer-Bon drucken?',
    ],
    ['address', 'driver_only', 'auf dem Bon steht noch die alte Adresse. Fahrer-Bon neu drucken?'],
    [
      'address',
      'both',
      'auf dem Bon steht noch die alte Adresse. Küchen- und Fahrer-Bon neu drucken?',
    ],
    ['order_type', 'driver_only', 'der Fahrer hat noch keinen Bon. Fahrer-Bon drucken?'],
    ['order_type', 'both', 'der Fahrer hat noch keinen Bon. Küchen- und Fahrer-Bon drucken?'],
  ] as const)(
    'the question for the reason %s with %s names the bons that print',
    (reason, copies, tail) => {
      const { dialog } = show(decisionApi([]).api, { notice: { ...BOTH, reason, copies } });

      expect(question(dialog).textContent).toBe(
        `Der Bon für Bestellung 27 ist schon gedruckt, ${tail}`,
      );
    },
  );

  it.each(['printed', 'driver_informed'] as const)(
    'the order was cancelled meanwhile: after %s it says so and closes with nothing recorded',
    async (decision) => {
      const { dialog, onDecided } = show(
        decisionApi([{ status: 'refused', error: 'order_cancelled' }]).api,
      );

      fireEvent.click(
        button(dialog, decision === 'printed' ? 'Drucken' : 'Fahrer anders informiert'),
      );
      await within(dialog).findByText('Bestellung ist storniert.');
      expect(saidRegion(dialog).className).toBe('confirm__note');
      expect(buttonNames(dialog)).toEqual(['Weiter']);
      fireEvent.click(button(dialog, 'Weiter'));

      expect(onDecided).toHaveBeenCalledWith('order_cancelled', { said: true });
    },
  );

  it.each(['printed', 'driver_informed'] as const)(
    'the order was delivered meanwhile: after %s it says it is completed and closes with nothing recorded',
    async (decision) => {
      const { dialog, onDecided } = show(
        decisionApi([{ status: 'refused', error: 'order_ended' }]).api,
      );

      fireEvent.click(
        button(dialog, decision === 'printed' ? 'Drucken' : 'Fahrer anders informiert'),
      );
      await within(dialog).findByText('Bestellung ist abgeschlossen.');
      expect(dialog.textContent).not.toContain('schon entschieden');
      expect(saidRegion(dialog).className).toBe('confirm__note');
      expect(buttonNames(dialog)).toEqual(['Weiter']);
      fireEvent.click(button(dialog, 'Weiter'));

      expect(onDecided).toHaveBeenCalledWith('order_ended', { said: true });
    },
  );

  it('the sentence after closing for a cancelled order', () => {
    expect(reprintDoneText('order_cancelled')).toBe('Bestellung ist storniert.');
  });

  // Schließt der Hinweis, weil das neu gelesene Detail keinen mehr trägt: Was dort steht, nennt der Status.
  it.each([
    ['received', 'Für diese Bestellung ist schon entschieden.'],
    ['cancelled', 'Bestellung ist storniert.'],
    ['delivered', 'Bestellung ist abgeschlossen.'],
    ['handed_over', 'Bestellung ist abgeschlossen.'],
  ] as const)('settled elsewhere with the status %s says: %s', (status, text) => {
    expect(reprintDoneText(settledElsewhereClosing(status))).toBe(text);
  });

  describe('a pickup printed, now a delivery', () => {
    const TYPE: ReprintNotice = {
      ...BOTH,
      reason: 'order_type',
      to_total_cents: 2450,
      copies: 'driver_only',
    };

    it('names the order type, says the driver has no bon yet and lists the new address', () => {
      const { dialog } = show(decisionApi([]).api, { notice: TYPE });

      expect(within(dialog).getByRole('heading').textContent).toBe('Bestellart geändert');
      const lines = Array.from(dialog.querySelectorAll('.reprint__what li')).map(
        (line) => line.textContent,
      );
      expect(lines).toEqual(['Art: jetzt Lieferung', `Adresse: neu ${ADDRESS}`]);
      expect(dialog.textContent).toContain(
        'Der Bon für Bestellung 27 ist schon gedruckt, der Fahrer hat noch keinen Bon. Fahrer-Bon drucken?',
      );
      const described = (dialog.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ');
      expect(described).toContain('Art: jetzt Lieferung');
    });

    it('with a changed amount: names the order type and the amount', () => {
      const { dialog } = show(decisionApi([]).api, {
        notice: { ...TYPE, reason: 'order_type_and_amount', to_total_cents: 2750, copies: 'both' },
      });

      expect(within(dialog).getByRole('heading').textContent).toBe(
        'Bestellart und Betrag geändert',
      );
      const lines = Array.from(dialog.querySelectorAll('.reprint__what li')).map(
        (line) => line.textContent,
      );
      expect(lines[0]).toBe('Art: jetzt Lieferung');
      expect(lines[1]).toContain('Betrag:');
      expect(lines[2]).toBe(`Adresse: neu ${ADDRESS}`);
    });

    it('an address that arrives later is said in the status region of the dialog', async () => {
      const props = {
        api: decisionApi([]).api,
        orderId: ORDER_ID,
        orderNumber: '27',
        notice: TYPE,
        onDecided: () => undefined,
        onSessionExpired: () => undefined,
      };
      const view = render(<ReprintNoticeDialog {...props} newAddress={null} />);
      const dialog = screen.getByRole('alertdialog');
      expect(dialog.textContent).toContain('Art: jetzt Lieferung');

      view.rerender(
        <ReprintNoticeDialog {...props} newAddress={ADDRESS} addressSeq={TYPE.notice_seq} />,
      );

      expect(saidRegion(dialog).textContent).toContain(`Adresse: neu ${ADDRESS}`);
      await waitFor(() => expect(document.activeElement).toBe(question(dialog)));
    });
  });

  describe('its status region', () => {
    it('reads only what changed, not the whole region again', () => {
      const { dialog } = show(decisionApi([]).api);

      expect(saidRegion(dialog).getAttribute('aria-atomic')).toBe('false');
    });

    it('says the intro of the caller once; a later hint comes without it', async () => {
      const intro = 'Adresse von Bestellung 27 nachgetragen.';
      const { dialog } = show(decisionApi([]).api, { intro });
      await waitFor(() => expect(saidRegion(dialog).textContent).toContain(intro));

      act(() => signalHeldBack());

      expect(saidRegion(dialog).textContent?.trim()).toBe(
        'Erst wählen: Drucken oder Fahrer anders informiert.',
      );
    });

    it('after „schon entschieden“ the back gesture names only „Weiter“', async () => {
      const { dialog } = show(decisionApi([{ status: 'refused', error: 'nothing_to_decide' }]).api);
      fireEvent.click(button(dialog, 'Drucken'));
      await within(dialog).findByRole('button', { name: 'Weiter' });

      act(() => signalHeldBack());

      expect(saidRegion(dialog).textContent).toContain('Erst „Weiter“ wählen.');
      expect(saidRegion(dialog).textContent).not.toContain('Erst wählen');
    });

    it('while a choice is on its way the back gesture names no button: „Bitte kurz warten.“', async () => {
      const decisions = decisionApi(['hold']);
      const { dialog } = show(decisions.api);
      fireEvent.click(button(dialog, 'Drucken'));

      act(() => signalHeldBack());

      expect(saidRegion(dialog).textContent).toContain('Bitte kurz warten.');
      expect(saidRegion(dialog).textContent).not.toContain('Erst');
      await act(async () => {
        decisions.settle({ status: 'recorded' });
        await Promise.resolve();
      });
    });

    it('too many tries (429): while the wait holds the back gesture says „Bitte kurz warten.“', async () => {
      const { dialog } = show(decisionApi([{ status: 'rate_limited', retryAfterSeconds: 7 }]).api);
      fireEvent.click(button(dialog, 'Drucken'));
      await within(dialog).findByText(/Gerade zu viele Anfragen/);

      act(() => signalHeldBack());

      expect(saidRegion(dialog).textContent).toContain('Bitte kurz warten.');
      expect(saidRegion(dialog).textContent).not.toContain('Erst');
    });

    it('no sure answer with a wait: the back gesture names only „Weiter“, the one usable button', async () => {
      const { dialog } = show(decisionApi([{ status: 'in_progress', retryAfterSeconds: 7 }]).api);
      fireEvent.click(button(dialog, 'Drucken'));
      await within(dialog).findByRole('button', { name: 'Weiter' });

      act(() => signalHeldBack());

      expect(saidRegion(dialog).textContent).toContain('Erst „Weiter“ wählen.');
    });

    it('after the session expired the back gesture asks for no choice', async () => {
      const { dialog, onSessionExpired } = show(decisionApi([{ status: 'session_expired' }]).api);
      fireEvent.click(button(dialog, 'Drucken'));
      await waitFor(() => expect(onSessionExpired).toHaveBeenCalled());

      act(() => signalHeldBack());

      expect(saidRegion(dialog).textContent).not.toContain('Erst');
    });

    it('while asking, intro and hints stand neutral, not as an error', async () => {
      const intro = 'Adresse von Bestellung 27 nachgetragen.';
      const { dialog } = show(decisionApi([]).api, { intro });
      await waitFor(() => expect(saidRegion(dialog).textContent).toContain(intro));
      expect(saidRegion(dialog).className).toBe('confirm__note');

      act(() => signalHeldBack());

      expect(saidRegion(dialog).className).toBe('confirm__note');
    });

    it('a real error still stands in the error style', async () => {
      const { dialog } = show(decisionApi([{ status: 'not_found' }]).api);

      fireEvent.click(button(dialog, 'Drucken'));

      await within(dialog).findByRole('button', { name: 'Weiter' });
      expect(saidRegion(dialog).className).toBe('confirm__error');
    });
  });

  it('the amount line in the description and a new state said aloud read „von … auf …“, never an arrow', async () => {
    const changed: ReprintNotice = {
      ...BOTH,
      reason: 'amount',
      copies: 'both',
      to_total_cents: 4200,
      notice_seq: 9,
    };
    const { dialog } = show(decisionApi([{ status: 'notice_changed', notice: changed }]).api);
    const describedNow = (dialog.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id))
      .filter((node): node is HTMLElement => node !== null);
    const spoken = (node: HTMLElement) =>
      [...node.querySelectorAll('li')]
        .map((li) =>
          [...li.childNodes]
            .filter(
              (child) =>
                !(child instanceof Element && child.getAttribute('aria-hidden') === 'true'),
            )
            .map((child) => child.textContent ?? '')
            .join(''),
        )
        .join(' ');
    expect(describedNow.map(spoken).join(' ')).toContain(
      `Betrag: von ${formatCents(2450)} auf ${formatCents(3961)}`,
    );

    fireEvent.click(button(dialog, 'Fahrer anders informiert'));

    await waitFor(() => expect(saidRegion(dialog).textContent).toContain('noch einmal geändert'));
    expect(saidRegion(dialog).textContent).toContain(
      `von ${formatCents(2450)} auf ${formatCents(4200)}`,
    );
    expect(saidRegion(dialog).textContent).not.toContain('→');
  });

  it('the amount in the title shows an arrow, and reads as „von … auf …“', () => {
    const { dialog } = show(decisionApi([]).api, { notice: { ...BOTH, reason: 'amount' } });

    expect(within(dialog).getByRole('heading').textContent).toContain('→');
    expect(
      screen.getByRole('alertdialog', {
        name: `Betrag geändert: von ${formatCents(2450)} auf ${formatCents(3961)}`,
      }),
    ).toBe(dialog);
  });

  it('tells the caller while its own choice is on its way', async () => {
    const decisions = decisionApi(['hold']);
    const onSending = vi.fn();
    render(
      <ReprintNoticeDialog
        api={decisions.api}
        orderId={ORDER_ID}
        orderNumber="27"
        notice={BOTH}
        newAddress={ADDRESS}
        onDecided={() => undefined}
        onSessionExpired={() => undefined}
        onSending={onSending}
      />,
    );
    fireEvent.click(button(screen.getByRole('alertdialog'), 'Drucken'));
    expect(onSending.mock.calls).toEqual([[true]]);

    await act(async () => decisions.settle({ status: 'unclear', cause: 'server' }));

    expect(onSending.mock.calls).toEqual([[true], [false]]);
  });

  describe('the third choice „Bestellung stornieren“', () => {
    function withCancel(
      api: OrderChangedBonApi,
      opening: CancelOpening = 'opened',
      blockedReason: string | null = null,
    ) {
      // Der Storno-Weg meldet, ob sein Blatt aufging.
      const onCancelOrder = vi.fn((_trigger: HTMLElement): CancelOpening => opening);
      render(
        <ReprintNoticeDialog
          api={api}
          orderId={ORDER_ID}
          orderNumber="27"
          notice={BOTH}
          newAddress={ADDRESS}
          onDecided={() => undefined}
          onSessionExpired={() => undefined}
          onCancelOrder={onCancelOrder}
          cancelBlockedReason={blockedReason}
        />,
      );
      return { onCancelOrder, dialog: screen.getByRole('alertdialog') };
    }

    it('stands after the two choices where the caller has a way to cancel', () => {
      const { dialog } = withCancel(decisionApi([]).api);

      expect(buttonNames(dialog)).toEqual([
        'Drucken',
        'Fahrer anders informiert',
        'Bestellung stornieren',
      ]);
    });

    it('the back gesture names all three choices', () => {
      const { dialog } = withCancel(decisionApi([]).api);

      act(() => signalHeldBack());

      expect(saidRegion(dialog).textContent?.trim()).toBe(
        'Erst wählen: Drucken, Fahrer anders informiert oder Bestellung stornieren.',
      );
    });

    it('the back gesture does not name it while it is blocked', () => {
      const { dialog } = withCancel(decisionApi([]).api, 'opened', 'Keine Verbindung (erfunden).');

      act(() => signalHeldBack());

      expect(saidRegion(dialog).textContent).toContain(
        'Erst wählen: Drucken oder Fahrer anders informiert.',
      );
      expect(saidRegion(dialog).textContent).not.toContain('Bestellung stornieren');
    });

    it('after an unclear answer only the same choice and „Weiter“ stand, and the back gesture names just them', async () => {
      const decisions = decisionApi([{ status: 'unclear', cause: 'connection' }]);
      const { dialog, onCancelOrder } = withCancel(decisions.api);

      fireEvent.click(button(dialog, 'Fahrer anders informiert'));
      await within(dialog).findByRole('button', { name: 'Weiter' });

      expect(buttonNames(dialog)).toEqual(['Fahrer anders informiert', 'Weiter']);
      expect(onCancelOrder).not.toHaveBeenCalled();
      act(() => signalHeldBack());
      expect(saidRegion(dialog).textContent).toContain(
        'Noch einmal „Fahrer anders informiert“ tippen oder „Weiter“.',
      );
      expect(saidRegion(dialog).textContent).not.toContain('Erst wählen');
    });

    it('after an unclear answer the back gesture is only heard: the same request already stands there', async () => {
      const decisions = decisionApi([{ status: 'unclear', cause: 'connection' }]);
      const { dialog } = withCancel(decisions.api);
      fireEvent.click(button(dialog, 'Drucken'));
      await within(dialog).findByRole('button', { name: 'Weiter' });

      act(() => signalHeldBack());

      const gesture = within(saidRegion(dialog)).getByText(
        'Noch einmal „Drucken“ tippen oder „Weiter“.',
      );
      expect(gesture.className).toBe('visually-hidden');
    });

    it('the waiting hint of the back gesture goes away once the wait is over, without a new announcement', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { dialog } = withCancel(
        decisionApi([{ status: 'rate_limited', retryAfterSeconds: 1 }]).api,
      );
      fireEvent.click(button(dialog, 'Drucken'));
      await within(dialog).findByText(/Gerade zu viele Anfragen/);
      const before = saidRegion(dialog).textContent ?? '';
      act(() => signalHeldBack());
      expect(saidRegion(dialog).textContent).toContain(
        'Bitte kurz warten oder Bestellung stornieren.',
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(button(dialog, 'Drucken').getAttribute('aria-disabled')).toBeNull();
      expect(saidRegion(dialog).textContent).toBe(before);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(saidRegion(dialog).textContent).toBe(before);
    });

    it('the waiting hint of the back gesture goes away once the choice on its way is answered', async () => {
      const decisions = decisionApi(['hold']);
      const { dialog } = withCancel(decisions.api);
      fireEvent.click(button(dialog, 'Drucken'));
      act(() => signalHeldBack());
      expect(saidRegion(dialog).textContent).toContain('Bitte kurz warten.');

      await act(async () => {
        decisions.settle({ status: 'refused', error: 'changed_bon_copy_busy' });
        await Promise.resolve();
      });

      await waitFor(() =>
        expect(button(dialog, 'Drucken').getAttribute('aria-disabled')).toBeNull(),
      );
      expect(saidRegion(dialog).textContent).not.toContain('Bitte kurz warten');
    });

    it('after an unclear answer while the server makes it wait, „Erst „Weiter“ wählen.“ is shown, not only heard', async () => {
      const { dialog } = withCancel(
        decisionApi([{ status: 'in_progress', retryAfterSeconds: 7 }]).api,
      );
      fireEvent.click(button(dialog, 'Drucken'));
      await within(dialog).findByRole('button', { name: 'Weiter' });

      act(() => signalHeldBack());

      const gesture = within(saidRegion(dialog)).getByText('Erst „Weiter“ wählen.');
      expect(gesture.className).not.toBe('visually-hidden');
    });

    it('after an unclear answer to „Drucken“ the back gesture asks to tap „Drucken“ again or „Weiter“', async () => {
      const decisions = decisionApi([{ status: 'unclear', cause: 'server' }]);
      const { dialog } = withCancel(decisions.api);

      fireEvent.click(button(dialog, 'Drucken'));
      await within(dialog).findByRole('button', { name: 'Weiter' });

      act(() => signalHeldBack());
      expect(saidRegion(dialog).textContent).toContain(
        'Noch einmal „Drucken“ tippen oder „Weiter“.',
      );
    });

    it('is not there without a way to cancel', () => {
      const { dialog } = show(decisionApi([]).api);

      expect(buttonNames(dialog)).not.toContain('Bestellung stornieren');
    });

    it('hands over to the cancel path once, also on a double tap, without recording a choice', () => {
      const decisions = decisionApi([]);
      const { dialog, onCancelOrder } = withCancel(decisions.api);
      const cancel = button(dialog, 'Bestellung stornieren');

      fireEvent.click(cancel);
      fireEvent.click(cancel);

      expect(onCancelOrder).toHaveBeenCalledTimes(1);
      expect(onCancelOrder).toHaveBeenCalledWith(cancel);
      expect(decisions.recordReprintDecision).not.toHaveBeenCalled();
    });

    it('a command is running: the notice says „Bitte warten“, stays, and a later tap tries again', () => {
      const { dialog, onCancelOrder } = withCancel(decisionApi([]).api, 'busy');

      fireEvent.click(button(dialog, 'Bestellung stornieren'));

      expect(saidRegion(dialog).textContent).toContain('Bitte warten, ein Befehl läuft.');
      expect(screen.getByRole('alertdialog')).toBe(dialog);
      fireEvent.click(button(dialog, 'Bestellung stornieren'));
      expect(onCancelOrder).toHaveBeenCalledTimes(2);
    });

    it('blocked by the connection: a later tap tries again', () => {
      const { dialog, onCancelOrder } = withCancel(decisionApi([]).api, 'blocked');

      fireEvent.click(button(dialog, 'Bestellung stornieren'));
      fireEvent.click(button(dialog, 'Bestellung stornieren'));

      expect(onCancelOrder).toHaveBeenCalledTimes(2);
      expect(button(dialog, 'Bestellung stornieren').getAttribute('aria-disabled')).toBeNull();
    });

    it('too many tries (429) for a choice: cancelling is another command and stays usable', async () => {
      const { dialog, onCancelOrder } = withCancel(
        decisionApi([{ status: 'rate_limited', retryAfterSeconds: 7 }]).api,
      );
      fireEvent.click(button(dialog, 'Drucken'));
      await within(dialog).findByText(/Gerade zu viele Anfragen/);

      expect(button(dialog, 'Bestellung stornieren').getAttribute('aria-disabled')).toBeNull();
      act(() => signalHeldBack());
      expect(saidRegion(dialog).textContent).toContain(
        'Bitte kurz warten oder Bestellung stornieren.',
      );
      expect(saidRegion(dialog).textContent).not.toContain('Erst wählen');
      fireEvent.click(button(dialog, 'Bestellung stornieren'));
      expect(onCancelOrder).toHaveBeenCalledTimes(1);
    });

    it('is locked while a choice is on its way', () => {
      const decisions = decisionApi(['hold']);
      const { dialog, onCancelOrder } = withCancel(decisions.api);

      fireEvent.click(button(dialog, 'Drucken'));
      fireEvent.click(button(dialog, 'Bestellung stornieren'));

      expect(button(dialog, 'Bestellung stornieren').getAttribute('aria-disabled')).toBe('true');
      expect(onCancelOrder).not.toHaveBeenCalled();
    });
  });
});
