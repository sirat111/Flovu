import type { ComponentType } from 'react';

// Ein Block der Kundenseite unter den Stammdaten, etwa Vertrag oder Rechnungsdaten. Er bekommt nur die Kennung des
// Kunden und lädt selbst, was er zeigt.
export interface CustomerBlock {
  readonly id: string;
  // Überschrift des Blocks; sie benennt auch seinen Abschnitt für Vorleser.
  readonly title: string;
  readonly Block: ComponentType<{ readonly tenantId: string }>;
}

// Hier hängt sich jeder Block mit einer Zeile ein, in der Reihenfolge der Seite.
export const CUSTOMER_BLOCKS: readonly CustomerBlock[] = [];
