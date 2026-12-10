import { useEffect } from 'react';

// Die einzige Stelle, die den Titel des Dokuments setzt. `null` heißt: Eine andere Ansicht bestimmt ihn gerade.
export function useDocumentTitle(title: string | null): void {
  useEffect(() => {
    if (title !== null) document.title = title;
  }, [title]);
}
