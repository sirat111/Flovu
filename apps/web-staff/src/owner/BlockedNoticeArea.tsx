import { useCallback, useState, type ReactNode } from 'react';
import { Toast } from '../orders/Toast';
import { BlockedNoticeContext } from './blocked-notice';
import { pushSaid, type Said } from './said';

// Für Seiten ohne eigene Meldung unten: zeigt den Grund eines gesperrten Knopfs sichtbar, für Vorleser ausgeblendet
// (angesagt wird er über die Live-Region der Seite). Hat die Seite für solche Gründe keine Live-Region (`announces`),
// sagt die Fläche ihn selbst in einer Status-Region an, die von Anfang an dasteht.
export function BlockedNoticeArea({
  announces = false,
  children,
}: {
  readonly announces?: boolean;
  readonly children: ReactNode;
}) {
  const [toast, setToast] = useState<Said | null>(null);
  const show = useCallback((text: string) => pushSaid(setToast, text), []);
  return (
    <BlockedNoticeContext.Provider value={show}>
      {children}
      {announces ? (
        <div role="status" className="visually-hidden">
          {toast === null ? null : <p key={toast.id}>{toast.text}</p>}
        </div>
      ) : null}
      {toast === null ? null : (
        <div aria-hidden="true">
          <Toast key={toast.id} text={toast.text} onDone={() => setToast(null)} />
        </div>
      )}
    </BlockedNoticeContext.Provider>
  );
}
