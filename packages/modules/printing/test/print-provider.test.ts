import { describe, expect, it } from 'vitest';
import { encodeStarPrnt, renderReceipt, starCloudPrnt, type PrintProvider } from '../src/index.js';
import { deliveryNow, restaurant } from './receipt-fixtures.js';

// Der Drucker steht hinter einem Adapter (Regel 10, ADR 0058): Die Route kennt nur `PrintProvider` — Medientyp,
// Kodierung der Bon-Zeilen und das Lesen der Bestaetigung. Der Star-Adapter (CloudPRNT) kodiert StarPRNT und liest
// den Statuscode des Druckers ueber die Zahl am Anfang: 2xx gedruckt, 4xx Geraetezustand (Papier leer, Deckel offen;
// der Drucker holt den Auftrag danach von selbst wieder), 5xx und alles ohne fuehrende Zahl gilt als fehlgeschlagen.
// Der Wert kommt schon dekodiert aus der Query und wird nicht noch einmal dekodiert: Was nach der Zahl steht, auch
// eine kaputte Prozent-Kodierung, aendert das Ergebnis nicht.

describe('star CloudPRNT print provider', () => {
  it('is a print provider with the StarPRNT media type', () => {
    const provider: PrintProvider = starCloudPrnt;
    expect(provider.mediaType).toBe('application/vnd.star.starprnt');
  });

  it('encodes receipt lines exactly like the StarPRNT encoder', () => {
    const lines = renderReceipt({
      order: deliveryNow,
      restaurant,
      bon_type: 'initial',
      copy: 'station',
    });

    expect(Array.from(starCloudPrnt.encode(lines))).toEqual(Array.from(encodeStarPrnt(lines)));
  });

  it.each([
    '200 OK',
    '200%20OK',
    '211 OK Paper Low',
    '211%20OK%20Paper%20Low',
    '200 OK 100%',
    '200%E0%A4%A',
  ])('reads %j as printed', (code) => {
    expect(starCloudPrnt.readConfirmation(code)).toBe('printed');
  });

  it.each(['410 Out of paper', '410%20Out%20of%20paper', '420 Cover Open', '420%20Cover%20Open'])(
    'reads %j as a device state to retry',
    (code) => {
      expect(starCloudPrnt.readConfirmation(code)).toBe('retry');
    },
  );

  it.each(['510 Printer error', '510%20Printer%20error', '520'])('reads %j as failed', (code) => {
    expect(starCloudPrnt.readConfirmation(code)).toBe('failed');
  });

  it.each([
    ['a missing code', undefined],
    ['an empty code', ''],
    ['a code without a number', 'abc'],
    ['a lone percent sign', '%'],
    ['a code that only starts with an encoded space', '%20200 OK'],
  ])('reads %s as failed', (_label, code) => {
    expect(starCloudPrnt.readConfirmation(code)).toBe('failed');
  });
});

// Zustand des Druckers aus dem Body seiner Abfrage (ADR 0058): Der Star-Drucker schickt `statusCode` als Text mit Zahl
// am Anfang, mal URL-kodiert (`410%20Out%20of%20paper`), mal nicht. Entschieden wird nur an der Zahl: 2xx ohne Fehler
// (auch „Papier fast leer“), 410 Papier leer, 420 Deckel offen, jede andere 4xx und jede 5xx ein Fehler des Geraets.
// Ohne Body oder ohne `statusCode` (beim Geraet optional) hat der Drucker nichts gemeldet (`absent`). Was er meldet, aber
// sich nicht lesen laesst — kein Objekt, `statusCode` kein Text, ohne Zahl am Anfang, ueberlang, eine Zahl ohne
// Zustand —, ist `unreadable`. Der Adapter wirft dabei nie, damit die Abfrage den Drucker nie in eine Fehlerschleife
// schickt.
describe('star CloudPRNT poll status', () => {
  it.each([
    ['200 OK', 'ok'],
    ['200%20OK', 'ok'],
    ['211 Paper low', 'ok'],
    ['211%20OK%20Paper%20Low', 'ok'],
    ['410 Out of paper', 'paper_out'],
    ['410%20Out%20of%20paper', 'paper_out'],
    ['420 Cover Open', 'cover_open'],
    ['420%20Cover%20Open', 'cover_open'],
    ['411 Paper Jam', 'fault'],
    ['430 Drawer open', 'fault'],
    ['400', 'fault'],
    ['500 Printer error', 'fault'],
    ['510%20Printer%20error', 'fault'],
  ] as const)('reads statusCode %j as %s', (statusCode, condition) => {
    expect(starCloudPrnt.readPollStatus({ statusCode })).toEqual({ kind: 'condition', condition });
  });

  it('reads the status among the other fields of the device', () => {
    const body = {
      status: '23 86 00 00 00 00 00 00 00',
      printerMAC: '02:00:00:00:00:01',
      printingInProgress: false,
      statusCode: '410%20Out%20of%20paper',
    };
    expect(starCloudPrnt.readPollStatus(body)).toEqual({
      kind: 'condition',
      condition: 'paper_out',
    });
  });

  it.each([
    ['no body', undefined],
    ['an object without statusCode', { printerMAC: '02:00:00:00:00:01' }],
  ])('reads %s as nothing reported', (_label, body) => {
    expect(starCloudPrnt.readPollStatus(body)).toEqual({ kind: 'absent' });
  });

  it.each([
    ['null', null],
    ['a string', '410 Out of paper'],
    ['a number', 410],
    ['an array', ['410 Out of paper']],
    ['a statusCode that is not text', { statusCode: 410 }],
    ['a statusCode of null', { statusCode: null }],
    ['an empty statusCode', { statusCode: '' }],
    ['a statusCode without a number', { statusCode: 'Out of paper' }],
    ['a statusCode that only starts with an encoded space', { statusCode: '%20410 Out of paper' }],
    ['an overlong statusCode', { statusCode: `410 Out of paper ${'x'.repeat(64)}` }],
    ['a number without a condition', { statusCode: '100 Continue' }],
    ['a number beyond the known ranges', { statusCode: '600 Unknown' }],
  ])('reads %s as unreadable', (_label, body) => {
    expect(starCloudPrnt.readPollStatus(body)).toEqual({ kind: 'unreadable' });
  });

  it('never throws, whatever the device sends', () => {
    const withoutPrototype: unknown = Object.create(null);
    const bodies: unknown[] = [
      undefined,
      null,
      '',
      0,
      true,
      [],
      {},
      { statusCode: null },
      { statusCode: { code: '410' } },
      { statusCode: '%' },
      { statusCode: '%E0%A4%A' },
      { statusCode: '9'.repeat(64) },
      withoutPrototype,
    ];
    for (const body of bodies) {
      expect(() => starCloudPrnt.readPollStatus(body)).not.toThrow();
    }
  });
});
