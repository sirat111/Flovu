import type { ServerErrorKind } from '@fluvo/schemas';
import { fastify, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { ServerErrorContext } from '../../src/error-report/point.js';
import { PairedAccessAuditFailed } from '../../src/restaurant-access-log.js';
import { StaffAccessStartLeftOpen } from '../../src/staff-access/access-audit.js';
import { createStaffAccessEnding } from '../../src/staff-access/end-of-access.js';

// Ein Beginn, der im Betreiber-Protokoll ohne Ende stehen blieb (ADR 0075 Nachtrag 2026-12-18 Punkt 7): Der Fehler
// entsteht aus dem einen gescheiterten Doppel-Schreibvorgang und traegt dessen Klassen und SQLSTATE; die Ende-Stelle
// benennt ihn mit Meldung und Logzeile und wirft dabei nie, auch nicht mit einem Logger, der wirft.
//
// Erfundene Kennungen mit dem Praefix 7e57e57e.

const RESTAURANT = '7e57e57e-0000-4000-8000-0000000000b1';
const FAILURE_TEXT = 'erfundene Stoerung beim Beginn 0712';
const SQLSTATE = '08006';

class InventedRestaurantLogOutage extends Error {
  override readonly name = 'InventedRestaurantLogOutage';
}

class InventedOperatorLogOutage extends Error {
  override readonly name = 'InventedOperatorLogOutage';
  readonly code = SQLSTATE;
}

class InventedLogOutage extends Error {
  override readonly name = 'InventedLogOutage';
}

interface Report {
  readonly kind: ServerErrorKind;
  readonly context: ServerErrorContext | undefined;
}

let logger: FastifyInstance | undefined;

afterEach(async () => {
  await logger?.close();
  logger = undefined;
});

function bothFailed(): PairedAccessAuditFailed {
  return new PairedAccessAuditFailed([
    new InventedRestaurantLogOutage(FAILURE_TEXT),
    new InventedOperatorLogOutage(FAILURE_TEXT),
  ]);
}

describe('the error of a start left open', () => {
  it('takes the classes, the SQLSTATE and the cause from the one failed paired write', () => {
    const failed = bothFailed();
    const open = new StaffAccessStartLeftOpen(failed);
    expect(open.causeClasses).toEqual(['InventedRestaurantLogOutage', 'InventedOperatorLogOutage']);
    expect(open.code).toBe(SQLSTATE);
    expect(open.cause).toBe(failed);
    expect(open.message).not.toContain(FAILURE_TEXT);
  });
});

describe('naming a start left open', () => {
  it('never throws with a logger that throws, and still reports the gap', () => {
    logger = fastify({
      logger: {
        level: 'info',
        stream: {
          write: () => {
            throw new InventedLogOutage(FAILURE_TEXT);
          },
        },
      },
    });
    const reports: Report[] = [];
    const ending = createStaffAccessEnding({
      sinks: [],
      log: logger.log,
      report: { server: (kind, _error, context) => void reports.push({ kind, context }) },
    });

    expect(() =>
      ending.startLeftOpen(RESTAURANT, new StaffAccessStartLeftOpen(bothFailed())),
    ).not.toThrow();

    expect(reports).toEqual([
      {
        kind: 'server.operator_audit_failed',
        context: {
          route: 'none',
          errorType: 'customer_access_start_left_open',
          tenantId: RESTAURANT,
        },
      },
    ]);
  });
});
