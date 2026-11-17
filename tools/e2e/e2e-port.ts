export const DEFAULT_E2E_PORT = 4178;

const PORT_VARIABLE = 'FLOVU_E2E_PORT';

// Eigene Variable statt FLOVU_PORT: die gilt für den Vorführ-Server aus `.env` und würde den
// Ende-zu-Ende-Lauf sonst auf denselben Port legen.
export function e2ePortFrom(env: Readonly<Record<string, string | undefined>>): number {
  const raw = env[PORT_VARIABLE];
  if (raw === undefined || raw === '') return DEFAULT_E2E_PORT;
  // Nur Dezimalziffern: Number() nähme auch '0x1052', '1e3' oder ' 4179' an.
  const port = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${PORT_VARIABLE} muss eine Portnummer von 1 bis 65535 sein.`);
  }
  return port;
}
