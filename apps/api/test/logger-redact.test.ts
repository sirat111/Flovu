import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { defaultDeps } from '../src/deps.js';

// Zweite Sicherung neben den Serializern (Regel 8, Skill fluvo-compliance): Schreibt ein Aufrufer aus
// Versehen ein Objekt mit Personendaten- oder Anmeldefeldern ins Log, schwaerzt der Logger sie nach dem
// Feldnamen, oben und eine Ebene tiefer. Geprueft am Logger der App, wie `buildApp` ihn einrichtet; ohne
// Datenbank, die Erreichbarkeitspruefung ist am Adapter ersetzt.

const reachableDatabase = { ...defaultDeps(), checkDatabase: async () => undefined };

// Erfundene, erkennbar unechte Werte, so gewaehlt, dass sie nicht zufaellig in einer ID oder Zeit stecken.
const PERSONAL = {
  contact_name: 'Erika Musterfrau (erfunden)',
  contact_phone: '+49 30 23125 777',
  phone: '+49 30 23125 778',
  name: 'Max Platzhalter (erfunden)',
  street: 'Erfundenweg',
  house_number: '17x',
  postal_code: '99977',
  city: 'Testhausen (erfunden)',
  note: 'Klingel links, Hund (erfunden)',
  email: 'niemand@beispiel.invalid',
  address: 'Erfundenweg 17x, 99977 Testhausen',
  delivery_street: 'Liefergasse (erfunden)',
  delivery_house_number: '23y',
  delivery_postal_code: '99988',
  delivery_city_district: 'Ortsteil Nirgendwo (erfunden)',
  delivery_floor: 'Dachgeschoss (erfunden)',
  driver_hint: 'Hinterhof links (erfunden)',
  comment: 'Kommentar Kasse (erfunden)',
  discrepancy_reason: 'Wechselgeld vertauscht (erfunden)',
  ip: '203.0.113.77',
  // Anzeigenamen des Personals (ADR 0052): nur in Antworten an den Inhaber, nie im Log.
  display_name: 'Personal Anzeigename (erfunden)',
  user_name: 'Personal Nutzername (erfunden)',
} as const;

const AUTH = {
  authorization: 'Erfunden Kopfzeile Anmeldung',
  cookie: '__Host-fluvo_session=erfunden sitzung',
  token: 'erfunden einladung',
  pin: '9317',
  session_token: 'erfunden sitzung zwei',
  device_token: 'erfunden geraet eins',
  email_token: 'erfunden mail eins',
  qr_token: 'erfunden qr eins',
  invitation_token: 'erfunden einladung zwei',
  token_hash: 'erfunden hash eins',
  auth_token_hash: 'erfunden hash zwei',
  pin_hash: 'erfunden hash drei',
  phone_suffix: '23125 779',
} as const;

const SECRETS = [...Object.values(PERSONAL), ...Object.values(AUTH)];

async function loggedLines(
  write: (log: ReturnType<typeof buildApp>['log']) => void,
): Promise<string> {
  const lines: string[] = [];
  const app = buildApp({
    deps: reachableDatabase,
    log: {
      level: 'info',
      stream: {
        write(line: string): void {
          lines.push(line);
        },
      },
    },
  });
  try {
    write(app.log);
  } finally {
    await app.close();
  }
  // Der Zeitstempel besteht aus beliebigen Ziffern und koennte etwa die PIN zufaellig enthalten.
  return lines.map((line) => line.replace(/"time":\d+,?/, '')).join('\n');
}

describe('apps/api logger redacts personal and auth fields by name', () => {
  it('redacts them at the top level and keeps the ids', async () => {
    const log = await loggedLines((logger) =>
      logger.info({ order_id: 'order-ref-plain', ...PERSONAL, ...AUTH }, 'careless call'),
    );

    expect(log).toContain('order-ref-plain');
    expect(log).toContain('careless call');
    for (const secret of SECRETS) expect(log).not.toContain(secret);
  });

  it('redacts them one level deep', async () => {
    const log = await loggedLines((logger) =>
      logger.warn(
        {
          order_id: 'order-ref-nested',
          customer: { ...PERSONAL },
          actor: { kind: 'staff', name: 'Personal im Akteur (erfunden)', role: 'annahme' },
          headers: { ...AUTH },
        },
        'careless nested call',
      ),
    );

    expect(log).toContain('order-ref-nested');
    for (const secret of SECRETS) expect(log).not.toContain(secret);
    expect(log).not.toContain('Personal im Akteur');
  });

  it('redacts the numbers and the transcript of a phone call, top level and one level deep', async () => {
    const call = {
      caller_phone: '+49 30 23125 781',
      from_number: '+49 30 23125 782',
      to_number: '+49 30 23125 783',
      user_number: '+49 30 23125 784',
      transcript: 'Transkript eines Anrufs (erfunden)',
      transcript_object: [{ role: 'user', content: 'Wortlaut im Objekt (erfunden)' }],
    };
    const log = await loggedLines((logger) =>
      logger.warn({ call_id: 'call-ref-plain', ...call, call }, 'careless call log'),
    );

    expect(log).toContain('call-ref-plain');
    for (const secret of ['23125 78', 'Transkript eines Anrufs', 'Wortlaut im Objekt']) {
      expect(log).not.toContain(secret);
    }
  });
});

// Der Entwurf eines Angebots (ADR 0070) traegt Name, Rufnummer, Adresse und Hinweis des Gastes. Landet er aus Versehen
// im Log, wird er wie die Personenfelder nach seinem Namen als Ganzes geschwaerzt, oben und eine Ebene tiefer, auch in
// den Bindungen eines Kind-Loggers; die Kennungen daneben bleiben.
describe('apps/api logger redacts a quote draft by name', () => {
  const draft = {
    order_type: 'delivery',
    contact_name: 'Quintus Entwurf (erfunden)',
    contact_phone: '+49 30 23125 391',
    delivery_address: {
      street: 'Entwurfgasse (erfunden)',
      house_number: '9q',
      postal_code: '99901',
    },
    items: [
      {
        item_id: 'item-ref-plain',
        variant_id: 'variant-ref-plain',
        quantity: 1,
        note: 'Ohne Zwiebeln (erfunden)',
      },
    ],
  };
  // Werte, die kein Feldname einzeln schwaerzt: `items` und `order_type` stehen nur im Entwurf.
  const DRAFT_ONLY = ['variant-ref-plain', 'item-ref-plain', '"delivery"'];
  const DRAFT_SECRETS = ['Quintus Entwurf', '23125 391', 'Entwurfgasse', '9q', 'Ohne Zwiebeln'];

  it.each([
    ['at the top level', { quote_id: 'quote-ref-plain', draft }],
    ['one level deep', { quote_id: 'quote-ref-plain', quote: { draft } }],
  ] as const)('redacts the whole draft %s', async (_label, payload) => {
    const log = await loggedLines((logger) => logger.warn(payload, 'careless quote log'));

    expect(log).toContain('quote-ref-plain');
    expect(log).toContain('careless quote log');
    for (const value of [...DRAFT_ONLY, ...DRAFT_SECRETS]) expect(log).not.toContain(value);
  });

  it('redacts a draft bound to a child logger', async () => {
    const log = await loggedLines((logger) =>
      logger.child({ quote: { quote_id: 'quote-ref-plain', draft } }).warn('child quote log'),
    );

    expect(log).toContain('quote-ref-plain');
    expect(log).toContain('child quote log');
    for (const value of [...DRAFT_ONLY, ...DRAFT_SECRETS]) expect(log).not.toContain(value);
  });
});

// Ein geloggter Fehler behaelt die Form seines Serializers: Typ, Code, Platzhalter statt Meldung, Programmstellen.
describe('apps/api logger keeps the shape of a logged error', () => {
  const PHONE = '+49 30 23125 471';

  function lineOf(log: string): Record<string, unknown> {
    const parsed: unknown = JSON.parse(log);
    if (typeof parsed !== 'object' || parsed === null) throw new Error('Logzeile ist kein Objekt');
    return Object.fromEntries(Object.entries(parsed));
  }

  it('keeps the shape of a logged error: type, code, placeholder message, program frames', async () => {
    const err = Object.assign(new TypeError(`duplicate near ${PHONE}`), { code: '23505' });
    const log = await loggedLines((logger) =>
      logger.error({ event: 'failed_call', err }, 'error log'),
    );

    const line = lineOf(log);
    expect(line).toMatchObject({
      event: 'failed_call',
      err: {
        type: 'TypeError',
        code: '23505',
        message: '[redacted]',
        stack: expect.stringMatching(/^at /),
      },
    });
    expect(log).not.toContain('23125 471');
  });
});
