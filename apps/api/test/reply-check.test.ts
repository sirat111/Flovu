import { randomBytes, randomUUID } from 'node:crypto';
import { fastify } from 'fastify';
import { z } from 'zod';
import type { ErrorReport, ErrorReporter } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import {
  checkOutcome,
  checkReply,
  InvalidReplyError,
  sendOutcome,
  type CheckedOutcome,
} from '../src/http-result.js';

// Der Server prüft jede Antwort streng, bevor er sie schickt (ADR 0025, Nachtrag zur Antwort-Seite): Die Oberflächen
// überlesen unbekannte Felder, deshalb hält allein diese Prüfung ein fremdes Feld zurück. Scheitert sie, geht nichts
// von der Antwort hinaus, und weder die Fehlerantwort noch das Protokoll noch die Meldung trägt einen Feldwert.

// Erfundene Kontrollwerte: stehen für Name, Rufnummer und PIN in einer Antwort, die ihr Schema verletzt.
const CONTROL_NAME = 'Kontrollwert-Erika-Beispiel-erfunden';
const CONTROL_PHONE = '+49 30 23125 417';
const CONTROL_PIN = '904417';
const FIXED_NOW = new Date('2026-12-24T09:30:00.000Z');
const PROBE_ROUTE = '/api/probe/reply';

const PersonSchema = z.strictObject({ id: z.uuid(), display_name: z.string().min(1) });
const SavedSchema = z.strictObject({ ok: z.literal(true), id: z.uuid() });
const NameTakenSchema = z.strictObject({
  ok: z.literal(false),
  error: z.literal('name_taken'),
  taken_by: z.uuid(),
});

const ID = '6f1c1f0e-8a52-4c1b-9d55-2f3f8f0f4a11';

function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('erwartet war ein Wurf');
}

// Alles, was an einem Fehler hängt: Meldung, Stack und eigene Felder.
function everythingOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return [error.name, error.message, error.stack ?? '', JSON.stringify(error)].join('\n');
}

describe('checkReply', () => {
  it('hands back exactly what the schema reads', () => {
    const person = { id: ID, display_name: 'Annahme 1 (erfunden)' };
    expect(checkReply(PersonSchema, person)).toEqual(person);
  });

  it('refuses a reply with a field the schema does not know', () => {
    const error = thrownBy(() =>
      checkReply(PersonSchema, { id: ID, display_name: 'Annahme 1 (erfunden)', pin: CONTROL_PIN }),
    );
    expect(error).toBeInstanceOf(InvalidReplyError);
    expect(error instanceof InvalidReplyError ? error.issues : []).toEqual([
      { path: '', code: 'unrecognized_keys' },
    ]);
  });

  it('names path and code of a wrong field, never its value', () => {
    const error = thrownBy(() =>
      checkReply(z.strictObject({ people: z.array(PersonSchema) }), {
        people: [{ id: CONTROL_PHONE, display_name: CONTROL_NAME, phone: CONTROL_PHONE }],
      }),
    );
    expect(error).toBeInstanceOf(InvalidReplyError);
    const issues = error instanceof InvalidReplyError ? error.issues : [];
    expect(issues.length).toBeGreaterThan(0);
    for (const issue of issues) {
      expect(Object.keys(issue).sort()).toEqual(['code', 'path']);
      expect(issue.path.startsWith('people.0')).toBe(true);
    }
    const everything = everythingOf(error);
    expect(everything).not.toContain(CONTROL_NAME);
    expect(everything).not.toContain(CONTROL_PHONE);
  });
});

// Was von einem geprüften Ergebnis hinausgeht: Status und Körper.
async function sent(
  checked: CheckedOutcome,
  okStatus: 200 | 201 = 200,
): Promise<{ readonly status: number; readonly body: unknown }> {
  const app = fastify();
  app.get('/outcome', async (_request, reply) => {
    await sendOutcome(reply, checked, okStatus);
    return reply;
  });
  try {
    const res = await app.inject({ method: 'GET', url: '/outcome' });
    return { status: res.statusCode, body: res.json() };
  } finally {
    await app.close();
  }
}

describe('checkOutcome', () => {
  it('checks a success against the schema of the success and sends it with the given status', async () => {
    const checked = checkOutcome({ ok: true, id: ID }, SavedSchema, NameTakenSchema);
    expect(await sent(checked, 201)).toEqual({ status: 201, body: { ok: true, id: ID } });
  });

  it('refuses a success that carries a foreign field', () => {
    const leaking: { ok: true; id: string } = Object.assign(
      { ok: true as const, id: ID },
      { contact_name: CONTROL_NAME },
    );
    const error = thrownBy(() => checkOutcome(leaking, SavedSchema, NameTakenSchema));
    expect(error).toBeInstanceOf(InvalidReplyError);
    expect(everythingOf(error)).not.toContain(CONTROL_NAME);
  });

  it('checks a rejection that goes out whole (409) against the schema of the rejection', async () => {
    const taken = { ok: false as const, error: 'name_taken' as const, taken_by: ID };
    expect(await sent(checkOutcome(taken, SavedSchema, NameTakenSchema))).toEqual({
      status: 409,
      body: taken,
    });
    const leaking: typeof taken = Object.assign({ ...taken }, { display_name: CONTROL_NAME });
    const error = thrownBy(() => checkOutcome(leaking, SavedSchema, NameTakenSchema));
    expect(error).toBeInstanceOf(InvalidReplyError);
    expect(everythingOf(error)).not.toContain(CONTROL_NAME);
  });

  it('lets a rejection with 409 that no schema reads carry its code and nothing else', async () => {
    const busy = { ok: false as const, error: 'day_closed' as const };
    expect(await sent(checkOutcome(busy, SavedSchema, NameTakenSchema))).toEqual({
      status: 409,
      body: busy,
    });
    const leaking: typeof busy = Object.assign({ ...busy }, { display_name: CONTROL_NAME });
    const error = thrownBy(() => checkOutcome(leaking, SavedSchema, NameTakenSchema));
    expect(error).toBeInstanceOf(InvalidReplyError);
    expect(everythingOf(error)).not.toContain(CONTROL_NAME);
  });

  it('keeps only the code of a rejection that goes out without details', async () => {
    const notFound: { ok: false; error: 'not_found' } = Object.assign(
      { ok: false as const, error: 'not_found' as const },
      { display_name: CONTROL_NAME },
    );
    expect(await sent(checkOutcome(notFound, SavedSchema, NameTakenSchema))).toEqual({
      status: 404,
      body: { error: 'not_found' },
    });
  });
});

function fixedDeps(): ApiDeps {
  return {
    now: () => FIXED_NOW,
    newId: () => randomUUID(),
    randomBytes: (size: number) => randomBytes(size),
  };
}

function fakeReporter(): { readonly reporter: ErrorReporter; readonly reports: ErrorReport[] } {
  const reports: ErrorReport[] = [];
  return {
    reports,
    reporter: {
      report(report) {
        reports.push(report);
      },
    },
  };
}

describe('a route whose reply breaks its schema', () => {
  it('answers 500 without the reply, and neither answer, log nor report carries a field value', async () => {
    const lines: string[] = [];
    const { reporter, reports } = fakeReporter();
    const app = buildApp({
      deps: fixedDeps(),
      log: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
      errorReporter: () => reporter,
    });
    app.get(PROBE_ROUTE, async (_request, reply) =>
      reply.code(200).send(
        checkReply(z.strictObject({ people: z.array(PersonSchema) }), {
          people: [
            { id: ID, display_name: CONTROL_NAME, phone: CONTROL_PHONE, pin: CONTROL_PIN },
            { id: CONTROL_PIN, display_name: CONTROL_NAME },
          ],
        }),
      ),
    );
    try {
      const res = await app.inject({ method: 'GET', url: PROBE_ROUTE });
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'internal_error' });

      const invalid = lines
        .map((line): unknown => JSON.parse(line))
        .find(
          (entry) =>
            typeof entry === 'object' &&
            entry !== null &&
            'event' in entry &&
            entry.event === 'invalid_reply',
        );
      expect(invalid).toMatchObject({
        level: 50,
        route: PROBE_ROUTE,
        issues: [
          { path: 'people.0', code: 'unrecognized_keys' },
          { path: 'people.1.id', code: 'invalid_format' },
        ],
      });

      const everything = [res.body, ...lines, JSON.stringify(reports)].join('\n');
      expect(everything).not.toContain(CONTROL_NAME);
      expect(everything).not.toContain(CONTROL_PHONE);
      expect(everything).not.toContain(CONTROL_PHONE.replace(/\s/g, ''));
      // Zeitstempel und Antwortdauer sind beliebige Ziffern und könnten die Ziffernfolge zufällig enthalten.
      const withoutClock = everything
        .replace(/"time":\d+,?/g, '')
        .replace(/"responseTime":[\d.e+-]+,?/g, '');
      expect(withoutClock).not.toContain(CONTROL_PIN);
      expect(reports).toHaveLength(1);
    } finally {
      await app.close();
    }
  });
});
