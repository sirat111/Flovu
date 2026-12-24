import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DeliveryZonesResponseSchema,
  MenuMaintenanceSchema,
  OpeningHoursResponseSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  RedeemInvitationResponseSchema,
  TenantProfileSchema,
} from '@fluvo/schemas';
import {
  convertWorkbook,
  filledWorkbook,
  SAMPLE_RESTAURANT,
  SAMPLE_RESTAURANT_NAME,
  templateWorkbook,
  writeFolder,
} from '@fluvo/tool-onboard-sheet';
import { onboardPorts } from '../ops/onboard-ports.js';
import { runOnboard } from '../ops/run-onboard.js';
import { buildApp } from '../src/app.js';
import { COOKIE_NAME } from '../src/plugins/auth.js';
import { clockAt, seedAnnahmeCookie, type DemoUi, type Migrator } from './demo-fixtures.js';
import { demoOwnerReset } from './demo-onboarding-owner-reset.js';
import { demoTransferPhone } from './demo-onboarding-transfer-phone.js';

// Die Onboarding-Strecke an einem erfundenen Restaurant: leere Vorlage → ausgefüllte Vorlage → Umwandeln in den
// Kunden-Ordner → Probelauf → Einrichten mit Einladung → Inhaber löst ein und sieht Karte, Lieferzonen, Öffnungszeiten
// und Adresse, ohne selbst etwas einzutragen → Testbestellung in eine importierte Zone. Umwandeln und Schreiben in den
// Ordner sind dieselben Funktionen wie hinter `pnpm onboard:convert`, `pnpm onboard` läuft mit seinen echten Ports; nur
// das Lesen der .xlsx von der Platte entfällt. Der Kunden-Ordner ist ein Wegwerf-Ordner außerhalb des Repos.

// Dienstag, 8. Dezember 2026, 12:00 in Berlin: Der Imbiss hat dienstags von 11:30 bis 14:00 offen.
const TUESDAY_NOON = new Date('2026-12-08T11:00:00.000Z');
const PIN_OWNER = '5173';

const short = (id: string): string => id.slice(0, 8);
const euro = (cents: number): string => `${(cents / 100).toFixed(2).replace('.', ',')} €`;

function sessionCookieOf(setCookie: string | string[] | number | undefined): string | undefined {
  const all = Array.isArray(setCookie)
    ? setCookie
    : typeof setCookie === 'string'
      ? [setCookie]
      : [];
  const pair = all.map((c) => c.split(';')[0]).find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return pair ?? undefined;
}

export async function demoOnboarding(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    60,
    'Neues Restaurant über die Onboarding-Strecke',
    'Ein erfundener Imbiss wird aus der Excel-Vorlage eingerichtet: umwandeln, prüfen, anlegen, einladen. Der Inhaber sieht danach Karte, Lieferzonen, Öffnungszeiten und Adresse, ohne einen Wert selbst einzutragen, und eine Testbestellung geht in eine importierte Zone.',
  );

  ui.print('\n   (1) Leere Vorlage und offene Fragen halten den Umwandler auf');
  const empty = convertWorkbook(templateWorkbook());
  ui.check(
    !empty.ok && empty.issues.every((i) => i.reason === 'example_row'),
    `Leere Vorlage: abgelehnt, ${empty.ok ? 0 : empty.issues.length} BEISPIEL-Zeilen noch da`,
  );
  const open = convertWorkbook(
    filledWorkbook({
      ...SAMPLE_RESTAURANT,
      'Offene Fragen': [
        ['Lieferzonen', '3', 'Liefert ihr auch sonntags nach Probedorf?', '', '', ''],
      ],
    }),
  );
  ui.check(
    !open.ok && open.issues.length === 1 && open.issues[0]?.reason === 'question_open',
    `Frage ohne Antwort: abgelehnt mit Blatt und Zelle (${open.ok ? '–' : `${open.issues[0]?.sheet ?? '–'} ${open.issues[0]?.cell ?? '–'}`}), nie mit Inhalt`,
  );

  ui.print('\n   (2) Ausgefüllte Vorlage umwandeln, in einen Kunden-Ordner außerhalb des Repos');
  const converted = convertWorkbook(filledWorkbook(SAMPLE_RESTAURANT));
  if (!converted.ok)
    throw new Error('Onboarding: die ausgefüllte Vorlage ließ sich nicht umwandeln');
  const dir = await mkdtemp(join(tmpdir(), 'flovu-onboarding-demo-'));
  let app: ReturnType<typeof buildApp> | undefined;
  try {
    const live = buildApp({ deps: clockAt(TUESDAY_NOON) });
    app = live;
    const written = await writeFolder(dir, converted.files, converted.omitted);
    ui.check(
      written.kind === 'ok' && converted.files.length === 7,
      `Sieben CSV-Dateien geschrieben: ${converted.files.map((f) => `${f.file} (${String(f.rows)})`).join(', ')}`,
    );

    const out: string[] = [];
    const err: string[] = [];
    const io = { out: (line: string) => out.push(line), err: (line: string) => err.push(line) };
    let tenantId: string | undefined;
    const deps = {
      ...clockAt(TUESDAY_NOON),
      // Die erste neue ID ist die des Restaurants; so kennt die Vorführung sie, ohne die Ausgabe zu zerlegen.
      newId: (): string => {
        const id = randomUUID();
        tenantId ??= id;
        return id;
      },
    };

    ui.print('\n   (3) Probelauf: pnpm --silent onboard --dir "<Kunden-Ordner>"');
    const dry = await runOnboard(['--dir', dir], process.env, onboardPorts(), deps, io);
    ui.check(
      dry === 0 && !out.some((l) => l.startsWith('Fehler')),
      'Kein Fehler; nichts geschrieben',
    );
    for (const line of out.filter((l) => /^(Hinweis|Karte|Lieferzonen|Öffnungszeiten)/.test(l)))
      ui.print(`       ${line}`);
    ui.check(tenantId === undefined, 'Der Probelauf legt kein Restaurant an');

    ui.print('\n   (4) Einrichten: pnpm --silent onboard --dir "<Kunden-Ordner>" --apply --invite');
    out.length = 0;
    const applied = await runOnboard(
      ['--dir', dir, '--apply', '--invite'],
      process.env,
      onboardPorts(),
      deps,
      io,
    );
    const link = out.find((l) => l.startsWith('Einladungs-Link'));
    const token = link?.split('#t=')[1]?.trim();
    ui.check(
      applied === 0 && tenantId !== undefined,
      `Restaurant ${short(tenantId ?? '')} angelegt, Karte importiert`,
    );
    ui.check(
      token !== undefined && token.length > 20,
      'Einladungs-Link für den Inhaber ausgestellt (hier nicht gezeigt)',
    );
    ui.check(err.length === 0, 'Keine Fehlermeldung');
    if (tenantId === undefined || token === undefined)
      throw new Error('Onboarding: Einrichten gescheitert');

    ui.print(
      '\n   (5) Der Inhaber löst den Link ein, meldet sich an und sieht alles, ohne etwas einzutragen',
    );
    const redeemed = await ui.expectStatus('POST /api/invitations/redeem', 200, () =>
      live.inject({
        method: 'POST',
        url: '/api/invitations/redeem',
        payload: { token, pin: PIN_OWNER, device_label: 'Inhaber-Handy (erfunden)' },
      }),
    );
    const redemption = RedeemInvitationResponseSchema.parse(redeemed.json());
    const login = await ui.expectStatus('POST /api/auth/login (Inhaber)', 200, () =>
      live.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: {
          device_token: redemption.device_token,
          user_id: redemption.user_id,
          pin: PIN_OWNER,
        },
      }),
    );
    const owner = sessionCookieOf(login.headers['set-cookie']);
    if (owner === undefined) throw new Error('Onboarding: keine Sitzung für den Inhaber');
    const get = (url: string) => () =>
      live.inject({ method: 'GET', url, headers: { cookie: owner } });

    const profile = TenantProfileSchema.parse(
      (await ui.expectStatus('GET /api/tenant-profile', 200, get('/api/tenant-profile'))).json(),
    );
    ui.check(
      profile.name === SAMPLE_RESTAURANT_NAME &&
        profile.postal_code === '00000' &&
        profile.phone !== null,
      'Name, Adresse und Telefon für den Bon stehen schon da',
    );
    const menu = MenuMaintenanceSchema.parse(
      (
        await ui.expectStatus('GET /api/menu/maintenance', 200, get('/api/menu/maintenance'))
      ).json(),
    );
    const itemCount = menu.categories.reduce((n, c) => n + (c.item_count ?? 0), 0);
    ui.check(
      menu.categories.length === 3 && itemCount === 7,
      `Karte: ${menu.categories.map((c) => `${c.name} (${String(c.item_count ?? 0)})`).join(', ')}`,
    );
    const zones = DeliveryZonesResponseSchema.parse(
      (await ui.expectStatus('GET /api/delivery-zones', 200, get('/api/delivery-zones'))).json(),
    );
    ui.check(
      zones.zones.length === 3 && zones.incomplete.length === 0,
      `Lieferzonen: ${zones.zones.map((z) => `${z.name} ${z.postal_code ?? '–'}, ab ${euro(z.min_order_cents ?? 0)}, Gebühr ${euro(z.delivery_fee_cents ?? 0)}`).join('; ')}`,
    );
    const hours = OpeningHoursResponseSchema.parse(
      (await ui.expectStatus('GET /api/opening-hours', 200, get('/api/opening-hours'))).json(),
    );
    const closedDays = hours.week.filter((d) => d.windows.length === 0).length;
    const windows = hours.week.reduce((n, d) => n + d.windows.length, 0);
    ui.check(
      closedDays === 1 && windows === 12,
      `Öffnungszeiten: ${String(windows)} Fenster, ein Ruhetag (Montag)`,
    );

    ui.print(
      '\n   (6) Testbestellung: Lieferung nach Musterstadt-Nord, 2 × Pizza Probe Margherita 32 cm mit Extra Käse',
    );
    const cookie = await seedAnnahmeCookie(migrator, tenantId, TUESDAY_NOON);
    const ordering = OrderingMenuSchema.parse(
      (
        await ui.expectStatus('GET /api/menu (Annahme)', 200, () =>
          live.inject({ method: 'GET', url: '/api/menu', headers: { cookie } }),
        )
      ).json(),
    );
    const pizza = ordering.categories
      .flatMap((c) => c.items)
      .find((i) => i.name === 'Pizza Probe Margherita');
    const large = pizza?.variants.find((v) => v.name === '32 cm');
    const cheese = pizza?.options.find((o) => o.name === 'Extra Käse');
    if (pizza === undefined || large === undefined || cheese === undefined)
      throw new Error('Onboarding: importierte Pizza nicht auf der Karte der Annahme');
    const position = {
      item_id: pizza.id,
      variant_id: large.id,
      quantity: 2,
      option_ids: [cheese.id],
    };
    const preview = OrderPreviewResponseSchema.parse(
      (
        await ui.expectStatus('POST /api/orders/preview', 200, () =>
          live.inject({
            method: 'POST',
            url: '/api/orders/preview',
            headers: { cookie },
            payload: {
              order_type: 'delivery',
              items: [position],
              delivery_address: { postal_code: '00001' },
            },
          }),
        )
      ).json(),
    );
    const total = preview.quote.charge?.computed_total_cents;
    ui.check(
      preview.verdict.ok && total === 2350,
      `Summe ${euro(total ?? 0)} = 2 × (9,00 € + 1,50 € Extra) + 2,50 € Liefergebühr der importierten Zone`,
    );
    await ui.expectStatus('POST /api/orders (Lieferung)', 201, () =>
      live.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie },
        payload: {
          order_type: 'delivery',
          idempotency_key: `demo-onboarding-${randomUUID()}`,
          contact_name: 'Familie Probe (erfunden)',
          delivery_address: {
            street: 'Probeweg (erfunden)',
            house_number: '7',
            postal_code: '00001',
          },
          items: [position],
        },
      }),
    );

    await demoTransferPhone(migrator, ui, { tenantId, dir });

    await demoOwnerReset(migrator, ui, {
      app: live,
      now: TUESDAY_NOON,
      tenantId,
      dir,
      ownerId: redemption.user_id,
      oldPin: PIN_OWNER,
      oldDeviceToken: redemption.device_token,
      ownerCookie: owner,
      staffCookie: cookie,
    });
  } finally {
    // Aufräumfehler sind sichtbar, überdecken aber nie das Prüfergebnis; nur der Fehlertyp, keine datentragende Meldung.
    const note = (what: string) => (error: unknown) => {
      ui.print(`   Hinweis: ${what} (${error instanceof Error ? error.name : 'unbekannt'})`);
    };
    await rm(dir, { recursive: true, force: true }).catch(
      note('Wegwerf-Ordner ließ sich nicht löschen'),
    );
    await app?.close().catch(note('App ließ sich nicht sauber schließen'));
  }
}
