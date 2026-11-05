// Welche Ansicht der angemeldeten Hülle die Adresse meint (ADR 0034: kein Router, nur der Pfad). `/heute`
// ist die Seite „Heute“, `/neu` die Seite „Neue Bestellung“ (je auch mit Schrägstrich am Ende); alles
// andere fällt auf die Übersicht zurück, damit eine alte oder vertippte Adresse nie in eine leere Seite
// führt. Der Pfad trägt nie Personendaten (Regel 8), auch nicht Bestellart oder Entwurf.

export type ShellView = 'orders' | 'today' | 'new';

const PATH: Readonly<Record<ShellView, string>> = {
  orders: '/',
  today: '/heute',
  new: '/neu',
};

function withoutTrailingSlash(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

// Ein Schrägstrich am Ende (`/heute/`) meint dieselbe Seite.
export function viewFromPath(pathname: string): ShellView {
  const path = withoutTrailingSlash(pathname);
  if (path === PATH.today) return 'today';
  if (path === PATH.new) return 'new';
  return 'orders';
}

export function pathForView(view: ShellView): string {
  return PATH[view];
}

// Adresse des Inhaberbereichs, damit ein Neuladen dort bleibt. Sie gibt keine Rechte: Die App öffnet den
// Bereich nur mit einer Inhaber-Sitzung vom Server (ADR 0050 Punkt 5).
export const OWNER_PATH = '/inhaber';

export function isOwnerPath(pathname: string): boolean {
  return withoutTrailingSlash(pathname) === OWNER_PATH;
}
