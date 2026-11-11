import { describe, expect, it, vi } from 'vitest';
import { createOwnerMenuApi } from './owner-menu';

// Schreibwege der Pflicht-Auswahl (ADR 0055) an der Grenze: nie ein Wurf, je Antwort ein typisiertes Ergebnis; was
// kein sicheres Ja oder Nein ist, heißt `unclear`. Erfundene Testdaten.

const ITEM = '66666666-6666-4666-8666-666666666666';
const SOURCE = '77777777-7777-4777-8777-777777777777';
const GROUP = '88888888-8888-4888-8888-888888888888';
const CHOICE = '99999999-9999-4999-8999-999999999999';

function reply(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

function apiWith(fetchImpl: typeof fetch) {
  return createOwnerMenuApi(fetchImpl, 1000);
}

function sent(fetchImpl: ReturnType<typeof reply>): { url: unknown; body: unknown } {
  const [url, init] = fetchImpl.mock.calls[0] ?? [];
  return { url, body: JSON.parse(String(init?.body)) };
}

const groupBody = {
  name: 'Nudelsorte',
  choices: [
    { name: 'Spaghetti', surcharge_cents: 0 },
    { name: 'Rigatoni', surcharge_cents: 50 },
  ],
  idempotency_key: 'group-1',
};

describe('createChoiceGroup', () => {
  it('posts the group with its options to the dish and returns the new id', async () => {
    const fetchImpl = reply(201, { ok: true, groupId: GROUP });
    expect(await apiWith(fetchImpl).createChoiceGroup(ITEM, groupBody)).toEqual({
      status: 'ok',
      groupId: GROUP,
    });
    expect(sent(fetchImpl)).toEqual({
      url: `/api/menu/items/${ITEM}/choice-groups`,
      body: groupBody,
    });
  });

  it('answers name_taken and too_many_groups for those conflicts', async () => {
    for (const error of ['name_taken', 'too_many_groups'] as const) {
      expect(
        await apiWith(reply(409, { ok: false, error })).createChoiceGroup(ITEM, groupBody),
      ).toEqual({ status: error });
    }
  });

  it('answers unclear for an answer it does not understand', async () => {
    expect(await apiWith(reply(201, { ok: true })).createChoiceGroup(ITEM, groupBody)).toEqual({
      status: 'unclear',
    });
  });
});

describe('createChoice', () => {
  it('posts the option to the group and returns the new id', async () => {
    const fetchImpl = reply(201, { ok: true, choiceId: CHOICE });
    const body = { name: 'Penne', surcharge_cents: 20, idempotency_key: 'c-1' };
    expect(await apiWith(fetchImpl).createChoice(GROUP, body)).toEqual({
      status: 'ok',
      choiceId: CHOICE,
    });
    expect(sent(fetchImpl)).toEqual({ url: `/api/menu/choice-groups/${GROUP}/choices`, body });
  });

  it('answers too_many_choices for a full group', async () => {
    expect(
      await apiWith(reply(409, { ok: false, error: 'too_many_choices' })).createChoice(GROUP, {
        name: 'Penne',
        surcharge_cents: 0,
        idempotency_key: 'c-2',
      }),
    ).toEqual({ status: 'too_many_choices' });
  });
});

describe('choice commands', () => {
  it.each([
    ['renameChoiceGroup', `/api/menu/choice-groups/${GROUP}/name`, { name: 'Nudeln' }],
    ['removeChoiceGroup', `/api/menu/choice-groups/${GROUP}/archive`, {}],
    ['updateChoice', `/api/menu/choices/${CHOICE}`, { name: 'Penne', surcharge_cents: 30 }],
    ['removeChoice', `/api/menu/choices/${CHOICE}/archive`, {}],
  ] as const)('%s posts to %s', async (method, path, body) => {
    const fetchImpl = reply(200, { ok: true, changed: true });
    const api = apiWith(fetchImpl);
    const outcome =
      method === 'renameChoiceGroup'
        ? await api.renameChoiceGroup(GROUP, 'Nudeln')
        : method === 'removeChoiceGroup'
          ? await api.removeChoiceGroup(GROUP)
          : method === 'updateChoice'
            ? await api.updateChoice(CHOICE, { name: 'Penne', surcharge_cents: 30 })
            : await api.removeChoice(CHOICE);
    expect(outcome).toEqual({ status: 'ok', changed: true });
    expect(sent(fetchImpl)).toEqual({ url: path, body });
  });

  it('answers last_choice when the last option of a group should go', async () => {
    expect(
      await apiWith(reply(409, { ok: false, error: 'last_choice' })).removeChoice(CHOICE),
    ).toEqual({ status: 'last_choice' });
  });
});

describe('copyChoiceGroups', () => {
  it('posts the source dish and returns the new groups', async () => {
    const fetchImpl = reply(200, { ok: true, groupIds: [GROUP] });
    const body = { from_item_id: SOURCE, idempotency_key: 'copy-1' };
    expect(await apiWith(fetchImpl).copyChoiceGroups(ITEM, body)).toEqual({
      status: 'ok',
      groupIds: [GROUP],
    });
    expect(sent(fetchImpl)).toEqual({
      url: `/api/menu/items/${ITEM}/choice-groups/copy`,
      body,
    });
  });

  it('answers name_taken, too_many_groups, nothing_to_copy and idempotency_key_reused', async () => {
    for (const error of [
      'name_taken',
      'too_many_groups',
      'nothing_to_copy',
      'idempotency_key_reused',
    ] as const) {
      expect(
        await apiWith(reply(409, { ok: false, error })).copyChoiceGroups(ITEM, {
          from_item_id: SOURCE,
          idempotency_key: 'copy-2',
        }),
      ).toEqual({ status: error });
    }
  });
});
