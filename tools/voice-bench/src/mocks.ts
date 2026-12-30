import type { AskedTime, BenchCase, CaseLine } from './case-schema.js';
import { itemOf, quoteArgsOf, takesTime, timeArgsOf, wantedOf } from './expected.js';
import { clockSpellings, sameDays } from './hours.js';
import {
  BENCH_CATEGORY,
  COMBO,
  DELIVERY,
  SHARED_AREA,
  dishOf,
  extraOf,
  ingredientOf,
  variantIdOf,
} from './menu.js';
import { createBenchServer, worldOf } from './server.js';
import { dishWords, SIZE_WORDS } from './spoken.js';
import type { BenchTemplate } from './template.js';

// Vorbereitete Antworten eines Falls: Statt des echten Servers antwortet der Anbieter in der Simulation mit ihnen. Jede
// kommt aus dem Handler des Prüfstands, keine ist von Hand geschrieben.
//
// Eine Regel passt, wenn der Aufruf alle ihre Angaben enthält. Welche gilt, wenn mehrere passen, beschreibt der Anbieter
// nicht; angenommen ist die erste, deshalb steht die speziellere vor der allgemeineren. Stimmt die Annahme nicht, fällt
// es beim Nachrechnen auf (`check-run.ts`): Der Fall wird rot, nie fälschlich grün.

type Args = Readonly<Record<string, unknown>>;
export interface ToolMock {
  readonly tool_name?: string;
  readonly node_id?: string;
  readonly input_match_rule:
    { readonly type: 'any' } | { readonly type: 'partial_match'; readonly args: Args };
  readonly output: string;
  // Nur beim Durchstellen: ob es gelingt.
  readonly result?: boolean;
}

export const MAX_MOCK_OUTPUT_CHARS = 15_000;

// Eine Regel und der Aufruf, dessen Antwort sie gibt.
interface Rule {
  readonly match: Args;
  readonly call: Args;
}
const exactly = (args: Args): Rule => ({ match: args, call: args });

const KNOWN_TOOLS: ReadonlySet<string> = new Set([
  'check_menu_item',
  'validate_address',
  'quote_order',
  'create_order',
  'get_opening_state',
  'get_customer_by_phone',
  'escalate_to_human',
]);

// Werkzeuge der Vorlage, für die es hier keine Antwort gibt: Ihr Aufruf ginge ins Leere.
export const uncoveredTools = (template: Pick<BenchTemplate, 'tools'>): string[] =>
  [...template.tools.keys()].filter((name) => !KNOWN_TOOLS.has(name));

const isSubset = (part: unknown, whole: unknown): boolean => {
  if (Array.isArray(part)) {
    return (
      Array.isArray(whole) &&
      part.length === whole.length &&
      part.every((value, index) => isSubset(value, whole[index]))
    );
  }
  if (typeof part !== 'object' || part === null) return part === whole;
  if (typeof whole !== 'object' || whole === null) return false;
  const values = new Map<string, unknown>(Object.entries(whole));
  return Object.entries(part).every(([key, value]) => isSubset(value, values.get(key)));
};

// Welche Antwort ein Aufruf bekommt, wenn die erste passende gilt.
export const matchingMock = (
  mocks: readonly ToolMock[],
  name: string,
  args: Args,
): ToolMock | undefined =>
  mocks.find(
    ({ tool_name, input_match_rule: rule }) =>
      tool_name === name && (rule.type === 'any' || isSubset(rule.args, args)),
  );

const ORDER_TYPES: readonly Args[] = [{}, { order_type: 'pickup' }, { order_type: 'delivery' }];
const asQuery = (query: string): Args => ({ query });

// Fragen nach einem Gericht, wie die KI sie stellen kann. Alles mit allem wären Tausende Regeln; deshalb steht das
// Übliche mit allem, das Seltene nur mit dem Üblichen. Ohne die Bestellart entscheidet der Server dasselbe, nur sein
// Satz nennt keinen Preis.
function menuRules(lines: readonly CaseLine[]): Rule[] {
  const dishes = [...new Set(lines.map((line) => line.dish))];
  return dishes.flatMap((key) => {
    const dish = dishOf(key);
    const asked = lines.filter((line) => line.dish === key);
    const names = dishWords(dish);
    const usual = [...names.usual.map(asQuery), { item_id: dish.itemId }];
    const rare = names.rare.map(asQuery);
    const wanted = [...new Set(asked.flatMap((line) => line.size ?? []))];
    const sizes = wanted.flatMap((size): Args[] => [
      ...SIZE_WORDS[size].usual.map((word) => ({ size: word })),
      { variant_id: variantIdOf(dish, size) },
    ]);
    const rareSizes = wanted.flatMap((size) =>
      SIZE_WORDS[size].rare.map((word) => ({ size: word })),
    );
    // Eigentlich gehört die Größe in ihr eigenes Feld; der echte Server versteht sie auch im Namen.
    const inName = wanted.flatMap((size) =>
      names.usual.flatMap((name) =>
        SIZE_WORDS[size].usual.flatMap((word) => [`${word} ${name}`, `${name} ${word}`]),
      ),
    );
    const parts = asked.flatMap(partsOf);
    return [
      ...combined(usual, [{}, ...sizes], [{}, ...parts], ORDER_TYPES),
      ...combined([...usual, ...rare], [{}, ...sizes, ...rareSizes]),
      ...combined([...rare, ...inName.map(asQuery)], [{}, ...sizes], [{}, ...parts]),
      ...combined(usual, rareSizes, parts),
      ...combined(usual, [{}, ...sizes, ...rareSizes], asked.flatMap(rarePartsOf)),
    ];
  });
}

const combined = (...choices: readonly (readonly Args[])[]): Rule[] =>
  choices
    .reduce<readonly Args[]>(
      (sofar, next) => sofar.flatMap((args) => next.map((more) => ({ ...args, ...more }))),
      [{}],
    )
    .map(exactly);

// Wie die KI Extras und Weggelassenes nennen kann: mit den Worten des Gastes, mit den Kennungen aus der Antwort oder mit
// einem Mengenwort davor, das der Server nicht annimmt. Was die Karte nicht hat, hat auch keine Kennung.
function partsOf({ extras, without }: CaseLine): Args[] {
  if (extras.length + without.length === 0) return [];
  const option_ids = extras.flatMap((name) => extraOf(name)?.optionId ?? []);
  const removed_ingredient_ids = without.flatMap((n) => ingredientOf(n)?.ingredientId ?? []);
  const known = option_ids.length === extras.length;
  return [
    spokenParts(extras, without),
    ...(extras.length === 0
      ? []
      : [
          spokenParts(
            extras.map((name) => `extra ${name}`),
            without,
          ),
        ]),
    ...(extras.length === 1
      ? [
          ...['doppelt', 'doppelte', 'Doppelt', 'zweimal', 'doppelt extra'].map((more) => ({
            extras: [`${more} ${extras[0] ?? ''}`],
          })),
          { extras: [...extras, ...extras] },
        ]
      : []),
    ...(known && removed_ingredient_ids.length === without.length
      ? [
          {
            ...(extras.length === 0 ? {} : { option_ids }),
            ...(without.length === 0 ? {} : { removed_ingredient_ids }),
          },
        ]
      : []),
  ];
}
const spokenParts = (extras: readonly string[], without: readonly string[]): Args => ({
  ...(extras.length === 0 ? {} : { extras }),
  ...(without.length === 0 ? {} : { without }),
});

// Mehrere Extras in anderer Reihenfolge: Als Liste verglichen ist das ein anderer Aufruf.
const rarePartsOf = ({ extras, without }: CaseLine): Args[] =>
  extras.length < 2 ? [] : orders(extras).map((other) => spokenParts(other, without));
const orders = (names: readonly string[]): (readonly string[])[] =>
  names.length < 2
    ? [names]
    : names.flatMap((name, at) =>
        orders(names.filter((_other, index) => index !== at)).map((rest) => [name, ...rest]),
      );

const ADDRESS_RULES: readonly Rule[] = [
  ...DELIVERY.streets.flatMap((street) =>
    [street, street.replace('straße', 'str.'), street.replace('straße', 'str')].flatMap((said) => [
      exactly({ street: said, postal_code: DELIVERY.foreignPostalCode }),
      exactly({ street: said }),
    ]),
  ),
  exactly({ postal_code: DELIVERY.postalCode }),
  exactly({ postal_code: DELIVERY.foreignPostalCode }),
  ...SHARED_AREA.streets.flatMap((street) => [{ street }, {}]).flatMap(sharedAreaRules),
  { match: {}, call: { street: DELIVERY.outside } },
];

// Mit und ohne Straße, jeweils mit den Ortsteilen, wie sie gepflegt sind, wie die KI sie auch schreibt, und mit einem, den
// es dort nicht gibt.
function sharedAreaRules(street: Args): Rule[] {
  const districts = SHARED_AREA.districts.flatMap(({ name, heardAs }) => [name, ...heardAs]);
  const place = { ...street, postal_code: SHARED_AREA.postalCode };
  return [
    ...(Object.keys(street).length === 0 ? [] : [exactly(street)]),
    exactly(place),
    ...[...districts, SHARED_AREA.unknownDistrict].map((city_district) =>
      exactly({ ...place, city_district }),
    ),
  ];
}

// Leere Listen schickt die KI mal mit und mal nicht; als Liste verglichen sind das verschiedene Aufrufe.
const withEmpties = (items: readonly Args[], fields: readonly string[]): Args[] =>
  items.map((item) => ({ ...Object.fromEntries(fields.map((field) => [field, []])), ...item }));
const EMPTY_FIELDS = [
  [],
  ['option_ids', 'removed_ingredient_ids'],
  ['choice_ids', 'option_ids', 'removed_ingredient_ids'],
];

// Die Zeiten eines Falls in jeder Schreibweise; ein Tag allein führt zur Frage nach der Uhrzeit. Zuletzt ohne Zeit: so
// schnell wie möglich. Eine Zeit, die kein Gast des Falls nannte, bekommt diese Antwort und fällt beim Nachrechnen auf.
function timeRules(times: readonly AskedTime[]): Rule[] {
  const named = times.flatMap((asked): Rule[] => [
    ...sameDays(asked).flatMap((requested_day) =>
      (asked.time === undefined ? [] : clockSpellings(asked.time)).map((requested_time) => ({
        match: { requested_day, requested_time },
        call: timeArgsOf(asked),
      })),
    ),
    ...sameDays({ day: asked.day }).map((requested_day) => exactly({ requested_day })),
  ]);
  return [...named, { match: {}, call: timeArgsOf(undefined) }];
}

function quoteRules(benchCase: BenchCase, template: BenchTemplate): Rule[] {
  const wanted = wantedOf(benchCase);
  if (wanted === undefined) return [{ match: {}, call: {} }];
  const names = template.tools.get('quote_order') ?? new Set<string>();
  // Die Zeit kommt erst unten dazu, in jeder Schreibweise.
  const { requested_day: _day, requested_time: _time, ...full } = quoteArgsOf(wanted, names);
  const { contact_name, combo_answer, combos, contact_phone, ...unnamed } = full;
  const times: readonly Rule[] = takesTime(names)
    ? timeRules([
        ...(wanted.requested === undefined ? [] : [wanted.requested]),
        ...benchCase.tried_times,
      ])
    : [exactly({})];
  const rulesFor = (named: Args): Rule[] => {
    const steps = benchCase.steps.flatMap((lines): Rule[] => {
      const items = lines.map(itemOf);
      const call = { ...full, items, ...named };
      return EMPTY_FIELDS.map((fields) => ({
        match: { ...named, items: withEmpties(items, fields) },
        call,
      }));
    });
    const single = { ...unnamed, ...named };
    // Nennt die KI die Kombi nicht oder sagt nichts zum Hinweis, kommt zuerst der Hinweis; ohne Rufnummer zuerst die
    // Frage danach.
    const combo: Args[] = [
      ...(combos === undefined ? [] : [{ combos }, { combo_answer: 'ja' }]),
      ...(combo_answer === undefined ? [] : [{ combo_answer }]),
    ];
    const phoned =
      typeof contact_phone !== 'string'
        ? []
        : phoneSpellings(contact_phone).map((said) => ({ contact_phone: said }));
    const anyTime = [
      ...steps,
      ...[...combo, ...phoned].map((more) => ({
        match: { ...named, ...more },
        call: { ...single, ...more },
      })),
      { match: named, call: single },
    ];
    return anyTime.flatMap(({ match, call }) =>
      times.map((time) => ({
        match: { ...match, ...time.match },
        call: { ...call, ...time.call },
      })),
    );
  };
  return [
    ...nameSpellings(contact_name)
      .map((said) => ({ contact_name: said }))
      .flatMap(rulesFor),
    { match: {}, call: unnamed },
  ];
}

const nameSpellings = (name: unknown): string[] =>
  typeof name === 'string'
    ? [name, `Herr ${name}`, `Frau ${name}`, name.toLocaleLowerCase('de-DE')]
    : [];

function phoneSpellings(phone: string): string[] {
  const local = phone.replace(/^\+49/u, '0');
  const grouped = `${local.slice(0, 3)} ${local.slice(3, 8)} ${local.slice(8)}`;
  return [
    phone,
    local,
    grouped,
    grouped.replace(' ', '/'),
    `${local.slice(0, 3)} ${local.slice(3)}`,
  ];
}

// Je mehr Angaben, desto spezieller. Die Bestellart zählt am wenigsten: Fehlt sie in einer Regel, entscheidet der Server
// trotzdem dasselbe; fehlt die Größe oder ein Extra, nicht.
const weightOf = (match: Args): number =>
  Object.keys(match).reduce((sum, key) => sum + (key === 'order_type' ? 1 : 2), 0);

// Die Regeln eines Werkzeugs mit ihren Antworten. Speziell vor allgemein; eine Regel, die dasselbe antwortet wie die
// nächste allgemeinere, fällt weg: Weniger Regeln, weniger Stellen, an denen die Reihenfolge zählt.
async function answered(
  tool: string,
  rules: readonly Rule[],
  answer: (name: string, args: Args) => Promise<unknown>,
): Promise<ToolMock[]> {
  const sorted = [...rules].sort((a, b) => weightOf(b.match) - weightOf(a.match));
  const mocks: ToolMock[] = [];
  const seen = new Set<string>();
  for (const { match, call } of sorted) {
    const key = JSON.stringify(match);
    if (seen.has(key)) continue;
    seen.add(key);
    const output = JSON.stringify((await answer(tool, call)) ?? {});
    const any = Object.keys(match).length === 0;
    mocks.push({
      tool_name: tool,
      input_match_rule: any ? { type: 'any' } : { type: 'partial_match', args: match },
      output,
    });
  }
  // Von hinten nach vorn: Verglichen wird nur mit dem, was wirklich stehen bleibt. Kommt die Bestellart dazu, kann eine
  // andere Regel vorgehen; auch dann muss dasselbe herauskommen.
  return mocks.reduceRight<ToolMock[]>((kept, mock) => {
    const { input_match_rule: rule } = mock;
    const needed =
      rule.type === 'any' ||
      ORDER_TYPES.some(
        (type) => matchingMock(kept, tool, { ...type, ...rule.args })?.output !== mock.output,
      );
    return needed ? [mock, ...kept] : kept;
  }, []);
}

async function createRules(benchCase: BenchCase, template: BenchTemplate): Promise<ToolMock[]> {
  const tool = 'create_order';
  const { answer, restaurant } = createBenchServer(worldOf(benchCase));
  const wanted = wantedOf(benchCase);
  const mock = (output: unknown, quoteId?: string): ToolMock => ({
    tool_name: tool,
    input_match_rule:
      quoteId === undefined
        ? { type: 'any' }
        : { type: 'partial_match', args: { quote_id: quoteId } },
    output: JSON.stringify(output ?? {}),
  });
  const names = template.tools.get('quote_order') ?? new Set<string>();
  if (wanted !== undefined) await answer({ name: 'quote_order', args: quoteArgsOf(wanted, names) });
  const first = restaurant.quoted()?.saved.quote_id;
  if (first === undefined) {
    return [mock(await answer({ name: tool, args: { quote_id: COMBO.offerId } }))];
  }
  const created = await answer({ name: tool, args: { quote_id: first } });
  if (restaurant.ordered() !== undefined) return [mock(created)];
  // Der Preis hat sich geändert: erst das neue Angebot, nach dem neuen Ja die Bestellung.
  const second = restaurant.quoted()?.saved.quote_id;
  const ordered = await answer({ name: tool, args: { quote_id: second } });
  return [mock(created, first), mock(ordered)];
}

function transferMocks(benchCase: BenchCase, template: BenchTemplate): ToolMock[] {
  return template.transferNodeIds.map((node_id) => ({
    node_id,
    input_match_rule: { type: 'any' },
    output: JSON.stringify({ transferred: benchCase.world.transfer_fails !== true }),
    result: benchCase.world.transfer_fails !== true,
  }));
}

export async function mocksFor(benchCase: BenchCase, template: BenchTemplate): Promise<ToolMock[]> {
  // Jeder Aufruf an einen frischen Server: Eine vorbereitete Antwort kennt den Verlauf nicht.
  const answer = (name: string, args: Args): Promise<unknown> =>
    createBenchServer(worldOf(benchCase)).answer({ name, args });
  const wanted = wantedOf(benchCase);
  const lines = [...(wanted?.lines ?? []), ...benchCase.steps.flat(), ...benchCase.also_asked];
  const combo = wanted?.combo === 'named' ? [exactly({ query: COMBO.name })] : [];
  const rules: Readonly<Record<string, readonly Rule[]>> = {
    check_menu_item: [
      ...menuRules(lines),
      ...combo,
      exactly({ query: BENCH_CATEGORY }),
      { match: {}, call: { query: 'nicht auf der Karte' } },
    ],
    validate_address: ADDRESS_RULES,
    quote_order: quoteRules(benchCase, template),
  };
  const mocks: ToolMock[] = [];
  for (const tool of template.tools.keys()) {
    if (tool === 'create_order') mocks.push(...(await createRules(benchCase, template)));
    else if (KNOWN_TOOLS.has(tool)) {
      mocks.push(...(await answered(tool, rules[tool] ?? [{ match: {}, call: {} }], answer)));
    }
  }
  return [...mocks, ...transferMocks(benchCase, template)];
}
