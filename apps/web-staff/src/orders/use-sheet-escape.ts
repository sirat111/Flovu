import { useEffect, useRef } from 'react';

// Escape schließt das Detailblatt, egal welches Element darin den Fokus hat. Liegt eine Ebene darüber (`onTop`
// falsch), schließt Escape nur diese, nicht auch das Blatt. Immer der aktuelle Rückruf, ohne den Hörer neu anzumelden.
export function useSheetEscape(onClose: () => void, onTop: boolean): void {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  const onTopRef = useRef(onTop);
  useEffect(() => {
    onTopRef.current = onTop;
  }, [onTop]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && onTopRef.current) onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}
