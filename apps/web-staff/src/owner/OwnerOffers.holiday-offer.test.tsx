import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OwnerOffer } from '@fluvo/schemas';
import {
  card,
  fakeApi,
  group,
  noticeOf,
  openEdit,
  openNew,
  pick,
  PIZZATAG_OFFER,
  press,
  READ,
  readOf,
  renderOffers,
  type,
  valueOf,
} from './owner-offers.test-support';

// Ein Angebot mit Feiertag (ADR 0065, Variante B): Es gilt an seinen Wochentagen oder zusätzlich an den Feiertagen,
// die der Inhaber auf derselben Seite einträgt. Ohne Wochentag nur mit Feiertag; ohne beides sagt die Seite, was
// fehlt, und der Server lehnt mit `no_days` ab. Die App rechnet nichts. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const KEY = expect.stringMatching(/^[0-9a-f-]{36}$/);
const NAME = PIZZATAG_OFFER.name;
const HOLIDAY_CHIP = 'Feiertag, gilt zusätzlich an den eingetragenen Feiertagen';
const DAYS_MISSING = 'Bitte mindestens einen Tag oder „Feiertag“ wählen.';

const SUNDAY_AND_HOLIDAYS: OwnerOffer = { ...PIZZATAG_OFFER, weekdays: [0], holidays: true };
const HOLIDAYS_ONLY: OwnerOffer = { ...PIZZATAG_OFFER, weekdays: [], holidays: true };

function listWith(offer: OwnerOffer) {
  return readOf(READ.offers.map((o) => (o.id === offer.id ? offer : o)));
}

describe('OwnerOffers: Tage mit Feiertag in der Liste', () => {
  it('nennt „Sonntag, Feiertage“ und „Nur an Feiertagen“', async () => {
    renderOffers(fakeApi(listWith(SUNDAY_AND_HOLIDAYS)));
    expect(valueOf(await card(NAME), 'Tage')).toBe('Sonntag, Feiertage');
  });

  it('nennt ein reines Feiertags-Angebot so und weiter „Gilt heute nicht“ nach dem Server', async () => {
    renderOffers(fakeApi(listWith({ ...HOLIDAYS_ONLY, applies_today: false })));
    expect(valueOf(await card(NAME), 'Tage')).toBe('Nur an Feiertagen · Gilt heute nicht');
  });

  it('zeigt „kein kommender Feiertag“ als Hinweis, nicht als Mangel des Angebots', async () => {
    renderOffers(
      fakeApi(
        readOf(
          READ.offers.map((o) => (o.id === HOLIDAYS_ONLY.id ? HOLIDAYS_ONLY : o)),
          [{ offer_id: HOLIDAYS_ONLY.id, problem: 'no_upcoming_holiday' }],
        ),
      ),
    );
    const scope = await card(NAME);
    const note = within(scope).getByText('Kein kommender Feiertag eingetragen').closest('.note');
    expect(note?.classList.contains('note--info')).toBe(true);
    expect(scope.querySelector('.note--warning')).toBeNull();
    expect(scope.querySelector('.ocard__state')?.textContent).not.toContain('unvollständig');
    const toggle = within(scope).getByRole('button', { name: /^Ausschalten/ });
    const described = (toggle.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
    expect(described).toContain('Kein kommender Feiertag eingetragen');
  });
});

describe('OwnerOffers: Feiertag im Blatt', () => {
  it('bietet „Feiertag“ hinter Sonntag in „Gilt an“ und schickt ihn beim Anlegen mit', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openNew();
    await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' });
    const days = group(sheet, 'Gilt an');
    const chips = within(days).getAllByRole('button');
    expect(chips.at(-1)?.textContent).toContain('Feiertag');
    expect(chips.at(-2)?.textContent).toContain('So');
    type(sheet, 'Name', 'Feiertagspizza (erfunden)');
    type(sheet, 'Preis je Gericht in €', '7,00');
    const holiday = press(sheet, HOLIDAY_CHIP);
    expect(holiday.getAttribute('aria-pressed')).toBe('true');
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
    press(sheet, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create.mock.calls[0]?.[0]).toMatchObject({ weekdays: [], holidays: true });
  });

  it('erklärt „Feiertag“ unter den Tagen und verknüpft den Satz mit der Gruppe', async () => {
    renderOffers(fakeApi());
    const sheet = await openNew();
    const days = group(sheet, 'Gilt an');
    const described = (days.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
    expect(described).toBe(
      'Feiertag: zusätzlich an den eingetragenen Feiertagen. Ein Feiertag schaltet keinen Wochentag ab.',
    );
  });

  it('sagt ohne Tag und ohne Feiertag, was fehlt, an der Gruppe', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openNew();
    await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' });
    press(sheet, 'Anlegen');
    await waitFor(() => expect(group(sheet, `Gilt an ${DAYS_MISSING}`)).toBeTruthy());
    expect(api.create).not.toHaveBeenCalled();
  });

  it('zeigt die Ablehnung „kein Tag“ des Servers an der Gruppe', async () => {
    const api = fakeApi();
    api.update.mockResolvedValue({ status: 'conflict', error: 'no_days', itemIds: [] });
    renderOffers(api);
    const sheet = await openEdit(NAME);
    press(sheet, 'Dienstag');
    press(sheet, 'Speichern');
    await waitFor(() => expect(group(sheet, `Gilt an ${DAYS_MISSING}`)).toBeTruthy());
  });

  it('öffnet ein reines Feiertags-Angebot mit gedrücktem „Feiertag“ und ändert es auf einen Wochentag', async () => {
    const api = fakeApi(listWith(HOLIDAYS_ONLY));
    renderOffers(api);
    const sheet = await openEdit(NAME);
    expect(
      within(sheet).getByRole('button', { name: HOLIDAY_CHIP }).getAttribute('aria-pressed'),
    ).toBe('true');
    press(sheet, 'Montag');
    press(sheet, HOLIDAY_CHIP);
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(api.update.mock.calls[0]).toEqual([
      PIZZATAG_OFFER.id,
      { weekdays: [1], holidays: false, idempotency_key: KEY },
    ]);
  });

  it('schickt beim Ändern nur „Feiertag“, wenn sonst nichts anders ist', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openEdit(NAME);
    press(sheet, HOLIDAY_CHIP);
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(api.update.mock.calls[0]?.[1]).toEqual({ holidays: true, idempotency_key: KEY });
  });
});

describe('OwnerOffers: Feiertag nach dem Neuladen', () => {
  it('übernimmt einen anderswo gesetzten Feiertag, wenn das Blatt ihn nicht angefasst hat', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, listWith(SUNDAY_AND_HOLIDAYS));
    api.update
      .mockResolvedValueOnce({ status: 'unclear' })
      .mockResolvedValueOnce({ status: 'forbidden' });
    renderOffers(api);
    const sheet = await openEdit(NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    press(sheet, 'Speichern');
    await waitFor(() => expect(noticeOf(sheet)).not.toBe(''));
    expect(
      within(sheet).getByRole('button', { name: HOLIDAY_CHIP }).getAttribute('aria-pressed'),
    ).toBe('true');
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update.mock.calls[1]?.[1]).toEqual({ price_cents: 550, idempotency_key: KEY });
  });

  it('behält das eigene „Feiertag“ bei einem Konflikt und nennt den gespeicherten Stand an der Gruppe', async () => {
    const elsewhere: OwnerOffer = { ...PIZZATAG_OFFER, weekdays: [2] };
    const api = fakeApi({ status: 'ok', offers: READ }, listWith(elsewhere));
    api.update
      .mockResolvedValueOnce({ status: 'unclear' })
      .mockResolvedValueOnce({ status: 'forbidden' });
    renderOffers(api);
    const sheet = await openEdit(NAME);
    press(sheet, HOLIDAY_CHIP);
    press(sheet, 'Speichern');
    await waitFor(() => expect(noticeOf(sheet)).not.toBe(''));
    expect(
      group(sheet, 'Gilt an Inzwischen gespeichert: Dienstag. Beim Speichern gilt deine Eingabe.'),
    ).toBeTruthy();
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update.mock.calls[1]?.[1]).toEqual({
      weekdays: [1],
      holidays: true,
      idempotency_key: KEY,
    });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
