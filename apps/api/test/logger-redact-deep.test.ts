import { describe, expect, it } from 'vitest';
import {
  PROBE_EVENT,
  appLogLines,
  atLevel,
  parseLine,
  phoneForms,
  probeLine,
  valueAt,
  withoutClock,
} from './helpers/log-capture.js';

// Regel 8: Personendaten, Anmeldedaten und Behaelter mit fremdem Inhalt werden nach ihrem Feldnamen in jeder
// Tiefe geschwaerzt, auch in Listen und gleich in welcher Schreibweise. Die Schluessel des Logobjekts sind Ebene 1.
// Auf Ebene 6 bleiben nur einfache Werte stehen; ein Objekt oder eine Liste dort wird zu `[truncated]`, ein
// Personenfeld bleibt geschwaerzt. Kennungen, Zaehler und Fastify-Felder bleiben.

const REDACTED = '[redacted]';

// Erfundene, erkennbar unechte Werte.
const PHONE = '+49 30 23125 411';
const CALL_PHONE = '+49 30 23125 412';
const DEEP_PHONE = '+49 30 23125 413';
const SHARED_PHONE = '+49 30 23125 414';
const JSON_PHONE = '+49 30 23125 415';
const FORMAT_PHONE = '+49 30 23125 416';
const FORMAT_DEEP_PHONE = '+49 30 23125 417';

// Alle Feldnamen, die in jeder Tiefe geschwaerzt werden.
const REDACTED_FIELDS = [
  // Personendaten
  'contact_name',
  'contact_phone',
  'contact_phone_key',
  'phone',
  'phone_display',
  'phone_key',
  'name',
  'customer_name',
  'first_name',
  'last_name',
  'full_name',
  'display_name',
  'user_name',
  'street',
  'strasse',
  'house_number',
  'postal_code',
  'zip',
  'plz',
  'city',
  'city_district',
  'floor',
  'address',
  'email',
  'ip',
  'rufnummer',
  'telefon',
  'delivery_street',
  'delivery_house_number',
  'delivery_postal_code',
  'delivery_city_district',
  'delivery_floor',
  'delivery_address',
  // Freitext
  'note',
  'driver_hint',
  'comment',
  'discrepancy_reason',
  'end_reason_note',
  'phone_suffix',
  // Anruf der Telefon-KI
  'caller_phone',
  'from_number',
  'transfer_number',
  'to_number',
  'user_number',
  'transcript',
  'transcript_object',
  'draft',
  // Anmeldung, Tokens und ihre Hashes
  'authorization',
  'cookie',
  'token',
  'pin',
  'session_token',
  'device_token',
  'email_token',
  'qr_token',
  'invitation_token',
  'token_hash',
  'auth_token_hash',
  'pin_hash',
  // Behaelter mit fremdem Inhalt
  'headers',
  'body',
  'payload',
  'args',
  'url',
  'href',
  // Freitext aus Fehlern
  'detail',
  'hint',
  'message',
] as const;

async function logObject(payload: Record<string, unknown>, message = 'probe'): Promise<string> {
  const lines = await appLogLines((app) => {
    app.log.info({ event: PROBE_EVENT, ...payload }, message);
  });
  return probeLine(lines);
}

function expectNoPhone(line: string, phone: string): void {
  const text = withoutClock(line);
  const compactText = text.replace(/\s/g, '');
  for (const form of phoneForms(phone)) {
    expect(text).not.toContain(form);
    expect(compactText).not.toContain(form.replace(/\s/g, ''));
  }
}

describe('apps/api logger redacts personal fields inside lists and containers', () => {
  it('redacts a phone inside a list of guests', async () => {
    const line = await logObject({
      guests: [{ customer_ref: 'customer-ref-list', contact_phone: PHONE }],
    });

    expect(line).toContain('customer-ref-list');
    expectNoPhone(line, PHONE);
  });

  it('redacts the caller number of a webhook body', async () => {
    const line = await logObject({
      call_id: 'call-ref-body',
      body: { call: { call_id: 'call-ref-inner', from_number: CALL_PHONE } },
    });

    expect(line).toContain('call-ref-body');
    expectNoPhone(line, CALL_PHONE);
  });
});

describe('apps/api logger redacts every listed field on levels 4 and 5', () => {
  const cases = REDACTED_FIELDS.flatMap((field) => [[field, 4] as const, [field, 5] as const]);

  it.each(cases)('redacts %s on level %i and keeps the id beside it', async (field, level) => {
    const secret = `Wert in ${field} auf Ebene ${level} (erfunden)`;
    const control = `order-ref-level-${level}`;
    const line = await logObject(atLevel(level, { order_id: control, [field]: secret }));

    expect(line).toContain(control);
    expect(line).not.toContain(secret);
    const path = Array.from({ length: level - 1 }, (_, index) => `l${index + 1}`);
    expect(valueAt(parseLine(line), ...path, field)).toBe(REDACTED);
  });
});

describe('apps/api logger cuts everything below level 5', () => {
  it('writes [truncated] instead of a phone on level 7, with and without spaces', async () => {
    const line = await logObject({
      l1: {
        l2: { l3: { l4: { l5: { order_id: 'order-ref-l5', l6: { l7: { info: DEEP_PHONE } } } } } },
      },
    });

    expectNoPhone(line, DEEP_PHONE);
    expect(line).toContain('order-ref-l5');
    expect(line).toContain('[truncated]');
  });
});

describe('apps/api logger redacts an object that appears twice', () => {
  it('redacts the same object on both places and writes it on both', async () => {
    const guest = { customer_ref: 'customer-ref-shared', contact_phone: SHARED_PHONE };
    const line = await logObject({
      first: { holder: { guest } },
      second: { holder: { inner: { guest } } },
    });

    expectNoPhone(line, SHARED_PHONE);
    const parsed = parseLine(line);
    expect(valueAt(parsed, 'first', 'holder', 'guest', 'customer_ref')).toBe('customer-ref-shared');
    expect(valueAt(parsed, 'second', 'holder', 'inner', 'guest', 'customer_ref')).toBe(
      'customer-ref-shared',
    );
  });
});

describe('apps/api logger ignores toJSON', () => {
  it('ignores toJSON of a plain object and writes its own fields', async () => {
    const shaped = {
      order_id: 'order-ref-json',
      toJSON(): Record<string, string> {
        return { caller: JSON_PHONE };
      },
    };
    const line = await logObject({ value: shaped });

    expectNoPhone(line, JSON_PHONE);
    expect(valueAt(parseLine(line), 'value', 'order_id')).toBe('order-ref-json');
  });

  it('ignores toJSON of a class and writes its type name', async () => {
    class CallerSummary {
      toJSON(): Record<string, string> {
        return { caller: JSON_PHONE };
      }
    }
    const line = await logObject({ value: new CallerSummary() });

    expectNoPhone(line, JSON_PHONE);
    expect(valueAt(parseLine(line), 'value')).toBe('[CallerSummary]');
  });

  it('writes a date as ISO text, also on level 4', async () => {
    const at = new Date('2026-12-09T10:15:00.000Z');
    const line = await logObject({ at, ...atLevel(4, { at }) });

    const parsed = parseLine(line);
    expect(valueAt(parsed, 'at')).toBe('2026-12-09T10:15:00.000Z');
    expect(valueAt(parsed, 'l1', 'l2', 'l3', 'at')).toBe('2026-12-09T10:15:00.000Z');
  });
});

describe('apps/api logger compares field names regardless of spelling', () => {
  it.each([
    'contactPhone',
    'Contact-Phone',
    'CONTACT_PHONE',
    'contact.phone',
    'contact phone',
    'Draft',
    'order_draft',
    'FromNumber',
    'deliveryStreet',
  ])('redacts %s', async (key) => {
    const secret = `Wert in ${key} (erfunden)`;
    const line = await logObject({ order_id: 'order-ref-spelling', [key]: secret });

    expect(line).toContain('order-ref-spelling');
    expect(line).not.toContain(secret);
    expect(valueAt(parseLine(line), key)).toBe(REDACTED);
  });

  it.each([
    'quoteDraft',
    'ipAddress',
    'billing_address',
    'customerEmail',
    'backupPhone',
    'mobile_phonenumber',
    'callTranscript',
    'refreshToken',
    'resetTokenHash',
  ])('redacts %s by its ending', async (key) => {
    const secret = `Wert in ${key} (erfunden)`;
    const line = await logObject({ order_id: 'order-ref-ending', [key]: secret });

    expect(line).toContain('order-ref-ending');
    expect(line).not.toContain(secret);
    expect(valueAt(parseLine(line), key)).toBe(REDACTED);
  });

  it('redacts a renamed field on level 4', async () => {
    const line = await logObject(
      atLevel(4, { order_id: 'order-ref-deep-spelling', contactPhone: PHONE }),
    );

    expect(line).toContain('order-ref-deep-spelling');
    expectNoPhone(line, PHONE);
  });
});

describe('apps/api logger cleans format arguments', () => {
  const argument = {
    order_id: 'order-ref-format',
    guest: { contact: { contact_phone: FORMAT_PHONE } },
    l1: { l2: { l3: { l4: { l5: { l6: { l7: { info: FORMAT_DEEP_PHONE } } } } } } },
  };

  it.each(['%o', '%j'])('redacts deep fields of a %s argument', async (placeholder) => {
    const lines = await appLogLines((app) => {
      app.log.info({ event: PROBE_EVENT }, `probe ${placeholder}`, argument);
    });
    const line = probeLine(lines);

    expect(line).toContain('order-ref-format');
    expectNoPhone(line, FORMAT_PHONE);
    expectNoPhone(line, FORMAT_DEEP_PHONE);
  });
});

describe('apps/api logger keeps ids, counters and Fastify fields', () => {
  const kept = {
    tenant_id: 'tenant-ref-kept',
    order_id: 'order-ref-kept',
    device_id: 'device-ref-kept',
    order_number: 'B-4711',
    error_name: 'TypeError',
    error_type: 'validation',
    responseTime: 12.5,
  };

  it('keeps them on the top level', async () => {
    const line = await logObject(kept);

    expect(parseLine(line)).toMatchObject({ event: PROBE_EVENT, ...kept });
  });

  it('keeps them on level 4 beside a redacted phone', async () => {
    const line = await logObject(atLevel(4, { ...kept, contact_phone: PHONE }));

    expect(valueAt(parseLine(line), 'l1', 'l2', 'l3')).toMatchObject(kept);
    expectNoPhone(line, PHONE);
  });
});

// Felder eines Anrufs der Telefon-KI (Retell), die Rufnummern, Gespraechstext, Zusammenfassungen oder Zugaenge
// tragen. Die Fassung mit dem Praefix `scrubbed_` gilt wie der Name ohne Praefix.
const RETELL_FIELDS = [
  'call_summary',
  'call_analysis',
  'custom_analysis_data',
  'transcript_with_tool_calls',
  'pre_session_transcript_with_tool_calls',
  'post_session_transcript_with_tool_calls',
  'retell_llm_dynamic_variables',
  'collected_dynamic_variables',
  'metadata',
  'custom_sip_headers',
  'transfer_destination',
  'recording_url',
  'recording_multi_channel_url',
  'public_log_url',
  'access_token',
  'say',
  'agent_number',
  'contact_memory',
] as const;

// Kennungen, Zahlen und Ergebnisse eines Anrufs, die fuer den Betrieb im Log bleiben.
const RETELL_KEPT = {
  call_id: 'call-ref-kept',
  agent_id: 'agent-ref-kept',
  call_status: 'ended',
  duration_ms: 93_000,
  latency: { p50_ms: 812 },
  call_cost: { combined_cost: 12 },
  result: 'quote_created',
  tool: 'create_quote',
  outcome: 'order_placed',
  order_number: 'B-4712',
  quote_id: 'quote-ref-kept',
};

describe('apps/api logger redacts the call fields of the phone AI', () => {
  it.each(RETELL_FIELDS)('redacts %s on level 4 and keeps the call id beside it', async (field) => {
    const secret = `Wert in ${field} (erfunden)`;
    const line = await logObject(atLevel(4, { call_id: 'call-ref-retell', [field]: secret }));

    expect(line).toContain('call-ref-retell');
    expect(line).not.toContain(secret);
    expect(valueAt(parseLine(line), 'l1', 'l2', 'l3', field)).toBe(REDACTED);
  });

  it('redacts the scrubbed_ forms like the names without prefix', async () => {
    const summary = 'Zusammenfassung des Anrufs (erfunden)';
    const transcript = 'Wortlaut mit Werkzeugaufrufen (erfunden)';
    const line = await logObject(
      atLevel(4, {
        call_id: 'call-ref-scrubbed',
        scrubbed_call_analysis: { call_summary: summary },
        scrubbed_transcript_with_tool_calls: transcript,
      }),
    );

    expect(line).toContain('call-ref-scrubbed');
    expect(line).not.toContain(summary);
    expect(line).not.toContain(transcript);
    const parent = valueAt(parseLine(line), 'l1', 'l2', 'l3');
    expect(valueAt(parent, 'scrubbed_call_analysis')).toBe(REDACTED);
    expect(valueAt(parent, 'scrubbed_transcript_with_tool_calls')).toBe(REDACTED);
  });

  it('keeps ids, figures and results of a call on the top level', async () => {
    const line = await logObject(RETELL_KEPT);

    expect(parseLine(line)).toMatchObject({ event: PROBE_EVENT, ...RETELL_KEPT });
  });

  it('keeps ids, figures and results of a call on level 4 beside a redacted call summary', async () => {
    const summary = 'Zusammenfassung neben Kennungen (erfunden)';
    const kept = { ...RETELL_KEPT, event: 'call_ended' };
    const line = await logObject(atLevel(4, { ...kept, call_summary: summary }));

    expect(valueAt(parseLine(line), 'l1', 'l2', 'l3')).toMatchObject(kept);
    expect(line).not.toContain(summary);
  });
});

// Weitere Namen fuer Notizen, Personal, Mehrzahl- und Sprachvarianten, Geheimnisse, Netzadressen und
// Abfragewerte. Der Wert ist je nach Feld ein Text, eine Liste oder ein ganzer Behaelter.
const MORE_REDACTED_FIELDS: readonly (readonly [string, (secret: string) => unknown])[] = [
  ['position_notes', (secret) => [secret, 'zweite Notiz (erfunden)']],
  ['notes', (secret) => secret],
  ['order_note', (secret) => secret],
  ['item_note', (secret) => secret],
  ['kitchen_note', (secret) => secret],
  ['created_by_name', (secret) => secret],
  ['closed_by_name', (secret) => secret],
  ['phones', (secret) => [secret]],
  ['addresses', (secret) => [secret]],
  ['emails', (secret) => [secret]],
  ['phoneNumbers', (secret) => [secret]],
  ['postcode', (secret) => secret],
  ['zipCode', (secret) => secret],
  ['zip_code', (secret) => secret],
  ['mobile', (secret) => secret],
  ['handy', (secret) => secret],
  ['telefonnummer', (secret) => secret],
  ['adresse', (secret) => secret],
  ['vorname', (secret) => secret],
  ['nachname', (secret) => secret],
  ['surname', (secret) => secret],
  ['customer', (secret) => ({ customer_ref: 'customer-ref-inner', info: secret })],
  ['recipient', (secret) => secret],
  ['street_line', (secret) => secret],
  ['address_line1', (secret) => secret],
  ['password', (secret) => secret],
  ['secret', (secret) => secret],
  ['apiKey', (secret) => secret],
  ['api_key', (secret) => secret],
  ['signature', (secret) => secret],
  ['stripe-signature', (secret) => secret],
  ['link', (secret) => secret],
  ['cookies', (secret) => ({ session: secret })],
  ['set-cookie', (secret) => [secret]],
  ['__Host-fluvo_session', (secret) => secret],
  ['ips', (secret) => [secret, '203.0.113.8']],
  ['client_ip', (secret) => secret],
  ['remote_ip', (secret) => secret],
  ['real_ip', (secret) => secret],
  ['x-forwarded-for', (secret) => secret],
  ['forwarded_for', (secret) => secret],
  ['forwarded', (secret) => secret],
  ['params', (secret) => [secret]],
  ['values', (secret) => [secret]],
  ['parameters', (secret) => [secret]],
  ['arguments', (secret) => [secret]],
  ['prefix', (secret) => secret],
];

describe('apps/api logger redacts further names of personal data, secrets and query values', () => {
  it.each(MORE_REDACTED_FIELDS)(
    'redacts %s on level 4 and keeps the id beside it',
    async (field, make) => {
      const secret = `Wert in ${field} (erfunden)`;
      const line = await logObject(
        atLevel(4, { order_id: 'order-ref-more', [field]: make(secret) }),
      );

      expect(line).toContain('order-ref-more');
      expect(line).not.toContain(secret);
      expect(valueAt(parseLine(line), 'l1', 'l2', 'l3', field)).toBe(REDACTED);
    },
  );

  it('keeps names of items, zones, errors and functions, amounts and times on level 4', async () => {
    const kept = {
      item_name: 'Pizza Probe',
      variant_name: 'gross',
      zone_name: 'Zone Nord',
      error_name: 'TypeError',
      function_name: 'create_quote',
      tip_cents: 150,
      from: '2026-12-09T10:00:00.000Z',
      to: '2026-12-09T11:00:00.000Z',
    };
    const line = await logObject(atLevel(4, kept));

    expect(valueAt(parseLine(line), 'l1', 'l2', 'l3')).toEqual(kept);
  });
});

describe('apps/api logger on level 6', () => {
  const parentPath = ['l1', 'l2', 'l3', 'l4', 'l5'];

  it('keeps a plain value under a harmless name', async () => {
    const line = await logObject(atLevel(6, { item_ref: 'item-ref-l6', quantity: 2 }));

    expect(valueAt(parseLine(line), ...parentPath)).toEqual({
      item_ref: 'item-ref-l6',
      quantity: 2,
    });
  });

  it('writes an object as [truncated]', async () => {
    const line = await logObject(atLevel(6, { nested: { item_ref: 'item-ref-l7' } }));

    expect(valueAt(parseLine(line), ...parentPath, 'nested')).toBe('[truncated]');
    expect(line).not.toContain('item-ref-l7');
  });

  it('redacts a personal field', async () => {
    const line = await logObject(atLevel(6, { contact_phone: PHONE }));

    expect(valueAt(parseLine(line), ...parentPath, 'contact_phone')).toBe(REDACTED);
    expectNoPhone(line, PHONE);
  });
});

// Weitere Namen fuer Rufnummern, Namen, Adressen, Orte, Geheimnisse, Netzadressen, Teile einer URL, Freitext
// und Empfaenger.
const FURTHER_REDACTED_FIELDS = [
  'mobile_number',
  'tel',
  'caller',
  'caller_id',
  'phone_e164',
  'handynummer',
  'given_name',
  'family_name',
  'address_line2',
  'straße',
  'street_name',
  'hausnummer',
  'postleitzahl',
  'ort',
  'stadt',
  'lat',
  'lng',
  'latitude',
  'longitude',
  'location',
  'client_secret',
  'secret_key',
  'webhook_secret',
  'private_key',
  'apiKeys',
  'secrets',
  'credentials',
  'passwd',
  'pins',
  'pin_code',
  'otp',
  'session',
  'session_id',
  'x-retell-signature',
  'x-api-key',
  'x-real-ip',
  'cf-connecting-ip',
  'rawHeaders',
  'query',
  'querystring',
  'search',
  'pathname',
  'originalUrl',
  'uri',
  'urls',
  'links',
  'comments',
  'hints',
  'details',
  'messages',
  'error_message',
  'errorMessage',
  'instructions',
  'customers',
  'recipients',
  'raw_body',
  'msg',
] as const;

describe('apps/api logger redacts further names on levels 2 and 4', () => {
  const cases = FURTHER_REDACTED_FIELDS.flatMap((field) => [
    [field, 2] as const,
    [field, 4] as const,
  ]);

  it.each(cases)('redacts %s on level %i and keeps the id beside it', async (field, level) => {
    const secret = `Wert in ${field} auf Ebene ${level} (erfunden)`;
    const line = await logObject(
      atLevel(level, { order_id: 'order-ref-further', [field]: secret }),
    );

    expect(line).toContain('order-ref-further');
    expect(line).not.toContain(secret);
    const path = Array.from({ length: level - 1 }, (_, index) => `l${index + 1}`);
    expect(valueAt(parseLine(line), ...path, field)).toBe(REDACTED);
  });

  it.each([2, 4])(
    'keeps amounts, names of things, routes and error kinds on level %i',
    async (level) => {
      const kept = {
        tip_cents: 150,
        item_name: 'Pizza Probe',
        route: '/api/orders/:id',
        error_type: 'validation',
        error_class: 'DatabaseError',
        cause_code: '23505',
        event: 'order.created',
        outcome: 'order_placed',
        reqId: 'req-7',
      };
      const line = await logObject(atLevel(level, kept));

      const path = Array.from({ length: level - 1 }, (_, index) => `l${index + 1}`);
      expect(valueAt(parseLine(line), ...path)).toEqual(kept);
    },
  );
});

// Namen des Personals tragen dieselbe Person wie `display_name` (ADR 0052); Namen von Dingen und Technik nicht.
const STAFF_NAME_FIELDS = [
  'staff_name',
  'driver_name',
  'actor_name',
  'owner_name',
  'employee_name',
] as const;

// Gelistete Namen mit einem Praefix davor: der Logger schwaerzt sie ueber die Endung.
const PREFIXED_FIELDS = [
  'customer_street',
  'quote_postal_code',
  'order_contact_name',
  'actor_display_name',
  'new_pin',
  'owner_pin_hash',
  'tool_args',
  'event_payload',
  'response_body',
  'request_headers',
  'customerStreet',
  'ownerPinHash',
] as const;

describe('apps/api logger redacts names of staff and prefixed personal fields on levels 2 and 4', () => {
  const cases = [...STAFF_NAME_FIELDS, ...PREFIXED_FIELDS].flatMap((field) => [
    [field, 2] as const,
    [field, 4] as const,
  ]);

  it.each(cases)('redacts %s on level %i and keeps the id beside it', async (field, level) => {
    const secret = `Wert in ${field} auf Ebene ${level} (erfunden)`;
    const line = await logObject(atLevel(level, { order_id: 'order-ref-staff', [field]: secret }));

    expect(line).toContain('order-ref-staff');
    expect(line).not.toContain(secret);
    const path = Array.from({ length: level - 1 }, (_, index) => `l${index + 1}`);
    expect(valueAt(parseLine(line), ...path, field)).toBe(REDACTED);
  });

  it.each([2, 4])(
    'keeps names of items, errors, functions and routes on level %i',
    async (level) => {
      const kept = {
        item_name: 'Pizza Probe',
        error_name: 'TypeError',
        function_name: 'create_quote',
        route_name: 'orders.create',
      };
      const line = await logObject(atLevel(level, kept));

      const path = Array.from({ length: level - 1 }, (_, index) => `l${index + 1}`);
      expect(valueAt(parseLine(line), ...path)).toEqual(kept);
    },
  );

  it.each([2, 4])('keeps the fields the operation reads on level %i', async (level) => {
    const kept = {
      event: 'voice.tool_failed',
      tenant_id: 'tenant-ref-ops',
      order_id: 'order-ref-ops',
      call_id: 'call-ref-ops',
      reqId: 'req-9',
      total_cents: 2_450,
      code: '23505',
      cause_code: 'ECONNRESET',
      error_class: 'DatabaseError',
      error_name: 'TypeError',
      tool: 'create_quote',
      outcome: 'escalated',
      problem: 'outside_delivery_area',
      issues: [{ path: 'contact_phone', code: 'too_small' }],
      limit: 20,
      item_name: 'Pizza Probe',
      route: '/api/orders/:id',
    };
    const line = await logObject(atLevel(level, kept));

    const path = Array.from({ length: level - 1 }, (_, index) => `l${index + 1}`);
    expect(valueAt(parseLine(line), ...path)).toEqual(kept);
  });
});
