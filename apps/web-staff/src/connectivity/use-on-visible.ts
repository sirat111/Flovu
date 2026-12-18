import { useEffect } from 'react';

// Ruft `run`, sobald die Seite wieder zu sehen ist.
export function useOnVisible(run: () => void): void {
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') run();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [run]);
}
