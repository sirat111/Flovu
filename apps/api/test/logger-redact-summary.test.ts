import { describe, expect, it } from 'vitest';
import { isRedactedField } from '../src/log-sanitize.js';
import { appLogLines, PROBE_EVENT, probeLine } from './helpers/log-capture.js';

// Die Zusammenfassung eines Angebots nennt Name, Strasse und Hausnummer des Anrufers (ADR 0070). Landet sie aus
// Versehen in einem Logaufruf, schwaerzt der Logger sie nach dem Feldnamen, auch als Endung. Erfundene Werte.

const SUMMARY = 'Zwei Pizza, in die Erfundene Gasse 12, auf den Namen Testkund (erfunden).';

describe('log redaction of a quote summary', () => {
  it.each(['summary', 'quote_summary', 'quoteSummary'])('redacts the field %s', (key) => {
    expect(isRedactedField(key)).toBe(true);
  });

  it('writes no summary into a log line', async () => {
    const lines = await appLogLines((app) => {
      app.log.info(
        { event: PROBE_EVENT, summary: SUMMARY, answer: { quote_summary: SUMMARY } },
        'probe',
      );
    });
    const line = probeLine(lines);
    for (const part of ['Erfundene Gasse', 'Testkund']) expect(line).not.toContain(part);
  });
});
