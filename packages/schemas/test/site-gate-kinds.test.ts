import { describe, expect, it } from 'vitest';
import { ErrorReportSchema, SERVER_ERROR_KINDS, ServerErrorKindSchema } from '../src/index.js';

// Meldungen der Tuer des Website-Bereichs (ADR 0081 Punkt 2, ADR 0060): ein abgewiesener Dienst-Schluessel und eine
// unbrauchbare Internet-Adresse des Gastes bei richtigem Schluessel, je eine eigene Art in der festen Liste.

const KINDS = ['server.site_key_rejected', 'server.site_guest_address_unusable'] as const;

describe('server error kinds of the website door', () => {
  it.each(KINDS)('%s is in the fixed list of server error kinds', (kind) => {
    expect(SERVER_ERROR_KINDS).toContain(kind);
    expect(ServerErrorKindSchema.safeParse(kind).success).toBe(true);
  });

  it.each(KINDS)('%s fits a report from a path of the website area', (kind) => {
    const report = {
      report_id: '7e57e57e-0000-4000-8000-000000000306',
      source: 'server',
      kind,
      error_type: 'site_gate',
      route: '/api/public/site/*',
      version: 'build-2026-12-29',
      at: '2026-12-29T18:00:00.000Z',
    };
    expect(ErrorReportSchema.safeParse(report).success).toBe(true);
  });
});
