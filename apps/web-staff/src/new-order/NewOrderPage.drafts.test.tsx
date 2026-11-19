import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OrderingMenuSchema, OrderPreviewResponseSchema } from '@fluvo/schemas';
import type { GetMenuResult, NewOrderApi } from '../api/new-order';
import { NewOrderPage, type NewOrderPageProps } from './NewOrderPage';
import {
  addItem,
  applySendOutcome,
  createDraft,
  submitDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// „Neue Bestellung“ mit mehreren Eingaben, direkt an der Seite geprüft: Die gemerkte Vorschau einer
// Eingabe gilt höchstens 60 Sekunden nach der hereingereichten Uhr und wird beim Neuladen der Karte
// verworfen — danach fragt die Seite neu. Eine über den Tageswechsel mitgenommene Eingabe, die nach
// abgelaufener Sitzung sicher nicht angelegt ist, heißt auf der Seite „nicht angelegt“, wie in Kopf und
// Hülle. Erfundene Testdaten.

const DRAFT_A = '0f1f0f1f-0f1f-4f1f-8f1f-00000000000a';
const DRAFT_B = '0f1f0f1f-0f1f-4f1f-8f1f-00000000000b';
const ITEM = '0f2f0f2f-0f2f-4f2f-8f2f-000000000023';
const VARIANT = '0f2f0f2f-0f2f-4f2f-8f2f-000000002302';

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: '0f2f0f2f-0f2f-4f2f-8f2f-000000000001',
      name: 'Pizza',
      items: [
        {
          id: ITEM,
          name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          available: true,
          variants: [{ id: VARIANT, name: 'groß', price_cents: 1150 }],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

const PREVIEW = OrderPreviewResponseSchema.parse({
  quote: {
    open: true,
    order_type: 'pickup',
    goods: {
      ok: true,
      lines: [
        {
          item_name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          variant_name: 'groß',
          quantity: 1,
          unit_price_cents: 1150,
          tax_rate: 'reduced',
          piece_total_cents: 1150,
          line_total_cents: 1150,
          tax_cents: 0,
          options_snapshot: [],
          ...LINE_WITHOUT_REMOVALS,
        },
      ],
      item_totals: [{ item_id: ITEM, total_cents: 1150 }],
      subtotal_cents: 1150,
      tax_cents: 0,
    },
    charge: { kind: 'collect', computed_total_cents: 1150, exceeds_limits: false },
  },
  verdict: { ok: true },
  contact_name_expected: true,
  combo_suggestions: [],
  chosen_combos: { ok: true, groups: [] },
  time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
  manual_total: null,
});

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function fakeApi(menu: (call: number) => GetMenuResult = () => ({ status: 'ok', menu: MENU })) {
  let previews = 0;
  let menus = 0;
  const api: NewOrderApi = {
    async getMenu() {
      menus += 1;
      return menu(menus);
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
      previews += 1;
      return { status: 'ok', preview: PREVIEW };
    },
    async createOrder() {
      return { status: 'unclear' };
    },
    async getOrderDetail() {
      return { status: 'not_found' };
    },
  };
  return { api, previewCalls: () => previews };
}

function props(api: NewOrderApi, draft: OrderDraft, now: () => number): NewOrderPageProps {
  return {
    api,
    timezone: 'Europe/Berlin',
    draft,
    onDraftChange: () => true,
    onBeginSend: () => true,
    onDraftUpdate: () => undefined,
    onSessionExpired: () => undefined,
    onNewOrder: () => undefined,
    onShowOverview: () => undefined,
    onDiscard: () => undefined,
    previewDelayMs: 0,
    now,
  };
}

const PICKUP_A = ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM, VARIANT));
const EMPTY_B = createDraft(DRAFT_B, 'pickup');

function ticketText(): string {
  return screen.getByRole('complementary', { name: 'Bestellzettel' }).textContent ?? '';
}

describe('NewOrderPage: gemerkte Vorschau mit Alter', () => {
  it('fragt nach mehr als 60 Sekunden beim Zurückschalten neu', async () => {
    const fake = fakeApi();
    let clock = 1_000_000;
    const now = () => clock;
    const view = render(<NewOrderPage {...props(fake.api, PICKUP_A, now)} />);
    await waitFor(() => expect(ticketText()).toMatch(/\d+,\d{2}\s*€/));
    view.rerender(<NewOrderPage {...props(fake.api, EMPTY_B, now)} />);
    const before = fake.previewCalls();

    clock += 61_000;
    view.rerender(<NewOrderPage {...props(fake.api, PICKUP_A, now)} />);

    expect(ticketText()).not.toMatch(/\d+,\d{2}\s*€/);
    await waitFor(() => expect(fake.previewCalls()).toBe(before + 1));
  });

  it('verwirft die gemerkten Vorschauen, wenn die Karte neu geladen wird', async () => {
    const fake = fakeApi((call) =>
      call === 1 ? { status: 'network' } : { status: 'ok', menu: MENU },
    );
    const now = () => 1_000_000;
    const view = render(<NewOrderPage {...props(fake.api, PICKUP_A, now)} />);
    await waitFor(() => expect(ticketText()).toMatch(/\d+,\d{2}\s*€/));
    view.rerender(<NewOrderPage {...props(fake.api, EMPTY_B, now)} />);
    const before = fake.previewCalls();

    const menu = screen.getByRole('region', { name: 'Karte' });
    fireEvent.click(await within(menu).findByRole('button', { name: 'Erneut versuchen' }));
    await within(menu).findByRole('group', { name: 'Kategorie' });
    view.rerender(<NewOrderPage {...props(fake.api, PICKUP_A, now)} />);

    await waitFor(() => expect(fake.previewCalls()).toBe(before + 1));
  });
});

describe('NewOrderPage: mitgenommene Eingabe nach abgelaufener Sitzung', () => {
  it('heißt „nicht angelegt“, nicht „ungeklärt“, und bietet kein erneutes Senden', async () => {
    const sent = submitDraft(PICKUP_A, null);
    if (!sent.ok) throw new Error('test setup: submit');
    const expired = applySendOutcome(sent.draft, sent.body, { status: 'session_expired' });
    const carried: OrderDraft = { ...expired, carriedFrom: '2026-10-06' };

    render(<NewOrderPage {...props(fakeApi().api, carried, () => 0)} />);

    // Die Sperre bestand schon beim Einhängen: sichtbar, aber nicht in der Alarm-Region.
    const ticket = within(screen.getByRole('complementary', { name: 'Bestellzettel' }));
    expect(ticket.getByRole('alert').textContent ?? '').toBe('');
    const alert = ticket.getByText(/vom .* nicht angelegt/).closest('.note');
    if (!(alert instanceof HTMLElement)) throw new Error('no visible lock note');
    expect(alert.textContent ?? '').toMatch(/vom .* nicht angelegt/);
    expect(alert.textContent ?? '').not.toContain('ungeklärt');
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });
});
