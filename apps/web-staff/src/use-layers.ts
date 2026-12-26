import { useCallback, useState } from 'react';

export interface Layers {
  // Die oberste Ebene (Blatt, Rückfrage, „Bestellung ändern“): die zuletzt geöffnete; `null` ohne eine.
  readonly top: string | null;
  // Eine Ebene ist offen; der Rückgabewert meldet sie wieder ab.
  readonly claim: (layer: string) => () => void;
}

export function useLayers(): Layers {
  const [layers, setLayers] = useState<readonly string[]>([]);
  const claim = useCallback((layer: string) => {
    setLayers((open) => [...open, layer]);
    return () => setLayers((open) => open.filter((other) => other !== layer));
  }, []);
  return { top: layers[layers.length - 1] ?? null, claim };
}
