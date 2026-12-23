import { describe, expect, it, vi } from 'vitest';
import { createActionsOf, type CreateActionsInput } from './create-actions';
import type { CreateFacts } from './create-block';
import type { CreateSheet } from './CreateSheet';
import { addItem, createDraft, type DraftEdit, type OrderDraft } from './order-draft';
import type { FocusTarget } from './use-draft-focus';

// Handgriffe rund um „Bestellung anlegen“: was jeweils gesendet, angesagt und als Fokus angemeldet wird,
// in welcher Reihenfolge. Erfundene Testdaten.

const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000008a1';

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(edit.reason);
  return edit.draft;
}

const DRAFT = ok(
  addItem(
    createDraft(DRAFT_ID, 'pickup'),
    '0f6f0f6f-0f6f-4f6f-8f6f-0000000008d1',
    '0a7a0a7a-0a7a-4a7a-8a7a-0000000008e1',
  ),
);

const FREE: CreateFacts = {
  placeMissing: false,
  unavailableEntry: undefined,
  block: null,
  blockReason: null,
  shortfall: null,
  belowMinimum: false,
  minimumHint: null,
  createHint: null,
  nameExpected: true,
  missing: [],
};

type Refusal = ReturnType<CreateActionsInput['sendDraft']>;

// Jeder Handgriff landet in `log`, damit die Reihenfolge prüfbar ist.
function setup(overrides: Partial<CreateActionsInput> = {}, refusal: Refusal = null) {
  const log: string[] = [];
  const sendDraft = vi.fn<CreateActionsInput['sendDraft']>((total, options) => {
    log.push(`send ${String(total)} ${JSON.stringify(options)}`);
    return refusal;
  });
  const input: CreateActionsInput = {
    draft: DRAFT,
    preview: { kind: 'empty' },
    facts: FREE,
    locked: false,
    connectionReason: null,
    closedReason: null,
    preorderBlock: null,
    preorderField: null,
    preselectedMinutes: null,
    sendDraft,
    say: (text) => log.push(`say ${text}`),
    setNotice: (notice) => log.push(`notice ${String(notice)}`),
    requestFocus: (target: FocusTarget) => log.push(`focus ${JSON.stringify(target)}`),
    setAddressTried: (tried) => log.push(`tried ${String(tried)}`),
    setSheet: (sheet: CreateSheet | null) => log.push(`sheet ${JSON.stringify(sheet)}`),
    goToStep: (step, focus) => log.push(`step ${step} ${JSON.stringify(focus)}`),
    moreItems: () => log.push('more items'),
    backToFill: (missing) => log.push(`back ${missing.field}`),
    dismissCreateSheet: (shown) => log.push(`dismiss ${String(shown.belowMinimum)}`),
    withPaper: true,
    recheckClosed: null,
    ...overrides,
  };
  return { actions: createActionsOf(input), log, sendDraft };
}

describe('createActionsOf: Bestellung anlegen', () => {
  it('sendet ohne Rückfrage und sagt danach „Bestellung wird angelegt …“ an', () => {
    const { actions, log } = setup({ preselectedMinutes: 40 });
    actions.onCreate();
    expect(log).toEqual(['send null {"preselectedMinutes":40}', 'say Bestellung wird angelegt …']);
  });

  it('tut gesperrt nichts', () => {
    const { actions, log } = setup({ locked: true, connectionReason: 'Offline (erfunden)' });
    actions.onCreate();
    expect(log).toEqual([]);
  });

  it('nennt ohne Verbindung den Grund und sendet nicht', () => {
    const { actions, log } = setup({ connectionReason: 'Offline (erfunden)' });
    actions.onCreate();
    expect(log).toEqual(['say Offline (erfunden)']);
  });

  it('öffnet bei fehlenden Angaben oder unter dem Mindestwert die Rückfrage mit dem Stand von jetzt', () => {
    const missing: CreateFacts['missing'] = [{ field: 'name', text: 'Name leer.' }];
    const { actions, log } = setup({
      facts: {
        ...FREE,
        missing,
        belowMinimum: true,
        shortfall: { shortfallCents: 77, minimumCents: 5000 },
      },
    });
    actions.onCreate();
    expect(log).toEqual([
      `sheet ${JSON.stringify({
        kind: 'create',
        belowMinimum: true,
        shortfall: { shortfallCents: 77, minimumCents: 5000 },
        missing,
      })}`,
    ]);
  });

  it('meldet einen Sperrgrund an und führt zur Ursache: Vorbestellung, Zone, Position', () => {
    const block = { shown: 'Grund (erfunden)', said: 'Ansage (erfunden)' };
    const date = setup({ facts: { ...FREE, block }, preorderBlock: 'x', preorderField: 'date' });
    date.actions.onCreate();
    expect(date.log).toEqual(['say Ansage (erfunden)', 'focus {"preorder":"date"}']);

    const clock = setup({ facts: { ...FREE, block }, preorderBlock: 'x', preorderField: null });
    clock.actions.onCreate();
    expect(clock.log).toEqual(['say Ansage (erfunden)', 'focus {"preorder":"clock"}']);

    const place = setup({ facts: { ...FREE, block, placeMissing: true } });
    place.actions.onCreate();
    expect(place.log).toEqual(['say Ansage (erfunden)', 'tried true', 'focus {"address":"place"}']);

    const line = DRAFT.lines[0];
    const off = setup({ facts: { ...FREE, block, unavailableEntry: line } });
    off.actions.onCreate();
    expect(off.log).toEqual([
      'say Ansage (erfunden)',
      `step items {"line":"${line?.lineId ?? ''}"}`,
    ]);
  });

  it('meldet bei leerem Zettel oder geschlossen nur den Grund, ohne Fokus', () => {
    const block = { shown: 'Grund (erfunden)', said: 'Ansage (erfunden)' };
    const closed = setup({
      facts: { ...FREE, block, placeMissing: true },
      closedReason: 'Geschlossen (erfunden)',
    });
    closed.actions.onCreate();
    expect(closed.log).toEqual(['say Ansage (erfunden)']);

    const empty = setup({ draft: createDraft(DRAFT_ID, 'pickup'), facts: { ...FREE, block } });
    empty.actions.onCreate();
    expect(empty.log).toEqual(['say Ansage (erfunden)']);
  });
});

describe('createActionsOf: Ergebnis von sendDraft', () => {
  it('„stale“: Hinweis am Zettel und dieselbe Ansage', () => {
    const { actions, log } = setup({}, 'stale');
    actions.onCreate();
    const stale = 'Die Eingabe hat sich gerade geändert. Bitte noch einmal „Bestellung anlegen“.';
    expect(log.slice(1)).toEqual([`notice ${stale}`, `say ${stale}`]);
  });

  it('„offline“: der Grund der Verbindung, ohne ihn der Satz zu offline', () => {
    const { actions, log } = setup({}, 'offline');
    actions.onCreate();
    expect(log.slice(1)).toEqual(['say Offline: diese Bestellung auf Papier aufnehmen.']);
  });

  const silent: readonly Refusal[] = [
    'no_items',
    'address',
    'time',
    'sending',
    'created',
    'carried',
  ];
  it.each(silent)('„%s“: still', (refusal) => {
    const { actions, log } = setup({}, refusal);
    actions.onCreate();
    expect(log).toHaveLength(1);
  });
});

describe('createActionsOf: Erneut versuchen', () => {
  it('meldet zuerst den Fokus auf „Bestellung anlegen“ an, sendet dann ohne Ausnahme und sagt es an', () => {
    const { actions, log } = setup();
    actions.retry();
    expect(log).toEqual([
      'focus "create"',
      'send null {}',
      'say Bestellung wird erneut angelegt …',
    ]);
  });

  it('sendet ohne Verbindung nicht und lässt den Fokus', () => {
    const { actions, log, sendDraft } = setup({ connectionReason: 'Gestört (erfunden)' });
    actions.retry();
    expect(log).toEqual(['say Gestört (erfunden)']);
    expect(sendDraft).not.toHaveBeenCalled();
  });
});

describe('createActionsOf: Knöpfe der Rückfrage', () => {
  const below: CreateSheet = { kind: 'create', belowMinimum: true, shortfall: null, missing: [] };
  const missingName: CreateSheet = {
    kind: 'create',
    belowMinimum: false,
    shortfall: null,
    missing: [{ field: 'name', text: 'Name leer.' }],
  };

  it('„Trotzdem anlegen“ schließt, meldet den Fokus an, sendet mit der Ausnahme des Blatts und sagt es an', () => {
    const { actions, log } = setup();
    actions.sheetActionsOf(below).onConfirm();
    expect(log).toEqual([
      'sheet null',
      'focus "create"',
      'send null {"waiveMinimumOrder":true}',
      'say Bestellung wird angelegt …',
    ]);
  });

  it('der Nebenknopf führt ohne fehlende Angaben zu den Artikeln, sonst ins erste leere Feld', () => {
    const first = setup();
    first.actions.sheetActionsOf(below).onBack();
    expect(first.log).toEqual(['sheet null', 'more items']);
    const second = setup();
    second.actions.sheetActionsOf(missingName).onBack();
    expect(second.log).toEqual(['sheet null', 'back name']);
  });

  it('Schließen ohne Wirkung gibt das gesehene Blatt weiter', () => {
    const { actions, log } = setup();
    actions.sheetActionsOf(below).onDismiss();
    expect(log).toEqual(['sheet null', 'dismiss true']);
  });
});
