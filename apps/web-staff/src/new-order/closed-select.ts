import type { KeyboardEvent } from 'react';

// Tasten, mit denen eine geschlossene Auswahlliste ihren Wert wechselt, ohne dass gewählt ist: Pfeile,
// Pos1/Ende, Bild auf/ab und Buchstaben (Sprung zum Anfangsbuchstaben). Leertaste und Alt+Pfeil öffnen
// die Liste; dort gilt die Wahl im Popup.
const MOVE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);

export function movesClosedSelect(event: KeyboardEvent<HTMLSelectElement>): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey) return false;
  return MOVE_KEYS.has(event.key) || (event.key.length === 1 && event.key !== ' ');
}
