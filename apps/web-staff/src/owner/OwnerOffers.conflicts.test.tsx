import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OwnerOffer } from '@fluvo/schemas';
import type { UpdateOfferOutcome } from '../api/owner-offers';
import {
  card,
  dish,
  fakeApi,
  group,
  include,
  LARGE,
  noticeOf,
  NUDELTAG_OFFER,
  openEdit,
  PIZZATAG_OFFER,
  press,
  READ,
  readOf,
  renderOffers,
  SCHNITZELTAG_OFFER,
  SMALL,
  text,
  type,
} from './owner-offers.test-support';

// Konflikte nach dem Neuladen im Blatt „Angebot“: Der Schlüssel gilt nicht über einen erreichten Zielstand hinaus,
// Größen-Überschneidungen durch ein anderes Gerät führen zum Neuausrichten, Hinweise am Feld und an der Zeile bleiben,
// solange der Konflikt besteht, und verschwinden, sobald die Eingabe dem gespeicherten Stand entspricht. Das letzte
// Speichern wird hier abgelehnt („nur der Inhaber“), damit das Blatt nach dem gesendeten Körper noch dasteht.
// Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const KEY = expect.stringMatching(/^[0-9a-f-]{36}$/);
const PRICE = 'Preis je Gericht in €';
const SCHNITZEL_61 = 'Nr. 61 · Schnitzel Wiener Art';
const SIZES_61 = `Größen für ${SCHNITZEL_61}`;
const OPEN_TAIL = 'Deine Änderungen sind noch nicht gespeichert — bitte prüfen und speichern.';

function listWith(offer: OwnerOffer) {
  return readOf(READ.offers.map((o) => (o.id === offer.id ? offer : o)));
}

function describedBy(element: Element): string[] {
  return (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => text(document.getElementById(id)));
}

function pressed(scope: HTMLElement, name: string): string | null {
  return within(scope).getByRole('button', { name }).getAttribute('aria-pressed');
}

// Der Schnitzeltag mit Nr. 61 nur in klein.
const SCHNITZEL_SMALL: OwnerOffer = {
  ...SCHNITZELTAG_OFFER,
  entries: SCHNITZELTAG_OFFER.entries.filter((entry) => entry.size?.name !== 'groß'),
};

// Öffnet `opened`, ändert etwas, bekommt nacheinander `answers` (danach „nur der Inhaber“) und die Listen `reads`.
async function saveWith(
  opened: OwnerOffer,
  reads: readonly OwnerOffer[],
  answers: readonly UpdateOfferOutcome[],
  change: (sheet: HTMLElement) => void,
) {
  const api = fakeApi(listWith(opened), ...reads.map(listWith));
  for (const answer of answers) api.update.mockResolvedValueOnce(answer);
  api.update.mockResolvedValue({ status: 'forbidden' });
  renderOffers(api);
  const sheet = await openEdit(opened.name);
  await within(sheet).findByRole('searchbox');
  change(sheet);
  for (let round = 1; round <= answers.length; round += 1) {
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.getOffers).toHaveBeenCalledTimes(round + 1));
    await waitFor(() => expect(noticeOf(sheet)).not.toBe(''));
  }
  const notice = noticeOf(sheet);
  return { api, sheet, notice };
}

async function sendAgain(api: ReturnType<typeof fakeApi>, sheet: HTMLElement) {
  const calls = api.update.mock.calls.length;
  press(sheet, 'Speichern');
  await waitFor(() => expect(api.update).toHaveBeenCalledTimes(calls + 1));
  return api.update.mock.calls[calls]?.[1];
}

describe('OwnerOffers: Schlüssel nach erreichtem Zielstand', () => {
  it('nimmt nach „unklar, aber schon gespeichert“ beim nächsten gleichen Speichern einen neuen Schlüssel', async () => {
    const api = fakeApi(
      { status: 'ok', offers: READ },
      listWith({ ...PIZZATAG_OFFER, price_cents: 550 }),
      { status: 'ok', offers: READ },
    );
    api.update
      .mockResolvedValueOnce({ status: 'unclear' })
      .mockResolvedValueOnce({ status: 'ok', changed: true });
    const view = renderOffers(api);
    const first = await openEdit(PIZZATAG_OFFER.name);
    type(first, PRICE, '5,50');
    press(first, 'Speichern');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Ein anderes Gerät hat den Preis zurückgedreht.
    view.reconnect();
    await waitFor(() => expect(api.getOffers).toHaveBeenCalledTimes(3));
    const scope = await card(PIZZATAG_OFFER.name);
    await waitFor(() => expect(text(scope)).toContain('6,00'));
    const again = await openEdit(PIZZATAG_OFFER.name);
    type(again, PRICE, '5,50');
    press(again, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update.mock.calls[1]?.[1]).toEqual({ price_cents: 550, idempotency_key: KEY });
    expect(api.update.mock.calls[1]?.[1].idempotency_key).not.toBe(
      api.update.mock.calls[0]?.[1].idempotency_key,
    );
  });
});

describe('OwnerOffers: Größen überschneiden sich durch ein anderes Gerät', () => {
  const OVERLAP: UpdateOfferOutcome = {
    status: 'conflict',
    error: 'overlapping_sizes',
    itemIds: [dish('61')],
  };

  it('richtet nach „Jede Größe“ neu aus und schickt alle gespeicherten Größen heraus', async () => {
    const { api, sheet } = await saveWith(SCHNITZEL_SMALL, [SCHNITZELTAG_OFFER], [OVERLAP], (s) => {
      press(group(s, SIZES_61), 'Jede Größe');
    });
    expect(await sendAgain(api, sheet)).toEqual({
      add_items: [{ item_id: dish('61'), size_id: null }],
      remove_items: [
        { item_id: dish('61'), size_id: SMALL },
        { item_id: dish('61'), size_id: LARGE },
      ],
      idempotency_key: KEY,
    });
  });

  it('richtet nach einer Größe neu aus, wenn anderswo „Jede Größe“ gespeichert ist', async () => {
    const anySize: OwnerOffer = {
      ...SCHNITZELTAG_OFFER,
      entries: [
        include('64', null, 'Kinderschnitzel'),
        include('61', '61', 'Schnitzel Wiener Art'),
      ],
    };
    const { api, sheet } = await saveWith(SCHNITZEL_SMALL, [anySize], [OVERLAP], (s) => {
      press(group(s, SIZES_61), 'groß');
    });
    expect(await sendAgain(api, sheet)).toEqual({
      add_items: [
        { item_id: dish('61'), size_id: SMALL },
        { item_id: dish('61'), size_id: LARGE },
      ],
      remove_items: [{ item_id: dish('61'), size_id: null }],
      idempotency_key: KEY,
    });
  });

  it('zeigt den Fehler am Gericht, wenn das Angebot unverändert ist', async () => {
    const api = fakeApi();
    api.update.mockResolvedValue(OVERLAP);
    renderOffers(api);
    const sheet = await openEdit(SCHNITZELTAG_OFFER.name);
    await within(sheet).findByRole('searchbox');
    press(group(sheet, SIZES_61), 'Jede Größe');
    press(sheet, 'Speichern');
    await waitFor(() =>
      expect(
        group(
          sheet,
          `${SIZES_61} „Jede Größe“ und eine bestimmte Größe überschneiden sich. Bitte eins wählen.`,
        ),
      ).toBeTruthy(),
    );
    expect(noticeOf(sheet)).toBe('');
  });
});

describe('OwnerOffers: Hinweise bei einem Konflikt', () => {
  const SAVED_890 = 'Inzwischen gespeichert: 8,90 €. Beim Speichern gilt deine Eingabe.';

  it('behält den Hinweis am Feld auch nach einem zweiten Neuladen', async () => {
    const other = { ...PIZZATAG_OFFER, price_cents: 890 };
    const unclear: UpdateOfferOutcome = { status: 'unclear' };
    const { sheet } = await saveWith(PIZZATAG_OFFER, [other, other], [unclear, unclear], (s) => {
      type(s, PRICE, '5,50');
    });
    expect(describedBy(within(sheet).getByLabelText(PRICE))).toContain(SAVED_890);
  });

  it('nimmt den Hinweis am Feld weg, sobald die Eingabe dem gespeicherten Wert entspricht', async () => {
    const other = { ...PIZZATAG_OFFER, price_cents: 890 };
    const { sheet } = await saveWith(PIZZATAG_OFFER, [other], [{ status: 'not_found' }], (s) => {
      type(s, PRICE, '5,50');
    });
    const price = within(sheet).getByLabelText(PRICE);
    expect(describedBy(price)).toContain(SAVED_890);
    type(sheet, PRICE, '8,90');
    expect(describedBy(price)).not.toContain(SAVED_890);
  });

  it('nennt den gespeicherten Wert bei den Tagen im Namen der Gruppe', async () => {
    const other = { ...PIZZATAG_OFFER, weekdays: [1, 3] };
    const { sheet } = await saveWith(PIZZATAG_OFFER, [other], [{ status: 'not_found' }], (s) => {
      press(s, 'Dienstag');
    });
    expect(
      group(sheet, 'Gilt an Inzwischen gespeichert: Mo, Mi. Beim Speichern gilt deine Eingabe.'),
    ).toBeTruthy();
  });

  it('zeigt an der Zeile, dass ein geändertes Gericht anderswo herausgenommen wurde, und schickt die Eingabe', async () => {
    const without61: OwnerOffer = {
      ...SCHNITZELTAG_OFFER,
      entries: [include('64', null, 'Kinderschnitzel')],
    };
    const { api, sheet } = await saveWith(
      SCHNITZELTAG_OFFER,
      [without61],
      [{ status: 'not_found' }],
      (s) => {
        press(group(s, SIZES_61), 'groß');
      },
    );
    expect(describedBy(group(sheet, SIZES_61))).toContain(
      'Inzwischen aus dem Angebot genommen. Beim Speichern gilt deine Eingabe.',
    );
    expect(await sendAgain(api, sheet)).toEqual({
      add_items: [{ item_id: dish('61'), size_id: SMALL }],
      idempotency_key: KEY,
    });
  });

  it('zeigt an der Zeile die anderswo gespeicherten Größen und nimmt den Hinweis bei gleicher Wahl weg', async () => {
    const { sheet } = await saveWith(
      SCHNITZELTAG_OFFER,
      [SCHNITZEL_SMALL],
      [{ status: 'not_found' }],
      (s) => {
        press(group(s, SIZES_61), 'Jede Größe');
      },
    );
    const sizes = group(sheet, SIZES_61);
    const saved = 'Inzwischen gespeichert: nur klein. Beim Speichern gilt deine Eingabe.';
    expect(describedBy(sizes)).toContain(saved);
    press(sizes, 'klein');
    expect(pressed(group(sheet, SIZES_61), 'klein')).toBe('true');
    expect(describedBy(group(sheet, SIZES_61))).not.toContain(saved);
  });
});

describe('OwnerOffers: anderswo geänderte, nicht angefasste Teile', () => {
  it('übernimmt ein anderswo entferntes Gericht und fügt es nicht wieder hinzu', async () => {
    const other: OwnerOffer = {
      ...NUDELTAG_OFFER,
      entries: NUDELTAG_OFFER.entries.filter((entry) => entry.item.id !== dish('125')),
    };
    const { api, sheet, notice } = await saveWith(
      NUDELTAG_OFFER,
      [other],
      [{ status: 'not_found' }],
      (s) => {
        press(s, 'Mittwoch');
      },
    );
    expect(notice).toBe(`Inzwischen geändert: 1 Gericht entfernt. ${OPEN_TAIL}`);
    expect(within(sheet).getByRole('list', { name: 'Gewählte Gerichte · 3' })).toBeTruthy();
    expect(await sendAgain(api, sheet)).toEqual({ weekdays: [2, 3], idempotency_key: KEY });
  });

  it('übernimmt eine anderswo entfernte Ausnahme und nimmt sie nicht wieder auf', async () => {
    const other: OwnerOffer = {
      ...PIZZATAG_OFFER,
      entries: PIZZATAG_OFFER.entries.filter((entry) => entry.item.id !== dish('21')),
    };
    const { api, sheet, notice } = await saveWith(
      PIZZATAG_OFFER,
      [other],
      [{ status: 'not_found' }],
      (s) => {
        press(s, 'Dienstag');
      },
    );
    expect(notice).toBe(`Inzwischen geändert: 1 Ausnahme entfernt. ${OPEN_TAIL}`);
    expect(within(sheet).getByRole('list', { name: 'Ausnahmen · 1' })).toBeTruthy();
    expect(await sendAgain(api, sheet)).toEqual({ weekdays: [1, 2], idempotency_key: KEY });
  });

  it('übernimmt anderswo geänderte Tage, wenn hier nur der Preis geändert ist', async () => {
    const other = { ...PIZZATAG_OFFER, weekdays: [1, 3] };
    const { api, sheet, notice } = await saveWith(
      PIZZATAG_OFFER,
      [other],
      [{ status: 'not_found' }],
      (s) => {
        type(s, PRICE, '5,50');
      },
    );
    expect(notice).toBe(`Inzwischen geändert: Tage. ${OPEN_TAIL}`);
    expect(pressed(group(sheet, 'Gilt an'), 'Mittwoch')).toBe('true');
    expect(await sendAgain(api, sheet)).toEqual({ price_cents: 550, idempotency_key: KEY });
  });
});
