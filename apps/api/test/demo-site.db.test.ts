import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { PublicMenuSchema, type PublicMenu } from '@fluvo/schemas/site';
import type { DemoUi } from '../demo/demo-fixtures.js';
import { demoSite } from '../demo/demo-site.js';

// Die Vorfuehrung der Website-Karte (ADR 0078) prueft jeden Schritt selbst; hier laeuft sie gegen die Test-Datenbank
// und muss ohne fehlgeschlagene Pruefung durchlaufen. Zusaetzlich wertet der Test die Anfragen des Abschnitts selbst
// aus, damit ein Abschnitt ohne echte Pruefungen nicht gruen wird: zwei Adressen zweier Restaurants, zwei verschiedene
// Karten ohne Ueberschneidung, eine unbekannte Adresse mit der neutralen Antwort ohne Echo, und eine Preisaenderung im
// Inhaber-Bereich, die beim erneuten Abruf erscheint.

const PUBLIC_MENU = '/api/public/menu';
// Preis aendern im Inhaber-Bereich: je Gericht oder je Groesse einer Kategorie.
const PRICE_CHANGE = /^\/api\/menu\/items\/[^/]+\/(?:prices|size-price)$/;
const NEUTRAL_BODY = { error: 'not_found' };
const FULL_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-/;

interface Call {
  readonly method: string;
  readonly path: string;
  readonly host: string | null;
  readonly status: number;
  readonly body: string;
}

interface Run {
  readonly failed: readonly string[];
  readonly output: readonly string[];
  readonly calls: readonly Call[];
}

async function runSection(migrator: DbClient): Promise<Run> {
  const failed: string[] = [];
  const output: string[] = [];
  const calls: Call[] = [];
  const ui: DemoUi = {
    print: (text) => void output.push(text),
    heading: (step, title) => void output.push(`${step}) ${title}`),
    check: (ok, label) => {
      output.push(label);
      if (!ok) failed.push(label);
    },
    expectStatus: async (label, expected, request) => {
      const res = await request();
      const url = new URL(res.raw.req.url ?? '', 'http://demo.invalid');
      calls.push({
        method: res.raw.req.method ?? '',
        path: url.pathname,
        host: url.searchParams.get('host'),
        status: res.statusCode,
        body: res.body,
      });
      if (res.statusCode !== expected) failed.push(label);
      return res;
    },
  };
  await demoSite(migrator, ui);
  return { failed, output, calls };
}

const menuCalls = (run: Run): readonly Call[] =>
  run.calls.filter((call) => call.method === 'GET' && call.path === PUBLIC_MENU);

const itemNames = (menu: PublicMenu): string[] =>
  menu.categories.flatMap((category) => category.items.map((item) => item.name));

const prices = (menu: PublicMenu): number[] =>
  menu.categories.flatMap((category) =>
    category.items.flatMap((item) => item.variants.map((variant) => variant.price_cents)),
  );

describe('demo of the website menu', () => {
  let migrator: DbClient;
  let run: Run;

  beforeAll(async () => {
    migrator = await connectMigrator();
    run = await runSection(migrator);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('runs every step with the expected outcome', () => {
    expect(run.failed).toEqual([]);
    expect(run.output.filter((line) => /^\d+\) /.test(line)).length).toBeGreaterThanOrEqual(1);
  });

  it('shows two different menus for the addresses of two restaurants, each without the other', () => {
    const served = new Map<string, PublicMenu>();
    for (const call of menuCalls(run)) {
      if (call.status !== 200 || call.host === null || served.has(call.host)) continue;
      served.set(call.host, PublicMenuSchema.parse(JSON.parse(call.body)));
    }
    const [first, second] = [...served.entries()];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first === undefined || second === undefined) return;
    const [firstHost, firstMenu] = first;
    const [secondHost, secondMenu] = second;
    expect(firstHost).not.toBe(secondHost);
    expect(itemNames(firstMenu).length).toBeGreaterThan(0);
    expect(itemNames(secondMenu).length).toBeGreaterThan(0);
    for (const name of itemNames(firstMenu)) expect(itemNames(secondMenu)).not.toContain(name);
    for (const name of itemNames(secondMenu)) expect(itemNames(firstMenu)).not.toContain(name);
  });

  it('answers an unknown address with the neutral reply and no echo', () => {
    const unknown = menuCalls(run).filter((call) => call.status === 404);
    expect(unknown.length).toBeGreaterThanOrEqual(1);
    for (const call of unknown) {
      expect(JSON.parse(call.body)).toEqual(NEUTRAL_BODY);
      if (call.host !== null && call.host !== '') expect(call.body).not.toContain(call.host);
    }
  });

  it('shows a price changed in the owner area on the next fetch', () => {
    const changeAt = run.calls.findIndex(
      (call) => call.method === 'POST' && PRICE_CHANGE.test(call.path) && call.status === 200,
    );
    expect(changeAt).toBeGreaterThanOrEqual(0);
    const servedBy = (calls: readonly Call[], host: string): PublicMenu | undefined => {
      const call = calls.find(
        (candidate) =>
          candidate.method === 'GET' &&
          candidate.path === PUBLIC_MENU &&
          candidate.status === 200 &&
          candidate.host === host,
      );
      return call === undefined ? undefined : PublicMenuSchema.parse(JSON.parse(call.body));
    };
    const before = run.calls.slice(0, changeAt);
    const after = run.calls.slice(changeAt + 1);
    const changed = [...new Set(menuCalls(run).map((call) => call.host))].some((host) => {
      if (host === null) return false;
      const old = servedBy(before, host);
      const fresh = servedBy(after, host);
      return (
        old !== undefined && fresh !== undefined && prices(old).join() !== prices(fresh).join()
      );
    });
    expect(changed).toBe(true);
  });

  it('names IDs only shortened', () => {
    expect(run.output.join('\n')).not.toMatch(FULL_UUID);
  });

  // `pnpm demo` setzt die Datenbank vorher zurueck, die Test-Datenbank nicht: Der Abschnitt legt seine Restaurants und
  // Adressen selbst an und stoesst weder mit einem frueheren Lauf noch mit den Adressen der Testdaten zusammen.
  it('runs again in the same database', async () => {
    const again = await runSection(migrator);
    expect(again.failed).toEqual([]);
  });
});
