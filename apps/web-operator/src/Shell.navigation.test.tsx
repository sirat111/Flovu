import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveRegions, useAnnouncer } from './announcer';
import type { AppArea } from './areas';
import { OperatorApp } from './OperatorApp';
import { Shell } from './Shell';
import { SIGN_OUT_PATH, stubOperatorServer } from '../test/operator-server-double';
import {
  findSignInForm,
  findSignOutButton,
  recordLiveEntries,
  signInThroughForm,
} from '../test/operator-screens';

// Seitenleiste und Seitenwechsel der Hülle: Jeder Bereich hat eine eigene Adresse, gewechselt wird ohne Neuladen,
// Neuladen und Zurück im Browser halten die Seite (ADR 0071: nichts im Browser-Speicher). Die Bereiche hier sind
// erfundene Probe-Bereiche, damit der Test nicht vom Inhalt echter Bereiche abhängt.

function ProbeIcon() {
  return <svg className="icon" aria-hidden="true" focusable="false" />;
}

function probeArea(id: string, label: string, visible = true): AppArea {
  return {
    id,
    path: `/${id}`,
    label,
    icon: ProbeIcon,
    visible,
    Page: () => <p>Inhalt von {label}</p>,
  };
}

const PROBE_ONE = probeArea('probe-eins', 'Probe eins');
const PROBE_TWO = probeArea('probe-zwei', 'Probe zwei');
const PROBE_HIDDEN = probeArea('probe-verborgen', 'Probe verborgen', false);
const PROBES: readonly AppArea[] = [PROBE_ONE, PROBE_TWO, PROBE_HIDDEN];

// Hülle mit den dauerhaften Live-Regionen, wie sie die App zusammensetzt.
function ShellWithAnnouncer({
  areas,
  onSignedOut = () => undefined,
}: {
  readonly areas?: readonly AppArea[];
  readonly onSignedOut?: () => void;
}) {
  const announcer = useAnnouncer();
  return (
    <>
      <Shell
        focusHeading={false}
        onSignedOut={onSignedOut}
        shout={announcer.shout}
        {...(areas === undefined ? {} : { areas })}
      />
      <LiveRegions announcer={announcer} />
    </>
  );
}

function startAt(path: string): void {
  window.history.replaceState(null, '', path);
}

function areaNav(): HTMLElement {
  return screen.getByRole('navigation', { name: 'Bereiche' });
}

function areaLink(label: string): HTMLElement {
  return within(areaNav()).getByRole('link', { name: label });
}

beforeEach(() => {
  startAt('/');
});

describe('side navigation', () => {
  it('lists only the visible areas, each as a link to its own path', () => {
    render(<ShellWithAnnouncer areas={PROBES} />);

    const links = within(areaNav()).getAllByRole('link');
    expect(links.map((link) => link.textContent?.trim())).toEqual(['Probe eins', 'Probe zwei']);
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/probe-eins', '/probe-zwei']);
    expect(within(areaNav()).queryByRole('link', { name: 'Probe verborgen' })).toBeNull();
  });

  it('shows no side navigation while every area is hidden, but the sign-out button in the header', () => {
    render(<ShellWithAnnouncer areas={[PROBE_HIDDEN]} />);

    expect(screen.queryByRole('navigation', { name: 'Bereiche' })).toBeNull();
    expect(
      within(screen.getByRole('banner')).getByRole('button', { name: 'Abmelden' }),
    ).toBeTruthy();
  });

  it('shows the customers area in the side navigation of the real list, and the sign-out button in the header', () => {
    stubOperatorServer({ session: 200 });
    render(<ShellWithAnnouncer />);

    expect(areaLink('Kunden').getAttribute('aria-current')).toBe('page');
    expect(
      within(screen.getByRole('banner')).getByRole('button', { name: 'Abmelden' }),
    ).toBeTruthy();
  });

  it('keeps the empty state on the start page while no area is visible', () => {
    render(<ShellWithAnnouncer areas={[PROBE_HIDDEN]} />);

    expect(screen.getByText('Hier entsteht die Kundenübersicht.')).toBeTruthy();
  });

  it('shows the customer list as the start page of the real list, not the empty state', () => {
    stubOperatorServer({ session: 200 });
    render(<ShellWithAnnouncer />);

    expect(screen.getByRole('heading', { level: 1, name: 'Kunden' })).toBeTruthy();
    expect(screen.queryByText('Hier entsteht die Kundenübersicht.')).toBeNull();
  });

  it('keeps signing out in the page header, not in the side navigation', async () => {
    const server = stubOperatorServer({ signOut: 204 });
    const onSignedOut = vi.fn();
    startAt('/probe-zwei');
    render(<ShellWithAnnouncer areas={PROBES} onSignedOut={onSignedOut} />);

    expect(within(areaNav()).queryByRole('button')).toBeNull();
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Abmelden' }));

    await waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
    expect(server.to('POST', SIGN_OUT_PATH)).toHaveLength(1);
  });
});

describe('switching pages', () => {
  it('shows the first visible area on the start page and marks it as current', () => {
    render(<ShellWithAnnouncer areas={PROBES} />);

    expect(screen.getByText('Inhalt von Probe eins')).toBeTruthy();
    expect(areaLink('Probe eins').getAttribute('aria-current')).toBe('page');
    expect(areaLink('Probe zwei').getAttribute('aria-current')).toBeNull();
  });

  it('changes page and path on a click without reloading the page', () => {
    render(<ShellWithAnnouncer areas={PROBES} />);
    const nav = areaNav();

    // `false`: Der Klick wurde abgefangen, der Browser lädt die Seite nicht neu.
    const notPrevented = fireEvent.click(areaLink('Probe zwei'));

    expect(notPrevented).toBe(false);
    expect(window.location.pathname).toBe('/probe-zwei');
    expect(screen.getByText('Inhalt von Probe zwei')).toBeTruthy();
    expect(screen.queryByText('Inhalt von Probe eins')).toBeNull();
    // Dieselbe Seitenleiste: nichts wurde neu aufgebaut.
    expect(areaNav()).toBe(nav);
  });

  it('moves aria-current to the chosen area', () => {
    render(<ShellWithAnnouncer areas={PROBES} />);

    fireEvent.click(areaLink('Probe zwei'));

    expect(areaLink('Probe zwei').getAttribute('aria-current')).toBe('page');
    expect(areaLink('Probe eins').getAttribute('aria-current')).toBeNull();
  });

  it('restores the previous page when the browser goes back', async () => {
    startAt('/probe-eins');
    render(<ShellWithAnnouncer areas={PROBES} />);
    fireEvent.click(areaLink('Probe zwei'));
    expect(window.location.pathname).toBe('/probe-zwei');

    act(() => window.history.back());

    await waitFor(() => expect(screen.getByText('Inhalt von Probe eins')).toBeTruthy());
    expect(window.location.pathname).toBe('/probe-eins');
    expect(areaLink('Probe eins').getAttribute('aria-current')).toBe('page');
    expect(screen.queryByText('Inhalt von Probe zwei')).toBeNull();
  });

  it('names the first visible area in the address of the start page, without a new history entry or focus jump', () => {
    const historyLength = window.history.length;
    render(<ShellWithAnnouncer areas={PROBES} />);

    expect(window.location.pathname).toBe('/probe-eins');
    expect(window.history.length).toBe(historyLength);
    expect(document.activeElement).toBe(document.body);
    expect(screen.getByText('Inhalt von Probe eins')).toBeTruthy();
  });

  it('keeps the start page address while no area is visible', () => {
    render(<ShellWithAnnouncer areas={[PROBE_HIDDEN]} />);

    expect(window.location.pathname).toBe('/');
  });

  it('names the customer list in the address of the start page with the real list', () => {
    stubOperatorServer({ session: 200 });
    render(<ShellWithAnnouncer />);

    expect(window.location.pathname).toBe('/kunden');
  });

  it('shows the same page for a path with a trailing slash', () => {
    startAt('/probe-zwei/');
    render(<ShellWithAnnouncer areas={PROBES} />);

    expect(screen.getByText('Inhalt von Probe zwei')).toBeTruthy();
    expect(areaLink('Probe zwei').getAttribute('aria-current')).toBe('page');
    expect(document.activeElement).toBe(document.body);
  });

  it('shows the page of the current path right away, as after a reload', () => {
    startAt('/probe-zwei');
    render(<ShellWithAnnouncer areas={PROBES} />);

    expect(screen.getByText('Inhalt von Probe zwei')).toBeTruthy();
    expect(areaLink('Probe zwei').getAttribute('aria-current')).toBe('page');
  });

  it('touches no browser storage while switching pages', async () => {
    const storageCalls = [
      vi.spyOn(Storage.prototype, 'getItem'),
      vi.spyOn(Storage.prototype, 'setItem'),
      vi.spyOn(Storage.prototype, 'removeItem'),
      vi.spyOn(Storage.prototype, 'clear'),
    ];
    const databases = vi.fn();
    vi.stubGlobal('indexedDB', { open: databases });
    render(<ShellWithAnnouncer areas={PROBES} />);

    fireEvent.click(areaLink('Probe zwei'));
    act(() => window.history.back());
    await waitFor(() => expect(screen.getByText('Inhalt von Probe eins')).toBeTruthy());

    for (const spy of storageCalls) expect(spy).not.toHaveBeenCalled();
    expect(databases).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});

describe('unknown path', () => {
  it('shows a calm not-found state with a link to the start page', () => {
    startAt('/gibt-es-nicht');
    render(<ShellWithAnnouncer areas={PROBES} />);

    const main = screen.getByRole('main');
    expect(within(main).getByRole('heading', { name: 'Seite nicht gefunden' })).toBeTruthy();
    expect(within(main).queryByRole('alert')).toBeNull();
    const home = within(main).getByRole('link', { name: /Startseite/ });
    expect(home.getAttribute('href')).toBe('/');
    expect(within(areaNav()).queryByRole('link', { current: 'page' })).toBeNull();
  });

  it('leads back to the start page from the not-found state', () => {
    startAt('/gibt-es-nicht');
    render(<ShellWithAnnouncer areas={PROBES} />);

    fireEvent.click(within(screen.getByRole('main')).getByRole('link', { name: /Startseite/ }));

    // Die Startseite ist der erste sichtbare Bereich; die Adresse nennt ihn.
    expect(window.location.pathname).toBe('/probe-eins');
    expect(screen.getByText('Inhalt von Probe eins')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Seite nicht gefunden' })).toBeNull();
  });

  it('shows the not-found state on the path of a hidden area', () => {
    startAt('/probe-verborgen');
    render(<ShellWithAnnouncer areas={PROBES} />);

    expect(screen.getByRole('heading', { name: 'Seite nicht gefunden' })).toBeTruthy();
    expect(screen.queryByText('Inhalt von Probe verborgen')).toBeNull();
  });

  it('shows the not-found state with the real list as well', () => {
    startAt('/gibt-es-nicht');
    render(<ShellWithAnnouncer />);

    expect(screen.getByRole('heading', { name: 'Seite nicht gefunden' })).toBeTruthy();
  });
});

describe('focus, announcement and title after a page switch', () => {
  it('moves focus to the main heading of the new page', () => {
    render(<ShellWithAnnouncer areas={PROBES} />);

    fireEvent.click(areaLink('Probe zwei'));

    const heading = screen.getByRole('heading', { level: 1, name: 'Probe zwei' });
    expect(document.activeElement).toBe(heading);
    expect(heading.getAttribute('tabindex')).toBe('-1');
  });

  it('leaves the announcement of the new page to the focused heading, without a second one', async () => {
    render(<ShellWithAnnouncer areas={PROBES} />);
    const said = recordLiveEntries();

    fireEvent.click(areaLink('Probe zwei'));
    await act(async () => undefined);

    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 1, name: 'Probe zwei' }),
    );
    expect(said()).toEqual([]);
  });

  it('moves focus to the main heading of the page restored by the browser going back', async () => {
    startAt('/probe-eins');
    render(<ShellWithAnnouncer areas={PROBES} />);
    fireEvent.click(areaLink('Probe zwei'));

    act(() => window.history.back());

    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { level: 1, name: 'Probe eins' }),
      ),
    );
  });

  it('does not take the focus on the first page shown after a reload', () => {
    startAt('/probe-zwei');
    render(<ShellWithAnnouncer areas={PROBES} />);

    expect(document.activeElement).toBe(document.body);
  });

  it('names the area in the document title', () => {
    startAt('/probe-eins');
    render(<ShellWithAnnouncer areas={PROBES} />);
    expect(document.title).toContain('Probe eins');

    fireEvent.click(areaLink('Probe zwei'));

    expect(document.title).toContain('Probe zwei');
    expect(document.title).not.toContain('Probe eins');
  });

  it('names the not-found state in the document title', () => {
    startAt('/gibt-es-nicht');
    render(<ShellWithAnnouncer areas={PROBES} />);

    expect(document.title).toContain('Seite nicht gefunden');
  });

  it('announces a sign-in without naming a page', async () => {
    stubOperatorServer({ session: 401, signIn: 204 });
    render(<OperatorApp />);
    await findSignInForm();
    const said = recordLiveEntries();

    await signInThroughForm();

    await findSignOutButton();
    await waitFor(() => expect(said().map((entry) => entry.text)).toContain('Angemeldet.'));
    expect(said().some((entry) => entry.text.includes('Betreiber-Bereich'))).toBe(false);
  });

  it('keeps the page title once the whole app shows the shell', async () => {
    stubOperatorServer({ session: 200 });
    startAt('/gibt-es-nicht');
    render(<OperatorApp />);

    await findSignOutButton();
    await waitFor(() => expect(document.title).toContain('Seite nicht gefunden'));
  });
});
