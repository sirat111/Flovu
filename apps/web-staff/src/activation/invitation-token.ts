// Einladungs-Link der Aktivierungsseite (ADR 0050 Punkt 6): der Token steht nur im Fragment (`#t=…`), nie in
// Pfad oder Query, die in Server-Logs und Referrer gingen. `#t=` ist bewusst getrennt von `#token=`, dem
// Geräte-Code-Link eines schon eingerichteten Tablets. Jedes Fragment dieser Seite verlässt die Adresse sofort,
// auch ein kaputtes: was dort steht, könnte das Geheimnis sein.

const ACTIVATION_PATH = '/einladung';

export function isActivationPath(pathname: string): boolean {
  return pathname === ACTIVATION_PATH || pathname === `${ACTIVATION_PATH}/`;
}

export function takeInvitationTokenFromFragment(): string | null {
  const fragment = window.location.hash;
  if (fragment === '') return null;
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  const encoded = /^#t=(.+)$/.exec(fragment)?.[1];
  if (encoded === undefined) return null;
  try {
    return decodeURIComponent(encoded);
  } catch {
    // Ungültig kodiert: wie kein Token. Der Wert selbst erscheint nirgends.
    return null;
  }
}
