import { describe, expect, it } from 'vitest';
import {
  CreateOrderBodySchema,
  MAX_CONTACT_NAME_LENGTH,
  MAX_CONTACT_PHONE_LENGTH,
  MAX_NOTE_LENGTH,
  type CreateOrderBody,
} from '@fluvo/schemas';
import type { CreateOrderOutcome } from '../api/new-order';
import {
  addItem,
  applySendOutcome,
  changeQuantity,
  createDraft,
  isLocked,
  observeBusinessDay,
  quoteDraftOf,
  removeLine,
  setCustomerField,
  setOrderType,
  setStep,
  submitDraft,
  type DraftEdit,
  type DraftsState,
  type OrderDraft,
} from './order-draft';

// Anlegen eines Entwurfs (Abholung und Mitnehmen): Kundenangaben (Name, Rufnummer, Notiz) gehören zum
// Entwurf; `submitDraft` baut daraus den Body für `POST /api/orders` und sperrt den Entwurf. Jeder
// Entwurf hat genau einen Idempotenz-Schlüssel. Nach einem unklaren Ausgang bleibt der Entwurf gesperrt
// und liefert beim Wiederholen genau denselben Body mit demselben Schlüssel — der Server prüft beim
// Replay den Body nicht, ein geänderter Body bekäme still die alte Bestellung. Nach einer sicheren
// Ablehnung ist der Entwurf wieder änderbar und bekommt einen neuen Schlüssel. Kanal, Akteur und
// Quittierung setzt der Server; der Body kennt sie nicht. Lieferung mit Ort und Adresse prüft
// order-draft.delivery.test.ts.
// Erwartbares ist ein typisiertes Ergebnis, nichts wird geworfen. Erfundene Testdaten.

const DRAFT_A = '0a1a0a1a-0a1a-4a1a-8a1a-00000000000a';
const DRAFT_B = '0a1a0a1a-0a1a-4a1a-8a1a-00000000000b';
const ITEM_23 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000023';
const ITEM_41 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000041';
const LARGE_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002302';
const ONLY_41 = '0c3c0c3c-0c3c-4c3c-8c3c-000000004101';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000042';

const NAME = 'Testkundin Abholung (erfunden)';
const PHONE = '+49 30 23125 101';
const NOTE = 'Klingel defekt (erfunden)';

const NAME_MAX = MAX_CONTACT_NAME_LENGTH;
const PHONE_MAX = MAX_CONTACT_PHONE_LENGTH;
const NOTE_MAX = MAX_NOTE_LENGTH;

// Bestell-ID und Nummer einer angelegten Eingabe, sonst `null`.
function createdOrderOf(draft: OrderDraft): { orderId: string; orderNumber: string } | null {
  return draft.submission.kind === 'created' ? draft.submission.order : null;
}

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: edit failed (${edit.reason})`);
  return edit.draft;
}

function pickupWithTwoLines(id = DRAFT_A): OrderDraft {
  const one = ok(addItem(createDraft(id, 'pickup'), ITEM_23, LARGE_23));
  const two = ok(changeQuantity(one, 'p1', 1));
  return ok(addItem(two, ITEM_41, ONLY_41));
}

function withCustomer(draft: OrderDraft, name: string, phone: string, note: string): OrderDraft {
  return ok(
    setCustomerField(
      ok(setCustomerField(ok(setCustomerField(draft, 'name', name)), 'phone', phone)),
      'note',
      note,
    ),
  );
}

interface Submitted {
  readonly draft: OrderDraft;
  readonly body: CreateOrderBody;
}

function submitted(draft: OrderDraft): Submitted {
  const result = submitDraft(draft, null);
  if (!result.ok) throw new Error(`test setup: submit failed (${result.reason})`);
  return { draft: result.draft, body: result.body };
}

describe('order-draft: Kundenangaben', () => {
  it('beginnt jeden Entwurf ohne Kundenangaben', () => {
    expect(createDraft(DRAFT_A, 'pickup').customer).toEqual({ name: '', phone: '', note: '' });
  });

  it('übernimmt Name, Rufnummer und Notiz so, wie sie getippt sind', () => {
    const draft = withCustomer(createDraft(DRAFT_A, 'pickup'), NAME, PHONE, NOTE);

    expect(draft.customer).toEqual({ name: NAME, phone: PHONE, note: NOTE });
  });

  it('ändert den Entwurf nicht an Ort und Stelle, sondern gibt einen neuen zurück', () => {
    const before = createDraft(DRAFT_A, 'pickup');
    const after = ok(setCustomerField(before, 'name', NAME));

    expect(after).not.toBe(before);
    expect(before.customer.name).toBe('');
  });

  it('nimmt genau die Grenzen des Schemas an und lehnt ein Zeichen mehr mit „field_limit“ ab', () => {
    const draft = createDraft(DRAFT_A, 'pickup');
    const cases = [
      ['name', NAME_MAX],
      ['phone', PHONE_MAX],
      ['note', NOTE_MAX],
    ] as const;
    for (const [field, max] of cases) {
      expect(setCustomerField(draft, field, 'x'.repeat(max)).ok, `${field} bei ${max}`).toBe(true);
      expect(setCustomerField(draft, field, 'x'.repeat(max + 1))).toEqual({
        ok: false,
        reason: 'field_limit',
      });
    }
  });
});

describe('order-draft: Body zum Anlegen', () => {
  it('baut für Abholung den Body nach dem Schema der Route, ohne Kanal, Akteur und Quittierung', () => {
    const { body } = submitted(withCustomer(pickupWithTwoLines(), NAME, PHONE, NOTE));

    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      order_type: 'pickup',
      items: [
        { item_id: ITEM_23, variant_id: LARGE_23, quantity: 2 },
        { item_id: ITEM_41, variant_id: ONLY_41, quantity: 1 },
      ],
      contact_name: NAME,
      contact_phone: PHONE,
      note: NOTE,
    });
    expect(body).not.toHaveProperty('channel');
    expect(body).not.toHaveProperty('actor');
    expect(body).not.toHaveProperty('acknowledged');
  });

  it('baut für Mitnehmen den Body mit der Bestellart „takeaway“', () => {
    const draft = setOrderType(pickupWithTwoLines(), 'takeaway');
    const { body } = submitted(draft);

    expect(body.order_type).toBe('takeaway');
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
  });

  it('schickt keine Kennung einer Zeile mit, nur Artikel, Größe und Menge', () => {
    const { body } = submitted(pickupWithTwoLines());

    for (const item of body.items) {
      expect(Object.keys(item).sort()).toEqual(['item_id', 'quantity', 'variant_id']);
    }
  });

  it('lässt leere Kundenangaben weg statt leere Texte zu schicken (Rufnummer ist freiwillig)', () => {
    const { body } = submitted(pickupWithTwoLines());

    expect(body).not.toHaveProperty('contact_name');
    expect(body).not.toHaveProperty('contact_phone');
    expect(body).not.toHaveProperty('note');
    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
  });

  it('schneidet Leerraum am Rand ab; nur Leerraum zählt als leer', () => {
    const draft = withCustomer(pickupWithTwoLines(), `  ${NAME}  `, '   ', `\n${NOTE}\n`);
    const { body } = submitted(draft);

    expect(body.contact_name).toBe(NAME);
    expect(body).not.toHaveProperty('contact_phone');
    expect(body.note).toBe(NOTE);
  });

  it('schickt die Rufnummer so, wie sie getippt ist (keine Normalisierung, Q70)', () => {
    const draft = ok(setCustomerField(pickupWithTwoLines(), 'phone', '030 23125-102'));

    expect(submitted(draft).body.contact_phone).toBe('030 23125-102');
  });

  it('legt einen Entwurf ohne Position nicht an', () => {
    expect(submitDraft(createDraft(DRAFT_A, 'pickup'), null)).toEqual({
      ok: false,
      reason: 'no_items',
    });
  });

  it('legt eine Lieferung ohne Ort und Adresse nicht an', () => {
    const draft = setOrderType(pickupWithTwoLines(), 'delivery');

    expect(submitDraft(draft, null)).toEqual({ ok: false, reason: 'address' });
  });
});

describe('order-draft: Idempotenz-Schlüssel', () => {
  it('trägt einen Schlüssel, den die Route annimmt', () => {
    const { body } = submitted(pickupWithTwoLines());

    expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
    expect(body.idempotency_key.length).toBeGreaterThan(0);
  });

  it('gibt zwei Entwürfen verschiedene Schlüssel', () => {
    const a = submitted(pickupWithTwoLines(DRAFT_A)).body.idempotency_key;
    const b = submitted(pickupWithTwoLines(DRAFT_B)).body.idempotency_key;

    expect(a).not.toBe(b);
  });

  it('enthält keine Kundenangabe', () => {
    const { body } = submitted(withCustomer(pickupWithTwoLines(), NAME, PHONE, NOTE));

    expect(body.idempotency_key).not.toContain('23125');
    expect(body.idempotency_key).not.toContain('erfunden');
  });

  it('bleibt bis zum Absenden derselbe, auch wenn sich der Zettel davor ändert', () => {
    const early = submitted(pickupWithTwoLines()).body.idempotency_key;
    const changed = ok(setCustomerField(pickupWithTwoLines(), 'name', NAME));
    const later = submitted(ok(changeQuantity(changed, 'p2', 1))).body.idempotency_key;

    expect(later).toBe(early);
  });
});

// --- Senden und Ausgang -----------------------------------------------------------------------------

const CREATED: CreateOrderOutcome = { status: 'created', orderId: ORDER_ID, orderNumber: '0042' };
const UNCLEAR: CreateOrderOutcome = { status: 'unclear' };
const EXPIRED: CreateOrderOutcome = { status: 'session_expired' };
const CLOSED: CreateOrderOutcome = { status: 'rejected', error: 'closed', paths: [] };
const BAD_NAME: CreateOrderOutcome = {
  status: 'rejected',
  error: 'invalid_input',
  paths: ['contact_name'],
};

// Absenden und den Ausgang anwenden, wie die Seite es tut.
function answered(draft: OrderDraft, outcome: CreateOrderOutcome): Submitted {
  const sent = submitted(draft);
  return { draft: applySendOutcome(sent.draft, sent.body, outcome), body: sent.body };
}

describe('order-draft: Sperre nach dem Absenden', () => {
  it('ist vor dem Absenden nicht gesperrt, während des Sendens schon', () => {
    const draft = pickupWithTwoLines();

    expect(isLocked(draft)).toBe(false);
    const sending = submitted(draft).draft;
    expect(isLocked(sending)).toBe(true);
    expect(sending.submission.kind).toBe('sending');
  });

  it('schickt während des Sendens keine zweite Anfrage', () => {
    const { draft } = submitted(pickupWithTwoLines());

    expect(submitDraft(draft, null)).toEqual({ ok: false, reason: 'sending' });
  });

  it('merkt sich die Summe der Vorschau beim Absenden', () => {
    const result = submitDraft(pickupWithTwoLines(), 2300);
    if (!result.ok) throw new Error('test setup');

    expect(result.draft.submission).toMatchObject({ kind: 'sending', submittedTotal: 2300 });
  });

  it('liefert nach unklarem Ausgang beim Wiederholen genau denselben Body', () => {
    const first = answered(withCustomer(pickupWithTwoLines(), NAME, PHONE, NOTE), UNCLEAR);
    const again = submitted(first.draft);

    expect(again.body).toBe(first.body);
    expect(again.body).toStrictEqual(first.body);
  });

  it('nimmt im gesperrten Entwurf keine Position auf und ändert keine Menge', () => {
    for (const { draft } of [
      submitted(pickupWithTwoLines()),
      answered(pickupWithTwoLines(), UNCLEAR),
    ]) {
      expect(addItem(draft, ITEM_41, ONLY_41)).toEqual({ ok: false, reason: 'locked' });
      expect(changeQuantity(draft, 'p1', 1)).toEqual({ ok: false, reason: 'locked' });
      expect(changeQuantity(draft, 'p1', -1)).toEqual({ ok: false, reason: 'locked' });
      expect(removeLine(draft, 'p2')).toEqual({ ok: false, reason: 'locked' });
    }
  });

  it('ändert im gesperrten Entwurf keine Kundenangabe', () => {
    const { draft } = answered(withCustomer(pickupWithTwoLines(), NAME, PHONE, NOTE), UNCLEAR);

    for (const field of ['name', 'phone', 'note'] as const) {
      expect(setCustomerField(draft, field, 'anders (erfunden)')).toEqual({
        ok: false,
        reason: 'locked',
      });
    }
  });

  it('wechselt im gesperrten Entwurf die Bestellart nicht', () => {
    const { draft } = answered(pickupWithTwoLines(), UNCLEAR);

    expect(setOrderType(draft, 'takeaway')).toBe(draft);
  });
});

describe('order-draft: Ausgang nur mit Wächter', () => {
  it('wendet einen Ausgang nur auf genau den sendenden Stand an', () => {
    const sent = submitted(pickupWithTwoLines());
    const editing = pickupWithTwoLines();

    expect(applySendOutcome(editing, sent.body, CREATED)).toBe(editing);
    const other = submitted(pickupWithTwoLines(DRAFT_B));
    expect(applySendOutcome(other.draft, sent.body, CREATED)).toBe(other.draft);
  });

  it('überschreibt einen angelegten Entwurf nie', () => {
    const { draft, body } = answered(pickupWithTwoLines(), CREATED);

    const other: CreateOrderOutcome = {
      status: 'created',
      orderId: '0e5e0e5e-0e5e-4e5e-8e5e-000000000099',
      orderNumber: '9',
    };
    for (const outcome of [UNCLEAR, EXPIRED, CLOSED, CREATED, other]) {
      expect(applySendOutcome(draft, body, outcome)).toBe(draft);
    }
  });

  it('legt nur aus dem Sendestand an, nicht aus einem änderbaren oder gesperrten Entwurf', () => {
    const editing = pickupWithTwoLines();
    const sent = submitted(editing);
    const unclear = applySendOutcome(sent.draft, sent.body, UNCLEAR);

    expect(applySendOutcome(editing, sent.body, CREATED)).toBe(editing);
    expect(applySendOutcome(unclear, sent.body, CREATED)).toBe(unclear);
    expect(createdOrderOf(applySendOutcome(sent.draft, sent.body, CREATED))).toEqual({
      orderId: ORDER_ID,
      orderNumber: '0042',
    });
  });
});

describe('order-draft: sichere Ablehnung nur beim ersten Senden', () => {
  it('gibt den Entwurf nach Ablehnung beim ersten Senden frei, mit Zettel und Kundenangaben wie vorher', () => {
    const before = withCustomer(pickupWithTwoLines(), NAME, PHONE, NOTE);
    const { draft } = answered(before, CLOSED);

    expect(isLocked(draft)).toBe(false);
    expect(draft.lines).toEqual(before.lines);
    expect(draft.customer).toEqual(before.customer);
    expect(addItem(draft, ITEM_41, ONLY_41).ok).toBe(true);
    expect(setCustomerField(draft, 'name', 'Korrigiert (erfunden)').ok).toBe(true);
  });

  it('merkt sich die Ablehnung (Code und Pfade) im Entwurf', () => {
    const { draft } = answered(pickupWithTwoLines(), BAD_NAME);

    expect(draft.submission).toMatchObject({
      kind: 'editing',
      rejection: { error: 'invalid_input', paths: ['contact_name'] },
    });
  });

  it('gibt nach jeder Ablehnung einen neuen Schlüssel', () => {
    const first = answered(pickupWithTwoLines(), CLOSED);
    const second = answered(first.draft, CLOSED);
    const third = submitted(second.draft);

    const keys = [first.body, second.body, third.body].map((body) => body.idempotency_key);
    expect(new Set(keys).size).toBe(3);
    for (const body of [second.body, third.body]) {
      expect(CreateOrderBodySchema.safeParse(body).success).toBe(true);
    }
  });

  it('nimmt beim nächsten Absenden die korrigierten Angaben mit', () => {
    const { draft } = answered(pickupWithTwoLines(), BAD_NAME);
    const corrected = ok(setCustomerField(draft, 'name', NAME));

    expect(submitted(corrected).body.contact_name).toBe(NAME);
  });

  it('bleibt nach unklarem Ausgang auch bei einer Ablehnung der Wiederholung gesperrt, mit demselben Body', () => {
    const first = answered(pickupWithTwoLines(), UNCLEAR);
    for (const rejection of [CLOSED, BAD_NAME]) {
      const replay = answered(first.draft, rejection);

      expect(isLocked(replay.draft)).toBe(true);
      expect(replay.draft.submission).toMatchObject({ kind: 'locked', reason: 'replay_rejected' });
      expect(submitted(replay.draft).body).toBe(first.body);
    }
  });

  it('behält die Ungewissheit über weitere Wiederholungen hinweg', () => {
    const unclear = answered(pickupWithTwoLines(), UNCLEAR);
    const expired = answered(unclear.draft, EXPIRED);
    const replay = answered(expired.draft, CLOSED);

    expect(replay.draft.submission).toMatchObject({ kind: 'locked', reason: 'replay_rejected' });
  });
});

describe('order-draft: abgelaufene Sitzung', () => {
  it('lässt nach 401 beim ersten Senden den Entwurf mit demselben Body gesperrt: sicher nicht angelegt', () => {
    const first = answered(pickupWithTwoLines(), EXPIRED);

    expect(first.draft.submission).toMatchObject({ kind: 'locked', reason: 'session_expired' });
    expect(submitted(first.draft).body).toBe(first.body);
  });

  it('behandelt eine Ablehnung nach 401 beim ersten Senden als sicher', () => {
    const expired = answered(pickupWithTwoLines(), EXPIRED);
    const next = answered(expired.draft, CLOSED);

    expect(isLocked(next.draft)).toBe(false);
  });

  it('bleibt nach 401 auf eine Wiederholung nach unklarem Ausgang unklar', () => {
    const unclear = answered(pickupWithTwoLines(), UNCLEAR);
    const expired = answered(unclear.draft, EXPIRED);

    expect(expired.draft.submission).toMatchObject({ kind: 'locked', reason: 'unclear' });
  });
});

describe('order-draft: angelegt', () => {
  it('merkt sich Bestell-ID, Bestellnummer und die Summe der Vorschau beim Absenden', () => {
    const result = submitDraft(pickupWithTwoLines(), 2300);
    if (!result.ok) throw new Error('test setup');
    const created = applySendOutcome(result.draft, result.body, CREATED);

    expect(createdOrderOf(created)).toEqual({ orderId: ORDER_ID, orderNumber: '0042' });
    expect(created.submission).toMatchObject({ kind: 'created', submittedTotal: 2300 });
    expect(createdOrderOf(result.draft)).toBeNull();
    expect(createdOrderOf(pickupWithTwoLines())).toBeNull();
  });

  it('verwirft Kundenangaben und den abgeschickten Body, behält die Bestellart', () => {
    const { draft } = answered(withCustomer(pickupWithTwoLines(), NAME, PHONE, NOTE), CREATED);

    expect(draft.customer).toEqual({ name: '', phone: '', note: '' });
    expect(draft.orderType).toBe('pickup');
    expect(JSON.stringify(draft)).not.toContain('23125');
    expect(JSON.stringify(draft)).not.toContain('erfunden');
    expect(draft.submission).not.toHaveProperty('body');
  });

  it('legt einen angelegten Entwurf nicht noch einmal an und lässt ihn nicht mehr ändern', () => {
    const { draft } = answered(pickupWithTwoLines(), CREATED);

    expect(submitDraft(draft, null)).toEqual({ ok: false, reason: 'created' });
    expect(addItem(draft, ITEM_41, ONLY_41)).toEqual({ ok: false, reason: 'locked' });
    expect(setCustomerField(draft, 'name', NAME)).toEqual({ ok: false, reason: 'locked' });
  });
});

describe('order-draft: Wechsel des Geschäftstags', () => {
  function stateWith(...drafts: OrderDraft[]): DraftsState {
    return { drafts, activeId: drafts[0]?.id ?? null, businessDay: null, dayDiscards: 0 };
  }

  it('merkt sich den ersten gesehenen Geschäftstag, ohne etwas zu verwerfen', () => {
    const state = stateWith(pickupWithTwoLines());
    const next = observeBusinessDay(state, '2026-10-06');

    expect(next.businessDay).toBe('2026-10-06');
    expect(next.drafts).toEqual(state.drafts);
  });

  it('verwirft bei gleichem Tag nichts', () => {
    const state = observeBusinessDay(stateWith(pickupWithTwoLines()), '2026-10-06');

    expect(observeBusinessDay(state, '2026-10-06')).toBe(state);
  });

  it('verwirft beim Tageswechsel nur änderbare Entwürfe; angelegte, gesperrte und sendende bleiben', () => {
    const editing = withCustomer(pickupWithTwoLines(DRAFT_A), NAME, PHONE, NOTE);
    const unclear = answered(pickupWithTwoLines(DRAFT_B), UNCLEAR).draft;
    const sending = submitted(pickupWithTwoLines('0a1a0a1a-0a1a-4a1a-8a1a-00000000000c')).draft;
    const created = answered(
      pickupWithTwoLines('0a1a0a1a-0a1a-4a1a-8a1a-00000000000d'),
      CREATED,
    ).draft;
    const state = observeBusinessDay(stateWith(editing, unclear, sending, created), '2026-10-06');

    const next = observeBusinessDay(state, '2026-10-07');

    expect(next.businessDay).toBe('2026-10-07');
    expect(next.drafts.map((draft) => draft.id)).toEqual([unclear.id, sending.id, created.id]);
    // Der offene Entwurf war der verworfene: keiner ist mehr offen.
    expect(next.activeId).toBeNull();
  });

  it('merkt sich an gesperrten und sendenden Entwürfen den Tag, von dem sie stammen', () => {
    const unclear = answered(pickupWithTwoLines(DRAFT_B), UNCLEAR).draft;
    const sending = submitted(pickupWithTwoLines('0a1a0a1a-0a1a-4a1a-8a1a-00000000000c')).draft;
    const state = observeBusinessDay(stateWith(unclear, sending), '2026-10-06');

    const next = observeBusinessDay(observeBusinessDay(state, '2026-10-07'), '2026-10-08');

    expect(unclear.carriedFrom).toBeNull();
    expect(next.drafts.map((draft) => draft.carriedFrom)).toEqual(['2026-10-06', '2026-10-06']);
  });

  it('zählt verworfene Eingaben mit Inhalt, leere nicht', () => {
    const filled = withCustomer(createDraft(DRAFT_A, 'pickup'), NAME, '', '');
    const withLine = pickupWithTwoLines(DRAFT_B);
    const empty = createDraft('0a1a0a1a-0a1a-4a1a-8a1a-00000000000c', 'delivery');
    const state = observeBusinessDay(stateWith(filled, withLine, empty), '2026-10-06');

    expect(observeBusinessDay(state, '2026-10-07').dayDiscards).toBe(2);
    expect(observeBusinessDay(stateWith(empty), '2026-10-06').dayDiscards).toBe(0);
  });

  it('lässt den offenen Entwurf offen, wenn er gesperrt ist', () => {
    const unclear = answered(pickupWithTwoLines(DRAFT_B), UNCLEAR).draft;
    const state = observeBusinessDay(stateWith(unclear), '2026-10-06');

    const next = observeBusinessDay(state, '2026-10-07');
    expect(next.activeId).toBe(unclear.id);
  });
});

describe('order-draft: Feld-Ablehnung verschwindet beim Ändern', () => {
  it('nimmt den Pfad eines Feldes aus der Ablehnung, sobald das Feld geändert wird', () => {
    const bothBad: CreateOrderOutcome = {
      status: 'rejected',
      error: 'invalid_input',
      paths: ['contact_name', 'contact_phone'],
    };
    const { draft } = answered(withCustomer(pickupWithTwoLines(), NAME, PHONE, ''), bothBad);

    const changed = ok(setCustomerField(draft, 'name', 'Neu (erfunden)'));

    expect(changed.submission).toMatchObject({
      kind: 'editing',
      rejection: { error: 'invalid_input', paths: ['contact_phone'] },
    });
  });

  it('löst die Ablehnung auf, wenn kein beanstandetes Feld mehr übrig ist', () => {
    const { draft } = answered(pickupWithTwoLines(), BAD_NAME);

    const changed = ok(setCustomerField(draft, 'name', 'Neu (erfunden)'));

    expect(changed.submission).toMatchObject({ kind: 'editing', rejection: null });
  });

  it('lässt eine Ablehnung ohne Feldbezug stehen, wenn ein Feld geändert wird', () => {
    const { draft } = answered(pickupWithTwoLines(), CLOSED);

    const changed = ok(setCustomerField(draft, 'name', 'Neu (erfunden)'));

    expect(changed.submission).toMatchObject({ rejection: { error: 'closed' } });
  });
});

describe('order-draft: Positions-Ablehnung verschwindet beim Ändern der Position', () => {
  const BAD_SECOND: CreateOrderOutcome = {
    status: 'rejected',
    error: 'invalid_input',
    paths: ['items.1.quantity'],
  };

  it('nimmt den Pfad einer Position aus der Ablehnung, wenn ihre Menge geändert wird', () => {
    const { draft } = answered(pickupWithTwoLines(), BAD_SECOND);

    const changed = ok(changeQuantity(draft, 'p2', 1));

    expect(changed.submission).toMatchObject({ kind: 'editing', rejection: null });
  });

  it('lässt sie stehen, wenn eine andere Position geändert wird', () => {
    const { draft } = answered(pickupWithTwoLines(), BAD_SECOND);

    const changed = ok(changeQuantity(draft, 'p1', 1));

    expect(changed.submission).toMatchObject({ rejection: { paths: ['items.1.quantity'] } });
  });

  it('räumt sie auf, wenn die beanstandete Position entfernt wird', () => {
    const { draft } = answered(pickupWithTwoLines(), BAD_SECOND);

    const changed = ok(removeLine(draft, 'p2'));

    expect(changed.submission).toMatchObject({ kind: 'editing', rejection: null });
  });

  it('räumt eine Positions-Ablehnung ohne Stelle (Artikel aus) bei jeder Änderung einer Position auf', () => {
    const unavailable: CreateOrderOutcome = {
      status: 'rejected',
      error: 'item_unavailable',
      paths: [],
    };
    const { draft } = answered(pickupWithTwoLines(), unavailable);

    expect(ok(removeLine(draft, 'p1')).submission).toMatchObject({ rejection: null });
    expect(ok(changeQuantity(draft, 'p1', -1)).submission).toMatchObject({ rejection: null });
  });

  it('lässt eine Ablehnung ohne Positionsbezug stehen', () => {
    const { draft } = answered(pickupWithTwoLines(), CLOSED);

    expect(ok(changeQuantity(draft, 'p1', 1)).submission).toMatchObject({
      rejection: { error: 'closed' },
    });
  });
});

describe('order-draft: Schritte „Artikel“ und „Kunde“', () => {
  it('beginnt jeden Entwurf im Schritt „Artikel“', () => {
    expect(createDraft(DRAFT_A, 'pickup').step).toBe('items');
  });

  it('wechselt den Schritt; derselbe Schritt ändert nichts', () => {
    const draft = createDraft(DRAFT_A, 'pickup');
    const customer = setStep(draft, 'customer');

    expect(customer.step).toBe('customer');
    expect(setStep(customer, 'customer')).toBe(customer);
    expect(setStep(customer, 'items').step).toBe('items');
  });

  it('führt eine Feld-Ablehnung in den Schritt „Kunde“', () => {
    const inItems = setStep(pickupWithTwoLines(), 'items');
    const { draft } = answered(inItems, BAD_NAME);

    expect(draft.step).toBe('customer');
  });

  it('führt eine Positions-Ablehnung in den Schritt „Artikel“', () => {
    const inCustomer = setStep(pickupWithTwoLines(), 'customer');
    const bad: CreateOrderOutcome = {
      status: 'rejected',
      error: 'invalid_input',
      paths: ['items.0.quantity'],
    };
    const unavailable: CreateOrderOutcome = {
      status: 'rejected',
      error: 'item_unavailable',
      paths: [],
    };

    expect(answered(inCustomer, bad).draft.step).toBe('items');
    expect(answered(inCustomer, unavailable).draft.step).toBe('items');
  });

  it('lässt den Schritt bei einer Ablehnung ohne Feld- oder Positionsbezug', () => {
    const inCustomer = setStep(pickupWithTwoLines(), 'customer');

    expect(answered(inCustomer, CLOSED).draft.step).toBe('customer');
  });

  it('ändert durch den Schrittwechsel nicht, was die Vorschau rechnet', () => {
    const draft = pickupWithTwoLines();

    expect(quoteDraftOf(setStep(draft, 'customer'))).toEqual(quoteDraftOf(draft));
  });
});

describe('order-draft: Mitnehmen ohne Rufnummer', () => {
  it('schickt bei Mitnehmen keine Rufnummer, auch wenn vorher bei Abholung eine getippt wurde', () => {
    const typed = withCustomer(pickupWithTwoLines(), NAME, PHONE, NOTE);
    const { body } = submitted(setOrderType(typed, 'takeaway'));

    expect(body).not.toHaveProperty('contact_phone');
    expect(body.contact_name).toBe(NAME);
  });
});

// Pfade mit einem unzulässigen Zeichen sind eine Teilmenge der beanstandeten Pfade und folgen ihnen: fällt
// ein Pfad weg oder rückt eine Position auf, gilt das ebenso für die Zeichen-Pfade.
describe('order-draft: Zeichen-Pfade folgen den beanstandeten Pfaden', () => {
  const BAD_CHARS: CreateOrderOutcome = {
    status: 'rejected',
    error: 'invalid_input',
    paths: ['note', 'items.1.note'],
    formatPaths: ['note', 'items.1.note'],
  };

  it('rückt den Pfad einer Positionsnotiz auf, wenn eine Position davor entfernt wird', () => {
    const { draft } = answered(pickupWithTwoLines(), BAD_CHARS);

    const changed = ok(removeLine(draft, 'p1'));

    expect(changed.submission).toMatchObject({
      kind: 'editing',
      rejection: { paths: ['note', 'items.0.note'], formatPaths: ['note', 'items.0.note'] },
    });
  });

  it('nimmt den Pfad der geänderten Position auch aus den Zeichen-Pfaden', () => {
    const { draft } = answered(pickupWithTwoLines(), BAD_CHARS);

    const changed = ok(changeQuantity(draft, 'p2', 1));

    expect(changed.submission).toMatchObject({
      rejection: { paths: ['note'], formatPaths: ['note'] },
    });
  });

  it('nimmt den Pfad eines nachgetippten Feldes auch aus den Zeichen-Pfaden', () => {
    const { draft } = answered(pickupWithTwoLines(), BAD_CHARS);

    const changed = ok(setCustomerField(draft, 'note', 'Neu (erfunden)'));

    expect(changed.submission).toMatchObject({
      rejection: { paths: ['items.1.note'], formatPaths: ['items.1.note'] },
    });
  });
});
