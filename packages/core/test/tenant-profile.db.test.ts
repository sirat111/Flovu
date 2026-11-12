import { readTenantProfile, setTenantContact } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { SetTenantContactInput } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Adresse und Telefon des Restaurants im Kern gegen echtes PostgreSQL als `fluvo_app` (Bon-Inhalte E10). Der Leseweg
// liefert Name, Zeitzone und die vier Kontaktfelder des eigenen Restaurants; ihn liest spaeter das Bon-Layout. Nur der
// Inhaber setzt die Felder (ADR 0019). Jede echte Aenderung steht genau einmal im Protokoll, mit den Namen der
// geaenderten Felder, nie mit den Werten. Leer heisst nicht gesetzt und wird als NULL gespeichert. Erfundene Testdaten.

const OWNER = 'user:0a11ce00-0000-4000-8000-000000000124';
const ANNAHME = 'user:0a22ce00-0000-4000-8000-000000000124';
const owner = { role: 'owner', actor: OWNER } as const;
const annahme = { role: 'annahme', actor: ANNAHME } as const;

const CONTACT = {
  street_line: 'Musterweg 12 (erfunden)',
  postal_code: '99901',
  city: 'Neudorf (erfunden)',
  phone: '+49 30 23125 124',
} as const;

const NOTHING = { street_line: null, postal_code: null, city: null, phone: null } as const;

type EventRow = { type: string; actor: string; payload: Record<string, unknown> };
type ContactRow = {
  street_line: string | null;
  postal_code: string | null;
  city: string | null;
  phone: string | null;
};

describe('tenant profile', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function tenant(label: string, timezone = 'Europe/Berlin'): Promise<string> {
    const t = await seedTenant(migrator, { name: `Pizzeria ${label} (erfunden)`, timezone });
    return t.id;
  }

  async function contactEvents(tenantId: string): Promise<EventRow[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<EventRow>(
        `select type, actor, payload from order_events
          where type = 'tenant.contact_changed' order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  // Die gespeicherten Werte selbst, an der Lese-Funktion vorbei: Leer darf nie als '' landen.
  async function storedContact(tenantId: string): Promise<ContactRow | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<ContactRow>(
        `select street_line, postal_code, city, phone from tenants where id = $1`,
        [tenantId],
      );
      return res.rows[0];
    });
  }

  function set(tenantId: string, input: SetTenantContactInput) {
    return withTenant(tenantId, (tx) => setTenantContact(tx, input));
  }

  function read(tenantId: string) {
    return withTenant(tenantId, (tx) => readTenantProfile(tx));
  }

  describe('readTenantProfile', () => {
    it('reads name and time zone of a new restaurant with no contact data set', async () => {
      const t = await tenant('Neu', 'Europe/Vienna');
      expect(await read(t)).toEqual({
        name: 'Pizzeria Neu (erfunden)',
        timezone: 'Europe/Vienna',
        ...NOTHING,
      });
    });
  });

  describe('setTenantContact', () => {
    it('sets the four fields for the owner, logs the field names and the profile reads them', async () => {
      const t = await tenant('Kontakt');
      expect(await set(t, { ...owner, ...CONTACT })).toEqual({ ok: true, changed: true });

      expect(await read(t)).toEqual({
        name: 'Pizzeria Kontakt (erfunden)',
        timezone: 'Europe/Berlin',
        ...CONTACT,
      });
      expect(await contactEvents(t)).toEqual([
        {
          type: 'tenant.contact_changed',
          actor: OWNER,
          payload: { fields: ['street_line', 'postal_code', 'city', 'phone'] },
        },
      ]);
    });

    it('stores trimmed values', async () => {
      const t = await tenant('Getrimmt');
      await set(t, {
        ...owner,
        street_line: '  Musterweg 12 (erfunden) ',
        postal_code: ' 99901',
        city: 'Neudorf (erfunden)  ',
        phone: ' +49 30 23125 124 ',
      });
      expect(await storedContact(t)).toEqual(CONTACT);
    });

    it('writes no event when nothing changes', async () => {
      const t = await tenant('Unveraendert');
      await set(t, { ...owner, ...CONTACT });
      expect(await set(t, { ...owner, ...CONTACT })).toEqual({ ok: true, changed: false });
      // Nur Rand-Leerraum anders: derselbe gespeicherte Wert, keine Aenderung.
      expect(await set(t, { ...owner, ...CONTACT, phone: ` ${CONTACT.phone} ` })).toEqual({
        ok: true,
        changed: false,
      });
      expect(await contactEvents(t)).toHaveLength(1);
    });

    it('also writes no event when an empty restaurant stays empty', async () => {
      const t = await tenant('Leer bleibt leer');
      expect(await set(t, { ...owner, ...NOTHING })).toEqual({ ok: true, changed: false });
      expect(await contactEvents(t)).toEqual([]);
    });

    it('names only the fields that changed', async () => {
      const t = await tenant('Teilweise');
      await set(t, { ...owner, ...CONTACT });
      await set(t, { ...owner, ...CONTACT, phone: '030 23125-125' });
      const events = await contactEvents(t);
      expect(events.map((e) => e.payload)).toEqual([
        { fields: ['street_line', 'postal_code', 'city', 'phone'] },
        { fields: ['phone'] },
      ]);
    });

    it('clears a field with null or an empty text and stores NULL, never an empty text', async () => {
      const t = await tenant('Leeren');
      await set(t, { ...owner, ...CONTACT });
      expect(
        await set(t, { ...owner, ...CONTACT, street_line: null, city: '', phone: '   ' }),
      ).toEqual({ ok: true, changed: true });

      expect(await storedContact(t)).toEqual({
        street_line: null,
        postal_code: CONTACT.postal_code,
        city: null,
        phone: null,
      });
      expect((await read(t)).phone).toBeNull();
      expect((await contactEvents(t)).at(-1)?.payload).toEqual({
        fields: ['street_line', 'city', 'phone'],
      });
    });

    it('never writes a value into the event log', async () => {
      const t = await tenant('Ohne Werte');
      await set(t, { ...owner, ...CONTACT });
      const logged = JSON.stringify(await contactEvents(t));
      for (const value of Object.values(CONTACT)) expect(logged).not.toContain(value);
    });

    it('forbids the annahme role and changes nothing', async () => {
      const t = await tenant('Annahme');
      expect(await set(t, { ...annahme, ...CONTACT })).toEqual({ ok: false, error: 'forbidden' });
      expect(await storedContact(t)).toEqual(NOTHING);
      expect(await contactEvents(t)).toEqual([]);
    });

    it.each([
      ['an escape sequence in the phone', { phone: '030\u001b@' }],
      ['letters in the phone', { phone: '030 PIZZA' }],
      ['a street line that is too long', { street_line: 'a'.repeat(201) }],
      ['a line break in the city', { city: 'Neudorf\n(erfunden)' }],
    ])('rejects %s as invalid_input and changes nothing', async (label, broken) => {
      const t = await tenant(`Ungueltig ${label}`);
      // Der Befehl prueft seine Eingabe selbst; der Test reicht sie roh durch wie ein fehlerhafter Aufrufer.
      const raw: unknown = { ...owner, ...CONTACT, ...broken };
      const result = await set(t, raw as SetTenantContactInput);
      expect(result).toEqual({ ok: false, error: 'invalid_input' });
      expect(await storedContact(t)).toEqual(NOTHING);
      expect(await contactEvents(t)).toEqual([]);
    });
  });

  describe('two tenants', () => {
    it('sets the contact data only for the own restaurant and each reads only its own', async () => {
      const a = await tenant('Zwei A');
      const b = await tenant('Zwei B', 'Europe/Zurich');
      await set(b, {
        ...owner,
        street_line: 'Beispielgasse 3 (erfunden)',
        postal_code: '9990',
        city: 'Altdorf (erfunden)',
        phone: '+49 30 23125 125',
      });

      await set(a, { ...owner, ...CONTACT });

      expect(await read(a)).toEqual({
        name: 'Pizzeria Zwei A (erfunden)',
        timezone: 'Europe/Berlin',
        ...CONTACT,
      });
      expect(await read(b)).toEqual({
        name: 'Pizzeria Zwei B (erfunden)',
        timezone: 'Europe/Zurich',
        street_line: 'Beispielgasse 3 (erfunden)',
        postal_code: '9990',
        city: 'Altdorf (erfunden)',
        phone: '+49 30 23125 125',
      });
      expect(await contactEvents(a)).toHaveLength(1);
      expect(await contactEvents(b)).toHaveLength(1);
    });
  });
});
