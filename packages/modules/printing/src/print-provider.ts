import type { ReceiptLine } from './receipt-layout.js';
import { encodeStarPrnt } from './starprnt.js';

// Der Drucker steht hinter einem Adapter (Regel 10, ADR 0058): Die Route kennt nur Medientyp, Kodierung der
// Bon-Zeilen und das Lesen der Bestaetigung. Ein anderer Druckerhersteller ist ein weiterer `PrintProvider`.

// `retry`: ein Geraetezustand (Papier leer, Deckel offen) — der Auftrag wird wieder angeboten.
export type PrintConfirmation = 'printed' | 'retry' | 'failed';

export interface PrintProvider {
  readonly mediaType: string;
  encode(lines: readonly ReceiptLine[]): Uint8Array;
  readConfirmation(code: string | undefined): PrintConfirmation;
}

const STAR_STATUS_NUMBER = /^\d+/;

// Star meldet den Ausgang als Statuscode mit Text (`200 OK`, `410 Out of paper`). Entschieden wird nur an der Zahl am
// Anfang, ohne zu dekodieren: Die Query ist schon dekodiert, ein zweites Dekodieren machte aus `200 OK 100%` einen
// Fehler. Ohne fuehrende Zahl gilt der Druck als fehlgeschlagen — nie als gedruckt.
function readStarConfirmation(code: string | undefined): PrintConfirmation {
  if (code === undefined) return 'failed';
  const number = STAR_STATUS_NUMBER.exec(code)?.[0];
  if (number === undefined) return 'failed';
  const status = Number(number);
  if (status >= 200 && status < 300) return 'printed';
  if (status >= 400 && status < 500) return 'retry';
  return 'failed';
}

// Star CloudPRNT mit StarPRNT-Befehlen (am Geraet belegt, tools/risikotests/ap-002).
export const starCloudPrnt: PrintProvider = {
  mediaType: 'application/vnd.star.starprnt',
  encode: encodeStarPrnt,
  readConfirmation: readStarConfirmation,
};
