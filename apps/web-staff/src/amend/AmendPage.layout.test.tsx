import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { historySettled } from '../../test/history-settle';
import { NUMBER, opened, renderPage } from './amend-page.test-support';

// Feste Höhe im Querformat (styles.css, Prototyp annahme-bestellung): Beim Ändern scrollen wie beim Anlegen nur
// Artikelliste und Positionen in sich; Summe und „Änderung speichern“ bleiben im Bild. Die Regeln hängen an der Klasse
// `app-shell--fixed-height`; jsdom rechnet kein Layout, geprüft wird darum, dass die Ansicht sie trägt.

afterEach(async () => {
  cleanup();
  await historySettled();
  window.history.replaceState(null, '', '/');
});

describe('Bestellung ändern: feste Höhe', () => {
  it('trägt die Klasse für feste Höhe wie „Neue Bestellung“', async () => {
    renderPage();
    await opened();

    const view = screen.getByRole('region', { name: `Bestellung ${NUMBER} ändern` });
    expect(view.classList.contains('app-shell--fixed-height')).toBe(true);
  });
});
