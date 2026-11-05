import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SessionInfo } from '@fluvo/schemas';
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

// Seitenaufbau der ANGEMELDETEN Hülle (ADR 0037): Kopf mit Wortmarke, genau eine
// Hauptüberschrift, ein Hauptbereich, ein Navigationsbereich "Ansichten" mit der Ansicht
// "Bestellungen". Seit der Anmeldung erscheint die Hülle erst nach einer gültigen Sitzung
// (GET /api/session 200). Die API wird hereingereicht (kein Netz). Geprüft wird Verhalten über
// ARIA-Rollen, nicht die Umsetzung.

const SESSION: SessionInfo = {
  user: {
    user_id: '11111111-1111-4111-8111-111111111111',
    display_name: 'Aushilfe Alex (erfunden)',
    role: 'annahme',
  },
  signed_in_at: '2026-10-06T10:00:00.000Z',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
};

// Eine angemeldete Sitzung ohne Netz.
const signedInApi: AuthApi = {
  async getSession() {
    return { status: 'ok', session: SESSION };
  },
  async listPeople() {
    return { status: 'ok', people: [SESSION.user] };
  },
  async login() {
    return { status: 'ok' };
  },
  async logout() {
    return { status: 'ok' };
  },
};

// Wartet, bis die Hülle da ist (die Abmelden-Aktion erscheint nur in der angemeldeten Hülle).
async function renderSignedIn(): Promise<void> {
  render(<App ordersApi={emptyOrdersApi} api={signedInApi} />);
  await screen.findByRole('button', { name: /Abmelden/i });
}

describe('App shell (angemeldet)', () => {
  it('zeigt unten die Ansicht "Bestellungen" als aktuelle Seite', async () => {
    await renderSignedIn();
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    const link = within(nav).getByRole('link', { name: 'Bestellungen' });
    expect(link.getAttribute('aria-current')).toBe('page');
    // Nur Symbol sichtbar, der Name steht für Vorleser im Link.
    expect(link.querySelector('svg')).not.toBeNull();
  });

  it('zeigt in der Navigationsleiste nur Ansichten, die es gibt', async () => {
    await renderSignedIn();
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    expect(within(nav).getAllByRole('link')).toHaveLength(2);
  });

  it('hat einen Kopfbereich mit der Wortmarke fluvo', async () => {
    await renderSignedIn();
    const banner = screen.getByRole('banner');
    expect(banner.textContent).toContain('fluvo');
  });

  it('nennt Vorlesern im Kopf auch die Oberfläche (Annahme)', async () => {
    await renderSignedIn();
    expect(screen.getByRole('banner').textContent).toContain('fluvo, Annahme');
  });

  it('hat genau eine Hauptüberschrift (h1)', async () => {
    await renderSignedIn();
    const h1s = screen.getAllByRole('heading', { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]?.textContent?.trim().length ?? 0).toBeGreaterThan(0);
  });

  it('hat genau einen Hauptbereich', async () => {
    await renderSignedIn();
    expect(screen.queryAllByRole('main')).toHaveLength(1);
  });

  it('setzt die Farben der Wortmarke nicht als SVG-Attribut (sondern über CSS)', async () => {
    // var() in SVG-Präsentationsattributen ist nicht in jedem Browser verlässlich; über CSS-Regeln
    // greifen die Tokens sicher, auch unter einer strengen Content-Security-Policy.
    render(<App ordersApi={emptyOrdersApi} api={signedInApi} />);
    await screen.findByRole('button', { name: /Abmelden/i });
    const mark = document.querySelector('.brand__mark');
    expect(mark).not.toBeNull();
    const colored = Array.from(mark?.querySelectorAll('[stroke], [fill]') ?? []).filter((el) => {
      const values = [el.getAttribute('stroke'), el.getAttribute('fill')];
      return values.some((v) => v !== null && v !== 'none');
    });
    expect(colored).toHaveLength(0);
  });
});
