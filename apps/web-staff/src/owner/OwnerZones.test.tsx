import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DeliveryZonesResponse } from '@fluvo/schemas';
import type { GetZonesResult, OwnerZonesApi } from '../api/owner-zones';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { OwnerZones } from './OwnerZones';

// Lieferzonen des Inhabers (Prototyp inhaber-lieferzonen, FA-17): je Zone eine Karte mit den drei Werten groß und
// den Orten, ein Blatt zum Anlegen und Ändern, der doppelte Ort abgelehnt mit der Zone, zu der er gehört, die
// Abholzeit aus dem Raster und die Pflege-Hinweise mit ihrer Folge. Alles, was dasteht, kommt vom Server. API
// hereingereicht, Uhr fest, erfundene Testdaten.

const TZ = 'Europe/Berlin';
const NOW = new Date('2026-10-06T10:00:00.000Z');
const NORTH = '33333333-3333-4333-8333-333333333331';
const SOUTH = '33333333-3333-4333-8333-333333333332';
const AREA_N = '44444444-4444-4444-8444-444444444441';
const AREA_S = '44444444-4444-4444-8444-444444444442';

const READ: DeliveryZonesResponse = {
  zones: [
    {
      id: NORTH,
      name: 'Zone Nord (erfunden)',
      delivery_time_minutes: 30,
      delivery_fee_cents: 250,
      min_order_cents: 1500,
      areas: [{ id: AREA_N, postal_code: '99901', district: 'Testdorf (erfunden)' }],
    },
    {
      id: SOUTH,
      name: 'Zone Süd (erfunden)',
      delivery_time_minutes: null,
      delivery_fee_cents: null,
      min_order_cents: 3000,
      areas: [{ id: AREA_S, postal_code: '99902', district: null }],
    },
  ],
  incomplete: [{ place_id: AREA_S, zone_id: SOUTH, problem: 'zone_incomplete' }],
  pickup_time_minutes: 20,
  delivery_raster_minutes: [15, 30, 45, 60],
  pickup_raster_minutes: [10, 20, 30],
};

type Api = { [K in keyof OwnerZonesApi]: ReturnType<typeof vi.fn<OwnerZonesApi[K]>> };

function fakeApi(read: GetZonesResult = { status: 'ok', zones: READ }): Api {
  return {
    getZones: vi.fn<OwnerZonesApi['getZones']>(() => Promise.resolve(read)),
    createZone: vi.fn<OwnerZonesApi['createZone']>(() =>
      Promise.resolve({ status: 'ok', zoneId: '33333333-3333-4333-8333-333333333339' }),
    ),
    updateZone: vi.fn<OwnerZonesApi['updateZone']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
    addArea: vi.fn<OwnerZonesApi['addArea']>(() =>
      Promise.resolve({ status: 'ok', areaId: '44444444-4444-4444-8444-444444444449' }),
    ),
    removeArea: vi.fn<OwnerZonesApi['removeArea']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
    archiveZone: vi.fn<OwnerZonesApi['archiveZone']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
    setPickupTime: vi.fn<OwnerZonesApi['setPickupTime']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
  };
}

function renderZones(api: Api, connection: ConnectionStatus = 'online') {
  const onSheetChange = vi.fn();
  const onShowOverview = vi.fn();
  const onSessionExpired = vi.fn();
  render(
    <OwnerZones
      api={api}
      connection={connection}
      timezone={TZ}
      now={() => NOW}
      onSessionExpired={onSessionExpired}
      onSheetChange={onSheetChange}
      onShowOverview={onShowOverview}
    />,
  );
  return { onSheetChange, onShowOverview, onSessionExpired };
}

async function card(name: string): Promise<HTMLElement> {
  const title = await screen.findByText(name, { selector: '.zcard__head b' });
  const li = title.closest('li');
  if (li === null) throw new Error(`card ${name} missing`);
  return li;
}

function valueOf(scope: HTMLElement, label: string): string | null {
  const term = within(scope).getByText(label, { selector: 'dt' });
  // Das Euro-Format trennt mit einem geschützten Leerzeichen.
  return term.nextElementSibling?.textContent?.replace(/\u00a0/g, ' ') ?? null;
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('OwnerZones: Karten', () => {
  it('setzt den Fokus auf die Überschrift und zeigt je Zone die drei Werte groß und die Orte', async () => {
    renderZones(fakeApi());
    const heading = screen.getByRole('heading', { level: 1, name: 'Lieferzonen' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    const north = await card('Zone Nord (erfunden)');
    expect(valueOf(north, 'Lieferzeit')).toBe('30 Min');
    expect(valueOf(north, 'Gebühr')).toBe('2,50 €');
    expect(valueOf(north, 'Mindestwert')).toBe('15,00 €');
    expect(north.textContent).toContain('99901 Testdorf (erfunden)');
  });

  it('sagt einen fehlenden Wert als Wort und nennt die Folge im Pflege-Hinweis', async () => {
    renderZones(fakeApi());
    const south = await card('Zone Süd (erfunden)');
    expect(valueOf(south, 'Gebühr')).toBe('fehlt');
    expect(valueOf(south, 'Lieferzeit')).toBe('fehlt');
    const note = screen.getByText('Zone Süd (erfunden): Liefergebühr fehlt').closest('.note');
    expect(note?.textContent).toContain('Die KI und die Annahme können dorthin nicht liefern.');
  });

  it('nennt einen Ort, den die Annahme nicht anbieten kann', async () => {
    renderZones(
      fakeApi({
        status: 'ok',
        zones: { ...READ, incomplete: [{ place_id: AREA_N, problem: 'invalid_area' }] },
      }),
    );
    const note = (
      await screen.findByText(/99901 Testdorf \(erfunden\)/, { selector: '.note b' })
    ).closest('.note');
    expect(note?.textContent).toContain('Die Annahme kann diesen Ort nicht anbieten.');
  });

  it('sagt, wenn es noch keine Zone gibt', async () => {
    renderZones(fakeApi({ status: 'ok', zones: { ...READ, zones: [], incomplete: [] } }));
    expect(
      await screen.findByText('Noch keine Zone. Ohne Zone keine Lieferung, Abholung läuft.'),
    ).toBeTruthy();
  });

  it('führt bei abgelaufener Sitzung zur Anmeldung', async () => {
    const { onSessionExpired } = renderZones(fakeApi({ status: 'session_expired' }));
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });
});

describe('OwnerZones: Zone ändern', () => {
  it('speichert nur, was sich geändert hat, und schließt das Blatt', async () => {
    const api = fakeApi();
    const { onSheetChange } = renderZones(api);
    fireEvent.click(
      within(await card('Zone Nord (erfunden)')).getByRole('button', { name: /Bearbeiten/ }),
    );
    const sheet = screen.getByRole('dialog', { name: 'Zone Nord (erfunden)' });
    expect(onSheetChange).toHaveBeenLastCalledWith(true);
    type('Liefergebühr in €', '3,00');
    fireEvent.click(within(sheet).getByRole('button', { name: '45 Min' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Speichern' }));
    await waitFor(() =>
      expect(api.updateZone).toHaveBeenCalledWith(NORTH, {
        delivery_time_minutes: 45,
        delivery_fee_cents: 300,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.getZones.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('verlangt Gebühr und Mindestwert, bevor etwas gesendet wird', async () => {
    const api = fakeApi();
    renderZones(api);
    fireEvent.click(
      within(await card('Zone Süd (erfunden)')).getByRole('button', { name: /Bearbeiten/ }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    const field = screen.getByLabelText('Liefergebühr in €');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Bitte die Liefergebühr eingeben, zum Beispiel 2,50.')).toBeTruthy();
    expect(api.updateZone).not.toHaveBeenCalled();
  });

  it('fügt einen Ort hinzu und lehnt einen doppelten Ort mit der Zone ab, zu der er gehört', async () => {
    const api = fakeApi();
    api.addArea.mockResolvedValueOnce({ status: 'area_taken', zoneId: SOUTH, areaIndex: null });
    renderZones(api);
    fireEvent.click(
      within(await card('Zone Nord (erfunden)')).getByRole('button', { name: /Bearbeiten/ }),
    );
    // Die Seite kennt den Ort noch nicht; der Server weiß es besser (eine andere Sitzung war schneller).
    type('PLZ', '99903');
    fireEvent.click(screen.getByRole('button', { name: 'Ort hinzufügen' }));
    await waitFor(() =>
      expect(api.addArea).toHaveBeenCalledWith(NORTH, { postal_code: '99903', district: null }),
    );
    const error = await screen.findByRole('alert');
    expect(error.textContent).toBe(
      '99903 gehört schon zu Zone Süd (erfunden). Ein Ort darf nur zu einer Zone gehören.',
    );
    const plz = screen.getByLabelText('PLZ');
    expect(plz.getAttribute('aria-describedby')).toContain(error.id);
    expect(plz.getAttribute('aria-invalid')).toBe('true');
  });

  it('entfernt einen Ort der Zone', async () => {
    const api = fakeApi();
    renderZones(api);
    fireEvent.click(
      within(await card('Zone Nord (erfunden)')).getByRole('button', { name: /Bearbeiten/ }),
    );
    fireEvent.click(screen.getByRole('button', { name: '99901 Testdorf (erfunden) entfernen' }));
    await waitFor(() => expect(api.removeArea).toHaveBeenCalledWith(AREA_N));
  });

  it('entfernt die Zone erst nach der Rückfrage mit ihren Folgen', async () => {
    const api = fakeApi();
    renderZones(api);
    fireEvent.click(
      within(await card('Zone Nord (erfunden)')).getByRole('button', { name: /Bearbeiten/ }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Zone entfernen' }));
    const ask = screen.getByRole('dialog', { name: 'Zone Nord (erfunden) entfernen?' });
    expect(ask.textContent).toContain('Angenommene Bestellungen behalten ihre Werte.');
    // Der Fokus steht auf der Frage, damit sie mit ihren Folgen vorgelesen wird, nicht auf einem Knopf.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(ask).getByRole('heading', { name: 'Zone Nord (erfunden) entfernen?' }),
      ),
    );
    expect(api.archiveZone).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole('button', { name: 'Zone entfernen' }));
    await waitFor(() => expect(api.archiveZone).toHaveBeenCalledWith(NORTH));
  });
});

describe('OwnerZones: neue Zone', () => {
  it('legt eine Zone mit ihren Orten an', async () => {
    const api = fakeApi();
    renderZones(api);
    await card('Zone Nord (erfunden)');
    fireEvent.click(screen.getByRole('button', { name: 'Neue Zone' }));
    screen.getByRole('dialog', { name: 'Neue Zone' });
    type('Name', 'Zone West (erfunden)');
    type('Liefergebühr in €', '2');
    type('Mindestbestellwert in €', '12,50');
    type('PLZ', '99905');
    type('Ortsteil · freiwillig', 'Fernhausen (erfunden)');
    fireEvent.click(screen.getByRole('button', { name: 'Ort hinzufügen' }));
    expect(api.addArea).not.toHaveBeenCalled();
    const sheet = screen.getByRole('dialog', { name: 'Neue Zone' });
    await waitFor(() =>
      expect(within(sheet).getByRole('status').textContent).toContain(
        '99905 Fernhausen (erfunden) hinzugefügt.',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: '99905 Fernhausen (erfunden) entfernen' }));
    await waitFor(() =>
      expect(within(sheet).getByRole('status').textContent).toContain(
        '99905 Fernhausen (erfunden) entfernt.',
      ),
    );
    type('PLZ', '99905');
    type('Ortsteil · freiwillig', 'Fernhausen (erfunden)');
    fireEvent.click(screen.getByRole('button', { name: 'Ort hinzufügen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
    await waitFor(() =>
      expect(api.createZone).toHaveBeenCalledWith({
        name: 'Zone West (erfunden)',
        delivery_time_minutes: null,
        delivery_fee_cents: 200,
        min_order_cents: 1250,
        areas: [{ postal_code: '99905', district: 'Fernhausen (erfunden)' }],
      }),
    );
  });

  it('verlangt mindestens einen Ort und sagt es am Feld der PLZ', async () => {
    const api = fakeApi();
    renderZones(api);
    await card('Zone Nord (erfunden)');
    fireEvent.click(screen.getByRole('button', { name: 'Neue Zone' }));
    type('Liefergebühr in €', '2');
    type('Mindestbestellwert in €', '12,50');
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
    const error = await screen.findByRole('alert');
    expect(error.textContent).toBe('Bitte mindestens einen Ort hinzufügen.');
    const plz = screen.getByLabelText('PLZ');
    expect(plz.getAttribute('aria-invalid')).toBe('true');
    expect(plz.getAttribute('aria-describedby')).toContain(error.id);
    await waitFor(() => expect(document.activeElement).toBe(plz));
    expect(api.createZone).not.toHaveBeenCalled();
  });

  it('lehnt einen Ort ab, der schon zu einer anderen Zone gehört, noch vor dem Senden', async () => {
    const api = fakeApi();
    renderZones(api);
    await card('Zone Nord (erfunden)');
    fireEvent.click(screen.getByRole('button', { name: 'Neue Zone' }));
    type('PLZ', '999 01');
    type('Ortsteil · freiwillig', ' testdorf (erfunden)');
    fireEvent.click(screen.getByRole('button', { name: 'Ort hinzufügen' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'gehört schon zu Zone Nord (erfunden)',
    );
  });
});

describe('OwnerZones: Abholung', () => {
  it('zeigt die Abholzeit und stellt sie aus dem Raster um', async () => {
    const api = fakeApi();
    renderZones(api);
    const group = await screen.findByRole('group', { name: 'Abhol-Zeit' });
    expect(within(group).getByRole('button', { name: '20 Min' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(within(group).getByRole('button', { name: '30 Min' }));
    await waitFor(() => expect(api.setPickupTime).toHaveBeenCalledWith(30));
  });
});

describe('OwnerZones: offline', () => {
  it('lässt die Zonen sehen, sperrt Ändern sichtbar mit Grund und sendet nichts', async () => {
    const api = fakeApi();
    renderZones(api, 'offline');
    await card('Zone Nord (erfunden)');
    const add = screen.getByRole('button', { name: /Neue Zone/ });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.textContent).toContain('Keine Verbindung');
    fireEvent.click(add);
    expect(screen.queryByRole('dialog')).toBeNull();
    const pickup = within(screen.getByRole('group', { name: 'Abhol-Zeit' })).getByRole('button', {
      name: /30 Min/,
    });
    fireEvent.click(pickup);
    expect(api.setPickupTime).not.toHaveBeenCalled();
  });
});
