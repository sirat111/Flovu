import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrderDetailSchema, type OrderDetail } from '@fluvo/schemas';
import { historySettled, historySnapshot } from '../../test/history-settle';
import {
  NOTICE_AFTER_ACKNOWLEDGING_TEXT,
  NOTICE_UNRECORDABLE_TEXT,
  reprintDoneText,
} from '../amend/ReprintNoticeDialog';
import { POSITION_WITHOUT_REMOVALS } from '../new-order/preview-fixtures.test-support';
import { useHeldEntry, useSheetHistory } from '../new-order/use-sheet-history';
import type { Layer } from './end-actions';
import { useDetailReprint } from './use-detail-reprint';

// Der Pflicht-Hinweis im Detailblatt der Übersicht: Lässt er sich nicht öffnen, steht die Aufforderung im Blatt.
// Sein Verlaufseintrag teilt sich den Merker „Rücksprung unterwegs“ mit den Blättern: Er entsteht erst, wenn ein
// laufender Rücksprung angekommen ist, und lässt keinen verwaisten Eintrag zurück. Erfundene Testdaten.

afterEach(async () => {
  cleanup();
  await historySettled();
});

const ID = '0a0a0a0a-0a0a-4a0a-8a0a-0000000000e1';

function order(): OrderDetail {
  return OrderDetailSchema.parse({
    id: ID,
    order_number: '3301',
    order_type: 'delivery',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 2,
    business_date: '2026-10-06',
    received_at: '2026-10-06T15:40:00.000Z',
    due_at: null,
    subtotal_cents: 1250,
    total_cents: 1600,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '17',
        item_name: 'Pizza Beispiel',
        variant_name: null,
        unit_price_cents: 1250,
        line_total_cents: 1250,
        options: [],
        ...POSITION_WITHOUT_REMOVALS,
        note: null,
      },
    ],
    customer: {
      contact_name: 'Probe Verlauf (erfunden)',
      contact_phone: '+49 30 23125 331',
      note: null,
      address: {
        street: 'Verlaufsweg (erfunden)',
        house_number: '3',
        postal_code: '99901',
        city_district: null,
        floor: null,
      },
    },
    delivery: { zone_name: 'Zone Mitte (erfunden)', fee_cents: 350 },
    ended_at: null,
    reason_code: null,
    reprint_notice: {
      reason: 'amount',
      copies: 'both',
      from_total_cents: 1250,
      to_total_cents: 1600,
      notice_seq: 4,
    },
  });
}

function withoutNotice(): OrderDetail {
  const { reprint_notice: _notice, ...rest } = order();
  return rest;
}

function reprintLayer(): Layer {
  const notice = order().reprint_notice;
  if (notice === undefined) throw new Error('test: no notice');
  return {
    kind: 'reprint',
    target: { id: ID, orderNumber: '3301', orderType: 'delivery' },
    trigger: document.body,
    busy: false,
    failure: null,
    idempotencyKey: 'test-layer',
    notice,
    address: null,
  };
}

describe('useDetailReprint', () => {
  it('while our own choice is on its way, a re-read without the notice does not close the dialog: our answer wins', () => {
    const settledElsewhere = vi.fn();
    const layer = reprintLayer();
    const { result } = renderHook(() =>
      useDetailReprint({
        layer,
        selectedId: ID,
        canRecord: true,
        openReprint: () => true,
        onSettledElsewhere: settledElsewhere,
      }),
    );

    act(() => result.current.onReprintSending(true));
    act(() => result.current.onLoaded(withoutNotice()));
    expect(settledElsewhere).not.toHaveBeenCalled();

    act(() => result.current.onReprintSending(false));
    act(() => result.current.onLoaded(withoutNotice()));
    expect(settledElsewhere).toHaveBeenCalledTimes(1);
  });

  it('the order is gone on a re-read while the notice stands: closes it as gone, not as settled', () => {
    const gone = vi.fn();
    const settledElsewhere = vi.fn();
    const { result } = renderHook(() =>
      useDetailReprint({
        layer: reprintLayer(),
        selectedId: ID,
        canRecord: true,
        openReprint: () => true,
        onSettledElsewhere: settledElsewhere,
        onGoneElsewhere: gone,
      }),
    );

    act(() => result.current.onNotFound(ID));

    expect(gone).toHaveBeenCalledTimes(1);
    expect(settledElsewhere).not.toHaveBeenCalled();
  });

  it('the order is gone while our own choice is on its way: our answer wins', () => {
    const gone = vi.fn();
    const { result } = renderHook(() =>
      useDetailReprint({
        layer: reprintLayer(),
        selectedId: ID,
        canRecord: true,
        openReprint: () => true,
        onGoneElsewhere: gone,
      }),
    );

    act(() => result.current.onReprintSending(true));
    act(() => result.current.onNotFound(ID));

    expect(gone).not.toHaveBeenCalled();
  });

  it('a notice the overview cannot record is said once when the sheet opens, not again on each re-read', () => {
    const { result } = renderHook(() =>
      useDetailReprint({ layer: null, selectedId: ID, canRecord: false, openReprint: () => true }),
    );
    expect(result.current.said).toBeNull();

    act(() => result.current.onLoaded(order()));
    expect(result.current.said).toBe(NOTICE_UNRECORDABLE_TEXT);
    const first = result.current.said;
    act(() => result.current.onAmendClosed());
    act(() => result.current.onLoaded(order()));

    expect(result.current.said).toBe(first);
  });

  it('before the order is acknowledged the sheet asks for that first, once; afterwards the notice opens', () => {
    const openReprint = vi.fn(() => true);
    const { result } = renderHook(() =>
      useDetailReprint({ layer: null, selectedId: ID, canRecord: true, openReprint }),
    );

    act(() => result.current.onLoaded({ ...order(), acknowledged: false }));

    expect(openReprint).not.toHaveBeenCalled();
    expect(result.current.warning).toBe(NOTICE_AFTER_ACKNOWLEDGING_TEXT);
    expect(result.current.said).toBe(NOTICE_AFTER_ACKNOWLEDGING_TEXT);

    act(() => result.current.onLoaded(order()));
    expect(openReprint).toHaveBeenCalledTimes(1);
    expect(result.current.warning).toBeNull();
  });

  it('the request to acknowledge stays while the server is asked again, and is not said once it no longer holds', () => {
    const { result } = renderHook(() =>
      useDetailReprint({ layer: null, selectedId: ID, canRecord: true, openReprint: () => true }),
    );
    act(() => result.current.onLoaded({ ...order(), acknowledged: false }));

    act(() => result.current.onAmendClosed());
    expect(result.current.warning).toBe(NOTICE_AFTER_ACKNOWLEDGING_TEXT);

    act(() => result.current.onLoaded(order()));
    expect(result.current.said).toBeNull();
  });

  it('a notice that cannot be opened leaves the request in the sheet', () => {
    const { result } = renderHook(() =>
      useDetailReprint({ layer: null, selectedId: ID, canRecord: true, openReprint: () => false }),
    );

    act(() => result.current.onLoaded(order()));

    expect(result.current.warning).toBe(NOTICE_UNRECORDABLE_TEXT);
  });

  it('a notice that cannot open yet (a command runs) is no request; it is offered again afterwards', () => {
    const tries: string[] = [];
    const later = (): boolean | 'later' => {
      tries.push('later');
      return 'later';
    };
    const opens = (): boolean | 'later' => {
      tries.push('opened');
      return true;
    };
    const { result, rerender } = renderHook(
      ({ openReprint }: { readonly openReprint: () => boolean | 'later' }) =>
        useDetailReprint({ layer: null, selectedId: ID, canRecord: true, openReprint }),
      { initialProps: { openReprint: later } },
    );

    act(() => result.current.onLoaded(order()));
    expect(result.current.warning).toBeNull();
    rerender({ openReprint: opens });

    expect(tries).toEqual(['later', 'opened']);
    expect(result.current.warning).toBeNull();
  });

  it('unclear choice, then a change ends with „Fertig“: the request stays until the detail is read again', () => {
    let opened = 0;
    const { result } = renderHook(() =>
      useDetailReprint({
        layer: null,
        selectedId: ID,
        canRecord: true,
        openReprint: () => {
          opened += 1;
          return true;
        },
      }),
    );
    act(() => result.current.onLoaded(order()));
    act(() => result.current.onReprintClosed(ID, 'unconfirmed'));

    act(() => result.current.onAmendClosed());

    // Bis ein neues Detail da ist, und wenn das Lesen scheitert, steht die Aufforderung weiter.
    expect(result.current.warning).toBe(reprintDoneText('unconfirmed'));
    act(() => result.current.onLoaded(order()));
    expect(result.current.warning).toBeNull();
    expect(opened).toBe(2);
  });

  it('a change whose own notice stayed unclear leaves the request until the detail is read again', () => {
    const { result } = renderHook(() =>
      useDetailReprint({ layer: null, selectedId: ID, canRecord: true, openReprint: () => true }),
    );

    act(() => result.current.onAmendClosed('unconfirmed'));

    expect(result.current.warning).toBe(reprintDoneText('unconfirmed'));
    act(() => result.current.onLoaded(order()));
    expect(result.current.warning).toBeNull();
  });
});

function Probe({ sheet, held }: { readonly sheet: boolean; readonly held: boolean }) {
  useSheetHistory(sheet, () => undefined);
  useHeldEntry(held);
  return null;
}

describe('useHeldEntry', () => {
  it('opened while a sheet steps back: no orphaned entry once both are closed', async () => {
    const start = historySnapshot();
    const view = render(<Probe sheet held={false} />);
    await historySettled();

    view.rerender(<Probe sheet={false} held />);
    await historySettled();
    view.rerender(<Probe sheet={false} held={false} />);
    await historySettled();

    expect(historySnapshot()).toBe(start);
  });
});
