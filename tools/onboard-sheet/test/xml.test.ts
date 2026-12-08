import { describe, expect, it } from 'vitest';
import { childrenNamed, parseXml, textOf } from '../src/xml.js';

describe('parseXml', () => {
  it('reads elements, attributes and text, without namespace prefixes', () => {
    const root = parseXml(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
        '<x:worksheet xmlns:x="urn:a"><x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c></x:row></x:worksheet>',
    );
    expect(root?.name).toBe('worksheet');
    const row = root === null ? undefined : childrenNamed(root, 'row')[0];
    expect(row?.attrs.get('r')).toBe('1');
    const cell = row === undefined ? undefined : childrenNamed(row, 'c')[0];
    expect(cell?.attrs.get('t')).toBe('s');
    expect(cell === undefined ? '' : textOf(childrenNamed(cell, 'v')[0])).toBe('0');
  });

  it('decodes entities, character references and CDATA', () => {
    const root = parseXml(
      '<t a="&quot;x&quot; &amp; y">A &lt;B&gt; &amp; &apos;C&apos; &#228;&#xFC;<![CDATA[<roh> & ]]></t>',
    );
    expect(root?.attrs.get('a')).toBe('"x" & y');
    expect(textOf(root ?? undefined)).toBe("A <B> & 'C' äü<roh> & ");
  });

  it('skips comments and processing instructions', () => {
    const root = parseXml('<a><!-- <b>nicht</b> --><?pi x?><b>ja</b></a>');
    expect(
      root === null ? [] : root.children.map((c) => (typeof c === 'string' ? c : c.name)),
    ).toEqual(['b']);
  });

  it('refuses a document type, which could expand entities without end', () => {
    expect(parseXml('<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>')).toBeNull();
  });

  it('refuses broken documents instead of guessing', () => {
    expect(parseXml('<a><b></a>')).toBeNull();
    expect(parseXml('<a>')).toBeNull();
    expect(parseXml('<a>&unbekannt;</a>')).toBeNull();
    expect(parseXml('<a x="1></a>')).toBeNull();
    expect(parseXml('')).toBeNull();
    expect(parseXml('<a/><b/>')).toBeNull();
  });

  it('stops at a nesting depth no spreadsheet needs', () => {
    expect(parseXml('<a>'.repeat(500) + '</a>'.repeat(500))).toBeNull();
  });

  it('stops at a number of nodes no spreadsheet needs, before memory runs out', () => {
    expect(parseXml('<a>' + '<b/>'.repeat(1000) + '</a>')).not.toBeNull();
    expect(parseXml('<a>' + '<b/>'.repeat(500_001) + '</a>')).toBeNull();
  });
});
