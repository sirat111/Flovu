// Geräte-Code (Klartext des Geräte-Tokens) der Annahme-PWA im Browser (ADR 0037 D1): er lebt in
// localStorage, überlebt so den PWA-/Browser-Neustart und wird NIE geloggt, nie in eine Fehlermeldung
// oder URL gegeben. Der Code allein öffnet keine Sitzung (Person + PIN + Sperre + Drossel davor). Bei
// einem „Gerät unbekannt/widerrufen"-Signal (401 auf die Personenliste) wird er entfernt.

export const DEVICE_TOKEN_STORAGE_KEY = 'fluvo.device-code';

// localStorage kann im privaten Modus werfen; Lesen scheitert dann still (kein Absturz, kein Leak).
export function readDeviceCode(): string | null {
  try {
    const value = localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY);
    return value !== null && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

// Ein Geräte-Code hat keine Leerzeichen. Beim Kopieren kommen welche mit, oder eine Nachricht bricht ihn um.
export function cleanDeviceCode(input: string): string {
  return input.replace(/\s+/g, '');
}

// Gibt zurück, OB gespeichert werden konnte. Scheitert das Schreiben (z. B. privater Modus), meldet der
// Aufrufer das sichtbar, statt zwischen Einrichten und Anmelden zu pendeln (ADR 0037, Review L-Speicher).
export function writeDeviceCode(code: string): boolean {
  try {
    localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, code);
    return true;
  } catch {
    return false;
  }
}

// Vor dem Einlösen einer Einladung: der Link gilt nur einmal, und ein Geräte-Code, der sich nicht speichern
// lässt, wäre damit verloren.
export function canStoreDeviceCode(): boolean {
  const probeKey = `${DEVICE_TOKEN_STORAGE_KEY}.probe`;
  try {
    localStorage.setItem(probeKey, '1');
    localStorage.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}

export function clearDeviceCode(): void {
  try {
    localStorage.removeItem(DEVICE_TOKEN_STORAGE_KEY);
  } catch {
    /* privater Modus */
  }
}

// Der Server kennt den Code nicht mehr: Er kommt vom Tablet, aber nur er. Ein anderer Tab kann inzwischen einen neuen
// gespeichert haben; der bleibt. Gibt zurück, ob das Tablet damit ohne Code ist.
export function dropRejectedDeviceCode(rejected: string): boolean {
  const stored = readDeviceCode();
  if (stored !== null && stored !== rejected) return false;
  clearDeviceCode();
  return true;
}

// Einrichtungslink: der Code steht NUR im Fragment (`#token=…`, nie im Pfad/Query — der ginge in
// Server-Logs/Referrer, Regel 8/ADR 0037 D2). Das Fragment wird IMMER sofort aus der Adresse entfernt,
// auch wenn es kaputt ist; ein ungültiges `#token=%` (decodeURIComponent wirft) gilt als „kein Code".
export function takeDeviceCodeFromFragment(): string | null {
  const match = /^#token=(.+)$/.exec(window.location.hash);
  if (match?.[1] === undefined) return null;
  const encoded = match[1];
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  let code: string;
  try {
    code = decodeURIComponent(encoded);
  } catch {
    return null;
  }
  return code.length > 0 ? code : null;
}
