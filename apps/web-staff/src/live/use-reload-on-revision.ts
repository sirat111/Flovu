import { useEffect, useRef } from 'react';

// Lädt nach, sobald der Server eine andere Kennung nennt. Auch die erste zählt, wenn beim Einhängen noch keine bekannt
// war: Liste und Stand werden gleichzeitig gefragt; kam die Änderung dazwischen, steht sie in der Kennung, aber nicht in
// der Liste. War die Kennung schon bekannt, ist die Liste jünger als sie.
export function useReloadOnRevision(revision: string | null, reload: () => void): void {
  const loadedRef = useRef(revision);
  useEffect(() => {
    if (revision === null || revision === loadedRef.current) return;
    loadedRef.current = revision;
    reload();
  }, [revision, reload]);
}
