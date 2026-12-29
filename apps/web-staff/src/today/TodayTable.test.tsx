import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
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

describe('TodayTable: offener Pflicht-Hinweis', () => {
  const FULL = { street: 'Musterweg (erfunden)', house_number: '4', city_district: null };

  function renderFlagged(order: DayOrderListItem) {
    const onOpen = vi.fn();
    render(
      <TodayTable
        orders={[order]}
        timezone="Europe/Berlin"
        businessDate="2026-10-06"
        captionParts={[]}
        onOpen={onOpen}
      />,
    );
    return onOpen;
  }

  it('zeigt „Fahrer-Bon prüfen“ als Text mit Warnzeichen in der Zeile', () => {
    renderFlagged({
      ...delivery(FULL),
      delivery_address_pending: false,
      reprint_notice_open: true,
    });

    const mark = screen.getByText('Fahrer-Bon prüfen');
    const note = mark.closest('.warn-note');
    expect(note).not.toBeNull();
    expect(note?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('nennt den Hinweis im Namen der Zeile; ein Tipp auf das Zeichen öffnet das Detail', () => {
    const onOpen = renderFlagged({
      ...delivery(FULL),
      delivery_address_pending: false,
      reprint_notice_open: true,
    });

    expect(
      screen.getByRole('button', { name: 'Bestellung 1071 öffnen, Fahrer-Bon prüfen' }),
    ).toBeTruthy();
    fireEvent.click(screen.getByText('Fahrer-Bon prüfen'));

    expect(onOpen).toHaveBeenCalledWith('0d1d0d1d-0d1d-4d1d-8d1d-0d1d0d1d0d21', '1071');
  });

  // Eine Datentabelle liest man Zelle für Zelle: Dort muss das Zeichen hörbar sein, auch wenn der Name der Zeile es trägt.
  it('steht in der Kundenzelle wie „Adresse nachtragen“ und ist dort für Vorleser hörbar', () => {
    renderFlagged({
      ...delivery(FULL),
      delivery_address_pending: false,
      reprint_notice_open: true,
    });

    const mark = screen.getByText('Fahrer-Bon prüfen');
    expect(mark.closest('th')).toBeNull();
    expect(mark.closest('td')?.querySelector('.who__name')).not.toBeNull();
    expect(mark.closest('.who__flag')).not.toBeNull();
    expect(mark.closest('[aria-hidden="true"]')).toBeNull();
    expect(screen.getByRole('rowheader').textContent).not.toContain('Fahrer-Bon prüfen');
  });

  it('ohne Weg ins Detail trägt kein Name das Zeichen: Dann hören Vorleser es in der Zeile', () => {
    render(
      <TodayTable
        orders={[{ ...delivery(FULL), delivery_address_pending: false, reprint_notice_open: true }]}
        timezone="Europe/Berlin"
        businessDate="2026-10-06"
        captionParts={[]}
      />,
    );

    const mark = screen.getByText('Fahrer-Bon prüfen');
    expect(mark.closest('[aria-hidden="true"]')).toBeNull();
  });

  it('ohne offenen Hinweis steht nichts davon da', () => {
    renderFlagged({ ...delivery(FULL), delivery_address_pending: false });

    expect(screen.queryByText('Fahrer-Bon prüfen')).toBeNull();
    expect(screen.getByRole('button', { name: 'Bestellung 1071 öffnen' })).toBeTruthy();
  });
});

// Die Website ist ein eigener Kanal (ADR 0081 Punkt 1): Die Spalte „Art“ nennt ihn wie „KI“ nach der Bestellart, auch
// schmal in der Kundenzelle.
describe('TodayTable: Kanal Website', () => {
  const FULL = { street: 'Musterweg (erfunden)', house_number: '4', city_district: null };

  it('nennt „Lieferung · Website“ in der Spalte und in der Kundenzelle', () => {
    const { container } = render(
      <TodayTable
        orders={[{ ...delivery(FULL), channel: 'website', delivery_address_pending: false }]}
        timezone="Europe/Berlin"
        businessDate="2026-10-06"
        captionParts={[]}
      />,
    );

    expect(container.querySelector('td.col-type')?.textContent).toBe('Lieferung · Website');
    expect(container.querySelector('.who__sub--small')?.textContent).toBe(
      'Lieferung · Website · 18:00',
    );
  });
});
