import { fastify, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createStaffAccessEndWriter,
  type EndedStaffAccess,
  type StaffAccessAuditEntry,
} from '../../src/staff-access/access-audit.js';

// Der Schreiber eines Endes (ADR 0075 Punkt 4): Er gibt das Ende mit seinem Grund an das hereingereichte Schreiben
// weiter und wirft nie. Scheitert das Schreiben, bleibt es bei einer Logzeile mit dem Restaurant und einer Meldung; nie
// das Konto, nie der Text des Fehlers. Erfundene Kennungen mit dem Praefix 7e57e57e.

const ACCOUNT = '7e57e57e-0000-4000-8000-0000000000a1';
const RESTAURANT = '7e57e57e-0000-4000-8000-0000000000b1';
const FAILURE_TEXT = 'erfundene Stoerung beim Schreiben 0712';
const ACCESS: EndedStaffAccess = { accountId: ACCOUNT, tenantId: RESTAURANT };

let logger: FastifyInstance | undefined;

afterEach(async () => {
  await logger?.close();
  logger = undefined;
});

function setup(write: (entry: StaffAccessAuditEntry) => Promise<void>) {
  const lines: string[] = [];
  logger = fastify({
    logger: { level: 'info', stream: { write: (line: string) => void lines.push(line) } },
  });
  const failures: { readonly error: unknown; readonly access: EndedStaffAccess }[] = [];
  const writeEnd = createStaffAccessEndWriter({
    write,
    log: logger.log,
    onFailure: (error, access) => void failures.push({ error, access }),
  });
  return { writeEnd, lines, failures };
}

describe('the writer of the end of an access', () => {
  it('hands the end on with its reason', async () => {
    const written: StaffAccessAuditEntry[] = [];
    const s = setup(async (entry) => void written.push(entry));
    await s.writeEnd(ACCESS, 'left');
    expect(written).toEqual([
      { event: 'ended', accountId: ACCOUNT, tenantId: RESTAURANT, reason: 'left' },
    ]);
    expect(s.failures).toEqual([]);
  });

  it('never throws when writing fails, and logs and reports it without account or text', async () => {
    const failure = new Error(FAILURE_TEXT);
    const s = setup(() => Promise.reject(failure));
    await expect(s.writeEnd(ACCESS, 'expired')).resolves.toBeUndefined();
    expect(s.failures).toEqual([{ error: failure, access: ACCESS }]);
    const lines = s.lines.filter((line) => line.includes('"event":"staff_access.audit_failed"'));
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      expect.objectContaining({ level: 50, audit_event: 'ended', tenant_id: RESTAURANT }),
    ]);
    const text = s.lines.join('\n');
    for (const secret of [ACCOUNT, FAILURE_TEXT]) expect(text).not.toContain(secret);
  });
});
