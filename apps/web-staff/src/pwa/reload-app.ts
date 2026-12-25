import { pathForView, viewFromPath } from '../view-url';

// Neu laden, von „Neue Bestellung“ aus zur Übersicht: Die im Tipp gewählte Bestellart überlebt es nicht, und statt
// „Abholung“ stünde still „Lieferung“ da. Das trifft nur die Seite, die nicht geladen hat; die geladene hält ein
// selbsttätiges Neuladen auf.
export function reloadApp(): void {
  if (viewFromPath(window.location.pathname) === 'new') {
    window.history.replaceState(null, '', pathForView('orders'));
  }
  window.location.reload();
}
