import { fireEvent, within } from '@testing-library/react';

// Testaufbau: Die Extras im Positionsblatt sind eine aufklappbare Liste. Zu steht ein Knopf, der nennt, was gewählt
// ist; aufgeklappt steht an seiner Stelle das Suchfeld mit einem Pfeil-Knopf zum Zuklappen, darunter Kästchen und
// Hinweise. Auf- und Zuklappen selbst prüft `NewOrderPage.extras-search.test.tsx`.

// Der Knopf der zugeklappten Liste: die Überschrift „Extras“ im Namen, dahinter seine Zusammenfassung.
const TOGGLE_NAME = /^Extras (\+ Extra hinzufügen|\d+ gewählt: .+)$/;

export function extrasToggle(container: HTMLElement): HTMLElement {
  return within(container).getByRole('button', { name: TOGGLE_NAME });
}

// Der Pfeil-Knopf der aufgeklappten Liste.
export function extrasCollapse(container: HTMLElement): HTMLElement {
  return within(container).getByRole('button', { name: 'Extras zuklappen' });
}

// Klappt die Liste auf; sie muss dafür zu sein, sonst stimmt der Testaufbau nicht.
export function expandExtras(container: HTMLElement): void {
  const toggle = extrasToggle(container);
  if (toggle.getAttribute('aria-expanded') !== 'false') {
    throw new Error('test setup: Extras sind nicht zugeklappt');
  }
  fireEvent.click(toggle);
}

// Für Tests, die Kästchen bedienen und nicht das Aufklappen: klappt auf, wenn es den Abschnitt gibt und er zu
// ist (etwa nach einem Stückwechsel). Ohne Abschnitt oder schon offen bleibt alles, wie es ist.
export function showExtras(container: HTMLElement): void {
  const toggle = within(container).queryByRole('button', { name: TOGGLE_NAME });
  if (toggle !== null) fireEvent.click(toggle);
}
