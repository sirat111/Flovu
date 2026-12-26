import { useLayoutEffect } from 'react';

// Wo die Meldung zum nahen Ende des Zugriffs steht (`access-end.tsx`, `.access-end` in styles.css): oben am Rand. Klebt
// dort die Jetzt-Leiste der Übersicht, rückt sie darunter, sonst läge sie über deren Knöpfen. Solange sie steht, hält die
// Seite ihre Höhe beim Rollen zu einem Fokusziel frei (`--access-end-height`, WCAG 2.4.11).

const BELOW_BAR = 'access-end--below';

function covers(notice: Element, target: Element): boolean {
  const a = notice.getBoundingClientRect();
  const b = target.getBoundingClientRect();
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

export function useAccessEndPlace(region: HTMLElement | null, shown: boolean): void {
  useLayoutEffect(() => {
    const notice = shown ? region?.querySelector('.toast') : null;
    if (region === null || notice === null || notice === undefined) return undefined;
    const root = document.documentElement;
    // Mitte der Meldung am oberen Rand. Reicht die Leiste beim Rollen bis dorthin, wechselt die Meldung darunter; auf dem
    // Weg liegt die Leiste über ihr, nie umgekehrt.
    let middle = 0;
    const place = () => {
      const bar = document.querySelector('.overview .now');
      region.classList.toggle(BELOW_BAR, bar !== null && bar.getBoundingClientRect().top < middle);
    };
    const measure = () => {
      region.classList.remove(BELOW_BAR);
      const { top, height } = notice.getBoundingClientRect();
      middle = top + height / 2;
      root.style.setProperty('--access-end-height', `${height}px`);
      place();
    };
    measure();
    // Der Browser rollt nur beim Wechsel des Fokus: Erscheint sie über dem Feld, in dem jemand tippt, oder über dem Ziel
    // der Tastatur, rollt es hier frei. Ein nur angetippter Knopf nicht: Dem Finger spränge die Seite weg.
    const focused = document.activeElement;
    // `scrollIntoView` fehlt in manchen Umgebungen (jsdom).
    if (
      focused?.matches(':focus-visible') === true &&
      covers(notice, focused) &&
      typeof focused.scrollIntoView === 'function'
    )
      focused.scrollIntoView({ block: 'nearest' });
    window.addEventListener('scroll', place, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', place);
      window.removeEventListener('resize', measure);
      region.classList.remove(BELOW_BAR);
      root.style.removeProperty('--access-end-height');
    };
  }, [region, shown]);
}
