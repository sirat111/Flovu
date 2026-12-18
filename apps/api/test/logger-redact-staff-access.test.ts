import { describe, expect, it } from 'vitest';
import {
  PROBE_EVENT,
  appLogLines,
  atLevel,
  parseLine,
  probeLine,
  valueAt,
} from './helpers/log-capture.js';

// Regel 8 fuer den Zugriff des Betreibers (ADR 0075): Das Einmal-Ticket oeffnet den Betrieb eines Restaurants und
// steht deshalb nie im Log. Gelangt ein Objekt mit einem Feld `ticket` (oder `tickets`) in einen Logaufruf, schwaerzt
// der Logger es nach dem Namen, in jeder Tiefe. Kennungen und Zaehler mit „ticket“ im Namen bleiben lesbar.

const REDACTED = '[redacted]';

// 43 Zeichen in der Form eines Tickets, erkennbar erfunden.
const TICKET = `erfundenesTicket_${'7'.repeat(26)}`;

async function logObject(payload: Record<string, unknown>): Promise<string> {
  const lines = await appLogLines((app) => {
    app.log.info({ event: PROBE_EVENT, ...payload }, 'probe');
  });
  return probeLine(lines);
}

describe('apps/api logger redacts a staff access ticket by name', () => {
  it.each([1, 2, 4])('on level %i', async (level) => {
    const line = await logObject(atLevel(level, { ticket: TICKET }));
    expect(line).not.toContain(TICKET);
    const path = Array.from({ length: level - 1 }, (_, index) => `l${index + 1}`);
    expect(valueAt(parseLine(line), ...path, 'ticket')).toBe(REDACTED);
  });

  it('in a list of tickets and in other spellings', async () => {
    const line = await logObject({
      tickets: [TICKET],
      body: { Ticket: TICKET },
      form: { TICKET },
    });
    expect(line).not.toContain(TICKET);
    expect(valueAt(parseLine(line), 'tickets')).toBe(REDACTED);
  });

  it('keeps ids and counts with ticket in their name readable', async () => {
    const line = await logObject({
      ticket_id: 'ticket-ref-17',
      callback_tickets: 3,
    });
    expect(valueAt(parseLine(line), 'ticket_id')).toBe('ticket-ref-17');
    expect(valueAt(parseLine(line), 'callback_tickets')).toBe(3);
  });
});
