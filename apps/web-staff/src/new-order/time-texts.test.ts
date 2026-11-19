import { describe, expect, it } from 'vitest';
import { OrderPreviewResponseSchema } from '@fluvo/schemas';
import { timeTextsOf } from './time-text';
import type { DraftTime } from './order-draft';
import type { OrderPreviewState } from './use-order-preview';

// Texte zur Zeit auf der Seite „Neue Bestellung“: Vorbestellung zur Wunschzeit, Sperrgrund und Hinweis am
// Zettel. Erfundene Testdaten.

const TODAY = '2026-10-06';

function time(overrides: Partial<DraftTime> = {}): DraftTime {
  return { when: null, minutes: null, date: '', clock: '', ...overrides };
}

const ACCEPTED: OrderPreviewState = {
  kind: 'ready',
  preview: OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'pickup',
      goods: { ok: true, lines: [], item_totals: [], subtotal_cents: 0, tax_cents: 0 },
      charge: { kind: 'collect', computed_total_cents: 0, exceeds_limits: false },
    },
    verdict: { ok: true },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  }),
};

function texts(
  overrides: Partial<Parameters<typeof timeTextsOf>[0]> = {},
): ReturnType<typeof timeTextsOf> {
  return timeTextsOf({
    time: time(),
    orderType: 'pickup',
    when: 'minutes',
    preview: ACCEPTED,
    preselectedMinutes: null,
    timezone: 'Europe/Berlin',
    today: TODAY,
    ...overrides,
  });
}

describe('timeTextsOf', () => {
  it('sperrt bei einer Dauer nie über die Vorbestellung; ohne Dauer kein Hinweis', () => {
    const result = texts({ time: time({ date: '' }) });
    expect(result.preorderBlock).toBeNull();
    expect(result.timeHint).toBeNull();
  });

  it('nennt bei einer Dauer den Hinweis zur gewählten, sonst zur vorausgewählten Dauer', () => {
    const chosen = texts({ time: time({ when: 'minutes', minutes: 30 }), preselectedMinutes: 40 });
    const preselected = texts({ preselectedMinutes: 40 });
    expect(chosen.timeHint).not.toBeNull();
    expect(preselected.timeHint).not.toBeNull();
    expect(chosen.timeHint).not.toBe(preselected.timeHint);
  });

  it('sperrt eine Vorbestellung ohne Datum mit Grund am Datum', () => {
    const result = texts({ when: 'preorder', time: time({ when: 'preorder' }) });
    expect(result.preorderBlock).toBe('Erst das Datum wählen.');
    expect(result.preorderText.field).toBe('date');
    expect(result.timeHint).not.toBeNull();
  });

  it('sperrt eine Vorbestellung ohne Uhrzeit, solange der Server noch nichts dazu sagt', () => {
    const result = texts({ when: 'preorder', time: time({ when: 'preorder', date: TODAY }) });
    expect(result.preorderBlock).toBe('Erst die Uhrzeit wählen.');
    expect(result.preorderText.field).toBeNull();
  });

  it('nennt ohne Antwort des Servers, ob gerade geprüft wird', () => {
    const pending = texts({
      when: 'preorder',
      time: time({ when: 'preorder', date: TODAY, clock: '18:00' }),
      preview: { kind: 'pending' },
    });
    const offline = texts({
      when: 'preorder',
      time: time({ when: 'preorder', date: TODAY, clock: '18:00' }),
      preview: { kind: 'offline' },
    });
    expect(pending.preorderText.title).toBe('Wird geprüft …');
    expect(offline.preorderText.title).toBe('Öffnungszeit gerade nicht prüfbar');
    expect(pending.preorderBlock).toBeNull();
  });
});
