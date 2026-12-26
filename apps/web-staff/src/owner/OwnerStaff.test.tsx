import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { DeviceKind, StaffDevice, StaffPerson } from '@fluvo/schemas';
import type {
  CreatePersonOutcome,
  DeviceCommandOutcome,
  OwnerStaffApi,
  PersonCommandOutcome,
  RegisterDeviceOutcome,
} from '../api/owner-staff';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { renderForPendingEffects } from '../../test/pending-effects';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { OwnerStaff } from './OwnerStaff';

// Inhaberbereich, Seite „Mitarbeiter und Geräte“ (Prototyp inhaber-mitarbeiter, ADR 0025, ADR 0026). Personen
// anlegen, PIN setzen, deaktivieren; Geräte einrichten und sperren. Der Inhaber selbst bleibt aktiv und bekommt
// hier keinen neuen Code. Eine PIN steht nie im Bild. API hereingereicht, ein Server im Speicher, erfundene
// Testdaten.

const OWNER = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const JANA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000002';
const LEA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000003';
const NEW_PERSON = '0a0a0a0a-0a0a-4a0a-8a0a-000000000099';
const TABLET = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const PHONE = '0b0b0b0b-0b0b-4b0b-8b0b-000000000002';
const OLD = '0b0b0b0b-0b0b-4b0b-8b0b-000000000003';
const NEW_DEVICE = '0b0b0b0b-0b0b-4b0b-8b0b-000000000099';
const CODE = 'erfundener-geraete-code-0000000000000000000';

const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';

function startPeople(): StaffPerson[] {
  return [
    { id: OWNER, display_name: 'Sven (erfunden)', role: 'owner', active: true, has_pin: true },
    { id: JANA, display_name: 'Jana (erfunden)', role: 'annahme', active: true, has_pin: false },
    { id: LEA, display_name: 'Lea (erfunden)', role: 'annahme', active: false, has_pin: true },
  ];
}

function startDevices(): StaffDevice[] {
  return [
    {
      id: TABLET,
      kind: 'annahme_tablet',
      label: 'Tablet Tresen (erfunden)',
      registered_at: '2026-10-02T08:00:00.000Z',
      revoked_at: null,
      current: false,
    },
    {
      id: PHONE,
      kind: 'owner_phone',
      label: null,
      registered_at: '2026-10-02T09:00:00.000Z',
      revoked_at: null,
      current: true,
    },
    {
      id: OLD,
      kind: 'annahme_tablet',
      label: 'Theke alt (erfunden)',
      registered_at: '2026-09-20T08:00:00.000Z',
      revoked_at: '2026-10-05T10:00:00.000Z',
      current: false,
    },
  ];
}

interface FakeOptions {
  readonly create?: () => CreatePersonOutcome | undefined;
  readonly deactivate?: () => PersonCommandOutcome;
  readonly revoke?: () => DeviceCommandOutcome;
  readonly register?: () => RegisterDeviceOutcome;
  readonly people?: () => Awaited<ReturnType<OwnerStaffApi['listPeople']>>;
}

// Ein Server im Speicher: ohne Sondervorgabe nimmt er die Änderung an, die Listen zeigen danach seinen Stand.
function fakeApi(options: FakeOptions = {}) {
  const state = { people: startPeople(), devices: startDevices() };
  const calls = {
    people: 0,
    devices: 0,
    create: [] as { name: string; key: string }[],
    pin: [] as { userId: string; pin: string }[],
    deactivate: [] as string[],
    revoke: [] as string[],
    register: [] as { kind: DeviceKind; label: string | undefined; key: string }[],
  };
  const api: OwnerStaffApi = {
    listPeople: () => {
      calls.people += 1;
      return Promise.resolve(options.people?.() ?? { status: 'ok', people: state.people });
    },
    listDevices: () => {
      calls.devices += 1;
      return Promise.resolve({ status: 'ok', devices: state.devices });
    },
    createPerson: (name, key) => {
      calls.create.push({ name, key });
      const special = options.create?.();
      if (special !== undefined) return Promise.resolve(special);
      state.people = [
        ...state.people,
        { id: NEW_PERSON, display_name: name, role: 'annahme', active: true, has_pin: false },
      ];
      return Promise.resolve({ status: 'ok', userId: NEW_PERSON });
    },
    setPin: (userId, pin) => {
      calls.pin.push({ userId, pin });
      state.people = state.people.map((p) => (p.id === userId ? { ...p, has_pin: true } : p));
      return Promise.resolve({ status: 'ok' });
    },
    deactivate: (userId) => {
      calls.deactivate.push(userId);
      const special = options.deactivate?.();
      if (special !== undefined) return Promise.resolve(special);
      state.people = state.people.map((p) => (p.id === userId ? { ...p, active: false } : p));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    revokeDevice: (deviceId) => {
      calls.revoke.push(deviceId);
      const special = options.revoke?.();
      if (special !== undefined) return Promise.resolve(special);
      state.devices = state.devices.map((d) =>
        d.id === deviceId ? { ...d, revoked_at: '2026-11-09T10:00:00.000Z' } : d,
      );
      return Promise.resolve({ status: 'ok', changed: true });
    },
    registerDevice: (kind, label, key) => {
      calls.register.push({ kind, label, key });
      const special = options.register?.();
      if (special !== undefined) return Promise.resolve(special);
      state.devices = [
        ...state.devices,
        {
          id: NEW_DEVICE,
          kind,
          label: label ?? null,
          registered_at: '2026-11-09T10:00:00.000Z',
          revoked_at: null,
          current: false,
        },
      ];
      return Promise.resolve({ status: 'ok', deviceId: NEW_DEVICE, code: CODE });
    },
  };
  return { api, calls, state };
}

function renderPage(fake = fakeApi(), connection: ConnectionStatus = 'online') {
  const onSessionExpired = vi.fn();
  const onSheetChange = vi.fn();
  const element = (status: ConnectionStatus) => (
    <WorkHoldsProvider value={createWorkHolds()}>
      <OwnerStaff
        api={fake.api}
        connection={status}
        timezone="Europe/Berlin"
        onSessionExpired={onSessionExpired}
        onSheetChange={onSheetChange}
      />
    </WorkHoldsProvider>
  );
  const view = render(element(connection));
  return {
    ...fake,
    onSessionExpired,
    onSheetChange,
    rerender: (status: ConnectionStatus) => view.rerender(element(status)),
  };
}

function personRow(name: string): HTMLElement {
  const row = screen.getByText(name).closest('li');
  if (row === null) throw new Error(`no row for ${name}`);
  return row;
}

async function loaded() {
  await screen.findByText('Jana (erfunden)');
}

function pressDigits(dialog: HTMLElement, digits: string) {
  for (const digit of digits) {
    fireEvent.click(within(dialog).getByRole('button', { name: digit }));
  }
}

describe('OwnerStaff', () => {
  it('shows people and devices; the owner and deactivated people offer nothing to change', async () => {
    renderPage();
    expect(document.activeElement).toBe(
      await screen.findByRole('heading', { level: 1, name: 'Mitarbeiter und Geräte' }),
    );
    await loaded();

    const owner = personRow('Sven (erfunden)');
    expect(within(owner).getByText(/Inhaber/)).toBeTruthy();
    expect(within(owner).queryByRole('button')).toBeNull();

    const jana = personRow('Jana (erfunden)');
    expect(within(jana).getByText('keine PIN')).toBeTruthy();
    expect(within(jana).getByRole('button', { name: 'PIN neu: Jana (erfunden)' })).toBeTruthy();
    expect(
      within(jana).getByRole('button', { name: 'Deaktivieren: Jana (erfunden)' }),
    ).toBeTruthy();

    const lea = personRow('Lea (erfunden)');
    expect(within(lea).getByText(/Deaktiviert/)).toBeTruthy();
    expect(within(lea).queryByRole('button')).toBeNull();

    const tablet = personRow('Tablet Tresen (erfunden)');
    expect(within(tablet).getByText(/Annahme-Tablet/)).toBeTruthy();
    expect(
      within(tablet).getByRole('button', { name: 'Sperren: Tablet Tresen (erfunden)' }),
    ).toBeTruthy();

    // Ohne Namen trägt das Gerät den Namen seiner Art; das eigene Gerät lässt sich hier nicht sperren.
    const phone = personRow('Inhaber-Handy');
    expect(within(phone).getByText(/Dieses Gerät/)).toBeTruthy();
    expect(within(phone).queryByRole('button')).toBeNull();

    const old = personRow('Theke alt (erfunden)');
    expect(within(old).getByText('Gesperrt')).toBeTruthy();
    expect(within(old).queryByRole('button')).toBeNull();
  });

  it('creates a person, then sets a PIN of 4 to 6 digits that never shows on screen', async () => {
    const page = renderPage();
    await loaded();

    fireEvent.click(screen.getByRole('button', { name: 'Person anlegen' }));
    const create = screen.getByRole('dialog', { name: 'Person anlegen' });
    const name = within(create).getByLabelText('Name');
    expect(document.activeElement).toBe(name);
    expect(page.onSheetChange).toHaveBeenLastCalledWith(true);

    fireEvent.click(within(create).getByRole('button', { name: 'Weiter zur PIN' }));
    expect(within(create).getByText('Bitte einen Namen eingeben.')).toBeTruthy();
    expect(page.calls.create).toEqual([]);

    fireEvent.change(name, { target: { value: '  Mehmet (erfunden)  ' } });
    fireEvent.click(within(create).getByRole('button', { name: 'Weiter zur PIN' }));

    const pinSheet = await screen.findByRole('dialog', {
      name: 'Neue PIN für Mehmet (erfunden)',
    });
    expect(page.calls.create.map((c) => c.name)).toEqual(['Mehmet (erfunden)']);

    pressDigits(pinSheet, '471');
    fireEvent.click(within(pinSheet).getByRole('button', { name: 'Setzen' }));
    expect(within(pinSheet).getByText('Mindestens 4 Ziffern.')).toBeTruthy();
    expect(page.calls.pin).toEqual([]);

    // Mehr als 6 Ziffern nimmt das Feld nicht.
    pressDigits(pinSheet, '15926');
    fireEvent.click(within(pinSheet).getByRole('button', { name: 'Setzen' }));
    await waitFor(() => expect(page.calls.pin).toEqual([{ userId: NEW_PERSON, pin: '471159' }]));
    expect(document.body.textContent).not.toContain('471159');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getAllByText('PIN für Mehmet (erfunden) gesetzt.').length).toBeGreaterThan(0);
    expect(within(personRow('Mehmet (erfunden)')).getByText(/PIN gesetzt/)).toBeTruthy();
  });

  it('sets a new PIN for an existing person with the keyboard digits too', async () => {
    const page = renderPage();
    await loaded();
    const trigger = within(personRow('Jana (erfunden)')).getByRole('button', {
      name: 'PIN neu: Jana (erfunden)',
    });
    fireEvent.click(trigger);
    const pinSheet = screen.getByRole('dialog', { name: 'Neue PIN für Jana (erfunden)' });
    for (const key of ['2', '5', '8', '0']) fireEvent.keyDown(document, { key });
    fireEvent.keyDown(document, { key: 'Backspace' });
    fireEvent.keyDown(document, { key: '1' });
    fireEvent.click(within(pinSheet).getByRole('button', { name: 'Setzen' }));
    await waitFor(() => expect(page.calls.pin).toEqual([{ userId: JANA, pin: '2581' }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(
      within(personRow('Jana (erfunden)')).getByRole('button', {
        name: 'PIN neu: Jana (erfunden)',
      }),
    );
  });

  it('asks before deactivating; cancelling changes nothing, confirming deactivates', async () => {
    const page = renderPage();
    await loaded();
    const trigger = within(personRow('Jana (erfunden)')).getByRole('button', {
      name: 'Deaktivieren: Jana (erfunden)',
    });

    fireEvent.click(trigger);
    let ask = screen.getByRole('dialog', { name: 'Jana (erfunden) deaktivieren?' });
    expect(within(ask).getByText(/kann sich nicht mehr anmelden/)).toBeTruthy();
    expect(within(ask).getByText(/gelöscht wird nichts/)).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(page.calls.deactivate).toEqual([]);

    fireEvent.click(trigger);
    ask = screen.getByRole('dialog', { name: 'Jana (erfunden) deaktivieren?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Deaktivieren' }));
    await waitFor(() => expect(page.calls.deactivate).toEqual([JANA]));
    await waitFor(() =>
      expect(within(personRow('Jana (erfunden)')).getByText(/Deaktiviert/)).toBeTruthy(),
    );
    expect(screen.getAllByText('Jana (erfunden) ist deaktiviert.').length).toBeGreaterThan(0);
  });

  it('says so when the server refuses to deactivate the owner', async () => {
    renderPage(fakeApi({ deactivate: () => ({ status: 'last_owner' }) }));
    await loaded();
    fireEvent.click(
      within(personRow('Jana (erfunden)')).getByRole('button', {
        name: 'Deaktivieren: Jana (erfunden)',
      }),
    );
    const ask = screen.getByRole('dialog', { name: 'Jana (erfunden) deaktivieren?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Deaktivieren' }));
    expect(await within(ask).findByText('Den Inhaber kann man nicht deaktivieren.')).toBeTruthy();
  });

  it('asks before revoking a device, then shows it as revoked', async () => {
    const page = renderPage();
    await loaded();
    fireEvent.click(
      within(personRow('Tablet Tresen (erfunden)')).getByRole('button', {
        name: 'Sperren: Tablet Tresen (erfunden)',
      }),
    );
    const ask = screen.getByRole('dialog', { name: 'Tablet Tresen (erfunden) sperren?' });
    expect(within(ask).getByText(/lässt sich nicht zurücknehmen/)).toBeTruthy();
    fireEvent.click(within(ask).getByRole('button', { name: 'Gerät sperren' }));
    await waitFor(() => expect(page.calls.revoke).toEqual([TABLET]));
    await waitFor(() =>
      expect(within(personRow('Tablet Tresen (erfunden)')).getByText('Gesperrt')).toBeTruthy(),
    );
  });

  it('sets up a device: shows the one-time code until done, then it is gone', async () => {
    const page = renderPage();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Gerät einrichten' }));
    const sheet = screen.getByRole('dialog', { name: 'Gerät einrichten' });
    const tablet = within(sheet).getByRole('button', { name: 'Annahme-Tablet' });
    expect(tablet.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(tablet);
    fireEvent.change(within(sheet).getByLabelText(/Name des Geräts/), {
      target: { value: '  Tablet Küche (erfunden) ' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Code erzeugen' }));

    const done = await screen.findByRole('dialog', { name: 'Code fürs neue Gerät' });
    expect(page.calls.register).toMatchObject([
      { kind: 'annahme_tablet', label: 'Tablet Küche (erfunden)' },
    ]);
    // Der Code wird mit seinem Namen vorgelesen, und der Fokus steht auf ihm, nicht erst auf „Fertig“.
    const code = within(done).getByText(CODE).closest('.kicode');
    expect(code?.hasAttribute('aria-label')).toBe(false);
    expect(code?.textContent).toBe(`Geräte-Code: ${CODE}`);
    await waitFor(() => expect(document.activeElement).toBe(code));
    expect(within(done).getByText(/Tablet einrichten/)).toBeTruthy();

    fireEvent.click(within(done).getByRole('button', { name: 'Fertig' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.textContent).not.toContain(CODE);
    expect(await screen.findByText('Tablet Küche (erfunden)')).toBeTruthy();
  });

  it('sends no label when none is typed and allows the owner phone', async () => {
    const page = renderPage();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Gerät einrichten' }));
    const sheet = screen.getByRole('dialog', { name: 'Gerät einrichten' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Inhaber-Handy' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Code erzeugen' }));
    await screen.findByRole('dialog', { name: 'Code fürs neue Gerät' });
    expect(page.calls.register).toMatchObject([{ kind: 'owner_phone', label: undefined }]);
  });

  it('says honestly when it is unclear whether a device was set up', async () => {
    renderPage(fakeApi({ register: () => ({ status: 'unclear' }) }));
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Gerät einrichten' }));
    const sheet = screen.getByRole('dialog', { name: 'Gerät einrichten' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Code erzeugen' }));
    expect(await within(sheet).findByText(/Unklar, ob das Gerät angelegt wurde/)).toBeTruthy();
  });

  it('repeats an unclear set-up with the same key and says when the code is gone', async () => {
    let answer: RegisterDeviceOutcome = { status: 'unclear' };
    const page = renderPage(fakeApi({ register: () => answer }));
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Gerät einrichten' }));
    const sheet = screen.getByRole('dialog', { name: 'Gerät einrichten' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Code erzeugen' }));
    await within(sheet).findByText(/Unklar, ob das Gerät angelegt wurde/);
    answer = { status: 'code_already_issued' };
    fireEvent.click(within(sheet).getByRole('button', { name: 'Code erzeugen' }));
    expect(
      await within(sheet).findByText(
        'Das Gerät wurde angelegt, der Code ist nicht mehr abrufbar. Bitte das Gerät sperren und neu einrichten.',
      ),
    ).toBeTruthy();
    const [first, second] = page.calls.register;
    expect(first?.key).toBeTruthy();
    expect(second?.key).toBe(first?.key);
  });

  it('repeats an unclear creation with the same key; a reused key gets a fresh one', async () => {
    let answer: CreatePersonOutcome | undefined = { status: 'unclear' };
    const page = renderPage(fakeApi({ create: () => answer }));
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Person anlegen' }));
    const sheet = screen.getByRole('dialog', { name: 'Person anlegen' });
    fireEvent.change(within(sheet).getByLabelText('Name'), {
      target: { value: 'Mehmet (erfunden)' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Weiter zur PIN' }));
    await within(sheet).findByText(/Unklar, ob die Person angelegt wurde/);

    answer = { status: 'idempotency_key_reused' };
    fireEvent.click(within(sheet).getByRole('button', { name: 'Weiter zur PIN' }));
    await within(sheet).findByText(/schon eine andere Person angelegt/);

    answer = undefined;
    fireEvent.click(within(sheet).getByRole('button', { name: 'Weiter zur PIN' }));
    await screen.findByRole('dialog', { name: 'Neue PIN für Mehmet (erfunden)' });
    const keys = page.calls.create.map((c) => c.key);
    expect(keys).toHaveLength(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it('names the consequences as the description of a confirmation', async () => {
    renderPage();
    await loaded();
    fireEvent.click(
      within(personRow('Jana (erfunden)')).getByRole('button', {
        name: 'Deaktivieren: Jana (erfunden)',
      }),
    );
    const ask = screen.getByRole('dialog', { name: 'Jana (erfunden) deaktivieren?' });
    const described = ask.getAttribute('aria-describedby') ?? '';
    const list = described === '' ? null : document.getElementById(described);
    expect(list?.tagName).toBe('UL');
    expect(list?.textContent).toContain('kann sich nicht mehr anmelden');
  });

  it('says so when the server refuses to revoke the own device', async () => {
    renderPage(fakeApi({ revoke: () => ({ status: 'own_device' }) }));
    await loaded();
    fireEvent.click(
      within(personRow('Tablet Tresen (erfunden)')).getByRole('button', {
        name: 'Sperren: Tablet Tresen (erfunden)',
      }),
    );
    const ask = screen.getByRole('dialog', { name: 'Tablet Tresen (erfunden) sperren?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Gerät sperren' }));
    expect(
      await within(ask).findByText(
        'Auf diesem Gerät bist du gerade angemeldet. Es lässt sich hier nicht sperren.',
      ),
    ).toBeTruthy();
  });

  it('offline: changing is visibly blocked with the reason and sends nothing', async () => {
    const page = renderPage(fakeApi(), 'offline');
    await loaded();
    const add = screen.getByRole('button', { name: /Person anlegen/ });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.hasAttribute('disabled')).toBe(false);
    fireEvent.click(add);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByText(OFFLINE_WHY).length).toBeGreaterThan(0);

    const deactivate = within(personRow('Jana (erfunden)')).getByRole('button', {
      name: /Deaktivieren: Jana \(erfunden\)/,
    });
    expect(deactivate.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(deactivate);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(page.calls.deactivate).toEqual([]);
  });

  it('an open confirmation cannot be confirmed once the connection drops', async () => {
    const page = renderPage();
    await loaded();
    fireEvent.click(
      within(personRow('Tablet Tresen (erfunden)')).getByRole('button', {
        name: 'Sperren: Tablet Tresen (erfunden)',
      }),
    );
    act(() => page.rerender('offline'));
    const ask = screen.getByRole('dialog', { name: 'Tablet Tresen (erfunden) sperren?' });
    const confirm = within(ask).getByRole('button', { name: /Gerät sperren/ });
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(confirm);
    expect(page.calls.revoke).toEqual([]);
  });

  it('hands an expired session to the frame', async () => {
    const page = renderPage(fakeApi({ people: () => ({ status: 'session_expired' }) }));
    await waitFor(() => expect(page.onSessionExpired).toHaveBeenCalled());
  });

  it('offers a retry when the lists do not load online', async () => {
    let fail = true;
    const page = renderPage(
      fakeApi({
        people: () => (fail ? { status: 'failed' } : { status: 'ok', people: startPeople() }),
      }),
    );
    const retry = await screen.findByRole('button', { name: 'Erneut versuchen' });
    fail = false;
    fireEvent.click(retry);
    await loaded();
    expect(page.calls.people).toBe(2);
  });
});

// Ein Tipp, bevor die Effekte des letzten Zeichnens gelaufen sind (etwa kurz nach einer Antwort des Servers).
describe('Fokus mit ausstehenden Effekten', () => {
  function setup(fake = fakeApi()) {
    const holds = createWorkHolds();
    return renderForPendingEffects(() => (
      <WorkHoldsProvider value={holds}>
        <OwnerStaff
          api={fake.api}
          connection="online"
          timezone="Europe/Berlin"
          onSessionExpired={() => undefined}
          onSheetChange={() => undefined}
        />
      </WorkHoldsProvider>
    ));
  }

  it('geht beim Schließen des Blatts zurück auf den Knopf der Person', async () => {
    const { tapBeforeEffects } = setup();
    const name = 'PIN neu: Jana (erfunden)';
    fireEvent.click(await screen.findByRole('button', { name }));
    const sheet = screen.getByRole('dialog');

    await tapBeforeEffects(() => within(sheet).getByRole('button', { name: 'Zurück' }).click());

    expect(document.activeElement).toBe(screen.getByRole('button', { name }));
  });
});

describe('OwnerStaff: Laden bei Ausfall nennt die Ursache', () => {
  it('sagt ohne Verbindung, dass es mit der Verbindung kommt', async () => {
    renderPage(fakeApi({ people: () => ({ status: 'failed' }) }), 'offline');
    expect(
      await screen.findByText(
        'Personen und Geräte laden ohne Verbindung nicht. Sie kommen, sobald wieder Verbindung da ist.',
      ),
    ).toBeTruthy();
  });

  it('nennt bei gestörtem Server den Server und nicht die Verbindung', async () => {
    renderPage(fakeApi({ people: () => ({ status: 'failed' }) }), 'degraded');
    expect(
      await screen.findByText(
        'Personen und Geräte laden gerade nicht: Der Server ist gestört. Sie kommen, sobald er wieder antwortet.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/ohne Verbindung/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });
});
