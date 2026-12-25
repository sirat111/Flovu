// Fokus auf die Überschrift einer Ansicht, die ausgetauscht wurde (Zwischenstand, Meldung, fertige Seite) — aber nur, wenn
// ihn gerade nichts hat, womit jemand arbeitet: Er steht nirgends oder auf einer Überschrift, wohin nur die App ihn setzt.
export function focusUnlessElsewhere(target: HTMLElement | null): void {
  const active = document.activeElement;
  if (active === null || active === document.body || /^H[1-6]$/.test(active.tagName)) {
    target?.focus();
  }
}
