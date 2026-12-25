import { fireEvent, screen, within } from '@testing-library/react';

// Die Rückfrage, bevor ein Blatt im Inhaber-Bereich Getipptes verwirft (`useUnsavedGuard`).

export const QUESTION = 'Eingabe verwerfen?';

export function question(): HTMLElement | null {
  return screen.queryByRole('dialog', { name: QUESTION });
}

export function answer(label: 'Weiter bearbeiten' | 'Verwerfen'): void {
  const asked = question();
  if (asked === null) throw new Error('keine Rückfrage offen');
  fireEvent.click(within(asked).getByRole('button', { name: label }));
}
