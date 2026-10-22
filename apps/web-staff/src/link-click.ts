import type { MouseEvent } from 'react';

// Ein Link der Hülle wechselt die Ansicht ohne Neuladen — aber nur beim gewöhnlichen Klick. Mit
// Strg/Cmd/Umschalt/Alt oder einer anderen Maustaste bleibt es ein gewöhnlicher Link, damit er sich
// etwa in einem neuen Tab öffnen lässt.
export function withoutReload(
  callback: (() => void) | undefined,
): ((event: MouseEvent<HTMLAnchorElement>) => void) | undefined {
  if (callback === undefined) return undefined;
  return (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    callback();
  };
}
