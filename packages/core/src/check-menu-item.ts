import type { Tx } from '@fluvo/db';
import {
  MAX_EXTRA_CANDIDATES,
  MAX_ITEM_CANDIDATES,
  normalizeSearchText,
  type CheckMenuItemArgs,
  type MenuItemCheck,
  type OrderingMenuItem,
  type OrderingMenuVariant,
  type OrderQuoteDraft,
  type OrderType,
} from '@fluvo/schemas';
import { checkChoices, hasForeignPart } from './choice-check.js';
import { comboCheckOf, findCombosByName, type ComboNameMatches } from './combo-lookup.js';
import { readDrinkIds } from './drinks.js';
import type { OrderCheckContext } from './order-check-context.js';
import { quoteOrder } from './order-quote.js';
import { readOrderingMenu } from './ordering-menu.js';
import { withSpokenChoice, type DrinkChoice } from './spoken-drink.js';
import {
  findSpokenItems,
  itemNameWithKind,
  spokenItemName,
  type SpokenItemHit,
  type SpokenItems,
} from './spoken-item.js';
import {
  pickBySizeName,
  pickBySizeWord,
  pickBySpokenSize,
  splitSpokenSize,
} from './spoken-size.js';
import { readTenantClock } from './tenant-clock.js';

// Artikel pruefen: nur bestellbare Artikel der Karte, Groesse, Extras und Zutaten, die weg sollen, per Namen zugeordnet
// (normalisiert, gleich oder Praefix, nie geraten), der Preis aus der einen Rechnung (`quoteOrder`) fuer genau diese
// eine Position. Nennt der Gast eine Kombi der Karte, kommt deren Kennung mit ihren Bestandteilen, ohne Preis. Liest nur.

export async function checkMenuItem(
  tx: Tx,
  args: CheckMenuItemArgs,
  ctx: Pick<OrderCheckContext, 'now'>,
): Promise<MenuItemCheck> {
  const picked = await pickedItem(tx, args, ctx.now);
  if ('result' in picked) return picked.result;
  const { item, sizeInName, spokenChoices } = picked;
  const notAvailable = {
    outcome: 'unavailable',
    next_step: 'offer_alternative',
    item_id: item.id,
    item_name: item.name,
  } as const;

  // Die Worte des Gastes loest `pickVariant` auf, auch die Antwort auf `ask_size`, und fragt bei Zweifel erneut; eine
  // Groessen-ID daneben stammt von vorher und zaehlt nicht. Allein gilt sie, wie sie ist. Eine fremde Groessen-, Wahl-,
  // Extra- oder Zutaten-ID hat Vorrang vor allem anderen, auch vor „aus“, wie in der Angebotspruefung.
  const { variant_id: variantId, ...withoutVariantId } = args;
  const bySizeWords =
    variantId === undefined || args.size !== undefined || sizeInName !== undefined;
  const variant = bySizeWords
    ? pickSpokenVariant(item.variants, args.size, sizeInName)
    : (item.variants.find((v) => v.id === variantId) ?? 'not_on_item');
  const choiceIds = withSpokenChoice(item.choice_groups, spokenChoices, args.choice_ids ?? []);
  const choices = checkChoices(item.choice_groups, choiceIds);
  const parts = bySizeWords ? withoutVariantId : args;
  if (variant === 'not_on_item' || choices.foreign || hasForeignPart(item, parts)) {
    return PART_NOT_ON_ITEM;
  }
  if (!item.available) return notAvailable;
  // Was in einer Gruppe schon entschieden ist, nennt jede Rueckfrage; die KI gibt es wieder mit.
  const isOpen = (id: string): boolean =>
    choices.open.some((group) => group.choices.some((c) => c.choice_id === id));
  const settled = choiceIds.filter((id) => !isOpen(id));
  const chosen = settled.length === 0 ? {} : { choice_ids: settled };
  if (variant === null) {
    return {
      outcome: 'size_unknown',
      next_step: 'ask_size',
      item_id: item.id,
      item_name: item.name,
      sizes: item.variants.map((v) => ({ variant_id: v.id, name: v.name })),
      ...chosen,
    };
  }
  // Ohne Wahl der Pflichtgruppen hat die Position keinen Preis; erst nach den offenen Gruppen fragen, dann rechnen.
  const [firstOpen, ...moreOpen] = choices.open;
  if (firstOpen !== undefined) {
    return {
      outcome: 'choice_needed',
      next_step: 'ask_choice',
      item_id: item.id,
      variant_id: variant.id,
      item_name: item.name,
      groups: [firstOpen, ...moreOpen],
      ...chosen,
    };
  }

  const picks = checkParts(item, variant.id, args, choiceIds);
  if ('result' in picks) return picks.result;
  return pricedItem(
    tx,
    { item, variant, choiceIds, parts: picks },
    args.order_type ?? 'delivery',
    ctx.now,
    notAvailable,
  );
}

// Die Extras und Zutaten der Anfrage gegen das Gericht: erst die Extras, dann die Zutaten, die weg sollen; gefragt wird
// nur nach dem ersten unklaren Teil. Sonst die zugeordneten Teile.
function checkParts(
  item: OrderingMenuItem,
  variantId: string,
  args: CheckMenuItemArgs,
  choiceIds: readonly string[],
): { readonly result: MenuItemCheck } | PickedPositionParts {
  const extras = pickParts(
    item.options.map((o) => ({ id: o.id, name: o.name })),
    args.extras ?? [],
    args.option_ids ?? [],
    'list_all',
  );
  const removals = pickParts(
    item.ingredients.map((i) => ({ id: i.id, name: i.name })),
    args.without ?? [],
    args.removed_ingredient_ids ?? [],
    'never_list',
  );
  // Was schon zugeordnet ist; jede Antwort zu einem unklaren Namen nennt es, damit die KI nur diesen einen ersetzt oder
  // weglaesst.
  const chosen = {
    choice_ids: choiceIds,
    option_ids: extras.picked.map((p) => p.id),
    removed_ingredient_ids: removals.picked.map((p) => p.id),
  } as const;
  const question = {
    next_step: 'ask_extra',
    item_id: item.id,
    variant_id: variantId,
    item_name: item.name,
    ...chosen,
  } as const;
  const notOffered = (part: 'extra' | 'without', index: number): MenuItemCheck => ({
    outcome: 'part_not_offered',
    next_step: 'offer_alternative',
    part,
    item_id: item.id,
    item_name: item.name,
    spoken_index: index,
    ...chosen,
  });
  const open = extras.open;
  if (open !== undefined) {
    switch (open.kind) {
      case 'ask': {
        const candidates = open.candidates.map((c) => ({ option_id: c.id, name: c.name }));
        const result = {
          outcome: 'extra_unknown',
          ...question,
          spoken_index: open.index,
          candidates,
          ...(open.onceOnly === true ? ({ once_only: true } as const) : {}),
        } as const;
        return { result };
      }
      case 'not_offered':
        return { result: notOffered('extra', open.index) };
      case 'indistinguishable':
        return { result: indistinguishable('extra', open.index) };
    }
  }
  const removal = removals.open;
  if (removal === undefined) {
    return { extras: extras.picked, removals: removals.picked, onceOnly: extras.onceOnly };
  }
  switch (removal.kind) {
    case 'ask': {
      const candidates = removal.candidates.map((c) => ({ ingredient_id: c.id, name: c.name }));
      const result = {
        outcome: 'without_unknown',
        ...question,
        spoken_index: removal.index,
        candidates,
      } as const;
      return { result };
    }
    case 'not_offered':
      return { result: notOffered('without', removal.index) };
    case 'indistinguishable':
      return { result: indistinguishable('without', removal.index) };
  }
}

function indistinguishable(part: 'extra' | 'without', index: number): MenuItemCheck {
  return {
    outcome: 'part_indistinguishable',
    next_step: 'hand_to_human',
    part,
    spoken_index: index,
  };
}

interface PickedPositionParts {
  readonly extras: readonly Part[];
  readonly removals: readonly Part[];
  // Der Gast wollte von einem Extra mehr, das er schon hat.
  readonly onceOnly: boolean;
}

interface CheckedPosition {
  readonly item: OrderingMenuItem;
  readonly variant: OrderingMenuVariant;
  readonly choiceIds: readonly string[];
  readonly parts: PickedPositionParts;
}

// Der Preis eines Stuecks aus der einen Rechnung. Ohne Bestellart gilt die Lieferung, der haeufigste Fall am Telefon;
// ein Tagespreis kann je Bestellart abweichen. Wahl, Extras und weggelassene Zutaten rechnen mit, Aufpreis und Ausgleich
// eingeschlossen.
async function pricedItem(
  tx: Tx,
  { item, variant, choiceIds, parts }: CheckedPosition,
  orderType: OrderType,
  now: Date,
  notAvailable: MenuItemCheck,
): Promise<MenuItemCheck> {
  const optionIds = parts.extras.map((p) => p.id);
  const removedIds = parts.removals.map((p) => p.id);
  const position = [
    {
      item_id: item.id,
      variant_id: variant.id,
      quantity: 1,
      choice_ids: choiceIds,
      option_ids: optionIds,
      removed_ingredient_ids: removedIds,
    },
  ] as const;
  const draft: OrderQuoteDraft =
    orderType === 'delivery'
      ? { order_type: 'delivery', items: position }
      : { order_type: orderType, items: position };
  const { timezone, business_day_cutoff } = await readTenantClock(tx);
  const quote = await quoteOrder(tx, draft, timezone, now, business_day_cutoff);
  if (!quote.goods.ok) {
    switch (quote.goods.error) {
      // Zwischen Karte und Rechnung ausgeschaltet oder entfernt: wie bei der Karte.
      case 'item_unavailable':
        return notAvailable;
      // Der Artikel steht auf der Karte; lehnt die Rechnung ihn trotzdem als unbekannt ab (Fehlpflege oder eine
      // Aenderung dazwischen), passt ein Teil nicht, wie in der Angebotspruefung.
      case 'not_found':
        return PART_NOT_ON_ITEM;
      // Ein Extra ohne Aufpreis fuer diese Groesse ist Fehlpflege: an eine Person, wie das Angebot, nie still 0 EUR.
      case 'price_missing':
        return { outcome: 'price_missing', next_step: 'hand_to_human' };
      // Eine fehlende Wahl ist vorher schon gefragt: hier eine verletzte Invariante.
      default:
        throw new Error('checkMenuItem: Rechnung lehnt eine Position mit vollstaendiger Wahl ab');
    }
  }
  const [line] = quote.goods.lines;
  if (line === undefined) throw new Error('checkMenuItem: Rechnung ohne Zeile');
  return {
    outcome: 'found',
    next_step: 'proceed',
    item_id: item.id,
    variant_id: variant.id,
    item_name: item.name,
    // Eine einzige Groesse ist keine Wahl und wird nicht genannt.
    variant_name: item.variants.length > 1 ? variant.name : null,
    price_cents: line.line_total_cents,
    option_ids: optionIds,
    option_names: parts.extras.map((p) => p.name),
    removed_ingredient_ids: removedIds,
    removed_names: parts.removals.map((p) => p.name),
    ...chosenChoices(item, choiceIds),
    ...(parts.onceOnly ? ({ once_only: true } as const) : {}),
  };
}

// Die gewaehlten Optionen mit Namen; ohne Wahl nichts.
function chosenChoices(
  item: OrderingMenuItem,
  choiceIds: readonly string[],
): { readonly choice_ids?: readonly string[]; readonly choice_names?: readonly string[] } {
  const chosen = item.choice_groups
    .flatMap((group) => group.choices)
    .filter((choice) => choiceIds.includes(choice.id));
  return chosen.length === 0
    ? {}
    : { choice_ids: chosen.map((c) => c.id), choice_names: chosen.map((c) => c.name) };
}

const NOT_FOUND = { outcome: 'not_found', next_step: 'offer_alternative' } as const;
const KIND_ONLY = { outcome: 'kind_only', next_step: 'ask_which_item' } as const;
const NO_COMBOS: ComboNameMatches = { exact: [], close: [] };
const PART_NOT_ON_ITEM = { outcome: 'part_not_on_item', next_step: 'hand_to_human' } as const;

type Picked =
  | {
      readonly item: OrderingMenuItem;
      // Die Groesse, die der Gast im Namen mitgesagt hat („Tonno in klein“).
      readonly sizeInName?: string;
      // Die Sorten des Getraenks, die seine Worte treffen; genau eine ist damit gewaehlt.
      readonly spokenChoices: readonly DrinkChoice[];
    }
  | { readonly result: MenuItemCheck };

// Der Artikel der Anfrage oder schon die Antwort. Per ID nur ein bestellbarer Artikel der eigenen Karte; per Namen, wie
// der Gast ihn sagt (`findSpokenItems`), ueber dieselbe Karte. Was nur aehnlich klingt, wird immer gefragt.
// Die Karte wird einmal gelesen; archivierte Artikel und solche ohne Groesse stehen nicht darauf.
async function pickedItem(tx: Tx, args: CheckMenuItemArgs, now: Date): Promise<Picked> {
  const { categories } = await readOrderingMenu(tx);
  const asHeard = (hit: SpokenItemHit<OrderingMenuItem>): OrderingMenuItem => ({
    ...hit.item,
    name: spokenItemName(categories, hit),
  });
  const byId = categories
    .flatMap((c) => c.items.map((item) => ({ item, category: c.name })))
    .find((h) => h.item.id === args.item_id);
  if (args.query === undefined) {
    // Das Schema verlangt mindestens eines von beiden; ohne beides ist das eine verletzte Invariante.
    if (args.item_id === undefined) {
      throw new Error('checkMenuItem: weder Anfrage noch Artikel-ID');
    }
    return byId === undefined ? { result: NOT_FOUND } : { item: asHeard(byId), spokenChoices: [] };
  }
  const { found, sizeInName } = findWithSize(categories, args.query, await readDrinkIds(tx));
  const picked = (hit: SpokenItemHit<OrderingMenuItem>): Picked => ({
    item: asHeard(hit),
    ...(sizeInName === undefined ? {} : { sizeInName }),
    spokenChoices: choicesHeard(found, hit.item.id),
  });
  const candidate = (hit: SpokenItemHit<OrderingMenuItem>): Candidate =>
    candidateOf(hit, spokenItemName(categories, hit));
  const exact = found.kind === 'items' && found.exact;
  const combos = exact ? NO_COMBOS : await findCombosByName(tx, args.query);
  if (byId !== undefined && combos.exact.length === 0 && idFitsName(found, byId.item.id)) {
    return picked(byId);
  }
  const hits = found.kind === 'items' || found.kind === 'kind_only' ? found.hits : [];
  // Der ganze Name entscheidet, ein Gericht vor einer Kombi. Auf einen Teil des Namens hin gilt eine Kombi nur, wenn kein
  // Gericht passt: „Pizza“ fragt nach der Pizza, nicht nach dem Angebot.
  const offers = combos.exact.length > 0 ? combos.exact : hits.length === 0 ? combos.close : [];
  if (offers.length > 0) return { result: await comboCheckOf(tx, offers, args.order_type, now) };
  const [only, second] = hits;
  if (only === undefined) return { result: withoutHit(found, candidate) };
  if (second === undefined) return picked(only);
  // Mehr Gerichte einer Sorte, als eine Rueckfrage nennen kann: Fuenf davon herauszugreifen, klaenge wie die ganze Wahl.
  if (found.kind === 'kind_only' && hits.length > MAX_ITEM_CANDIDATES) return { result: KIND_ONLY };
  return { result: questionFor(hits.map(candidate)) };
}

// Die Sorten dieses Getraenks, die der Gast genannt hat. Was nur aehnlich klingt, ist keine Wahl.
function choicesHeard(
  found: SpokenItems<OrderingMenuItem>,
  itemId: string,
): readonly DrinkChoice[] {
  if (found.kind !== 'items') return [];
  return found.hits.flatMap(({ item, choice }) =>
    item.id === itemId && choice !== undefined ? [choice] : [],
  );
}

type Candidate = Extract<MenuItemCheck, { readonly outcome: 'ambiguous' }>['candidates'][number];

// Zur Rueckfrage: das Gericht, bei einem Getraenk mit der genannten Sorte dahinter („Softdrink Cola“) und schon gewaehlt.
function candidateOf({ item, choice }: SpokenItemHit<OrderingMenuItem>, name: string): Candidate {
  return choice === undefined
    ? { item_id: item.id, name }
    : { item_id: item.id, name: `${name} ${choice.name}`, choice_ids: [choice.id] };
}

// Kein Gericht passt: die aehnlich klingenden zur Wahl oder „nicht gefunden“. War auch die Sorte verhoert, gehoert sie in
// die Frage: Ein „ja“ auf „Meinen Sie Tonno?“ koennte dem Salat gelten.
function withoutHit(
  found: SpokenItems<OrderingMenuItem>,
  asHeard: (hit: SpokenItemHit<OrderingMenuItem>) => Candidate,
): MenuItemCheck {
  if (found.kind !== 'similar') return NOT_FOUND;
  return askSimilar(
    found.hits.map((hit) =>
      found.misheardKind ? candidateOf(hit, itemNameWithKind(hit)) : asHeard(hit),
    ),
  );
}

// Das Gericht in den Worten des Gastes. Steht die Groesse mit im Namen („Tonno in klein“), zaehlt sie nur dann eigens,
// wenn kein Gericht so heisst: „Grosser Salat“ kann ein Name der Karte sein. Klingt das Ganze nach einem Gericht
// („kleine Pomes“ nach „Kleine Pommes“), gilt das, ausser ohne die Groesse gleicht der Rest einem Gericht genau.
function findWithSize(
  categories: readonly { readonly name: string; readonly items: readonly OrderingMenuItem[] }[],
  query: string,
  drinkIds: ReadonlySet<string>,
): { readonly found: SpokenItems<OrderingMenuItem>; readonly sizeInName?: string } {
  const found = findSpokenItems(categories, query, drinkIds);
  if (found.kind !== 'none' && found.kind !== 'similar') return { found };
  const split = splitSpokenSize(query);
  if (split === undefined) return { found };
  const dish = findSpokenItems(categories, split.query, drinkIds);
  const isBetter =
    found.kind === 'none' ? dish.kind !== 'none' : dish.kind === 'items' && dish.exact;
  return isBetter ? { found: dish, sizeInName: split.size } : { found };
}

// Name und Kennung zugleich: Die Kennung waehlt unter den Gerichten, die der Name trifft oder die aehnlich klingen, und
// gilt, wenn er keines trifft („ja genau“). Meint er nur andere, hat der Gast sich umentschieden.
function idFitsName(found: SpokenItems<OrderingMenuItem>, itemId: string): boolean {
  return found.kind === 'none' || found.hits.some((hit) => hit.item.id === itemId);
}

// Mehrere Treffer: die Rueckfrage mit IDs, oder eine Person, wenn der Name keine Wahl zulaesst.
function questionFor(candidates: readonly Candidate[]): MenuItemCheck {
  const choosable = distinctByName(candidates);
  // Bleibt nach dem Weglassen gleichnamiger Artikel keine echte Wahl, entscheidet eine Person.
  if (choosable.length < 2) return { outcome: 'indistinguishable', next_step: 'hand_to_human' };
  return {
    outcome: 'ambiguous',
    next_step: 'ask_which_item',
    candidates: choosable.slice(0, MAX_ITEM_CANDIDATES),
  };
}

// Aehnlich klingende Gerichte: immer die Rueckfrage, auch bei einem einzigen. Gleichnamige, die keine Antwort
// unterscheidet, fallen weg; bleibt keines, ist nichts gefunden.
function askSimilar(similar: readonly Candidate[]): MenuItemCheck {
  const candidates = distinctByName(similar);
  return candidates.length === 0
    ? NOT_FOUND
    : { outcome: 'similar', next_step: 'ask_which_item', candidates };
}

// Nur Artikel, deren Name auf der Liste einmalig ist: Wer einen von zwei gleichnamigen nennt, landete wieder bei
// derselben Rueckfrage (dieselbe Regel wie bei gleichnamigen Zonen). Artikelnummern unterscheiden sie nicht, weil
// die Karte sie nicht immer fuehrt und die KI sie nicht vorliest.
function distinctByName<T extends { readonly name: string }>(items: readonly T[]): readonly T[] {
  const count = new Map<string, number>();
  for (const item of items) {
    const key = normalizeSearchText(item.name);
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  return items.filter((item) => count.get(normalizeSearchText(item.name)) === 1);
}

// Die Groesse aus dem eigenen Feld und aus dem Namen. Meinen beide verschiedene, wird gefragt.
function pickSpokenVariant(
  variants: readonly OrderingMenuVariant[],
  size: string | undefined,
  sizeInName: string | undefined,
): OrderingMenuVariant | null {
  const picked = pickVariant(variants, size ?? sizeInName);
  if (size === undefined || sizeInName === undefined) return picked;
  const inName = pickVariant(variants, sizeInName);
  return inName !== null && inName !== picked ? null : picked;
}

// Ohne Groesse nur bei einer einzigen; sonst genau eine Groesse gleichen Namens, oder genau eine, deren Name mit der
// Angabe beginnt. Passt kein Name, zaehlt das gesprochene Mass („zweiunddreissig Zentimeter“ fuer „32 cm“), dann eine
// Stufe („die grosse“), zuletzt der Name im Satz („die Partygrösse“). Mehrere oder keine: nachfragen, nie raten.
function pickVariant(
  variants: readonly OrderingMenuVariant[],
  size: string | undefined,
): OrderingMenuVariant | null {
  if (size === undefined) {
    const [only, second] = variants;
    return only !== undefined && second === undefined ? only : null;
  }
  const wanted = normalizeSearchText(size);
  if (wanted.length === 0) return null;
  const names = variants.map((v) => ({ v, name: normalizeSearchText(v.name) }));
  const equal = names.filter((n) => n.name === wanted);
  if (equal.length > 0) return equal.length === 1 ? (equal[0]?.v ?? null) : null;
  const prefixed = names.filter((n) => n.name.startsWith(wanted));
  if (prefixed.length > 0) return prefixed.length === 1 ? (prefixed[0]?.v ?? null) : null;
  return (
    pickBySpokenSize(variants, size) ??
    pickBySizeWord(variants, size) ??
    pickBySizeName(variants, size)
  );
}

// Ein Extra oder eine Zutat des Gerichts, in der Reihenfolge der Karte.
interface Part {
  readonly id: string;
  readonly name: string;
}

// Was ein unklarer Name verlangt: unter Kandidaten waehlen lassen, sagen, dass es ihn am Gericht nicht gibt, oder eine
// Person (mehrere Teile gleichen Namens; eine Rueckfrage liefe im Kreis).
type OpenPart =
  // `onceOnly`: Der Gast wollte mehr davon („doppelt Salami“); ein Extra gibt es je Gericht nur einmal.
  | { readonly kind: 'ask'; readonly candidates: readonly Part[]; readonly onceOnly?: true }
  | { readonly kind: 'not_offered' }
  | { readonly kind: 'indistinguishable' };

interface PickedParts {
  // Was zugeordnet ist, per ID oder eindeutigem Namen, ohne Doppel, in der Reihenfolge der Karte.
  readonly picked: readonly Part[];
  // Der erste Name, der sich nicht eindeutig zuordnen laesst, mit seiner Stelle in der Anfrage.
  readonly open: (OpenPart & { readonly index: number }) | undefined;
  // Ein Teil ist mehrfach gewollt („doppelt Salami“, zweimal genannt), obwohl es schon gewaehlt ist.
  readonly onceOnly: boolean;
}

// Ohne jeden Treffer: Bei Extras stehen alle Extras des Gerichts zur Wahl, wenn es wenige sind. Zutaten werden dann nie
// aufgezaehlt: „ohne Nuesse“ beantwortet mit „ich kann Tomaten oder Kaese weglassen“ klaenge wie eine Auskunft zu
// Allergenen.
type NoMatch = 'list_all' | 'never_list';

// Namen und IDs der Extras bzw. Zutaten zusammen: Die IDs sind schon geprueft (`hasForeignPart`), jeder Name wird
// zugeordnet (gleich, an der Wortgrenze oder mit Endung, nie geraten). Ein unklarer Name ist nie durch eine Kennung
// beantwortet: Seine Rueckfrage zeigt nur, was noch nicht gewaehlt ist, also nie die Kennung, die mitkommt; die KI
// ersetzt den Namen durch die gewaehlte Kennung. Bleibt nichts zu zeigen, ist ein Name mit Treffern beantwortet (alle
// gewaehlt), einen ohne Treffer gibt es nicht. Gefiltert wird erst nach allen Namen. Treffen zwei Schreibweisen
// dasselbe Teil („Zwiebel“, „Zwiebeln“), steht es einmal in der Position; bei Extras sagt `onceOnly` dem Gast das.
function pickParts(
  offered: readonly Part[],
  spoken: readonly string[],
  ids: readonly string[],
  noMatch: NoMatch,
): PickedParts {
  const chosen = new Set(ids);
  const named = new Set<string>();
  let onceOnly = false;
  const unclear: Unclear[] = [];
  for (const [index, name] of spoken.entries()) {
    const { parts, sure } = matchingParts(offered, name);
    const [only, second] = parts;
    if (sure && only !== undefined && second === undefined) {
      // Zweimal genannt heisst bei Extras „mehr davon“, bei Zutaten nur, dass sie weg soll.
      if (named.has(only.id) && noMatch === 'list_all') onceOnly = true;
      named.add(only.id);
      chosen.add(only.id);
      continue;
    }
    const wantsMore =
      parts.length === 0 && noMatch === 'list_all'
        ? partInAmount(offered, name, chosen)
        : undefined;
    unclear.push(
      wantsMore === undefined
        ? { open: openPart(offered, parts, noMatch), matched: parts.length > 0, index }
        : { open: wantsMore, matched: true, index },
    );
  }
  const answered = unclear.some(
    ({ open }) =>
      open.kind === 'ask' &&
      open.onceOnly === true &&
      open.candidates.every((p) => chosen.has(p.id)),
  );
  return {
    picked: offered.filter((p) => chosen.has(p.id)),
    open: firstOpen(unclear, chosen),
    onceOnly: onceOnly || answered,
  };
}

// Ein unklarer Name mit seiner Rueckfrage und Stelle; `matched`: ob der Name auf Teile des Gerichts passt.
interface Unclear {
  readonly open: OpenPart;
  readonly matched: boolean;
  readonly index: number;
}

// Was ein unklarer Name verlangt. Kandidaten nur mit eindeutigem Namen (dieselbe Regel wie bei Artikeln); tragen alle
// Treffer denselben Namen, liefe jede Rueckfrage im Kreis.
function openPart(offered: readonly Part[], matches: readonly Part[], noMatch: NoMatch): OpenPart {
  if (matches.length > 0) {
    const distinct = distinctByName(matches);
    // Mehr Praefix-Treffer als `MAX_EXTRA_CANDIDATES` liest die Rueckfrage nicht vor; die ersten in der Reihenfolge
    // der Karte reichen, der Gast kann genauer werden.
    return distinct.length === 0
      ? { kind: 'indistinguishable' }
      : { kind: 'ask', candidates: distinct.slice(0, MAX_EXTRA_CANDIDATES) };
  }
  if (noMatch === 'never_list') return { kind: 'not_offered' };
  const distinct = distinctByName(offered);
  return distinct.length > 0 && distinct.length <= MAX_EXTRA_CANDIDATES
    ? { kind: 'ask', candidates: distinct }
    : { kind: 'not_offered' };
}

// Die erste offene Rueckfrage, ohne schon Gewaehltes.
function firstOpen(
  unclear: readonly Unclear[],
  chosen: ReadonlySet<string>,
): (OpenPart & { readonly index: number }) | undefined {
  for (const { open, matched, index } of unclear) {
    if (open.kind !== 'ask') return { ...open, index };
    const candidates = open.candidates.filter((p) => !chosen.has(p.id));
    if (candidates.length > 0) return { ...open, candidates, index };
    if (!matched) return { kind: 'not_offered', index };
  }
  return undefined;
}

// Woerter, mit denen Gaeste ein Extra oder eine Zutat einleiten und Karten Extras benennen („extra Kaese“, „keine
// Zwiebeln“). Sie werden vorn abgeschnitten, solange danach noch etwas bleibt. Mengenwoerter („doppelt“, „mehr“)
// bleiben: „doppelt Kaese“ ist nicht „extra Kaese“ (`partInAmount`).
const FILLER_WORDS: ReadonlySet<string> = new Set([
  'extra',
  'mit',
  'ohne',
  'kein',
  'keine',
  'keinen',
]);

// Woerter, mit denen Gaeste mehr von einem Extra wollen, davor oder dahinter („doppelt Salami“, „Salami doppelt“).
const AMOUNT_WORDS: ReadonlySet<string> = new Set([
  'doppelt',
  'doppelte',
  'doppelten',
  'doppelter',
  'doppeltes',
  'zweifach',
  'dreifach',
  'zweimal',
  'dreimal',
  'zwei',
  'drei',
  'mal',
  'mehr',
  'viel',
  'noch',
  'nochmal',
]);
// Allein gesagt heissen sie meist „auch noch“: „und noch Pilze“, „mal Pilze“.
const ADDING_WORDS: ReadonlySet<string> = new Set(['noch', 'mal']);

// Ein Name, getrennt in Mengenwoerter und den Rest.
function withAmount(name: string): { readonly amount: readonly string[]; readonly rest: string } {
  const words = withoutFillers(normalizeSearchText(name)).split(' ');
  return {
    amount: words.filter((word) => AMOUNT_WORDS.has(word)),
    rest: withoutFillers(words.filter((word) => !AMOUNT_WORDS.has(word)).join(' ')),
  };
}

// Ein Extra mit einem Mengenwort, das kein Name der Karte ist. Will der Gast mehr davon und fuehrt die Karte es doppelt
// („Kaese doppelt“), wird nach dem gefragt, sonst nach dem einfachen. Nie still zugeordnet; `undefined`, wenn beides nicht
// passt. `chosen`: was er schon hat.
function partInAmount(
  offered: readonly Part[],
  spoken: string,
  chosen: ReadonlySet<string>,
): OpenPart | undefined {
  const { amount, rest } = withAmount(spoken);
  const [first, second] = amount;
  if (first === undefined) return undefined;
  const single = distinctByName(matchingParts(offered, rest).parts);
  const onlyAdded = second === undefined && ADDING_WORDS.has(first);
  if (onlyAdded && single.some((p) => !chosen.has(p.id))) {
    return { kind: 'ask', candidates: single.slice(0, MAX_EXTRA_CANDIDATES) };
  }
  const doubled = distinctByName(
    offered.filter((p) => {
      const named = withAmount(p.name);
      return named.amount.length > 0 && named.rest === rest;
    }),
  );
  if (doubled.length > 0) {
    return { kind: 'ask', candidates: doubled.slice(0, MAX_EXTRA_CANDIDATES) };
  }
  return single.length === 0
    ? undefined
    : { kind: 'ask', candidates: single.slice(0, MAX_EXTRA_CANDIDATES), onceOnly: true };
}

// Was hinter dem kuerzeren Namen stehen darf, damit beide dasselbe meinen: eine Endung („Zwiebeln“ zu „Zwiebel“) oder
// ein weiteres Wort („Schinken“ zu „Schinken roh“), nie ein Wortteil („Kaesesosse“ ist kein Kaese).
const ENDINGS: ReadonlySet<string> = new Set(['n', 'e', 's', 'en', 'es']);

// Ab dieser Laenge (nach dem Normalisieren) zaehlt auch ein Praefix; kuerzer nur der gleiche Name, sonst ordnete „k“
// still einem Teil zu.
const MIN_PREFIX_LENGTH = 3;

// Die Teile gleichen Namens; sonst die, bei denen der eine Name mit dem anderen beginnt und nur eine Endung oder (bei
// der Karte) ein weiteres Wort folgt. `sure`: ein Treffer darf still zugeordnet werden. Beginnt ein Kartenname nur mit
// der Angabe, mitten in einem zusammengesetzten Wort („Schinken“ in „Schinkenwuerfel“), sind das Kandidaten fuer eine
// Rueckfrage, nie ein stiller Treffer.
function matchingParts(
  offered: readonly Part[],
  spoken: string,
): { readonly parts: readonly Part[]; readonly sure: boolean } {
  const none = { parts: [], sure: false } as const;
  const wanted = withoutFillers(normalizeSearchText(spoken));
  if (wanted.length === 0) return none;
  const names = offered.map((p) => ({ p, name: withoutFillers(normalizeSearchText(p.name)) }));
  const equal = names.filter((n) => n.name === wanted);
  if (equal.length > 0) return { parts: equal.map((n) => n.p), sure: true };
  if (wanted.length < MIN_PREFIX_LENGTH) return none;
  const close = names.filter(
    (n) =>
      n.name.length >= MIN_PREFIX_LENGTH &&
      (continues(n.name, wanted, true) || continues(wanted, n.name, false)),
  );
  if (close.length > 0) return { parts: close.map((n) => n.p), sure: true };
  const inWord = names.filter((n) => n.name.startsWith(wanted));
  return { parts: inWord.map((n) => n.p), sure: false };
}

// Ob `longer` mit `shorter` beginnt und danach nur eine Endung oder, wenn `word`, ein weiteres Wort folgt.
function continues(longer: string, shorter: string, word: boolean): boolean {
  if (!longer.startsWith(shorter)) return false;
  const rest = longer.slice(shorter.length);
  return ENDINGS.has(rest) || (word && rest.startsWith(' '));
}

function withoutFillers(name: string): string {
  const words = name.split(' ');
  let first = 0;
  while (first < words.length - 1 && FILLER_WORDS.has(words[first] ?? '')) first += 1;
  return words.slice(first).join(' ');
}
