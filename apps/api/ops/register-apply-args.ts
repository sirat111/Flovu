import { parseArgs } from 'node:util';
import { checkDatabaseHost } from './local-database.js';

// Argumente von `pnpm register:apply` (ADR 0066 Abschnitt 7, Muster ADR 0026). Rein und ohne Datenbank. Unbekannte
// Schalter, doppelte Angaben und Reste werden abgelehnt statt ignoriert.

export type ParsedRegisterApplyArgs =
  | { readonly ok: true; readonly file: string }
  | { readonly ok: false; readonly error: 'usage' | 'remote_host' | 'invalid_ops_context' };

export const REGISTER_APPLY_USAGE = [
  'Aufruf: pnpm register:apply --file <Liste|->',
  '  --file <Datei>  geöffnete Liste des Löschregisters (eine Zeile JSON je Eintrag); - liest von stdin',
].join('\n');

function readSwitches(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: { file: { type: 'string' } },
      strict: true,
      allowPositionals: false,
      tokens: true,
    });
  } catch (error) {
    // parseArgs nennt das falsche Argument im Text; nach aussen geht nur „Aufruf falsch".
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

export function parseRegisterApplyArgs(
  argv: readonly string[],
  env: { readonly PGHOST?: string | undefined; readonly FLOVU_OPS_CONTEXT?: string | undefined },
): ParsedRegisterApplyArgs {
  const read = readSwitches(argv);
  if (read === undefined) return { ok: false, error: 'usage' };
  const seen = read.tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  if (new Set(seen).size !== seen.length) return { ok: false, error: 'usage' };
  const { file } = read.values;
  if (file === undefined || file === '') return { ok: false, error: 'usage' };
  const host = checkDatabaseHost(env);
  if (!host.ok) return { ok: false, error: host.error };
  return { ok: true, file };
}
