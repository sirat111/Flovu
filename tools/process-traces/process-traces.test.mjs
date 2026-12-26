import { describe, expect, it } from 'vitest';
import { findProcessTraces } from './process-traces.mjs';

describe('findProcessTraces', () => {
  it.each([
    ['// Artikelnummer der Karte (AP-032), Text mit Buchstaben', 'AP-032'],
    ['// Nachbesserung S2: das CSV-Format hat genau eine Definition', 'Nachbesserung'],
    ['// Befund aus Pruefrunde 1', 'Pruefrunde'],
    ['// in der Prüfrunde gefunden', 'Prüfrunde'],
    ['// Mitnehmen am Tresen (K5/FA-05 Runde 57)', 'Runde 57'],
    ['// Nachgeschärft in Phase 5', 'Phase 5'],
    ['// Sirat, 2026-10-13: genau ein Inhaber je Restaurant', 'Sirat'],
    ['// die billigsten gratis (Sirats Festlegung)', 'Sirats'],
    ['// Anforderungsklaerung Jarvis', 'Jarvis'],
    ['// security-reviewer SOLLTE: Antwort begrenzen', 'security-reviewer'],
    ['// erst rot aus dem richtigen Grund', 'rot aus dem richtigen Grund'],
    ["it('AP-034: importiert Strassen', () => {})", 'AP-034'],
  ])('meldet %s', (line, expected) => {
    const traces = findProcessTraces(line);
    expect(traces).toHaveLength(1);
    expect(traces[0]).toMatchObject({ line: 1, match: expected });
  });

  it.each([
    '// Gemeinsame Strassenliste (ADR 0029): nur lesen',
    '// Standardvariante je Artikel (FA-12)',
    '// erlaubt nach Q42: ADD CONSTRAINT',
    '// Migration 0013 legt die Tabelle an',
    '// K5-Datenmodell, Klasse a nach ADR 0016',
    "const startedAt = new Date('2026-10-13T10:00:00Z');",
    '// Der Query-Planner nutzt den Index nur mit tenant_id vorn',
    '// zwei Phasen: erst sperren, dann schreiben',
  ])('lässt %s durch', (line) => {
    expect(findProcessTraces(line)).toEqual([]);
  });

  it('nennt die Zeilennummer jedes Treffers', () => {
    const text = ['const a = 1;', '// AP-032: neu', 'const b = 2;', '// Sirat 2026-10-15'].join(
      '\n',
    );
    expect(findProcessTraces(text).map((t) => t.line)).toEqual([2, 4]);
  });

  it('meldet Verweise auf offene Fragen eines Arbeitspakets, laesst FA-Nummern und Bezeichner durch', () => {
    expect(
      findProcessTraces('// Tagesmenge (F1) = heute angelegt oder heute beendet'),
    ).toMatchObject([{ match: 'F1' }]);
    expect(findProcessTraces('// Vorgabe aus F12')).toMatchObject([{ match: 'F12' }]);
    expect(findProcessTraces('// Standardvariante je Artikel (FA-12)')).toEqual([]);
    expect(findProcessTraces('const F100 = 1; // dreistellig ist keine Frage')).toEqual([]);
    expect(findProcessTraces("const fooF1 = 'x';")).toEqual([]);
  });
});
