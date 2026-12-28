import { describe, expect, it } from 'vitest';
import { SiteHostSchema } from '@fluvo/schemas/site';

// Rechnername eines Auftritts (ADR 0078 Punkt 2): Aus ihm leitet die Website das Restaurant ab, bevor ein Tenant gesetzt
// ist. Angenommen wird nur ein reiner Rechnername mit mindestens zwei Namensteilen, zurueck kommt er in Kleinschreibung.
// Anders als die Pruefung der eigenen Adresse hinter dem Tuersteher sind Namen unter `.localhost` erlaubt: Die
// Vorschau-Adressen der Beispiel-Auftritte liegen dort. Alle Namen sind erfunden; IP-Adressen aus den
// Dokumentationsbereichen (RFC 5737, RFC 3849).

// 63 Zeichen je Namensteil, vier Teile, zusammen genau 253 Zeichen.
const LONGEST = ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(61)].join('.');

describe('SiteHostSchema — accepted host names come back in lower case', () => {
  it.each([
    ['a preview address under .localhost', 'beispiel-pizza.localhost', 'beispiel-pizza.localhost'],
    [
      'a name with several parts',
      'karte.beispiel-trattoria.flovu-test.example',
      'karte.beispiel-trattoria.flovu-test.example',
    ],
    ['mixed case', 'Beispiel-Pizza.LocalHost', 'beispiel-pizza.localhost'],
    ['upper case in every part', 'KARTE.BEISPIEL-IMBISS.EXAMPLE', 'karte.beispiel-imbiss.example'],
    ['digits inside the parts', 'pizza24.beispiel-7.example', 'pizza24.beispiel-7.example'],
    ['a part that starts with a digit', '24-pizza.example', '24-pizza.example'],
    [
      'an internationalized name in its ASCII form',
      'xn--bcher-kva.example',
      'xn--bcher-kva.example',
    ],
    ['a part of one character', 'a.example', 'a.example'],
  ])('accepts %s', (_label, input, expected) => {
    const result = SiteHostSchema.safeParse(input);
    expect(result.success).toBe(true);
    expect(result.data).toBe(expected);
  });

  it('accepts a name of exactly 253 characters with parts of 63 characters', () => {
    expect(LONGEST).toHaveLength(253);
    expect(SiteHostSchema.safeParse(LONGEST).data).toBe(LONGEST);
  });
});

describe('SiteHostSchema — anything that is not a plain host name is rejected', () => {
  it.each([
    ['an empty text', ''],
    ['a name longer than 253 characters', `${LONGEST}e`],
    ['a part longer than 63 characters', `${'a'.repeat(64)}.example`],
    ['a port', 'beispiel-pizza.localhost:4321'],
    ['an empty port', 'beispiel-pizza.localhost:'],
    ['a path', 'beispiel-pizza.localhost/karte'],
    ['a query', 'beispiel-pizza.localhost?tisch=1'],
    ['a fragment', 'beispiel-pizza.localhost#karte'],
    ['a scheme', 'https://beispiel-pizza.localhost'],
    ['a user part', 'gast@beispiel-pizza.localhost'],
    ['a blank inside', 'beispiel pizza.localhost'],
    ['a leading blank', ' beispiel-pizza.localhost'],
    ['a trailing blank', 'beispiel-pizza.localhost '],
    ['a tab', 'beispiel-pizza.localhost\t'],
    ['a line break', 'beispiel-pizza.localhost\n'],
    ['a plain IPv4 address', '192.0.2.10'],
    ['the IPv4 loopback address', '127.0.0.1'],
    ['a plain IPv6 address', '2001:db8::1'],
    ['an IPv6 address in brackets', '[2001:db8::1]'],
    ['the IPv6 loopback address', '::1'],
    ['a name whose last part is only digits', 'beispiel-pizza.123'],
    ['a wildcard alone', '*'],
    ['a wildcard part', '*.beispiel-pizza.localhost'],
    ['an underscore', 'beispiel_pizza.localhost'],
    ['an umlaut', 'beispiel-pizzä.localhost'],
    ['a percent sign', 'beispiel%pizza.localhost'],
    ['a quote', "beispiel'pizza.localhost"],
    ['a hyphen at the start of a part', '-beispiel-pizza.localhost'],
    ['a hyphen at the end of a part', 'beispiel-pizza-.localhost'],
    ['a hyphen at the end of the last part', 'beispiel-pizza.localhost-'],
    ['an empty part between two dots', 'beispiel..localhost'],
    ['a leading dot', '.beispiel-pizza.localhost'],
    ['a trailing dot', 'beispiel-pizza.localhost.'],
    ['a single part without a dot', 'localhost'],
    ['another single part without a dot', 'beispiel-pizza'],
  ])('rejects %s', (_label, input) => {
    expect(SiteHostSchema.safeParse(input).success).toBe(false);
  });

  it.each([
    ['a number', 42],
    ['null', null],
    ['undefined', undefined],
    ['an object', { host: 'beispiel-pizza.localhost' }],
  ])('rejects %s instead of a text', (_label, input) => {
    expect(SiteHostSchema.safeParse(input).success).toBe(false);
  });

  // Regel 8: Die Adresse eines Gasts steht nie in einer Fehlermeldung.
  it.each([
    'geheim-pizza.localhost:4321',
    'https://geheim-pizza.localhost',
    'gast@geheim-pizza.localhost',
    'geheim pizza.localhost',
    `geheim-${'x'.repeat(260)}.localhost`,
  ])('names no part of the rejected input in the error (%#)', (input) => {
    const result = SiteHostSchema.safeParse(input);
    expect(result.success).toBe(false);
    const text = `${result.error?.message ?? ''}${JSON.stringify(result.error?.issues ?? [])}`;
    expect(text).not.toContain('geheim');
  });

  it('checks a very long input in linear time without a pattern that backtracks', () => {
    // Viele kurze Teile und ein Abschluss, der scheitert: ein klassischer Ausloeser fuer Rueckverfolgung in
    // verschachtelten Mustern. Die Laengengrenze greift zuerst; danach darf auch ein langer Rest nicht haengen.
    const hostile = `${'a-'.repeat(50_000)}!`;
    expect(SiteHostSchema.safeParse(hostile).success).toBe(false);
    expect(SiteHostSchema.safeParse(`${'a.'.repeat(50_000)}-`).success).toBe(false);
  });
});
