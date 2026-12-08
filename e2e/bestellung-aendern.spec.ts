import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Cookie, type Locator, type Page } from '@playwright/test';

// Bestellung ändern im echten Browser gegen den echten Server (FA-11, ADR 0022): aus dem Detailblatt der
// Übersicht in die eigene Ansicht, Summe nur vom Server, genau eine Fassung auch nach verlorener Antwort und
// Doppeltipp (ADR 0043). Jeder Fall legt seine Bestellung selbst über die Route an, damit er nicht von
// einem anderen abhängt. Erfundene Testdaten; keine festen Wartezeiten.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
// Aus `pnpm seed`: Zone Teststadt/Mitte (Gebühr 2,50 €), Zone Altdorf (Gebühr 3,50 €).
const POSTAL_MIDDLE = '99910';
// Der Eintrag der Zonenauswahl: Name, PLZ dahinter (ADR 0053).
const PLACE_NORTH = 'Altdorf (erfunden) · 99911';

interface SeedData {
  readonly deviceCode: string;
  readonly displayName: string;
  readonly pin: string;
}

function seedAndRead(): SeedData {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trimEnd());
  let displayName: string | undefined;
  let pin: string | undefined;
  for (const line of lines) {
    const match = /^(.*\S)\s{2,}annahme\s+PIN\s+(\d{4,6})$/.exec(line.trim());
    if (match?.[1] === undefined || match[2] === undefined) continue;
    displayName = match[1];
    pin = match[2];
    break;
  }
  const code = [...lines].reverse().find((line) => /^[A-Za-z0-9_-]{32,}$/.test(line.trim()));
  if (code === undefined || displayName === undefined || pin === undefined) {
    throw new Error('Seed-Ausgabe nicht lesbar');
  }
  return { deviceCode: code.trim(), displayName, pin };
}

// Sitzung des ersten Anmeldens dieser Datei: Jedes neue Anmelden liefe in die Anmelde-Drossel (ADR 0036).
let sessionCookies: Cookie[] | undefined;

async function signIn(page: Page, data: SeedData): Promise<void> {
  if (sessionCookies !== undefined) {
    await page.context().addCookies(sessionCookies);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    return;
  }
  await page.goto('/');
  await page.getByRole('textbox').fill(data.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await page
    .getByRole('button', { name: new RegExp(data.displayName.replace(/[()]/g, '\\$&'), 'i') })
    .click();
  for (const digit of data.pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
  sessionCookies = await page.context().cookies();
}

// Nur die Felder, die die Fälle lesen. Die Spezifikationen hängen nicht an `@fluvo/schemas`; die Antworten prüft
// schon der Server gegen sein Schema, die Annahme hier ist also nur die Form der Route.
interface Menu {
  readonly categories: readonly {
    readonly items: readonly {
      readonly id: string;
      readonly name: string;
      readonly variants: readonly { readonly id: string; readonly name: string }[];
    }[];
  }[];
}

interface Detail {
  readonly order_type: string;
  readonly status: string;
  readonly current_revision: number;
  readonly subtotal_cents: number;
  readonly total_cents: number;
  readonly positions: readonly { readonly item_name: string }[];
  readonly delivery: { readonly fee_cents: number } | null;
  readonly customer: {
    readonly note: string | null;
    readonly address: {
      readonly street: string | null;
      readonly house_number: string | null;
      readonly postal_code: string;
    } | null;
  } | null;
}

interface History {
  readonly entries: readonly { readonly type: string }[];
}

async function getJson<T>(page: Page, path: string): Promise<T> {
  const response = await page.request.get(path);
  expect(response.status()).toBe(200);
  // Form siehe oben.
  return (await response.json()) as T;
}

interface Created {
  readonly id: string;
  readonly orderNumber: string;
  readonly name: string;
}

// Legt eine Bestellung über die Route an, in der Sitzung des Browsers.
async function createOrder(
  page: Page,
  type: 'delivery' | 'pickup',
  extra: Record<string, unknown> = {},
): Promise<Created> {
  const menu = await getJson<Menu>(page, '/api/menu');
  const item = menu.categories
    .flatMap((category) => category.items)
    .find((candidate) => candidate.name.startsWith('Pizza Funghi'));
  const variant = item?.variants.find((candidate) => candidate.name === 'groß');
  if (item === undefined || variant === undefined) throw new Error('Pizza Funghi fehlt');
  const name = `Ändern ${randomUUID().slice(0, 8)} (erfunden)`;
  const response = await page.request.post('/api/orders', {
    data: {
      order_type: type,
      idempotency_key: randomUUID(),
      contact_name: name,
      contact_phone: '+49 30 23125 714',
      items: [{ item_id: item.id, variant_id: variant.id, quantity: 2 }],
      ...(type === 'delivery'
        ? {
            delivery_address: {
              street: 'Lindenweg (erfunden)',
              house_number: '7',
              postal_code: POSTAL_MIDDLE,
            },
          }
        : {}),
      ...extra,
    },
  });
  expect(response.status()).toBe(201);
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null) throw new Error('Antwort ohne Inhalt');
  const id: unknown = Reflect.get(body, 'order_id');
  const orderNumber: unknown = Reflect.get(body, 'order_number');
  if (typeof id !== 'string' || typeof orderNumber !== 'string')
    throw new Error('Antwort unlesbar');
  return { id, orderNumber, name };
}

function detailOf(page: Page, id: string): Promise<Detail> {
  return getJson<Detail>(page, `/api/orders/${id}`);
}

async function amendedCount(page: Page, id: string): Promise<number> {
  const history = await getJson<History>(page, `/api/orders/${id}/history`);
  return history.entries.filter((entry) => entry.type === 'order.amended').length;
}

async function openDetail(page: Page, order: Created): Promise<Locator> {
  await page.goto(`/?order=${order.id}`);
  const dialog = page.getByRole('dialog', { name: `Bestellung ${order.orderNumber}` });
  await expect(dialog.getByRole('list', { name: 'Positionen' })).toBeVisible();
  return dialog;
}

async function openAmend(page: Page, order: Created): Promise<Locator> {
  const dialog = await openDetail(page, order);
  await dialog.getByRole('button', { name: 'Ändern', exact: true }).click();
  const heading = page.getByRole('heading', { name: `Bestellung ${order.orderNumber} ändern` });
  await expect(heading).toBeFocused();
  const view = page.getByRole('region', { name: `Bestellung ${order.orderNumber} ändern` });
  await expect(view.getByRole('list', { name: 'Positionen' })).toBeVisible();
  return view;
}

function save(view: Locator): Locator {
  return view.getByRole('button', { name: 'Änderung speichern' });
}

async function noOverflow(page: Page): Promise<void> {
  const overflow = await page
    .locator('.amend')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('Annahme · Bestellung ändern', () => {
  let seed: SeedData;

  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Vorführung: Gericht tauschen, Summe vom Server, Verlauf zeigt die neue Fassung', async ({
    page,
  }) => {
    await signIn(page, seed);
    const order = await createOrder(page, 'delivery');
    const before = await detailOf(page, order.id);
    const view = await openAmend(page, order);

    // Vor der Änderung sperrt „nichts geändert“; die Summe steht aus der Vorschau da.
    await expect(view.getByText('Noch nichts geändert.')).toBeVisible();
    await expect(save(view)).toHaveAttribute('aria-disabled', 'true');
    await expect(view.getByText(/Kontakt hier nur zum Lesen/)).toBeVisible();

    // Tauschen: die alte Position raus, Spaghetti aus der Suche rein.
    await view.getByRole('button', { name: 'Eins weniger' }).click();
    await view.getByRole('button', { name: 'Entfernen' }).click();
    await expect(
      view.getByText('Keine Position mehr. Ganz absagen', { exact: false }).first(),
    ).toBeVisible();
    const previewAnswer = page.waitForResponse(
      (response) => response.url().endsWith('/api/orders/preview') && response.status() === 200,
    );
    await view
      .getByRole('searchbox')
      .or(view.getByLabel('Artikel · Nummer oder Name'))
      .first()
      .fill('Spaghetti');
    await view.getByRole('button', { name: /Spaghetti Bolognese.*aufnehmen/ }).click();
    await previewAnswer;

    await expect(view.getByText('Neue Summe', { exact: true })).toBeVisible();
    await expect(save(view)).not.toHaveAttribute('aria-disabled', 'true');
    await save(view).click();

    const done = page.getByRole('heading', { name: `Bestellung ${order.orderNumber} geändert` });
    await expect(done).toBeFocused();
    await expect(page.getByText(/Summe .* → /)).toBeVisible();
    const after = await detailOf(page, order.id);
    expect(after.current_revision).toBe(2);
    expect(after.status).toBe('received');
    expect(after.total_cents).not.toBe(before.total_cents);
    expect(after.positions.map((position) => position.item_name)).toEqual([
      'Spaghetti Bolognese (erfunden)',
    ]);
    await page.getByRole('button', { name: 'Fertig' }).click();
    await expect(page.getByText(`Bestellung ${order.orderNumber} geändert.`)).toBeVisible();

    // Auf „Heute“: die Zeile trägt den neuen Betrag, der Verlauf den Schritt.
    await page
      .getByRole('dialog', { name: `Bestellung ${order.orderNumber}` })
      .getByRole('button', { name: 'Schließen' })
      .click();
    await page.getByRole('link', { name: 'Heute', exact: true }).click();
    const row = page.getByRole('table').getByRole('row').filter({ hasText: order.name });
    await row.getByText(order.name).click();
    const sheet = page.getByRole('dialog', { name: `Bestellung ${order.orderNumber}` });
    await expect(
      sheet.getByRole('region', { name: 'Verlauf' }).getByText('Geändert (Fassung 2)'),
    ).toBeVisible();
  });

  test('Verlorene Antwort: gesperrt, „Erneut versuchen“ mit demselben Body, genau eine Fassung', async ({
    page,
  }) => {
    await signIn(page, seed);
    const order = await createOrder(page, 'delivery');
    const bodies: string[] = [];
    let dropped = false;
    await page.route(
      (url) => url.pathname === `/api/orders/${order.id}/amend`,
      async (route) => {
        bodies.push(route.request().postData() ?? '');
        if (dropped) {
          await route.continue();
          return;
        }
        dropped = true;
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        await route.abort('failed');
      },
    );
    const view = await openAmend(page, order);
    await view.getByRole('button', { name: 'Eins mehr' }).click();
    await expect(save(view)).not.toHaveAttribute('aria-disabled', 'true');
    await save(view).click();

    const retry = view.getByRole('button', { name: 'Erneut versuchen' });
    await expect(retry).toBeVisible();
    await expect(view.getByText('Unklar, ob die Änderung gespeichert ist')).toBeVisible();
    // Gesperrt: die Menge lässt sich nicht weiter ändern.
    await view.getByRole('button', { name: 'Eins mehr' }).click();
    await expect(view.locator('.qty__n')).toHaveText('3');
    await retry.click();

    await expect(
      page.getByRole('heading', { name: `Bestellung ${order.orderNumber} geändert` }),
    ).toBeVisible();
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toBe(bodies[0]);
    expect(await amendedCount(page, order.id)).toBe(1);
    expect((await detailOf(page, order.id)).current_revision).toBe(2);
  });

  test('Zwei Geräte: Das zweite überschreibt nichts still, sein Zettel bleibt, bis es neu lädt', async ({
    page,
  }) => {
    await signIn(page, seed);
    const order = await createOrder(page, 'delivery');
    const view = await openAmend(page, order);
    await view.getByRole('button', { name: 'Eins mehr' }).click();
    await expect(save(view)).not.toHaveAttribute('aria-disabled', 'true');

    // Das andere Tablet speichert auf derselben Fassung, mit einem Stück weniger.
    const menu = await getJson<Menu>(page, '/api/menu');
    const item = menu.categories
      .flatMap((category) => category.items)
      .find((candidate) => candidate.name.startsWith('Pizza Funghi'));
    const variant = item?.variants.find((candidate) => candidate.name === 'groß');
    if (item === undefined || variant === undefined) throw new Error('Pizza Funghi fehlt');
    const other = await page.request.post(`/api/orders/${order.id}/amend`, {
      data: {
        idempotency_key: randomUUID(),
        expected_revision: 1,
        items: [{ item_id: item.id, variant_id: variant.id, quantity: 1 }],
      },
    });
    expect(other.status()).toBe(200);
    const theirs = await detailOf(page, order.id);

    await save(view).click();

    await expect(view.getByText('Die Bestellung wurde inzwischen geändert')).toBeVisible();
    await expect(view.locator('.qty__n')).toHaveText('3');
    let current = await detailOf(page, order.id);
    expect(current.current_revision).toBe(2);
    expect(current.total_cents).toBe(theirs.total_cents);

    await view.getByRole('button', { name: 'Aktuellen Stand laden' }).click();
    await expect(view.locator('.qty__n')).toHaveText('1');
    await view.getByRole('button', { name: 'Eins mehr' }).click();
    await expect(save(view)).not.toHaveAttribute('aria-disabled', 'true');
    await save(view).click();

    await expect(
      page.getByRole('heading', { name: `Bestellung ${order.orderNumber} geändert` }),
    ).toBeVisible();
    current = await detailOf(page, order.id);
    expect(current.current_revision).toBe(3);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`Gewählter Schritt: Häkchen, fett und Rand in Textfarbe (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      const order = await createOrder(page, 'delivery');
      const view = await openAmend(page, order);
      const chosen = view.getByRole('tab', { name: /Artikel/ });
      const other = view.getByRole('tab', { name: /Adresse/ });

      await expect(chosen.locator('svg')).toHaveCount(1);
      await expect(other.locator('svg')).toHaveCount(0);
      const style = (tab: Locator) =>
        tab.evaluate((element) => {
          const computed = getComputedStyle(element);
          return { weight: Number(computed.fontWeight), shadow: computed.boxShadow };
        });
      const ink = await page.evaluate(() => {
        const probe = document.createElement('i');
        probe.style.color = 'var(--color-ink)';
        document.body.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      });
      const chosenStyle = await style(chosen);
      const otherStyle = await style(other);
      expect(chosenStyle.weight).toBeGreaterThanOrEqual(700);
      expect(chosenStyle.shadow).toContain(ink);
      expect(otherStyle.shadow).not.toContain(ink);
    });
  }

  test('Doppeltipp: genau eine Fassung', async ({ page }) => {
    await signIn(page, seed);
    const order = await createOrder(page, 'delivery');
    const view = await openAmend(page, order);
    await view.getByRole('button', { name: 'Eins mehr' }).click();
    await expect(save(view)).not.toHaveAttribute('aria-disabled', 'true');

    await save(view).dblclick();

    await expect(
      page.getByRole('heading', { name: `Bestellung ${order.orderNumber} geändert` }),
    ).toBeVisible();
    expect(await amendedCount(page, order.id)).toBe(1);
  });

  test('Bestellart: Lieferung zu Abholung nimmt die Gebühr weg', async ({ page }) => {
    await signIn(page, seed);
    const order = await createOrder(page, 'delivery');
    const before = await detailOf(page, order.id);
    const view = await openAmend(page, order);

    await view.getByRole('button', { name: 'Abholung' }).click();
    await expect(view.getByRole('tab', { name: /Adresse/ })).toHaveCount(0);
    await expect(save(view)).not.toHaveAttribute('aria-disabled', 'true');
    await save(view).click();

    await expect(
      page.getByRole('heading', { name: `Bestellung ${order.orderNumber} geändert` }),
    ).toBeVisible();
    const after = await detailOf(page, order.id);
    expect(after.order_type).toBe('pickup');
    expect(after.total_cents).toBe(before.subtotal_cents);
  });

  test('Abholung zu Lieferung führt zur Adresse; außerhalb nichts Stilles', async ({ page }) => {
    await signIn(page, seed);
    const order = await createOrder(page, 'pickup');
    const view = await openAmend(page, order);

    await view.getByRole('button', { name: 'Lieferung' }).click();
    await view.getByRole('button', { name: /Weiter/ }).click();
    await expect(view.getByRole('heading', { name: 'Adresse für die Lieferung' })).toBeVisible();
    await expect(save(view)).toHaveAttribute('aria-disabled', 'true');

    await view.getByRole('combobox', { name: 'Straße' }).fill('Neuer Weg (erfunden)');
    await view.getByRole('textbox', { name: 'Hausnummer' }).fill('5');
    await view.getByLabel('Zone', { exact: true }).selectOption({ label: PLACE_NORTH });
    await expect(save(view)).not.toHaveAttribute('aria-disabled', 'true');
    await save(view).click();

    await expect(
      page.getByRole('heading', { name: `Bestellung ${order.orderNumber} geändert` }),
    ).toBeVisible();
    const after = await detailOf(page, order.id);
    expect(after.order_type).toBe('delivery');
    expect(after.delivery?.fee_cents).toBe(350);
    expect(after.customer?.address).toMatchObject({
      street: 'Neuer Weg (erfunden)',
      house_number: '5',
      postal_code: '99911',
    });
  });

  test('Adresse ändern: neuer Ort, neue Zone und Gebühr, neu markiert', async ({ page }) => {
    await signIn(page, seed);
    const order = await createOrder(page, 'delivery');
    const view = await openAmend(page, order);

    await view.getByRole('button', { name: 'Ändern: Adresse' }).click();
    await expect(view.getByRole('heading', { name: 'Adresse ändern' })).toBeVisible();
    await view.getByLabel('Zone', { exact: true }).selectOption({ label: PLACE_NORTH });
    await expect(view.getByText('neu', { exact: true })).toBeVisible();
    await expect(save(view)).not.toHaveAttribute('aria-disabled', 'true');
    await save(view).click();

    await expect(
      page.getByRole('heading', { name: `Bestellung ${order.orderNumber} geändert` }),
    ).toBeVisible();
    const after = await detailOf(page, order.id);
    expect(after.delivery?.fee_cents).toBe(350);
    expect(after.customer?.address?.postal_code).toBe('99911');
    // Keine Adresse im Verlauf.
    const history = await (await page.request.get(`/api/orders/${order.id}/history`)).text();
    expect(history).not.toContain('Lindenweg');
  });

  test('Gesamtpreis von Hand: Die Ansicht sagt vorher, dass er entfällt', async ({ page }) => {
    await signIn(page, seed);
    const order = await createOrder(page, 'delivery', { manual_total_cents: 1000 });
    const view = await openAmend(page, order);

    await expect(view.getByText(/Gesamtpreis von Hand .* entfällt/)).toBeVisible();
    await expect(view.getByRole('button', { name: /Gesamtpreis ändern/ })).toHaveCount(0);
  });

  test('Notiz ändern: ohne Fassung, im Verlauf nur der Schritt', async ({ page }) => {
    await signIn(page, seed);
    const order = await createOrder(page, 'delivery', { note: 'Alte Notiz (erfunden)' });
    const dialog = await openDetail(page, order);

    await dialog.getByRole('button', { name: 'Notiz ändern' }).click();
    const sheet = page.getByRole('dialog', { name: 'Notiz ändern' });
    const field = sheet.getByRole('textbox', { name: /Notiz/ });
    await expect(field).toHaveValue('Alte Notiz (erfunden)');
    await field.fill('Neue Notiz (erfunden)');
    await sheet.getByRole('button', { name: 'Notiz speichern' }).click();

    await expect(sheet).toHaveCount(0);
    await expect(dialog.getByText('Neue Notiz (erfunden)')).toBeVisible();
    const after = await detailOf(page, order.id);
    expect(after.current_revision).toBe(1);
    expect(after.customer?.note).toBe('Neue Notiz (erfunden)');
    const history = await (await page.request.get(`/api/orders/${order.id}/history`)).text();
    expect(history).toContain('order.note_changed');
    expect(history).not.toContain('Notiz (erfunden)');
  });

  for (const width of [1280, 360]) {
    test(`Logo bei ${width} px: mit Änderung erst die Rückfrage, nach „Verwerfen“ die Wahl`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await signIn(page, seed);
      const order = await createOrder(page, 'delivery');
      const view = await openAmend(page, order);
      const logo = view.getByRole('button', { name: /Zur Bereichswahl/ });
      await expect(logo).toBeVisible();
      const box = await logo.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await noOverflow(page);

      await view.getByRole('button', { name: 'Eins mehr' }).click();
      await logo.click();
      const sheet = page.getByRole('dialog', { name: 'Änderung verwerfen?' });
      await sheet.getByRole('button', { name: 'Weiter ändern' }).click();
      await expect(sheet).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toHaveCount(0);

      await logo.click();
      await sheet.getByRole('button', { name: 'Verwerfen' }).click();

      await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();
      expect((await detailOf(page, order.id)).current_revision).toBe(1);

      await page.getByRole('button', { name: /^Annahme/ }).click();
      await expect(
        page.getByRole('dialog', { name: `Bestellung ${order.orderNumber}` }),
      ).toBeVisible();
    });
  }

  test('Logo ohne Änderung führt gleich zur Wahl', async ({ page }) => {
    await signIn(page, seed);
    const order = await createOrder(page, 'delivery');
    const view = await openAmend(page, order);

    await view.getByRole('button', { name: /Zur Bereichswahl/ }).click();

    await expect(page.getByRole('dialog', { name: 'Änderung verwerfen?' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();
  });

  test('Abbrechen nach einer Änderung fragt nach; die Bestellung bleibt', async ({ page }) => {
    await signIn(page, seed);
    const order = await createOrder(page, 'delivery');
    const view = await openAmend(page, order);
    await view.getByRole('button', { name: 'Eins mehr' }).click();

    await view.getByRole('button', { name: 'Abbrechen' }).click();
    const sheet = page.getByRole('dialog', { name: 'Änderung verwerfen?' });
    await sheet.getByRole('button', { name: 'Verwerfen' }).click();

    await expect(view).toHaveCount(0);
    expect((await detailOf(page, order.id)).current_revision).toBe(1);
    await expect(
      page
        .getByRole('dialog', { name: `Bestellung ${order.orderNumber}` })
        .getByRole('button', { name: 'Ändern', exact: true }),
    ).toBeFocused();
  });

  test('Zurück-Geste: Erst das Blatt, dann die Rückfrage; die Bestellung bleibt', async ({
    page,
  }) => {
    await signIn(page, seed);
    const order = await createOrder(page, 'delivery');
    const view = await openAmend(page, order);
    await view.getByRole('button', { name: 'Eins mehr' }).click();
    await view.getByRole('button', { name: /Extras und Notiz/ }).click();
    await expect(page.getByRole('dialog').first()).toBeVisible();

    await page.goBack();
    await expect(view.getByRole('button', { name: 'Abbrechen' })).toBeVisible();
    await page.goBack();

    await expect(page.getByRole('dialog', { name: 'Änderung verwerfen?' })).toBeVisible();
    expect((await detailOf(page, order.id)).current_revision).toBe(1);
  });

  test('Zurück-Geste auf der Rückfrage: Sie schließt, der Fokus steht wie bei Escape auf „Änderung speichern“', async ({
    page,
  }) => {
    await signIn(page, seed);
    const order = await createOrder(page, 'delivery');
    const view = await openAmend(page, order);
    await view.getByRole('button', { name: 'Eins mehr' }).click();
    await view.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(page.getByRole('dialog', { name: 'Änderung verwerfen?' })).toBeVisible();

    await page.goBack();

    await expect(page.getByRole('dialog', { name: 'Änderung verwerfen?' })).toHaveCount(0);
    await expect(save(view)).toBeFocused();
    expect((await detailOf(page, order.id)).current_revision).toBe(1);
  });

  test('Zu Lieferung gewechselt, noch bei den Artikeln: Nach der Rückfrage steht der Fokus auf „Weiter: Adresse“', async ({
    page,
  }) => {
    await signIn(page, seed);
    const order = await createOrder(page, 'pickup');
    const view = await openAmend(page, order);
    await view.getByRole('button', { name: 'Lieferung' }).click();
    const next = view.getByRole('button', { name: 'Weiter: Adresse' });
    await expect(next).toBeVisible();
    await view.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(page.getByRole('dialog', { name: 'Änderung verwerfen?' })).toBeVisible();

    await page.goBack();

    await expect(page.getByRole('dialog', { name: 'Änderung verwerfen?' })).toHaveCount(0);
    await expect(next).toBeFocused();
    expect((await detailOf(page, order.id)).current_revision).toBe(1);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße: Karte, Adresse, Bestätigung, Notiz (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      const order = await createOrder(page, 'delivery', { note: 'Notiz (erfunden)' });
      const view = await openAmend(page, order);
      await view.getByRole('button', { name: 'Eins mehr' }).click();
      await expect(view.getByText('Neue Summe', { exact: true })).toBeVisible();
      expect((await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()).violations).toEqual([]);

      await view.getByRole('button', { name: 'Ändern: Adresse' }).click();
      await expect(view.getByRole('heading', { name: 'Adresse ändern' })).toBeVisible();
      expect((await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()).violations).toEqual([]);

      await save(view).click();
      await expect(
        page.getByRole('heading', { name: `Bestellung ${order.orderNumber} geändert` }),
      ).toBeVisible();
      expect((await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()).violations).toEqual([]);

      await page.getByRole('button', { name: 'Fertig' }).click();
      const dialog = page.getByRole('dialog', { name: `Bestellung ${order.orderNumber}` });
      await dialog.getByRole('button', { name: 'Notiz ändern' }).click();
      await expect(page.getByRole('dialog', { name: 'Notiz ändern' })).toBeVisible();
      expect((await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()).violations).toEqual([]);
    });
  }

  for (const [width, height] of [
    [1280, 800],
    [800, 1280],
    [390, 844],
    [360, 740],
    [320, 640],
  ] as const) {
    test(`Kein waagerechter Überlauf bei ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await signIn(page, seed);
      const order = await createOrder(page, 'delivery');
      const view = await openAmend(page, order);
      await noOverflow(page);
      await save(view).scrollIntoViewIfNeeded();
      await expect(save(view)).toBeVisible();
      await view.getByRole('button', { name: 'Ändern: Adresse' }).click();
      await noOverflow(page);
    });
  }
});
