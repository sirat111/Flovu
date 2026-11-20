import { parseArgs } from 'node:util';
import { MAX_IMPORT_CSV_BYTES } from '@fluvo/schemas';
import { CUSTOMER_STREAM_VERSION } from './customer-folder-stream.js';
import { CUSTOMER_FILES, type CustomerFolder } from './read-customer-folder.js';

// Ablauf von `pnpm onboard:pack --dir <Kunden-Ordner>`, ohne Prozess-Seiteneffekte: Der Ordner wird wie bei
// `pnpm onboard --dir` gelesen und als genau eine Zeile auf stdout geschrieben, die `onboard.ts --stdin` im
// Betreiber-Container (dort über node gestartet, ohne pnpm) wieder zum selben Ordner macht. Keine Datenbank, keine Umgebungsdatei.
//
// Eine fehlende Datei fehlt auch in der Zeile, selbst eine Pflicht-Datei: Das meldet dann `onboard` genau wie bei
// einem Ordner. Eine zu große oder unlesbare Datei hält dagegen hier an, weil die Zeile sonst einen anderen Ordner
// zeigte als den auf der Platte. Meldungen nennen nie den Pfad (er kann den Namen des Kunden tragen) und nie Inhalt.

export interface OnboardPackPorts {
  readFolder(dir: string): Promise<CustomerFolder>;
  // Ist stdout ein Terminal? Dann landete die Zeile mit den Kundendaten im Verlauf des Terminals statt in der Pipe.
  stdoutIsInteractive(): boolean;
}

export interface OnboardPackIo {
  // Ein Aufruf ist eine Zeile; der Zeilenumbruch kommt vom Prozess-Rand.
  out(text: string): void;
  err(text: string): void;
}

export const ONBOARD_PACK_USAGE = [
  'Aufruf: pnpm --silent onboard:pack --dir <Kunden-Ordner>',
  '  schreibt den Ordner als eine Zeile auf stdout, per Pipe an onboard.ts --stdin im Betreiber-Container',
  '  (dort gibt es kein pnpm; Aufruf siehe docs/entwicklung.md)',
  '  Mit --silent zeigt pnpm den Ordnerpfad nicht an.',
].join('\n');

function readSwitches(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: { dir: { type: 'string' } },
      strict: true,
      allowPositionals: false,
      tokens: true,
    });
  } catch (error) {
    // parseArgs nennt das falsche Argument im Text; nach außen geht nur „Aufruf falsch".
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

// `undefined`: Aufruf falsch. Erlaubt ist genau `--dir` mit einem Wert, einmal.
function readDir(argv: readonly string[]): string | undefined {
  const read = readSwitches(argv);
  if (read === undefined) return undefined;
  const seen = read.tokens.filter((token) => token.kind === 'option');
  const dir = read.values.dir;
  return seen.length === 1 && dir !== undefined && dir !== '' ? dir : undefined;
}

export async function runOnboardPack(
  argv: readonly string[],
  ports: OnboardPackPorts,
  io: OnboardPackIo,
): Promise<number> {
  const dir = readDir(argv);
  if (dir === undefined) {
    io.err(ONBOARD_PACK_USAGE);
    return 2;
  }

  if (ports.stdoutIsInteractive()) {
    io.err(
      'Abbruch: stdout ist ein Terminal. Die Zeile trägt die Kundendaten und gehört nur in eine Pipe: pnpm --silent onboard:pack --dir <Kunden-Ordner> | … an onboard.ts --stdin im Betreiber-Container (Aufruf siehe docs/entwicklung.md). Keine Zeile geschrieben.',
    );
    return 2;
  }

  const folder = await ports.readFolder(dir);
  if (folder.kind === 'dir_missing') {
    io.err(
      'Abbruch: Der Kunden-Ordner aus --dir wurde nicht gefunden oder ist kein gewöhnlicher Ordner. Keine Zeile geschrieben.',
    );
    return 1;
  }

  const files: Record<string, string> = {};
  let blocked = false;
  for (const name of CUSTOMER_FILES) {
    const file = folder.files[name];
    if (file.kind === 'too_large') {
      io.err(
        `Abbruch: ${name} ist größer als ${MAX_IMPORT_CSV_BYTES / 1024 / 1024} MB. Keine Zeile geschrieben.`,
      );
      blocked = true;
    } else if (file.kind === 'unreadable') {
      io.err(
        `Abbruch: ${name} lässt sich nicht lesen (kein Zugriff, eine symbolische Verknüpfung, oder es ist keine Datei). Keine Zeile geschrieben.`,
      );
      blocked = true;
    } else if (file.kind === 'ok') {
      files[name] = Buffer.from(file.bytes).toString('base64');
    }
  }
  if (blocked) return 1;

  // Namen und Base64 sind reines ASCII; so übersteht die Zeile jede Umkodierung einer Pipe.
  io.out(JSON.stringify({ v: CUSTOMER_STREAM_VERSION, files }));
  return 0;
}
