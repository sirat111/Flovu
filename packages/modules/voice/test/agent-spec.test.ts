import {
  agentSpecFingerprint,
  agentSpecFrameFingerprint,
  agentSpecOf,
  AgentSpecInvalidError,
  type AgentSpecInput,
} from '@fluvo/module-voice';
import {
  AgentSpecFingerprintSchema,
  AgentSpecSchema,
  VOICE_AGENT_ROLES,
  type AgentSpec,
  type MenuNames,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Die neutrale Beschreibung eines Agenten (ADR 0068): Rolle, Restaurantname, Namensliste, Vorlagen-Version und Ursprung
// des Servers, ohne Anbieter-Namen und ohne Personendaten. Der Fingerabdruck ist rein: gleiche Spezifikation, gleicher
// Fingerabdruck; jede Änderung eines Feldes ändert ihn. Erfundene Namen, Adressen unter `.invalid`.

const BASE_URL = 'https://fluvo-test.invalid';

const NAMES: MenuNames = [
  { name: 'groß', kinds: ['size'] },
  { name: 'Oliven (erfunden)', kinds: ['choice', 'extra'] },
  { name: 'Pizza Probe (erfunden)', kinds: ['item'] },
];

function input(overrides: Partial<AgentSpecInput> = {}): AgentSpecInput {
  return {
    role: 'order',
    restaurantName: 'Trattoria Probe (erfunden)',
    menuNames: NAMES,
    templateVersion: 1,
    serverBaseUrl: BASE_URL,
    ...overrides,
  };
}

// Eine Abweisung zählt nur, wenn dieselbe Eingabe ohne den Fehler durchgeht.
function expectRejected(overrides: Partial<AgentSpecInput>): void {
  expect(() => agentSpecOf(input())).not.toThrow();
  expect(() => agentSpecOf(input(overrides))).toThrow();
}

describe('agentSpecOf', () => {
  it('describes the agent with role, restaurant name, names, template version and server origin', () => {
    expect(agentSpecOf(input())).toEqual({
      role: 'order',
      restaurant_name: 'Trattoria Probe (erfunden)',
      menu_names: ['groß', 'Oliven (erfunden)', 'Pizza Probe (erfunden)'],
      // Für die Anweisungen getrennt: Gericht und Größe; das Extra „Oliven“ steht in keiner Liste.
      prompt_dish_names: ['Pizza Probe (erfunden)'],
      prompt_size_names: ['groß'],
      category_names: [],
      template_version: 1,
      server_base_url: BASE_URL,
    });
  });

  // Gerichte und Größen für die Anweisungen (ADR 0068 Nachtrag 2026-12-23): Kombis zu den Gerichten, Extras und Wahlen in
  // keiner Liste, jede Liste sortiert und eindeutig.
  it('sorts dishes with combos and sizes into their own lists, leaving extras and choices out', () => {
    const names: MenuNames = [
      { name: 'Vorspeise (erfunden)', kinds: ['item'] },
      { name: 'Abend-Kombi (erfunden)', kinds: ['combo'] },
      { name: 'Party', kinds: ['size'] },
      { name: 'Knoblauch (erfunden)', kinds: ['extra'] },
      { name: 'Penne (erfunden)', kinds: ['choice'] },
      { name: 'Family', kinds: ['size'] },
    ];
    const spec = agentSpecOf(input({ menuNames: names }));
    expect(spec.prompt_dish_names).toEqual(['Abend-Kombi (erfunden)', 'Vorspeise (erfunden)']);
    expect(spec.prompt_size_names).toEqual(['Family', 'Party']);
  });

  // Die Sorte sagt der Gast fast immer mit („eine Pizza …“), also gehört sie zur Hörhilfe, nie zu den Gerichten.
  it('lists the kinds of the menu on their own, never among the dishes', () => {
    const names: MenuNames = [
      { name: 'Pizza', kinds: ['category'] },
      { name: 'Salat', kinds: ['item', 'category'] },
    ];
    const spec = agentSpecOf(input({ menuNames: names }));
    expect(spec.menu_names).toEqual(['Pizza', 'Salat']);
    expect(spec.category_names).toEqual(['Pizza', 'Salat']);
    expect(spec.prompt_dish_names).toEqual(['Salat']);
  });

  it('changes the fingerprint when a kind is renamed', () => {
    const spec = agentSpecOf(input());
    expect(agentSpecFingerprint({ ...spec, category_names: ['Pizza'] })).not.toBe(
      agentSpecFingerprint(spec),
    );
  });

  it('counts a name under every kind it has', () => {
    const names: MenuNames = [{ name: 'Suppe (erfunden)', kinds: ['item', 'size'] }];
    const spec = agentSpecOf(input({ menuNames: names }));
    expect(spec.prompt_dish_names).toEqual(['Suppe (erfunden)']);
    expect(spec.prompt_size_names).toEqual(['Suppe (erfunden)']);
  });

  it('yields a spec the schema accepts and nothing beyond it', () => {
    const spec = agentSpecOf(input());
    expect(AgentSpecSchema.parse(spec)).toEqual(spec);
    expect(Object.keys(spec).sort()).toEqual(
      [
        'menu_names',
        'prompt_dish_names',
        'prompt_size_names',
        'category_names',
        'restaurant_name',
        'role',
        'server_base_url',
        'template_version',
      ].sort(),
    );
  });

  it('orders the names the same way whatever order they came in', () => {
    const shuffled = [NAMES[2], NAMES[0], NAMES[1]].filter((entry) => entry !== undefined);
    expect(agentSpecOf(input({ menuNames: shuffled }))).toEqual(agentSpecOf(input()));
  });

  it('accepts an empty menu', () => {
    expect(agentSpecOf(input({ menuNames: [] })).menu_names).toEqual([]);
  });

  it.each([
    ['plain http', 'http://fluvo-test.invalid'],
    ['a path', 'https://fluvo-test.invalid/api'],
    ['a trailing slash', 'https://fluvo-test.invalid/'],
    ['a query', 'https://fluvo-test.invalid?tenant=1'],
    ['credentials', 'https://user:secret@fluvo-test.invalid'],
    ['a placeholder', 'https://{{tenant}}.fluvo-test.invalid'],
    ['no URL at all', 'fluvo-test'],
  ])('rejects a server origin with %s', (_label, serverBaseUrl) => {
    expectRejected({ serverBaseUrl });
  });

  it('rejects a restaurant name with a line break', () => {
    expectRejected({ restaurantName: 'Trattoria\nProbe (erfunden)' });
  });

  it('rejects a template version that is not a positive whole number', () => {
    expectRejected({ templateVersion: 0 });
    expectRejected({ templateVersion: 1.5 });
  });

  it('names no value in the error', () => {
    const secret = 'https://geheim-restaurant.invalid/pfad';
    expectRejected({ serverBaseUrl: secret });
    expect(() => agentSpecOf(input({ serverBaseUrl: secret }))).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('geheim') }),
    );
  });

  it('throws an error of its own kind, so that a caller can tell an invalid setup from anything else', () => {
    let thrown: unknown;
    try {
      agentSpecOf(input({ restaurantName: 'Zwei' + String.fromCharCode(10) + 'Zeilen' }));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AgentSpecInvalidError);
    expect(thrown).toMatchObject({ name: 'AgentSpecInvalidError' });
  });
});

describe('agentSpecFingerprint', () => {
  const spec = () => agentSpecOf(input());

  it('is a SHA-256 in hex', () => {
    expect(AgentSpecFingerprintSchema.safeParse(agentSpecFingerprint(spec())).success).toBe(true);
  });

  it('is the same for the same spec', () => {
    expect(agentSpecFingerprint(spec())).toBe(agentSpecFingerprint(spec()));
  });

  it('does not depend on the order of the keys', () => {
    const s = spec();
    const reordered = {
      server_base_url: s.server_base_url,
      template_version: s.template_version,
      category_names: s.category_names,
      prompt_size_names: s.prompt_size_names,
      menu_names: s.menu_names,
      prompt_dish_names: s.prompt_dish_names,
      restaurant_name: s.restaurant_name,
      role: s.role,
    };
    expect(agentSpecFingerprint(reordered)).toBe(agentSpecFingerprint(s));
  });

  it.each([
    [
      'a renamed dish',
      input({
        menuNames: [...NAMES.slice(0, 2), { name: 'Pizza Neu (erfunden)', kinds: ['item'] }],
      }),
    ],
    ['a removed dish', input({ menuNames: NAMES.slice(0, 2) })],
    ['another restaurant name', input({ restaurantName: 'Osteria Probe (erfunden)' })],
    ['another template version', input({ templateVersion: 2 })],
    ['another server', input({ serverBaseUrl: 'https://fluvo-andere.invalid' })],
  ])('changes with %s', (_label, changed) => {
    expect(agentSpecFingerprint(agentSpecOf(changed))).not.toBe(agentSpecFingerprint(spec()));
  });

  // Die Namen für die Anweisungen gehören in den Fingerabdruck: Ändert sich nur eine der beiden Listen, muss er sich
  // ändern, damit der Abgleich den neuen Prompt zu Retell bringt.
  it('changes when only a prompt name list changes', () => {
    const base = spec();
    const withOtherDish = AgentSpecSchema.parse({
      ...base,
      prompt_dish_names: ['Pizza Anders (erfunden)'],
    });
    const withOtherSize = AgentSpecSchema.parse({ ...base, prompt_size_names: ['klein'] });
    expect(agentSpecFingerprint(withOtherDish)).not.toBe(agentSpecFingerprint(base));
    expect(agentSpecFingerprint(withOtherSize)).not.toBe(agentSpecFingerprint(base));
  });

  it('does not change when only the kinds of a name change', () => {
    const asExtraOnly: MenuNames = NAMES.map((entry) =>
      entry.name === 'Oliven (erfunden)' ? { ...entry, kinds: ['extra'] } : entry,
    );
    expect(agentSpecFingerprint(agentSpecOf(input({ menuNames: asExtraOnly })))).toBe(
      agentSpecFingerprint(spec()),
    );
  });

  it('tells two names apart that only differ in where a list would be cut', () => {
    const one = agentSpecOf(input({ menuNames: [{ name: 'a, b', kinds: ['item'] }] }));
    const two = agentSpecOf(
      input({
        menuNames: [
          { name: 'a', kinds: ['item'] },
          { name: 'b', kinds: ['item'] },
        ],
      }),
    );
    expect(agentSpecFingerprint(one)).not.toBe(agentSpecFingerprint(two));
  });
});

describe('agentSpecFrameFingerprint', () => {
  const spec = () => agentSpecOf(input());

  it('is a SHA-256 in hex and differs from the full fingerprint', () => {
    const frame = agentSpecFrameFingerprint(spec());
    expect(AgentSpecFingerprintSchema.safeParse(frame).success).toBe(true);
    expect(frame).not.toBe(agentSpecFingerprint(spec()));
  });

  it.each([
    [
      'a renamed dish',
      input({
        menuNames: [...NAMES.slice(0, 2), { name: 'Pizza Neu (erfunden)', kinds: ['item'] }],
      }),
    ],
    ['a removed dish', input({ menuNames: NAMES.slice(0, 2) })],
  ])('stays the same with %s: only the names of the menu changed', (_label, changed) => {
    expect(agentSpecFrameFingerprint(agentSpecOf(changed))).toBe(agentSpecFrameFingerprint(spec()));
  });

  it.each([
    ['another restaurant name', input({ restaurantName: 'Osteria Probe (erfunden)' })],
    ['another template version', input({ templateVersion: 2 })],
    ['another server', input({ serverBaseUrl: 'https://fluvo-andere.invalid' })],
  ])('changes with %s', (_label, changed) => {
    expect(agentSpecFrameFingerprint(agentSpecOf(changed))).not.toBe(
      agentSpecFrameFingerprint(spec()),
    );
  });
});

// Der Rahmen entscheidet, ob ohne Befehl veroeffentlicht werden darf: Er muss jedes Feld der Spezifikation ausser den
// Namen abdecken (Karte wie Anweisungen). Kommt ein Feld hinzu, verlangt die Typpruefung hier einen Eintrag, und der Test
// prueft, dass eine Aenderung des Feldes den Rahmen aendert.
describe('agentSpecFrameFingerprint covers every field but the names', () => {
  const NAME_FIELDS = [
    'menu_names',
    'prompt_dish_names',
    'prompt_size_names',
    'category_names',
  ] as const;
  type FrameField = Exclude<keyof AgentSpec, (typeof NAME_FIELDS)[number]>;

  // Je Feld gueltige Werte, die sich nur in diesem Feld unterscheiden. Eine Rolle gibt es heute nur eine.
  const VARIANTS: { readonly [K in FrameField]: readonly AgentSpec[K][] } = {
    role: VOICE_AGENT_ROLES,
    restaurant_name: ['Trattoria Probe (erfunden)', 'Osteria Probe (erfunden)'],
    template_version: [1, 2],
    server_base_url: [BASE_URL, 'https://fluvo-andere.invalid'],
  };

  function withField<K extends FrameField>(key: K, value: AgentSpec[K]): AgentSpec {
    const spec = agentSpecOf(input());
    spec[key] = value;
    return AgentSpecSchema.parse(spec);
  }

  function framesOf<K extends FrameField>(key: K): readonly string[] {
    return VARIANTS[key].map((value) => agentSpecFrameFingerprint(withField(key, value)));
  }

  it('names exactly the fields of the schema except the names', () => {
    expect(Object.keys(VARIANTS).sort()).toEqual(
      Object.keys(AgentSpecSchema.shape)
        .filter((key) => !NAME_FIELDS.some((name) => name === key))
        .sort(),
    );
  });

  it.each(['role', 'restaurant_name', 'template_version', 'server_base_url'] as const)(
    'a change of %s changes the frame',
    (key) => {
      const frames = framesOf(key);
      expect(new Set(frames).size).toBe(frames.length);
    },
  );

  it('the list above covers every field of the schema', () => {
    const keys = ['role', 'restaurant_name', 'template_version', 'server_base_url'];
    expect(keys.sort()).toEqual(Object.keys(VARIANTS).sort());
  });
});
