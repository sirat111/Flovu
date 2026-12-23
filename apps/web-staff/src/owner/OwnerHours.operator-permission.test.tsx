import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { OpeningHoursResponse, OperatorPermission } from '@fluvo/schemas';
import type { OwnerHoursApi } from '../api/owner-hours';
import { OwnerHours } from './OwnerHours';
import {
  allPermissionsBut,
  expectLockedWithReason,
  expectOpen,
  expectReasonOnlyUnderTitle,
  renderLocked,
} from './operator-access.test-support';

// Öffnungszeiten und Schließtage im Betreiber-Zugriff mit der Befugnis `opening_hours` (ADR 0075): wie beim Inhaber, je
// Handlung eine Anfrage und ein Neuladen; ohne die Befugnis bleibt alles zu. API hereingereicht, Uhr fest, erfundene
// Testdaten.

const CLOSURE_ID = '66666666-6666-4666-8666-666666666661';
const HOURS: OpeningHoursResponse = {
  business_day_cutoff: '04:00',
  week: [
    {
      weekday: 1,
      windows: [{ id: '77777777-7777-4777-8777-777777777771', open: '12:00', close: '22:00' }],
    },
  ],
  closures: [
    {
      id: CLOSURE_ID,
      kind: 'feiertag',
      date_from: '2026-12-24',
      date_to: '2026-12-24',
      special_open: null,
      special_close: null,
      created_by_name: 'Jana (erfunden)',
    },
  ],
};

function hoursApi() {
  return {
    getHours: vi.fn<OwnerHoursApi['getHours']>(() =>
      Promise.resolve({ status: 'ok', hours: HOURS }),
    ),
    setDay: vi.fn<OwnerHoursApi['setDay']>(() => Promise.resolve({ status: 'ok', changed: true })),
    addClosure: vi.fn<OwnerHoursApi['addClosure']>(() =>
      Promise.resolve({ status: 'ok', closureId: CLOSURE_ID }),
    ),
    removeClosure: vi.fn<OwnerHoursApi['removeClosure']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
  };
}
type Api = ReturnType<typeof hoursApi>;
const WRITES = ['setDay', 'addClosure', 'removeClosure'] as const;

function expectOnlyWrite(api: Api, name: (typeof WRITES)[number]): void {
  for (const write of WRITES) expect(api[write]).toHaveBeenCalledTimes(write === name ? 1 : 0);
}

async function shownInAccess(
  api: Api,
  permissions: readonly OperatorPermission[] = ['opening_hours'],
) {
  const onSessionExpired = vi.fn();
  renderLocked(
    <OwnerHours
      api={api}
      connection="online"
      timezone="Europe/Berlin"
      now={() => new Date('2026-10-16T10:00:00.000Z')}
      onSessionExpired={onSessionExpired}
      onSheetChange={vi.fn()}
    />,
    permissions,
  );
  await screen.findByRole('list', { name: 'Woche' });
  return { onSessionExpired };
}

const week = () => screen.getByRole('list', { name: 'Woche' });
const closures = () => screen.getByRole('region', { name: 'Urlaub und einzelne Tage' });
function openMonday(): HTMLElement {
  fireEvent.click(within(week()).getByRole('button', { name: /^Montag/ }));
  return screen.getByRole('dialog', { name: 'Montag' });
}
function openClosure(): HTMLElement {
  fireEvent.click(within(closures()).getByRole('button', { name: 'Eintragen' }));
  return screen.getByRole('dialog', { name: 'Urlaub oder einzelner Tag' });
}
const type = (scope: HTMLElement, label: string | RegExp, value: string) =>
  fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
const press = (scope: HTMLElement, name: string | RegExp) =>
  fireEvent.click(within(scope).getByRole('button', { name }));

describe('Öffnungszeiten mit der Befugnis', () => {
  it('tragen keinen Sperrgrund; Tage und Knöpfe sind frei und kündigen ihr Blatt an', async () => {
    await shownInAccess(hoursApi());

    expectOpen();
    const days = within(week()).getAllByRole('button');
    for (const day of days) {
      expect(day.getAttribute('aria-disabled')).toBeNull();
      expect(day.getAttribute('aria-haspopup')).toBe('dialog');
    }
    for (const button of within(closures()).getAllByRole('button')) {
      expect(button.getAttribute('aria-disabled')).toBeNull();
    }
  });

  it('ändern einen Tag in einem Blatt ohne Sperrgrund, mit einer Anfrage und einem Neuladen', async () => {
    const api = hoursApi();
    await shownInAccess(api);
    const sheet = openMonday();
    expectOpen(sheet);

    type(sheet, /^Bis/, '21:00');
    press(sheet, /^Speichern/);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.setDay).toHaveBeenCalledWith(1, { windows: [{ open: '12:00', close: '21:00' }] });
    expectOnlyWrite(api, 'setDay');
    expect(api.getHours).toHaveBeenCalledTimes(2);
  });

  it('tragen einen Schließtag ein', async () => {
    const api = hoursApi();
    await shownInAccess(api);
    const sheet = openClosure();
    expectOpen(sheet);

    press(sheet, 'Feiertag');
    type(sheet, /^(Datum|Tag|Von)/, '2026-12-25');
    press(sheet, /^Eintragen/);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.addClosure.mock.calls[0]?.[0]).toMatchObject({ date_from: '2026-12-25' });
    expectOnlyWrite(api, 'addClosure');
    expect(api.getHours).toHaveBeenCalledTimes(2);
  });

  it('fragen bei Vorbestellungen in der Zeit nach, auch dort ohne Sperrgrund', async () => {
    const api = hoursApi();
    api.addClosure.mockImplementationOnce(() =>
      Promise.resolve({
        status: 'preorders_affected',
        orders: [
          {
            id: '99999999-9999-4999-8999-999999999991',
            order_number: '0431',
            requested_time: '2026-12-25T17:00:00.000Z',
            order_type: 'pickup',
            total_cents: 1850,
            contact_name: null,
          },
        ],
      }),
    );
    await shownInAccess(api);
    const sheet = openClosure();
    press(sheet, 'Feiertag');
    type(sheet, /^(Datum|Tag|Von)/, '2026-12-25');
    press(sheet, /^Eintragen/);

    const confirm = await screen.findByRole('dialog', {
      name: 'Vorbestellungen liegen in dieser Zeit',
    });
    expectOpen(confirm);
    press(confirm, /^Trotzdem/);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.addClosure).toHaveBeenCalledTimes(2);
  });

  it('entfernen einen Schließtag mit einer Anfrage und einem Neuladen', async () => {
    const api = hoursApi();
    await shownInAccess(api);

    press(closures(), /^Entfernen/);

    await waitFor(() => expect(api.getHours).toHaveBeenCalledTimes(2));
    expect(api.removeClosure.mock.calls[0]?.[0]).toBe(CLOSURE_ID);
    expectOnlyWrite(api, 'removeClosure');
  });
});

describe('Öffnungszeiten ohne die Befugnis', () => {
  it('bleiben ganz gesperrt, auch wenn alle anderen Befugnisse da sind', async () => {
    const api = hoursApi();
    await shownInAccess(api, allPermissionsBut('opening_hours'));

    expectReasonOnlyUnderTitle();
    for (const button of [
      ...within(week()).getAllByRole('button'),
      ...within(closures()).getAllByRole('button'),
    ]) {
      expectLockedWithReason(button);
      fireEvent.click(button);
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    for (const write of WRITES) expect(api[write]).not.toHaveBeenCalled();
  });
});

describe('Öffnungszeiten mit der Befugnis: Abbruch mitten in der Eingabe', () => {
  it('zeigen eine Ablehnung des Servers im Blatt; die Eingabe bleibt stehen', async () => {
    const api = hoursApi();
    api.setDay.mockImplementation(() => Promise.resolve({ status: 'forbidden' }));
    await shownInAccess(api);
    const sheet = openMonday();
    type(sheet, /^Bis/, '21:00');

    press(sheet, /^Speichern/);

    const alert = await within(sheet).findByRole('alert');
    expect(alert.textContent).toBe('Das darfst du nicht.');
    expect(within(sheet).getByDisplayValue('21:00')).toBeDefined();
    expect(api.setDay).toHaveBeenCalledTimes(1);
  });

  it('melden das Ende des Zugriffs', async () => {
    const api = hoursApi();
    api.setDay.mockImplementation(() => Promise.resolve({ status: 'session_expired' }));
    const { onSessionExpired } = await shownInAccess(api);
    const sheet = openMonday();
    type(sheet, /^Bis/, '21:00');

    press(sheet, /^Speichern/);

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalled());
    expectOnlyWrite(api, 'setDay');
  });
});
