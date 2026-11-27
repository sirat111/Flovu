import { useState } from 'react';
import type { PrintCopyLabel } from '@fluvo/schemas';

// Behaltene Idempotenz-Schlüssel des Nachdrucks, je Bestellung und Exemplar. Sie liegen über dem Detailblatt, damit
// ein Tipp nach unklarem Ausgang auch nach Schließen und erneutem Öffnen derselben Bestellung denselben Schlüssel
// schickt — so legt der Server keinen zweiten Bon an. Nur im Arbeitsspeicher (nie `localStorage` oder IndexedDB);
// mit der Seite verschwinden sie.

export interface ReprintKeys {
  // Der behaltene Schlüssel dieses Exemplars; `null`: keiner.
  kept(orderId: string, copy: PrintCopyLabel): string | null;
  keep(orderId: string, copy: PrintCopyLabel, key: string): void;
  // Verbraucht `key`, wenn er noch der behaltene ist; ein inzwischen anderer bleibt stehen.
  release(orderId: string, copy: PrintCopyLabel, key: string): void;
}

export function createReprintKeys(): ReprintKeys {
  const held = new Map<string, string>();
  const slot = (orderId: string, copy: PrintCopyLabel) => `${orderId}/${copy}`;
  return {
    kept: (orderId, copy) => held.get(slot(orderId, copy)) ?? null,
    keep: (orderId, copy, key) => {
      held.set(slot(orderId, copy), key);
    },
    release: (orderId, copy, key) => {
      if (held.get(slot(orderId, copy)) === key) held.delete(slot(orderId, copy));
    },
  };
}

// Ein Speicher für die Lebenszeit der aufrufenden Komponente.
export function useReprintKeys(): ReprintKeys {
  const [keys] = useState(createReprintKeys);
  return keys;
}
