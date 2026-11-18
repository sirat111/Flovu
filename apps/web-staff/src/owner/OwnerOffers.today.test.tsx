import { within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  card,
  fakeApi,
  NUDELTAG_OFFER,
  PIZZATAG_OFFER,
  readOf,
  renderOffers,
  SCHNITZELTAG_OFFER,
  stateOf,
  text,
  valueOf,
} from './owner-offers.test-support';

// „Gilt heute nicht“ in der Liste (ADR 0065 Punkt 5): Ob ein Angebot heute gilt, sagt der Server je Angebot nach dem
// Geschäftstag des Restaurants; die App rechnet keinen Wochentag aus. Der Hinweis steht als Wort neben den Tagen, nur
// bei einem eingeschalteten Angebot. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

// Was ein Vorleser beim Schalter als Beschreibung hört: die Texte hinter `aria-describedby`, der Reihe nach.
function describedBy(element: HTMLElement): string {
  return (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => text(document.getElementById(id)))
    .join(' ');
}

describe('OwnerOffers: gilt heute nicht', () => {
  it('nennt es neben den Tagen, wenn der Server es für ein eingeschaltetes Angebot sagt', async () => {
    renderOffers(fakeApi(readOf([{ ...PIZZATAG_OFFER, applies_today: false }])));

    expect(valueOf(await card('Pizzatag (erfunden)'), 'Tage')).toBe('Montag · Gilt heute nicht');
  });

  it('nennt es auch im Zustand, den der Schalter vorliest', async () => {
    renderOffers(fakeApi(readOf([{ ...PIZZATAG_OFFER, applies_today: false }])));
    const scope = await card('Pizzatag (erfunden)');

    expect(stateOf(scope)).toBe('an · gilt heute nicht');
    expect(describedBy(within(scope).getByRole('button', { name: /^Ausschalten/ }))).toContain(
      'an · gilt heute nicht',
    );
  });

  it('nennt im Zustand nur „an“, wenn das Angebot heute gilt', async () => {
    renderOffers(fakeApi(readOf([PIZZATAG_OFFER])));

    expect(stateOf(await card('Pizzatag (erfunden)'))).toBe('an');
  });

  it('nennt es nicht, wenn das Angebot heute gilt', async () => {
    renderOffers(fakeApi(readOf([PIZZATAG_OFFER])));

    expect(valueOf(await card('Pizzatag (erfunden)'), 'Tage')).toBe('Montag');
  });

  it('nennt es nicht bei einem ausgeschalteten Angebot: Dort sagt schon „aus“, dass es nicht wirkt', async () => {
    renderOffers(fakeApi(readOf([{ ...SCHNITZELTAG_OFFER, applies_today: false }])));

    expect(valueOf(await card('Schnitzeltag (erfunden)'), 'Tage')).not.toContain('heute');
  });

  it('folgt dem Server, nicht der Uhr des Geräts', async () => {
    // Die Seite läuft mit einer festen Uhr; für den Server gilt das Montags-Angebot heute, das Dienstags-Angebot nicht.
    renderOffers(fakeApi(readOf([{ ...NUDELTAG_OFFER, applies_today: false }, PIZZATAG_OFFER])));

    expect(valueOf(await card('Nudeltag (erfunden)'), 'Tage')).toBe('Dienstag · Gilt heute nicht');
    expect(valueOf(await card('Pizzatag (erfunden)'), 'Tage')).toBe('Montag');
  });
});
