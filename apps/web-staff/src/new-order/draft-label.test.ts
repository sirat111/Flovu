import { describe, expect, it } from 'vitest';
import type { CreateOrderOutcome } from '../api/new-order';
import {
  addItem,
  applySendOutcome,
  changeQuantity,
  createDraft,
  setCustomerField,
  submitDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { draftLabel } from './draft-label';

// Beschriftung einer offenen Eingabe im Kopf von „Neue Bestellung“ (Prototyp annahme-bestellung,
// `draftLabel`): „Bestellart · Stand“. Stand ist „leer“, die Zahl der Artikel, „wird angelegt“,
// „ungeklärt“, „nicht angelegt“ oder die Nummer der angelegten Bestellung. Steht eine Rufnummer mit
// mindestens drei Ziffern im Entwurf, kommen ihre letzten drei Ziffern dazu — bei zwei Anrufen findet
// man so den richtigen. Mehr Personendaten nie: kein Name, keine volle Rufnummer, keine Notiz.
// Erfundene Testdaten.

const DRAFT_A = '0a1a0a1a-0a1a-4a1a-8a1a-00000000000a';
const ITEM_23 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000023';
const ITEM_41 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000041';
const LARGE_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002302';
const ONLY_41 = '0c3c0c3c-0c3c-4c3c-8c3c-000000004101';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000042';

const NAME = 'Testkundin Reiter (erfunden)';
const PHONE = '+49 30 23125 101';
const NOTE = 'Hinterhof links (erfunden)';

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: edit failed (${edit.reason})`);
  return edit.draft;
}

// Zweimal Artikel 23 und einmal Artikel 41: drei Artikel auf zwei Positionen.
function pickupWithThreeArticles(): OrderDraft {
  const one = ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23));
  return ok(addItem(ok(changeQuantity(one, 'p1', 1)), ITEM_41, ONLY_41));
}

function withPhone(draft: OrderDraft, phone: string): OrderDraft {
  return ok(setCustomerField(draft, 'phone', phone));
}

function sent(draft: OrderDraft): {
  readonly draft: OrderDraft;
  readonly answer: (o: CreateOrderOutcome) => OrderDraft;
} {
  const result = submitDraft(draft, null);
  if (!result.ok) throw new Error(`test setup: submit failed (${result.reason})`);
  return {
    draft: result.draft,
    answer: (outcome) => applySendOutcome(result.draft, result.body, outcome),
  };
}

describe('draftLabel: Bestellart und Stand', () => {
  it('nennt eine leere Eingabe „Bestellart · leer“', () => {
    expect(draftLabel(createDraft(DRAFT_A, 'delivery'))).toBe('Lieferung · leer');
    expect(draftLabel(createDraft(DRAFT_A, 'pickup'))).toBe('Abholung · leer');
    expect(draftLabel(createDraft(DRAFT_A, 'takeaway'))).toBe('Mitnehmen · leer');
  });

  it('zählt Artikel nach Menge, nicht nach Positionen', () => {
    const one = ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23));

    expect(draftLabel(one)).toBe('Abholung · 1 Artikel');
    expect(draftLabel(pickupWithThreeArticles())).toBe('Abholung · 3 Artikel');
  });

  it('nennt eine Eingabe im Senden „wird angelegt“', () => {
    expect(draftLabel(sent(pickupWithThreeArticles()).draft)).toBe('Abholung · wird angelegt');
  });

  it('nennt eine Eingabe nach unklarem Ausgang „ungeklärt“', () => {
    const locked = sent(pickupWithThreeArticles()).answer({ status: 'unclear' });

    expect(draftLabel(locked)).toBe('Abholung · ungeklärt');
  });

  it('nennt eine Eingabe nach abgelehnter Wiederholung ebenfalls „ungeklärt“', () => {
    const unclear = sent(pickupWithThreeArticles()).answer({ status: 'unclear' });
    const replay = sent(unclear).answer({ status: 'rejected', error: 'closed', paths: [] });

    expect(replay.submission.kind).toBe('locked');
    expect(draftLabel(replay)).toBe('Abholung · ungeklärt');
  });

  it('nennt eine nach abgelaufener Sitzung gesperrte Eingabe „nicht angelegt“', () => {
    const expired = sent(pickupWithThreeArticles()).answer({ status: 'session_expired' });

    expect(draftLabel(expired)).toBe('Abholung · nicht angelegt');
  });

  it('nennt eine angelegte Eingabe mit ihrer Bestellnummer', () => {
    const created = sent(pickupWithThreeArticles()).answer({
      status: 'created',
      orderId: ORDER_ID,
      orderNumber: '0042',
    });

    expect(draftLabel(created)).toBe('Abholung · 0042 angelegt');
  });
});

describe('draftLabel: letzte Ziffern der Rufnummer', () => {
  it('hängt die letzten drei Ziffern der Rufnummer an', () => {
    expect(draftLabel(withPhone(pickupWithThreeArticles(), PHONE))).toBe(
      'Abholung · 3 Artikel · …101',
    );
  });

  it('zeigt nur drei Ziffern, auch bei längerer Rufnummer', () => {
    const label = draftLabel(withPhone(pickupWithThreeArticles(), '+49 30 23125 1019'));

    expect(label).toBe('Abholung · 3 Artikel · …019');
    expect(label).not.toContain('1019');
    expect(label).not.toContain('23125');
    expect(label).not.toContain('+49');
  });

  it('zählt nur Ziffern; Leerzeichen, Plus und Striche zählen nicht', () => {
    expect(draftLabel(withPhone(pickupWithThreeArticles(), '030-23 12-5 77'))).toBe(
      'Abholung · 3 Artikel · …577',
    );
  });

  it('zeigt bei weniger als drei Ziffern keine Ziffern', () => {
    const label = draftLabel(withPhone(pickupWithThreeArticles(), '+4'));

    expect(label).toBe('Abholung · 3 Artikel');
  });

  it('behält die Ziffern auch, wenn die Eingabe gesperrt ist', () => {
    const locked = sent(withPhone(pickupWithThreeArticles(), PHONE)).answer({ status: 'unclear' });

    expect(draftLabel(locked)).toBe('Abholung · ungeklärt · …101');
  });
});

describe('draftLabel: keine weiteren Personendaten', () => {
  it('nennt weder Namen noch Notiz noch die volle Rufnummer', () => {
    let draft = withPhone(pickupWithThreeArticles(), PHONE);
    draft = ok(setCustomerField(draft, 'name', NAME));
    draft = ok(setCustomerField(draft, 'note', NOTE));

    const label = draftLabel(draft);

    expect(label).not.toContain('Testkundin');
    expect(label).not.toContain('erfunden');
    expect(label).not.toContain('Hinterhof');
    expect(label).not.toContain(PHONE);
    expect(label).not.toContain('23125');
  });
});

describe('draftLabel: Ziffern nach dem Anlegen und bei Mitnehmen', () => {
  it('behält an einer angelegten Eingabe die letzten drei Ziffern', () => {
    const created = sent(withPhone(pickupWithThreeArticles(), PHONE)).answer({
      status: 'created',
      orderId: ORDER_ID,
      orderNumber: '0042',
    });

    expect(draftLabel(created)).toBe('Abholung · 0042 angelegt · …101');
  });

  it('zeigt bei Mitnehmen keine Ziffern', () => {
    const takeaway = withPhone(createDraft(DRAFT_A, 'takeaway'), PHONE);

    expect(draftLabel(takeaway)).toBe('Mitnehmen · leer');
  });
});
