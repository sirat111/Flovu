import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createStaffAccessStore } from '../../src/staff-access/session-store.js';

// Die Schnittstelle des Speichers der Zugriffs-Sitzungen (ADR 0075 Punkt 2 und 4). Wer eine Sitzung zum Beenden
// herausnimmt, gibt die Uhr mit: Nur so weiss der Speicher, ob sie in diesem Augenblick schon abgelaufen war, und ihr
// Ende heisst dann `expired`. Nur das Herunterfahren nimmt alle ohne Uhr. Eine Sitzung entsteht nur ueber Vormerken und
// Anlegen nach dem geschriebenen Beginn; einen Weg, der beides ohne Beginn dazwischen tut, bietet der Speicher nicht.
//
// Die Pruefung der Uhr greift beim Pruefen der Typen (`tsc`); die Aufrufe laufen trotzdem, damit der Test etwas tut.
// Erfundene Kennung mit dem Praefix 7e57e57e.

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';

const newStore = () => createStaffAccessStore({ randomBytes: (size) => randomBytes(size) });

describe('the interface of the store of staff access sessions', () => {
  it('takes a session out to end it only together with the clock', () => {
    const store = newStore();
    // @ts-expect-error -- Ohne Uhr bliebe eine schon abgelaufene Sitzung unmarkiert; die Uhr ist Pflicht.
    expect(store.endSession('unbekannt')).toBeNull();
    // @ts-expect-error -- Ohne Uhr bliebe eine schon abgelaufene Sitzung unmarkiert; die Uhr ist Pflicht.
    expect(store.endForAccount(ACCOUNT)).toBeNull();
    // @ts-expect-error -- Ohne Uhr bliebe eine schon abgelaufene Sitzung unmarkiert; die Uhr ist Pflicht.
    expect(store.endByHandle('unbekannt')).toBeNull();
    expect(store.endAll()).toEqual([]);
  });

  it('offers no way to open a session without a written start', () => {
    expect(Object.keys(newStore())).not.toContain('redeemTicket');
  });
});
