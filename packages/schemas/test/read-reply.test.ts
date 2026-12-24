import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { OpenOrdersResponseSchema } from '@fluvo/schemas';
import { readReply } from '@fluvo/schemas/read-reply';

// Lesen einer Antwort des Servers in einer Oberfläche (ADR 0025, Nachtrag zur Antwort-Seite): Ein Feld, das die
// Oberfläche nicht kennt, wird überlesen und kommt nicht im Ergebnis an. Alles andere bleibt ein Fehler. Die
// Schemas selbst bleiben streng; der Server prüft mit ihnen weiter Eingaben und Antworten.

const Line = z.object({ id: z.string(), status: z.enum(['open', 'done']) }).strict();
const Sheet = z
  .object({
    id: z.string(),
    lines: z.array(Line).readonly(),
    customer: z
      .object({ name: z.string(), address: z.object({ street: z.string() }).strict() })
      .strict(),
    note: z.string().nullable(),
  })
  .strict();

const SHEET = {
  id: 'a',
  lines: [
    { id: '1', status: 'open' },
    { id: '2', status: 'done' },
  ],
  customer: { name: 'Erika Beispiel (erfunden)', address: { street: 'Musterweg' } },
  note: null,
};

function dataOf<T>(schema: z.ZodType<T>, raw: unknown): T | 'failed' {
  const result = readReply(schema, raw);
  return result.success ? result.data : 'failed';
}

describe('readReply: unbekannte Felder', () => {
  it('liest eine Antwort ohne unbekannte Felder wie das Schema selbst', () => {
    expect(dataOf(Sheet, SHEET)).toEqual(SHEET);
  });

  it('überliest ein unbekanntes Feld ganz oben', () => {
    expect(dataOf(Sheet, { ...SHEET, added: true })).toEqual(SHEET);
  });

  it('überliest ein unbekanntes Feld in einem einzelnen Eintrag einer Liste', () => {
    const raw = { ...SHEET, lines: [SHEET.lines[0], { ...SHEET.lines[1], added: { deep: 1 } }] };
    expect(dataOf(Sheet, raw)).toEqual(SHEET);
  });

  it('überliest unbekannte Felder auf mehreren Tiefen zugleich', () => {
    const raw = {
      ...SHEET,
      added: 1,
      lines: SHEET.lines.map((line) => ({ ...line, added: 2 })),
      customer: { ...SHEET.customer, added: 3, address: { street: 'Musterweg', added: [4] } },
    };
    expect(dataOf(Sheet, raw)).toEqual(SHEET);
  });

  it('verändert die gelesene Eingabe nicht', () => {
    const raw = { ...SHEET, added: true, customer: { ...SHEET.customer, added: 1 } };
    const before = structuredClone(raw);
    readReply(Sheet, raw);
    expect(raw).toEqual(before);
  });

  it('überliest ein unbekanntes Feld in einer echten Liste offener Bestellungen', () => {
    const list = {
      orders: [],
      incomplete: [
        {
          id: '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a02',
          order_number: '1050',
          business_date: '2026-10-06',
          problem: 'delivery_without_address',
        },
      ],
      truncated: false,
      server_time: '2026-10-06T10:05:00.000Z',
      preorder_highlight_minutes: 30,
    };
    const raw = { ...list, added: 1, incomplete: [{ ...list.incomplete[0], added: 2 }] };
    expect(dataOf(OpenOrdersResponseSchema, raw)).toEqual(list);
  });
});

describe('readReply: alles andere bleibt ein Fehler', () => {
  it('lehnt ein fehlendes Pflichtfeld ab, auch neben einem unbekannten Feld', () => {
    const { note: _note, ...withoutNote } = SHEET;
    expect(dataOf(Sheet, withoutNote)).toBe('failed');
    expect(dataOf(Sheet, { ...withoutNote, added: true })).toBe('failed');
  });

  it('lehnt einen falschen Typ ab, auch neben einem unbekannten Feld', () => {
    expect(dataOf(Sheet, { ...SHEET, id: 7 })).toBe('failed');
    expect(dataOf(Sheet, { ...SHEET, id: 7, added: true })).toBe('failed');
  });

  it('lehnt einen unbekannten Wert eines bekannten Feldes ab, auch tief und neben einem unbekannten Feld', () => {
    const raw = { ...SHEET, lines: [{ id: '1', status: 'paused', added: true }] };
    expect(dataOf(Sheet, raw)).toBe('failed');
  });

  it('lehnt eine Regel des Schemas weiter ab, wenn nur das unbekannte Feld wegfällt', () => {
    const Ordered = z
      .object({ from: z.number(), to: z.number() })
      .strict()
      .refine((value) => value.from <= value.to);
    expect(dataOf(Ordered, { from: 1, to: 2, added: true })).toEqual({ from: 1, to: 2 });
    expect(dataOf(Ordered, { from: 3, to: 2, added: true })).toBe('failed');
  });

  it('nennt bei einem Fehler die Befunde der ersten, strengen Prüfung', () => {
    const result = readReply(Sheet, { ...SHEET, id: 7, added: true });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.code).sort()).toEqual([
      'invalid_type',
      'unrecognized_keys',
    ]);
  });

  it('liest etwas, das kein Objekt ist, wie das Schema selbst', () => {
    expect(dataOf(Sheet, null)).toBe('failed');
    expect(dataOf(Sheet, 'text')).toBe('failed');
    expect(dataOf(z.array(Line), [{ id: '1', status: 'open', added: 1 }])).toEqual([
      { id: '1', status: 'open' },
    ]);
  });
});

describe('readReply: Varianten', () => {
  const Plain = z.object({ ok: z.literal(false), error: z.enum(['empty', 'late']) }).strict();
  const WithItems = z
    .object({ ok: z.literal(false), error: z.enum(['unpriced']), item_ids: z.array(z.string()) })
    .strict();
  const Rejection = z.union([Plain, WithItems]);

  it('wählt die Variante, die zu den bekannten Feldern passt', () => {
    expect(dataOf(Rejection, { ok: false, error: 'late', added: 1 })).toEqual({
      ok: false,
      error: 'late',
    });
    expect(dataOf(Rejection, { ok: false, error: 'unpriced', item_ids: ['x'], added: 1 })).toEqual({
      ok: false,
      error: 'unpriced',
      item_ids: ['x'],
    });
  });

  it('lässt keine Variante passen, deren Pflichtfeld fehlt oder deren Wert unbekannt ist', () => {
    expect(dataOf(Rejection, { ok: false, error: 'unpriced', added: 1 })).toBe('failed');
    expect(dataOf(Rejection, { ok: false, error: 'other', added: 1 })).toBe('failed');
  });

  // Ohne Strenge passte die schmale Variante auf alles, was die breite kann, und verlöre deren Felder.
  const Narrow = z.object({ id: z.string() }).strict();
  const Wide = z.object({ id: z.string(), total: z.number() }).strict();

  it('behält die Felder der breiteren Variante, wenn eine schmalere davor steht', () => {
    const Either = z.union([Narrow, Wide]);
    expect(dataOf(Either, { id: 'a', total: 5 })).toEqual({ id: 'a', total: 5 });
    expect(dataOf(Either, { id: 'a', total: 5, added: 1 })).toEqual({ id: 'a', total: 5 });
    expect(dataOf(Either, { id: 'a', added: 1 })).toEqual({ id: 'a' });
  });

  it('verwirft kein bekanntes Feld, dessen Regel verletzt ist, um eine schmalere Variante passen zu lassen', () => {
    const Positive = Wide.refine((value) => value.total > 0);
    const Either = z.union([Positive, Narrow]);
    expect(dataOf(Either, { id: 'a', total: 5, added: 1 })).toEqual({ id: 'a', total: 5 });
    expect(dataOf(Either, { id: 'a', total: -5, added: 1 })).toBe('failed');
    expect(dataOf(Either, { id: 'a', added: 1 })).toEqual({ id: 'a' });
  });

  // Grenze: Scheitert die breitere Variante an einem falschen Typ, nennt Zod nur noch die Befunde der schmaleren; das
  // Feld ist dann von einem unbekannten nicht zu unterscheiden.
  it('liest ein Feld mit falschem Typ als unbekannt, wenn nur eine schmalere Variante übrig bleibt', () => {
    expect(dataOf(z.union([Wide, Narrow]), { id: 'a', total: 'falsch' })).toEqual({ id: 'a' });
  });

  it('liest neben einer Variante, die kein Objekt ist', () => {
    const Maybe = z.union([z.literal('none'), Narrow]);
    expect(dataOf(Maybe, { id: 'a', added: 1 })).toEqual({ id: 'a' });
    expect(dataOf(Maybe, 'other')).toBe('failed');
  });

  it('lehnt eine Eingabe ab, die Felder zweier Varianten zugleich trägt', () => {
    const Staff = z.object({ tenant: z.string(), user: z.string() }).strict();
    const Operator = z.object({ tenant: z.string(), access: z.literal('operator') }).strict();
    const Session = z.union([Staff, Operator]);
    expect(dataOf(Session, { tenant: 't', user: 'u', added: 1 })).toEqual({
      tenant: 't',
      user: 'u',
    });
    expect(dataOf(Session, { tenant: 't', access: 'operator', added: 1 })).toEqual({
      tenant: 't',
      access: 'operator',
    });
    expect(dataOf(Session, { tenant: 't', user: 'u', access: 'operator' })).toBe('failed');
    expect(dataOf(Session, { tenant: 't', user: 'u', access: 'operator', added: 1 })).toBe(
      'failed',
    );
  });

  it('nimmt bei gleich guten Varianten die erste, wie das Schema selbst', () => {
    const First = z.object({ id: z.string(), kind: z.string().default('first') }).strict();
    const Second = z.object({ id: z.string(), kind: z.string().default('second') }).strict();
    expect(dataOf(z.union([First, Second]), { id: 'a', added: 1 })).toEqual({
      id: 'a',
      kind: 'first',
    });
  });

  it('liest Varianten mit Unterscheidungsfeld, auch verschachtelt in einer Liste', () => {
    const Event = z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('note'), text: z.string() }).strict(),
      z.object({ kind: z.literal('step'), inner: z.union([Narrow, Wide]) }).strict(),
    ]);
    const Log = z.object({ events: z.array(Event) }).strict();
    const raw = {
      events: [
        { kind: 'note', text: 'x', added: 1 },
        { kind: 'step', inner: { id: 'a', total: 2, added: 2 }, added: 3 },
      ],
    };
    expect(dataOf(Log, raw)).toEqual({
      events: [
        { kind: 'note', text: 'x' },
        { kind: 'step', inner: { id: 'a', total: 2 } },
      ],
    });
    expect(dataOf(Log, { events: [{ kind: 'new_kind', added: 1 }] })).toBe('failed');
  });
});

describe('readReply: Tabellen mit festen Schlüsseln', () => {
  // Eine Tabelle über eine feste Liste verlangt jeden Schlüssel der Liste und kennt keinen anderen.
  const Prices = z.record(z.enum(['voice', 'printing']), z.number().int());

  it('überliest einen unbekannten Schlüssel und verlangt die bekannten weiter', () => {
    expect(dataOf(Prices, { voice: 1, printing: 2, added_module: 3 })).toEqual({
      voice: 1,
      printing: 2,
    });
    expect(dataOf(Prices, { voice: 1, added_module: 3 })).toBe('failed');
    expect(dataOf(Prices, { voice: 1, printing: 'x', added_module: 3 })).toBe('failed');
  });
});
