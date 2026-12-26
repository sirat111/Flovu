import { randomUUID } from 'node:crypto';
import { withTenant } from '@fluvo/db';
import {
  appendPriceListVersion,
  findPriceListVersionOn,
  latestPriceListVersionId,
  listPriceListVersions,
  type OperatorTx,
  sql,
  withOperator,
} from '@fluvo/db/operator';
import type { PriceListTerms, StoredPriceListVersion } from '@fluvo/schemas';
import type { DemoUi } from './demo-fixtures.js';
import {
  bySqlState,
  createDemoOperatorAccount,
  expectRefused,
  expectValue,
  NO_RIGHT,
  operatorDemoReady,
} from './demo-operator-support.js';

// Vorfuehrung der Preisliste des Betreiber-Bereichs (ADR 0069): Fassungen mit „gueltig ab“, die gueltige am Stichtag,
// genau ein Protokolleintrag je Fassung, Aendern und Loeschen unmoeglich, das Restaurant-Programm sieht nichts. Betraege
// und Satz sind erfunden. Eine Fassung laesst sich nie loeschen; deshalb laufen die angelegten in einer Transaktion, die
// am Ende verworfen wird, und ihre Tage liegen weit hinter jeder echten Preisliste.

const FIRST_DAY = '2099-03-01';
const SECOND_DAY = '2099-06-01';

const invented = (validFrom: string, base: number): PriceListTerms => ({
  valid_from: validFrom,
  commission_rate_bp: 123,
  setup_fee_cents: 9999,
  module_prices_cents: {
    base,
    kitchen: 2222,
    kitchen_station: 333,
    driver: 4444,
    website: 5555,
    phone_ai: 0,
    whatsapp: 0,
  },
});

const germanDay = (date: string): string => date.split('-').reverse().join('.');

// Verwirft die Transaktion der Vorfuehrung, ohne als Fehler zu gelten.
class DiscardDemo extends Error {}

async function auditCount(tx: OperatorTx, accountId: string): Promise<number> {
  const result = await tx.execute<{ seq: unknown }>(
    sql`select seq from operator_audit_log
         where account_id = ${accountId} and action = 'operator.price_list_versioned'`,
  );
  return result.rows.length;
}

async function showVersions(tx: OperatorTx, ui: DemoUi, accountId: string): Promise<void> {
  const names = new Map<string, string>();
  const nameOf = (version: StoredPriceListVersion | null): string =>
    (version === null ? undefined : names.get(version.id)) ?? 'keine der beiden';
  const append = async (name: string, terms: PriceListTerms): Promise<StoredPriceListVersion> => {
    const expectedVersionId = await latestPriceListVersionId(tx);
    const result = await appendPriceListVersion(tx, { terms, accountId, expectedVersionId });
    if (!result.ok)
      throw new Error('Demo: Die Preisliste hat sich während der Vorführung geändert.');
    const { version } = result;
    names.set(version.id, name);
    return version;
  };
  const expectOn = async (date: string, expected: string): Promise<void> =>
    expectValue(
      ui,
      `Am ${germanDay(date)} gilt`,
      expected,
      nameOf(await findPriceListVersionOn(tx, date)),
    );

  ui.heading(
    73,
    'Preisliste: zwei Fassungen, je Stichtag gilt genau eine',
    `Fassung A gilt ab ${germanDay(FIRST_DAY)}, Fassung B ab ${germanDay(SECOND_DAY)}; alle Beträge sind erfunden.`,
  );
  const first = await append('Fassung A', invented(FIRST_DAY, 1111));
  await append('Fassung B', invented(SECOND_DAY, 2222));
  await expectOn('2099-02-28', 'keine der beiden');
  await expectOn(FIRST_DAY, 'Fassung A');
  await expectOn('2099-05-31', 'Fassung A');
  await expectOn(SECOND_DAY, 'Fassung B');

  ui.heading(
    74,
    'Berichtigen: neue Fassung mit demselben Datum',
    'Die zuletzt angelegte gilt; die alte bleibt mit ihren Beträgen stehen.',
  );
  await append('Fassung A, berichtigt', invented(FIRST_DAY, 1212));
  await expectOn(FIRST_DAY, 'Fassung A, berichtigt');
  const kept = (await listPriceListVersions(tx)).find((version) => version.id === first.id);
  expectValue(
    ui,
    'Basis-Preis der alten Fassung A, in Cent',
    '1111',
    String(kept?.module_prices_cents.base ?? 'nicht gefunden'),
  );
  expectValue(
    ui,
    'Protokolleinträge für drei Fassungen',
    '3',
    String(await auditCount(tx, accountId)),
  );
  const outdated = await appendPriceListVersion(tx, {
    terms: invented(FIRST_DAY, 1111),
    accountId,
    expectedVersionId: first.id,
  });
  expectValue(
    ui,
    'Zweites Fenster auf altem Stand',
    'abgelehnt',
    outdated.ok ? 'angelegt' : 'abgelehnt',
  );
}

export async function demoOperatorPriceList(ui: DemoUi): Promise<void> {
  if (!operatorDemoReady(ui, 'Preisliste')) return;

  const accountId = await createDemoOperatorAccount('preisliste');
  ui.check(accountId !== undefined, 'Erfundenes Betreiber-Konto angelegt');
  if (accountId === undefined) return;
  await withOperator(async (tx) => {
    await showVersions(tx, ui, accountId);
    throw new DiscardDemo();
  }).catch((error: unknown) => {
    if (!(error instanceof DiscardDemo)) throw error;
  });
  expectValue(
    ui,
    'Vorführung verworfen, Protokolleinträge danach',
    '0',
    String(await withOperator((tx) => auditCount(tx, accountId))),
  );

  ui.heading(
    75,
    'Eine Fassung ist unveränderlich, und das Restaurant-Programm sieht keine',
    'Beides weist die Datenbank ab, unabhängig vom Programm.',
  );
  await expectRefused(
    ui,
    'Betreiber ändert eine Fassung',
    () =>
      withOperator((tx) =>
        tx.execute(sql`update operator_price_list_versions set base_price_cents = 1`),
      ),
    bySqlState(NO_RIGHT),
  );
  await expectRefused(
    ui,
    'Betreiber löscht eine Fassung',
    () => withOperator((tx) => tx.execute(sql`delete from operator_price_list_versions`)),
    bySqlState(NO_RIGHT),
  );
  await expectRefused(
    ui,
    'Restaurant-Programm liest die Preisliste',
    () =>
      withTenant(randomUUID(), (tx) =>
        tx.execute(sql`select id from operator_price_list_versions`),
      ),
    bySqlState(NO_RIGHT),
  );
}
