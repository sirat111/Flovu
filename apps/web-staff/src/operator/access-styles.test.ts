import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Darstellung im Betreiber-Zugriff (ADR 0075), die jsdom nicht rechnet: Die Regeln hängen an Klassen und Attributen,
// die die Komponenten setzen; geprüft wird, dass es sie gibt. Kommentare zählen nicht.

function css(path: string): string {
  return readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );
}

// Inhalt aller Blöcke einer At-Regel, bis zur passenden schließenden Klammer.
function blocksOf(source: string, atRule: string): string[] {
  const blocks: string[] = [];
  let from = source.indexOf(atRule);
  while (from >= 0) {
    const open = source.indexOf('{', from);
    let depth = 1;
    let at = open + 1;
    while (depth > 0 && at < source.length) {
      if (source[at] === '{') depth += 1;
      if (source[at] === '}') depth -= 1;
      at += 1;
    }
    blocks.push(source.slice(open + 1, at - 1));
    from = source.indexOf(atRule, at);
  }
  return blocks;
}

// Die Deklarationen der Regel, deren Selektorliste `selector` enthält.
function declarationsFor(source: string, selector: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = (match[1] ?? '').split(',').map((part) => part.trim().replace(/\s+/g, ' '));
    if (selectors.includes(selector)) found.push(match[2] ?? '');
  }
  return found;
}

describe('Betreiber-Zugriff: Darstellung', () => {
  it('zeigt den Grund einer gewollten Sperre in der Farbe des Hinweises, nicht in der des Fehlers', () => {
    const base = css('../../../../docs/konzept/oberflaechen/design-system/bausteine.css');

    const rules = declarationsFor(base, '.blocked.blocked--info').join(' ');

    expect(rules).toMatch(/color:\s*var\(--color-info\)/);
  });

  it('lässt die gesperrte Summenzeile keine Preisänderung versprechen und stellt den Grund an sie', () => {
    const base = css('../../../../docs/konzept/oberflaechen/design-system/bausteine.css');
    const rulesOf = (selector: string) => declarationsFor(base, selector).join(' ');

    expect(rulesOf(".sum__tap[aria-disabled='true']")).toMatch(/cursor:\s*default/);
    expect(rulesOf(".sum__tap[aria-disabled='true']:hover")).toMatch(/background:\s*none/);
    expect(rulesOf('.sum__tap + .blocked')).toMatch(/grid-column:\s*1 \/ -1/);
  });

  it('stellt den Grund eng über die einzelne gesperrte Handlung', () => {
    const rules = declarationsFor(css('../styles.css'), '.access-lock').join(' ');

    expect(rules).toMatch(/display:\s*grid/);
    expect(rules).toMatch(/gap:\s*var\(--space-2\)/);
  });

  it('zeigt das laufende „Zugriff beenden“ im Kontrastdesign in der Systemfarbe für Gesperrtes', () => {
    const forced = blocksOf(css('../styles.css'), '@media (forced-colors: active)').join('\n');

    const rules = declarationsFor(forced, ".access-bar .btn[aria-busy='true']");

    expect(rules.join(' ')).toMatch(/color:\s*GrayText/);
  });

  it('zeigt schreibgeschützte Felder der Feiertage wie die in Blättern', () => {
    const holidays = css('../owner/owner-offer-holidays.css');

    const rules = declarationsFor(
      holidays,
      '.owner-page .owner-offer-holidays .field__input[readonly]',
    ).join(' ');

    expect(rules).toMatch(/border-style:\s*dashed/);
    expect(rules).toMatch(/background:\s*var\(--color-surface-2\)/);
  });

  it('zeigt gesperrte Knöpfe im Kopf im Kontrastdesign in der Systemfarbe für Gesperrtes', () => {
    const forced = blocksOf(css('../styles.css'), '@media (forced-colors: active)').join('\n');

    const rules = declarationsFor(forced, ".top .btn[aria-disabled='true']");

    expect(rules.join(' ')).toMatch(/color:\s*GrayText/);
  });

  // Der Grund im Kopf eines Blatts: Wo das Blatt die volle Breite hat, verdeckt es den Seitentitel mit dem Grund; dort steht er sichtbar,
  // sonst nur für Vorleser — im Baum bleibt er immer, denn gesperrte Elemente im Blatt verweisen auf ihn.
  it('blendet den Grund im Kopf eines Blatts aus, solange das Blatt den Seitentitel nicht verdeckt', () => {
    const styles = css('../styles.css');
    const outside = styles.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');

    const rules = declarationsFor(outside, '.sheet__access').join(' ');

    expect(rules).toMatch(/position:\s*absolute/);
    expect(rules).toMatch(/clip:\s*rect\(0 0 0 0\)/);
    expect(rules).not.toMatch(/display:\s*none/);
    expect(rules).not.toMatch(/visibility:\s*hidden/);
  });

  it('zeigt den Grund im Kopf eines Blatts, wenn das Blatt so breit ist wie der Bildschirm', () => {
    const width = /--sheet-width:\s*(\d+px)/.exec(
      css('../../../../docs/konzept/oberflaechen/design-system/tokens.css'),
    )?.[1];
    expect(width).toBeDefined();
    const narrow = blocksOf(css('../styles.css'), `@media (max-width: ${width ?? ''})`).join('\n');

    const rules = declarationsFor(narrow, '.sheet__access').join(' ');

    expect(rules).toMatch(/position:\s*static/);
    expect(rules).toMatch(/clip:\s*auto/);
    expect(rules).toMatch(/width:\s*auto/);
    expect(rules).toMatch(/height:\s*auto/);
  });
});
