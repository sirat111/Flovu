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
