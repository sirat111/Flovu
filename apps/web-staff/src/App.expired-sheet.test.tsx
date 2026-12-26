import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OwnerStaffApi } from './api/owner-staff';
import { App } from './App';
import {
  ALEX,
  emptyOrdersApi,
  fakeAuth,
  newOrderApi,
  openDraftWithItem,
  OWNER,
  sessionOf,
  signInWithPin,
  type FakeAuth,
} from './area/area.test-support';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';
import { ownerApis } from './owner/owner-area.test-support';
import { OwnerPages } from './owner/OwnerPages';
import { OWNER_PATH, ownerAreaEntry, pathForOwnerView } from './view-url';
import { historySettled } from '../test/history-settle';

// Läuft die Sitzung ab, während ein Blatt offen ist, gehört die Adresse danach zur Anmeldung, nicht mehr zur Seite der
// vorigen Person: Das Blatt nimmt beim Verschwinden seinen Eintrag im Verlauf zurück, und dieser Schritt kommt erst an,
// wenn die Anmeldung schon steht. APIs hereingereicht, erfundene Testdaten.

const PIN = ['1', '3', '5', '7'];
const STAFF_PATH = pathForOwnerView('staff');
const loadOwnerShell = () => Promise.resolve({ default: OwnerPages });

function renderApp(auth: FakeAuth, staff: Partial<OwnerStaffApi> = {}): void {
  const { staffApi } = ownerApis();
  render(
    <App
      api={auth.api}
      ordersApi={emptyOrdersApi}
      newOrderApi={newOrderApi}
      loadOwnerShell={loadOwnerShell}
      ownerStaffApi={{ ...staffApi, ...staff }}
    />,
  );
}

async function openNewPerson(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'Person anlegen' }));
  const sheet = await screen.findByRole('dialog', { name: 'Person anlegen' });
  fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Mia (erfunden)' } });
  return sheet;
}

// Der Server kennt die Sitzung nicht mehr; die App merkt es beim nächsten Blick auf das Fenster.
function expire(auth: FakeAuth): void {
  auth.session = null;
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-erfunden');
  window.history.replaceState(null, '', '/');
});

afterEach(async () => {
  await historySettled();
  window.history.replaceState(null, '', '/');
});

describe('Sitzung läuft bei offenem Blatt ab', () => {
  it('stellt nach der Inhaber-Sitzung die Adresse auf die Anmeldung zurück', async () => {
    window.history.replaceState(ownerAreaEntry(sessionOf(OWNER).signed_in_at), '', STAFF_PATH);
    const auth = fakeAuth(sessionOf(OWNER));
    renderApp(auth);
    await openNewPerson();

    expire(auth);

    await screen.findByRole('heading', { name: 'Inhaber anmelden' });
    await historySettled();
    expect(window.location.pathname).toBe('/');
    expect(window.history.state).toBeNull();
    expect(document.title).toBe('flovu');
    expect(document.activeElement?.textContent).toContain('Bitte neu anmelden.');
  });

  it('ebenso, wenn erst das Speichern es merkt, und die nächste Person landet in ihrer Übersicht', async () => {
    window.history.replaceState(ownerAreaEntry(sessionOf(OWNER).signed_in_at), '', STAFF_PATH);
    const auth = fakeAuth(sessionOf(OWNER));
    renderApp(auth, {
      createPerson: () => {
        auth.session = null;
        return Promise.resolve({ status: 'session_expired' });
      },
    });
    const sheet = await openNewPerson();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Weiter zur PIN' }));

    await screen.findByRole('heading', { name: 'Inhaber anmelden' });
    await historySettled();
    expect(window.location.pathname).toBe('/');

    await signInWithPin(/Inhaber Test/, PIN);
    await screen.findByRole('heading', { level: 1, name: 'Übersicht' });
    await historySettled();
    expect(window.location.pathname).toBe(OWNER_PATH);
  });

  it('stellt auch nach der Annahme-Sitzung die Adresse zurück', async () => {
    const auth = fakeAuth(sessionOf(ALEX));
    renderApp(auth);
    await openDraftWithItem();
    fireEvent.click(screen.getByRole('button', { name: /: Extras und Notiz$/ }));
    await screen.findByRole('dialog');
    expect(window.location.pathname).toBe('/neu');

    expire(auth);

    await screen.findByRole('heading', { name: /Wer arbeitet jetzt/ });
    await historySettled();
    expect(window.location.pathname).toBe('/');
  });
});
