import { describe, expect, it } from 'vitest';
import {
  ErrorReportSchema,
  SERVER_ERROR_KINDS,
  ServerErrorKindSchema,
  WatcherMessageSchema,
} from '../src/index.js';

// Hinweis an den Waechter bei jedem Beginn eines Zugriffs auf den Betrieb eines Restaurants (ADR 0075 Punkt 6,
// ADR 0060): eine eigene Art in der festen Liste, mit festem Fehlertyp und ohne Route.

const KIND = 'server.operator_customer_access_started';

describe('server error kind for the start of a customer access', () => {
  it('is in the fixed list of server error kinds', () => {
    expect(SERVER_ERROR_KINDS).toContain(KIND);
    expect(ServerErrorKindSchema.safeParse(KIND).success).toBe(true);
  });

  it('fits a report and a watcher message with its fixed error type and no route', () => {
    const at = '2026-12-18T09:00:00.000Z';
    const report = {
      report_id: '7e57e57e-0000-4000-8000-000000000001',
      source: 'server',
      kind: KIND,
      error_type: 'customer_access_started',
      route: 'none',
      version: 'build-2026-12-18',
      at,
    };
    expect(ErrorReportSchema.safeParse(report).success).toBe(true);
    const message = {
      report_id: report.report_id,
      message: 'error',
      source: 'server',
      kind: KIND,
      error_type: 'customer_access_started',
      route: 'none',
      version: report.version,
      first_at: at,
      last_at: at,
      count: 1,
    };
    expect(WatcherMessageSchema.safeParse(message).success).toBe(true);
  });
});
