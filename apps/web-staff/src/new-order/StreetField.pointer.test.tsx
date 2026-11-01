import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StreetSuggestionSchema, type StreetSuggestion } from '@fluvo/schemas';
import type { NewOrderApi, SearchStreetsResult } from '../api/new-order';
import { StreetField } from './StreetField';
import { TAP_CLICK_GRACE_MS } from './use-box-tap';

// Straßenvorschläge, Tipp mit mehreren Zeigern: Die Marke des Tipps gehört dem Zeiger, der im Kasten
// zuletzt angesetzt hat — auch einem zweiten Finger, dann übernimmt der Klick des ersten nichts. Das
// Loslassen oder der Abbruch eines fremden Zeigers startet die Frist bis zum Klick nicht und verwirft
// den Tipp nicht. Ein Klick übernimmt nur die Zeile, auf der der Tipp angesetzt hat. Die Frist vom
// Loslassen bis zum Klick ist 500 ms: bei 499 ms gilt die Marke noch, bei 500 ms ist sie verfallen.
// Die Uhr ist gefälscht (Fake-Timer). Erfundene Testdaten.

const STREET_DELAY_MS = 300;

const LINIENWEG: StreetSuggestion = StreetSuggestionSchema.parse({
  street: 'Linienweg (erfunden)',
  city: 'Vorschlagsstadt (erfunden)',
  district: null,
  postal_code: '99911',
  place_id: null,
});
const LINDENALLEE: StreetSuggestion = StreetSuggestionSchema.parse({
  street: 'Lindenallee (erfunden)',
  city: 'Vorschlagsstadt (erfunden)',
  district: null,
  postal_code: '99912',
  place_id: null,
});
const LINDENHOF: StreetSuggestion = StreetSuggestionSchema.parse({
  street: 'Lindenhof (erfunden)',
  city: 'Vorschlagsstadt (erfunden)',
  district: null,
  postal_code: '99913',
  place_id: null,
});

// Zu „Lin“ drei Vorschläge, zu längeren Anfängen nur die Linden-Straßen ohne den Linienweg.
function narrowing(prefix: string): SearchStreetsResult {
  return prefix === 'Lin'
    ? { status: 'ok', suggestions: [LINIENWEG, LINDENALLEE, LINDENHOF] }
    : { status: 'ok', suggestions: [LINDENALLEE, LINDENHOF] };
}

function fakeApi(streets: (prefix: string) => SearchStreetsResult): NewOrderApi {
  return {
    async getMenu() {
      return { status: 'error' };
    },
    async getDeliveryPlaces() {
      return { status: 'ok', places: [], incompleteCount: 0 };
    },
    async searchMenu() {
      return { status: 'ok', suggestions: [] };
    },
    async searchStreets(prefix) {
      return streets(prefix);
    },
    async previewOrder() {
      return { status: 'error' };
    },
    async createOrder() {
      return { status: 'unclear' };
    },
    async getOrderDetail() {
      return { status: 'not_found' };
    },
  };
}

let picks: string[] = [];

function Harness({ api }: { readonly api: NewOrderApi }) {
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <StreetField
      api={api}
      onSessionExpired={() => undefined}
      label="Straße"
      value={value}
      places={[]}
      error={undefined}
      inputRef={inputRef}
      onChange={setValue}
      onPick={(suggestion) => {
        picks.push(suggestion.street);
        setValue(suggestion.street);
        return 'kept';
      }}
    />
  );
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function renderField(): Promise<void> {
  render(<Harness api={fakeApi(narrowing)} />);
  await advance();
}

function streetBox(): HTMLInputElement {
  const field = screen.getByRole('combobox', { name: 'Straße' });
  if (!(field instanceof HTMLInputElement)) throw new Error('Straße ist kein Eingabefeld');
  return field;
}

function suggestions(): HTMLElement[] {
  return within(screen.getByRole('listbox', { name: 'Straßenvorschläge' })).getAllByRole('option');
}

function suggestionNamed(street: string): HTMLElement {
  const found = suggestions().find((option) => (option.textContent ?? '').includes(street));
  if (found === undefined) throw new Error('test setup: Vorschlag fehlt');
  return found;
}

async function typeStreet(value: string): Promise<void> {
  fireEvent.change(streetBox(), { target: { value } });
  await advance(STREET_DELAY_MS);
}

// „Lin“ steht mit drei Vorschlägen; „Lind“ ist getippt, die Antwort darauf kommt nach einer weiteren
// Millisekunde und hat den Linienweg nicht mehr.
async function narrowingPending(): Promise<void> {
  await renderField();
  await typeStreet('Lin');
  fireEvent.change(streetBox(), { target: { value: 'Lind' } });
  await advance(STREET_DELAY_MS - 1);
}

const FIRST = { pointerId: 1, pointerType: 'touch', isPrimary: true } as const;
const SECOND = { pointerId: 2, pointerType: 'touch', isPrimary: false } as const;

// Klick, wie ihn Chrome liefert: als PointerEvent mit der `pointerId` des auslösenden Zeigers.
function pointerClick(el: Element, init: { readonly detail: number; readonly pointerId: number }) {
  fireEvent(
    el,
    new PointerEvent('click', {
      bubbles: true,
      cancelable: true,
      composed: true,
      button: 0,
      pointerType: init.pointerId < 0 ? '' : 'touch',
      isPrimary: init.pointerId >= 0,
      ...init,
    }),
  );
}

// Rest eines Tipps nach dem Loslassen, Reihenfolge wie mobiles Safari.
function finishClick(el: Element): void {
  fireEvent.mouseDown(el);
  fireEvent.mouseUp(el);
  fireEvent.click(el);
}

beforeEach(() => {
  vi.useFakeTimers();
  picks = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Straßenvorschläge: Tipp mit mehreren Zeigern', () => {
  it('ein zweiter Finger auf einer anderen Zeile setzt die Marke neu: der Klick des ersten übernimmt nichts', async () => {
    await renderField();
    await typeStreet('Lin');
    const first = suggestionNamed('Linienweg (erfunden)');

    fireEvent.pointerDown(first, FIRST);
    fireEvent.pointerDown(suggestionNamed('Lindenhof (erfunden)'), SECOND);
    fireEvent.pointerUp(first, FIRST);
    finishClick(first);
    await advance();

    expect(picks).toEqual([]);
    expect(streetBox().value).toBe('Lin');
  });

  it('das Loslassen eines fremden Zeigers startet die Frist nicht: die Liste bleibt, solange der Finger liegt', async () => {
    await narrowingPending();
    const row = suggestionNamed('Linienweg (erfunden)');
    fireEvent.pointerDown(row, FIRST);
    await advance(1);

    // Ein zweiter Finger setzt außerhalb des Kastens an und hebt wieder ab.
    fireEvent.pointerDown(document.body, SECOND);
    fireEvent.pointerUp(document.body, SECOND);
    await advance(TAP_CLICK_GRACE_MS * 2);

    expect(suggestions()).toHaveLength(3);
    fireEvent.pointerUp(row, FIRST);
    finishClick(row);
    await advance();
    expect(picks).toEqual(['Linienweg (erfunden)']);
  });

  it('der Abbruch eines fremden Zeigers verwirft den Tipp nicht', async () => {
    await narrowingPending();
    const row = suggestionNamed('Linienweg (erfunden)');
    fireEvent.pointerDown(row, FIRST);
    await advance(1);

    fireEvent.pointerDown(document.body, SECOND);
    fireEvent.pointerCancel(document.body, SECOND);
    await advance();

    expect(suggestions()).toHaveLength(3);
    fireEvent.pointerUp(row, FIRST);
    finishClick(row);
    await advance();
    expect(picks).toEqual(['Linienweg (erfunden)']);
  });

  it('auf Zeile A angesetzt, auf Zeile B geklickt: übernimmt nichts', async () => {
    await renderField();
    await typeStreet('Lin');

    fireEvent.pointerDown(suggestionNamed('Linienweg (erfunden)'), FIRST);
    fireEvent.pointerUp(suggestionNamed('Linienweg (erfunden)'), FIRST);
    finishClick(suggestionNamed('Lindenallee (erfunden)'));
    await advance();

    expect(picks).toEqual([]);
    expect(streetBox().value).toBe('Lin');
  });
});

describe('Straßenvorschläge: Klick ohne Ansetzen im Kasten', () => {
  it('ein Zeiger-Klick (detail 1) ohne pointerdown im Kasten übernimmt nichts', async () => {
    await renderField();
    await typeStreet('Lin');

    // Angesetzt wurde neben dem Kasten; die Zeile kam erst danach unter den Finger.
    fireEvent.pointerDown(document.body, SECOND);
    fireEvent.pointerUp(document.body, SECOND);
    pointerClick(suggestionNamed('Linienweg (erfunden)'), { detail: 1, pointerId: 2 });
    await advance();

    expect(picks).toEqual([]);
    expect(streetBox().value).toBe('Lin');
  });

  it('ein Klick über die Tastatur (detail 0) ohne pointerdown übernimmt', async () => {
    await renderField();
    await typeStreet('Lin');

    fireEvent.click(suggestionNamed('Linienweg (erfunden)'), { detail: 0 });
    await advance();

    expect(picks).toEqual(['Linienweg (erfunden)']);
  });

  it('ein Klick einer Bedienhilfe (detail 1, pointerId -1) ohne pointerdown übernimmt', async () => {
    await renderField();
    await typeStreet('Lin');

    pointerClick(suggestionNamed('Linienweg (erfunden)'), { detail: 1, pointerId: -1 });
    await advance();

    expect(picks).toEqual(['Linienweg (erfunden)']);
  });
});

describe('Straßenvorschläge: Frist vom Loslassen bis zum Klick', () => {
  it('499 ms nach dem Loslassen gilt die Marke noch: Liste steht, der Klick übernimmt die angetippte Zeile', async () => {
    await narrowingPending();
    const row = suggestionNamed('Linienweg (erfunden)');
    fireEvent.pointerDown(row, FIRST);
    await advance(1);
    fireEvent.pointerUp(row, FIRST);

    await advance(TAP_CLICK_GRACE_MS - 1);
    expect(suggestions()).toHaveLength(3);

    finishClick(row);
    await advance();
    expect(picks).toEqual(['Linienweg (erfunden)']);
  });

  it('500 ms nach dem Loslassen ist die Marke verfallen: die neue Liste steht', async () => {
    await narrowingPending();
    const row = suggestionNamed('Linienweg (erfunden)');
    fireEvent.pointerDown(row, FIRST);
    await advance(1);
    fireEvent.pointerUp(row, FIRST);

    await advance(TAP_CLICK_GRACE_MS);

    expect(suggestions()).toHaveLength(2);
    expect(picks).toEqual([]);
    expect(streetBox().value).toBe('Lind');
  });
});
