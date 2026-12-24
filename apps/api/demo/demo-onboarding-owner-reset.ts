import { RedeemInvitationResponseSchema } from '@fluvo/schemas';
import { runAsTenant } from '@fluvo/db/testing';
import { onboardPorts } from '../ops/onboard-ports.js';
import { runOnboard } from '../ops/run-onboard.js';
import type { buildApp } from '../src/app.js';
import { clockAt, type DemoUi, type Migrator } from './demo-fixtures.js';

// „Der Inhaber kommt nicht mehr hinein“ in Alltagssprache (ADR 0026): Der Betreiber stellt mit
// `pnpm onboard --tenant … --owner-reset` einen neuen Link aus, der Inhaber löst ihn ein und meldet sich mit einem
// neuen Code an. Der Befehl läuft mit seinen echten Ports; der Link steht in der gezeigten Ausgabe geschwärzt.

const NEW_PIN = '8264';
const LINK = /#t=[A-Za-z0-9_-]+/;

type App = ReturnType<typeof buildApp>;

export interface OwnerResetStage {
  readonly app: App;
  readonly now: Date;
  readonly tenantId: string;
  // Der Kunden-Ordner des Restaurants, mit seiner restaurant.csv.
  readonly dir: string;
  readonly ownerId: string;
  readonly oldPin: string;
  readonly oldDeviceToken: string;
  // Die laufende Anmeldung des Inhabers von vor dem Vergessen.
  readonly ownerCookie: string;
  // Eine laufende Anmeldung der Annahme im selben Restaurant.
  readonly staffCookie: string;
}

// `$1` ist das Restaurant, weitere Werte folgen ab `$2`.
async function count(
  migrator: Migrator,
  tenantId: string,
  text: string,
  ...more: readonly string[]
): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: number }>(text, [tenantId, ...more]);
    return res.rows[0]?.n ?? 0;
  });
}

export async function demoOwnerReset(
  migrator: Migrator,
  ui: DemoUi,
  stage: OwnerResetStage,
): Promise<void> {
  const { app, tenantId, ownerId } = stage;
  ui.heading(
    62,
    'Der Inhaber kommt nicht mehr hinein',
    'Code vergessen oder Handy verloren: flovu stellt einen neuen Link aus. Bis der Inhaber ihn einlöst, bleibt alles, wie es war; danach gilt nur noch der neue Code.',
  );
  const login = (deviceToken: string, pin: string) => () =>
    app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { device_token: deviceToken, user_id: ownerId, pin },
    });
  const session = (cookie: string) => () =>
    app.inject({ method: 'GET', url: '/api/session', headers: { cookie } });

  ui.print(
    '\n   (1) pnpm --silent onboard --dir "<Kunden-Ordner>" --tenant <Tenant-ID> --owner-reset',
  );
  const out: string[] = [];
  const err: string[] = [];
  const code = await runOnboard(
    ['--dir', stage.dir, '--tenant', tenantId, '--owner-reset'],
    process.env,
    onboardPorts(),
    clockAt(stage.now),
    { out: (line) => out.push(line), err: (line) => err.push(line) },
  );
  for (const line of out) ui.print(`       ${line.replace(LINK, '#t=██████ (geschwärzt)')}`);
  const links = out.filter((line) => LINK.test(line));
  const token = links[0]?.split('#t=')[1]?.trim();
  ui.check(
    code === 0 && links.length === 1 && err.length === 0,
    'Genau ein Link ausgestellt, keine Fehlermeldung',
  );
  if (token === undefined) throw new Error('Inhaber-Link: keiner ausgestellt');
  ui.check(
    out.findIndex((line) => line.includes(`Tenant-ID ${tenantId}`)) <
      out.findIndex((line) => LINK.test(line)),
    'Restaurant und Inhaber stehen vor dem Link, nur als Kennungen, ohne Namen',
  );

  ui.print('\n   (2) Bis zum Einlösen bleibt alles, wie es war');
  await ui.expectStatus('Laufende Anmeldung des Inhabers', 200, session(stage.ownerCookie));

  ui.print('\n   (3) Der Inhaber löst den Link ein und setzt einen neuen Code');
  const devicesBefore = await count(
    migrator,
    tenantId,
    `select count(*)::int as n from devices where tenant_id = $1 and revoked_at is null`,
  );
  const redeemed = await ui.expectStatus('POST /api/invitations/redeem', 200, () =>
    app.inject({
      method: 'POST',
      url: '/api/invitations/redeem',
      payload: { token, pin: NEW_PIN, device_label: 'Neues Inhaber-Handy (erfunden)' },
    }),
  );
  const fresh = RedeemInvitationResponseSchema.parse(redeemed.json());
  await ui.expectStatus(
    'Anmeldung mit dem neuen Code am neuen Gerät',
    200,
    login(fresh.device_token, NEW_PIN),
  );
  await ui.expectStatus(
    'Anmeldung mit dem alten Code am alten Gerät',
    401,
    login(stage.oldDeviceToken, stage.oldPin),
  );
  await ui.expectStatus('Alte laufende Anmeldung des Inhabers', 401, session(stage.ownerCookie));
  await ui.expectStatus('Laufende Anmeldung der Annahme', 200, session(stage.staffCookie));
  const devicesAfter = await count(
    migrator,
    tenantId,
    `select count(*)::int as n from devices where tenant_id = $1 and revoked_at is null`,
  );
  ui.check(
    devicesAfter === devicesBefore + 1,
    `Geräte: ${String(devicesBefore)} bisherige bleiben eingerichtet, eines kam dazu; ein verlorenes sperrt der Inhaber selbst`,
  );

  ui.print('\n   (4) Der Link gilt nur einmal');
  await ui.expectStatus('Derselbe Link ein zweites Mal', 409, () =>
    app.inject({
      method: 'POST',
      url: '/api/invitations/redeem',
      payload: { token, pin: '7391' },
    }),
  );

  ui.print('\n   (5) Protokoll des Restaurants');
  const reset = await count(
    migrator,
    tenantId,
    `select count(*)::int as n from order_events
      where tenant_id = $1 and type in ('invitation.created', 'invitation.redeemed')
        and payload->>'purpose' = 'owner_reset'`,
  );
  const leaked = await count(
    migrator,
    tenantId,
    `select count(*)::int as n from order_events
      where tenant_id = $1 and position($2::text in payload::text) > 0`,
    token,
  );
  ui.check(
    reset === 2 && leaked === 0,
    'Zwei Einträge: Link ausgestellt, Link eingelöst; der Link selbst steht in keinem',
  );
}
