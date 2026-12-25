import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveRegions, useAnnouncer } from '../../announcer';
import { Shell } from '../../Shell';
import {
  deferred,
  rawReply,
  stubOperatorServer,
  type OperatorServerDouble,
  type Reply,
} from '../../../test/operator-server-double';
import { alertText, describedText, recordLiveEntries } from '../../../test/operator-screens';
import type { AppArea } from '../types';
import { customersArea } from './area';

// Von der Kundenseite in den Betrieb eines Restaurants (ADR 0075 Punkt 1 und Nachtrag 2026-12-14): Knopf, erneute
// Code-Abfrage, dann ein Formular, das der Browser selbst an den Restaurant-Namen abschickt. Das Einmal-Ticket steht nur
// in dessen verstecktem Feld und verschwindet mit ihm; weder Ticket noch Code stehen in Adresse, Verlauf, Titel,
// Browser-Speicher, Konsole oder einer Ansage (Regel 8). jsdom kann kein Formular abschicken, deshalb ist `submit`
// ersetzt und hält fest, was hinausginge. Namen, Kennungen, Codes und Tickets sind erfunden.

const ALPHA = '7e57e57e-0000-4000-8000-0000000000a1';
const NAME_ALPHA = 'Testrestaurant Alpha (erfunden)';
const CUSTOMER_ALPHA = {
  entry: 'complete',
  tenant_id: ALPHA,
  name: NAME_ALPHA,
  created_at: '2026-11-03T09:00:00.000Z',
};
const CUSTOMER_PATH = `/api/operator/customers/${ALPHA}`;
const ACCESS_PATH = `${CUSTOMER_PATH}/access`;
const CODE = '246810';
// 43 Zeichen, erkennbar kein Zufallswert.
const TICKET = `erfundenes-Ticket_${'0'.repeat(25)}`;
const REDEEM_URL = 'https://app.flovu.test/api/staff-access/redeem';

const json = (status: number, body: unknown): Reply => rawReply(status, JSON.stringify(body));
const TICKET_BODY = JSON.stringify({ ticket: TICKET, redeem_url: REDEEM_URL });
const TICKET_REPLY: Reply = rawReply(200, TICKET_BODY);
const WRONG_CODE = json(422, { error: 'wrong_code' });

const VISIBLE: AppArea = { ...customersArea, visible: true };

function App({ onSessionLost }: { readonly onSessionLost: () => void }) {
  const announcer = useAnnouncer();
  return (
    <>
      <Shell
        focusHeading={false}
        onSignedOut={() => undefined}
        onSessionLost={onSessionLost}
        shout={announcer.shout}
        areas={[VISIBLE]}
      />
      <LiveRegions announcer={announcer} />
    </>
  );
}

// Was ein abgeschicktes Formular enthielt, festgehalten im Moment des Abschickens.
interface Submitted {
  readonly method: string;
  readonly action: string;
  readonly encoding: string;
  readonly fields: readonly (readonly [string, string, string])[];
  readonly inDocument: boolean;
  readonly visibleText: string;
}

function recordSubmits(): Submitted[] {
  const submitted: Submitted[] = [];
  vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (
    this: HTMLFormElement,
  ) {
    submitted.push({
      method: this.method,
      action: this.action,
      encoding: this.enctype,
      fields: [...this.querySelectorAll('input, button, select, textarea')].map((field) => [
        field.getAttribute('type') ?? '',
        field.getAttribute('name') ?? '',
        field instanceof HTMLInputElement ? field.value : '',
      ]),
      inDocument: this.isConnected,
      visibleText: document.body.textContent ?? '',
    });
  });
  return submitted;
}

interface Opened {
  readonly server: OperatorServerDouble;
  readonly submitted: Submitted[];
  readonly sessionLost: ReturnType<typeof vi.fn<() => void>>;
  readonly view: ReturnType<typeof render>;
}

function open(access: Reply, customer: unknown = { customer: CUSTOMER_ALPHA, can_enter: true }) {
  const submitted = recordSubmits();
  const server = stubOperatorServer({ session: 200 });
  server.gets.set(CUSTOMER_PATH, json(200, customer));
  server.posts.set(ACCESS_PATH, access);
  const sessionLost = vi.fn<() => void>();
  const view = render(<App onSessionLost={sessionLost} />);
  return { server, submitted, sessionLost, view };
}

const main = () => within(screen.getByRole('main'));
const enterButton = (): HTMLElement => main().getByRole('button', { name: 'In den Betrieb gehen' });
const codeForm = (): HTMLElement | null => screen.queryByRole('form', { name: 'Code bestätigen' });

function formOf(): ReturnType<typeof within> {
  return within(screen.getByRole('form', { name: 'Code bestätigen' }));
}

function codeField(): HTMLInputElement {
  const field = formOf().getByRole('textbox', { name: 'Code' });
  if (!(field instanceof HTMLInputElement)) throw new Error('Code ist kein Eingabefeld');
  return field;
}

async function askForCode(access: Reply): Promise<Opened> {
  const opened = open(access);
  await main().findByText(NAME_ALPHA);
  fireEvent.click(enterButton());
  return opened;
}

function send(code: string): void {
  fireEvent.change(codeField(), { target: { value: code } });
  fireEvent.click(formOf().getByRole('button', { name: 'Betrieb öffnen' }));
}

// Formulare mit einem Ticket, die noch im Dokument stehen.
const ticketForms = (): Element[] =>
  [...document.querySelectorAll('form')].filter((form) => form.querySelector('[name="ticket"]'));

beforeEach(() => {
  window.history.replaceState(null, '', `/kunden/${ALPHA}`);
  document.title = '';
});

describe('the way into the restaurant on the customer page', () => {
  it('is there only when the server offers it', async () => {
    const offered = open(TICKET_REPLY);
    await main().findByText(NAME_ALPHA);
    const section = main().getByRole('region', { name: 'Betrieb' });
    expect(within(section).getByRole('heading', { level: 2, name: 'Betrieb' })).toBeTruthy();
    expect(within(section).getByRole('button', { name: 'In den Betrieb gehen' })).toBeTruthy();
    expect(codeForm()).toBeNull();
    offered.view.unmount();

    const plain = open(TICKET_REPLY, { customer: CUSTOMER_ALPHA });
    await main().findByText(NAME_ALPHA);
    expect(main().queryByRole('heading', { name: 'Betrieb' })).toBeNull();
    expect(main().queryByRole('button', { name: 'In den Betrieb gehen' })).toBeNull();
    expect(plain.server.to('POST', ACCESS_PATH)).toHaveLength(0);
  });

  it('asks for the code first, in a field made for it, and moves the focus there', async () => {
    const { server } = await askForCode(TICKET_REPLY);

    const field = codeField();
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute('inputmode')).toBe('numeric');
    expect(field.getAttribute('autocomplete')).toBe('one-time-code');
    expect(describedText(field)).toContain('6 Ziffern aus der Authenticator-App');
    expect(field.value).toBe('');
    expect(formOf().getByRole('button', { name: 'Betrieb öffnen' }).getAttribute('type')).toBe(
      'submit',
    );
    expect(server.to('POST', ACCESS_PATH)).toHaveLength(0);
  });

  it('closes on request, forgets the code and returns the focus to the button', async () => {
    const { server } = await askForCode(TICKET_REPLY);
    fireEvent.change(codeField(), { target: { value: CODE } });

    fireEvent.click(formOf().getByRole('button', { name: 'Abbrechen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verwerfen' }));

    expect(codeForm()).toBeNull();
    expect(document.activeElement).toBe(enterButton());
    fireEvent.click(enterButton());
    expect(codeField().value).toBe('');
    expect(server.to('POST', ACCESS_PATH)).toHaveLength(0);
  });
});

describe('checking the code before it is sent', () => {
  it.each([
    ['nothing', '', 'Code fehlt.'],
    ['only spaces', '   ', 'Code fehlt.'],
    ['too few digits', '24681', 'Der Code hat 6 Ziffern.'],
    ['too many digits', '2468101', 'Der Code hat 6 Ziffern.'],
    ['a letter', '24681a', 'Der Code hat 6 Ziffern.'],
  ])('names the problem at the field for %s and asks nobody', async (_label, code, problem) => {
    const { server, submitted } = await askForCode(TICKET_REPLY);

    send(code);

    const field = codeField();
    expect(describedText(field)).toContain(problem);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field);
    expect(server.to('POST', ACCESS_PATH)).toHaveLength(0);
    expect(submitted).toEqual([]);
  });

  it('sends the code as JSON, without the spaces of the authenticator app', async () => {
    const { server, submitted } = await askForCode(TICKET_REPLY);

    send(' 246 810 ');

    await waitFor(() => expect(submitted).toHaveLength(1));
    const [request, ...more] = server.to('POST', ACCESS_PATH);
    expect(more).toEqual([]);
    expect(JSON.parse(request?.body ?? '')).toEqual({ code: CODE });
    expect(request?.headers.get('content-type')).toBe('application/json');
    expect(request?.credentials).toBe('same-origin');
  });

  it('says that it is checking and sends a double click once', async () => {
    const answer = deferred();
    const { server, submitted } = await askForCode(answer);

    send(CODE);
    const busy = await formOf().findByRole('button', { name: 'Wird geprüft …' });
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(busy);
    fireEvent.click(busy);

    expect(server.to('POST', ACCESS_PATH)).toHaveLength(1);
    await act(async () => answer.resolve(rawReply(200, '{}')));
    await main().findByText('Server nicht erreichbar.');
    expect(server.to('POST', ACCESS_PATH)).toHaveLength(1);
    expect(submitted).toEqual([]);
  });

  it('sends two clicks in the same moment once', async () => {
    const { server, submitted } = await askForCode(TICKET_REPLY);
    fireEvent.change(codeField(), { target: { value: CODE } });
    const button = formOf().getByRole('button', { name: 'Betrieb öffnen' });

    // Beide Klicks vor dem nächsten Zeichnen.
    act(() => {
      button.click();
      button.click();
    });

    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(server.to('POST', ACCESS_PATH)).toHaveLength(1);
  });
});

describe('a ticket from the server', () => {
  it('goes out in one form that the browser sends itself, and the form is gone afterwards', async () => {
    const { submitted } = await askForCode(TICKET_REPLY);

    send(CODE);

    expect(await main().findByText('Die Restaurant-App wird geöffnet.')).toBeTruthy();
    // Der Fokus steht auf der Meldung, mit dem Ausweg, falls die Restaurant-App nicht kommt; der Knopf bleibt da.
    // Er folgt in einem Effekt, also nach dem Text.
    expect(codeForm()).toBeNull();
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe(
        'Die Restaurant-App wird geöffnet.Kommt sie nicht, lade diese Seite neu.',
      ),
    );
    expect(enterButton()).toBeTruthy();
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({
      method: 'post',
      action: REDEEM_URL,
      encoding: 'application/x-www-form-urlencoded',
      fields: [['hidden', 'ticket', TICKET]],
      inDocument: true,
    });
    expect(submitted[0]?.visibleText).not.toContain(TICKET);
    await waitFor(() => expect(ticketForms()).toEqual([]));
    expect(document.documentElement.outerHTML).not.toContain(TICKET);
  });
});

// Der Browser meldet ein gesperrtes Formular nur als Ereignis; `submit` selbst wirft nicht.
function reportBlockedForm(directive = 'form-action'): void {
  const event = new Event('securitypolicyviolation', { bubbles: true });
  Object.defineProperty(event, 'effectiveDirective', { value: directive });
  act(() => void document.dispatchEvent(event));
}

describe('a form that the browser does not send', () => {
  it('is shown as a failure with the way out, not as an opening app', async () => {
    const { submitted } = await askForCode(TICKET_REPLY);
    send(CODE);
    await main().findByText('Die Restaurant-App wird geöffnet.');
    expect(submitted).toHaveLength(1);

    reportBlockedForm('img-src');
    expect(main().getByText('Die Restaurant-App wird geöffnet.')).toBeTruthy();

    reportBlockedForm();
    expect(main().getByText('Der Betrieb lässt sich gerade nicht öffnen.')).toBeTruthy();
    expect(main().queryByText('Die Restaurant-App wird geöffnet.')).toBeNull();
    expect(document.activeElement?.textContent).toBe(
      'Der Betrieb lässt sich gerade nicht öffnen.Lade diese Seite neu.',
    );
    expect(enterButton()).toBeTruthy();
  });
});

describe('the app in strict mode', () => {
  it('asks once and sends the ticket once', async () => {
    const submitted = recordSubmits();
    const server = stubOperatorServer({ session: 200 });
    server.gets.set(CUSTOMER_PATH, json(200, { customer: CUSTOMER_ALPHA, can_enter: true }));
    server.posts.set(ACCESS_PATH, TICKET_REPLY);
    render(
      <StrictMode>
        <App onSessionLost={() => undefined} />
      </StrictMode>,
    );
    await main().findByText(NAME_ALPHA);
    fireEvent.click(enterButton());

    send(CODE);

    expect(await main().findByText('Die Restaurant-App wird geöffnet.')).toBeTruthy();
    expect(submitted).toHaveLength(1);
    expect(server.to('POST', ACCESS_PATH)).toHaveLength(1);
  });
});

describe('a ticket that arrives too late', () => {
  it('is dropped when the form was closed meanwhile', async () => {
    const answer = deferred();
    const { submitted } = await askForCode(answer);
    send(CODE);
    await formOf().findByRole('button', { name: 'Wird geprüft …' });
    const live = recordLiveEntries();

    fireEvent.click(formOf().getByRole('button', { name: 'Abbrechen' }));
    await act(async () => answer.resolve(rawReply(200, TICKET_BODY)));

    expect(submitted).toEqual([]);
    expect(codeForm()).toBeNull();
    expect(main().queryByText('Die Restaurant-App wird geöffnet.')).toBeNull();
    expect(live().filter((entry) => entry.alert)).toEqual([]);
    expect(document.documentElement.outerHTML).not.toContain(TICKET);
  });

  it('is dropped when the page is gone meanwhile', async () => {
    const answer = deferred();
    const { submitted } = await askForCode(answer);
    send(CODE);
    await formOf().findByRole('button', { name: 'Wird geprüft …' });
    const live = recordLiveEntries();

    fireEvent.click(screen.getByRole('link', { name: 'Alle Kunden' }));
    await act(async () => answer.resolve(rawReply(200, TICKET_BODY)));

    expect(submitted).toEqual([]);
    expect(live().filter((entry) => entry.alert && !entry.text.includes('Kundenliste'))).toEqual(
      [],
    );
  });
});

describe('an answer without a ticket', () => {
  it('says that the code is wrong, empties the field and asks for the next one', async () => {
    const live = recordLiveEntries();
    const { server, submitted } = await askForCode(WRONG_CODE);

    send(CODE);

    expect(await main().findByText('Code stimmt nicht.')).toBeTruthy();
    expect(
      main().getByText(
        'Jeder Code gilt nur einmal. Nimm den nächsten. Fünf falsche Codes in Folge sperren das Konto.',
      ),
    ).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(codeField()));
    expect(codeField().value).toBe('');
    // Anders als bei der Anmeldung ist klar, welche Angabe falsch war: Das Feld trägt es bis zum nächsten Tippen.
    expect(codeField().getAttribute('aria-invalid')).toBe('true');
    // Angesagt über die dauerhafte Region; die sichtbare Meldung trägt selbst keine Live-Rolle.
    await waitFor(() =>
      expect(
        live()
          .filter((entry) => entry.alert)
          .map((entry) => entry.text),
      ).toEqual([
        'Code stimmt nicht. Jeder Code gilt nur einmal. Nimm den nächsten. Fünf falsche Codes in Folge sperren das Konto.',
      ]),
    );
    expect(main().queryByRole('alert')).toBeNull();
    expect(submitted).toEqual([]);

    // Eine neue Beanstandung am Feld ersetzt die alte Meldung, statt danebenzustehen.
    send('');
    expect(describedText(codeField())).toContain('Code fehlt.');
    expect(main().queryByText('Code stimmt nicht.')).toBeNull();
    fireEvent.change(codeField(), { target: { value: '1' } });
    expect(codeField().getAttribute('aria-invalid')).toBeNull();

    // Mit dem nächsten Code geht es weiter.
    server.posts.set(ACCESS_PATH, TICKET_REPLY);
    send('135790');
    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(main().queryByText('Code stimmt nicht.')).toBeNull();
    expect(server.to('POST', ACCESS_PATH)).toHaveLength(2);
  });

  it('hands an ended session to the app instead of showing a failure', async () => {
    const { submitted, sessionLost } = await askForCode(401);

    send(CODE);

    await waitFor(() => expect(sessionLost).toHaveBeenCalledTimes(1));
    expect(main().queryByText('Server nicht erreichbar.')).toBeNull();
    expect(main().queryByText('Code stimmt nicht.')).toBeNull();
    expect(submitted).toEqual([]);
  });

  // Der Weg ist inzwischen aus, oder das Restaurant wurde gelöscht. Ein weiterer Code hülfe nicht.
  it('closes the form and names the way out when the way is gone', async () => {
    const { submitted } = await askForCode(json(404, { error: 'not_found' }));

    send(CODE);

    expect(await main().findByText('Der Betrieb lässt sich gerade nicht öffnen.')).toBeTruthy();
    expect(codeForm()).toBeNull();
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe(
        'Der Betrieb lässt sich gerade nicht öffnen.Lade diese Seite neu.',
      ),
    );
    expect(submitted).toEqual([]);
  });

  it.each<[string, Reply]>([
    ['no network', 'network-error'],
    ['a server error', 500],
    ['a server whose key does not fit', json(503, { error: 'unavailable' })],
    ['an answer that is no JSON', rawReply(200, '<html>')],
    ['an answer without a ticket', json(200, { redeem_url: REDEEM_URL })],
    ['a ticket in another form', json(200, { ticket: 'erfunden', redeem_url: REDEEM_URL })],
    ['a script as address', json(200, { ticket: TICKET, redeem_url: 'javascript:void(0)' })],
    ['an address without a host', json(200, { ticket: TICKET, redeem_url: '/erfunden' })],
  ])('says that the server is out of reach for %s and sends no form', async (_label, reply) => {
    const { submitted } = await askForCode(reply);

    send(CODE);

    expect(await main().findByText('Server nicht erreichbar.')).toBeTruthy();
    expect(main().getByText('Bitte später mit einem neuen Code versuchen.')).toBeTruthy();
    // Ob der Server den Code schon verbraucht hat, ist offen; es geht mit einem neuen weiter.
    expect(codeField().value).toBe('');
    expect(document.activeElement).toBe(codeField());
    expect(main().queryByRole('alert')).toBeNull();
    await waitFor(() => expect(alertText()).toContain('Server nicht erreichbar.'));
    expect(submitted).toEqual([]);
    expect(document.documentElement.outerHTML).not.toContain(TICKET);
  });
});

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;

describe('traces of the way into the restaurant', () => {
  it.each<[string, Reply, string]>([
    ['a ticket', TICKET_REPLY, 'Die Restaurant-App wird geöffnet.'],
    ['a wrong code', WRONG_CODE, 'Code stimmt nicht.'],
    ['no network', 'network-error', 'Server nicht erreichbar.'],
    [
      'a ticket with an unusable address',
      json(200, { ticket: TICKET, redeem_url: 'javascript:void(0)' }),
      'Server nicht erreichbar.',
    ],
  ])('leaves neither ticket nor code anywhere after %s', async (_label, reply, outcome) => {
    const said: unknown[] = [];
    for (const method of CONSOLE_METHODS) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void said.push(...args));
    }
    const stored = vi.spyOn(Storage.prototype, 'setItem');
    const moves = [vi.spyOn(window.history, 'pushState'), vi.spyOn(window.history, 'replaceState')];
    const live = recordLiveEntries();
    const startUrl = window.location.href;
    await askForCode(reply);

    send(CODE);
    expect(await main().findByText(outcome)).toBeTruthy();

    expect(window.location.href).toBe(startUrl);
    expect(stored).not.toHaveBeenCalled();
    expect(localStorage.length + sessionStorage.length).toBe(0);
    const places = {
      address: vi
        .mocked(fetch)
        .mock.calls.map(([input]) => (input instanceof Request ? input.url : String(input)))
        .join(' '),
      history: JSON.stringify([window.history.state, moves.flatMap((spy) => spy.mock.calls)]),
      title: document.title,
      console: said
        .map((arg) => (arg instanceof Error ? `${arg.message} ${arg.stack ?? ''}` : String(arg)))
        .join('\n'),
      live: live()
        .map((entry) => entry.text)
        .join('\n'),
      text: document.body.textContent ?? '',
    };
    for (const [place, text] of Object.entries(places)) {
      expect(text, place).not.toContain(TICKET);
      expect(text, place).not.toContain(CODE);
      if (place === 'live' || place === 'title') expect(text, place).not.toContain(NAME_ALPHA);
    }
  });
});
