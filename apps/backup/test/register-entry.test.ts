import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  entryLine,
  isRegisterObjectName,
  parseEntryLine,
  registerObjectName,
  type RegisterEntry,
} from '../src/register/entry.ts';

// Ein Eintrag des Löschregisters (ADR 0066 Abschnitt 7) als Zeile JSON und sein Objektname am zweiten Ort. Der Name
// beginnt mit der laufenden Nummer und trägt einen kurzen Fingerabdruck des Ziels: Nach einem Rückspielen vergibt die
// Datenbank Nummern erneut, und ein neuer Eintrag darf dann nie am alten Objekt scheitern und verloren gehen. Er
// enthält keine Kennung im Klartext und kein Personendatum.

const ENTRY: RegisterEntry = {
  seq: '42',
  tenant_id: '7e57e57e-0000-4000-8000-0000000000a1',
  target_kind: 'order_details',
  target_id: '7e57e57e-0000-4000-8000-0000000000b1',
  occurred_at: '2026-11-20T10:00:00.123Z',
};

describe('register entry', () => {
  it('writes exactly the line the operator command in apps/api reads', () => {
    const fixture = readFileSync(
      new URL('./__fixtures__/register-entry.jsonl', import.meta.url),
      'utf8',
    );
    // Alle vier Arten: Kommt eine dazu, muss sie auf beiden Seiten und in der Datenbank-Prüfung stehen (Migration 0063).
    const entries: RegisterEntry[] = [
      ENTRY,
      { ...ENTRY, seq: '43', target_kind: 'order_notes' },
      {
        ...ENTRY,
        seq: '44',
        target_kind: 'customer',
        target_id: '7e57e57e-0000-4000-8000-0000000000c1',
      },
      {
        ...ENTRY,
        seq: '45',
        target_kind: 'callback_ticket',
        target_id: '7e57e57e-0000-4000-8000-0000000000d1',
      },
    ];
    expect(entries.map((e) => `${entryLine(e)}\n`).join('')).toBe(fixture);
  });

  it('reads back what it wrote and rejects anything else', () => {
    expect(parseEntryLine(entryLine(ENTRY))).toEqual(ENTRY);
    for (const broken of [
      '',
      'kein json',
      JSON.stringify({ ...ENTRY, seq: '0' }),
      JSON.stringify({ ...ENTRY, seq: '-1' }),
      JSON.stringify({ ...ENTRY, target_kind: 'known_place' }),
      JSON.stringify({ ...ENTRY, target_id: 'Erika Beispielfrau' }),
      JSON.stringify({ ...ENTRY, occurred_at: 'gestern' }),
      JSON.stringify({ ...ENTRY, phone: '+49 30 23125 001' }),
    ]) {
      expect(parseEntryLine(broken)).toBeUndefined();
    }
  });

  it('names the object by the padded number and a fingerprint of the target, without any ID in clear', () => {
    const name = registerObjectName(ENTRY);
    expect(name).toMatch(/^0000000000000000042-[0-9a-f]{16}\.age$/);
    expect(name).not.toContain(ENTRY.target_id);
    expect(name).not.toContain(ENTRY.tenant_id);
    expect(isRegisterObjectName(name)).toBe(true);
  });

  it('gives the same entry always the same name, so a second upload is refused as already there', () => {
    expect(registerObjectName({ ...ENTRY })).toBe(registerObjectName(ENTRY));
    // Die Zeit gehört nicht zum Namen: Derselbe Eintrag bleibt derselbe Name.
    expect(registerObjectName({ ...ENTRY, occurred_at: '2026-11-21T10:00:00.000Z' })).toBe(
      registerObjectName(ENTRY),
    );
  });

  it('gives a reused number with another target a different name', () => {
    const name = registerObjectName(ENTRY);
    expect(
      registerObjectName({ ...ENTRY, target_id: '7e57e57e-0000-4000-8000-0000000000b2' }),
    ).not.toBe(name);
    expect(registerObjectName({ ...ENTRY, target_kind: 'order_notes' })).not.toBe(name);
    expect(
      registerObjectName({ ...ENTRY, tenant_id: '7e57e57e-0000-4000-8000-0000000000a2' }),
    ).not.toBe(name);
  });

  it('sorts names in number order', () => {
    const names = ['10', '9', '100', '1'].map((seq) => registerObjectName({ ...ENTRY, seq }));
    expect([...names].sort().map((n) => Number(n.slice(0, 19)))).toEqual([1, 9, 10, 100]);
  });

  it('accepts only plain register names, never a path or a backup name', () => {
    for (const name of ['0000000000000000042-0123456789abcdef.age']) {
      expect(isRegisterObjectName(name)).toBe(true);
    }
    for (const name of [
      '../0000000000000000042-0123456789abcdef.age',
      '0000000000000000042-0123456789abcdef.age.partial',
      '0000000000000000042-0123456789ABCDEF.age',
      '42-0123456789abcdef.age',
      '0000000000000000000-0123456789abcdef.age',
      'fluvo-fluvo-20261116T010000Z.dump.age',
      '',
    ]) {
      expect(isRegisterObjectName(name)).toBe(false);
    }
  });
});
