import { useCallback, useState, type ReactNode } from 'react';
import { Toast } from '../orders/Toast';
import { BlockedNoticeContext, showToast } from './blocked-notice';
import type { Said } from './offers-page-hooks';

// Für Seiten ohne eigene Meldung unten: zeigt den Grund eines gesperrten Knopfs sichtbar, für Vorleser ausgeblendet
// (angesagt wird er über die Live-Region der Seite).
export function BlockedNoticeArea({ children }: { readonly children: ReactNode }) {
  const [toast, setToast] = useState<Said | null>(null);
  const show = useCallback((text: string) => showToast(setToast, text), []);
  return (
    <BlockedNoticeContext.Provider value={show}>
      {children}
      {toast === null ? null : (
        <div aria-hidden="true">
          <Toast key={toast.id} text={toast.text} onDone={() => setToast(null)} />
        </div>
      )}
    </BlockedNoticeContext.Provider>
  );
}
