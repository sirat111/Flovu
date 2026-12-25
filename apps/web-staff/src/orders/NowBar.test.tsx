import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { OpenOrderListItem } from '@fluvo/schemas';
import { NowBar } from './NowBar';

// Jetzt-Leiste (Prototyp annahme-uebersicht, `nowBar()`): steht eine unquittierte KI-Bestellung an,
// zeigt die Leiste die erste in der Reihenfolge des Servers — die App urteilt nicht selbst — mit der
// Eingangszeit groß (für Vorleser mit „Eingang" davor), „Neue KI-Bestellung" und Nummer · Art ·
// Adresszeile; kein Name, kein Preis. „Quittieren" meldet die Bestellung genau einmal nach oben,
// „Ansehen" öffnet das Blatt. Ob quittiert werden muss, sagt nur das Merkmal `acknowledged` —
// der Kanal zählt nicht. Kein Restzeit-Balken und kein „über der Zeit", solange es keinen Druck und keine
// zugesagte Zeit gibt. Sonst: „Alles im Fluss."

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
    due_at: null,
    contact_name: 'Erika Beispiel (erfunden)',
    total_cents: 2340,
    manual_total: false,
    delivery_address_pending: false,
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
  const onAcknowledge = vi.fn();
  render(
    <NowBar
      orders={orders}
      timezone={opts.timezone ?? 'Europe/Berlin'}
      onOpen={onOpen}
      onAcknowledge={onAcknowledge}
    />,
  );
  return { bar: screen.getByRole('region', { name: 'Jetzt' }), onOpen, onAcknowledge };
}

describe('NowBar: unquittierte KI-Bestellung', () => {
  it('zeigt „Neue KI-Bestellung", die Eingangszeit und Nummer · Art · Adresszeile', () => {
    const { bar } = renderBar([MANUAL, order()]);
    const text = bar.textContent ?? '';

    expect(text).toContain('Neue KI-Bestellung');
    expect(text).toContain('18:05');
    expect(text).toContain('0412 · Lieferung · Musterweg 12, Beispielstadt-Mitte');
  });

  it('sagt nach dem Druck ohne Quittieren „Unquittiert gedruckt“ und bietet „Nachträglich quittieren“', () => {
    const { bar, onAcknowledge } = renderBar([order({ printed_unacknowledged: true })]);

    expect(bar.textContent).toContain('Unquittiert gedruckt');
    expect(bar.textContent).not.toContain('Neue KI-Bestellung');
    fireEvent.click(screen.getByRole('button', { name: /^Nachträglich quittieren/ }));
    expect(onAcknowledge).toHaveBeenCalledTimes(1);
  });

  it('sagt, wenn der Gast nicht zurückzurufen ist und wenn er womöglich doppelt bestellt hat', () => {
    const { bar } = renderBar([order({ without_phone: true, possible_duplicate_of: '0411' })]);

    expect(bar.textContent).toContain(
      'Neue KI-Bestellung · ohne Rufnummer · vielleicht doppelt, wie 0411',
    );
  });

  it('sagt beides auch nach dem Druck ohne Quittieren', () => {
    const { bar } = renderBar([
      order({ printed_unacknowledged: true, without_phone: true, possible_duplicate_of: '0411' }),
    ]);

    expect(bar.textContent).toContain(
      'Unquittiert gedruckt · ohne Rufnummer · vielleicht doppelt, wie 0411',
    );
  });

  it('sagt nichts davon, wenn der Server nichts meldet', () => {
    const { bar } = renderBar([order()]);

    expect(bar.textContent).not.toMatch(/ohne Rufnummer|vielleicht doppelt/);
  });

  it('hebt die Eingangszeit als eigenes Element hervor', () => {
    const { bar } = renderBar([order()]);
    const time = within(bar).getByText('18:05');
    expect(time.textContent).toBe('18:05');
    expect(time.closest('.now__time')).not.toBeNull();
  });

  it('beginnt den vorgelesenen Text der großen Zeit mit „Eingang", sichtbar bleibt nur die Uhrzeit', () => {
    const { bar } = renderBar([order()]);
    const time = bar.querySelector('.now__time');
    if (time === null) throw new Error('test: no time element');

    expect((time.textContent ?? '').trim()).toMatch(/^Eingang\s*18:05$/);
    const hidden = time.querySelector('.visually-hidden');
    expect(hidden?.textContent ?? '').toMatch(/Eingang/);
    const visible = [...time.childNodes]
      .filter(
        (node) => !(node instanceof HTMLElement && node.classList.contains('visually-hidden')),
      )
      .map((node) => node.textContent ?? '')
      .join('')
      .trim();
    expect(visible).toBe('18:05');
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
      due_at: null,
    });
    const earlier = order({
      id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000011',
      order_number: '0419',
      received_at: '2026-10-06T16:00:00.000Z',
      due_at: null,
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

  it('bietet „Quittieren" als echten Knopf an, mit der Nummer für Vorleser und ohne „Bald"', () => {
    const { bar } = renderBar([order()]);
    const ack = within(bar).getByRole('button', { name: /^Quittieren, Bestellung 0412$/ });

    expect(ack.tagName).toBe('BUTTON');
    expect(ack.textContent ?? '').not.toContain('Bald');
    expect(ack.classList.contains('soon')).toBe(false);
    expect(ack.classList.contains('btn--attention')).toBe(true);
    expect(ack.getAttribute('aria-describedby')).toBeNull();
  });

  it('meldet „Quittieren" genau einmal mit ID und Nummer nach oben, ohne das Blatt zu öffnen', () => {
    const { bar, onOpen, onAcknowledge } = renderBar([MANUAL, order()]);

    fireEvent.click(within(bar).getByRole('button', { name: /^Quittieren/ }));

    expect(onAcknowledge).toHaveBeenCalledTimes(1);
    expect(onAcknowledge.mock.calls[0]?.slice(0, 2)).toEqual([
      '0f0f0f0f-0f0f-4f0f-8f0f-000000000001',
      '0412',
    ]);
    expect(onOpen).not.toHaveBeenCalled();
    const statuses = screen.queryAllByRole('status').map((el) => el.textContent ?? '');
    expect(statuses.some((t) => t.includes('Diese Funktion kommt bald.'))).toBe(false);
  });

  it('quittiert die erste wartende, auch wenn weitere warten', () => {
    const second = order({ id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000030', order_number: '0431' });
    const { bar, onAcknowledge } = renderBar([order(), second]);

    fireEvent.click(within(bar).getByRole('button', { name: /^Quittieren/ }));

    expect(onAcknowledge.mock.calls[0]?.slice(0, 2)).toEqual([
      '0f0f0f0f-0f0f-4f0f-8f0f-000000000001',
      '0412',
    ]);
    expect(bar.textContent ?? '').toMatch(/\+ 1 weitere zu quittieren/);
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

describe('NowBar: Lieferung mit Lücke in der Adresse', () => {
  function whatOf(bar: HTMLElement): string {
    return bar.querySelector('.now__what b')?.textContent ?? '';
  }

  it('nennt ohne Straße und Hausnummer den Ortsteil', () => {
    const { bar } = renderBar([
      order({
        delivery_address: {
          street: null,
          house_number: null,
          city_district: 'Beispielstadt-Mitte',
        },
      }),
    ]);

    expect(whatOf(bar)).toBe('0412 · Lieferung · Beispielstadt-Mitte');
  });

  it('nennt nur die Straße, wenn die Hausnummer fehlt', () => {
    const { bar } = renderBar([
      order({
        delivery_address: {
          street: 'Musterweg',
          house_number: null,
          city_district: 'Beispielstadt-Mitte',
        },
      }),
    ]);

    expect(whatOf(bar)).toBe('0412 · Lieferung · Musterweg, Beispielstadt-Mitte');
  });

  it('sagt auch ohne Ortsteil „ohne Adresse“ statt „null“ oder einer leeren Stelle', () => {
    const { bar } = renderBar([
      order({ delivery_address: { street: null, house_number: null, city_district: null } }),
    ]);

    expect(whatOf(bar)).toBe('0412 · Lieferung · ohne Adresse');
  });
});

describe('NowBar: nichts zu quittieren', () => {
  it('sagt „Alles im Fluss." und bietet keine Knöpfe an', () => {
    const { bar } = renderBar([MANUAL, ACKED_VOICE]);

    expect(bar.textContent ?? '').toContain('Alles im Fluss.');
    expect(within(bar).queryAllByRole('button')).toHaveLength(0);
    expect(bar.textContent ?? '').not.toContain('Neue KI-Bestellung');
  });

  it('richtet sich nur nach dem Merkmal: eine quittierte Bestellung von Hand wartet nicht', () => {
    const { bar } = renderBar([order({ channel: 'manual', acknowledged: true })]);
    expect(bar.textContent ?? '').toContain('Alles im Fluss.');
  });

  it('zeigt eine unquittierte Bestellung auch dann, wenn sie nicht über die KI kam', () => {
    // Kommt im Betrieb nicht vor (der Eingang legt Bestellungen von Hand quittiert an); entscheidet
    // aber der Server anders, folgt die Leiste dem Merkmal statt dem Kanal.
    const { bar } = renderBar([order({ channel: 'manual', acknowledged: false })]);
    expect(bar.textContent ?? '').not.toContain('Alles im Fluss.');
    expect(within(bar).getByRole('button', { name: /^Quittieren/ })).toBeDefined();
  });
});

describe('NowBar: Leuchten, solange es klingelt', () => {
  function litWith(
    first: OpenOrderListItem,
    lock: { readonly locked: boolean; readonly acknowledgingId: string | null },
  ): boolean {
    render(
      <NowBar
        orders={[first]}
        timezone="Europe/Berlin"
        onOpen={vi.fn()}
        onAcknowledge={vi.fn()}
        lock={lock}
        ringing
      />,
    );
    const bar = screen.getByRole('region', { name: 'Jetzt' });
    return within(bar)
      .getByRole('button', { name: /quittieren/i })
      .classList.contains('btn--ringing');
  }

  it('leuchtet bei einer wartenden Bestellung', () => {
    expect(litWith(order(), { locked: false, acknowledgingId: null })).toBe(true);
  });

  it('leuchtet nicht nach dem Druck ohne Quittieren: Dort klingelt nichts mehr', () => {
    expect(
      litWith(order({ printed_unacknowledged: true }), { locked: false, acknowledgingId: null }),
    ).toBe(false);
  });

  it('leuchtet nicht, solange ein Befehl läuft oder Befehle gesperrt sind', () => {
    expect(litWith(order(), { locked: true, acknowledgingId: order().id })).toBe(false);
  });
});

// Über der Zeit: Haupt-Aktion und Zeitwahl öffnen ein Blatt und kündigen es an. Gesperrt (Betreiber-Zugriff, Ausfall)
// öffnen sie nichts und kündigen deshalb auch nichts an.
describe('NowBar: über der Zeit', () => {
  const LATE = order({
    acknowledged: true,
    channel: 'manual',
    due_at: '2026-10-06T16:30:00.000Z',
  });
  const CLOCK = { nowMs: Date.parse('2026-10-06T16:42:00.000Z'), highlightMinutes: 30 };

  function renderLate(lock?: { readonly locked: boolean; readonly blockedReason?: string }) {
    render(
      <NowBar
        orders={[LATE]}
        timezone="Europe/Berlin"
        onOpen={vi.fn()}
        onAcknowledge={vi.fn()}
        clock={CLOCK}
        businessDay={BUSINESS_DAY}
        onAdvance={vi.fn()}
        onTime={vi.fn()}
        {...(lock === undefined ? {} : { lock: { acknowledgingId: null, ...lock } })}
      />,
    );
    const bar = screen.getByRole('region', { name: 'Jetzt' });
    return {
      advance: within(bar).getByRole('button', { name: /^Geliefert/ }),
      time: within(bar).getByRole('button', { name: /Lieferzeit ändern/ }),
      view: within(bar).getByRole('button', { name: /^Ansehen/ }),
    };
  }

  it('kündigt an Haupt-Aktion und Zeitwahl ein Blatt an', () => {
    const { advance, time } = renderLate();

    expect(advance.getAttribute('aria-haspopup')).toBe('dialog');
    expect(time.getAttribute('aria-haspopup')).toBe('dialog');
  });

  it('kündigt gesperrt kein Blatt an; „Ansehen“ bleibt, wie es ist', () => {
    const { advance, time, view } = renderLate({ locked: true, blockedReason: 'Gesperrt.' });

    for (const button of [advance, time]) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.hasAttribute('aria-haspopup')).toBe(false);
    }
    expect(view.getAttribute('aria-haspopup')).toBe('dialog');
  });

  it('kündigt das Blatt weiter an, solange nur ein Befehl läuft', () => {
    const { advance, time } = renderLate({ locked: true });

    for (const button of [advance, time]) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    }
  });
});
