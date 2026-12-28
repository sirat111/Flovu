import { describe, expect, it } from 'vitest';
import { createAuftrittRegistry, type AuftrittSource } from '../src/lib/auftritt.js';

// Ein Auftritt ist Code in einem eigenen Ordner (ADR 0077, ADR 0078 Punkt 3). Er nennt seine Marke und die Adressen,
// unter denen er erscheint; die Website wählt ihn allein über den Rechnernamen. Ein fehlerhafter Auftritt hält den Bau
// an, statt still zu fehlen. Erfundene Namen.

const STARTSEITE = Symbol('startseite');

function source(overrides: Partial<AuftrittSource<symbol>> = {}): AuftrittSource<symbol> {
  return {
    key: 'beispiel-test',
    manifest: { brandName: 'Testküche (erfunden)', hosts: ['beispiel-test.localhost'] },
    startseite: STARTSEITE,
    markeCss: ':root { --marke-grund: #fffaf0; }',
    ...overrides,
  };
}

describe('createAuftrittRegistry', () => {
  it('selects the presence whose host matches', () => {
    const registry = createAuftrittRegistry([
      source(),
      source({
        key: 'beispiel-zwei',
        manifest: { brandName: 'Zweite Küche (erfunden)', hosts: ['beispiel-zwei.localhost'] },
      }),
    ]);
    const chosen = registry.select('beispiel-zwei.localhost');
    expect(chosen?.key).toBe('beispiel-zwei');
    expect(chosen?.brandName).toBe('Zweite Küche (erfunden)');
    expect(chosen?.startseite).toBe(STARTSEITE);
  });

  it('selects nothing for a host no presence names', () => {
    const registry = createAuftrittRegistry([source()]);
    expect(registry.select('unbekannt.localhost')).toBeNull();
  });

  it('selects nothing when there is no presence at all', () => {
    expect(createAuftrittRegistry([]).select('beispiel-test.localhost')).toBeNull();
  });

  it('refuses a manifest that does not match the schema', () => {
    expect(() => createAuftrittRegistry([source({ manifest: { brandName: '' } })])).toThrow(
      /beispiel-test/,
    );
    expect(() =>
      createAuftrittRegistry([
        source({ manifest: { brandName: 'X (erfunden)', hosts: ['127.0.0.1'] } }),
      ]),
    ).toThrow();
    expect(() =>
      createAuftrittRegistry([
        source({
          manifest: { brandName: 'X (erfunden)', hosts: ['a.localhost'], price: 1 },
        }),
      ]),
    ).toThrow();
  });

  it('refuses a folder name that is not a plain key', () => {
    expect(() => createAuftrittRegistry([source({ key: '../anderswo' })])).toThrow();
  });

  it('refuses two presences that claim the same host', () => {
    expect(() =>
      createAuftrittRegistry([
        source(),
        source({
          key: 'beispiel-doppelt',
          manifest: { brandName: 'Doppelt (erfunden)', hosts: ['BEISPIEL-TEST.localhost'] },
        }),
      ]),
    ).toThrow(/beispiel-doppelt/);
  });

  it.each([
    ['an import of another stylesheet', '@import "https://fonts.example.org/x.css";'],
    ['an external font or image', 'body { background: url(https://cdn.example.org/a.png); }'],
    ['a protocol-relative source', 'body { background: url(//cdn.example.org/a.png); }'],
    ['a data source', "body { background: url('data:image/png;base64,AAAA'); }"],
    // CSS-Maskierungen: `\68` ist ein „h“, `\69` ein „i“. Der Browser liest daraus `http:` und `@import`.
    ['an escaped scheme', 'body { background: url(\\68ttp://cdn.example.org/a.png); }'],
    ['an escaped import', '@\\69mport "fonts.example.org/x.css";'],
    ['any backslash at all', ':root { --marke-zeichen: "\\201C"; }'],
  ])('refuses brand styles with %s', (_case, css) => {
    expect(() => createAuftrittRegistry([source({ markeCss: css })])).toThrow(/beispiel-test/);
  });
});
