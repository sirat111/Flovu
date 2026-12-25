import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pressBack } from '../test/unsaved-app';
import {
  guardLeaving,
  HomePath,
  Link,
  navigate,
  replacePath,
  usePathname,
  type LeaveGuard,
} from './router';

// Der Link-Baustein fängt nur den einfachen Linksklick ab. Alles, womit die Person ausdrücklich etwas anderes will
// (neuer Tab, neues Fenster, Mitteltaste, ein eigenes Ziel), bleibt dem Browser.

function renderLinks() {
  render(
    <>
      <Link to="/probe-eins">Probe eins</Link>
      <Link to="/probe-zwei">Probe zwei</Link>
      <Link to="/probe-drei" target="_blank">
        Probe drei
      </Link>
    </>,
  );
  return {
    one: screen.getByRole('link', { name: 'Probe eins' }),
    two: screen.getByRole('link', { name: 'Probe zwei' }),
    three: screen.getByRole('link', { name: 'Probe drei' }),
  };
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('link', () => {
  it('points at its path', () => {
    const { one } = renderLinks();

    expect(one.getAttribute('href')).toBe('/probe-eins');
  });

  it('takes over a plain left click and changes the path without reloading', () => {
    const { one } = renderLinks();
    const historyLength = window.history.length;

    const notPrevented = fireEvent.click(one, { button: 0 });

    expect(notPrevented).toBe(false);
    expect(window.location.pathname).toBe('/probe-eins');
    expect(window.history.length).toBe(historyLength + 1);
  });

  it.each([
    ['ctrl', { ctrlKey: true }],
    ['meta', { metaKey: true }],
    ['shift', { shiftKey: true }],
    ['alt', { altKey: true }],
    ['middle button', { button: 1 }],
  ] as const)('leaves a %s click to the browser', (_name, modifier) => {
    const { one, two } = renderLinks();
    // Zuerst ein einfacher Klick: Der Baustein fängt also ab, nur eben nicht den mit Zusatz.
    fireEvent.click(one, { button: 0 });
    expect(window.location.pathname).toBe('/probe-eins');

    const notPrevented = fireEvent.click(two, { button: 0, ...modifier });

    expect(notPrevented).toBe(true);
    expect(window.location.pathname).toBe('/probe-eins');
  });

  it('leaves a link with its own target to the browser', () => {
    const { one, three } = renderLinks();
    fireEvent.click(one, { button: 0 });
    expect(window.location.pathname).toBe('/probe-eins');

    const notPrevented = fireEvent.click(three, { button: 0 });

    expect(notPrevented).toBe(true);
    expect(window.location.pathname).toBe('/probe-eins');
  });

  it.each([
    ['a path starting with two slashes', '//fremd.example/probe'],
    ['an address with a scheme', 'https://fremd.example/probe'],
    ['a relative path', 'probe-vier'],
    ['a path with a backslash', '/\\fremd.example'],
    ['a path with a query', '/probe-vier?suche=1'],
    ['a path with a fragment', '/probe-vier#oben'],
    ['a path with a tab', '/\t/fremd.example'],
    ['a path with a line feed', '/\n/fremd.example'],
    ['a path with a carriage return', '/\r/fremd.example'],
    ['a path with a space', '/ /fremd.example'],
    ['a path with a null character', '/\u0000/fremd.example'],
    ['a path with a delete character', '/\u007f/fremd.example'],
  ])('leaves %s to the browser', (_name, to) => {
    const { one } = renderLinks();
    fireEvent.click(one, { button: 0 });
    render(<Link to={to}>Fremd</Link>);

    const notPrevented = fireEvent.click(screen.getByRole('link', { name: 'Fremd' }), {
      button: 0,
    });

    expect(notPrevented).toBe(true);
    expect(window.location.pathname).toBe('/probe-eins');
  });

  it('leaves a download link to the browser', () => {
    const { one } = renderLinks();
    fireEvent.click(one, { button: 0 });
    render(
      <Link to="/probe-datei" download>
        Datei
      </Link>,
    );

    const notPrevented = fireEvent.click(screen.getByRole('link', { name: 'Datei' }), {
      button: 0,
    });

    expect(notPrevented).toBe(true);
    expect(window.location.pathname).toBe('/probe-eins');
  });
});

describe('navigate', () => {
  it.each([
    '//fremd.example/probe',
    'https://fremd.example/probe',
    'probe-vier',
    '/\\fremd.example',
    '/probe-vier?suche=1',
    '/probe-vier#oben',
    '/\t/fremd.example',
    '/\n/fremd.example',
    '/\r/fremd.example',
    '/ /fremd.example',
    '/\u0000/fremd.example',
    '/\u007f/fremd.example',
  ])('ignores %j', (to) => {
    const historyLength = window.history.length;

    navigate(to);

    expect(window.location.pathname).toBe('/');
    expect(window.history.length).toBe(historyLength);
  });

  it('adds no history entry for the address already shown', () => {
    window.history.replaceState(null, '', '/probe-eins');
    const historyLength = window.history.length;

    navigate('/probe-eins');

    expect(window.history.length).toBe(historyLength);
  });

  it('accepts a nested path with an id', () => {
    const historyLength = window.history.length;

    navigate('/probe-kunden/0b7e2c1a-6f3d-4c55-9a8e-2d4f6b1c9e70');

    expect(window.location.pathname).toBe('/probe-kunden/0b7e2c1a-6f3d-4c55-9a8e-2d4f6b1c9e70');
    expect(window.history.length).toBe(historyLength + 1);
  });

  it.each([
    ['a trailing slash', '/probe-eins/', '/probe-eins'],
    ['an encoded character', '/probe-%C3%A4', '/probe-ä'],
  ])('adds no history entry for the page already shown with %s', (_name, shown, to) => {
    window.history.replaceState(null, '', shown);
    const historyLength = window.history.length;

    navigate(to);

    expect(window.history.length).toBe(historyLength);
  });

  it('leaves an address with a query or fragment for the plain path', () => {
    window.history.replaceState(null, '', '/probe-eins?suche=1#oben');
    const historyLength = window.history.length;

    navigate('/probe-eins');

    expect(window.location.pathname).toBe('/probe-eins');
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('');
    expect(window.history.length).toBe(historyLength + 1);
  });
});

describe('link to the start page', () => {
  it('adds no history entry when the start page is the page already shown', () => {
    window.history.replaceState(null, '', '/probe-eins');
    const historyLength = window.history.length;
    render(
      <HomePath path="/probe-eins">
        <Link to="/">Startseite</Link>
      </HomePath>,
    );

    const notPrevented = fireEvent.click(screen.getByRole('link', { name: 'Startseite' }), {
      button: 0,
    });

    expect(notPrevented).toBe(false);
    expect(window.location.pathname).toBe('/probe-eins');
    expect(window.history.length).toBe(historyLength);
  });

  it('goes straight to the path of the start page in one history entry', () => {
    window.history.replaceState(null, '', '/probe-zwei');
    const historyLength = window.history.length;
    render(
      <HomePath path="/probe-eins">
        <Link to="/">Startseite</Link>
      </HomePath>,
    );

    fireEvent.click(screen.getByRole('link', { name: 'Startseite' }), { button: 0 });

    expect(window.location.pathname).toBe('/probe-eins');
    expect(window.history.length).toBe(historyLength + 1);
  });
});

describe('a page that must not be left without asking', () => {
  function Path() {
    return <p data-testid="path">{usePathname()}</p>;
  }
  const drawn = (): string | null => screen.getByTestId('path').textContent;

  let release: (() => void) | undefined;
  afterEach(() => release?.());

  // Zeigt `/probe-zwei` mit `/probe-eins` davor im Verlauf; `later` holt den angehaltenen Wechsel nach.
  function guarded(blocks = true) {
    navigate('/probe-eins');
    navigate('/probe-zwei');
    render(<Path />);
    const ask = vi.fn<LeaveGuard['ask']>();
    release = guardLeaving({ blocks: () => blocks, ask });
    const later = (): void => act(() => ask.mock.lastCall?.[0]());
    return { ask, later };
  }

  it('holds a page change until it is allowed', () => {
    const { ask, later } = guarded();
    act(() => navigate('/probe-drei'));

    expect(window.location.pathname).toBe('/probe-zwei');
    expect(ask).toHaveBeenCalledTimes(1);
    later();
    expect(window.location.pathname).toBe('/probe-drei');
    expect(drawn()).toBe('/probe-drei');
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('puts the address back after the back button and never draws the other page', async () => {
    const { ask, later } = guarded();
    const length = window.history.length;
    await pressBack();

    expect(window.location.pathname).toBe('/probe-zwei');
    expect(drawn()).toBe('/probe-zwei');
    expect(window.history.length).toBe(length);
    expect(ask).toHaveBeenCalledTimes(1);

    // Erlaubt: genau die Seite, zu der es gehen sollte, ohne ein zweites Mal zu fragen.
    later();
    await vi.waitFor(() => expect(drawn()).toBe('/probe-eins'));
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('forgets an allowed step back when the pages are gone before it happens', async () => {
    const { later } = guarded();
    await pressBack();
    later();
    // Etwa das Ende der Sitzung: Der erlaubte Schritt kommt an, wenn niemand mehr zuhört.
    cleanup();
    await vi.waitFor(() => expect(window.location.pathname).toBe('/probe-eins'));
    release?.();

    const { ask } = guarded();
    await pressBack();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(drawn()).toBe('/probe-zwei');
  });

  it('does not hold the app itself when it replaces the address', () => {
    const { ask } = guarded();
    act(() => replacePath('/probe-drei'));

    expect(drawn()).toBe('/probe-drei');
    expect(ask).not.toHaveBeenCalled();
  });

  it('does not ask for the address already shown', () => {
    const { ask } = guarded();
    act(() => navigate('/probe-zwei'));

    expect(ask).not.toHaveBeenCalled();
  });

  it('changes pages as usual when nothing would be lost, and after the guard is gone', async () => {
    const { ask } = guarded(false);
    act(() => navigate('/probe-drei'));
    expect(drawn()).toBe('/probe-drei');
    await pressBack();
    expect(drawn()).toBe('/probe-zwei');
    expect(ask).not.toHaveBeenCalled();

    release?.();
    release = guardLeaving({ blocks: () => true, ask });
    release();
    act(() => navigate('/probe-drei'));
    expect(drawn()).toBe('/probe-drei');
    expect(ask).not.toHaveBeenCalled();
  });
});
