import { CloudPrntPollBodySchema, type PrinterCondition } from '@fluvo/schemas';
import type { ReceiptLine } from './receipt-layout.js';
import { encodeStarPrnt } from './starprnt.js';

// Der Drucker steht hinter einem Adapter (Regel 10, ADR 0058): Die Route kennt nur Medientyp, Kodierung der
// Bon-Zeilen und das Lesen der Bestaetigung. Ein anderer Druckerhersteller ist ein weiterer `PrintProvider`.

// `retry`: ein Geraetezustand (Papier leer, Deckel offen) — der Auftrag wird wieder angeboten.
export type PrintConfirmation = 'printed' | 'retry' | 'failed';

// Was die Abfrage ueber den Zustand des Druckers sagt: einen Zustand; nichts (`absent`, der Drucker hat keinen gemeldet);
// oder etwas, das sich nicht lesen laesst (`unreadable`).
export type PollStatus =
  | { readonly kind: 'condition'; readonly condition: PrinterCondition }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unreadable' };

export interface PrintProvider {
  readonly mediaType: string;
  encode(lines: readonly ReceiptLine[]): Uint8Array;
  readConfirmation(code: string | undefined): PrintConfirmation;
  // Zustand des Druckers aus dem Body seiner Abfrage (`undefined`: ohne Body). Wirft nie.
  readPollStatus(body: unknown): PollStatus;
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

// Star meldet bei der Abfrage `statusCode` mit Zahl am Anfang, mal URL-kodiert (`410%20Out%20of%20paper`), mal nicht.
// Wie bei der Bestaetigung wird nur an der Zahl entschieden und nichts dekodiert: Die Zahl steht in beiden Formen
// vorn, und ein kaputtes Prozentzeichen kann so nie werfen. 2xx ist ohne Fehler (auch „Papier fast leer“), 410 und
// 420 sind die Zustaende, die ein Mensch am Geraet behebt, jede andere 4xx/5xx ein Fehler des Geraets. Ohne Body oder
// ohne `statusCode` (beim Geraet optional) ist nichts gemeldet; alles andere ist unlesbar. Die Abfrage darf den Drucker
// nie in eine Fehlerschleife schicken.
const ABSENT: PollStatus = { kind: 'absent' };
const UNREADABLE: PollStatus = { kind: 'unreadable' };

function conditionOfStarStatus(status: number): PrinterCondition | null {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 410) return 'paper_out';
  if (status === 420) return 'cover_open';
  if (status >= 400 && status < 600) return 'fault';
  return null;
}

function readStarPollStatus(body: unknown): PollStatus {
  if (body === undefined) return ABSENT;
  const parsed = CloudPrntPollBodySchema.safeParse(body);
  if (!parsed.success) return UNREADABLE;
  const code = parsed.data.statusCode;
  if (code === undefined) return ABSENT;
  const number = STAR_STATUS_NUMBER.exec(code)?.[0];
  const condition = number === undefined ? null : conditionOfStarStatus(Number(number));
  return condition === null ? UNREADABLE : { kind: 'condition', condition };
}

// Star CloudPRNT mit StarPRNT-Befehlen (am Geraet belegt, tools/risikotests/ap-002).
export const starCloudPrnt: PrintProvider = {
  mediaType: 'application/vnd.star.starprnt',
  encode: encodeStarPrnt,
  readConfirmation: readStarConfirmation,
  readPollStatus: readStarPollStatus,
};
