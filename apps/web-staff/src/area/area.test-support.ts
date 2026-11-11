import { fireEvent, screen, within } from '@testing-library/react';
import { OrderingMenuSchema, type PersonForDevice, type SessionInfo } from '@fluvo/schemas';
import type { AuthApi, GetSessionResult, LogoutResult } from '../api/auth';
import type { NewOrderApi } from '../api/new-order';
import type { OrderCommandResult, OrdersApi } from '../api/orders';

// Gemeinsames der Tests zu Bereichswahl und Inhaberbereich: erfundene Personen, ein Server im Speicher, der
// sich die Sitzung merkt wie der echte (eine je Gerät, die Rolle kommt aus der Sitzung).

export const ALEX: PersonForDevice = {
  user_id: '11111111-1111-4111-8111-111111111111',
  display_name: 'Aushilfe Alex (erfunden)',
  role: 'annahme',
};
export const OWNER: PersonForDevice = {
  user_id: '22222222-2222-4222-8222-222222222222',
  display_name: 'Inhaber Test (erfunden)',
  role: 'owner',
};

export function sessionOf(user: PersonForDevice): SessionInfo {
  return {
    user,
    signed_in_at: '2026-10-06T10:00:00.000Z',
    tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
    restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
    timezone: 'Europe/Berlin',
    business_day: '2026-10-06',
    server_time: '2026-10-06T10:05:00.000Z',
  };
}

export interface FakeAuth {
  readonly api: AuthApi;
  readonly calls: { getSession: number; listPeople: number; login: string[]; logout: number };
  // Die Sitzung, die der Server gerade hält; `null`: keine.
  session: SessionInfo | null;
  // Antwort auf das nächste Abmelden; ohne Angabe gelingt es.
  logoutReply: LogoutResult | null;
  // Liste, die das Gerät sieht; Tests mit veralteter Rolle ändern sie.
  people: readonly PersonForDevice[];
  // Rolle, die der Server beim Anmelden wirklich vergibt, abweichend von der Liste.
  roleOnLogin: PersonForDevice['role'] | null;
}

export function fakeAuth(initial: SessionInfo | null = null): FakeAuth {
  const fake: FakeAuth = {
    calls: { getSession: 0, listPeople: 0, login: [], logout: 0 },
    session: initial,
    logoutReply: null,
    people: [ALEX, OWNER],
    roleOnLogin: null,
    api: {
      async getSession(): Promise<GetSessionResult> {
        fake.calls.getSession += 1;
        return fake.session === null
          ? { status: 'unauthenticated' }
          : { status: 'ok', session: fake.session };
      },
      async listPeople() {
        fake.calls.listPeople += 1;
        return { status: 'ok', people: fake.people };
      },
      async login(_code, userId) {
        fake.calls.login.push(userId);
        const person = fake.people.find((candidate) => candidate.user_id === userId);
        if (person === undefined) return { status: 'invalid' };
        fake.session = sessionOf({ ...person, role: fake.roleOnLogin ?? person.role });
        return { status: 'ok' };
      },
      async logout() {
        fake.calls.logout += 1;
        const reply = fake.logoutReply;
        if (reply !== null && reply.status !== 'ok' && reply.status !== 'unauthenticated') {
          return reply;
        }
        fake.session = null;
        return reply ?? { status: 'ok' };
      },
    },
  };
  return fake;
}

export const emptyOrdersApi: OrdersApi = {
  async listOrders(view) {
    return view === 'open'
      ? {
          status: 'ok',
          view,
          list: {
            orders: [],
            incomplete: [],
            truncated: false,
            server_time: '2026-10-06T10:05:00.000Z',
            preorder_highlight_minutes: 30,
          },
        }
      : { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } };
  },
  async advanceOrder(): Promise<OrderCommandResult> {
    return { status: 'error' };
  },
  async cancelOrder(): Promise<OrderCommandResult> {
    return { status: 'error' };
  },
  completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
  async acknowledgeOrder(): Promise<OrderCommandResult> {
    return { status: 'error' };
  },
  async getOrderDetail() {
    return { status: 'not_found' };
  },
};

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000001',
      name: 'Pizza',
      items: [
        {
          id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000023',
          name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          available: true,
          variants: [
            { id: '0d1d0d1d-0d1d-4d1d-8d1d-000000002302', name: 'groß', price_cents: 1150 },
          ],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

export const newOrderApi: NewOrderApi = {
  async getMenu() {
    return { status: 'ok', menu: MENU };
  },
  async getDeliveryPlaces() {
    return { status: 'ok', places: [], incompleteCount: 0 };
  },
  async searchMenu() {
    return { status: 'ok', suggestions: [] };
  },
  async searchStreets() {
    return { status: 'ok', suggestions: [] };
  },
  async previewOrder() {
    return new Promise(() => undefined);
  },
  async createOrder() {
    return { status: 'unclear' };
  },
  async getOrderDetail() {
    return { status: 'not_found' };
  },
};

export const LOGO_NAME = /Zur Bereichswahl/;

export function tapLogo(): void {
  fireEvent.click(screen.getByRole('button', { name: LOGO_NAME }));
}

export function areaTile(name: 'Annahme' | 'Inhaber'): HTMLElement {
  const nav = screen.getByRole('navigation', { name: 'Bereich' });
  return within(nav).getByRole('button', { name: new RegExp(`^${name}`) });
}

// Gerät eingerichtet, keine Sitzung: Die App beginnt auf der Wahl; dieser Schritt führt zur Personenliste.
export async function chooseAnnahme(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: /^Annahme/ }));
}

export async function findChoice(): Promise<HTMLElement> {
  return screen.findByRole('heading', { name: 'Wähle deinen Bereich' });
}

export async function signInWithPin(person: RegExp, pin: readonly string[]): Promise<void> {
  fireEvent.click(await within(screen.getByRole('main')).findByRole('button', { name: person }));
  for (const digit of pin) {
    fireEvent.click(screen.getByRole('button', { name: digit }));
  }
  fireEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
}

// Eine Eingabe mit Artikel 23 auf „Neue Bestellung“, geöffnet über den Kopfknopf.
export async function openDraftWithItem(): Promise<void> {
  const group = await screen.findByRole('group', { name: 'Neue Bestellung' });
  fireEvent.click(within(group).getByRole('button', { name: /Lieferung/ }));
  fireEvent.click(
    await screen.findByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }),
  );
  await screen.findByRole('list', { name: 'Positionen' });
}
