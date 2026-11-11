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
    due_at: null,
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

describe('TodayTable: Kennzeichnung der Lücke', () => {
  const GAP = { street: null, house_number: null, city_district: 'Altdorf (erfunden)' };

  function text(order: DayOrderListItem): string {
    const { container } = render(
      <TodayTable
        orders={[order]}
        timezone="Europe/Berlin"
        businessDate="2026-10-06"
        captionParts={[]}
      />,
    );
    return container.textContent ?? '';
  }

  it('offen mit Zeit: „bis HH:MM“ vom Server in der Zeitzone des Restaurants', () => {
    const shown = text({ ...delivery(GAP), due_at: '2026-10-06T16:45:00.000Z' });

    expect(shown).toContain('bis 18:45');
  });

  it('beendet: kein „bis“ mehr, die Endzeit zählt', () => {
    const shown = text({
      ...delivery(GAP),
      due_at: '2026-10-06T16:45:00.000Z',
      status: 'delivered',
      ended_at: '2026-10-06T16:30:00.000Z',
      delivery_address_pending: false,
    });

    expect(shown).not.toContain('bis 18:45');
  });

  it('offen: „Adresse nachtragen“', () => {
    const shown = text(delivery(GAP));

    expect(shown).toContain('Adresse nachtragen');
    expect(shown).not.toContain('Adresse unvollständig');
  });

  it('beendet: neutral „Adresse unvollständig“, keine Aufforderung', () => {
    const shown = text({
      ...delivery(GAP),
      status: 'delivered',
      ended_at: '2026-10-06T16:30:00.000Z',
      delivery_address_pending: false,
    });

    expect(shown).toContain('Adresse unvollständig');
    expect(shown).not.toContain('Adresse nachtragen');
  });

  it('vollständig: keine Kennzeichnung', () => {
    const shown = text({
      ...delivery({ street: 'Musterweg', house_number: '12', city_district: null }),
      delivery_address_pending: false,
    });

    expect(shown).not.toMatch(/Adresse nachtragen|Adresse unvollständig/);
  });

  it('Abholung: keine Kennzeichnung', () => {
    const shown = text({
      ...delivery(GAP),
      order_type: 'pickup',
      delivery_address: null,
      delivery_address_pending: false,
    });

    expect(shown).not.toMatch(/Adresse nachtragen|Adresse unvollständig/);
  });
});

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
