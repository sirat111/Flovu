// Welche Ansicht der angemeldeten Hülle die Adresse meint (ADR 0034: kein Router, nur der Pfad). Nur
// `/heute` (auch mit Schrägstrich am Ende) ist die Seite „Heute“; alles andere fällt auf die Übersicht zurück, damit eine alte oder
// vertippte Adresse nie in eine leere Seite führt. Der Pfad trägt nie Personendaten (Regel 8).

export type ShellView = 'orders' | 'today';

const PATH: Readonly<Record<ShellView, string>> = {
  orders: '/',
  today: '/heute',
};

// Ein Schrägstrich am Ende (`/heute/`) meint dieselbe Seite.
export function viewFromPath(pathname: string): ShellView {
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  return path === PATH.today ? 'today' : 'orders';
}

export function pathForView(view: ShellView): string {
  return PATH[view];
}
