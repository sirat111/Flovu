import { describe, expect, it } from 'vitest';
import type { CreateOrderOutcome } from '../api/new-order';
import type { ConnectionStatus } from '../connectivity/connectivity';
import {
  NO_OUTAGE_MARKS,
  hasVisibleOutageHint,
  nextOutageMarks,
  type OutageMarks,
} from './outage-marks';
import {
  addItem,
  applySendOutcome,
  createDraft,
  setCustomerField,
  submitDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';

// Marken der Eingaben, die während einer Störung offen waren (nur im Arbeitsspeicher, ADR 0042). Gemerkt
// wird, solange die App offline oder gestört ist, jede Eingabe mit Inhalt, jede gesperrte und jede
// sendende. Die Marke fällt weg, wenn die Eingabe geschlossen ist oder nach der Rückkehr ein NEUER
// Sendeversuch beginnt — nicht schon, weil die alte, während der Störung abgeschickte Anfrage nach der
// Rückkehr noch läuft. Wird eine solche Eingabe angelegt, bleibt die Marke: die Bestätigung sagt dann,
// dass sie während der Störung angelegt wurde. Bleibt alles gleich, kommt dieselbe Menge zurück.
// Erfundene Testdaten.

const DRAFT_A = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000a1';
const DRAFT_B = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000b2';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000c3';

const CREATED: CreateOrderOutcome = { status: 'created', orderId: ORDER_ID, orderNumber: '0091' };
const UNCLEAR: CreateOrderOutcome = { status: 'unclear' };

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function filled(id: string = DRAFT_A): OrderDraft {
  const withItem = ok(addItem(createDraft(id, 'pickup'), FUNGHI_ID, FUNGHI_LARGE));
  return ok(setCustomerField(withItem, 'phone', '+49 30 23125 621'));
}

function sending(draft: OrderDraft): {
  readonly draft: OrderDraft;
  readonly answer: (o: CreateOrderOutcome) => OrderDraft;
} {
  const sent = submitDraft(draft, null);
  if (!sent.ok) throw new Error(`test setup: ${sent.reason}`);
  return {
    draft: sent.draft,
    answer: (outcome) => applySendOutcome(sent.draft, sent.body, outcome),
  };
}

function step(
  marks: OutageMarks,
  drafts: readonly OrderDraft[],
  connection: ConnectionStatus,
): OutageMarks {
  return nextOutageMarks(marks, drafts, connection);
}

describe('nextOutageMarks: merken', () => {
  it('merkt offline eine Eingabe mit Inhalt, aber keine leere', () => {
    const marks = step(NO_OUTAGE_MARKS, [filled(), createDraft(DRAFT_B, 'pickup')], 'offline');

    expect(marks.has(DRAFT_A)).toBe(true);
    expect(marks.has(DRAFT_B)).toBe(false);
  });

  it('merkt auch bei gestörtem Server', () => {
    expect(step(NO_OUTAGE_MARKS, [filled()], 'degraded').has(DRAFT_A)).toBe(true);
  });

  it('merkt online und während der Prüfung nichts', () => {
    expect(step(NO_OUTAGE_MARKS, [filled()], 'online').size).toBe(0);
    expect(step(NO_OUTAGE_MARKS, [filled()], 'checking').size).toBe(0);
  });

  it('merkt offline eine sendende und eine gesperrte Eingabe', () => {
    const inFlight = sending(filled(DRAFT_A)).draft;
    const lockedDraft = sending(filled(DRAFT_B)).answer(UNCLEAR);

    const marks = step(NO_OUTAGE_MARKS, [inFlight, lockedDraft], 'offline');

    expect(marks.has(DRAFT_A)).toBe(true);
    expect(marks.has(DRAFT_B)).toBe(true);
  });

  it('liefert dieselbe Menge, wenn sich nichts ändert', () => {
    const drafts = [filled()];
    const marks = step(NO_OUTAGE_MARKS, drafts, 'offline');

    expect(step(marks, drafts, 'offline')).toBe(marks);
    expect(step(marks, drafts, 'online')).toBe(marks);
    expect(step(NO_OUTAGE_MARKS, drafts, 'online')).toBe(NO_OUTAGE_MARKS);
  });
});

describe('nextOutageMarks: wegfallen', () => {
  it('fällt weg, wenn die Eingabe verworfen oder geschlossen ist', () => {
    const marks = step(NO_OUTAGE_MARKS, [filled()], 'offline');

    expect(step(marks, [], 'online').has(DRAFT_A)).toBe(false);
    expect(step(marks, [], 'offline').has(DRAFT_A)).toBe(false);
  });

  it('fällt weg, wenn nach der Rückkehr ein neuer Sendeversuch beginnt (Anlegen nach der Rückkehr)', () => {
    const draft = filled();
    const marks = step(NO_OUTAGE_MARKS, [draft], 'offline');
    const back = step(marks, [draft], 'online');
    expect(back.has(DRAFT_A)).toBe(true);

    const fresh = sending(draft);
    const afterSend = step(back, [fresh.draft], 'online');
    expect(afterSend.has(DRAFT_A)).toBe(false);

    // Danach angelegt: kein Hinweis „während der Störung angelegt“.
    expect(step(afterSend, [fresh.answer(CREATED)], 'online').has(DRAFT_A)).toBe(false);
  });

  it('fällt weg, wenn eine gesperrte Eingabe nach der Rückkehr erneut gesendet wird', () => {
    const lockedDraft = sending(filled()).answer(UNCLEAR);
    const marks = step(step(NO_OUTAGE_MARKS, [lockedDraft], 'offline'), [lockedDraft], 'online');
    expect(marks.has(DRAFT_A)).toBe(true);

    const retry = submitDraft(lockedDraft, null);
    if (!retry.ok) throw new Error('test setup: retry');

    expect(step(marks, [retry.draft], 'online').has(DRAFT_A)).toBe(false);
  });
});

describe('nextOutageMarks: geleert', () => {
  it('fällt weg, wenn die Eingabe während der Störung geleert wird', () => {
    const marks = step(NO_OUTAGE_MARKS, [filled()], 'offline');
    expect(marks.has(DRAFT_A)).toBe(true);

    const cleared = createDraft(DRAFT_A, 'pickup');

    expect(step(marks, [cleared], 'offline').has(DRAFT_A)).toBe(false);
  });

  it('kommt zurück, wenn die geleerte Eingabe während der Störung wieder Inhalt bekommt', () => {
    const marks = step(NO_OUTAGE_MARKS, [filled()], 'offline');
    const cleared = step(marks, [createDraft(DRAFT_A, 'pickup')], 'offline');

    expect(step(cleared, [filled()], 'offline').has(DRAFT_A)).toBe(true);
  });
});

// Ob eine Marke nach der Rückkehr einen sichtbaren Hinweis erzeugt: an einer gesperrten Eingabe und an
// einer änderbaren mit Inhalt — nicht an einer leeren, einer noch sendenden oder einer angelegten.
describe('hasVisibleOutageHint', () => {
  it('ist wahr für eine markierte Eingabe mit Inhalt und für eine markierte gesperrte', () => {
    const draft = filled();
    expect(hasVisibleOutageHint(step(NO_OUTAGE_MARKS, [draft], 'offline'), [draft])).toBe(true);

    const lockedDraft = sending(filled()).answer(UNCLEAR);
    expect(
      hasVisibleOutageHint(step(NO_OUTAGE_MARKS, [lockedDraft], 'offline'), [lockedDraft]),
    ).toBe(true);
  });

  it('ist falsch ohne Marke, für eine sendende und für eine angelegte', () => {
    expect(hasVisibleOutageHint(NO_OUTAGE_MARKS, [filled()])).toBe(false);

    const inFlight = sending(filled());
    const marks = step(NO_OUTAGE_MARKS, [inFlight.draft], 'offline');
    expect(hasVisibleOutageHint(marks, [inFlight.draft])).toBe(false);

    const created = inFlight.answer(CREATED);
    expect(hasVisibleOutageHint(step(marks, [created], 'online'), [created])).toBe(false);
  });
});

describe('nextOutageMarks: alte Anfrage läuft nach der Rückkehr noch', () => {
  it('bleibt, solange die während der Störung abgeschickte Anfrage noch läuft', () => {
    const inFlight = sending(filled());
    const marks = step(NO_OUTAGE_MARKS, [inFlight.draft], 'offline');

    const back = step(marks, [inFlight.draft], 'online');

    expect(back.has(DRAFT_A)).toBe(true);
  });

  it('bleibt, wenn diese Anfrage nach der Rückkehr angelegt meldet — für den Hinweis an der Bestätigung', () => {
    const inFlight = sending(filled());
    const marks = step(NO_OUTAGE_MARKS, [inFlight.draft], 'offline');
    const back = step(marks, [inFlight.draft], 'online');

    const created = step(back, [inFlight.answer(CREATED)], 'online');

    expect(created.has(DRAFT_A)).toBe(true);
  });

  it('bleibt auch, wenn sie noch während der Störung angelegt meldet', () => {
    const inFlight = sending(filled());
    const marks = step(NO_OUTAGE_MARKS, [inFlight.draft], 'offline');

    expect(step(marks, [inFlight.answer(CREATED)], 'offline').has(DRAFT_A)).toBe(true);
  });

  it('fällt nach einer gesperrten alten Anfrage erst beim neuen Versuch weg', () => {
    const inFlight = sending(filled());
    const marks = step(NO_OUTAGE_MARKS, [inFlight.draft], 'offline');
    const lockedDraft = inFlight.answer(UNCLEAR);
    const back = step(step(marks, [lockedDraft], 'offline'), [lockedDraft], 'online');
    expect(back.has(DRAFT_A)).toBe(true);

    const retry = submitDraft(lockedDraft, null);
    if (!retry.ok) throw new Error('test setup: retry');
    expect(step(back, [retry.draft], 'online').has(DRAFT_A)).toBe(false);
  });
});
