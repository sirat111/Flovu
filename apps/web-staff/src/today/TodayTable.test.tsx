import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DayOrderListItem, OrderListAddress } from '@fluvo/schemas';
import { TodayTable } from './TodayTable';

// Zeile der Seite „Heute“ für eine Lieferung, deren Straße oder Hausnummer noch fehlt: Sie zeigt, was da
// ist, und nie das Wort „null“. Erfundene Testdaten.

function delivery(address: OrderListAddress): DayOrderListItem {
  return {
    id: '0d1d0d1d-0d1d-4d1d-8d1d-0d1d0d1d0d21',
    order_number: '1071',
    order_type: 'delivery',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: '2026-10-06',
    received_at: '2026-10-06T16:00:00.000Z',
    contact_name: 'Erika Beispiel (erfunden)',
    total_cents: 1500,
    manual_total: false,
    delivery_address: address,
    delivery_address_pending: true,
    status: 'received',
    ended_at: null,
    reason_code: null,
  };
}

describe('TodayTable: Lieferung mit Lücke in der Adresse', () => {
  it.each([
    {
      title: 'nur den Ortsteil',
      address: { street: null, house_number: null, city_district: 'Altdorf (erfunden)' },
      expected: 'Altdorf (erfunden)',
    },
    {
      title: 'nur die Hausnummer',
      address: { street: null, house_number: '7a', city_district: null },
      expected: '7a',
    },
    {
      title: '„ohne Adresse“',
      address: { street: null, house_number: null, city_district: null },
      expected: 'ohne Adresse',
    },
  ])('nennt $title und nie „null“', ({ address, expected }) => {
    const { container } = render(
      <TodayTable
        orders={[delivery(address)]}
        timezone="Europe/Berlin"
        businessDate="2026-10-06"
        captionParts={[]}
      />,
    );

    expect(container.querySelector('.who__sub')?.textContent).toBe(expected);
    expect(container.textContent ?? '').not.toMatch(/null|undefined/);
  });
});
