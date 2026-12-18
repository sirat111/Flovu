import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Klingelt es, muss sich der Ton auch aus einer modalen Ebene heraus anhalten lassen (WCAG 1.4.2); alles dahinter ist
// inert. Jede Ebene der Annahme trägt deshalb den einen Baustein `SheetLiveNote`, auch eine neue;
// `SheetHead` bringt ihn mit.

const srcDir = fileURLToPath(new URL('../src', import.meta.url));

// Der Inhaber-Bereich ist eine eigene Hülle ohne Live-Meldung.
const sources = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
  .map((path) => path.replaceAll('\\', '/'))
  .filter((path) => path.endsWith('.tsx') && !path.includes('.test') && !path.startsWith('owner/'))
  .map((path) => ({ path, code: readFileSync(`${srcDir}/${path}`, 'utf8') }));

const layers = sources.filter(({ code }) =>
  /^\s*role="(alert)?dialog"$|<\w+[^>]*role="(alert)?dialog"/m.test(code),
);

describe('Live-Hinweis in modalen Ebenen', () => {
  it('findet die Ebenen der Annahme', () => {
    expect(layers.map(({ path }) => path)).toEqual(
      expect.arrayContaining([
        'amend/ReprintNoticeDialog.tsx',
        'callbacks/CallbackSheet.tsx',
        'new-order/ConfirmSheet.tsx',
        'new-order/ManualTotalSheet.tsx',
        'new-order/PositionSheet.tsx',
        'orders/AddressSheet.tsx',
        'orders/CancelSheet.tsx',
        'orders/ConfirmAdvanceDialog.tsx',
        'orders/NoteSheet.tsx',
        'orders/OrderDetailSheet.tsx',
        'orders/TimeSheet.tsx',
        'today/TodaySheet.tsx',
      ]),
    );
  });

  it.each([...layers.map(({ path }) => path), 'amend/AmendPage.tsx'])('%s trägt ihn', (path) => {
    const code = sources.find((source) => source.path === path)?.code;
    expect(code?.match(/<(SheetLiveNote|SheetHead)\s/g)).toHaveLength(1);
  });
});
