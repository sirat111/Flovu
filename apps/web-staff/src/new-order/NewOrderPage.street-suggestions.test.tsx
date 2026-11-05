import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DeliveryPlacesResponseSchema,
  MAX_STREET_PREFIX_LENGTH,
  OPENSTREETMAP_ATTRIBUTION,
  OrderingMenuSchema,
  StreetSuggestionSchema,
  type OrderingMenu,
  type OrderQuoteDraft,
  type StreetSuggestion,
} from '@fluvo/schemas';
import type { GetDeliveryPlacesResult, NewOrderApi, SearchStreetsResult } from '../api/new-order';
import { NewOrderPage } from './NewOrderPage';
import {
  addItem,
  createDraft,
  setPlace,
  setStep,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';

// Seite „Neue Bestellung“, Lieferung: Straßenvorschläge am Straßenfeld als Combobox (WAI-ARIA 1.2).
// Ab zwei Zeichen und nach einer Tipp-Pause von 300 ms fragt die Seite `POST /api/streets/search`; die
// Vorschläge stehen in einer Liste unter dem Feld, je Vorschlag der Straßenname und darunter der Ort
// aus der Ortsliste des Liefergebiets — sonst kein Ort, nie Ort oder Ortsteil des Vorschlags.
// Pfeiltasten und Enter wählen, ebenso ein Tipp; danach steht der Fokus auf der Hausnummer. Enter ohne
// markierten Vorschlag lässt den getippten Text stehen und springt ebenso, im leeren Feld passiert
// nichts. Escape schließt die Liste und leert das Feld nie, Tippen außerhalb schließt sie. Ab einem Vorschlag steht der Pflichthinweis auf OpenStreetMap als
// Link in einem neuen Tab darunter. Eine Wahl mit eindeutigem Ort setzt den Ort (auch über einen schon
// gewählten anderen); ohne eindeutigen Ort bleibt er, und fehlt er, steht „bitte Ort wählen“ am Ort.
// Angesagt werden Anzahl, „Ort geändert“ und „bitte Ort wählen“ — nie der getippte Anfang und nie ein
// Straßenname. Eine frei getippte Straße bleibt möglich. Die Uhr ist gefälscht (Fake-Timer).
// Erfundene Testdaten.
//
// Weiter: Ansagen kommen aus einer immer eingehängten, unsichtbaren Region am Feld; sichtbare Sätze
// („Keine Straße gefunden …“) sind nicht live und beschreiben das Feld. Beim Weitertippen bleiben die
// letzten Vorschläge als beschäftigt stehen, die Anzahl wird nur bei Änderung angesagt. Aktive Zeile und
// Kasten werden in Sicht geholt; der OpenStreetMap-Hinweis ist Fußzeile des Kastens und sagt, dass er im
// Browser öffnet. Gleich angezeigte Vorschläge erscheinen einmal. Außen schließt erst ein echter Tipp,
// kein abgebrochenes Wischen; ein Druck in den Kasten nimmt dem Feld den Fokus nicht. Pfeil nach unten
// öffnet eine geschlossene Liste wieder. Am Ort stehen nach der Übernahme „bitte Ort wählen“, „Ort
// prüfen“ (Ort nicht in der Ortsliste) oder „Ort geändert auf …“, bis die Straße frei geändert oder ein
// Ort gewählt wird; ohne geladene Ortsliste wird kein mehrdeutiger Ort behauptet.

const STREET_DELAY_MS = 300;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000101';

const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';

const MENU: OrderingMenu = OrderingMenuSchema.parse({
  categories: [
    {
      id: PIZZA_ID,
      name: 'Pizza',
      items: [
        {
          id: FUNGHI_ID,
          name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          available: true,
          variants: [{ id: FUNGHI_LARGE, name: 'groß', price_cents: 1150 }],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

const PLACE_ALTDORF = '0d2d0d2d-0d2d-4d2d-8d2d-000000000001';
const PLACE_NEUDORF = '0d2d0d2d-0d2d-4d2d-8d2d-000000000003';

const PLACES = DeliveryPlacesResponseSchema.parse({
  places: [
    {
      place_id: PLACE_ALTDORF,
      zone_id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000001',
      postal_code: '99911',
      district: 'Altdorf (erfunden)',
      display_name: 'Altdorf (erfunden)',
    },
    {
      place_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000002',
      zone_id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000002',
      postal_code: '99910',
      district: null,
      display_name: 'Teststadt-Mitte (erfunden)',
    },
    {
      place_id: PLACE_NEUDORF,
      zone_id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000001',
      postal_code: '99912',
      district: 'Neudorf (erfunden)',
      display_name: 'Neudorf (erfunden) (99912)',
    },
  ],
  incomplete: [],
}).places;

const ALTDORF_NAME = 'Altdorf (erfunden)';
const NEUDORF_NAME = 'Neudorf (erfunden) (99912)';

// Ort und Ortsteil der Vorschläge weichen absichtlich von der Ortsliste ab: sie dürfen nirgends
// erscheinen.
const LINIENWEG: StreetSuggestion = StreetSuggestionSchema.parse({
  street: 'Linienweg (erfunden)',
  city: 'Vorschlagsstadt (erfunden)',
  district: 'Vorschlagsteil (erfunden)',
  postal_code: '99911',
  place_id: PLACE_ALTDORF,
});
const LINDENALLEE: StreetSuggestion = StreetSuggestionSchema.parse({
  street: 'Lindenallee (erfunden)',
  city: 'Vorschlagsstadt (erfunden)',
  district: 'Vorschlagsteil (erfunden)',
  postal_code: '99912',
  place_id: PLACE_NEUDORF,
});
const LINDENHOF: StreetSuggestion = StreetSuggestionSchema.parse({
  street: 'Lindenhof (erfunden)',
  city: 'Vorschlagsstadt (erfunden)',
  district: null,
  postal_code: '99912',
  place_id: null,
});

// Dieselbe Straße und PLZ wie der Lindenhof, nur ein anderer Ortsteil im Vorschlag: sie würde genauso
// angezeigt (keinem Ort zugeordnet) und darf nur einmal erscheinen.
const LINDENHOF_HINTERTEIL: StreetSuggestion = StreetSuggestionSchema.parse({
  street: 'Lindenhof (erfunden)',
  city: 'Vorschlagsstadt (erfunden)',
  district: 'Hinterteil (erfunden)',
  postal_code: '99912',
  place_id: null,
});
// Eindeutiger Ort, den die Ortsliste nicht anbietet (etwa unter `incomplete`).
const LINDENPFAD: StreetSuggestion = StreetSuggestionSchema.parse({
  street: 'Lindenpfad (erfunden)',
  city: 'Vorschlagsstadt (erfunden)',
  district: 'Vorschlagsteil (erfunden)',
  postal_code: '99914',
  place_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000099',
});

const STREET_NAMES = ['Linienweg', 'Lindenallee', 'Lindenhof', 'Lindenpfad'];

const UNLISTED_PLACE_HINT = 'Der Ort dieser Straße ist nicht wählbar — Ort prüfen.';

// --- API-Double ----------------------------------------------------------------------------------

interface FakeApi {
  readonly api: NewOrderApi;
  readonly streetCalls: string[];
  readonly previewCalls: OrderQuoteDraft[];
}

function fakeApi(
  streets: (prefix: string) => SearchStreetsResult = () => ({
    status: 'ok',
    suggestions: [LINIENWEG, LINDENALLEE, LINDENHOF],
  }),
  places: GetDeliveryPlacesResult = { status: 'ok', places: PLACES, incompleteCount: 0 },
): FakeApi {
  const streetCalls: string[] = [];
  const previewCalls: OrderQuoteDraft[] = [];
  const api: NewOrderApi = {
    async getMenu() {
      return { status: 'ok', menu: MENU };
    },
    async getDeliveryPlaces() {
      return places;
    },
    async searchMenu() {
      return { status: 'ok', suggestions: [] };
    },
    async searchStreets(prefix) {
      streetCalls.push(prefix);
      return streets(prefix);
    },
    async previewOrder(draft) {
      previewCalls.push(draft);
      return { status: 'error' };
    },
    async createOrder() {
      return { status: 'unclear' };
    },
    async getOrderDetail() {
      return { status: 'not_found' };
    },
  };
  return { api, streetCalls, previewCalls };
}

// --- Seite mit gehaltenem Entwurf ----------------------------------------------------------------

let heldDraft: OrderDraft | null = null;

function DraftHolder({
  api,
  initialDraft,
}: {
  readonly api: NewOrderApi;
  readonly initialDraft: OrderDraft;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const draftRef = useRef(initialDraft);
  const commit = (next: OrderDraft) => {
    draftRef.current = next;
    setDraft(next);
  };
  useEffect(() => {
    heldDraft = draft;
  }, [draft]);
  return (
    <NewOrderPage
      timezone="Europe/Berlin"
      api={api}
      draft={draft}
      onDraftChange={(expected, next) => {
        if (draftRef.current !== expected) return false;
        commit(next);
        return true;
      }}
      onDraftUpdate={(id, update) => {
        const current = draftRef.current;
        if (current.id !== id) return;
        const next = update(current);
        if (next !== current) commit(next);
      }}
      onBeginSend={(id, expected, sending) => {
        if (draftRef.current.id !== id || draftRef.current !== expected) return false;
        commit(sending);
        return true;
      }}
      previewDelayMs={0}
      onSessionExpired={() => undefined}
      onNewOrder={() => undefined}
      onShowOverview={() => undefined}
      onDiscard={() => undefined}
    />
  );
}

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

// Lieferung mit einer Position, im Schritt „Kunde und Adresse“.
function deliveryDraft(): OrderDraft {
  return setStep(
    ok(addItem(createDraft(DRAFT_ID, 'delivery'), FUNGHI_ID, FUNGHI_LARGE)),
    'customer',
  );
}

async function renderPage(fake: FakeApi, initialDraft: OrderDraft = deliveryDraft()) {
  render(<DraftHolder api={fake.api} initialDraft={initialDraft} />);
  await advance();
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

// --- Zugriff über Rollen -------------------------------------------------------------------------

function streetBox(): HTMLInputElement {
  const field = screen.getByRole('combobox', { name: 'Straße' });
  if (!(field instanceof HTMLInputElement)) throw new Error('Straße ist kein Eingabefeld');
  return field;
}

function houseField(): HTMLElement {
  return screen.getByRole('textbox', { name: /^Hausnummer/ });
}

function placeField(): HTMLSelectElement {
  const field = screen.getByRole('combobox', { name: 'Ort' });
  if (!(field instanceof HTMLSelectElement)) throw new Error('Ort ist keine Auswahl');
  return field;
}

function chosenPlace(): string {
  return placeField().selectedOptions[0]?.textContent?.trim() ?? '';
}

function choosePlace(name: string): void {
  const select = placeField();
  const option = Array.from(select.options).find((o) => o.textContent?.trim() === name);
  if (option === undefined) throw new Error(`Ort „${name}“ nicht angeboten`);
  fireEvent.change(select, { target: { value: option.value } });
}

function suggestionList(): HTMLElement {
  return screen.getByRole('listbox', { name: 'Straßenvorschläge' });
}

function suggestions(): HTMLElement[] {
  return within(suggestionList()).getAllByRole('option');
}

function suggestionNamed(street: string): HTMLElement {
  const found = suggestions().find((option) => (option.textContent ?? '').includes(street));
  if (found === undefined) throw new Error('test setup: Vorschlag fehlt');
  return found;
}

function attributionLink(): HTMLElement | null {
  return screen.queryByRole('link', { name: OPENSTREETMAP_ATTRIBUTION.text });
}

async function typeStreet(value: string): Promise<void> {
  fireEvent.change(streetBox(), { target: { value } });
  await advance(STREET_DELAY_MS);
}

function press(key: string): void {
  fireEvent.keyDown(streetBox(), { key });
}

// Ein Tipp mit Finger oder Maus: alle Zeiger-Ereignisse bis zum Klick.
function tap(el: Element): void {
  fireEvent.pointerDown(el);
  fireEvent.mouseDown(el);
  fireEvent.pointerUp(el);
  fireEvent.mouseUp(el);
  fireEvent.click(el);
}

function liveTexts(): string[] {
  return [...screen.queryAllByRole('status'), ...screen.queryAllByRole('alert')].map(
    (el) => el.textContent ?? '',
  );
}

function inLiveRegion(el: Element): boolean {
  return el.closest('[aria-live], [role="status"], [role="alert"]') !== null;
}

const CHOOSE_PLACE = /bitte Ort wählen/i;

// Der sichtbare Hinweis „bitte Ort wählen“ (nicht die Ansage).
function choosePlaceHints(): HTMLElement[] {
  return screen.queryAllByText(CHOOSE_PLACE).filter((el) => !inLiveRegion(el));
}

// Sichtbare Texte (außerhalb jeder Live-Region) zu einem Muster.
function visibleTexts(pattern: RegExp): HTMLElement[] {
  return screen.queryAllByText(pattern).filter((el) => !inLiveRegion(el));
}

function describedByIds(el: Element): string[] {
  return (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id !== '');
}

function describes(field: Element, hint: Element): boolean {
  return hint.id !== '' && describedByIds(field).includes(hint.id);
}

// Das Feld „Straße“ samt Beschriftung, Hinweisen und Ansage-Region.
function streetField(): HTMLElement {
  const field = streetBox().closest<HTMLElement>('.field');
  if (field === null) throw new Error('test setup: Feld der Straße');
  return field;
}

// Die Ansage-Region des Straßenfelds (nur Ansagen, nichts Sichtbares).
function streetAnnouncer(): HTMLElement {
  const regions = within(streetField()).queryAllByRole('status');
  const [region] = regions;
  if (region === undefined || regions.length !== 1) {
    throw new Error('test setup: genau eine Ansage-Region am Straßenfeld');
  }
  return region;
}

// Der Kasten der Vorschläge: die kleinste Hülle um Liste und OpenStreetMap-Hinweis.
function suggestionBox(): HTMLElement {
  const link = attributionLink();
  if (link === null) throw new Error('test setup: OpenStreetMap-Hinweis');
  let box: HTMLElement | null = suggestionList();
  while (box !== null && !box.contains(link)) box = box.parentElement;
  if (box === null) throw new Error('test setup: Kasten der Vorschläge');
  return box;
}

interface ScrollCall {
  readonly el: Element;
  readonly options: unknown;
}

// jsdom kennt `scrollIntoView` nicht; der Test hängt eine Aufzeichnung an und baut sie wieder ab.
let scrollCalls: ScrollCall[] = [];
let originalScrollIntoView: PropertyDescriptor | undefined;
let recording = false;

function recordScrolls(): void {
  scrollCalls = [];
  recording = true;
  originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    writable: true,
    value(this: Element, options?: unknown) {
      scrollCalls.push({ el: this, options });
    },
  });
}

function restoreScrolls(): void {
  if (!recording) return;
  recording = false;
  if (originalScrollIntoView === undefined) {
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  } else {
    Object.defineProperty(Element.prototype, 'scrollIntoView', originalScrollIntoView);
  }
  originalScrollIntoView = undefined;
}

const NEAREST = { block: 'nearest' };

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, '', '/neu');
  localStorage.clear();
  sessionStorage.clear();
  heldDraft = null;
});

afterEach(() => {
  restoreScrolls();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

// --- Combobox ------------------------------------------------------------------------------------

describe('Straßenvorschläge: Combobox und Suche', () => {
  it('ist eine geschlossene Combobox, solange keine Vorschläge da sind', async () => {
    const fake = fakeApi();
    await renderPage(fake);

    const box = streetBox();
    expect(box.getAttribute('aria-expanded')).toBe('false');
    expect(box.getAttribute('aria-autocomplete')).toBe('list');
    expect(box.hasAttribute('aria-activedescendant')).toBe(false);
    expect(screen.queryByRole('listbox', { name: 'Straßenvorschläge' })).toBeNull();
  });

  it('fragt erst ab zwei Zeichen und nach der Tipp-Pause, mit dem Anfang ohne Rand-Leerraum', async () => {
    const fake = fakeApi();
    await renderPage(fake);

    await typeStreet('L');
    expect(fake.streetCalls).toEqual([]);

    fireEvent.change(streetBox(), { target: { value: ' Lin' } });
    await advance(STREET_DELAY_MS - 1);
    expect(fake.streetCalls).toEqual([]);

    await advance(1);
    expect(fake.streetCalls).toEqual(['Lin']);
  });

  it('öffnet die Liste mit den Vorschlägen und verweist von der Combobox auf sie', async () => {
    const fake = fakeApi();
    await renderPage(fake);

    await typeStreet('Lin');

    const box = streetBox();
    const list = suggestionList();
    expect(box.getAttribute('aria-expanded')).toBe('true');
    expect(list.id).not.toBe('');
    expect(box.getAttribute('aria-controls')).toBe(list.id);
    expect(suggestions()).toHaveLength(3);
  });

  it('nennt je Vorschlag die Straße und darunter den Ort aus der Ortsliste, sonst keinen Ort', async () => {
    const fake = fakeApi();
    await renderPage(fake);

    await typeStreet('Lin');

    expect(suggestionNamed('Linienweg (erfunden)').textContent).toContain(ALTDORF_NAME);
    expect(suggestionNamed('Lindenallee (erfunden)').textContent).toContain(NEUDORF_NAME);
    const withoutPlace = suggestionNamed('Lindenhof (erfunden)').textContent ?? '';
    for (const place of PLACES) expect(withoutPlace).not.toContain(place.display_name);
    const listText = suggestionList().textContent ?? '';
    expect(listText).not.toContain('Vorschlagsstadt');
    expect(listText).not.toContain('Vorschlagsteil');
  });

  it('zeigt Vorschläge eines älteren Anfangs nicht mehr, sobald weitergetippt wird', async () => {
    const fake = fakeApi((prefix) => ({
      status: 'ok',
      suggestions: prefix === 'Lin' ? [LINIENWEG, LINDENHOF] : [LINDENHOF],
    }));
    await renderPage(fake);
    await typeStreet('Lin');

    await typeStreet('Lindenh');

    expect(fake.streetCalls).toEqual(['Lin', 'Lindenh']);
    expect(suggestions()).toHaveLength(1);
    expect(suggestions()[0]?.textContent).toContain('Lindenhof (erfunden)');
  });
});

describe('Straßenvorschläge: Bedienung mit Tastatur und Tipp', () => {
  it('bewegt mit den Pfeiltasten die aktive Zeile über `aria-activedescendant`', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    const [first, second] = suggestions();
    if (first === undefined || second === undefined) throw new Error('test setup: Vorschläge');

    press('ArrowDown');
    expect(first.id).not.toBe('');
    expect(streetBox().getAttribute('aria-activedescendant')).toBe(first.id);
    expect(first.getAttribute('aria-selected')).toBe('true');

    press('ArrowDown');
    expect(streetBox().getAttribute('aria-activedescendant')).toBe(second.id);
    expect(second.getAttribute('aria-selected')).toBe('true');
    expect(first.getAttribute('aria-selected')).not.toBe('true');

    press('ArrowUp');
    expect(streetBox().getAttribute('aria-activedescendant')).toBe(first.id);
  });

  it('übernimmt mit Enter Straße und eindeutigen Ort, schließt die Liste und springt zur Hausnummer', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    streetBox().focus();

    press('ArrowDown');
    press('Enter');
    await advance();

    expect(streetBox().value).toBe('Linienweg (erfunden)');
    expect(chosenPlace()).toBe(ALTDORF_NAME);
    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
    expect(streetBox().hasAttribute('aria-activedescendant')).toBe(false);
    expect(document.activeElement).toBe(houseField());
    expect(heldDraft?.address.street).toBe('Linienweg (erfunden)');
    expect(heldDraft?.address.place?.place_id).toBe(PLACE_ALTDORF);
  });

  it('übernimmt einen Vorschlag mit einem Tipp', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');

    tap(suggestionNamed('Lindenallee (erfunden)'));
    await advance();

    expect(streetBox().value).toBe('Lindenallee (erfunden)');
    expect(chosenPlace()).toBe(NEUDORF_NAME);
    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
  });

  it('fragt die Vorschau mit PLZ und Ortsteil des Ortes aus der Ortsliste, nie mit denen des Vorschlags', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');

    tap(suggestionNamed('Linienweg (erfunden)'));
    await advance(STREET_DELAY_MS);

    const last = fake.previewCalls.at(-1);
    expect(last).toMatchObject({
      delivery_address: { postal_code: '99911', city_district: 'Altdorf (erfunden)' },
    });
    expect(JSON.stringify(fake.previewCalls)).not.toContain('Vorschlagsteil');
  });

  it('öffnet die Liste nach der Übernahme nicht von selbst wieder, erst nach erneutem Tippen', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    tap(suggestionNamed('Linienweg (erfunden)'));
    await advance(STREET_DELAY_MS * 3);

    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('listbox', { name: 'Straßenvorschläge' })).toBeNull();

    await typeStreet('Lind');
    expect(streetBox().getAttribute('aria-expanded')).toBe('true');
  });

  it('schließt mit Escape die Liste und leert das Feld nie, auch nicht beim zweiten Escape', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    press('ArrowDown');

    press('Escape');
    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
    expect(streetBox().value).toBe('Lin');

    press('Escape');
    await advance();
    expect(streetBox().value).toBe('Lin');
    expect(heldDraft?.address.street).toBe('Lin');
    expect(heldDraft?.address.place).toBeNull();
  });

  it('schließt die Liste beim Tippen außerhalb, ohne etwas zu übernehmen', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    press('ArrowDown');

    tap(document.body);
    await advance();

    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
    expect(streetBox().value).toBe('Lin');
    expect(chosenPlace()).toBe('Bitte wählen');
  });

  it('lässt eine frei getippte Straße stehen, auch wenn es keinen Vorschlag gibt', async () => {
    const fake = fakeApi(() => ({ status: 'ok', suggestions: [] }));
    await renderPage(fake);

    await typeStreet('Freiweg (erfunden)');
    press('Enter');
    press('Escape');
    await advance();

    expect(fake.streetCalls).toEqual(['Freiweg (erfunden)']);
    expect(streetBox().value).toBe('Freiweg (erfunden)');
    expect(heldDraft?.address.street).toBe('Freiweg (erfunden)');
    expect(heldDraft?.address.place).toBeNull();
  });
});

describe('Straßenvorschläge: Ort aus dem Vorschlag', () => {
  it('überschreibt einen schon gewählten anderen Ort und sagt „Ort geändert“ ohne Straßennamen an', async () => {
    const fake = fakeApi();
    const start = ok(setPlace(deliveryDraft(), PLACES[0] ?? null));
    await renderPage(fake, start);
    expect(chosenPlace()).toBe(ALTDORF_NAME);
    await typeStreet('Lin');

    tap(suggestionNamed('Lindenallee (erfunden)'));
    await advance();

    expect(chosenPlace()).toBe(NEUDORF_NAME);
    const said = liveTexts().filter((text) => /Ort geändert/i.test(text));
    expect(said).not.toHaveLength(0);
    for (const text of said) {
      for (const name of STREET_NAMES) expect(text).not.toContain(name);
    }
  });

  it('lässt ohne eindeutigen Ort den Ort leer, zeigt „bitte Ort wählen“ am Ort und sagt es an', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');

    tap(suggestionNamed('Lindenhof (erfunden)'));
    await advance();

    expect(streetBox().value).toBe('Lindenhof (erfunden)');
    expect(chosenPlace()).toBe('Bitte wählen');
    const hints = choosePlaceHints();
    expect(hints).not.toHaveLength(0);
    const describedBy = (placeField().getAttribute('aria-describedby') ?? '').split(/\s+/);
    expect(hints.some((hint) => hint.id !== '' && describedBy.includes(hint.id))).toBe(true);
    expect(liveTexts().some((text) => CHOOSE_PLACE.test(text))).toBe(true);
  });

  it('nimmt den Hinweis „bitte Ort wählen“ weg, sobald ein Ort gewählt ist', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    tap(suggestionNamed('Lindenhof (erfunden)'));
    await advance();
    expect(choosePlaceHints()).not.toHaveLength(0);

    choosePlace(NEUDORF_NAME);
    await advance();

    expect(choosePlaceHints()).toHaveLength(0);
  });

  it('behält ohne eindeutigen Ort einen schon gewählten Ort, ohne Hinweis', async () => {
    const fake = fakeApi();
    const start = ok(setPlace(deliveryDraft(), PLACES[0] ?? null));
    await renderPage(fake, start);
    await typeStreet('Lin');

    tap(suggestionNamed('Lindenhof (erfunden)'));
    await advance();

    expect(streetBox().value).toBe('Lindenhof (erfunden)');
    expect(chosenPlace()).toBe(ALTDORF_NAME);
    expect(choosePlaceHints()).toHaveLength(0);
  });
});

describe('Straßenvorschläge: OpenStreetMap-Hinweis', () => {
  it('zeigt ab einem Vorschlag den Hinweis als Link in einem neuen Tab', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    expect(attributionLink()).toBeNull();

    await typeStreet('Lin');

    const link = attributionLink();
    if (link === null) throw new Error('OpenStreetMap-Hinweis fehlt');
    expect(link.getAttribute('href')).toBe(OPENSTREETMAP_ATTRIBUTION.url);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    // Ein Link gehört nicht in die Liste der Vorschläge.
    expect(within(suggestionList()).queryByRole('link')).toBeNull();
  });

  it('zeigt den Hinweis nicht ohne Vorschlag', async () => {
    const fake = fakeApi(() => ({ status: 'ok', suggestions: [] }));
    await renderPage(fake);

    await typeStreet('Zz');

    expect(attributionLink()).toBeNull();
  });
});

describe('Straßenvorschläge: leer, gebremst, Fehler', () => {
  it('sagt bei leerer Antwort, dass keine Straße gefunden wurde', async () => {
    const fake = fakeApi(() => ({ status: 'ok', suggestions: [] }));
    await renderPage(fake);

    await typeStreet('Zz');

    expect(screen.getByText(/Keine Straße gefunden/i)).toBeTruthy();
  });

  it('sagt bei 429, dass die Vorschläge kurz gebremst sind, und fragt in der Frist nicht', async () => {
    const fake = fakeApi(() => ({ status: 'rate_limited', retryAfterSeconds: 30 }));
    await renderPage(fake);

    await typeStreet('Lin');
    expect(screen.getByText(/Vorschläge kurz gebremst/i)).toBeTruthy();

    await typeStreet('Lind');
    await typeStreet('Linde');
    expect(fake.streetCalls).toEqual(['Lin']);
  });

  it('sagt bei einem Fehler, dass die Vorschläge nicht geladen wurden; das Feld bleibt frei tippbar', async () => {
    const fake = fakeApi(() => ({ status: 'network' }));
    await renderPage(fake);

    await typeStreet('Lin');

    expect(visibleTexts(/Vorschläge nicht geladen/i)).toHaveLength(1);
    fireEvent.change(streetBox(), { target: { value: 'Linienweg (erfunden)' } });
    expect(streetBox().value).toBe('Linienweg (erfunden)');
  });
});

describe('Straßenvorschläge: Ansagen ohne Anfang und ohne Straßennamen', () => {
  it('sagt die Anzahl der Vorschläge an, nie den Anfang oder einen Straßennamen', async () => {
    const fake = fakeApi();
    await renderPage(fake);

    await typeStreet('Lin');

    const texts = liveTexts();
    expect(texts.some((text) => /\b3\b.*Vorschl/i.test(text))).toBe(true);
    for (const text of texts) {
      expect(text).not.toContain('Lin');
      for (const name of STREET_NAMES) expect(text).not.toContain(name);
    }
  });

  it('nennt den Anfang auch bei leer, gebremst und Fehler nicht', async () => {
    for (const answer of [
      { status: 'ok', suggestions: [] },
      { status: 'rate_limited', retryAfterSeconds: 30 },
      { status: 'network' },
    ] as const satisfies readonly SearchStreetsResult[]) {
      const fake = fakeApi(() => answer);
      const view = render(<DraftHolder api={fake.api} initialDraft={deliveryDraft()} />);
      await advance();
      await typeStreet('Lindenh');

      for (const text of liveTexts()) expect(text, answer.status).not.toContain('Lindenh');
      view.unmount();
    }
  });
});
// --- Ansage-Region und sichtbare Sätze am Straßenfeld ---------------------------------------------

describe('Straßenvorschläge: Ansage-Region und sichtbarer Satz', () => {
  it('hat am Feld eine immer eingehängte, unsichtbare Ansage-Region, die beim Suchen dieselbe bleibt', async () => {
    const fake = fakeApi();
    await renderPage(fake);

    const before = streetAnnouncer();
    expect(before.classList.contains('visually-hidden')).toBe(true);
    expect(before.classList.contains('field__hint')).toBe(false);

    await typeStreet('Lin');

    expect(streetAnnouncer()).toBe(before);
    expect(before.textContent).toMatch(/\b3\b.*Vorschl/);
  });

  it('zeigt „Keine Straße gefunden“ sichtbar am Feld, nicht live, und beschreibt damit das Straßenfeld', async () => {
    const fake = fakeApi(() => ({ status: 'ok', suggestions: [] }));
    await renderPage(fake);

    await typeStreet('Zz');

    const [shown] = visibleTexts(/Keine Straße gefunden/i);
    if (shown === undefined) throw new Error('sichtbarer Hinweis fehlt');
    expect(screen.getAllByText(/Keine Straße gefunden/i).filter(inLiveRegion)).toHaveLength(0);
    expect(describes(streetBox(), shown)).toBe(true);
  });

  it('sagt die gleiche Übernahme ein zweites Mal hintereinander erneut an (neuer Knoten)', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    tap(suggestionNamed('Lindenhof (erfunden)'));
    await advance();
    const first = screen.getAllByText(/Straße übernommen/).find(inLiveRegion);
    expect(first).toBeDefined();

    // Ohne zu tippen wieder öffnen und dieselbe Straße noch einmal wählen.
    press('ArrowDown');
    await advance(STREET_DELAY_MS);
    tap(suggestionNamed('Lindenhof (erfunden)'));
    await advance();

    const again = screen.getAllByText(/Straße übernommen/).find(inLiveRegion);
    expect(again).toBeDefined();
    expect(again).not.toBe(first);
  });
});

// --- Liste bleibt während des Nachladens stehen ---------------------------------------------------

describe('Straßenvorschläge: kein Flackern beim Weitertippen', () => {
  it('lässt die letzten Vorschläge beim Weitertippen stehen, als beschäftigt markiert, und die Combobox offen', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');

    fireEvent.change(streetBox(), { target: { value: 'Lind' } });
    await advance(STREET_DELAY_MS - 1);

    expect(streetBox().getAttribute('aria-expanded')).toBe('true');
    expect(suggestionList().getAttribute('aria-busy')).toBe('true');
    expect(suggestions()).toHaveLength(3);

    await advance(1);
    expect(suggestionList().getAttribute('aria-busy')).not.toBe('true');
    expect(fake.streetCalls).toEqual(['Lin', 'Lind']);
  });

  it('sagt die Anzahl nicht erneut an, wenn sie sich beim Weitertippen nicht ändert', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    const region = streetAnnouncer();
    expect(region.textContent).toMatch(/\b3\b.*Vorschl/);
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => changes.push(...records));
    observer.observe(region, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    await typeStreet('Lind');
    changes.push(...observer.takeRecords());
    observer.disconnect();

    expect(fake.streetCalls).toEqual(['Lin', 'Lind']);
    expect(changes).toHaveLength(0);
  });
});

// --- Aktive Zeile und Kasten in Sicht -------------------------------------------------------------

describe('Straßenvorschläge: in Sicht holen', () => {
  it('rollt bei den Pfeiltasten nur die Liste zur aktiven Zeile, nie Kunden-Schritt oder Seite', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    recordScrolls();
    const list = suggestionList();
    const options = suggestions();
    expect(options).toHaveLength(3);
    // jsdom rechnet keine Lage: die Liste zeigt 100 px ab y = 100, jede Zeile ist 50 px hoch.
    let scrollTop = 0;
    Object.defineProperty(list, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 100 });
    list.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 100, width: 300, height: 100 });
    options.forEach((option, index) => {
      option.getBoundingClientRect = () =>
        DOMRect.fromRect({ x: 0, y: 100 + 50 * index - scrollTop, width: 300, height: 50 });
    });

    press('ArrowDown');
    press('ArrowDown');
    expect(scrollTop).toBe(0);

    press('ArrowDown');
    expect(scrollTop).toBe(50);

    press('ArrowUp');
    expect(scrollTop).toBe(50);

    press('ArrowUp');
    expect(scrollTop).toBe(0);
    expect(scrollCalls.filter((call) => options.some((option) => option === call.el))).toEqual([]);
  });

  it('holt beim Öffnen den ganzen Kasten mit dem OpenStreetMap-Hinweis in Sicht', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    recordScrolls();

    await typeStreet('Lin');

    const box = suggestionBox();
    const boxScroll = scrollCalls.find((call) => call.el === box);
    expect(boxScroll).toBeDefined();
    expect(boxScroll?.options).toMatchObject(NEAREST);
  });
});

// --- OpenStreetMap-Hinweis als Fußzeile ------------------------------------------------------------

describe('Straßenvorschläge: OpenStreetMap-Hinweis als Fußzeile', () => {
  it('steht hinter der Liste im Kasten, nie in der Liste selbst', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');

    const link = attributionLink();
    if (link === null) throw new Error('OpenStreetMap-Hinweis fehlt');
    const list = suggestionList();
    expect(list.contains(link)).toBe(false);
    expect(list.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('sagt dazu, dass der Link im Browser öffnet, ohne den Linknamen zu ändern, und zeigt ein Symbol', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');

    const link = screen.getByRole('link', {
      name: OPENSTREETMAP_ATTRIBUTION.text,
    });
    const describing = describedByIds(link).map((id) => document.getElementById(id));
    const description = describing.map((el) => el?.textContent ?? '').join(' ');
    expect(description).toMatch(/öffnet im Browser/i);
    // Nur Beschreibung des Links: ganz verborgen, damit der Vorleser den Satz nicht ein zweites Mal
    // beim Lesen des Kastens findet.
    expect(describing.every((el) => el instanceof HTMLElement && el.hidden)).toBe(true);
    expect(link.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });
});

// --- Gleiche Vorschläge ---------------------------------------------------------------------------

describe('Straßenvorschläge: gleich angezeigte Vorschläge', () => {
  it('zeigt zwei Vorschläge, die gleich angezeigt würden, nur einmal und ohne doppelten Schlüssel', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = fakeApi(() => ({
      status: 'ok',
      suggestions: [LINDENHOF, LINDENHOF_HINTERTEIL, LINDENALLEE],
    }));
    await renderPage(fake);

    await typeStreet('Lind');

    const texts = suggestions().map((option) => option.textContent ?? '');
    expect(texts.filter((text) => text.includes('Lindenhof (erfunden)'))).toHaveLength(1);
    expect(texts.filter((text) => text.includes('Lindenallee (erfunden)'))).toHaveLength(1);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('zeigt dieselbe Straße in zwei verschiedenen Orten der Ortsliste zweimal', async () => {
    const otherPlace: StreetSuggestion = {
      ...LINIENWEG,
      place_id: PLACE_NEUDORF,
    };
    const fake = fakeApi(() => ({
      status: 'ok',
      suggestions: [LINIENWEG, otherPlace],
    }));
    await renderPage(fake);

    await typeStreet('Lin');

    expect(suggestions()).toHaveLength(2);
  });
});

// --- Schließen außen nur beim echten Tipp ----------------------------------------------------------

describe('Straßenvorschläge: Schließen beim Tippen außerhalb', () => {
  it('lässt die Liste offen, wenn ein Wischen außerhalb nur ansetzt und abbricht', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');

    fireEvent.pointerDown(document.body);
    fireEvent.pointerMove(document.body);
    fireEvent.pointerCancel(document.body);
    await advance();

    expect(streetBox().getAttribute('aria-expanded')).toBe('true');
    expect(suggestions()).toHaveLength(3);
  });

  it('schließt die Liste nicht schon beim Ansetzen außerhalb, erst beim Tipp', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');

    fireEvent.pointerDown(document.body);
    await advance();
    expect(streetBox().getAttribute('aria-expanded')).toBe('true');

    fireEvent.pointerUp(document.body);
    fireEvent.click(document.body);
    await advance();
    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
  });
});

// --- Fokus bleibt im Feld beim Tipp in den Kasten ---------------------------------------------------

describe('Straßenvorschläge: Tipp in den Kasten', () => {
  it('nimmt dem Feld beim Druck auf den Kasten oder den OpenStreetMap-Link den Fokus nicht', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    const link = attributionLink();
    if (link === null) throw new Error('OpenStreetMap-Hinweis fehlt');

    // `fireEvent` gibt `false` zurück, wenn die Standardaktion (Fokuswechsel) verhindert wurde.
    expect(fireEvent.mouseDown(link)).toBe(false);
    expect(fireEvent.mouseDown(suggestionBox())).toBe(false);
  });

  it('lässt den Link bedienbar, auch wenn der Fokus beim Tipp auf ihn das Feld verlässt', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    streetBox().focus();
    const link = attributionLink();
    if (link === null) throw new Error('OpenStreetMap-Hinweis fehlt');

    fireEvent.pointerDown(link);
    // Mobiles Safari nennt beim Tipp auf einen Link kein Ziel des Fokuswechsels.
    fireEvent.focusOut(streetBox(), { relatedTarget: null });
    await advance();

    expect(attributionLink()).toBe(link);
    expect(fireEvent.click(link)).toBe(true);
  });

  it('schließt die Liste beim Weitergehen mit der Tastatur weiterhin', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    streetBox().focus();

    fireEvent.focusOut(streetBox(), { relatedTarget: document.body });
    await advance();

    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
  });
});

// --- Optionsname ----------------------------------------------------------------------------------

describe('Straßenvorschläge: Name der Zeile', () => {
  it('trennt Straße und Ort im Namen der Zeile mit einem unsichtbaren „, “', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');

    const list = suggestionList();
    const withPlace = within(list).getByRole('option', {
      name: `Linienweg (erfunden), ${ALTDORF_NAME}`,
    });
    const separator = Array.from(withPlace.querySelectorAll('.visually-hidden')).find(
      (el) => el.textContent === ', ',
    );
    expect(separator).toBeDefined();
    expect(within(list).getByRole('option', { name: 'Lindenhof (erfunden)' })).toBeTruthy();
  });
});

// --- Wieder öffnen mit der Pfeiltaste --------------------------------------------------------------

describe('Straßenvorschläge: wieder öffnen', () => {
  it('öffnet die geschlossene Liste mit Pfeil nach unten wieder, für den stehenden Wert', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    press('Escape');
    expect(streetBox().getAttribute('aria-expanded')).toBe('false');

    press('ArrowDown');
    await advance(STREET_DELAY_MS);

    expect(streetBox().getAttribute('aria-expanded')).toBe('true');
    expect(suggestions()).toHaveLength(3);
    expect(streetBox().value).toBe('Lin');
  });

  it('öffnet auch mit Alt + Pfeil nach unten, nach einer Übernahme mit der übernommenen Straße', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    tap(suggestionNamed('Linienweg (erfunden)'));
    await advance(STREET_DELAY_MS);

    fireEvent.keyDown(streetBox(), { key: 'ArrowDown', altKey: true });
    await advance(STREET_DELAY_MS);

    expect(streetBox().getAttribute('aria-expanded')).toBe('true');
    expect(fake.streetCalls.at(-1)).toBe('Linienweg (erfunden)');
  });

  it('öffnet mit weniger als zwei Zeichen nichts und fragt nicht', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    fireEvent.change(streetBox(), { target: { value: 'L' } });

    press('ArrowDown');
    await advance(STREET_DELAY_MS);

    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
    expect(fake.streetCalls).toEqual([]);
  });
});

// --- Überlanger Anfang ----------------------------------------------------------------------------

describe('Straßenvorschläge: Anfang über der Grenze des Servers', () => {
  it('fragt nicht und meldet keinen Ladefehler', async () => {
    const fake = fakeApi();
    await renderPage(fake);

    await typeStreet('x'.repeat(MAX_STREET_PREFIX_LENGTH + 1));
    await advance(STREET_DELAY_MS);

    expect(fake.streetCalls).toEqual([]);
    expect(screen.queryByText(/Vorschläge nicht geladen/i)).toBeNull();
    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
  });
});

// --- Hinweise am Ort nach der Übernahme -------------------------------------------------------------

describe('Straßenvorschläge: Hinweise am Ort', () => {
  it('behauptet ohne geladene Ortsliste keinen mehrdeutigen Ort', async () => {
    const fake = fakeApi(undefined, { status: 'network' });
    await renderPage(fake);
    await typeStreet('Lin');

    tap(suggestionNamed('Linienweg (erfunden)'));
    await advance();

    expect(streetBox().value).toBe('Linienweg (erfunden)');
    expect(choosePlaceHints()).toHaveLength(0);
    expect(screen.queryAllByText(/keinem eindeutigen Ort/i)).toHaveLength(0);
    expect(liveTexts().some((text) => CHOOSE_PLACE.test(text))).toBe(false);
  });

  it('zeigt bei einem Ort, den die Ortsliste nicht anbietet, „Ort prüfen“ am Ort und lässt den Ort', async () => {
    const fake = fakeApi(() => ({
      status: 'ok',
      suggestions: [LINDENPFAD, LINIENWEG],
    }));
    await renderPage(fake);
    await typeStreet('Lin');

    tap(suggestionNamed('Lindenpfad (erfunden)'));
    await advance();

    expect(streetBox().value).toBe('Lindenpfad (erfunden)');
    expect(chosenPlace()).toBe('Bitte wählen');
    const [hint] = visibleTexts(/nicht wählbar — Ort prüfen/);
    if (hint === undefined) throw new Error('Hinweis „Ort prüfen“ fehlt');
    expect(hint.textContent?.trim()).toBe(UNLISTED_PLACE_HINT);
    expect(describes(placeField(), hint)).toBe(true);
    expect(choosePlaceHints()).toHaveLength(0);
  });

  it('zeigt „Ort geändert auf …“ sichtbar am Ort, wenn ein gewählter Ort überschrieben wird', async () => {
    const fake = fakeApi();
    await renderPage(fake, ok(setPlace(deliveryDraft(), PLACES[0] ?? null)));
    await typeStreet('Lin');

    tap(suggestionNamed('Lindenallee (erfunden)'));
    await advance();

    const [hint] = visibleTexts(/Ort geändert auf/);
    if (hint === undefined) throw new Error('sichtbarer Satz „Ort geändert auf …“ fehlt');
    expect(hint.textContent?.trim()).toMatch(
      /^Ort geändert auf Neudorf \(erfunden\) \(99912\)\.?$/,
    );
    expect(describes(placeField(), hint)).toBe(true);
  });

  it('nimmt „bitte Ort wählen“ weg, sobald die Straße frei geändert wird', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    tap(suggestionNamed('Lindenhof (erfunden)'));
    await advance();
    expect(choosePlaceHints()).not.toHaveLength(0);

    fireEvent.change(streetBox(), { target: { value: 'Lindenho' } });
    await advance();

    expect(choosePlaceHints()).toHaveLength(0);
  });

  it('nimmt „Ort prüfen“ weg, sobald ein Ort gewählt oder die Straße frei geändert wird', async () => {
    const fake = fakeApi(() => ({ status: 'ok', suggestions: [LINDENPFAD] }));
    await renderPage(fake);
    await typeStreet('Lin');
    tap(suggestionNamed('Lindenpfad (erfunden)'));
    await advance();
    expect(visibleTexts(/Ort prüfen/)).not.toHaveLength(0);

    choosePlace(NEUDORF_NAME);
    await advance();
    expect(visibleTexts(/Ort prüfen/)).toHaveLength(0);

    await typeStreet('Lin');
    tap(suggestionNamed('Lindenpfad (erfunden)'));
    await advance();
    expect(visibleTexts(/Ort prüfen/)).not.toHaveLength(0);

    fireEvent.change(streetBox(), { target: { value: 'Lindenpfa' } });
    await advance();
    expect(visibleTexts(/Ort prüfen/)).toHaveLength(0);
  });

  it('nimmt „Ort geändert auf …“ weg, sobald ein Ort gewählt oder die Straße frei geändert wird', async () => {
    const fake = fakeApi();
    await renderPage(fake, ok(setPlace(deliveryDraft(), PLACES[0] ?? null)));
    await typeStreet('Lin');
    tap(suggestionNamed('Lindenallee (erfunden)'));
    await advance();
    expect(visibleTexts(/Ort geändert auf/)).not.toHaveLength(0);

    choosePlace(ALTDORF_NAME);
    await advance();
    expect(visibleTexts(/Ort geändert auf/)).toHaveLength(0);

    await typeStreet('Lin');
    tap(suggestionNamed('Lindenallee (erfunden)'));
    await advance();
    expect(visibleTexts(/Ort geändert auf/)).not.toHaveLength(0);

    fireEvent.change(streetBox(), { target: { value: 'Lindenalle' } });
    await advance();
    expect(visibleTexts(/Ort geändert auf/)).toHaveLength(0);
  });
});
// --- Kurze Ansagen bei leer, gebremst, Fehler -------------------------------------------------------

describe('Straßenvorschläge: Ansage bei leer, gebremst und Fehler', () => {
  for (const [answer, said] of [
    [{ status: 'ok', suggestions: [] }, 'Keine Vorschläge.'],
    [{ status: 'rate_limited', retryAfterSeconds: 30 }, 'Vorschläge gebremst.'],
    [{ status: 'network' }, 'Vorschläge nicht geladen.'],
  ] as const satisfies readonly (readonly [SearchStreetsResult, string])[]) {
    it(`sagt bei „${answer.status}“ kurz „${said}“ in der unsichtbaren Region an, ohne den Anfang`, async () => {
      const fake = fakeApi(() => answer);
      await renderPage(fake);

      await typeStreet('Lindenh');

      expect(streetAnnouncer().textContent).toBe(said);
    });
  }

  it('sagt denselben Ausgang beim Weitertippen nicht erneut an, einen anderen schon', async () => {
    let answer: SearchStreetsResult = { status: 'ok', suggestions: [] };
    const fake = fakeApi(() => answer);
    await renderPage(fake);
    await typeStreet('Zz');
    const region = streetAnnouncer();
    expect(region.textContent).toBe('Keine Vorschläge.');
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => changes.push(...records));
    observer.observe(region, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    await typeStreet('Zzx');
    changes.push(...observer.takeRecords());
    observer.disconnect();
    expect(fake.streetCalls).toEqual(['Zz', 'Zzx']);
    expect(changes).toHaveLength(0);

    answer = { status: 'network' };
    await typeStreet('Zzxy');
    expect(region.textContent).toBe('Vorschläge nicht geladen.');
  });
});

// --- Sichtbarer Satz bleibt während des Nachladens -------------------------------------------------

describe('Straßenvorschläge: sichtbarer Satz springt nicht', () => {
  function emptyForZ(prefix: string): SearchStreetsResult {
    return prefix.startsWith('Z')
      ? { status: 'ok', suggestions: [] }
      : { status: 'ok', suggestions: [LINIENWEG, LINDENALLEE, LINDENHOF] };
  }

  function noteShown(): HTMLElement | undefined {
    return visibleTexts(/Keine Straße gefunden/i)[0];
  }

  it('lässt „Keine Straße gefunden“ beim Weitertippen stehen, bis Vorschläge kommen', async () => {
    const fake = fakeApi(emptyForZ);
    await renderPage(fake);
    await typeStreet('Zz');
    expect(noteShown()).toBeDefined();

    fireEvent.change(streetBox(), { target: { value: 'Zzx' } });
    await advance(STREET_DELAY_MS - 1);
    const during = noteShown();
    if (during === undefined) throw new Error('Satz verschwindet während des Nachladens');
    expect(describes(streetBox(), during)).toBe(true);

    await advance(1);
    expect(noteShown()).toBeDefined();

    fireEvent.change(streetBox(), { target: { value: 'Lin' } });
    await advance(STREET_DELAY_MS - 1);
    expect(noteShown()).toBeDefined();

    await advance(1);
    expect(noteShown()).toBeUndefined();
    expect(suggestions()).toHaveLength(3);
  });

  it('nimmt den Satz sofort weg, wenn die Suche endet (unter zwei Zeichen oder Escape)', async () => {
    const fake = fakeApi(emptyForZ);
    await renderPage(fake);
    await typeStreet('Zz');
    expect(noteShown()).toBeDefined();

    fireEvent.change(streetBox(), { target: { value: 'Z' } });
    expect(noteShown()).toBeUndefined();

    await typeStreet('Zz');
    expect(noteShown()).toBeDefined();
    press('Escape');
    expect(noteShown()).toBeUndefined();
  });
});

// --- Tipp mit dem Finger: Reihenfolge wie mobiles Safari ---------------------------------------------

// Mobiles Safari meldet einen Tipp als pointerdown, pointerup, mousedown, click; dazwischen kann eine
// Antwort die Liste neu zeichnen.
function touchStart(el: Element): void {
  fireEvent.pointerDown(el, { pointerType: 'touch' });
}

function touchEnd(el: Element): void {
  fireEvent.pointerUp(el, { pointerType: 'touch' });
  fireEvent.mouseDown(el);
  fireEvent.mouseUp(el);
  fireEvent.click(el);
}

// Zu „Lin“ drei Vorschläge, zu längeren Anfängen nur die Linden-Straßen ohne den Linienweg.
function narrowing(prefix: string): SearchStreetsResult {
  return prefix === 'Lin'
    ? { status: 'ok', suggestions: [LINIENWEG, LINDENALLEE, LINDENHOF] }
    : { status: 'ok', suggestions: [LINDENALLEE, LINDENHOF] };
}

describe('Straßenvorschläge: Tipp und Antwort zur gleichen Zeit', () => {
  it('übernimmt nie eine andere Straße, wenn während des Tipps eine neue Antwort eintrifft', async () => {
    const fake = fakeApi(narrowing);
    await renderPage(fake);
    await typeStreet('Lin');
    fireEvent.change(streetBox(), { target: { value: 'Lind' } });
    await advance(STREET_DELAY_MS - 1);

    touchStart(suggestionNamed('Linienweg (erfunden)'));
    // Die Antwort auf „Lind“ kommt, während der Finger noch liegt.
    await advance(1);
    const [underFinger] = suggestions();
    if (underFinger === undefined) throw new Error('test setup: Zeile unter dem Finger');
    touchEnd(underFinger);
    await advance();

    expect(fake.streetCalls).toEqual(['Lin', 'Lind']);
    expect(streetBox().value).toBe('Linienweg (erfunden)');
  });

  it('setzt eine neue Liste erst ein, wenn der Tipp im Kasten vorbei ist', async () => {
    const fake = fakeApi(narrowing);
    await renderPage(fake);
    await typeStreet('Lin');
    fireEvent.change(streetBox(), { target: { value: 'Lind' } });
    await advance(STREET_DELAY_MS - 1);

    const pressed = suggestionNamed('Linienweg (erfunden)');
    touchStart(pressed);
    await advance(1);
    expect(suggestions()).toHaveLength(3);
    expect(suggestions()[0]?.textContent).toContain('Linienweg (erfunden)');

    // Der Finger wischt weiter (Scrollen der Liste): kein Tipp, die neue Liste kommt.
    fireEvent.pointerCancel(pressed, { pointerType: 'touch' });
    await advance();
    expect(suggestions()).toHaveLength(2);
    expect(streetBox().value).toBe('Lind');
  });

  it('vergisst den Druck in den Kasten nach dem Tipp: ein späterer Fokusverlust ohne Ziel schließt', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    streetBox().focus();
    const row = suggestionNamed('Linienweg (erfunden)');
    touchStart(row);
    touchEnd(row);
    await advance();
    expect(streetBox().value).toBe('Linienweg (erfunden)');

    await typeStreet('Linienweg (erfunden) 1');
    expect(streetBox().getAttribute('aria-expanded')).toBe('true');
    // Ein anderer Tipp außerhalb ohne Fokusziel (etwa auf leere Fläche im mobilen Safari).
    fireEvent.focusOut(streetBox(), { relatedTarget: null });
    await advance();

    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
  });
});

// --- Aktive Zeile nach neuer Antwort ----------------------------------------------------------------

describe('Straßenvorschläge: aktive Zeile nach neuer Antwort', () => {
  it('setzt die aktive Zeile zurück, wenn eine neue Antwort die Liste ersetzt; Enter übernimmt dann nichts', async () => {
    const fake = fakeApi(narrowing);
    await renderPage(fake);
    await typeStreet('Lin');
    fireEvent.change(streetBox(), { target: { value: 'Lind' } });
    await advance(STREET_DELAY_MS - 1);
    press('ArrowDown');
    expect(streetBox().hasAttribute('aria-activedescendant')).toBe(true);

    await advance(1);
    expect(suggestions()).toHaveLength(2);
    expect(streetBox().hasAttribute('aria-activedescendant')).toBe(false);
    expect(suggestions().some((option) => option.getAttribute('aria-selected') === 'true')).toBe(
      false,
    );

    press('Enter');
    await advance();
    expect(streetBox().value).toBe('Lind');
    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(houseField());
  });
});

// --- Escape im ganzen Kasten -------------------------------------------------------------------------

describe('Straßenvorschläge: Escape auf dem OpenStreetMap-Link', () => {
  it('schließt die Liste und gibt den Fokus an das Straßenfeld zurück, ohne es zu leeren', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    streetBox().focus();
    const link = attributionLink();
    if (link === null) throw new Error('OpenStreetMap-Hinweis fehlt');
    link.focus();
    expect(document.activeElement).toBe(link);
    expect(streetBox().getAttribute('aria-expanded')).toBe('true');

    fireEvent.keyDown(link, { key: 'Escape' });
    await advance();

    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(streetBox());
    expect(streetBox().value).toBe('Lin');
  });
});

// --- Neuversuch mit Pfeil nach unten -----------------------------------------------------------------

describe('Straßenvorschläge: Neuversuch mit Pfeil nach unten', () => {
  it('fragt nach einem Fehler beim unveränderten Wert mit Pfeil nach unten erneut', async () => {
    let calls = 0;
    const fake = fakeApi((): SearchStreetsResult => {
      calls += 1;
      return calls === 1 ? { status: 'network' } : { status: 'ok', suggestions: [LINIENWEG] };
    });
    await renderPage(fake);
    await typeStreet('Lin');
    expect(visibleTexts(/Vorschläge nicht geladen/i)).not.toHaveLength(0);

    press('ArrowDown');
    await advance(STREET_DELAY_MS);

    expect(fake.streetCalls).toEqual(['Lin', 'Lin']);
    expect(streetBox().getAttribute('aria-expanded')).toBe('true');
    expect(suggestions()).toHaveLength(1);
    expect(streetBox().value).toBe('Lin');
  });

  it('fragt nach einer leeren Antwort beim unveränderten Wert mit Pfeil nach unten erneut', async () => {
    let calls = 0;
    const fake = fakeApi((): SearchStreetsResult => {
      calls += 1;
      return calls === 1
        ? { status: 'ok', suggestions: [] }
        : { status: 'ok', suggestions: [LINIENWEG] };
    });
    await renderPage(fake);
    await typeStreet('Lin');
    expect(visibleTexts(/Keine Straße gefunden/i)).not.toHaveLength(0);

    press('ArrowDown');
    await advance(STREET_DELAY_MS);

    expect(fake.streetCalls).toEqual(['Lin', 'Lin']);
    expect(suggestions()).toHaveLength(1);
  });
});

// --- Zusammengefasste Zeile mit verschiedenen Orten ---------------------------------------------------

describe('Straßenvorschläge: zusammengefasste Zeile mit verschiedenen Ort-Auflösungen', () => {
  const UNLISTED_A = '0d2d0d2d-0d2d-4d2d-8d2d-000000000098';
  const UNLISTED_B = '0d2d0d2d-0d2d-4d2d-8d2d-000000000097';
  const hofAt = (placeId: string | null): StreetSuggestion => ({
    ...LINDENHOF,
    place_id: placeId,
  });

  for (const [label, merged] of [
    ['ohne Ort, dann nicht gelistet', [hofAt(null), hofAt(UNLISTED_A)]],
    ['nicht gelistet, dann ohne Ort', [hofAt(UNLISTED_A), hofAt(null)]],
    ['zwei verschiedene nicht gelistete Orte', [hofAt(UNLISTED_A), hofAt(UNLISTED_B)]],
  ] as const) {
    it(`gilt als mehrdeutig (${label}): „bitte Ort wählen“, nicht „Ort prüfen“`, async () => {
      const fake = fakeApi(() => ({ status: 'ok', suggestions: [...merged] }));
      await renderPage(fake);
      await typeStreet('Lind');
      expect(suggestions()).toHaveLength(1);

      tap(suggestionNamed('Lindenhof (erfunden)'));
      await advance();

      expect(streetBox().value).toBe('Lindenhof (erfunden)');
      expect(chosenPlace()).toBe('Bitte wählen');
      expect(choosePlaceHints()).not.toHaveLength(0);
      expect(visibleTexts(/Ort prüfen/)).toHaveLength(0);
    });
  }
});

// --- Tipp hält die Liste bis zum Klick ----------------------------------------------------------------

describe('Straßenvorschläge: der Tipp hält die Liste bis zum Klick', () => {
  it('lässt den Kasten bis zum Klick stehen, auch wenn während des Tipps eine leere Antwort kommt', async () => {
    const fake = fakeApi((prefix): SearchStreetsResult =>
      prefix === 'Lin'
        ? { status: 'ok', suggestions: [LINIENWEG, LINDENALLEE, LINDENHOF] }
        : { status: 'ok', suggestions: [] },
    );
    await renderPage(fake);
    await typeStreet('Lin');
    fireEvent.change(streetBox(), { target: { value: 'Linx' } });
    await advance(STREET_DELAY_MS - 1);

    const row = suggestionNamed('Linienweg (erfunden)');
    touchStart(row);
    // Die leere Antwort auf „Linx“ kommt, während der Finger noch liegt.
    await advance(1);
    fireEvent.pointerUp(row, { pointerType: 'touch' });
    await advance();
    // Unter dem Finger liegt weiter die Zeile, nicht das, was ohne Kasten darunter stünde.
    expect(row.isConnected).toBe(true);
    expect(suggestionList().contains(row)).toBe(true);

    fireEvent.mouseDown(row);
    fireEvent.mouseUp(row);
    await advance();
    expect(row.isConnected).toBe(true);

    fireEvent.click(row);
    await advance();

    expect(streetBox().value).toBe('Linienweg (erfunden)');
    expect(heldDraft?.orderType).toBe('delivery');
    expect(chosenPlace()).toBe(ALTDORF_NAME);
    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
  });

  it('setzt die neue Liste spätestens eine Sekunde nach dem Loslassen ein, wenn kein Klick folgt', async () => {
    const fake = fakeApi(narrowing);
    await renderPage(fake);
    await typeStreet('Lin');
    fireEvent.change(streetBox(), { target: { value: 'Lind' } });
    await advance(STREET_DELAY_MS - 1);

    const row = suggestionNamed('Linienweg (erfunden)');
    touchStart(row);
    await advance(1);
    fireEvent.pointerUp(row, { pointerType: 'touch' });
    await advance();
    expect(suggestions()).toHaveLength(3);

    await advance(1_000);
    expect(suggestions()).toHaveLength(2);
    expect(streetBox().value).toBe('Lind');
  });

  it('vergisst den Druck in den Kasten auch ohne folgenden Klick: ein späterer Fokusverlust ohne Ziel schließt', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    streetBox().focus();
    const row = suggestionNamed('Linienweg (erfunden)');

    fireEvent.pointerDown(row, { pointerType: 'touch' });
    fireEvent.pointerUp(row, { pointerType: 'touch' });
    await advance(1_000);
    fireEvent.focusOut(streetBox(), { relatedTarget: null });
    await advance();

    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
    expect(streetBox().value).toBe('Lin');
  });
});

// --- Liste nicht per Tab erreichbar --------------------------------------------------------------------

describe('Straßenvorschläge: Liste ohne eigenen Tab-Halt', () => {
  it('nimmt die Liste aus der Tab-Folge; die Zeilen erreicht man über die Combobox', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');

    expect(suggestionList().getAttribute('tabindex')).toBe('-1');
  });
});

// --- Neuversuch sagt den Ausgang erneut an -------------------------------------------------------------

describe('Straßenvorschläge: Neuversuch mit Pfeil nach unten sagt den Ausgang erneut an', () => {
  for (const [label, answer, said] of [
    ['einem Fehler', { status: 'network' }, 'Vorschläge nicht geladen.'],
    ['einer leeren Antwort', { status: 'ok', suggestions: [] }, 'Keine Vorschläge.'],
  ] as const satisfies readonly (readonly [string, SearchStreetsResult, string])[]) {
    it(`sagt nach ${label} denselben Ausgang mit der Antwort des Neuversuchs erneut an`, async () => {
      const fake = fakeApi(() => answer);
      await renderPage(fake);
      await typeStreet('Lin');
      const region = streetAnnouncer();
      const first = region.firstElementChild;
      expect(region.textContent).toBe(said);

      press('ArrowDown');
      await advance(STREET_DELAY_MS - 1);
      expect(region.firstElementChild).toBe(first);

      await advance(1);
      expect(fake.streetCalls).toEqual(['Lin', 'Lin']);
      expect(region.textContent).toBe(said);
      expect(region.firstElementChild).not.toBe(first);
    });
  }

  it('zählt Pfeil nach unten während einer laufenden Anfrage nicht als neuen Versuch', async () => {
    const calls: string[] = [];
    const signals: (AbortSignal | undefined)[] = [];
    const pending: { resolve?: (result: SearchStreetsResult) => void } = {};
    const base = fakeApi();
    const api: NewOrderApi = {
      ...base.api,
      searchStreets(prefix, signal) {
        calls.push(prefix);
        signals.push(signal);
        if (calls.length === 1) return Promise.resolve({ status: 'network' });
        return new Promise<SearchStreetsResult>((resolve) => {
          pending.resolve = resolve;
        });
      },
    };
    await renderPage({ api, streetCalls: calls, previewCalls: [] });
    await typeStreet('Lin');
    expect(visibleTexts(/Vorschläge nicht geladen/i)).not.toHaveLength(0);

    press('ArrowDown');
    await advance(STREET_DELAY_MS);
    expect(calls).toEqual(['Lin', 'Lin']);

    press('ArrowDown');
    await advance(STREET_DELAY_MS * 2);
    expect(calls).toEqual(['Lin', 'Lin']);
    expect(signals[1]?.aborted).toBe(false);

    pending.resolve?.({ status: 'ok', suggestions: [LINIENWEG, LINDENALLEE, LINDENHOF] });
    await advance();
    expect(suggestions()).toHaveLength(3);
  });
});

// --- Escape nur bei offener Liste abgefangen ------------------------------------------------------------

describe('Straßenvorschläge: Escape wird nur bei offener Liste abgefangen', () => {
  function escapesSeenOutside(): { readonly count: () => number; readonly stop: () => void } {
    let seen = 0;
    const listener = (event: KeyboardEvent) => {
      if (event.key === 'Escape') seen += 1;
    };
    document.addEventListener('keydown', listener);
    return { count: () => seen, stop: () => document.removeEventListener('keydown', listener) };
  }

  it('reicht Escape weiter, wenn keine Liste offen ist, und nimmt den Hinweis trotzdem weg', async () => {
    const fake = fakeApi(() => ({ status: 'ok', suggestions: [] }));
    await renderPage(fake);
    await typeStreet('Zz');
    expect(visibleTexts(/Keine Straße gefunden/i)).not.toHaveLength(0);
    const outside = escapesSeenOutside();

    press('Escape');
    outside.stop();

    expect(outside.count()).toBe(1);
    expect(visibleTexts(/Keine Straße gefunden/i)).toHaveLength(0);
    expect(streetBox().value).toBe('Zz');
  });

  it('hält Escape bei offener Liste zurück, damit nur die Liste schließt', async () => {
    const fake = fakeApi();
    await renderPage(fake);
    await typeStreet('Lin');
    const outside = escapesSeenOutside();

    press('Escape');
    outside.stop();

    expect(outside.count()).toBe(0);
    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
  });
});

// --- Weiter zur Hausnummer ---------------------------------------------------------------------------

describe('Straßenvorschläge: weiter zur Hausnummer', () => {
  it('springt nach einem Tipp auf einen Vorschlag zur Hausnummer, die Liste ist zu', async () => {
    await renderPage(fakeApi());
    await typeStreet('Lin');
    streetBox().focus();

    tap(suggestionNamed('Lindenallee (erfunden)'));
    await advance();

    expect(streetBox().value).toBe('Lindenallee (erfunden)');
    expect(document.activeElement).toBe(houseField());
    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('listbox', { name: 'Straßenvorschläge' })).toBeNull();
  });

  it('springt auch nach einem Klick einer Bedienhilfe ohne Ansetzen zur Hausnummer', async () => {
    await renderPage(fakeApi());
    await typeStreet('Lin');
    streetBox().focus();

    fireEvent.click(suggestionNamed('Linienweg (erfunden)'), { detail: 0 });
    await advance();

    expect(streetBox().value).toBe('Linienweg (erfunden)');
    expect(document.activeElement).toBe(houseField());
  });

  it('springt auch, wenn die Hausnummer schon ausgefüllt ist, und lässt sie stehen', async () => {
    await renderPage(fakeApi());
    fireEvent.change(houseField(), { target: { value: '7a' } });
    await typeStreet('Lin');
    streetBox().focus();

    press('ArrowDown');
    press('Enter');
    await advance();

    expect(document.activeElement).toBe(houseField());
    expect(heldDraft?.address.houseNumber).toBe('7a');
  });

  it('sagt den Ausgang der Übernahme weiter an, auch wenn der Fokus schon auf der Hausnummer steht', async () => {
    await renderPage(fakeApi());
    await typeStreet('Lin');
    streetBox().focus();

    tap(suggestionNamed('Linienweg (erfunden)'));
    await advance();

    expect(document.activeElement).toBe(houseField());
    expect(liveTexts().join(' ')).toContain(`Ort gesetzt: ${ALTDORF_NAME}.`);
    expect(liveTexts().join(' ')).not.toContain('Linienweg');
  });

  it('Enter ohne Vorschläge: der getippte Text bleibt, Fokus auf der Hausnummer, nichts wird abgeschickt', async () => {
    const fake = fakeApi(() => ({ status: 'ok', suggestions: [] }));
    await renderPage(fake);
    await typeStreet('Freiweg (erfunden)');
    streetBox().focus();

    press('Enter');
    await advance();

    expect(streetBox().value).toBe('Freiweg (erfunden)');
    expect(heldDraft?.address.street).toBe('Freiweg (erfunden)');
    expect(heldDraft?.address.place).toBeNull();
    expect(document.activeElement).toBe(houseField());
    expect(heldDraft?.submission.kind).toBe('editing');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Enter bei offener Liste ohne markierte Zeile: übernimmt nichts, schließt die Liste, springt zur Hausnummer', async () => {
    await renderPage(fakeApi());
    await typeStreet('Lin');
    streetBox().focus();
    expect(streetBox().getAttribute('aria-expanded')).toBe('true');

    press('Enter');
    await advance();

    expect(streetBox().value).toBe('Lin');
    expect(chosenPlace()).toBe('Bitte wählen');
    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(houseField());
  });

  it('Enter nach Escape: die Liste ist zu, der Text bleibt, Fokus auf der Hausnummer', async () => {
    await renderPage(fakeApi());
    await typeStreet('Lin');
    streetBox().focus();
    press('ArrowDown');
    press('Escape');

    press('Enter');
    await advance();

    expect(streetBox().value).toBe('Lin');
    expect(chosenPlace()).toBe('Bitte wählen');
    expect(document.activeElement).toBe(houseField());
  });

  it('Enter vor der Antwort der Suche: eine später eintreffende Antwort öffnet die Liste nicht wieder', async () => {
    await renderPage(fakeApi());
    fireEvent.change(streetBox(), { target: { value: 'Lin' } });
    streetBox().focus();

    press('Enter');
    await advance(STREET_DELAY_MS * 3);

    expect(document.activeElement).toBe(houseField());
    expect(streetBox().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('listbox', { name: 'Straßenvorschläge' })).toBeNull();
  });

  it('Enter im leeren Feld: nichts passiert, der Fokus bleibt in der Straße', async () => {
    await renderPage(fakeApi());
    streetBox().focus();

    press('Enter');
    await advance();

    expect(document.activeElement).toBe(streetBox());
    expect(streetBox().value).toBe('');
    expect(heldDraft?.submission.kind).toBe('editing');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Enter bei einer Straße nur aus Leerzeichen: gilt als leer, kein Sprung', async () => {
    await renderPage(fakeApi(() => ({ status: 'ok', suggestions: [] })));
    await typeStreet('   ');
    streetBox().focus();

    press('Enter');
    await advance();

    expect(document.activeElement).toBe(streetBox());
  });

  it('Enter während einer Kompositionshilfe gehört der Hilfe: kein Sprung', async () => {
    await renderPage(fakeApi(() => ({ status: 'ok', suggestions: [] })));
    await typeStreet('Freiweg (erfunden)');
    streetBox().focus();

    fireEvent.keyDown(streetBox(), { key: 'Enter', isComposing: true });
    await advance();

    expect(document.activeElement).toBe(streetBox());
  });
});

describe('Straßenvorschläge: Tipp-Schutz vor dem Sprung zur Hausnummer', () => {
  it('auf Zeile A angesetzt, auf Zeile B geklickt: übernimmt nichts, der Fokus bleibt in der Straße', async () => {
    await renderPage(fakeApi());
    await typeStreet('Lin');
    streetBox().focus();

    fireEvent.pointerDown(suggestionNamed('Linienweg (erfunden)'));
    fireEvent.pointerUp(suggestionNamed('Linienweg (erfunden)'));
    fireEvent.click(suggestionNamed('Lindenallee (erfunden)'), { detail: 1 });
    await advance();

    expect(streetBox().value).toBe('Lin');
    expect(document.activeElement).toBe(streetBox());
  });

  it('ein Zeiger-Klick ohne Ansetzen im Kasten: übernimmt nichts, der Fokus bleibt in der Straße', async () => {
    await renderPage(fakeApi());
    await typeStreet('Lin');
    streetBox().focus();

    fireEvent.pointerDown(document.body);
    fireEvent.pointerUp(document.body);
    fireEvent.click(suggestionNamed('Linienweg (erfunden)'), { detail: 1 });
    await advance();

    expect(streetBox().value).toBe('Lin');
    expect(document.activeElement).toBe(streetBox());
  });

  it('ein abgebrochener Wisch in der Liste: übernimmt nichts, der Fokus bleibt in der Straße', async () => {
    await renderPage(fakeApi());
    await typeStreet('Lin');
    streetBox().focus();
    const row = suggestionNamed('Linienweg (erfunden)');

    fireEvent.pointerDown(row, { pointerType: 'touch' });
    fireEvent.pointerCancel(row, { pointerType: 'touch' });
    await advance();

    expect(streetBox().value).toBe('Lin');
    expect(document.activeElement).toBe(streetBox());
  });
});
