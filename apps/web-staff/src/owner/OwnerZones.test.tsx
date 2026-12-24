import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DeliveryZonesResponse } from '@fluvo/schemas';
import type { GetZonesResult, OwnerZonesApi } from '../api/owner-zones';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { renderForPendingEffects } from '../../test/pending-effects';
import { OwnerZones } from './OwnerZones';

// Lieferzonen des Inhabers (Prototyp inhaber-lieferzonen, FA-17, ADR 0053): je Zone eine Karte mit den drei Werten
// groß und ihrer PLZ — allein auf der PLZ gilt sie für die ganze PLZ, sonst teilt sie sie mit den genannten Zonen. Ein
// Blatt zum Anlegen und Ändern mit Name, PLZ und den drei Werten; ein doppelter Name wird am Feld abgelehnt. Dazu die
// Abholzeit aus dem Raster und die Pflege-Hinweise mit ihrer Folge. Alles, was dasteht, kommt vom Server. API
// hereingereicht, Uhr fest, erfundene Testdaten.

const TZ = 'Europe/Berlin';
const NOW = new Date('2026-10-06T10:00:00.000Z');
const NORTH = '33333333-3333-4333-8333-333333333331';
const SOUTH = '33333333-3333-4333-8333-333333333332';
const ALONE = '33333333-3333-4333-8333-333333333333';
const NORTH_NAME = 'Neudorf/Nord (erfunden)';
const SOUTH_NAME = 'Neudorf/Süd (erfunden)';
const ALONE_NAME = 'Altdorf (erfunden)';

const READ: DeliveryZonesResponse = {
  zones: [
    {
      id: NORTH,
      name: NORTH_NAME,
      postal_code: '99901',
      delivery_time_minutes: 30,
      delivery_fee_cents: 250,
      min_order_cents: 1500,
      has_streets: true,
    },
    {
      id: SOUTH,
      name: SOUTH_NAME,
      postal_code: '99901',
      delivery_time_minutes: null,
      delivery_fee_cents: null,
      min_order_cents: 3000,
      has_streets: true,
    },
    {
      id: ALONE,
      name: ALONE_NAME,
      postal_code: '99902',
      delivery_time_minutes: 45,
      delivery_fee_cents: 300,
      min_order_cents: 2000,
      has_streets: true,
    },
  ],
  incomplete: [{ zone_id: SOUTH, problem: 'zone_incomplete' }],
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

async function edit(name: string): Promise<HTMLElement> {
  fireEvent.click(within(await card(name)).getByRole('button', { name: /Bearbeiten/ }));
  return screen.getByRole('dialog', { name });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('OwnerZones: Karten', () => {
  it('setzt den Fokus auf die Überschrift und zeigt je Zone die drei Werte groß und ihre PLZ', async () => {
    renderZones(fakeApi());
    const heading = screen.getByRole('heading', { level: 1, name: 'Lieferzonen' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    const north = await card(NORTH_NAME);
    expect(valueOf(north, 'Lieferzeit')).toBe('30 Min');
    expect(valueOf(north, 'Gebühr')).toBe('2,50 €');
    expect(valueOf(north, 'Mindestwert')).toBe('15,00 €');
    expect(north.querySelector('.zcard__where')?.textContent).toBe(
      `PLZ 99901 · geteilt mit ${SOUTH_NAME}`,
    );
    expect((await card(ALONE_NAME)).querySelector('.zcard__where')?.textContent).toBe(
      'PLZ 99902 · ganze PLZ',
    );
  });

  it('zeigt keine Liste von Orten und keinen Block „Zeitraster“', async () => {
    renderZones(fakeApi());
    await card(NORTH_NAME);
    expect(screen.queryByText(/Zeitraster/)).toBeNull();
    await edit(NORTH_NAME);
    expect(screen.queryByText('Orte dieser Zone')).toBeNull();
    expect(screen.queryByRole('button', { name: /Ort hinzufügen/ })).toBeNull();
    expect(screen.queryByLabelText(/Ortsteil/)).toBeNull();
  });

  it('sagt einen fehlenden Wert als Wort und nennt die Folge im Pflege-Hinweis', async () => {
    renderZones(fakeApi());
    const south = await card(SOUTH_NAME);
    expect(valueOf(south, 'Gebühr')).toBe('fehlt');
    expect(valueOf(south, 'Lieferzeit')).toBe('fehlt');
    const note = screen.getByText(`${SOUTH_NAME}: Liefergebühr fehlt`).closest('.note');
    expect(note?.textContent).toContain('Die KI und die Annahme können dorthin nicht liefern.');
  });

  it('sagt bei einer Zone ohne PLZ, dass sie fehlt, an der Karte und im Pflege-Hinweis', async () => {
    const legacy = {
      id: ALONE,
      name: ALONE_NAME,
      postal_code: null,
      delivery_time_minutes: 45,
      delivery_fee_cents: 300,
      min_order_cents: 2000,
      has_streets: false,
    };
    renderZones(
      fakeApi({
        status: 'ok',
        zones: {
          ...READ,
          zones: [legacy],
          incomplete: [{ zone_id: ALONE, problem: 'postal_code_missing' }],
        },
      }),
    );
    expect((await card(ALONE_NAME)).querySelector('.zcard__where')?.textContent).toBe('PLZ fehlt');
    const note = screen.getByText(`${ALONE_NAME}: PLZ fehlt`).closest('.note');
    expect(note?.textContent).toContain('Die KI und die Annahme können dorthin nicht liefern.');
  });

  it('nennt eine Zone, die die Annahme nicht anbieten kann', async () => {
    renderZones(
      fakeApi({
        status: 'ok',
        zones: { ...READ, incomplete: [{ zone_id: NORTH, problem: 'invalid_entry' }] },
      }),
    );
    const note = (await screen.findByText(NORTH_NAME, { selector: '.note b' })).closest('.note');
    expect(note?.textContent).toContain('Die Annahme kann diese Zone nicht anbieten.');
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

// Kennt die gemeinsame Straßenliste die PLZ einer Zone nicht (ADR 0029), steht oben ein ruhiger Hinweis je PLZ und an
// der Karte ein Zusatz. Nichts ist gesperrt: Adressen lassen sich weiter eintippen.
describe('OwnerZones: noch keine Straßenvorschläge', () => {
  const STREETS_NOTE = /noch keine Straßenvorschläge/;

  function withStreets(hasStreets: Readonly<Record<string, boolean>>): GetZonesResult {
    return {
      status: 'ok',
      zones: {
        ...READ,
        zones: READ.zones.map((zone) => ({ ...zone, has_streets: hasStreets[zone.id] ?? true })),
      },
    };
  }

  function streetNotes(): HTMLElement[] {
    return screen
      .queryAllByText(STREETS_NOTE, { selector: '.note b' })
      .map((title) => title.closest<HTMLElement>('.note'))
      .filter((note): note is HTMLElement => note !== null);
  }

  it('weist bei einer Zone ohne Straßen in Worten darauf hin, dass Adressen trotzdem gehen', async () => {
    renderZones(fakeApi(withStreets({ [ALONE]: false })));
    await card(ALONE_NAME);
    const [note, ...more] = streetNotes();
    expect(more).toHaveLength(0);
    if (note === undefined) throw new Error('street note missing');
    expect(note.getAttribute('role')).toBe('status');
    expect(note.classList.contains('note--info')).toBe(true);
    expect(note.querySelector('b')?.textContent).toBe(
      `${ALONE_NAME}: noch keine Straßenvorschläge`,
    );
    expect(note.querySelector('span')?.textContent).toBe(
      'Adressen lassen sich trotzdem eintippen. Die Straßen für PLZ 99902 ergänzt flovu, du musst nichts tun.',
    );
    // Das Symbol schmückt nur; die Bedeutung trägt der Text.
    expect(note.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(within(note).queryByRole('button')).toBeNull();
  });

  it('nennt es zusätzlich an der Karte der Zone', async () => {
    renderZones(fakeApi(withStreets({ [ALONE]: false })));
    expect((await card(ALONE_NAME)).querySelector('.zcard__where')?.textContent).toBe(
      'PLZ 99902 · ganze PLZ · noch ohne Straßenvorschläge',
    );
    expect((await card(NORTH_NAME)).querySelector('.zcard__where')?.textContent).toBe(
      `PLZ 99901 · geteilt mit ${SOUTH_NAME}`,
    );
  });

  it('zeigt nichts davon, wenn alle Zonen Straßen haben', async () => {
    renderZones(fakeApi());
    await card(ALONE_NAME);
    expect(streetNotes()).toHaveLength(0);
    expect(screen.queryByText(/Straßenvorschläge/)).toBeNull();
  });

  it('zeigt bei einer Zone ohne PLZ nur den Hinweis „PLZ fehlt“', async () => {
    const legacy = {
      id: ALONE,
      name: ALONE_NAME,
      postal_code: null,
      delivery_time_minutes: 45,
      delivery_fee_cents: 300,
      min_order_cents: 2000,
      has_streets: false,
    };
    renderZones(
      fakeApi({
        status: 'ok',
        zones: {
          ...READ,
          zones: [legacy],
          incomplete: [{ zone_id: ALONE, problem: 'postal_code_missing' }],
        },
      }),
    );
    expect((await card(ALONE_NAME)).querySelector('.zcard__where')?.textContent).toBe('PLZ fehlt');
    expect(screen.getByText(`${ALONE_NAME}: PLZ fehlt`)).toBeTruthy();
    expect(screen.queryByText(/Straßenvorschläge/)).toBeNull();
  });

  it('fasst Zonen auf derselben PLZ zu einem Hinweis zusammen und nennt alle Namen', async () => {
    renderZones(fakeApi(withStreets({ [NORTH]: false, [SOUTH]: false })));
    await card(NORTH_NAME);
    const notes = streetNotes();
    expect(notes).toHaveLength(1);
    expect(notes[0]?.querySelector('b')?.textContent).toBe(
      `${NORTH_NAME}, ${SOUTH_NAME}: noch keine Straßenvorschläge`,
    );
    expect(notes[0]?.querySelector('span')?.textContent).toContain('PLZ 99901');
    for (const name of [NORTH_NAME, SOUTH_NAME]) {
      expect((await card(name)).querySelector('.zcard__where')?.textContent).toBe(
        `PLZ 99901 · geteilt mit ${name === NORTH_NAME ? SOUTH_NAME : NORTH_NAME} · noch ohne Straßenvorschläge`,
      );
    }
  });

  it('steht einmal je PLZ und nach den Warnungen', async () => {
    renderZones(fakeApi(withStreets({ [SOUTH]: false, [ALONE]: false })));
    await card(ALONE_NAME);
    const notes = streetNotes();
    expect(notes.map((note) => note.querySelector('b')?.textContent)).toEqual([
      `${SOUTH_NAME}: noch keine Straßenvorschläge`,
      `${ALONE_NAME}: noch keine Straßenvorschläge`,
    ]);
    const all = [...document.querySelectorAll('.notes > .note')];
    const warning = screen.getByText(`${SOUTH_NAME}: Liefergebühr fehlt`).closest('.note');
    const firstStreetNote = notes[0];
    if (warning === null || firstStreetNote === undefined) {
      throw new Error('Warnung oder Straßen-Hinweis fehlt');
    }
    const warningAt = all.indexOf(warning);
    expect(warningAt).toBeGreaterThanOrEqual(0);
    expect(warningAt).toBeLessThan(all.indexOf(firstStreetNote));
    expect(all.at(-1)).toBe(notes[1]);
  });

  it('fasst zwei Schreibweisen derselben PLZ zu einem Hinweis zusammen', async () => {
    const read = withStreets({ [NORTH]: false, [SOUTH]: false });
    if (read.status !== 'ok') throw new Error('Testdaten ohne Zonen');
    const zones = read.zones.zones.map((zone) =>
      zone.id === SOUTH ? { ...zone, postal_code: '99 901' } : zone,
    );
    renderZones(fakeApi({ status: 'ok', zones: { ...read.zones, zones } }));
    await card(NORTH_NAME);
    const notes = streetNotes();
    expect(notes).toHaveLength(1);
    expect(notes[0]?.querySelector('b')?.textContent).toBe(
      `${NORTH_NAME}, ${SOUTH_NAME}: noch keine Straßenvorschläge`,
    );
  });
});

describe('OwnerZones: Zone ändern', () => {
  it('speichert nur, was sich geändert hat, auch eine neue PLZ, und schließt das Blatt', async () => {
    const api = fakeApi();
    const { onSheetChange } = renderZones(api);
    const sheet = await edit(NORTH_NAME);
    expect(onSheetChange).toHaveBeenLastCalledWith(true);
    expect((screen.getByLabelText('PLZ') as HTMLInputElement).value).toBe('99901');
    type('Liefergebühr in €', '3,00');
    type('PLZ', ' 99903 ');
    fireEvent.click(within(sheet).getByRole('button', { name: '45 Min' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Speichern' }));
    await waitFor(() =>
      expect(api.updateZone).toHaveBeenCalledWith(NORTH, {
        postal_code: '99903',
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
    await edit(SOUTH_NAME);
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    const field = screen.getByLabelText('Liefergebühr in €');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Bitte die Liefergebühr eingeben, zum Beispiel 2,50.')).toBeTruthy();
    expect(api.updateZone).not.toHaveBeenCalled();
  });

  it('lehnt den Namen einer anderen Zone am Feld ab, noch vor dem Senden', async () => {
    const api = fakeApi();
    renderZones(api);
    await edit(ALONE_NAME);
    type('Name', ' neudorf/NORD (erfunden) ');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    const error = await screen.findByRole('alert');
    expect(error.textContent).toBe(
      `${NORTH_NAME} gibt es schon. Jede Zone braucht einen eigenen Namen.`,
    );
    const name = screen.getByLabelText('Name');
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(name.getAttribute('aria-describedby')).toContain(error.id);
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect(api.updateZone).not.toHaveBeenCalled();
  });

  it('zeigt einen doppelten Namen, den erst der Server kennt, am Namensfeld und setzt den Fokus dorthin', async () => {
    const api = fakeApi();
    // Eine andere Sitzung war schneller: die Seite kennt den Namen noch nicht.
    api.updateZone.mockResolvedValueOnce({ status: 'name_taken', zoneId: SOUTH });
    renderZones(api);
    await edit(ALONE_NAME);
    type('Name', 'Neudorf/Mitte (erfunden)');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() =>
      expect(api.updateZone).toHaveBeenCalledWith(ALONE, { name: 'Neudorf/Mitte (erfunden)' }),
    );
    const error = await screen.findByRole('alert');
    expect(error.textContent).toBe(
      'Neudorf/Mitte (erfunden) gibt es schon. Jede Zone braucht einen eigenen Namen.',
    );
    const name = screen.getByLabelText('Name');
    expect(name.getAttribute('aria-describedby')).toContain(error.id);
    await waitFor(() => expect(document.activeElement).toBe(name));
  });

  it('setzt bei einer Ablehnung den Fokus auf das Feld, das der Server nennt', async () => {
    const api = fakeApi();
    api.updateZone.mockResolvedValueOnce({ status: 'invalid', paths: ['postal_code'] });
    renderZones(api);
    await edit(ALONE_NAME);
    type('PLZ', '99977');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    const error = await screen.findByRole('alert');
    expect(error.textContent).toBe('Diese PLZ lässt sich so nicht speichern. Bitte prüfen.');
    const plz = screen.getByLabelText('PLZ');
    expect(plz.getAttribute('aria-describedby')).toContain(error.id);
    await waitFor(() => expect(document.activeElement).toBe(plz));
  });

  it('setzt bei einer Ablehnung ohne Feld den Fokus auf die Meldung, die am Speichern-Knopf hängt', async () => {
    const api = fakeApi();
    api.updateZone.mockResolvedValueOnce({ status: 'invalid', paths: [] });
    renderZones(api);
    await edit(ALONE_NAME);
    type('Liefergebühr in €', '3,10');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    const error = await screen.findByRole('alert');
    expect(error.textContent).toBe(
      'So lässt sich das nicht speichern. Name, PLZ und Beträge prüfen.',
    );
    await waitFor(() => expect(document.activeElement).toBe(error));
    expect(
      screen.getByRole('button', { name: /Speichern/ }).getAttribute('aria-describedby'),
    ).toContain(error.id);
  });

  it('nennt eine Zeit, die nicht mehr zur Auswahl steht, ohne vom Zeitraster zu sprechen', async () => {
    const api = fakeApi();
    api.updateZone.mockResolvedValueOnce({ status: 'off_raster' });
    renderZones(api);
    const sheet = await edit(ALONE_NAME);
    fireEvent.click(within(sheet).getByRole('button', { name: '30 Min' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Speichern' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Diese Zeit steht nicht mehr zur Auswahl. Bitte neu wählen.',
    );
  });

  it('schließt das Blatt, wenn die Zone beim Speichern nicht mehr in der Liste steht', async () => {
    const api = fakeApi();
    const withoutAlone = { ...READ, zones: READ.zones.filter((z) => z.id !== ALONE) };
    api.getZones
      .mockResolvedValueOnce({ status: 'ok', zones: READ })
      .mockResolvedValue({ status: 'ok', zones: withoutAlone });
    const props = {
      api,
      timezone: TZ,
      now: () => NOW,
      onSessionExpired: vi.fn(),
      onSheetChange: vi.fn(),
    };
    const view = render(<OwnerZones {...props} connection="online" />);
    await edit(ALONE_NAME);
    type('Liefergebühr in €', '3,10');
    // Nach einem Ausfall lädt die Seite neu; die Zone ist inzwischen entfernt.
    view.rerender(<OwnerZones {...props} connection="offline" />);
    view.rerender(<OwnerZones {...props} connection="online" />);
    await waitFor(() => expect(api.getZones).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.updateZone).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Diese Zone gibt es nicht mehr.');
  });

  it('sagt im Blatt, wenn auf der PLZ schon eine andere Zone liegt', async () => {
    renderZones(fakeApi());
    await edit(NORTH_NAME);
    const plz = screen.getByLabelText('PLZ');
    const shared =
      'Auf PLZ 99901 liegen auch Neudorf/Süd (erfunden). Adressen werden über den Namen zugeordnet.';
    expect(screen.getByText(shared).id).not.toBe('');
    expect(plz.getAttribute('aria-describedby')).toContain(screen.getByText(shared).id);
    type('PLZ', '99902');
    const joining =
      'Auf PLZ 99902 liegt schon Zone Altdorf (erfunden). Danach gilt keine der beiden mehr für die ganze PLZ – Adressen werden über den Namen zugeordnet.';
    expect(screen.getByText(joining)).toBeTruthy();
    type('PLZ', '99909');
    expect(screen.queryByText(/Adressen werden über den Namen zugeordnet/)).toBeNull();
  });

  it('lässt eine Zone die Schreibweise ihres eigenen Namens ändern', async () => {
    const api = fakeApi();
    renderZones(api);
    await edit(NORTH_NAME);
    type('Name', 'Neudorf/NORD (erfunden)');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() =>
      expect(api.updateZone).toHaveBeenCalledWith(NORTH, { name: 'Neudorf/NORD (erfunden)' }),
    );
  });

  it('entfernt die Zone erst nach der Rückfrage mit ihren Folgen', async () => {
    const api = fakeApi();
    renderZones(api);
    await edit(NORTH_NAME);
    fireEvent.click(screen.getByRole('button', { name: 'Zone entfernen' }));
    const ask = screen.getByRole('dialog', { name: `${NORTH_NAME} entfernen?` });
    expect(ask.textContent).toContain('Angenommene Bestellungen behalten ihre Werte.');
    expect(ask.textContent).toContain('Bleibt auf ihrer PLZ genau eine andere Zone');
    // Der Fokus steht auf der Frage, damit sie mit ihren Folgen vorgelesen wird, nicht auf einem Knopf.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(ask).getByRole('heading', { name: `${NORTH_NAME} entfernen?` }),
      ),
    );
    expect(api.archiveZone).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole('button', { name: 'Zone entfernen' }));
    await waitFor(() => expect(api.archiveZone).toHaveBeenCalledWith(NORTH));
  });
});

describe('OwnerZones: neue Zone', () => {
  it('legt eine Zone mit Name, PLZ und den drei Werten an, auch auf einer PLZ, die schon eine Zone hat', async () => {
    const api = fakeApi();
    renderZones(api);
    await card(NORTH_NAME);
    fireEvent.click(screen.getByRole('button', { name: 'Neue Zone' }));
    const sheet = screen.getByRole('dialog', { name: 'Neue Zone' });
    type('Name', ' Neudorf/West (erfunden) ');
    type('PLZ', '99901');
    type('Liefergebühr in €', '2');
    type('Mindestbestellwert in €', '12,50');
    fireEvent.click(within(sheet).getByRole('button', { name: '30 Min' }));
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
    await waitFor(() =>
      expect(api.createZone).toHaveBeenCalledWith({
        name: 'Neudorf/West (erfunden)',
        postal_code: '99901',
        delivery_time_minutes: 30,
        delivery_fee_cents: 200,
        min_order_cents: 1250,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('zeigt einen doppelten Namen, den erst der Server kennt, auch beim Anlegen am Namensfeld', async () => {
    const api = fakeApi();
    api.createZone.mockResolvedValueOnce({ status: 'name_taken', zoneId: SOUTH });
    renderZones(api);
    await card(NORTH_NAME);
    fireEvent.click(screen.getByRole('button', { name: 'Neue Zone' }));
    type('Name', 'Neudorf/West (erfunden)');
    type('PLZ', '99905');
    type('Liefergebühr in €', '2');
    type('Mindestbestellwert in €', '12,50');
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
    const error = await screen.findByRole('alert');
    expect(error.textContent).toBe(
      'Neudorf/West (erfunden) gibt es schon. Jede Zone braucht einen eigenen Namen.',
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Name')));
    expect(screen.getByRole('dialog', { name: 'Neue Zone' })).toBeTruthy();
  });

  it('verlangt eine PLZ und sagt es an ihrem Feld', async () => {
    const api = fakeApi();
    renderZones(api);
    await card(NORTH_NAME);
    fireEvent.click(screen.getByRole('button', { name: 'Neue Zone' }));
    type('Name', 'Neudorf/West (erfunden)');
    type('Liefergebühr in €', '2');
    type('Mindestbestellwert in €', '12,50');
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
    const error = await screen.findByRole('alert');
    expect(error.textContent).toBe('Bitte eine PLZ eingeben.');
    const plz = screen.getByLabelText('PLZ');
    expect(plz.getAttribute('aria-invalid')).toBe('true');
    expect(plz.getAttribute('aria-describedby')).toContain(error.id);
    await waitFor(() => expect(document.activeElement).toBe(plz));
    expect(api.createZone).not.toHaveBeenCalled();
  });

  it('lehnt einen Namen ab, den schon eine Zone hat, noch vor dem Senden', async () => {
    const api = fakeApi();
    renderZones(api);
    await card(NORTH_NAME);
    fireEvent.click(screen.getByRole('button', { name: 'Neue Zone' }));
    type('Name', 'altdorf (erfunden)');
    type('PLZ', '99905');
    type('Liefergebühr in €', '2');
    type('Mindestbestellwert in €', '12,50');
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      `${ALONE_NAME} gibt es schon. Jede Zone braucht einen eigenen Namen.`,
    );
    expect(api.createZone).not.toHaveBeenCalled();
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
    await card(NORTH_NAME);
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

// Ein Tipp, bevor die Effekte des letzten Zeichnens gelaufen sind (etwa kurz nach einer Antwort des Servers).
describe('OwnerZones: Fokus mit ausstehenden Effekten', () => {
  function setup() {
    const api = fakeApi();
    return renderForPendingEffects(() => (
      <OwnerZones
        api={api}
        connection="online"
        timezone={TZ}
        now={() => NOW}
        onSessionExpired={() => undefined}
        onSheetChange={() => undefined}
        onShowOverview={() => undefined}
      />
    ));
  }

  it('geht beim Öffnen einer Zone in das Blatt', async () => {
    const { tapBeforeEffects } = setup();
    const button = within(await card(NORTH_NAME)).getByRole('button', { name: /Bearbeiten/ });

    await tapBeforeEffects(() => button.click());

    const sheet = screen.getByRole('dialog', { name: NORTH_NAME });
    expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Zurück' }));
  });

  it('geht beim Schließen des Blatts zurück auf den Knopf der Zone', async () => {
    const { tapBeforeEffects } = setup();
    const sheet = await edit(NORTH_NAME);

    await tapBeforeEffects(() => within(sheet).getByRole('button', { name: 'Zurück' }).click());

    expect(document.activeElement).toBe(
      within(await card(NORTH_NAME)).getByRole('button', { name: /Bearbeiten/ }),
    );
  });
});

describe('OwnerZones: Laden bei Ausfall nennt die Ursache', () => {
  it('sagt ohne Verbindung, dass es mit der Verbindung kommt', async () => {
    renderZones(fakeApi({ status: 'failed' }), 'offline');
    expect(
      await screen.findByText(
        'Die Lieferzonen laden ohne Verbindung nicht. Sie kommen, sobald wieder Verbindung da ist.',
      ),
    ).toBeTruthy();
  });

  it('nennt bei gestörtem Server den Server und nicht die Verbindung', async () => {
    renderZones(fakeApi({ status: 'failed' }), 'degraded');
    expect(
      await screen.findByText(
        'Die Lieferzonen laden gerade nicht: Der Server ist gestört. Sie kommen, sobald er wieder antwortet.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/ohne Verbindung/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });
});
