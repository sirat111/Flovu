import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { OpenOrderListItem } from '@fluvo/schemas';
import { NowBar } from './NowBar';

// Jetzt-Leiste (Prototyp annahme-uebersicht, `nowBar()`): steht eine unquittierte KI-Bestellung an,
// zeigt die Leiste die erste in der Reihenfolge des Servers — die App urteilt nicht selbst — mit der
// Eingangszeit groß, „Neue KI-Bestellung" und Nummer · Art · Adresszeile; kein Name, kein Preis.
// „Quittieren" kommt bald (AP-068), „Ansehen" öffnet das Blatt. Kein Restzeit-Balken und kein „über
// der Zeit", solange es keinen Druck und keine zugesagte Zeit gibt. Sonst: „Alles im Fluss."

const BUSINESS_DAY = '2026-10-06';

function order(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000001',
    order_number: '0412',
    order_type: 'delivery',
    channel: 'voice',
    acknowledged: false,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T16:05:00.000Z', // 18:05 Europe/Berlin
    contact_name: 'Erika Beispiel (erfunden)',
    total_cents: 2340,
    delivery_address: {
      street: 'Musterweg',
      house_number: '12',
      city_district: 'Beispielstadt-Mitte',
    },
    ...overrides,
  };
}

const MANUAL = order({
  id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000002',
  order_number: '0400',
  channel: 'manual',
  acknowledged: true,
});
const ACKED_VOICE = order({
  id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000003',
  order_number: '0401',
  acknowledged: true,
});

function renderBar(
  orders: readonly OpenOrderListItem[],
  opts: { readonly timezone?: string; readonly onOpen?: () => void } = {},
) {
  const onOpen = vi.fn(opts.onOpen);
  render(<NowBar orders={orders} timezone={opts.timezone ?? 'Europe/Berlin'} onOpen={onOpen} />);
  return { bar: screen.getByRole('region', { name: 'Jetzt' }), onOpen };
}

describe('NowBar: unquittierte KI-Bestellung', () => {
  it('zeigt „Neue KI-Bestellung", die Eingangszeit und Nummer · Art · Adresszeile', () => {
    const { bar } = renderBar([MANUAL, order()]);
    const text = bar.textContent ?? '';

    expect(text).toContain('Neue KI-Bestellung');
    expect(text).toContain('18:05');
    expect(text).toContain('0412 · Lieferung · Musterweg 12, Beispielstadt-Mitte');
  });

  it('hebt die Eingangszeit als eigenes Element hervor', () => {
    const { bar } = renderBar([order()]);
    const time = within(bar).getByText('18:05');
    expect(time.textContent).toBe('18:05');
    expect(time.closest('.now__time')).not.toBeNull();
  });

  it('nimmt die Eingangszeit aus der Zeitzone des Restaurants', () => {
    // 16:05 UTC ist in New York (Sommerzeit) 12:05.
    const { bar } = renderBar([order()], { timezone: 'America/New_York' });
    expect(bar.textContent ?? '').toContain('12:05');
    expect(bar.textContent ?? '').not.toContain('18:05');
  });

  it('nennt keinen Namen und keinen Betrag', () => {
    const { bar } = renderBar([order()]);
    const text = bar.textContent ?? '';
    expect(text).not.toContain('Erika Beispiel (erfunden)');
    expect(text).not.toMatch(/23,40|€/);
  });

  it('zeigt bei Abholung keine Adresszeile', () => {
    const { bar } = renderBar([order({ order_type: 'pickup', delivery_address: null })]);
    const text = bar.textContent ?? '';
    expect(text).toContain('0412 · Abholung');
    expect(text).not.toContain('Musterweg');
  });

  it('nimmt die erste in der Reihenfolge des Servers, ohne selbst zu sortieren', () => {
    const later = order({
      id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000010',
      order_number: '0420',
      received_at: '2026-10-06T16:30:00.000Z',
    });
    const earlier = order({
      id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000011',
      order_number: '0419',
      received_at: '2026-10-06T16:00:00.000Z',
    });
    const { bar } = renderBar([later, earlier]);
    const text = bar.textContent ?? '';

    expect(text).toContain('0420 · Lieferung');
    expect(text).not.toContain('0419 · Lieferung');
  });

  it('zeigt „+ N weitere" bei mehreren unquittierten KI-Bestellungen', () => {
    const second = order({ id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000020', order_number: '0421' });
    const third = order({ id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000021', order_number: '0422' });
    const { bar } = renderBar([order(), MANUAL, second, ACKED_VOICE, third]);

    expect(bar.textContent ?? '').toMatch(/\+ 2 weitere/);
  });

  it('zeigt „+ N weitere" nicht bei genau einer', () => {
    const { bar } = renderBar([order(), MANUAL]);
    expect(bar.textContent ?? '').not.toMatch(/weitere/);
  });

  it('bietet „Quittieren" als „kommt bald" an, ohne die Bestellung zu öffnen', () => {
    const { bar, onOpen } = renderBar([order()]);
    const ack = within(bar).getByRole('button', { name: /Quittieren/ });
    expect(ack.textContent ?? '').toContain('Bald');

    fireEvent.click(ack);

    const statuses = screen.getAllByRole('status').map((el) => el.textContent ?? '');
    expect(statuses.some((t) => t.includes('Diese Funktion kommt bald.'))).toBe(true);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('öffnet mit „Ansehen" genau diese Bestellung', () => {
    const { bar, onOpen } = renderBar([MANUAL, order()]);
    const view = within(bar).getByRole('button', { name: /Ansehen/ });

    fireEvent.click(view);

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith('0f0f0f0f-0f0f-4f0f-8f0f-000000000001', '0412', view);
  });

  it('zeigt keinen Balken und kein „über der Zeit"', () => {
    const { bar } = renderBar([order()]);
    expect(within(bar).queryByRole('progressbar')).toBeNull();
    expect(bar.querySelector('.now__bar')).toBeNull();
    expect(bar.textContent ?? '').not.toMatch(/über der Zeit|Min\b|Restzeit/);
  });
});

describe('NowBar: nichts zu quittieren', () => {
  it('sagt „Alles im Fluss." und bietet keine Knöpfe an', () => {
    const { bar } = renderBar([MANUAL, ACKED_VOICE]);

    expect(bar.textContent ?? '').toContain('Alles im Fluss.');
    expect(within(bar).queryAllByRole('button')).toHaveLength(0);
    expect(bar.textContent ?? '').not.toContain('Neue KI-Bestellung');
  });

  it('wertet eine Bestellung von Hand nie als unquittiert', () => {
    const { bar } = renderBar([order({ channel: 'manual', acknowledged: false })]);
    expect(bar.textContent ?? '').toContain('Alles im Fluss.');
  });
});
