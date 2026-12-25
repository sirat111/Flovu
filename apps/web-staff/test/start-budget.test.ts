import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startScriptFindings } from './start-budget';

// Zufall lässt sich nicht verdichten: So ist die verdichtete Größe im Test vorhersagbar.
const incompressible = (bytes: number) => randomBytes(bytes);

describe('startScriptFindings', () => {
  let dist = '';

  beforeEach(() => {
    dist = mkdtempSync(join(tmpdir(), 'flovu-start-budget-'));
    mkdirSync(join(dist, 'assets'));
  });
  afterEach(() => {
    rmSync(dist, { recursive: true, force: true });
  });

  const html = (head: string) =>
    writeFileSync(join(dist, 'index.html'), `<!doctype html><head>${head}</head>`);
  const part = (name: string, bytes: number) =>
    writeFileSync(join(dist, 'assets', name), incompressible(bytes));
  const SCRIPT = '<script type="module" crossorigin src="/assets/index-a1.js"></script>';

  it('ist still, solange die Startdatei darunter bleibt', () => {
    html(SCRIPT);
    part('index-a1.js', 900);
    expect(startScriptFindings(dist, 1_000)).toEqual([]);
  });

  it('meldet eine zu große Startdatei mit Größe, Grenze und Namen', () => {
    html(SCRIPT);
    part('index-a1.js', 2_000);
    expect(startScriptFindings(dist, 1_000)).toEqual([
      expect.stringMatching(
        /^Start der App: 2,0 kB verdichtet, Grenze 1,0 kB \(assets\/index-a1\.js\)/,
      ),
    ]);
  });

  it('zählt mit, was der Browser zum Start gleich mitlädt', () => {
    html(`${SCRIPT}<link rel="modulepreload" crossorigin href="/assets/vendor-b2.js">`);
    part('index-a1.js', 600);
    part('vendor-b2.js', 600);
    expect(startScriptFindings(dist, 1_000)).toEqual([
      expect.stringContaining('(assets/index-a1.js, assets/vendor-b2.js)'),
    ]);
  });

  it('zählt nachgeladene Teile und Stylesheets nicht mit', () => {
    html(`${SCRIPT}<link rel="stylesheet" crossorigin href="/assets/index-c3.css">`);
    part('index-a1.js', 900);
    part('index-c3.css', 5_000);
    part('order-pages-d4.js', 5_000);
    expect(startScriptFindings(dist, 1_000)).toEqual([]);
  });

  it('eine Startseite ohne Startdatei ist ein Befund, kein stilles Grün', () => {
    html('');
    expect(startScriptFindings(dist, 1_000)).toEqual([
      'Start der App: index.html nennt keine Startdatei',
    ]);
  });
});
