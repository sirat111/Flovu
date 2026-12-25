import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import { reportClientError } from '../error-report/client-error-report';
import { createLateModule, type LateModule, type LateState } from './late-module';
import type * as OrderPagesModule from './order-pages';

// Die Seiten zum Aufnehmen und Ändern. `main.tsx` stößt das Laden gleich nach dem Start an; bis jemand tippt, sind sie
// in aller Regel da und öffnen ohne Wartezeit, auch ohne Netz.

export type OrderPages = typeof OrderPagesModule;

export const orderPages: LateModule<OrderPages> = createLateModule(
  () => import('./order-pages'),
  (error) => {
    // Nur der Fehlertyp, nie die Meldung (Regel 8).
    console.error('order-pages-load-error', error instanceof Error ? error.name : 'unknown');
    reportClientError('client.unexpected', { error, route: 'app' });
  },
);

export const OrderPagesContext = createContext(orderPages);

export function useOrderPages(): {
  readonly state: LateState<OrderPages>;
  // Lädt, was noch fehlt; das Ergebnis steht im Zustand.
  readonly load: () => void;
} {
  const late = useContext(OrderPagesContext);
  const state = useSyncExternalStore(late.subscribe, late.getState);
  const load = useCallback(() => void late.load(), [late]);
  return { state, load };
}
