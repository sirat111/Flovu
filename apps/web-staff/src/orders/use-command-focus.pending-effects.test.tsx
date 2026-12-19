import { screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { OpenOrderListItem } from '@fluvo/schemas';
import { renderForPendingEffects } from '../../test/pending-effects';
import { useCommandFocus, type ListPhase } from './use-command-focus';

// Quittieren in einer Zeile, während die Effekte einer eben eingetroffenen Liste noch ausstehen: Sie dürfen das
// Ziel nicht verbrauchen, solange die quittierte Zeile noch dasteht. Mit dem neuen Stand verschwindet sie, der
// Fokus geht auf den nächsten Knopf der Spalte. Erfundene Testdaten.

function order(id: string): OpenOrderListItem {
  return {
    id,
    order_number: id,
    order_type: 'pickup',
    channel: 'voice',
    acknowledged: false,
    is_preorder: false,
    business_date: '2026-10-06',
    received_at: '2026-10-06T16:05:00.000Z',
    due_at: null,
    contact_name: null,
    total_cents: 895,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
  };
}

function Page() {
  const contentRef = useRef<HTMLDivElement>(null);
  const [{ listPhase, ids }, setList] = useState<{
    readonly listPhase: ListPhase;
    readonly ids: readonly string[];
  }>({ listPhase: 'ready', ids: ['0512', '0513'] });
  // Jedes Zeichnen eine neue Liste, wie nach einem Abruf.
  const orders = ids.map(order);
  const { laneFocusRef } = useCommandFocus(null, { listPhase, orders, contentRef });
  return (
    <div ref={contentRef}>
      {ids.map((id) => (
        <button
          key={id}
          type="button"
          data-ack-id={id}
          onClick={() => {
            laneFocusRef.current = ids.filter((other) => other !== id);
            setList({ listPhase: 'reloading', ids });
          }}
        >
          {id} quittieren
        </button>
      ))}
      <button type="button" onClick={() => setList({ listPhase: 'ready', ids: ids.slice(1) })}>
        Neuer Stand
      </button>
    </div>
  );
}

describe('useCommandFocus mit ausstehenden Effekten', () => {
  it('geht nach dem Quittieren auf den nächsten Knopf der Spalte', async () => {
    const { tapBeforeEffects } = renderForPendingEffects(() => <Page />);
    const first = screen.getByRole('button', { name: '0512 quittieren' });
    first.focus();

    await tapBeforeEffects(() => first.click());
    expect(document.activeElement).toBe(first);
    await tapBeforeEffects(() => screen.getByRole('button', { name: 'Neuer Stand' }).click());

    expect(document.activeElement).toBe(screen.getByRole('button', { name: '0513 quittieren' }));
  });
});
