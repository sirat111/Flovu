import type { ComponentType } from 'react';
import type { LoadedCustomer } from './api';
import { ContractBlock } from './contract/ContractBlock';

// Ein Block der Kundenseite unter den Stammdaten, etwa Vertrag oder Rechnungsdaten. Er bekommt nur die Kennung des
// Kunden und lädt selbst, was er zeigt.
export interface CustomerBlock {
  readonly id: string;
  // Überschrift des Blocks; sie benennt auch seinen Abschnitt für Vorleser.
  readonly title: string;
  readonly Block: ComponentType<{ readonly tenantId: string }>;
  // Ob der Server den Block für diesen Kunden anbietet; ohne Angabe immer. Ein nicht angebotener Block erscheint
  // nicht und fragt nichts an, damit keine Überschrift aufblitzt, die gleich wieder verschwindet.
  readonly offered?: (customer: LoadedCustomer) => boolean;
}

// Hier hängt sich jeder Block mit einer Zeile ein, in der Reihenfolge der Seite.
export const CUSTOMER_BLOCKS: readonly CustomerBlock[] = [
  {
    id: 'contract',
    title: 'Vertrag',
    Block: ContractBlock,
    offered: (customer) => customer.hasContract,
  },
];
