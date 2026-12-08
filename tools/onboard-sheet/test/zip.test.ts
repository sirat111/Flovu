import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readZip, writeZip, type ZipLimits } from '../src/zip.js';

const text = (s: string): Uint8Array => new TextEncoder().encode(s);
const decode = (b: Uint8Array | undefined): string | undefined =>
  b === undefined ? undefined : new TextDecoder().decode(b);

const LIMITS: ZipLimits = {
  maxEntries: 50,
  maxEntryBytes: 1024 * 1024,
  maxTotalBytes: 4 * 1024 * 1024,
};

// Baut ein ZIP mit komprimierten Einträgen, wie Excel es schreibt (Methode 8), damit der Leser nicht nur das eigene,
// unkomprimierte Format kennt.
function deflatedZip(files: readonly { name: string; data: Uint8Array }[], flags = 0): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = text(file.name);
    const packed = deflateRawSync(file.data);
    const crc = crc32(file.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, flags, true);
    local.setUint16(8, 8, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, packed.byteLength, true);
    local.setUint32(22, file.data.byteLength, true);
    local.setUint16(26, name.byteLength, true);
    const head = new Uint8Array(local.buffer);
    parts.push(head, name, packed);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, flags, true);
    entry.setUint16(10, 8, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, packed.byteLength, true);
    entry.setUint32(24, file.data.byteLength, true);
    entry.setUint16(28, name.byteLength, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), name);
    offset += head.byteLength + name.byteLength + packed.byteLength;
  }
  const centralSize = central.reduce((n, p) => n + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return concat([...parts, ...central, new Uint8Array(end.buffer)]);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

describe('writeZip and readZip', () => {
  it('reads back what it wrote, names and bytes unchanged', () => {
    const zip = writeZip([
      { name: '[Content_Types].xml', data: text('<Types/>') },
      { name: 'xl/worksheets/sheet1.xml', data: text('<worksheet>Größe</worksheet>') },
    ]);
    const read = readZip(zip, LIMITS);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect([...read.entries.keys()]).toEqual(['[Content_Types].xml', 'xl/worksheets/sheet1.xml']);
    expect(decode(read.entries.get('xl/worksheets/sheet1.xml'))).toBe(
      '<worksheet>Größe</worksheet>',
    );
  });

  it('writes the same bytes for the same files', () => {
    const files = [{ name: 'a.xml', data: text('<a/>') }];
    expect(writeZip(files)).toEqual(writeZip(files));
  });

  it('reads deflated entries as Excel writes them', () => {
    const body = '<sheetData>' + '<row/>'.repeat(500) + '</sheetData>';
    const read = readZip(
      deflatedZip([{ name: 'xl/worksheets/sheet1.xml', data: text(body) }]),
      LIMITS,
    );
    expect(read.ok && decode(read.entries.get('xl/worksheets/sheet1.xml'))).toBe(body);
  });

  it('rejects bytes that are no zip', () => {
    expect(readZip(text('Name;Zeitzone\nTest;Europe/Berlin\n'), LIMITS)).toEqual({
      ok: false,
      error: 'not_zip',
    });
    expect(readZip(new Uint8Array(0), LIMITS)).toEqual({ ok: false, error: 'not_zip' });
  });

  it('rejects an encrypted entry', () => {
    const zip = deflatedZip([{ name: 'a.xml', data: text('<a/>') }], 0x0001);
    expect(readZip(zip, LIMITS)).toEqual({ ok: false, error: 'encrypted' });
  });

  it('rejects an entry whose checksum does not match', () => {
    const zip = writeZip([{ name: 'a.xml', data: text('<abc/>') }]);
    // Ein Byte im gespeicherten Inhalt kippen: Er folgt dem lokalen Kopf (30 Bytes) und dem Namen (5 Bytes).
    const broken = zip.slice();
    broken[30 + 5 + 1] = 0x7a;
    expect(readZip(broken, LIMITS)).toEqual({ ok: false, error: 'damaged' });
  });

  it('rejects a cut-off file', () => {
    const zip = writeZip([{ name: 'a.xml', data: text('<a/>'.repeat(50)) }]);
    expect(readZip(zip.subarray(0, zip.byteLength - 30), LIMITS).ok).toBe(false);
  });

  it('stops at the limits instead of unpacking everything', () => {
    const big = text('x'.repeat(2 * 1024 * 1024));
    expect(readZip(deflatedZip([{ name: 'big.xml', data: big }]), LIMITS)).toEqual({
      ok: false,
      error: 'too_large',
    });
    const many = Array.from({ length: 51 }, (_, i) => ({
      name: `f${String(i)}.xml`,
      data: text('<a/>'),
    }));
    expect(readZip(writeZip(many), LIMITS)).toEqual({ ok: false, error: 'too_large' });
    const total = Array.from({ length: 5 }, (_, i) => ({
      name: `f${String(i)}.xml`,
      data: text('y'.repeat(1000 * 1024)),
    }));
    expect(readZip(deflatedZip(total), LIMITS)).toEqual({ ok: false, error: 'too_large' });
  });

  it('rejects names that leave the archive', () => {
    expect(readZip(writeZip([{ name: '../a.xml', data: text('<a/>') }]), LIMITS)).toEqual({
      ok: false,
      error: 'damaged',
    });
  });
});
