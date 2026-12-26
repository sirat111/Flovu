import { expect, type Locator } from '@playwright/test';

// Gemeinsamer Testaufbau der Spezifikationen mit dem Positionsblatt: Die Extras sind eine aufklappbare Liste. Zu
// steht ein Knopf, der die Wahl nennt; aufgeklappt steht an seiner Stelle das Suchfeld „Extra suchen“ mit einem
// Pfeil-Knopf zum Zuklappen, darunter Kästchen und Hinweise. Beim Öffnen des Blatts und nach einem Stückwechsel
// ist sie zu.

// Der Knopf der zugeklappten Liste: die Überschrift „Extras“ im Namen, dahinter „+ Extra hinzufügen“ oder
// „2 gewählt: …“.
export function extrasToggle(sheet: Locator): Locator {
  return sheet.getByRole('button', { name: /^Extras (\+ Extra hinzufügen|\d+ gewählt: .+)$/ });
}

// Der Pfeil-Knopf der aufgeklappten Liste.
export function extrasCollapse(sheet: Locator): Locator {
  return sheet.getByRole('button', { name: 'Extras zuklappen' });
}

export function extrasSearch(sheet: Locator): Locator {
  return sheet.getByRole('searchbox', { name: 'Extra suchen' });
}

// Klappt die Liste auf; sie muss dafür zu sein. Danach steht der Fokus im Suchfeld. Mit der Taste: Ein Tipp gleich nach
// dem, der das Blatt an derselben Stelle öffnete, gälte als Doppeltipp und zählte nicht (Tipp-Schutz).
export async function expandExtras(sheet: Locator): Promise<void> {
  const toggle = extrasToggle(sheet);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.press('Enter');
  await expect(extrasCollapse(sheet)).toHaveAttribute('aria-expanded', 'true');
  await expect(extrasSearch(sheet)).toBeFocused();
}

// Klappt die Liste zu; danach steht der Fokus auf dem Knopf mit der Wahl.
export async function collapseExtras(sheet: Locator): Promise<void> {
  await extrasCollapse(sheet).click();
  await expect(extrasToggle(sheet)).toHaveAttribute('aria-expanded', 'false');
  await expect(extrasToggle(sheet)).toBeFocused();
}
