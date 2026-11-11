import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AuthApi } from './api/auth';
import { App } from './App';
import type { OrdersApi, OrderCommandResult } from './api/orders';

// Lese-API ohne Netz: leere offene Liste, damit die eingebundene Übersicht nicht gegen ein echtes
// `fetch` läuft. Geprüft wird hier die Anmeldung bzw. die Hülle, nicht die Übersicht.
const emptyOrdersApi: OrdersApi = {
  async listOrders() {
    return {
      status: 'ok',
      view: 'open',
      list: {
        orders: [],
        incomplete: [],
        server_time: '2026-10-06T10:05:00.000Z',
        preorder_highlight_minutes: 30,
        truncated: false,
      },
    };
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

// Rauchtest der Werkzeugkette: die App rendert und hat genau einen Hauptbereich (<main>). Seit der
// Anmeldung braucht die App eine hereingereichte API und beginnt asynchron auf dem
// Einrichtungs-/Anmeldeweg; jeder Zustand hat genau einen <main>.
const unauthenticatedApi: AuthApi = {
  async getSession() {
    return { status: 'unauthenticated' };
  },
  async listPeople() {
    return { status: 'device_unknown' };
  },
  async login() {
    return { status: 'invalid' };
  },
  async logout() {
    return { status: 'unauthenticated' };
  },
};

describe('App', () => {
  it('rendert genau einen Hauptbereich', async () => {
    render(<App ordersApi={emptyOrdersApi} api={unauthenticatedApi} />);
    // Ohne Geräte-Code und ohne Sitzung: der Einrichtungsbildschirm.
    await screen.findByRole('heading', { name: /Tablet einrichten/i });
    expect(screen.queryAllByRole('main')).toHaveLength(1);
  });
});
