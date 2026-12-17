import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createOperatorAccount, ensureDemoCustomers } from './betreiber-konto.js';

// Von der Kundenseite in den Betrieb eines Restaurants (ADR 0075 Punkt 1 und 6), im echten Browser über zwei
// Rechnernamen. Das kann kein anderer Test zeigen: ob die Content-Security-Policy das Formular zum Restaurant-Namen
// durchlässt, welche Herkunft der Browser dabei nennt und dass das Ticket in keiner Adresse landet. Keine festen
// Wartezeiten — nur Warten auf Zustand.

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const WIDTHS = [
  { name: 'breit', width: 1280, height: 800 },
  { name: 'schmal', width: 390, height: 844 },
  { name: 'eng', width: 320, height: 700 },
] as const;
const MIN_TARGET_PX = 52;

const section = (page: Page) => page.getByRole('region', { name: 'Betrieb' });
const form = (page: Page) => page.getByRole('form', { name: 'Code bestätigen' });

async function checkLooks(page: Page, name: string): Promise<void> {
  for (const size of WIDTHS) {
    await page.setViewportSize({ width: size.width, height: size.height });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect(results.violations, `axe ${name} ${size.name} ${colorScheme}`).toEqual([]);
      await page.screenshot({
        path: test.info().outputPath(`${name}-${size.name}-${colorScheme}.png`),
        animations: 'disabled',
        caret: 'hide',
        fullPage: true,
      });
    }
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `Überlauf ${name} ${size.name}`).toBeLessThanOrEqual(0);
    const heights = await page.evaluate(() =>
      [...document.querySelectorAll('section[aria-labelledby="op-enter-title"] button')].map(
        (button) => button.getBoundingClientRect().height,
      ),
    );
    expect(heights.length, `Knöpfe ${name} ${size.name}`).toBeGreaterThan(0);
    expect(Math.min(...heights), `Tippziel ${name} ${size.name}`).toBeGreaterThanOrEqual(
      MIN_TARGET_PX,
    );
  }
  await page.setViewportSize({ width: WIDTHS[0].width, height: WIDTHS[0].height });
  await page.emulateMedia({ colorScheme: 'light' });
}

// Die eine Fehlermeldung, wie ein Mensch sie vorfindet: im Bild, von nichts verdeckt und mit dem Fokus darauf. Sonst
// steht hier, was daran fehlt.
function readableFailure(page: Page): Promise<string> {
  return page.evaluate(() => {
    const notes = [
      ...document.querySelectorAll<HTMLElement>(
        'section[aria-labelledby="op-enter-title"] > .note--error',
      ),
    ];
    const [note] = notes;
    const title = note?.querySelector('b');
    if (notes.length !== 1 || !note || !title) return `Meldungen: ${notes.length}`;
    if (!note.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      return 'unsichtbar';
    note.scrollIntoView({ block: 'center' });
    const box = title.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    if (!note.contains(hit)) return 'verdeckt oder abgeschnitten';
    if (document.activeElement !== note) return 'ohne Fokus';
    return note.innerText.replace(/\s+/g, ' ').trim();
  });
}

test.beforeAll(() => {
  ensureDemoCustomers();
});

test('Knopf, Code, Übergabe an den Restaurant-Namen; kein Ticket in Adresse oder Konsole; axe hell und dunkel', async ({
  page,
  baseURL,
}) => {
  // Fünf Zustände in drei Breiten, hell und dunkel, je mit axe und Bild: dafür reicht die übliche Zeit nicht.
  test.slow();
  const said: string[] = [];
  const addresses: string[] = [];
  page.on('console', (message) => said.push(message.text()));
  page.on('request', (request) => addresses.push(request.url()));

  const account = createOperatorAccount();
  await page.goto('/');
  await page.getByLabel('Anmeldename').fill(account.login);
  await page.getByLabel('Passwort').fill(account.password);
  await page.getByLabel('Code', { exact: true }).fill(account.code());
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await page.getByRole('table', { name: 'Alle Restaurants' }).getByRole('link').first().click();

  const enter = section(page).getByRole('button', { name: 'In den Betrieb gehen' });
  await expect(enter).toBeVisible();
  const tenantId = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  await checkLooks(page, 'knopf');

  // Nur mit der Tastatur bis zum falschen Code.
  await enter.focus();
  await page.keyboard.press('Enter');
  const code = form(page).getByRole('textbox', { name: 'Code' });
  await expect(code).toBeFocused();
  await checkLooks(page, 'abfrage');
  await page.keyboard.type('123');
  await page.keyboard.press('Enter');
  await expect(form(page).getByText('Der Code hat 6 Ziffern.')).toBeVisible();
  await checkLooks(page, 'feldfehler');
  await code.fill(account.wrongCode());
  await page.keyboard.press('Enter');
  await expect(form(page).getByText('Code stimmt nicht.')).toBeVisible();
  await expect(code).toBeFocused();
  await expect(code).toHaveValue('');
  await checkLooks(page, 'falscher-code');
  expect(addresses.filter((address) => address.includes('/staff-access/'))).toEqual([]);

  // Eine Seite aus der Zeit vor dem Einschalten trägt noch die enge Content-Security-Policy. Der Browser verwirft das
  // Formular dann still; die Seite muss es sagen. Das Ticket ist erfunden, das Ziel ist das echte:
  // Gesperrt ist es nur durch die eingefügte Policy; ohne sie ginge das Formular durch wie weiter unten.
  await page.evaluate(() => {
    const policy = document.createElement('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = "form-action 'self'";
    document.head.append(policy);
  });
  await page.route('**/api/operator/customers/*/access', (route) =>
    route.fulfill({
      json: {
        ticket: `erfundenes-Ticket_${'0'.repeat(25)}`,
        redeem_url: `http://127.0.0.1:${new URL(baseURL ?? '').port}/api/staff-access/redeem`,
      },
    }),
  );
  await code.fill('246810');
  await page.keyboard.press('Enter');
  // `expect(locator)` wartet vor jeder Abfrage auf das Ende einer angeforderten Navigation. Die gesperrte endet nie;
  // deshalb sieht der Test bis zum Neuladen direkt in der Seite nach.
  for (const size of WIDTHS) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await expect
      .poll(() => readableFailure(page), { message: `Meldung lesbar: ${size.name}` })
      .toBe('Der Betrieb lässt sich gerade nicht öffnen. Lade diese Seite neu.');
  }
  await checkLooks(page, 'gesperrt');
  expect(addresses.filter((address) => address.includes('/staff-access/'))).toEqual([]);
  await page.unroute('**/api/operator/customers/*/access');
  await page.reload();
  await enter.click();

  const issuedAnswer = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith(`/customers/${tenantId}/access`),
  );
  const redeemed = page.waitForResponse((response) =>
    response.url().endsWith('/api/staff-access/redeem'),
  );
  await code.fill(account.code());
  await form(page).getByRole('button', { name: 'Betrieb öffnen' }).click();
  expect((await issuedAnswer).status()).toBe(200);

  const redeem = await redeemed;
  expect(redeem.request().method()).toBe('POST');
  expect((await redeem.request().allHeaders())['origin']).toBe(new URL(baseURL ?? '').origin);
  expect(redeem.status()).toBe(303);
  const sent = new URLSearchParams(redeem.request().postData() ?? '');
  expect([...sent.keys()]).toEqual(['ticket']);
  const ticket = sent.get('ticket') ?? '';
  const restaurantOrigin = new URL(redeem.url()).origin;
  expect(restaurantOrigin).not.toBe(new URL(baseURL ?? '').origin);
  await page.waitForURL(`${restaurantOrigin}/**`);

  // Im Betrieb genau dieses Restaurants, nur lesend ausgewiesen.
  const session = await page.evaluate(async () => {
    const response = await fetch('/api/session');
    return { status: response.status, body: (await response.json()) as unknown };
  });
  expect(session.status).toBe(200);
  expect(session.body).toMatchObject({ access: 'operator', tenant_id: tenantId });

  expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(page.url()).not.toContain(ticket);
  expect(addresses.join('\n')).not.toContain(ticket);
  expect(said.join('\n')).not.toContain(ticket);
  expect(await page.evaluate(() => document.referrer)).not.toContain('/kunden');

  // Zurück: die Kundenseite ist bedienbar und trägt kein Ticket mehr.
  await page.goBack();
  await expect(enter).toBeVisible();
  expect(await page.content()).not.toContain(ticket);
});
