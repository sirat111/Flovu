import { archiveMenuItem, setMenuItemAvailability, updateMenuItem } from '@fluvo/core';
import type { Tx } from '@fluvo/db';
import { describe, expect, it } from 'vitest';

// Unmögliche Zweige sind laut (AP-018, Phase 4 Runde 3): Unter der `for update`-Sperre MUSS ein
// bedingtes UPDATE bei beabsichtigter Änderung genau eine Zeile treffen. Trifft es 0, ist eine
// Invariante verletzt → der Befehl wirft (unerwartet), statt still `changed:false` zu liefern und
// damit einen stillen Fehlschlag zu verstecken. Reiner Unit-Test mit gefälschtem `tx`, der die
// Sperr-Lese normal, das bedingte UPDATE aber mit `rowCount 0` beantwortet. Kein Netz, keine DB.

const OWNER = 'user:0a11ce00-0000-4000-8000-000000000001';
const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '33333333-3333-4333-8333-333333333333';
const now = (): Date => new Date('2026-10-06T10:00:00.000Z');

interface FakeResponse {
  readonly rows?: readonly unknown[];
  readonly rowCount?: number;
}

// Minimaler tx-Stub: nur `execute` wird von den Befehlen genutzt; die Antworten kommen der Reihe nach
// aus der Liste. `as unknown as Tx` ist bewusst — ein vollständiges drizzle-Tx nachzubauen ist für
// diesen Invarianten-Test weder nötig noch sinnvoll.
function fakeTx(responses: readonly FakeResponse[]): Tx {
  let i = 0;
  const execute = (): Promise<FakeResponse> =>
    Promise.resolve(responses[i++] ?? { rows: [], rowCount: 0 });
  return { execute } as unknown as Tx;
}

describe('menu commands throw on an impossible zero-row update (invariant under the row lock)', () => {
  it('archiveMenuItem throws when the conditional archive update affects no row', async () => {
    const tx = fakeTx([
      { rows: [{ archived_at: null }], rowCount: 1 }, // SELECT … FOR UPDATE: aktiv
      { rows: [], rowCount: 0 }, // UPDATE … where archived_at is null: 0 Zeilen (unmöglich)
    ]);
    await expect(
      archiveMenuItem(tx, { item_id: ITEM_ID, role: 'owner', actor: OWNER }, { now }),
    ).rejects.toThrow();
  });

  it('setMenuItemAvailability throws when the conditional update affects no row', async () => {
    const tx = fakeTx([
      { rows: [{ available: true }], rowCount: 1 }, // SELECT … FOR UPDATE
      { rows: [], rowCount: 0 }, // UPDATE … where available <> $v: 0 Zeilen (unmöglich)
    ]);
    await expect(
      setMenuItemAvailability(
        tx,
        { item_id: ITEM_ID, available: false, role: 'annahme', actor: OWNER },
        { now },
      ),
    ).rejects.toThrow();
  });

  it('updateMenuItem throws when a conditional price update affects no row', async () => {
    const tx = fakeTx([
      { rows: [{ tax_rate: 'standard', allergens: [] }], rowCount: 1 }, // item FOR UPDATE
      { rows: [{ price_cents: 790 }], rowCount: 1 }, // variant FOR UPDATE
      { rows: [], rowCount: 0 }, // UPDATE price where price_cents = 790: 0 Zeilen (unmöglich)
    ]);
    await expect(
      updateMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          item_id: ITEM_ID,
          variant_prices: [{ variant_id: VARIANT_ID, price_cents: 800 }],
        },
        { now },
      ),
    ).rejects.toThrow();
  });
});
