import { fireEvent, render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import type { OwnerOffer, OwnerOffersResponse } from '@fluvo/schemas';
import type { GetOffersResult, OwnerOffersApi } from '../api/owner-offers';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { OwnerOffers } from './OwnerOffers';

// Gemeinsame Testdaten und Helfer der Seite „Angebote“: erfundene Angebote einer erfundenen Pizzeria, API
// hereingereicht, Uhr fest.

export const TZ = 'Europe/Berlin';
export const NOW = new Date('2026-10-06T10:00:00.000Z');

export const PIZZA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
export const SIZE_28 = '0c0c0c0c-0c0c-4c0c-8c0c-000000000028';
export const SMALL = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';
export const LARGE = '0c0c0c0c-0c0c-4c0c-8c0c-000000000002';
export const dish = (n: string) => `0b0b0b0b-0b0b-4b0b-8b0b-${n.padStart(12, '0')}`;

export const PIZZATAG = '44444444-4444-4444-8444-000000000001';
export const NUDELTAG = '44444444-4444-4444-8444-000000000002';
export const SCHNITZELTAG = '44444444-4444-4444-8444-000000000003';
export const FAMILIENTAG = '44444444-4444-4444-8444-000000000004';

export const ref = (id: string, name: string, archived = false) => ({ id, name, archived });
export const include = (
  n: string,
  number: string | null,
  name: string,
  size: string | null = null,
) => ({
  item: { id: dish(n), name, item_number: number, archived: false },
  size: size === null ? null : ref(size === 'klein' ? SMALL : LARGE, size),
  role: 'include' as const,
});

export const PIZZATAG_OFFER: OwnerOffer = {
  id: PIZZATAG,
  name: 'Pizzatag (erfunden)',
  price_cents: 600,
  weekdays: [1],
  order_types: ['delivery', 'pickup', 'takeaway'],
  active: true,
  selection: { mode: 'category', category: ref(PIZZA, 'Pizza'), size: ref(SIZE_28, '28 cm') },
  entries: [
    {
      item: { id: dish('21'), name: 'Pizza Tonno', item_number: '21', archived: false },
      size: null,
      role: 'exclude',
    },
    {
      item: { id: dish('10'), name: 'Pizza Rustica', item_number: '10', archived: false },
      size: null,
      role: 'exclude',
    },
  ],
  matched_item_count: 12,
  not_cheaper_items: [],
};

export const NUDELTAG_OFFER: OwnerOffer = {
  id: NUDELTAG,
  name: 'Nudeltag (erfunden)',
  price_cents: 890,
  weekdays: [2],
  order_types: ['delivery', 'pickup', 'takeaway'],
  active: true,
  selection: { mode: 'items' },
  entries: [
    include('133', '133', 'Penne Arrabbiata'),
    include('125', '125', 'Spaghetti Napoli'),
    include('126', '126', 'Spaghetti Bolognese'),
    include('127', '127', 'Tagliatelle Panna'),
  ],
  matched_item_count: 4,
  not_cheaper_items: [{ id: dish('127'), item_number: '127', name: 'Tagliatelle Panna' }],
};

export const SCHNITZELTAG_OFFER: OwnerOffer = {
  id: SCHNITZELTAG,
  name: 'Schnitzeltag (erfunden)',
  price_cents: 990,
  weekdays: [5, 1, 3],
  order_types: ['takeaway', 'pickup'],
  active: false,
  selection: { mode: 'items' },
  entries: [
    include('64', null, 'Kinderschnitzel'),
    include('61', '61', 'Schnitzel Wiener Art', 'klein'),
    include('61', '61', 'Schnitzel Wiener Art', 'groß'),
  ],
  matched_item_count: 2,
  not_cheaper_items: [],
};

export const FAMILIENTAG_OFFER: OwnerOffer = {
  id: FAMILIENTAG,
  name: 'Familientag (erfunden)',
  price_cents: 990,
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  order_types: ['delivery'],
  active: false,
  selection: { mode: 'category', category: ref(PIZZA, 'Pizza'), size: null },
  entries: [],
  matched_item_count: 12,
  // Ein Gericht der Kategorie, das in keinem Eintrag steht: Nummer und Name kommen vom Server.
  not_cheaper_items: [{ id: dish('23'), item_number: '23', name: 'Pizza Funghi (erfunden)' }],
};

// Reihenfolge wie vom Server: nach Name.
export const READ: OwnerOffersResponse = {
  offers: [FAMILIENTAG_OFFER, NUDELTAG_OFFER, PIZZATAG_OFFER, SCHNITZELTAG_OFFER],
  incomplete: [],
};

// Derselbe Stand, Pizzatag ausgeschaltet.
export const READ_PIZZATAG_OFF: OwnerOffersResponse = {
  ...READ,
  offers: READ.offers.map((offer) => (offer.id === PIZZATAG ? { ...offer, active: false } : offer)),
};

export const SWITCH_OFF = 'Ausschalten: Pizzatag (erfunden)';

export type Api = { [K in keyof OwnerOffersApi]: ReturnType<typeof vi.fn<OwnerOffersApi[K]>> };

export function fakeApi(...reads: GetOffersResult[]): Api {
  const answers = reads.length === 0 ? [{ status: 'ok', offers: READ } as const] : reads;
  let calls = 0;
  return {
    getOffers: vi.fn<OwnerOffersApi['getOffers']>(() => {
      const answer = answers[Math.min(calls, answers.length - 1)];
      calls += 1;
      return Promise.resolve(answer ?? { status: 'failed' });
    }),
    setActive: vi.fn<OwnerOffersApi['setActive']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
  };
}

// Ein Versprechen, das der Test selbst einlöst: für Antworten, die erst später kommen.
export function deferred<T>() {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

export function renderOffers(
  api: Api,
  { connection = 'online' }: { readonly connection?: ConnectionStatus } = {},
) {
  const onShowOverview = vi.fn();
  const onSessionExpired = vi.fn();
  const view = (status: ConnectionStatus) => (
    <OwnerOffers
      api={api}
      connection={status}
      timezone={TZ}
      now={() => NOW}
      onSessionExpired={onSessionExpired}
      onShowOverview={onShowOverview}
    />
  );
  const { rerender, unmount } = render(view(connection));
  return {
    onShowOverview,
    onSessionExpired,
    setConnection: (status: ConnectionStatus) => rerender(view(status)),
    // Verbindung kurz weg und zurück: Die Seite lädt dann von selbst neu.
    reconnect: () => {
      rerender(view('offline'));
      rerender(view('online'));
    },
    unmount,
  };
}

export async function pressSwitchOff(): Promise<HTMLElement> {
  await card('Pizzatag (erfunden)');
  const button = screen.getByRole('button', { name: SWITCH_OFF });
  button.focus();
  fireEvent.click(button);
  return button;
}

export function readOf(
  offers: readonly OwnerOffer[],
  incomplete: OwnerOffersResponse['incomplete'] = [],
) {
  return { status: 'ok', offers: { offers, incomplete } } as const;
}

// Das Euro-Format trennt mit einem geschützten Leerzeichen.
export function text(element: Element | null | undefined): string {
  return element?.textContent?.replace(/ /g, ' ') ?? '';
}

export async function card(name: string): Promise<HTMLElement> {
  const title = await screen.findByRole('heading', { level: 3, name });
  const li = title.closest('li');
  if (li === null) throw new Error(`card ${name} missing`);
  return li;
}

export function valueOf(scope: HTMLElement, label: string): string {
  return text(within(scope).getByText(label, { selector: 'dt' }).nextElementSibling);
}

export function stateOf(scope: HTMLElement): string {
  return text(scope.querySelector('.ocard__state'));
}

export function said(): string {
  return text(document.querySelector('.owner-page > p.visually-hidden[role="status"]'));
}

// Was eine Karte an bleibenden Fehler-Hinweisen trägt.
export function errorsOf(scope: HTMLElement): string[] {
  return [...scope.querySelectorAll('.note--error')].map((note) => text(note));
}

export function toastText(): string {
  return text(document.querySelector('.toast'));
}
