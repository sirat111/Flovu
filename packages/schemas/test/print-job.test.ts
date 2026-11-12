import { describe, expect, it } from 'vitest';
// Literal-Unions eines Druckauftrags (`print_jobs`, ADR 0056 Punkt 6). Zustand und Herkunft sind getrennte Felder:
// `status` traegt nur den Zustand, `triggered_by` nur den Ausloeser. Exemplar und Bon-Art heissen wie
// im Datenwoerterbuch. Die Datenbank prueft dieselben Werte per CHECK (print-jobs.db.test.ts).
import {
  PrintBonTypeSchema,
  PrintCopyLabelSchema,
  PrintJobStatusSchema,
  PrintJobTriggerSchema,
} from '@fluvo/schemas';

describe('print job literal unions', () => {
  it('status knows exactly the five states of ADR 0056', () => {
    expect(PrintJobStatusSchema.options).toEqual([
      'queued',
      'fetched',
      'printed',
      'failed',
      'withdrawn',
    ]);
  });

  it('copy label knows the two delivery copies and the single copy (ADR 0008)', () => {
    expect(PrintCopyLabelSchema.options).toEqual(['station', 'fahrer_kunde', 'single']);
  });

  it('bon type knows first print, changed bon and reprint', () => {
    expect(PrintBonTypeSchema.options).toEqual(['initial', 'changed', 'reprint']);
  });

  it('trigger knows acknowledgement, the two-minute timeout and a deliberate tap', () => {
    expect(PrintJobTriggerSchema.options).toEqual(['ack', 'timeout', 'manual']);
  });

  it('keeps state and trigger apart: no state is a trigger and no trigger is a state', () => {
    for (const trigger of PrintJobTriggerSchema.options) {
      expect(PrintJobStatusSchema.safeParse(trigger).success, trigger).toBe(false);
    }
    expect(PrintJobStatusSchema.safeParse('unacked_print').success).toBe(false);
  });
});
